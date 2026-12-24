"""The schema is built in one go, and on PostgreSQL in very few trips: every trip crosses an ocean."""
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
import account_store as store
import billing
import lineup_admin
import match_notices
import match_tracking
import training_plus

STEPS = (store.account_tables, lineup_admin.lineup_tables, match_tracking.tracking_tables, match_notices.notice_tables, billing.billing_tables, training_plus.calendar_tables)


class Cursor:
    def __init__(self, open_tables):
        self.asked, self.open_tables = [], open_tables

    def execute(self, query, values=None):
        self.asked.append((query, values))

    def fetchall(self):
        return [{"name": name, "locked": name not in self.open_tables, "roles": None} for name in self.asked[-1][1][0]]

    def close(self):
        pass


class SchemaTests(unittest.TestCase):
    def postgres(self, open_tables=()):
        cursor, opened = Cursor(open_tables), []

        @contextmanager
        def connection():
            opened.append(1)
            yield type("Conn", (), {"cursor": lambda self: cursor})()

        with patch.object(store, "connection", connection), patch.multiple(store, DATABASE_URL="postgresql://x"), \
                patch.object(lineup_admin, "DATABASE_URL", "postgresql://x"):
            store.prepare_database(*STEPS)
        self.assertEqual(len(opened), 1)
        return cursor.asked

    def test_postgres_needs_few_trips(self):
        asked = self.postgres()
        self.assertLessEqual(len(asked), 13)
        everything = "\n".join(query for query, _ in asked)
        for table in ("coach_users", "coach_sessions", "steam_login_states", "coach_favorites", "lineup_edits", "lineup_videos", "cs2_tracking", "cs2_matches", "coach_consents", "match_notice_settings", "match_notices", "account_links", "training_calendars",
                      "billing_orders", "billing_subscriptions", "billing_payments", "billing_events"):
            self.assertIn(f"CREATE TABLE IF NOT EXISTS {table} ", everything)
            self.assertTrue(any(values and table in values[0] for _, values in asked), table + " is not protected")
        self.assertIn("BYTEA", everything)
        # Only statements without values may travel together.
        self.assertTrue(all(";" not in query for query, values in asked if values))

    def test_row_security_is_added_only_where_it_is_missing(self):
        added = [query for query, _ in self.postgres({"cs2_matches"}) if "ROW LEVEL" in query]
        self.assertEqual(added, ["ALTER TABLE cs2_matches ENABLE ROW LEVEL SECURITY"])

    def test_old_sqlite_file_gets_the_new_columns_and_keeps_its_rows(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "old.sqlite3"
            old = sqlite3.connect(path)
            old.execute("CREATE TABLE coach_users (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, faceit_nickname TEXT, created_at BIGINT NOT NULL)")
            old.execute("INSERT INTO coach_users VALUES ('u','old','x',NULL,1)")
            old.commit()
            old.close()
            with patch.object(store, "DB_PATH", path):
                store.prepare_database(*STEPS)
                store.prepare_database(*STEPS)
            new = sqlite3.connect(path)
            self.assertEqual(new.execute("SELECT username, steam_id FROM coach_users").fetchall(), [("old", None)])
            indexes = {row[0] for row in new.execute("SELECT name FROM sqlite_master WHERE type='index'")}
            self.assertLessEqual({"coach_sessions_user", "steam_login_states_user", "coach_users_steam_id_unique"}, indexes)
            new.close()


if __name__ == "__main__":
    unittest.main()
