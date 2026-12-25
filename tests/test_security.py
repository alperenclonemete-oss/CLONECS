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
        self.enterContext(patch.dict("os.environ", {"PUBLIC_BASE_URL": "https://vantap.example", "OPERATOR_NAME": "Test <Owner>", "CONTACT_EMAIL": "hello@vantap.example",
                                                    "RESEND_API_KEY": "", "BILLING_PROVIDER": ""}))
        store.init_database()
        init_tracking()
        self.reset()
        self.addCleanup(self.reset)
        self.client = self.enterContext(TestClient(main.app))

    def reset(self):
        security.forget_counts()
        main._session_checks.clear()

    def sign_in(self, name="player_one"):
        user = store.create_user(name, PASSWORD)
        self.client.cookies.set("cs2coach_session", store.create_session(user["user_id"]))
        return user

    def login(self, name, password, **headers):
        return self.client.post("/api/account/login", json={"username": name, "password": password}, headers=headers)

    def form(self, **changes):
        return {"username": "player_one", "email": "Player@Example.com", "password": PASSWORD, "terms": True, "mail": False, **changes}

    def register(self, **changes):
        return self.client.post("/api/account/register", json=self.form(**changes))

    def consents(self):
        with store.connection() as conn, store.db_cursor(conn) as cur:
            cur.execute("SELECT kind, granted, version FROM coach_consents ORDER BY rowid")
            return [(row["kind"], row["granted"]) for row in cur.fetchall() if row["version"] == store.LEGAL_VERSION]

    def test_sign_up_needs_an_address_and_the_terms(self):
        for email in ("", None, "a@b", "a b@example.com", "a@example..com", "<a>@example.com", "a" * 250 + "@example.com"):
            self.assertEqual(self.register(email=email).status_code, 400, email)
        for terms in (False, None, "on"):
            self.assertEqual(self.register(terms=terms).status_code, 400, terms)
        security.forget_counts()
        account = self.register(mail="on").json()
        self.assertEqual((account["email"], account["mail"]), ("player@example.com", False))
        self.assertEqual(self.consents(), [("terms", 1)])
        taken = self.register(username="player_two")
        self.assertEqual((taken.status_code, taken.json()["detail"]), (409, store.EMAIL_TAKEN))
        self.assertIn("kullanıcı adı", self.register(email="other@example.com").json()["detail"])

    def test_either_name_signs_in(self):
        account = self.register(mail=True).json()
        for name in ("player_one", "PLAYER@example.com"):
            data = self.login(name, PASSWORD).json()
            self.assertEqual((data["account_id"], data["email"], data["mail"]), (account["account_id"], "player@example.com", True))
        self.assertEqual(self.login("player@example.com", "Wrong-one-123").status_code, 401)

    def test_mail_permission_can_be_given_and_withdrawn(self):
        self.assertEqual(self.client.post("/api/account/email", json={"email": "a@example.com"}).status_code, 401)
        self.sign_in()
        save = lambda email, mail: self.client.post("/api/account/email", json={"email": email, "mail": mail, "password": PASSWORD})
        self.assertEqual(save("nope", True).status_code, 400)
        self.assertEqual(save("a@example.com", True).json()["mail"], True)
        self.assertEqual(save("a@example.com", True).json()["mail"], True)
        self.assertEqual(save("b@example.com", True).json()["email"], "b@example.com")
        self.assertEqual(save("b@example.com", False).json()["mail"], False)
        self.assertEqual(self.consents(), [("mail", 1), ("mail", 1), ("mail", 0)])
        self.assertEqual((save("", True).json()["email"], self.client.get("/api/account").json()["mail"]), (None, False))
        store.create_user("other", PASSWORD, "taken@example.com")
        self.assertEqual(save("taken@example.com", False).status_code, 409)

    def test_deleting_an_account_removes_everything(self):
        user = self.sign_in()
        store.set_favorite(user["user_id"], "donk", "Spirit", True)
        self.client.post("/api/account/email", json={"email": "a@example.com", "mail": True, "password": PASSWORD})
        delete = lambda **body: self.client.post("/api/account/delete", json=body).status_code
        self.assertEqual(delete(password=PASSWORD), 400)
        self.assertEqual(delete(confirm=True), 400)
        self.assertEqual(delete(confirm=True, password="Wrong-one-123"), 400)
        self.assertEqual(delete(confirm=True, password=PASSWORD), 200)
        with store.connection() as conn, store.db_cursor(conn) as cur:
            for table in ("coach_users", "coach_sessions", "coach_favorites", "coach_consents"):
                cur.execute(f"SELECT COUNT(*) AS n FROM {table}")
                self.assertEqual(cur.fetchone()["n"], 0, table)
        steam = store.upsert_steam_user(STEAM_ID, "Player", None)
        self.assertEqual(self.consents(), [("terms", 1)])
        self.client.cookies.set("cs2coach_session", store.create_session(steam["user_id"]))
        self.assertEqual(delete(confirm=True), 200)

    def test_older_database_gains_the_new_columns(self):
        with store.connection() as conn:
            conn.executescript("DROP TABLE coach_consents; DROP INDEX coach_users_email_unique;"
                               "ALTER TABLE coach_users DROP COLUMN email; ALTER TABLE coach_users DROP COLUMN mail_consent_at;")
        store.init_database()
        self.assertEqual(self.register().status_code, 200)

    def test_legal_pages_are_public(self):
        for path in ("/privacy", "/terms", "/refunds", "/contact"):
            page = self.client.get(path)
            self.assertEqual((page.status_code, page.headers["cache-control"]), (200, "no-cache"))
            self.assertEqual(page.text.count("<article lang="), 2)
            self.assertIn("Test &lt;Owner&gt;", page.text)
            self.assertIn("hello@vantap.example", page.text)
            for left in ("{{", "<!--if", "<mark>"):
                self.assertNotIn(left, page.text)
            self.assertEqual(self.client.get(path, headers={"if-none-match": page.headers["etag"]}).status_code, 304)

    def test_without_an_operator_the_old_sign_up_stays(self):
        """Nobody may be asked to accept terms that name nobody."""
        with patch.dict("os.environ", {"OPERATOR_NAME": ""}):
            for path in ("/privacy", "/terms", "/refunds", "/contact"):
                self.assertEqual(self.client.get(path).status_code, 404, path)
            page = self.client.get("/").text
            for part in ('id="registerEmail"', 'id="registerTerms"', "İlk girişte Kullanım Şartları"):
                self.assertNotIn(part, page)
            self.assertIn('id="emailRow" hidden', page)
            self.assertNotIn("/privacy", self.client.get("/sitemap.xml").text)
            account = self.client.post("/api/account/register", json={"username": "player_one", "password": PASSWORD, "email": "x@example.com"})
            self.assertEqual((account.status_code, account.json()["email"]), (200, None))
            self.assertEqual(self.consents(), [])
        page = self.client.get("/").text
        self.assertIn('id="registerEmail"', page)
        self.assertNotIn('id="emailRow" hidden', page)

    def test_wrong_addresses_get_a_page(self):
        page = self.client.get("/olmayan-sayfa", headers={"accept": "text/html"})
        self.assertEqual(page.status_code, 404)
        self.assertIn("Böyle bir sayfa yok", page.text)
        self.assertEqual(self.client.get("/api/nope", headers={"accept": "text/html"}).json(), {"detail": "Not Found"})

    def test_files_with_their_own_fingerprint_stay_in_the_browser(self):
        with patch.dict(main.site_pages.VERSIONS, {"app.js": "abc123"}, clear=True):
            self.assertIn("/static/app.js?v=abc123", self.client.get("/").text)
            rule = lambda version: self.client.get("/static/app.js" + version).headers["cache-control"]
            self.assertIn("immutable", rule("?v=abc123"))
            self.assertEqual((rule("?v=old"), rule("")), ("no-cache", "no-cache"))

    def test_headers_and_hidden_documentation(self):
        page = self.client.get("/")
        self.assertIn("script-src 'self';", page.headers["content-security-policy"])
        self.assertEqual(page.headers["x-frame-options"], "DENY")
        self.assertEqual(page.headers["cache-control"], "no-cache")
        self.assertEqual(self.client.get("/static/training.js").headers["cache-control"], "no-cache")
        self.assertEqual(self.client.get("/static/vantap-icon-192.png").headers["cache-control"], "public, max-age=86400")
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
        for i in range(30):  # Ten for one name, thirty for all names together.
            self.assertEqual(self.login(("victim", "second", "third")[i // 10], "wrong").status_code, 401)
        blocked = self.login("fourth", PASSWORD)
        self.assertEqual(blocked.status_code, 429)
        self.assertGreater(int(blocked.headers["retry-after"]), 0)

    def test_password_guessing_is_stopped_across_addresses(self):
        store.create_user("victim", PASSWORD)
        with patch.dict("os.environ", {"RENDER": "true"}):
            codes = [self.login("victim", "wrong", **{"cf-connecting-ip": f"9.9.{i}.1"}).status_code for i in range(31)]
        self.assertEqual(codes, [401] * 30 + [429])

    def test_the_owner_is_not_locked_out(self):
        store.create_user("victim", PASSWORD, "victim@example.com")
        at = lambda ip: {"cf-connecting-ip": ip}
        with patch.dict("os.environ", {"RENDER": "true"}):
            self.assertEqual(self.login("victim", PASSWORD, **at("9.1.1.1")).status_code, 200)
            codes = [self.login("victim", "wrong", **at("9.2.2.2")).status_code for _ in range(12)]
            self.assertEqual(codes, [401] * 10 + [429] * 2)  # One attacker is stopped early.
            self.assertEqual(self.login("victim", PASSWORD, **at("9.3.3.3")).status_code, 200)
            for i in range(31):  # Many attackers close the name, but not for the address the owner uses.
                self.login("victim", "wrong", **at(f"9.9.{i}.1"))
            self.assertEqual(self.login("victim", PASSWORD, **at("9.4.4.4")).status_code, 429)
            for name in ("victim", "victim@example.com"):
                self.assertEqual(self.login(name, PASSWORD, **at("9.1.1.1")).status_code, 200)

    def test_steam_accounts_need_a_new_sign_in_for_final_steps(self):
        user = store.upsert_steam_user(STEAM_ID, "player", None)
        with patch("account_store.time.time", return_value=__import__("time").time() - 1000):
            old = store.create_session(user["user_id"])
        steps = (("email", {"email": "thief@example.com"}), ("steam/disconnect", {"username": "taken", "password": PASSWORD}), ("delete", {"confirm": True}))
        for path, body in steps:
            self.client.cookies.set("cs2coach_session", old)
            self.assertEqual(self.client.post("/api/account/" + path, json=body).status_code, 403)
        self.client.cookies.set("cs2coach_session", store.create_session(user["user_id"]))
        self.assertEqual(self.client.post("/api/account/delete", json={"confirm": True}).status_code, 200)

    def test_one_visitor_cannot_use_up_the_traffic(self):
        with patch.object(security.Traffic, "LIMITS", ((600, 3000), (86400, 5000))), patch.dict("os.environ", {"RENDER": "true"}):
            get = lambda ip: self.client.get("/api/health", headers={"cf-connecting-ip": ip}).status_code
            security.traffic.add("9.1.1.1", 3000)
            file = lambda path: self.client.get(path, headers={"cf-connecting-ip": "9.1.1.1"}).status_code
            self.assertEqual([file("/static/clone-logo.png"), get("9.1.1.1")], [429, 200])  # Others behind the same address can still sign in.
            self.assertEqual(file("/static/app.js"), 200)  # They need the whole page for that.
            self.assertEqual([get("9.1.1.1"), get("9.1.1.2")], [429, 200])
            security.traffic.add("2001:db8:1:2::1", 6000)
            self.assertEqual([get("2001:db8:1:9::1"), get("2001:db8:1:100::1")], [429, 200])
            # Answers without a body count as well.
            codes = [self.client.head("/api/health", headers={"cf-connecting-ip": "9.7.7.7"}).status_code for _ in range(9)]
            self.assertEqual(codes[-1], 429)
            # Many downloads at once: each is counted before its first byte, so the later ones are cut.
            security.forget_counts()
            big = lambda: self.client.get("/static/clone-logo.png", headers={"cf-connecting-ip": "9.5.5.5"})
            with patch.object(security.traffic, "wait", side_effect=[0, 5]):
                late = big()
            self.assertEqual((late.status_code, len(late.content) < 200), (429, True))
            self.assertEqual(big().status_code, 200)
            self.assertEqual(big().status_code, 429)
            security.traffic.add("9.1.1.1", 3000)
            with patch("security.time.monotonic", return_value=security.time.monotonic() + 601):
                self.assertEqual(security.traffic.wait("9.1.1.1"), 0)
                security.traffic.add("9.1.1.1", 2000)
                self.assertGreater(security.traffic.wait("9.1.1.1"), 80000)

    def test_account_counters_outlive_a_flood_of_addresses(self):
        security.accounts.hit(("login-name", "victim"), 30, 900)
        for i in range(20001):
            security.limiter.hit(("api", str(i)), 300, 60)
        self.assertIn(("login-name", "victim"), security.accounts._hits)
        # A refused attempt is not counted anywhere.
        security.accounts.hit(("full",), 1, 60)
        self.assertGreater(security.accounts.hit_all((("open",), 5, 60), (("full",), 1, 60)), 0)
        self.assertEqual(len(security.accounts._hits[("open",)]), 0)

    def test_unreadable_requests_are_refused_quietly(self):
        for body in (b'{"username":"\\ud800","password":"long-enough"}', b"[]"):
            answer = self.client.post("/api/account/login", content=body, headers={"content-type": "application/json"})
            self.assertIn(answer.status_code, (400, 422))
            self.assertEqual(answer.json(), {"detail": main.UNREADABLE})

        answer = self.client.post("/api/account/register", content=b'{"username":"player_two","password":"long-enough-\\ud800"}', headers={"content-type": "application/json"})
        self.assertEqual((answer.status_code, answer.json()), (400, {"detail": main.UNREADABLE}))

    def test_too_many_passwords_at_once(self):
        store.create_user("victim", PASSWORD)
        with patch.object(store, "_hash_line", store.threading.BoundedSemaphore(1)):
            store._hash_line.acquire()
            answer = self.login("victim", PASSWORD)
            self.assertEqual((answer.status_code, answer.headers["retry-after"]), (503, "5"))
            store._hash_line.release()
            self.assertEqual(self.login("victim", PASSWORD).status_code, 200)

    def test_successful_login_clears_the_name_counter(self):
        store.create_user("player_one", PASSWORD)
        for _ in range(3):
            self.login("player_one", "wrong")
        self.assertEqual(self.login("player_one", PASSWORD).status_code, 200)
        self.assertNotIn(("login-name", "player_one"), security.accounts._hits)

    def test_another_website_cannot_use_up_the_tries(self):
        store.create_user("player_one", PASSWORD)
        for _ in range(31):
            self.assertEqual(self.login("player_one", "wrong", origin="https://evil.example").status_code, 403)
        self.assertEqual(self.login("player_one", PASSWORD).status_code, 200)

    def test_pages_and_odd_addresses_have_limits(self):
        self.assertEqual(self.client.get("/api/esports/team/5%0A").status_code, 404)
        codes = [self.client.head("/").status_code for _ in range(241)]
        self.assertEqual((set(codes[:240]), codes[240]), ({200} if codes[0] == 200 else {405}, 429))
        self.assertEqual(self.client.get("/static/app.js").status_code, 200)

    def test_saved_players_have_an_end(self):
        user = store.create_user("collector", PASSWORD)["user_id"]
        self.assertTrue(all(store.set_favorite(user, f"player{i}", "Team", True) for i in range(200)))
        self.client.cookies.set("cs2coach_session", store.create_session(user))
        self.assertEqual(self.client.put("/api/account/favorites", json={"name": "one more", "team": "Team", "saved": True}).status_code, 409)
        self.assertEqual(self.client.put("/api/account/favorites", json={"name": "player7", "team": "Team", "saved": True}).status_code, 200)
        self.assertEqual(self.client.put("/api/account/favorites", json={"name": "player0", "team": "Team", "saved": False}).status_code, 200)
        self.assertEqual(len(self.client.get("/api/account/favorites").json()["items"]), 199)

    def test_pro_configs_are_sent_whole(self):
        answer = self.client.get("/api/pro-configs")
        self.assertEqual(answer.headers["content-type"], "application/json")
        self.assertEqual(answer.json(), main._pro_configs())

    def test_a_sign_in_does_not_outlive_a_new_password(self):
        user = store.create_user("player_one", PASSWORD)["user_id"]
        checked = store._check_login("player_one", PASSWORD)
        store.change_password(user, PASSWORD, "Another-one-456")
        with patch.object(store, "_check_login", return_value=checked):  # The password was right a moment ago.
            self.assertIsNone(store.sign_in("player_one", PASSWORD))
        steam = store.upsert_steam_user(STEAM_ID, "player", None)["user_id"]
        self.assertRaises(ValueError, lambda: store.create_session(steam, steam_id="another"))
        self.assertTrue(store.create_session(steam, steam_id=STEAM_ID))

    def test_easy_passwords(self):
        easy = ("11223344", "1q2w3e4r", "abcd1234", "123456789a", "fenerbahçe1907", "beşiktaş1903", "şifre123", "P@ssw0rd", "1907Fenerbahce!", "15081995", "abcabcabc", "ÖĞRETMEN")
        self.assertEqual([p for p in easy if not main.weak_password(p, "ogretmen")], [])
        fine = (PASSWORD, "Another-one-456", "mor-kedi-92-balkon", "uzunbirparolasectim", "x7Kp2mQz", "905321234567")
        self.assertEqual([p for p in fine if main.weak_password(p, "player")], [])

    def test_forwarded_header_cannot_reset_limits(self):
        client = ("10.0.0.1", 1)
        with patch.dict("os.environ", {"RENDER": "true"}):
            self.assertEqual(security.client_ip({"x-forwarded-for": "1.1.1.1", "cf-connecting-ip": "9.9.9.9"}, client), "9.9.9.9")
            self.assertEqual(security.client_ip({"cf-connecting-ip": "2001:db8:1:2:3::4"}, client), "2001:db8:1::")
        with patch.dict("os.environ", {"RENDER": ""}):
            self.assertEqual(security.client_ip({"cf-connecting-ip": "9.9.9.9"}, client), "10.0.0.1")

    def test_unknown_names_cost_the_same_as_wrong_passwords(self):
        with patch.object(store, "verify_password", wraps=store.verify_password) as verify:
            self.assertEqual(self.login("nobody", PASSWORD).status_code, 401)
        verify.assert_called_once()

    def test_weak_passwords_are_refused(self):
        for password in ("password123", "12345678", "aaaaaaaa", "player_one", "Galatasaray1905"):
            response = self.client.post("/api/account/register", json=self.form(password=password))
            self.assertEqual(response.status_code, 400, password)
        self.assertEqual(self.client.post("/api/account/register", json=self.form()).status_code, 200)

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
        cur.fetchall.return_value = [{"name": "first_table", "locked": False, "roles": None}, {"name": "second_table", "locked": True, "roles": "anon, authenticated"}]
        with patch.object(store, "DATABASE_URL", "postgresql://example"):
            store.protect_tables(cur, "first_table", "second_table")
        statements = [call.args[0] for call in cur.execute.call_args_list]
        self.assertEqual([s for s in statements if s.startswith("ALTER")], ["ALTER TABLE first_table ENABLE ROW LEVEL SECURITY"])
        self.assertEqual([s for s in statements if s.startswith("REVOKE")], ["REVOKE ALL ON TABLE second_table FROM anon, authenticated"])
