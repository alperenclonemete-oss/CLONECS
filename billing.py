"""Plus subscriptions, independent of the company that takes the payment.

A provider (billing_paddle.py, billing_test.py) turns its own messages into the small records below.
Everything else works on those, so another company means one more provider file and nothing here.

Card details never reach this server. We keep who ordered what, what they agreed to and what was paid;
these rows outlive the account because the seller must be able to prove them for three years."""
from __future__ import annotations

import asyncio
import logging
import os
import secrets
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from account_store import DATABASE_URL, LEGAL_VERSION, connection, db_cursor, protect_tables, run_all
from security import hosted
from site_info import sale_ready

log = logging.getLogger("vantap.billing")
DAY = 86400
RENEWAL_GRACE = 3 * DAY  # The renewal notice may come late. Nobody loses Plus over that.
UNPAID_GRACE = 7 * DAY  # The provider retries the card meanwhile.
ALREADY = "Plus aboneliğin zaten açık."
NOTHING = "Açık bir aboneliğin yok."


class BillingError(Exception):
    """The provider could not be reached or said no. The text is safe to show."""

    def __init__(self, text: str = "Ödeme sistemine şu an ulaşılamıyor. Biraz sonra tekrar dene."):
        super().__init__(text)


class BadSignature(Exception):
    pass


@dataclass
class Subscription:
    subscription_id: str
    status: str  # active, past_due, paused or ended
    changed_at: int  # Milliseconds. Messages can arrive out of order; the newest one wins.
    plan: str = "plus"
    customer_id: str | None = None
    period_end: int | None = None
    ends_at: int | None = None  # Set when it will not renew.
    order_id: str | None = None
    transaction_id: str | None = None


@dataclass
class Payment:
    transaction_id: str
    amount: int  # In the smallest unit, cents or kuruş.
    currency: str
    paid_at: int
    subscription_id: str | None = None
    order_id: str | None = None


@dataclass
class Refund:
    transaction_id: str
    amount: int


@dataclass
class Event:
    event_id: str
    kind: str
    records: list[Any] = field(default_factory=list)


@dataclass
class Change:
    """Something the player should get a letter about."""
    kind: str  # plus_on or plus_off
    user_id: str
    until: int | None


def stamp(text: str | None) -> int | None:
    """An RFC 3339 time as milliseconds."""
    if not text:
        return None
    return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp() * 1000)


def seconds(text: str | None) -> int | None:
    value = stamp(text)
    return None if value is None else value // 1000


def provider() -> Any | None:
    """The configured provider, or None while something it needs is missing."""
    name = os.getenv("BILLING_PROVIDER", "").strip().lower()
    if name == "paddle":
        import billing_paddle
        return billing_paddle.PROVIDER if billing_paddle.PROVIDER.missing() == [] else None
    if name == "test" and not hosted():  # Gives Plus away without a payment, so never on the live site.
        import billing_test
        return billing_test.PROVIDER
    return None


def on_sale() -> bool:
    """Everybody can buy Plus."""
    seller = provider()
    return bool(seller and sale_ready() and not (seller.sandbox and hosted()))


def open_for(user: dict[str, Any] | None) -> bool:
    """With the provider's practice keys only the owner sees the shop on the live site."""
    from lineup_admin import is_owner
    return on_sale() or bool(provider() and sale_ready() and is_owner(user))


# ---- Storage

def billing_tables(cur: Any) -> None:
    run_all(cur, [
        """CREATE TABLE IF NOT EXISTS billing_orders (
            order_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, provider TEXT NOT NULL, transaction_id TEXT UNIQUE,
            plan TEXT NOT NULL, price TEXT NOT NULL, terms_version TEXT NOT NULL, lang TEXT NOT NULL, created_at BIGINT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS billing_subscriptions (
            subscription_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, provider TEXT NOT NULL, customer_id TEXT, order_id TEXT,
            plan TEXT NOT NULL, status TEXT NOT NULL, since BIGINT NOT NULL, period_end BIGINT, ends_at BIGINT,
            changed_at BIGINT NOT NULL, created_at BIGINT NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS billing_subscriptions_user ON billing_subscriptions(user_id)",
        """CREATE TABLE IF NOT EXISTS billing_payments (
            transaction_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, subscription_id TEXT, amount BIGINT NOT NULL,
            currency TEXT NOT NULL, refunded BIGINT NOT NULL DEFAULT 0, paid_at BIGINT NOT NULL)""",
        "CREATE TABLE IF NOT EXISTS billing_events (event_id TEXT PRIMARY KEY, kind TEXT NOT NULL, note TEXT NOT NULL, received_at BIGINT NOT NULL)",
    ])
    protect_tables(cur, "billing_orders", "billing_subscriptions", "billing_payments", "billing_events")


def sql(query: str) -> str:
    return query.replace("?", "%s") if DATABASE_URL else query


def read(query: str, *values: Any) -> list[dict[str, Any]]:
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql(query), values)
        return [dict(row) for row in cur.fetchall()]


def save_order(user_id: str, seller: str, price: str, lang: str) -> str:
    order_id = "vt_" + secrets.token_hex(12)
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("INSERT INTO billing_orders(order_id,user_id,provider,plan,price,terms_version,lang,created_at) VALUES(?,?,?,?,?,?,?,?)"),
                    (order_id, user_id, seller, "plus", price, LEGAL_VERSION, lang, int(time.time())))
    return order_id


def attach_transaction(order_id: str, transaction_id: str) -> None:
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("UPDATE billing_orders SET transaction_id=? WHERE order_id=?"), (transaction_id, order_id))


def _one(cur: Any, query: str, *values: Any) -> dict[str, Any] | None:
    cur.execute(sql(query), values)
    row = cur.fetchone()
    return dict(row) if row else None


def _owner_of(cur: Any, record: Any) -> str | None:
    """Our own order decides whose subscription this is, not a name in the message."""
    subscription = getattr(record, "subscription_id", None)
    for query, value in (("SELECT user_id FROM billing_subscriptions WHERE subscription_id=?", subscription),
                         ("SELECT user_id FROM billing_orders WHERE order_id=?", getattr(record, "order_id", None)),
                         ("SELECT user_id FROM billing_orders WHERE transaction_id=?", record.transaction_id)):
        row = _one(cur, query, value) if value else None
        if row:
            return row["user_id"]
    return None


def _save_subscription(cur: Any, seller: str, new: Subscription, user_id: str) -> Change | None:
    lock = " FOR UPDATE" if DATABASE_URL else ""
    old = _one(cur, "SELECT status, ends_at, changed_at FROM billing_subscriptions WHERE subscription_id=?" + lock, new.subscription_id)
    if old and old["changed_at"] > new.changed_at:
        return None
    now = int(time.time())
    cur.execute(sql("""INSERT INTO billing_subscriptions(subscription_id,user_id,provider,customer_id,order_id,plan,status,since,period_end,ends_at,changed_at,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(subscription_id) DO UPDATE SET
        customer_id=COALESCE(excluded.customer_id,billing_subscriptions.customer_id),
        since=CASE WHEN billing_subscriptions.status=excluded.status THEN billing_subscriptions.since ELSE excluded.since END,
        period_end=COALESCE(excluded.period_end,billing_subscriptions.period_end),
        plan=excluded.plan, status=excluded.status, ends_at=excluded.ends_at, changed_at=excluded.changed_at
        WHERE billing_subscriptions.changed_at<=excluded.changed_at"""),
                (new.subscription_id, user_id, seller, new.customer_id, new.order_id, new.plan, new.status,
                 new.changed_at // 1000, new.period_end, new.ends_at, new.changed_at, now))
    if new.status == "active" and not old:
        return Change("plus_on", user_id, new.period_end)
    if old and old["status"] != "ended" and not old["ends_at"] and (new.ends_at or new.status == "ended"):
        return Change("plus_off", user_id, new.ends_at or now)
    return None


def apply(seller: str, event: Event) -> list[Change]:
    """Store one message from the provider, once, however often it is delivered."""
    changes, notes = [], []
    with connection() as conn, db_cursor(conn) as cur:
        if not DATABASE_URL:
            cur.execute("BEGIN IMMEDIATE")
        cur.execute(sql("INSERT INTO billing_events(event_id,kind,note,received_at) VALUES(?,?,'',?) ON CONFLICT(event_id) DO NOTHING"),
                    (event.event_id, event.kind, int(time.time())))
        if not cur.rowcount:
            return []
        for record in event.records:
            if isinstance(record, Refund):
                cur.execute(sql("UPDATE billing_payments SET refunded=refunded+? WHERE transaction_id=?"), (record.amount, record.transaction_id))
                if not cur.rowcount:
                    notes.append(f"Refund for an unknown payment {record.transaction_id}")
                continue
            user_id = _owner_of(cur, record)
            if not user_id:
                notes.append(f"No order for {record.transaction_id or getattr(record, 'subscription_id', '')}")
            elif isinstance(record, Subscription):
                changes.append(_save_subscription(cur, seller, record, user_id))
            else:
                cur.execute(sql("INSERT INTO billing_payments(transaction_id,user_id,subscription_id,amount,currency,paid_at) VALUES(?,?,?,?,?,?) ON CONFLICT(transaction_id) DO NOTHING"),
                            (record.transaction_id, user_id, record.subscription_id, record.amount, record.currency, record.paid_at))
        if notes:  # Shown on the owner's page: money may have arrived for nobody.
            log.error("Billing event %s: %s", event.event_id, "; ".join(notes))
            cur.execute(sql("UPDATE billing_events SET note=? WHERE event_id=?"), ("; ".join(notes)[:500], event.event_id))
    return [change for change in changes if change]


def store(seller: str, record: Subscription) -> list[Change]:
    """Save a subscription we asked for ourselves instead of being told about it."""
    return apply(seller, Event(f"own_{record.subscription_id}_{secrets.token_hex(6)}", "own.check", [record]))


def gift(user_id: str, days: int) -> int:
    """Plus from the house. Ends by itself and costs nothing."""
    now = int(time.time())
    until = now + days * DAY
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("INSERT INTO billing_subscriptions(subscription_id,user_id,provider,plan,status,since,period_end,ends_at,changed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)"),
                    ("gift_" + secrets.token_hex(8), user_id, "gift", "plus", "active", now, until, until, now * 1000, now))
    return until


# ---- What a player has

def valid_until(row: dict[str, Any]) -> int:
    """The moment Plus closes if nothing more happens."""
    if row["status"] == "past_due":
        return row["since"] + UNPAID_GRACE
    if row["status"] != "active":
        return 0
    if row["ends_at"]:
        return row["ends_at"]
    return (row["period_end"] or row["since"] + 31 * DAY) + RENEWAL_GRACE


def subscriptions(user_id: str) -> list[dict[str, Any]]:
    return read("SELECT * FROM billing_subscriptions WHERE user_id=? ORDER BY created_at DESC", user_id)


def best(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The one that keeps Plus open longest. A bought one goes before a gift."""
    now = time.time()
    live = [row for row in rows if valid_until(row) > now]
    return max(live, key=lambda row: (row["provider"] != "gift", valid_until(row)), default=None)


_checked: dict[str, float] = {}


async def current(user_id: str) -> dict[str, Any] | None:
    """The player's live subscription. Asks the provider when the renewal notice is overdue."""
    row = best(await asyncio.to_thread(subscriptions, user_id))
    seller = provider()
    overdue = row and seller and row["provider"] == seller.name and row["status"] == "active" and (row["ends_at"] or row["period_end"] or 0) < time.time()
    if overdue and _checked.get(row["subscription_id"], 0) < time.monotonic():
        _checked[row["subscription_id"]] = time.monotonic() + 3600
        try:
            await asyncio.to_thread(store, seller.name, await seller.fetch(row["subscription_id"]))
            row = best(await asyncio.to_thread(subscriptions, user_id))
        except BillingError:
            pass
    return row


async def has_plus(user: dict[str, Any]) -> bool:
    """Until Plus is on sale its tools are open to every account."""
    return not open_for(user) or bool(await current(user["user_id"]))


async def end_all(user_id: str) -> None:
    """Stop every running subscription at once, before the account is deleted."""
    for row in await asyncio.to_thread(subscriptions, user_id):
        if row["provider"] == "gift" or row["status"] == "ended":
            continue
        seller = provider()
        if not seller or seller.name != row["provider"]:
            raise BillingError("Açık bir aboneliğin var ve şu an iptal edilemiyor. Bize yaz, birlikte kapatalım.")
        await asyncio.to_thread(store, seller.name, await seller.cancel(row["subscription_id"], now=True))
