import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

import account_store as store
import billing
import main
import security
import training_plus
import weekly_report as weekly

NOW = 1_800_000_000
DAY = 86400


def item(days, kills=20, deaths=10, adr=80, result="1", name="de_mirage"):
    return {"stats": {"Match Finished At": (NOW - days * DAY) * 1000, "Map": name, "Result": result, "Kills": str(kills), "Deaths": str(deaths), "ADR": str(adr), "Headshots %": "50"}}


class ReportTests(unittest.TestCase):
    def test_two_weeks_side_by_side(self):
        items = [item(1), item(2, 10, 10, 60, "0", "de_nuke"), item(3), *(item(8 + n, 10, 10, 60, "0") for n in range(3)), item(40), {"stats": {"Map": "de_mirage"}}]
        found = weekly.report(weekly.faceit_rows(items), NOW)
        self.assertEqual(found["this"], {"matches": 3, "won": 2, "adr": 73.3, "hs": 50, "kd": 1.67})
        self.assertEqual(found["changes"], {"adr": 13.3, "kd": 0.67, "hs": 0})
        self.assertEqual([(row["map"], row["matches"], row["won"]) for row in found["maps"]], [("mirage", 2, 2), ("nuke", 1, 0)])
        self.assertEqual([week["matches"] for week in found["weeks"]], [0, 0, 3, 3])
        self.assertEqual(found["best"]["adr"], 80)

    def test_little_or_broken_data_makes_no_claims(self):
        few = weekly.report(weekly.faceit_rows([item(1), item(9)]), NOW)
        self.assertEqual(few["changes"], {})
        broken = weekly.faceit_rows([{"stats": {"Match Finished At": NOW * 1000, "ADR": "x", "Kills": None}}])
        self.assertEqual(weekly.report(broken, NOW)["this"], {"matches": 1, "won": None, "adr": None, "hs": None, "kd": None})
        self.assertEqual(weekly.report([], NOW)["best"], None)
        demo = weekly.steam_rows([{"status": "complete", "created_at": NOW, "result": {"map": "de_nuke", "kills": 20, "deaths": 10, "adr": 90.5, "hs_percent": 40}}, {"status": "failed", "result": None}])
        self.assertEqual(weekly.report(demo, NOW)["this"], {"matches": 1, "won": None, "adr": 90.5, "hs": 40, "kd": 2})


class CalendarTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(store, "DB_PATH", Path(temp) / "accounts.sqlite"))
        self.enterContext(patch.dict("os.environ", {"BILLING_PROVIDER": ""}))
        security.forget_counts()
        training_plus._reports.clear()
        self.client = self.enterContext(TestClient(main.app))
        self.user = store.create_user("player_one", "Example-only-123")
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))

    def test_the_calendar_is_kept_on_the_account(self):
        save = lambda **plan: self.client.put("/api/training/calendar", json=plan)
        for bad in ({"days": [7]}, {"days": [True]}, {"days": "1"}, {"minutes": 31}, {"start": "25:00"}, {"start": "9:00"}, {"start": "20:00\nX:1"}):
            self.assertEqual(save(**{"days": [0], "minutes": 30, "start": "20:00", **bad}).status_code, 400, bad)
        self.assertEqual(self.client.get("/api/training/calendar.ics").status_code, 404)
        self.assertEqual(save(days=[4, 0, 4], minutes=45, start="21:30").json(), {"calendar": {"days": [0, 4], "minutes": 45, "start": "21:30"}})
        file = self.client.get("/api/training/calendar.ics?lang=en").text
        self.assertIn("RRULE:FREQ=WEEKLY;BYDAY=MO,FR\r\nSUMMARY:CS2 training\r\n", file)
        self.assertEqual(store.export_user(self.user["user_id"])["calendar"][0]["start"], "21:30")
        self.assertEqual(save(days=[], minutes=30, start="20:00").json(), {"calendar": None})

    def test_the_first_event_is_a_training_day(self):
        file = training_plus.ics({"days": [2], "minutes": 30, "start": "09:05"}, "x", datetime(2026, 12, 24, 15))
        self.assertIn("DTSTART:20261230T090500\r\nDURATION:PT30M", file)

    def test_report_endpoint(self):
        self.assertEqual(self.client.get("/api/training/week").json()["source"], None)
        store.save_faceit_nickname(self.user["user_id"], "player")
        faceit = AsyncMock(side_effect=[{"player_id": "abc"}, {"items": [item(1)]}])
        with patch("main.faceit_get", faceit), patch("training_plus.time.time", return_value=NOW):
            for _ in range(2):  # The second one comes from memory.
                self.assertEqual(self.client.get("/api/training/week").json()["this"]["matches"], 1)
        self.assertEqual(faceit.await_count, 2)


class OwnerTests(unittest.TestCase):
    def test_only_the_owner_sees_the_numbers_and_never_a_value(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(store, "DB_PATH", Path(temp) / "a.sqlite"), \
                patch.dict("os.environ", {"RESEND_API_KEY": "very-secret", "OPERATOR_NAME": "Test Owner", "BILLING_PROVIDER": ""}), TestClient(main.app) as client:
            security.forget_counts()
            self.assertEqual(client.get("/admin").status_code, 200)
            self.assertEqual(client.get("/api/admin/status").status_code, 403)
            user = store.upsert_steam_user("76561199158267709", "Owner", None)
            client.cookies.set("cs2coach_session", store.create_session(user["user_id"]))
            answer = client.get("/api/admin/status")
            self.assertEqual(answer.json()["numbers"]["users"], 1)
            self.assertNotIn("very-secret", answer.text)
            self.assertNotIn("Test Owner", answer.text)
            self.assertEqual(client.post("/api/admin/gift", json={"name": "76561199158267709", "days": 5}).status_code, 403)
            send, editor = AsyncMock(return_value=True), {"x-lineup-editor": "1"}
            with patch("mail.send", send), patch("lineup_admin.persistent_storage_configured", return_value=True):
                self.assertEqual(client.post("/api/admin/mail-test", json={"to": "me@example.com"}).status_code, 403)
                for wrong in ({}, {"to": "nobody"}, {"to": "a@example.com,b@example.com"}):
                    self.assertEqual(client.post("/api/admin/mail-test", json=wrong, headers=editor).status_code, 400, wrong)
                send.assert_not_awaited()
                self.assertEqual(client.post("/api/admin/mail-test", json={"to": " Me@Example.com "}, headers=editor).status_code, 200)
                self.assertEqual(send.await_args.args[:2], ("me@example.com", "test"))
                send.return_value = False
                self.assertEqual(client.post("/api/admin/mail-test", json={"to": "me@example.com"}, headers=editor).status_code, 502)
            with patch("lineup_admin.persistent_storage_configured", return_value=True):
                given = client.post("/api/admin/gift", json={"name": "76561199158267709", "days": 5}, headers={"x-lineup-editor": "1"})
            self.assertEqual(given.status_code, 200)
            self.assertTrue(billing.best(billing.subscriptions(user["user_id"])))


if __name__ == "__main__":
    unittest.main()
