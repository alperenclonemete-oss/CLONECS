"""New passwords through a letter or through Steam, proof of an address, and the player's own copy of the data."""
import asyncio
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from fastapi.testclient import TestClient

import account_store as store
import mail
import main
import security

PASSWORD, NEW = "Example-only-123", "Another-one-456"
ENV = {"OPERATOR_NAME": "Test Owner", "CONTACT_EMAIL": "hello@vantap.example", "PUBLIC_BASE_URL": "https://vantap.example",
       "RESEND_API_KEY": "key", "MAIL_FROM": "vantap <no-reply@mail.vantap.example>", "BILLING_PROVIDER": ""}
STEAM_ID = "76561198000000001"


class LinkTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(store, "DB_PATH", Path(temp) / "accounts.sqlite"))
        self.enterContext(patch.dict("os.environ", ENV))
        self.letters = self.enterContext(patch.object(mail, "send", AsyncMock(return_value=True)))
        security.forget_counts()
        self.addCleanup(security.forget_counts)
        self.client = self.enterContext(TestClient(main.app))
        self.user = store.create_user("player_one", PASSWORD, "player@example.com")

    def post(self, path, **body):
        answer = self.client.post("/api/account/" + path, json=body)
        self.client.portal.call(self.settle)
        return answer

    async def settle(self):
        await asyncio.gather(*main._later)

    def token(self):
        return re.search(r"#\w+=([\w-]+)", self.letters.await_args.args[3])[1]

    def test_a_letter_renews_the_password_once(self):
        old = store.create_session(self.user["user_id"])
        self.assertEqual(self.post("forgot", name="Player@example.com", lang="tr").json(), {"ok": True})
        to, kind, lang, link = self.letters.await_args.args
        self.assertEqual((to, kind, lang, link.split("=")[0]), ("player@example.com", "reset", "tr", "https://vantap.example/#reset"))
        token = self.token()
        for easy in ("password1", "player_one"):
            self.assertEqual(self.post("reset", token=token, password=easy).status_code, 400)
        done = self.post("reset", token=token, password=NEW)
        self.assertEqual((done.status_code, done.json()["email_verified"]), (200, True))
        self.assertIsNone(store.get_user_for_session(old))
        self.assertEqual(self.letters.await_args.args[1], "changed")
        self.assertEqual(self.post("reset", token=token, password=NEW).json()["detail"], store.OLD_LINK)
        self.assertIsNone(store.authenticate_user("player_one", PASSWORD))
        self.assertTrue(store.authenticate_user("player_one", NEW))

    def test_nobody_learns_who_has_an_account(self):
        self.assertEqual(self.post("forgot", name="stranger@example.com").json(), {"ok": True})
        self.letters.assert_not_awaited()
        for _ in range(5):
            self.post("forgot", name="stranger@example.com")
        self.assertEqual(self.post("forgot", name="stranger@example.com").status_code, 429)

    def test_links_end(self):
        token = store.create_link(self.user["user_id"], "reset", "player@example.com")
        with patch("account_store.time.time", return_value=__import__("time").time() + 3601):
            self.assertRaises(ValueError, store.reset_password, token, NEW)
        first, second, third = (store.create_link(self.user["user_id"], "reset") for _ in range(3))
        self.assertRaises(ValueError, store.verify_email, second, self.user["user_id"])  # A link works only for what it was sent for.
        store.reset_password(first, NEW)  # A stranger asking for more letters does not end the first one.
        self.assertRaises(ValueError, store.reset_password, third, NEW)  # Using one ends the others.
        second = store.create_link(self.user["user_id"], "reset")
        store.save_email(self.user["user_id"], "new@example.com", False)
        self.assertRaises(ValueError, store.reset_password, second, NEW)
        # A letter written while the address was being changed went to the old one.
        late = store.create_link(self.user["user_id"], "reset", "player@example.com")
        self.assertRaises(ValueError, store.reset_password, late, NEW)
        # An invented link costs no password calculation.
        with patch.object(store, "hash_password", side_effect=AssertionError):
            self.assertEqual(self.post("reset", token="invented", password=NEW).status_code, 400)

    def test_only_the_account_itself_confirms_its_address(self):
        link = store.create_link(self.user["user_id"], "verify", "player@example.com")
        self.assertEqual(self.post("verify", token=link).status_code, 401)
        other = store.create_user("other_one", PASSWORD, "other@example.com")
        self.client.cookies.set("cs2coach_session", store.create_session(other["user_id"]))
        self.assertEqual(self.post("verify", token=link).json()["detail"], store.OTHER_ACCOUNT)
        self.assertIsNone(store.get_user(self.user["user_id"])["email_verified_at"])
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))
        self.assertEqual(self.post("verify", token=link).status_code, 200)  # Still there for its owner.

    def test_a_letter_that_was_not_sent_is_not_promised(self):
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))
        self.assertEqual([self.post("verify/send").status_code for _ in range(5)], [200] * 5)
        security.limiter.clear()
        self.assertEqual(self.post("verify/send").status_code, 503)  # Five a day for one account.
        security.forget_counts()
        self.letters.return_value = False
        self.assertEqual(self.post("verify/send").status_code, 503)

    def test_two_accounts_ask_for_one_steam(self):
        other = store.create_user("other_one", PASSWORD)["user_id"]
        store.link_steam_account(self.user["user_id"], STEAM_ID, "a", None)
        self.assertRaisesRegex(ValueError, store.STEAM_TAKEN, store.link_steam_account, other, STEAM_ID, "b", None)
        with patch.object(store, "_link_steam_account", side_effect=Exception("duplicate key value violates unique constraint")):
            self.assertRaisesRegex(ValueError, store.STEAM_TAKEN, store.link_steam_account, other, STEAM_ID, "b", None)

    def test_steam_cannot_hold_an_address_it_never_proved(self):
        steam = store.upsert_steam_user(STEAM_ID, "Player", None)["user_id"]
        store.save_email(steam, "wanted@example.com", True)
        self.assertRaises(ValueError, store.create_user, "PLAYER_ONE", PASSWORD, "wanted@example.com")
        self.assertEqual(store.get_user(steam)["email"], "wanted@example.com")  # A refused sign-up changes nothing.
        store.create_user("real_owner", PASSWORD, "wanted@example.com")
        self.assertIsNone(store.get_user(steam)["email"])
        self.assertEqual([row["granted"] for row in store.export_user(steam)["consents"] if row["kind"] == "mail"], [1, 0])
        self.assertRaisesRegex(ValueError, store.OLD_LINK, store.verify_email, store.create_link(steam, "verify", "wanted@example.com"), steam)
        store.save_email(steam, "mine@example.com", False)
        store.verify_email(store.create_link(steam, "verify", "mine@example.com"), steam)
        self.assertRaises(ValueError, store.save_email, self.user["user_id"], "mine@example.com", False)

    def test_the_old_address_hears_about_a_new_one(self):
        user_id = self.user["user_id"]
        store.verify_email(store.create_link(user_id, "verify", "player@example.com"), user_id)
        self.client.cookies.set("cs2coach_session", store.create_session(user_id))
        self.post("email", email="new@example.com", password=PASSWORD)
        self.assertEqual([call.args[:2] for call in self.letters.await_args_list], [("player@example.com", "moved"), ("new@example.com", "verify")])
        self.post("forgot", name="new@example.com")
        self.assertEqual(self.letters.await_args.kwargs["name"], "vantap")  # Not proven, so no name of anybody's choice.

    def test_steam_of_whoever_typed_the_address_first_is_let_go(self):
        store.link_steam_account(self.user["user_id"], STEAM_ID, "stranger", None)
        store.reset_password(store.create_link(self.user["user_id"], "reset", "player@example.com"), NEW)
        self.assertIsNone(store.find_user(steam_id=STEAM_ID))
        # From now on the address is proven, so a Steam account linked later stays.
        store.link_steam_account(self.user["user_id"], STEAM_ID, "player", None)
        store.reset_password(store.create_link(self.user["user_id"], "reset", "player@example.com"), PASSWORD)
        self.assertEqual(store.find_user(steam_id=STEAM_ID)["user_id"], self.user["user_id"])

    def test_a_new_address_needs_the_password_and_a_proof(self):
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))
        self.assertEqual(self.post("email", email="new@example.com").status_code, 400)
        self.assertEqual(self.post("email", email="player@example.com", mail=True).status_code, 200)  # Same address, no password.
        self.letters.assert_not_awaited()
        self.assertFalse(self.post("email", email="new@example.com", password=PASSWORD).json()["email_verified"])
        self.assertEqual(self.letters.await_args.args[:2], ("new@example.com", "verify"))
        self.assertEqual(self.post("verify", token=self.token()).status_code, 200)
        self.assertTrue(self.client.get("/api/account").json()["email_verified"])

    def test_without_a_mail_service_the_page_says_so(self):
        with patch.dict("os.environ", {"RESEND_API_KEY": ""}):
            self.assertEqual(self.post("forgot", name="player_one").status_code, 503)
            self.assertNotIn('id="forgotForm"', self.client.get("/").text)
        self.assertIn('id="forgotForm"', self.client.get("/").text)

    def steam(self, state=None, meanwhile=None):
        state = state or self.client.get("/api/auth/steam?intent=reset", follow_redirects=False).cookies["steam_oauth_state"]
        identity = "https://steamcommunity.com/openid/id/" + STEAM_ID
        params = {"state": state, "openid.mode": "id_res", "openid.signed": "op_endpoint,claimed_id,identity,return_to,response_nonce", "openid.claimed_id": identity,
                  "openid.identity": identity, "openid.op_endpoint": main.STEAM_OPENID_URL, "openid.return_to": f"https://vantap.example/api/auth/steam/callback?state={state}"}
        steam = AsyncMock()
        steam.__aenter__.return_value.post.return_value = MagicMock(status_code=200, text="is_valid:true\n")
        with patch("main.httpx.AsyncClient", return_value=steam), patch("main.steam_player_summary", AsyncMock(return_value=None, side_effect=meanwhile)):
            return self.client.get("/api/auth/steam/callback", params=params, follow_redirects=False).headers["location"]

    def test_steam_renews_the_password_of_its_own_account(self):
        self.assertIn("reason=unknown", self.steam())
        self.assertIsNone(store.find_user(steam_id=STEAM_ID))  # No account appears by accident.
        store.link_steam_account(self.user["user_id"], STEAM_ID, "Player", None)
        token = self.steam().split("#reset=")[1]
        self.assertEqual(self.post("reset", token=token, password=NEW).status_code, 200)
        self.assertTrue(store.authenticate_user("player_one", NEW))

    def test_linking_steam_needs_the_password(self):
        start = lambda **body: self.client.post("/api/auth/steam/link", json=body)
        self.assertEqual(start(password=PASSWORD).status_code, 401)
        mine = store.create_session(self.user["user_id"])
        self.client.cookies.set("cs2coach_session", mine)
        self.assertEqual(self.client.get("/api/auth/steam?intent=link", follow_redirects=False).status_code, 422)  # The old way in.
        self.assertEqual([start().status_code, start(password="wrong").status_code], [400, 400])

        def begin():
            answer = start(password=PASSWORD)
            self.assertTrue(answer.json()["url"].startswith(main.STEAM_OPENID_URL + "?"))
            return answer.cookies["steam_oauth_state"]

        # The password is changed while Steam is being asked: the link must not come through.
        ended = self.steam(begin(), meanwhile=lambda _: store.change_password(self.user["user_id"], PASSWORD, NEW) and None)
        self.assertIn("reason=expired", ended)
        self.assertIsNone(store.get_user(self.user["user_id"])["steam_id"])
        store.change_password(self.user["user_id"], NEW, PASSWORD)
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))
        state = begin()
        self.assertIn("steam_login=linked", self.steam(state))
        self.assertEqual(store.get_user(self.user["user_id"])["steam_id"], STEAM_ID)
        self.assertIn("steam_login=error", self.steam(state))  # Once.

    def test_a_steam_link_ends_with_its_session(self):
        user_id, session = self.user["user_id"], store.create_session(self.user["user_id"])
        store.create_steam_login_state("begun", user_id, session)
        store.delete_session(session)
        self.assertIsNone(store.consume_steam_login_state("begun"))
        self.assertRaises(store.LinkEnded, store.create_steam_login_state, "late", user_id, session)
        # Steam was disconnected while a stranger was coming back from it.
        self.assertRaises(store.LinkEnded, store.create_link, user_id, "reset", None, STEAM_ID)

    def test_an_old_window_does_not_bring_back_the_address(self):
        user_id = self.user["user_id"]
        store.save_email(user_id, "new@example.com", False, "player@example.com")
        self.assertRaisesRegex(ValueError, store.EMAIL_MOVED, store.save_email, user_id, "player@example.com", True, "player@example.com")
        self.assertEqual(store.get_user(user_id)["email"], "new@example.com")

    def test_removing_steam_ends_what_it_opened(self):
        user_id = self.user["user_id"]
        store.link_steam_account(user_id, STEAM_ID, "stranger", None)
        stranger, letter = store.create_session(user_id), self.steam().split("#reset=")[1]
        self.client.cookies.set("cs2coach_session", store.create_session(user_id))
        removed = self.post("steam/disconnect", password=PASSWORD)
        self.assertEqual(removed.status_code, 200)
        self.assertTrue(store.get_user_for_session(removed.cookies["cs2coach_session"]))  # This browser goes on.
        self.assertIsNone(store.get_user_for_session(stranger))
        self.assertEqual(self.post("reset", token=letter, password=NEW).status_code, 400)

    def test_steam_only_accounts_are_signed_in(self):
        steam = store.upsert_steam_user(STEAM_ID, "Player", None)
        self.assertIn("steam_login=success", self.steam())
        store.save_email(steam["user_id"], "steam@example.com", False)
        self.post("forgot", name="steam@example.com")
        self.assertEqual(self.letters.await_args.args[1], "steam")

    def test_players_can_take_their_data(self):
        self.assertEqual(self.client.get("/api/account/export").status_code, 401)
        self.client.cookies.set("cs2coach_session", store.create_session(self.user["user_id"]))
        answer = self.client.get("/api/account/export")
        self.assertIn("attachment", answer.headers["content-disposition"])
        self.assertEqual(answer.json()["account"][0]["email"], "player@example.com")
        for secret in ("password", "hash", "token", "cipher"):
            self.assertNotIn(secret, answer.text)


class LetterTests(unittest.TestCase):
    def test_every_letter_reads_well_in_both_languages(self):
        for kind in mail.TEXT:
            for lang in ("tr", "de"):
                subject, text, body = mail.letter(kind, lang, "https://x/?a=1&b=2", name="<b>x</b>", price="€3.99", until="1.1.2027")
                self.assertNotIn("{", subject + text + body)
                self.assertNotIn("<b>x", body)

    def test_sending(self):
        security.forget_counts()
        self.addCleanup(security.forget_counts)
        client = AsyncMock()
        client.__aenter__.return_value.post.return_value = MagicMock(status_code=200)
        send = lambda: asyncio.run(mail.send("a@example.com", "reset", "tr", "https://x", name="x"))
        with patch.dict("os.environ", ENV), patch("mail.httpx.AsyncClient", return_value=client):
            self.assertTrue(send())
            sent = client.__aenter__.return_value.post.await_args.kwargs["json"]
            self.assertEqual((sent["to"], sent["reply_to"]), (["a@example.com"], "hello@vantap.example"))
            self.assertEqual([send() for _ in range(5)], [True] * 4 + [False])
        with patch.dict("os.environ", {"RESEND_API_KEY": ""}):
            self.assertFalse(send())

    def test_the_address_of_the_google_script(self):
        script = "AKfycb" + "x" * 60
        good = f"https://script.google.com/macros/s/{script}/exec"
        for address, wanted in ((good, good), (f" {good} ", good), (f"https://script.google.com/a/macros/vantap.example/s/{script}/exec", good),
                                (f"https://script.google.com/macros/s/{script}/dev", ""), (good.replace("google.com", "google.com.evil.example"), ""),
                                (good.replace("https", "http"), ""), ("https://script.google.com/home", ""), ("", "")):
            with patch.dict("os.environ", {"GOOGLE_MAIL_URL": address}):
                self.assertEqual(mail.google_address(), wanted, address)

    def test_new_addresses_cannot_use_up_the_days_letters(self):
        security.forget_counts()
        self.addCleanup(security.forget_counts)
        with patch.dict("os.environ", {**ENV, "GOOGLE_MAIL_URL": ""}), patch.dict(mail.DAILY, resend=10), patch.object(mail, "by_resend", AsyncMock(return_value="")):
            send = lambda kind, i: asyncio.run(mail.send(f"{kind}{i}@example.com", kind, "tr", "https://x", name="x"))
            self.assertEqual([send("verify", i) for i in range(8)], [True] * 6 + [False] * 2)
            self.assertEqual([send("reset", i) for i in range(5)], [True] * 4 + [False])

    def test_sending_through_our_google_mail(self):
        got = []

        def google(request):  # Like the real one: the script runs on the first address, its answer waits at the second.
            if request.url.host == "script.google.com":
                got.append(json.loads(request.content))
                return httpx.Response(302, headers={"location": "https://script.googleusercontent.com/macros/echo?key=1"})
            self.assertEqual(request.method, "GET")
            return self.reply

        real = httpx.AsyncClient
        env = {**ENV, "GOOGLE_MAIL_URL": "https://script.google.com/macros/s/AKfycb" + "x" * 60 + "/exec"}
        self.addCleanup(security.forget_counts)
        with patch.dict("os.environ", env), patch("mail.httpx.AsyncClient", lambda **options: real(transport=httpx.MockTransport(google), **options)):
            self.assertEqual(mail.sender(), "google")  # Also when Resend is set.
            for reply, sent in ((httpx.Response(200, json={"ok": True}), True), (httpx.Response(200, json={"ok": False}), False),
                                (httpx.Response(200, text="<html>Sign in</html>"), False), (httpx.Response(404, text="gone"), False)):
                self.reply = reply
                security.forget_counts()
                self.assertEqual(asyncio.run(mail.send("a@example.com", "reset", "tr", "https://x", name="x")), sent)
        self.assertEqual(got[0]["to"], "a@example.com")
        self.assertEqual(set(got[0]), {"to", "subject", "text", "html"})
        script = (Path(mail.__file__).parent / "tools/google-mail.gs").read_text(encoding="utf-8")
        with patch.dict("os.environ", {**env, "GOOGLE_MAIL_KEY": " secret "}), patch("mail.httpx.AsyncClient", lambda **options: real(transport=httpx.MockTransport(google), **options)):
            asyncio.run(mail.send("a@example.com", "reset", "tr", "https://x", name="x"))
        self.assertEqual(got[-1]["key"], "secret")
        for field in got[-1]:  # The script reads what we send.
            self.assertIn(f"m.{field}", script)


if __name__ == "__main__":
    unittest.main()
