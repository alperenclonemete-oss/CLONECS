import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

import account_store as store
import main
import security
from match_tracking import init_tracking

PASSWORD = "Example-only-123"
STEAM_ID = "76561198000000001"


class SecurityTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(store, "DB_PATH", Path(temp) / "accounts.sqlite"))
        self.enterContext(patch.dict("os.environ", {"PUBLIC_BASE_URL": "https://vantap.example"}))
        store.init_database()
        init_tracking()
        self.reset()
        self.addCleanup(self.reset)
        self.client = self.enterContext(TestClient(main.app))

    def reset(self):
        security.limiter.clear()
        main._session_checks.clear()

    def sign_in(self, name="player_one"):
        user = store.create_user(name, PASSWORD)
        self.client.cookies.set("cs2coach_session", store.create_session(user["user_id"]))
        return user

    def login(self, name, password, **headers):
        return self.client.post("/api/account/login", json={"username": name, "password": password}, headers=headers)

    def test_headers_and_hidden_documentation(self):
        page = self.client.get("/")
        self.assertIn("script-src 'self';", page.headers["content-security-policy"])
        self.assertEqual(page.headers["x-frame-options"], "DENY")
        self.assertEqual(page.headers["cache-control"], "no-cache")
        self.assertEqual(self.client.get("/static/training.js").headers["cache-control"], "no-cache")
        self.assertNotIn("cache-control", self.client.get("/static/vantap-icon-192.png").headers)
        self.assertNotIn("strict-transport-security", page.headers)
        self.assertEqual(self.client.get("/api/account").headers["cache-control"], "no-store")
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.client.get(path).status_code, 404)

    def test_pages_have_no_inline_scripts(self):
        static = Path(main.BASE_DIR) / "static"
        for file in [*static.glob("*.html"), *static.glob("*.js")]:
            self.assertNotRegex(file.read_text(encoding="utf-8"), r"""(?i)<[^>]*\son(?:error|load|click)=["']""", file.name)
        for file in static.glob("*.html"):
            self.assertNotRegex(file.read_text(encoding="utf-8"), r"(?i)<script(?![^>]*\ssrc=)", file.name)

    def test_password_guessing_is_stopped_per_address(self):
        store.create_user("victim", PASSWORD)
        for _ in range(30):
            self.assertEqual(self.login("victim", "wrong").status_code, 401)
        blocked = self.login("victim", PASSWORD)
        self.assertEqual(blocked.status_code, 429)
        self.assertGreater(int(blocked.headers["retry-after"]), 0)

    def test_password_guessing_is_stopped_across_addresses(self):
        store.create_user("victim", PASSWORD)
        with patch.dict("os.environ", {"RENDER": "true"}):
            codes = [self.login("victim", "wrong", **{"cf-connecting-ip": f"9.9.{i}.1"}).status_code for i in range(31)]
        self.assertEqual(codes, [401] * 30 + [429])

    def test_successful_login_clears_the_name_counter(self):
        store.create_user("player_one", PASSWORD)
        for _ in range(3):
            self.login("player_one", "wrong")
        self.assertEqual(self.login("player_one", PASSWORD).status_code, 200)
        self.assertNotIn(("login-name", "player_one"), security.limiter._hits)

    def test_forwarded_header_cannot_reset_limits(self):
        client = ("10.0.0.1", 1)
        with patch.dict("os.environ", {"RENDER": "true"}):
            self.assertEqual(security.client_ip({"x-forwarded-for": "1.1.1.1", "cf-connecting-ip": "9.9.9.9"}, client), "9.9.9.9")
            self.assertEqual(security.client_ip({"cf-connecting-ip": "2001:db8:1:2:3::4"}, client), "2001:db8:1:2::")
        with patch.dict("os.environ", {"RENDER": ""}):
            self.assertEqual(security.client_ip({"cf-connecting-ip": "9.9.9.9"}, client), "10.0.0.1")

    def test_unknown_names_cost_the_same_as_wrong_passwords(self):
        with patch.object(store, "verify_password", wraps=store.verify_password) as verify:
            self.assertEqual(self.login("nobody", PASSWORD).status_code, 401)
        verify.assert_called_once()

    def test_weak_passwords_are_refused(self):
        for password in ("password123", "12345678", "aaaaaaaa", "player_one", "Galatasaray1905"):
            response = self.client.post("/api/account/register", json={"username": "player_one", "password": password})
            self.assertEqual(response.status_code, 400, password)
        self.assertEqual(self.client.post("/api/account/register", json={"username": "player_one", "password": PASSWORD}).status_code, 200)

    def test_provider_quota_requires_a_session(self):
        paths = ("/api/player?nickname=test", "/api/player/p1/matches", "/api/player/p1/stats",
                 "/api/player/p1/match-stats", "/api/match/m1", "/api/match/m1/stats")
        provider = AsyncMock(return_value={})
        with patch("main.faceit_get", provider):
            for path in paths:
                self.assertEqual(self.client.get(path).status_code, 401, path)
            self.assertEqual(self.client.post("/api/coach-report", json={}).status_code, 401)
            provider.assert_not_called()
            self.sign_in()
            for path in paths:
                self.assertEqual(self.client.get(path).status_code, 200, path)
            self.assertEqual(self.client.post("/api/coach-report", json={}).status_code, 200)
            calls = provider.call_count
            for path in ("/api/player/p1%3Fx=1/stats", "/api/match/m1%23", "/api/match/a.b"):
                self.assertEqual(self.client.get(path).status_code, 422, path)
            self.assertEqual(provider.call_count, calls)

    def test_logout_ends_the_cached_session(self):
        self.sign_in()
        token = self.client.cookies["cs2coach_session"]
        with patch("main.faceit_get", AsyncMock(return_value={})):
            self.assertEqual(self.client.get("/api/match/m1").status_code, 200)
            self.client.post("/api/account/logout")
            self.client.cookies.set("cs2coach_session", token)
            self.assertEqual(self.client.get("/api/match/m1").status_code, 401)

    def other_device(self, user):
        token = store.create_session(user["user_id"])
        self.assertIsNotNone(store.get_user_for_session(token))
        return token

    def change(self, current, new):
        return self.client.post("/api/account/password", json={"current_password": current, "new_password": new})

    def test_password_change_ends_other_sessions(self):
        self.assertEqual(self.change(PASSWORD, "Another-pass-9").status_code, 401)
        user = self.sign_in()
        bystander = self.other_device(store.create_user("player_two", PASSWORD))
        thief, old = self.other_device(user), self.client.cookies["cs2coach_session"]
        with patch("main.faceit_get", AsyncMock(return_value={})):
            self.assertEqual(self.client.get("/api/match/m1").status_code, 200)  # Fills the short session cache.
        changed = self.change(PASSWORD, "Another-pass-9")
        self.assertEqual(changed.status_code, 200)
        self.assertNotIn("password", changed.text)
        fresh = changed.cookies["cs2coach_session"]
        self.assertNotIn(old, main._session_checks)
        self.assertIsNone(store.get_user_for_session(thief))
        self.assertIsNone(store.get_user_for_session(old))
        self.assertEqual(store.get_user_for_session(fresh)["user_id"], user["user_id"])
        self.assertIsNotNone(store.get_user_for_session(bystander))
        self.assertEqual(self.login("player_one", PASSWORD).status_code, 401)
        self.assertEqual(self.login("player_one", "Another-pass-9").status_code, 200)

    def test_refused_password_change_keeps_everything(self):
        thief = self.other_device(self.sign_in())
        for current, new in (("wrong-pass", "Another-pass-9"), (PASSWORD, PASSWORD), (PASSWORD, "password123"),
                             (PASSWORD, "short"), (None, "Another-pass-9"), (PASSWORD, 12345678)):
            self.assertEqual(self.change(current, new).status_code, 400, (current, new))
        self.assertIsNotNone(store.get_user_for_session(thief))
        self.assertIsNotNone(store.authenticate_user("player_one", PASSWORD))

    def test_current_password_cannot_be_guessed(self):
        self.sign_in()
        codes = [self.change("wrong-pass", "Another-pass-9").status_code for _ in range(11)]
        self.assertEqual(codes, [400] * 10 + [429])

    def test_steam_only_account_has_no_password_to_change(self):
        user = store.upsert_steam_user(STEAM_ID, "Steam Player", None)
        self.client.cookies.set("cs2coach_session", store.create_session(user["user_id"]))
        self.assertEqual(self.change(PASSWORD, "Another-pass-9").status_code, 409)

    def test_logout_everywhere(self):
        self.assertEqual(self.client.post("/api/account/logout-all").status_code, 401)
        user = self.sign_in()
        bystander = self.other_device(store.create_user("player_two", PASSWORD))
        phone, here = self.other_device(user), self.client.cookies["cs2coach_session"]
        with patch("main.faceit_get", AsyncMock(return_value={})):
            self.client.cookies.set("cs2coach_session", phone)
            self.assertEqual(self.client.get("/api/match/m1").status_code, 200)
            self.client.cookies.set("cs2coach_session", here)
            self.assertFalse(self.client.post("/api/account/logout-all").json()["authenticated"])
            self.client.cookies.set("cs2coach_session", phone)
            self.assertEqual(self.client.get("/api/match/m1").status_code, 401)
        self.assertIsNone(store.get_user_for_session(here))
        self.assertIsNotNone(store.get_user_for_session(bystander))

    def test_other_sites_cannot_change_state(self):
        for headers in ({"origin": "https://evil.example"}, {"origin": "null"}, {"sec-fetch-site": "cross-site"}):
            self.assertEqual(self.client.post("/api/account/logout", headers=headers).status_code, 403)
        for origin in ("http://testserver", "https://vantap.example"):
            self.assertEqual(self.client.post("/api/account/logout", headers={"origin": origin}).status_code, 200)

    def test_large_bodies_are_refused(self):
        big = b'{"username":"' + b"a" * 70000 + b'"}'
        self.assertEqual(self.client.post("/api/account/login", content=big).status_code, 413)
        self.assertEqual(self.client.post("/api/account/login", content=iter([big[:40000], big[40000:]])).status_code, 413)

    def test_hosted_cookies_are_https_only(self):
        store.create_user("player_one", PASSWORD)
        with patch.dict("os.environ", {"RENDER": "true", "COOKIE_SECURE": ""}):
            response = self.login("player_one", PASSWORD)
        cookie = response.headers["set-cookie"].lower()
        for flag in ("secure", "httponly", "samesite=strict"):
            self.assertIn(flag, cookie)
        self.assertIn("strict-transport-security", response.headers)

    def steam_callback(self, signed):
        base = "https://vantap.example"
        state = self.client.get("/api/auth/steam", follow_redirects=False).cookies["steam_oauth_state"]
        # The cookie is set explicitly because its path is scoped to the login routes.
        identity = "https://steamcommunity.com/openid/id/" + STEAM_ID
        params = {"state": state, "openid.mode": "id_res", "openid.signed": signed, "openid.claimed_id": identity, "openid.identity": identity,
                  "openid.op_endpoint": main.STEAM_OPENID_URL, "openid.return_to": f"{base}/api/auth/steam/callback?state={state}"}
        steam = AsyncMock()
        steam.__aenter__.return_value.post.return_value = MagicMock(status_code=200, text="ns:x\nis_valid:true\n")
        with patch("main.httpx.AsyncClient", return_value=steam), patch("main.steam_player_summary", AsyncMock(return_value=None)):
            return self.client.get("/api/auth/steam/callback", params=params, follow_redirects=False).headers["location"]

    def test_steam_identity_must_be_signed(self):
        self.assertIn("reason=verify", self.steam_callback("op_endpoint,return_to,response_nonce"))
        self.assertIn("steam_login=success", self.steam_callback("signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle"))

    def test_new_postgres_tables_are_locked_once(self):
        cur = MagicMock()
        cur.fetchone.side_effect = [{"relrowsecurity": False}, {"relrowsecurity": True}]
        with patch.object(store, "DATABASE_URL", "postgresql://example"):
            store.protect_tables(cur, "first_table", "second_table")
        statements = [call.args[0] for call in cur.execute.call_args_list]
        self.assertEqual([s for s in statements if s.startswith("ALTER")], ["ALTER TABLE first_table ENABLE ROW LEVEL SECURITY"])
