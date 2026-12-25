"""Buying, renewing, cancelling and losing Plus, with the practice provider and with Paddle's real message format."""
import hashlib
import hmac
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

import account_store as store
import billing
import billing_paddle
import billing_test
import main
import security

PASSWORD = "Example-only-123"
OWNER = {"OPERATOR_NAME": "Test Owner", "CONTACT_EMAIL": "hello@vantap.example", "OPERATOR_ADDRESS": "Test Street 1", "PUBLIC_BASE_URL": "https://vantap.example", "RESEND_API_KEY": "", "RENDER": ""}
PADDLE = {**OWNER, "BILLING_PROVIDER": "paddle", "PADDLE_API_KEY": "pdl_live_apikey_x", "PADDLE_CLIENT_TOKEN": "live_x", "PADDLE_WEBHOOK_SECRET": "secret", "PADDLE_PRICE_PLUS": "pri_plus"}
SUB, TXN, CTM = "sub_01hv8x29kz0t586xy6zn1a62ny", "txn_01hv8wptq8987qeep44cyrewp9", "ctm_01hv6y1jedq4p1n0yqn5ba3ky4"


def rfc(at):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(at)) + ".123456Z"


class Base(unittest.TestCase):
    env = {}

    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(store, "DB_PATH", Path(temp) / "accounts.sqlite"))
        self.enterContext(patch.dict("os.environ", self.env))
        self.reset()
        self.addCleanup(self.reset)
        self.client = self.enterContext(TestClient(main.app))
        self.user = store.create_user("player_one", PASSWORD, "player@example.com")
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))

    def wait_for(self, ready):
        for _ in range(100):
            if ready():
                return True
            time.sleep(0.02)
        return False

    def reset(self):
        security.forget_counts()
        main._session_checks.clear()
        billing._checked.clear()
        main.site_pages.VERSIONS.clear()
        import billing_routes
        billing_routes._prices.clear()

    def post(self, path, **body):
        return self.client.post("/api/billing" + path, json=body)

    def state(self):
        return self.client.get("/api/billing").json()


class PracticeTests(Base):
    env = {**OWNER, "BILLING_PROVIDER": "test"}

    def buy(self):
        price = self.client.get("/api/billing/offer").json()["price"]["text"]
        order = self.post("/checkout", accepted=True, price=price, lang="tr").json()["transaction_id"]
        return self.post("/test/pay", transaction_id=order)

    def test_the_whole_way_from_order_to_goodbye(self):
        self.assertEqual(self.state(), {"open": True, "plus": False, "subscription": None})
        self.assertEqual(self.client.get("/api/training/week").status_code, 402)
        bought = self.buy().json()
        self.assertTrue(bought["plus"])
        self.assertGreater(bought["subscription"]["renews_at"], time.time() + 25 * billing.DAY)
        self.assertEqual(self.client.get("/api/training/calendar").status_code, 200)
        self.assertEqual(self.post("/checkout", accepted=True, price="€3.99").json()["detail"], billing.ALREADY)
        ended = self.post("/cancel").json()["subscription"]
        self.assertEqual((ended["renews_at"], ended["ends_at"]), (None, bought["subscription"]["renews_at"]))
        self.assertIsNotNone(self.post("/resume").json()["subscription"]["renews_at"])
        self.assertEqual(billing.read("SELECT amount, currency FROM billing_payments"), [{"amount": 399, "currency": "EUR"}])

    def test_an_order_needs_consent_and_the_shown_price(self):
        self.client.get("/api/billing/offer")
        self.assertEqual(self.post("/checkout", price="€3.99").status_code, 400)
        self.assertEqual(self.post("/checkout", accepted=True, price="€0.99").status_code, 409)
        self.assertEqual(billing.read("SELECT * FROM billing_orders"), [])
        self.assertEqual(self.post("/checkout", accepted=True, price="€3.99", lang="xx").status_code, 200)
        order = billing.read("SELECT * FROM billing_orders")[0]
        self.assertEqual((order["price"], order["terms_version"], order["lang"]), ("€3.99", store.LEGAL_VERSION, "en"))

    def test_an_order_belongs_to_its_buyer(self):
        order = self.post("/checkout", accepted=True, price="€3.99").json()["transaction_id"]
        other = store.create_user("player_two", PASSWORD)
        self.client.cookies.set("cs2coach_session", store.create_session(other["user_id"]))
        self.assertEqual(self.post("/confirm", transaction_id=order).status_code, 404)
        self.post("/test/pay", transaction_id=order)
        self.assertFalse(self.state()["plus"])
        self.assertTrue(billing.best(billing.subscriptions(self.user["user_id"])))

    def test_deleting_the_account_stops_the_payments_and_keeps_the_receipt(self):
        self.buy()
        subscription = billing.subscriptions(self.user["user_id"])[0]["subscription_id"]
        delete = lambda: self.client.post("/api/account/delete", json={"confirm": True, "password": PASSWORD})
        with patch.object(billing_test.PROVIDER, "cancel", AsyncMock(side_effect=billing.BillingError())):
            self.assertEqual(delete().status_code, 502)
        self.assertTrue(self.client.get("/api/account").json()["authenticated"])
        self.assertEqual(delete().status_code, 200)
        self.assertEqual(billing_test.PROVIDER.items[subscription].status, "ended")
        self.assertEqual(billing.subscriptions(self.user["user_id"])[0]["status"], "ended")
        self.assertEqual(len(billing.read("SELECT * FROM billing_payments")), 1)

    def test_an_unpaid_order_goes_with_the_account(self):
        self.post("/checkout", accepted=True, price="€3.99")
        billing.gift(self.user["user_id"], 5)
        self.assertEqual(len(self.client.get("/api/account/export").json()["orders"]), 1)
        self.client.post("/api/account/delete", json={"confirm": True, "password": PASSWORD})
        self.assertEqual(billing.read("SELECT * FROM billing_orders") + billing.read("SELECT * FROM billing_subscriptions"), [])

    def test_visitors_and_closed_shops(self):
        self.client.cookies.clear()
        self.assertEqual(self.client.get("/api/billing").status_code, 401)
        self.assertEqual(self.client.get("/api/billing/offer").status_code, 401)
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))
        for gap in ({"BILLING_PROVIDER": ""}, {"OPERATOR_ADDRESS": ""}, {"RENDER": "true"}):  # The last one: free Plus on the live site.
            with patch.dict("os.environ", gap):
                self.assertEqual(self.state(), {"open": False, "plus": True, "subscription": None}, gap)
                self.assertEqual(self.post("/checkout", accepted=True, price="€3.99").status_code, 409)
                page = self.client.get("/plus").text
                self.assertIn("Henüz satışta değil", page)
                for left in ("data-buy", "<!--", "{{", "plus.js"):
                    self.assertNotIn(left, page)
                self.assertEqual(self.client.get("/api/training/calendar").status_code, 200)
                self.assertIn('id="plusLink" href="/plus" hidden', self.client.get("/").text)
        self.assertNotIn('id="plusLink" href="/plus" hidden', self.client.get("/").text)
        page = self.client.get("/plus").text
        self.assertIn("data-buy", page)
        for left in ("<!--", "{{", "Paddle", "Henüz satışta değil"):
            self.assertNotIn(left, page)

    def test_a_gift_opens_plus_and_ends_by_itself(self):
        billing.gift(self.user["user_id"], 7)
        self.assertTrue(self.state()["subscription"]["gift"])
        self.assertEqual(self.post("/cancel").status_code, 409)
        with patch("billing.time.time", return_value=time.time() + 8 * billing.DAY):
            self.assertIsNone(billing.best(billing.subscriptions(self.user["user_id"])))


class PaddleTests(Base):
    env = PADDLE

    def order(self):
        order_id = billing.save_order(self.user["user_id"], "paddle", "€3.99", "tr")
        billing.attach_transaction(order_id, TXN)
        return order_id

    def subscription(self, order_id, status="active", at=None, ends=30, **more):
        now = time.time() if at is None else at
        return {"event_id": more.pop("event_id", "evt_" + hashlib.md5(json.dumps([status, now, ends, more]).encode()).hexdigest()), "event_type": more.pop("kind", "subscription.updated"), "occurred_at": rfc(now),
                "data": {"id": SUB, "status": status, "customer_id": CTM, "custom_data": order_id and {"order_id": order_id}, "scheduled_change": None,
                         "current_billing_period": ends and {"starts_at": rfc(now), "ends_at": rfc(now + ends * billing.DAY)}, "items": [{"price": {"id": "pri_plus"}}], **more}}

    def send(self, message, secret="secret", at=None):
        raw = json.dumps(message).encode()
        stamp = str(int(time.time() if at is None else at))
        good = hmac.new(secret.encode(), stamp.encode() + b":" + raw, hashlib.sha256).hexdigest()
        return self.client.post("/api/billing/webhook/paddle", content=raw, headers={"paddle-signature": f"ts={stamp};h1={'0' * 64};h1={good}"}).status_code

    def test_only_signed_and_fresh_messages_count(self):
        message = self.subscription(self.order())
        self.assertEqual(self.send(message, secret="guess"), 400)
        self.assertEqual(self.send(message, at=time.time() - 3600), 400)
        self.assertEqual(self.client.post("/api/billing/webhook/paddle", json=message).status_code, 400)
        self.assertEqual(self.client.post("/api/billing/webhook/test", json=message).status_code, 404)
        self.assertFalse(self.state()["plus"])
        self.assertEqual(self.send(message), 200)
        self.assertTrue(self.state()["plus"])

    def test_repeats_and_late_messages_change_nothing(self):
        order_id, now = self.order(), time.time()
        first = self.subscription(order_id, at=now - 100)
        cancelled = self.subscription(None, "canceled", at=now - 50, ends=None)
        self.assertEqual([self.send(first), self.send(first), self.send(cancelled), self.send(self.subscription(order_id, at=now - 80))], [200] * 4)
        self.assertEqual(billing.subscriptions(self.user["user_id"])[0]["status"], "ended")
        self.assertFalse(self.state()["plus"])

    def test_payment_refund_and_unknown_orders(self):
        order_id = self.order()
        self.send(self.subscription(order_id))
        paid = {"event_id": "evt_paid", "event_type": "transaction.completed", "occurred_at": rfc(time.time()),
                "data": {"id": TXN, "subscription_id": SUB, "currency_code": "TRY", "custom_data": {"order_id": order_id},
                         "details": {"totals": {"grand_total": "14990"}}, "items": [{"price": {"id": "pri_plus"}}]}}
        refund = {"event_id": "evt_refund", "event_type": "adjustment.updated", "occurred_at": rfc(time.time()),
                  "data": {"action": "refund", "status": "approved", "transaction_id": TXN, "totals": {"total": "14990"}}}
        waiting = {**refund, "event_id": "evt_waiting", "event_type": "adjustment.created", "data": {**refund["data"], "status": "pending_approval"}}
        self.assertEqual([self.send(paid), self.send(waiting), self.send(refund), self.send(refund)], [200] * 4)
        self.assertEqual(billing.read("SELECT amount, refunded, currency FROM billing_payments"), [{"amount": 14990, "refunded": 14990, "currency": "TRY"}])
        self.send({**paid, "event_id": "evt_stranger", "data": {**paid["data"], "id": "txn_01hv8wptq8987qeep44cyrewxx", "subscription_id": None, "custom_data": None}})
        self.assertIn("Siparişi bulunamayan", billing.read("SELECT note FROM billing_events WHERE event_id='evt_stranger'")[0]["note"])
        other = self.subscription(order_id, event_id="evt_other", items=[{"price": {"id": "pri_else"}}])
        other["data"]["id"] = "sub_01hv8x29kz0t586xy6zn1a62xx"
        self.assertEqual(self.send(other), 200)
        self.assertEqual(len(billing.subscriptions(self.user["user_id"])), 1)

    def paid(self, order_id, at, subscription=SUB, transaction=TXN):
        return {"event_id": "evt_paid" + transaction, "event_type": "transaction.completed", "occurred_at": rfc(at),
                "data": {"id": transaction, "subscription_id": subscription, "currency_code": "EUR", "custom_data": {"order_id": order_id},
                         "details": {"totals": {"grand_total": "399"}}, "items": [{"price": {"id": "pri_plus"}}]}}

    def refund(self, amount, event, **more):
        return {"event_id": event, "event_type": "adjustment.created", "occurred_at": rfc(time.time()),
                "data": {"id": "adj_1", "action": "refund", "status": "approved", "transaction_id": TXN, "totals": {"total": str(amount)}, **more}}

    def ending(self, works=True):
        """Paddle's answers to an end at once. The list keeps what was asked."""
        asked = []

        async def call(_, method, path, body=None):
            asked.append((path, body))
            if not works:
                raise billing.BillingError()
            return {**self.subscription(None, "canceled", ends=None)["data"], "id": path.split("/")[2], "updated_at": rfc(time.time() + 1)}

        self.enterContext(patch.object(billing_paddle.PROVIDER.__class__, "call", call))
        return asked

    def notes(self):
        return [row["note"] for row in billing.read("SELECT note FROM billing_events WHERE note<>''")]

    def test_a_full_refund_ends_plus(self):
        order_id, now, asked = self.order(), time.time(), self.ending()
        self.send(self.subscription(order_id, at=now - 60))
        self.send(self.paid(order_id, now - 60))
        self.send(self.refund(100, "evt_part", id="adj_0"))
        self.assertTrue(self.state()["plus"])
        self.send(self.refund(299, "evt_rest"))
        self.send({**self.refund(299, "evt_again"), "event_type": "adjustment.updated"})  # The same refund reported twice.
        self.assertTrue(self.wait_for(lambda: not self.state()["plus"]))
        self.assertEqual(asked, [(f"/subscriptions/{SUB}/cancel", {"effective_from": "immediately"})])
        self.assertEqual(billing.read("SELECT refunded FROM billing_payments"), [{"refunded": 399}])
        self.assertEqual(self.notes(), [])

    def test_a_refund_that_comes_first(self):
        order_id, now, asked = self.order(), time.time(), self.ending()
        self.send(self.refund(399, "evt_early"))
        self.assertIn("Bilinmeyen", self.notes()[0])
        self.send(self.paid(order_id, now - 60))
        self.assertEqual((billing.read("SELECT refunded FROM billing_payments"), self.notes(), asked), ([{"refunded": 399}], [], []))
        self.send(self.subscription(order_id, at=now - 60))  # Opened after its payment was given back.
        self.assertTrue(self.wait_for(lambda: billing.subscriptions(self.user["user_id"])[0]["status"] == "ended"))

    def test_a_subscription_that_comes_back(self):
        first, now = self.order(), time.time()
        self.send(self.subscription(first, "paused", at=now - 90))
        second = self.subscription(billing.save_order(self.user["user_id"], "paddle", "€3.99", "tr"), at=now - 60, event_id="evt_second")
        second["data"]["id"] = "sub_01hv8x29kz0t586xy6zn1a62xx"
        self.send(second)
        asked = self.ending()
        self.send(self.subscription(first, at=now - 30))
        self.assertTrue(self.wait_for(lambda: asked))
        self.send({**second, "event_id": "evt_later", "occurred_at": rfc(now)})  # News of the other one ends nothing.
        time.sleep(0.1)
        self.assertEqual([path for path, _ in asked], [f"/subscriptions/{SUB}/cancel"])

    def test_nobody_leaves_with_a_running_subscription(self):
        order_id, asked = self.order(), self.ending()
        sale, end_all = self.subscription(order_id), billing.end_all

        async def slow(user_id):
            await end_all(user_id)
            if not asked:  # Paid in another window between the two steps.
                asked.append(None)
                store_sale = billing_paddle.PROVIDER.records("subscription.created", sale["data"], int(time.time() * 1000))
                billing.apply("paddle", billing.Event("evt_between", "subscription.created", store_sale))

        with patch.object(billing, "end_all", slow):
            self.assertEqual(self.client.post("/api/account/delete", json={"confirm": True, "password": PASSWORD}).status_code, 200)
        self.assertEqual(asked[1][0], f"/subscriptions/{SUB}/cancel")
        self.assertIsNone(store.get_user(self.user["user_id"]))

    def test_an_old_refund_leaves_plus_alone(self):
        order_id, now, asked = self.order(), time.time(), self.ending()
        self.send(self.subscription(order_id, at=now - 60))
        self.send(self.paid(order_id, now - 40 * billing.DAY))
        self.send(self.paid(order_id, now - 60, transaction="txn_01hv8wptq8987qeep44cyrewxx"))
        self.send(self.refund(399, "evt_old"))
        self.assertEqual((asked, self.state()["plus"]), ([], True))

    def test_a_payment_after_the_account_is_gone(self):
        order_id, asked = self.order(), self.ending()
        self.client.post("/api/account/delete", json={"confirm": True, "password": PASSWORD})
        for n in range(2):  # Paddle sends several messages about one sale.
            self.send(self.subscription(order_id, event_id=f"evt_gone{n}"))
        self.assertTrue(self.wait_for(lambda: asked))
        time.sleep(0.1)
        self.assertEqual(asked, [(f"/subscriptions/{SUB}/cancel", {"effective_from": "immediately"})])
        self.assertIn("Hesabını silen", self.notes()[0])
        self.assertEqual(billing.read("SELECT * FROM billing_subscriptions"), [])

    def test_a_second_subscription_is_ended(self):
        first, asked = self.order(), self.ending()
        self.send(self.subscription(first))
        second = self.subscription(billing.save_order(self.user["user_id"], "paddle", "€3.99", "tr"), event_id="evt_second")
        second["data"]["id"] = "sub_01hv8x29kz0t586xy6zn1a62xx"
        self.send(second)
        self.assertTrue(self.wait_for(lambda: len([row for row in billing.subscriptions(self.user["user_id"]) if row["status"] == "ended"]) == 1))
        self.assertEqual(asked[0][0], "/subscriptions/sub_01hv8x29kz0t586xy6zn1a62xx/cancel")
        self.assertIn("iki kez", self.notes()[0])
        self.assertTrue(self.state()["plus"])

    def test_the_owner_hears_when_ending_fails(self):
        order_id, now = self.order(), time.time()
        self.ending(works=False)
        self.send(self.subscription(order_id, at=now - 60))
        self.send(self.paid(order_id, now - 60))
        with patch.object(billing.asyncio, "sleep", AsyncMock()):
            self.send(self.refund(399, "evt_all"))
            self.assertFalse(self.state()["plus"])  # Closed for the player whatever the provider answers.
            self.assertTrue(self.wait_for(self.notes))
        self.assertIn("kapatılamadı", self.notes()[0])
        asked = self.ending()  # Paddle answers again. After a restart the rest is done.
        self.client.portal.call(billing.finish_stops)
        self.assertEqual((len(asked), self.notes(), self.state()["plus"]), (1, [], False))
        self.client.portal.call(billing.finish_stops)
        self.assertEqual(len(asked), 1)

    def test_a_lost_answer_does_not_keep_the_account(self):
        self.send(self.subscription(self.order()))

        async def call(_, method, path, body=None):
            if method == "POST":
                raise billing.BillingError()  # Ended there the first time, but we never heard.
            return {**self.subscription(None, "canceled", ends=None)["data"], "updated_at": rfc(time.time() + 1)}

        with patch.object(billing_paddle.PROVIDER.__class__, "call", call):
            self.assertEqual(self.client.post("/api/account/delete", json={"confirm": True, "password": PASSWORD}).status_code, 200)

    def test_a_gift_does_not_hide_a_purchase(self):
        billing.gift(self.user["user_id"], 5)
        found = billing_paddle.PROVIDER.subscription({**self.subscription(self.order())["data"], "updated_at": rfc(time.time())})
        with patch.object(billing_paddle.PROVIDER.__class__, "bought", AsyncMock(return_value=found)):
            self.assertFalse(self.post("/confirm", transaction_id=TXN).json()["subscription"]["gift"])

    def test_prices_are_not_asked_again_and_again(self):
        with patch.object(billing_paddle.PROVIDER.__class__, "call", AsyncMock(side_effect=billing.BillingError())) as call:
            self.assertEqual([self.client.get("/api/billing/offer").status_code for _ in range(3)], [502] * 3)
        self.assertEqual(call.await_count, 1)

    def test_strange_times_in_a_signature(self):
        for stamp in ("9" * 400, "9" * 5000, "", "١٢٣"):
            answer = self.client.post("/api/billing/webhook/paddle", content=b"{}", headers={"paddle-signature": f"ts={stamp};h1=0".encode()})
            self.assertEqual(answer.status_code, 400, stamp[:10])

    def test_grace_for_late_renewals_and_refused_cards(self):
        now = int(time.time())
        row = {"provider": "paddle", "since": now, "ends_at": None}
        until = lambda **values: (billing.valid_until({**row, "period_end": now, **values}) - now) / billing.DAY
        self.assertEqual((until(status="active"), until(status="past_due"), until(status="paused"), until(status="ended")), (3, 7, -now / billing.DAY, -now / billing.DAY))
        self.assertEqual(until(status="active", ends_at=now), 0)

    def test_an_overdue_renewal_is_looked_up(self):
        order_id, now = self.order(), time.time()
        self.send(self.subscription(order_id, at=now - 31 * billing.DAY, ends=30))
        answer = {**self.subscription(order_id)["data"], "updated_at": rfc(now), "custom_data": None}
        with patch.object(billing_paddle.PROVIDER.__class__, "call", AsyncMock(return_value=answer)) as call:
            self.assertGreater(self.state()["subscription"]["renews_at"], now + 25 * billing.DAY)
            self.state()
        self.assertEqual(call.await_count, 1)

    def test_calls_to_paddle(self):
        order_id = None

        async def call(_, method, path, body=None):
            nonlocal order_id
            if path == "/pricing-preview":
                return {"currency_code": "EUR", "details": {"line_items": [{"formatted_totals": {"total": "€3.99"}}]}}
            if path == "/transactions":
                order_id = body["custom_data"]["order_id"]
                return {"id": TXN}
            if path == f"/transactions/{TXN}":
                return {"status": "completed", "subscription_id": SUB}
            data = self.subscription(order_id)["data"]
            if path.endswith("/cancel"):
                data["scheduled_change"] = {"action": "cancel", "effective_at": data["current_billing_period"]["ends_at"]}
            if path.endswith("/portal-sessions"):
                return {"urls": {"general": {"overview": "https://customer-portal.paddle.com/x"}}}
            return {**data, "updated_at": rfc(time.time())}

        with patch.object(billing_paddle.PROVIDER.__class__, "call", call):
            self.assertEqual(self.post("/checkout", accepted=True, price="€3.99", lang="tr").json(), {"transaction_id": TXN})
            self.assertTrue(self.post("/confirm", transaction_id=TXN).json()["plus"])
            self.assertIsNotNone(self.post("/cancel").json()["subscription"]["ends_at"])
            self.assertIsNone(self.post("/resume").json()["subscription"]["ends_at"])
            self.assertEqual(self.post("/portal").json(), {"url": "https://customer-portal.paddle.com/x"})

    def test_only_the_checkout_page_may_load_paddle(self):
        page = self.client.get("/plus")
        self.assertIn("https://cdn.paddle.com/paddle/v2/paddle.js", page.text)
        self.assertIn("https://buy.paddle.com", page.headers["content-security-policy"])
        self.assertNotIn("pdl_live", page.text)
        self.assertNotIn("paddle", self.client.get("/").headers["content-security-policy"])

    def test_practice_keys_are_for_the_owner_on_the_live_site(self):
        keys = {"RENDER": "true", "PADDLE_API_KEY": "pdl_sdbx_apikey_x", "PADDLE_CLIENT_TOKEN": "test_x"}
        with patch.dict("os.environ", keys):
            self.assertFalse(billing.on_sale())
            self.assertFalse(billing.open_for({"steam_id": "76561198000000001"}))
            self.assertTrue(billing.open_for({"steam_id": "76561199158267709"}))
        with patch.dict("os.environ", {**keys, "PADDLE_CLIENT_TOKEN": "live_x"}):
            self.assertIsNone(billing.provider())


if __name__ == "__main__":
    unittest.main()
