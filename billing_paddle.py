"""Paddle Billing. Paddle is the seller of record: it takes the card, adds the tax and sends the invoice.

Settings: PADDLE_API_KEY, PADDLE_CLIENT_TOKEN, PADDLE_WEBHOOK_SECRET, PADDLE_PRICE_PLUS.
Practice keys (sandbox) are recognised by their own look, so no extra switch can be forgotten."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import time
from typing import Any

import httpx

from security import tls

from billing import BadSignature, BillingError, Event, Payment, Refund, Subscription, log, seconds, stamp

TOLERANCE = 300  # Seconds. Repeats are ignored by their id, so this only bounds very old messages.
STATUS = {"active": "active", "trialing": "active", "past_due": "past_due", "paused": "paused", "canceled": "ended"}
PAGE = {
    # Scripts and frames only the checkout page may load.
    "content-security-policy": "; ".join((
        "default-src 'self'", "script-src 'self' https://cdn.paddle.com https://sandbox-cdn.paddle.com",
        "style-src 'self' 'unsafe-inline' https://cdn.paddle.com https://sandbox-cdn.paddle.com", "font-src 'self'",
        "img-src 'self' data: https:", "connect-src 'self' https://*.paddle.com",
        "frame-src https://buy.paddle.com https://sandbox-buy.paddle.com",
        "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'")),
    "permissions-policy": 'camera=(), geolocation=(), usb=(), payment=(self "https://buy.paddle.com" "https://sandbox-buy.paddle.com")',
    "cross-origin-opener-policy": "same-origin-allow-popups",
}


def setting(name: str) -> str:
    return os.getenv("PADDLE_" + name, "").strip()


def identifier(value: Any, kind: str) -> str | None:
    return value if isinstance(value, str) and re.fullmatch(kind + r"_[a-z0-9]{10,60}", value) else None


class Paddle:
    name = "paddle"
    page_headers = PAGE

    @property
    def sandbox(self) -> bool:
        return "_sdbx_" in setting("API_KEY") or setting("CLIENT_TOKEN").startswith("test_")

    def missing(self) -> list[str]:
        gaps = ["PADDLE_" + name for name in ("API_KEY", "CLIENT_TOKEN", "WEBHOOK_SECRET", "PRICE_PLUS") if not setting(name)]
        if not gaps and ("_sdbx_" in setting("API_KEY")) != setting("CLIENT_TOKEN").startswith("test_"):
            gaps.append("PADDLE_API_KEY ve PADDLE_CLIENT_TOKEN aynı ortamdan değil")
        return gaps

    def token(self) -> str:
        """For Paddle's script on the checkout page. This one is made to be public."""
        return setting("CLIENT_TOKEN")

    async def call(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        host = "https://sandbox-api.paddle.com" if self.sandbox else "https://api.paddle.com"
        headers = {"Authorization": f"Bearer {setting('API_KEY')}", "Paddle-Version": "1"}
        try:
            async with httpx.AsyncClient(timeout=15, verify=tls()) as client:
                answer = await client.request(method, host + path, json=body, headers=headers)
            data = answer.json()
        except (httpx.HTTPError, ValueError) as exc:
            log.warning("Paddle %s failed: %s", method, exc.__class__.__name__)
            raise BillingError() from exc
        if answer.status_code >= 400:
            error = data.get("error") if isinstance(data, dict) else {}
            log.warning("Paddle %s answered %s: %s", method, answer.status_code, (error or {}).get("code"))
            raise BillingError()
        return data["data"]

    async def price(self, country: str | None = None) -> dict[str, Any]:
        """The total a visitor from this country pays each month, tax included."""
        body: dict[str, Any] = {"items": [{"price_id": setting("PRICE_PLUS"), "quantity": 1}]}
        if country:
            body["address"] = {"country_code": country}
        data = await self.call("POST", "/pricing-preview", body)
        line = data["details"]["line_items"][0]
        return {"text": str(line["formatted_totals"]["total"]), "currency": str(data["currency_code"])}

    async def checkout(self, order_id: str) -> str:
        data = await self.call("POST", "/transactions", {
            "items": [{"price_id": setting("PRICE_PLUS"), "quantity": 1}], "custom_data": {"order_id": order_id}})
        found = identifier(data.get("id"), "txn")
        if not found:
            raise BillingError()
        return found

    async def bought(self, transaction_id: str) -> Subscription | None:
        """The subscription a finished checkout opened, if Paddle has made it already."""
        if not identifier(transaction_id, "txn"):
            return None
        data = await self.call("GET", f"/transactions/{transaction_id}")
        subscription = identifier(data.get("subscription_id"), "sub")
        if data.get("status") not in ("paid", "completed") or not subscription:
            return None
        found = await self.fetch(subscription)
        found.transaction_id = transaction_id
        return found

    async def fetch(self, subscription_id: str) -> Subscription:
        return self.subscription(await self.call("GET", f"/subscriptions/{self.known(subscription_id)}"))

    async def cancel(self, subscription_id: str, now: bool = False) -> Subscription:
        when = "immediately" if now else "next_billing_period"
        return self.subscription(await self.call("POST", f"/subscriptions/{self.known(subscription_id)}/cancel", {"effective_from": when}))

    async def resume(self, subscription_id: str) -> Subscription:
        return self.subscription(await self.call("PATCH", f"/subscriptions/{self.known(subscription_id)}", {"scheduled_change": None}))

    async def portal(self, customer_id: str, subscription_id: str) -> str:
        """Paddle's own page for the card and the invoices."""
        if not identifier(customer_id, "ctm"):
            raise BillingError()
        data = await self.call("POST", f"/customers/{customer_id}/portal-sessions", {"subscription_ids": [self.known(subscription_id)]})
        url = str(data["urls"]["general"]["overview"])
        if not re.match(r"https://(?:[a-z0-9-]+\.)*paddle\.com/", url):
            raise BillingError()
        return url

    @staticmethod
    def known(subscription_id: str) -> str:
        if not identifier(subscription_id, "sub"):
            raise BillingError()
        return subscription_id

    @staticmethod
    def subscription(data: dict[str, Any], at: int | None = None) -> Subscription:
        period, change = data.get("current_billing_period") or {}, data.get("scheduled_change") or {}
        return Subscription(
            subscription_id=data["id"], status=STATUS.get(data["status"], "paused"),
            changed_at=at or stamp(data.get("updated_at")) or int(time.time() * 1000),
            customer_id=data.get("customer_id"), period_end=seconds(period.get("ends_at")),
            ends_at=seconds(change.get("effective_at")) if change.get("action") in ("cancel", "pause") else None,
            order_id=(data.get("custom_data") or {}).get("order_id"), transaction_id=data.get("transaction_id"))

    def read_event(self, headers: Any, raw: bytes) -> Event:
        parts = [part.partition("=") for part in headers.get("paddle-signature", "").split(";")]
        sent = next((value for name, _, value in parts if name == "ts"), "")
        given = [value for name, _, value in parts if name == "h1"]
        if not re.fullmatch(r"[0-9]{1,12}", sent):
            raise BadSignature()
        expected = hmac.new(setting("WEBHOOK_SECRET").encode(), sent.encode() + b":" + raw, hashlib.sha256).hexdigest()
        if abs(time.time() - int(sent)) > TOLERANCE or not any(hmac.compare_digest(expected.encode(), value.encode()) for value in given):
            raise BadSignature()
        message = json.loads(raw)
        return Event(message["event_id"], message["event_type"], self.records(message["event_type"], message["data"], stamp(message["occurred_at"])))

    def records(self, kind: str, data: dict[str, Any], at: int | None) -> list[Any]:
        if kind.startswith("subscription."):
            prices = {(item.get("price") or {}).get("id") for item in data.get("items") or []}
            # Another product sold from the same Paddle account has nothing to do with this site.
            return [self.subscription(data, at)] if setting("PRICE_PLUS") in prices else []
        if kind == "transaction.completed":
            prices = {(item.get("price") or {}).get("id") for item in data.get("items") or []}
            if setting("PRICE_PLUS") not in prices:
                return []
            return [Payment(data["id"], int(data["details"]["totals"]["grand_total"]), data["currency_code"], (at or 0) // 1000,
                            data.get("subscription_id"), (data.get("custom_data") or {}).get("order_id"))]
        # Refunds given by hand arrive as "created" and then "updated", automatic ones only as "created".
        if kind.startswith("adjustment.") and data.get("action") in ("refund", "chargeback") and data.get("status") == "approved":
            return [Refund(data["transaction_id"], int(data["totals"]["total"]), str(data.get("id") or ""))]
        return []


PROVIDER = Paddle()
