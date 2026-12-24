"""A pretend payment company for trying the whole flow on this computer. Never available on the live site."""
from __future__ import annotations

import secrets
import time
from typing import Any

from billing import DAY, BadSignature, BillingError, Event, Payment, Subscription

MONTH = 30 * DAY


class Test:
    name = "test"
    sandbox = True
    page_headers: dict[str, str] = {}

    def __init__(self) -> None:
        self.orders: dict[str, str] = {}
        self.items: dict[str, Subscription] = {}

    def missing(self) -> list[str]:
        return []

    def token(self) -> str:
        return ""

    async def price(self, country: str | None = None) -> dict[str, Any]:
        return {"text": "149,90 TL" if country == "TR" else "€3.99", "currency": "TRY" if country == "TR" else "EUR"}

    async def checkout(self, order_id: str) -> str:
        transaction_id = "txn_test" + secrets.token_hex(8)
        self.orders[transaction_id] = order_id
        return transaction_id

    def pay(self, transaction_id: str) -> Event:
        """What the company would tell us after the card was charged."""
        order_id = self.orders.pop(transaction_id, None)
        if not order_id:
            raise BillingError()
        now = int(time.time())
        found = Subscription("sub_test" + secrets.token_hex(8), "active", now * 1000, customer_id="ctm_test", period_end=now + MONTH,
                             order_id=order_id, transaction_id=transaction_id)
        self.items[found.subscription_id] = found
        return Event("evt_test" + secrets.token_hex(8), "subscription.created",
                     [found, Payment(transaction_id, 399, "EUR", now, found.subscription_id, order_id)])

    async def bought(self, transaction_id: str) -> Subscription | None:
        return next((item for item in self.items.values() if item.transaction_id == transaction_id), None)

    def change(self, subscription_id: str, **values: Any) -> Subscription:
        found = self.items.get(subscription_id)
        if not found:
            raise BillingError()
        for name, value in {**values, "changed_at": int(time.time() * 1000)}.items():
            setattr(found, name, value)
        return found

    async def fetch(self, subscription_id: str) -> Subscription:
        return self.change(subscription_id)

    async def cancel(self, subscription_id: str, now: bool = False) -> Subscription:
        found = self.change(subscription_id)
        return self.change(subscription_id, status="ended") if now else self.change(subscription_id, ends_at=found.period_end)

    async def resume(self, subscription_id: str) -> Subscription:
        return self.change(subscription_id, ends_at=None)

    async def portal(self, customer_id: str, subscription_id: str) -> str:
        raise BillingError("Deneme ödemesinde kart sayfası yok.")

    def read_event(self, headers: Any, raw: bytes) -> Event:
        raise BadSignature()


PROVIDER = Test()
