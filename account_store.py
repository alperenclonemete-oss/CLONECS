"""Persistent account, password and session storage for CS2 Coach."""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from site_info import legal_ready

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql://" + DATABASE_URL[len("postgres://"):]
if os.getenv("APP_DATABASE_PATH"):
    DB_PATH = Path(os.environ["APP_DATABASE_PATH"])
elif os.getenv("RENDER_DISK_PATH"):
    DB_PATH = Path(os.environ["RENDER_DISK_PATH"]) / "accounts.sqlite3"
else:
    DB_PATH = Path(__file__).resolve().parent / "data" / "accounts.sqlite3"
def persistent_storage_configured() -> bool:
    if DATABASE_URL:
        return True
    if os.getenv("RENDER"):
        return bool(os.getenv("RENDER_DISK_PATH"))
    return True

if not DATABASE_URL:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)


@contextmanager
def connection() -> Iterator[Any]:
    """Yield one transactional connection and always release it on exit."""
    if DATABASE_URL:
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as exc:
            raise RuntimeError("DATABASE_URL is set but psycopg is not installed") from exc
        conn = psycopg.connect(DATABASE_URL, row_factory=dict_row, sslmode="require")
    else:
        conn = sqlite3.connect(DB_PATH, timeout=10)

    try:
        if not DATABASE_URL:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON")
        yield conn
        conn.commit()
    except BaseException:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()

@contextmanager
def db_cursor(conn: Any) -> Iterator[Any]:
    cur = conn.cursor()
    try:
        yield cur
    finally:
        cur.close()

# ---- Schema. The database can be an ocean away from the web server, and the free plan restarts
# often: everything goes over one connection in as few trips as possible.
def run_all(cur: Any, statements: list[str]) -> None:
    if DATABASE_URL:
        cur.execute(";\n".join(statements))  # PostgreSQL runs them in one trip and one transaction.
    else:
        for statement in statements:
            cur.execute(statement)


def protect_tables(cur: Any, *tables: str) -> None:
    """Close Supabase's public data API for our tables, twice: row security, and no rights for its public roles.
    The table owner is unaffected."""
    if not DATABASE_URL:
        return
    cur.execute("""SELECT name, relrowsecurity AS locked, (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
            AND has_table_privilege(rolname, to_regclass(name), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) AS roles
        FROM unnest(%s::text[]) AS name JOIN pg_class ON oid = to_regclass(name)""", (list(tables),))
    for row in cur.fetchall():  # Fixed names from our own modules. Only what is missing: this needs an exclusive lock.
        if not row["locked"]:
            cur.execute(f"ALTER TABLE {row['name']} ENABLE ROW LEVEL SECURITY")
        if row["roles"]:
            cur.execute(f"REVOKE ALL ON TABLE {row['name']} FROM {row['roles']}")


def prepare_database(*steps: Any) -> None:
    """Run the schema steps of one or more modules in one transaction."""
    with connection() as conn, db_cursor(conn) as cur:
        if not DATABASE_URL:
            cur.execute("BEGIN IMMEDIATE")  # SQLite needs it for atomic DDL; psycopg begins by itself.
        for step in steps:
            step(cur)


def account_tables(cur: Any) -> None:
    run_all(cur, ["""CREATE TABLE IF NOT EXISTS coach_users (
            user_id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            faceit_nickname TEXT,
            created_at BIGINT NOT NULL
        )""", """CREATE TABLE IF NOT EXISTS coach_sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES coach_users(user_id) ON DELETE CASCADE,
            expires_at BIGINT NOT NULL
        )"""])
    columns = {"steam_id": "TEXT", "steam_persona_name": "TEXT", "steam_avatar_url": "TEXT", "email": "TEXT", "mail_consent_at": "BIGINT", "email_verified_at": "BIGINT"}
    if DATABASE_URL:
        added = [f"ALTER TABLE coach_users ADD COLUMN IF NOT EXISTS {column} {kind}" for column, kind in columns.items()]
    else:
        present = {row["name"] for row in cur.execute("PRAGMA table_info(coach_users)").fetchall()}
        added = [f"ALTER TABLE coach_users ADD COLUMN {column} {kind}" for column, kind in columns.items() if column not in present]
    run_all(cur, added + [
        "CREATE UNIQUE INDEX IF NOT EXISTS coach_users_steam_id_unique ON coach_users(steam_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS coach_users_email_unique ON coach_users(email)",
        # Every yes and no, with the text version it was given for. Rows are only ever added.
        """CREATE TABLE IF NOT EXISTS coach_consents (
            user_id TEXT NOT NULL REFERENCES coach_users(user_id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            granted INTEGER NOT NULL,
            version TEXT NOT NULL,
            created_at BIGINT NOT NULL
        )""",
        "CREATE INDEX IF NOT EXISTS coach_consents_user ON coach_consents(user_id)",
        # One-time links: a new password (reset) or proof of an address (verify).
        """CREATE TABLE IF NOT EXISTS account_links (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES coach_users(user_id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            email TEXT,
            expires_at BIGINT NOT NULL
        )""",
        "CREATE INDEX IF NOT EXISTS account_links_user ON account_links(user_id)",
        "CREATE INDEX IF NOT EXISTS coach_sessions_expiry ON coach_sessions(expires_at)",
        "CREATE INDEX IF NOT EXISTS coach_sessions_user ON coach_sessions(user_id)",
        """CREATE TABLE IF NOT EXISTS steam_login_states (
            state_hash TEXT PRIMARY KEY,
            user_id TEXT REFERENCES coach_users(user_id) ON DELETE CASCADE,
            expires_at BIGINT NOT NULL
        )""",
        "CREATE INDEX IF NOT EXISTS steam_login_states_expiry ON steam_login_states(expires_at)",
        "CREATE INDEX IF NOT EXISTS steam_login_states_user ON steam_login_states(user_id)",
        """CREATE TABLE IF NOT EXISTS coach_favorites (
            user_id TEXT NOT NULL REFERENCES coach_users(user_id) ON DELETE CASCADE,
            player_name TEXT NOT NULL,
            team_name TEXT NOT NULL,
            created_at BIGINT NOT NULL,
            PRIMARY KEY(user_id, player_name, team_name)
        )""",
    ])
    protect_tables(cur, "coach_users", "coach_sessions", "steam_login_states", "coach_favorites", "coach_consents", "account_links")


def init_database() -> None:
    prepare_database(account_tables)


# Each scrypt call needs 16 MB. Bound parallel work on small instances.
_hash_slots = threading.BoundedSemaphore(4)
_hash_line = threading.BoundedSemaphore(8)
# main.py gives the server this many threads. More than the line above, or a crowd at the sign-in would hold them all.
THREADS = 14


class Busy(Exception):
    """Too many passwords at once. Waiting ones would hold the threads every other page needs."""


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int, length: int) -> bytes:
    if not _hash_line.acquire(blocking=False):
        raise Busy()
    try:
        with _hash_slots:
            return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=length)
    finally:
        _hash_line.release()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = _scrypt(password, salt, 16384, 8, 1, 64)
    return "scrypt$16384$8$1$" + base64.urlsafe_b64encode(salt).decode() + "$" + base64.urlsafe_b64encode(digest).decode()


def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, n, r, p, salt_text, digest_text = encoded.split("$", 5)
        if algorithm != "scrypt":
            return False
        salt = base64.urlsafe_b64decode(salt_text.encode())
        expected = base64.urlsafe_b64decode(digest_text.encode())
        actual = _scrypt(password, salt, int(n), int(r), int(p), len(expected))
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


# Checked for unknown names so response time does not reveal which accounts exist.
_UNKNOWN_USER_HASH = hash_password(secrets.token_urlsafe(32))


# Date of the current terms and privacy texts in static/terms.html and static/privacy.html.
LEGAL_VERSION = "2026-12-24"
EMAIL_TAKEN = "Bu e-posta adresi başka bir hesapta kullanılıyor."
EMAIL_MOVED = "E-posta adresin bu arada değişti. Sayfayı yenileyip tekrar dene."
NAME_TAKEN = "Bu kullanıcı adı zaten kullanımda."


def record_consent(cur: Any, user_id: str, kind: str, granted: bool) -> None:
    marks = ", ".join(["%s" if DATABASE_URL else "?"] * 5)
    cur.execute(f"INSERT INTO coach_consents(user_id, kind, granted, version, created_at) VALUES ({marks})",
                (user_id, kind, int(granted), LEGAL_VERSION, int(time.time())))


def _refuse_taken(cur: Any, username: str) -> None:
    """Capital letters do not make another name: "Player" could pass as "player"."""
    if DATABASE_URL:  # Two sign-ups at the same moment would not see each other.
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (username.lower(),))
    cur.execute(f"SELECT 1 FROM coach_users WHERE lower(username)=lower({'%s' if DATABASE_URL else '?'})", (username,))
    if cur.fetchone():
        raise ValueError(NAME_TAKEN)


def _free_address(cur: Any, email: str | None, user_id: str = "") -> None:
    """An account opened with Steam may name any address. Until that is proven it must not keep the owner out:
    without a password there, a reset letter could not give the address back either."""
    marker = "%s" if DATABASE_URL else "?"
    cur.execute(f"UPDATE coach_users SET email=NULL WHERE email={marker} AND user_id<>{marker} AND email_verified_at IS NULL AND username='steam_' || steam_id RETURNING user_id, mail_consent_at", (email, user_id))
    row = cur.fetchone()
    if row and row["mail_consent_at"] is not None:  # The permission was for that address.
        cur.execute(f"UPDATE coach_users SET mail_consent_at=NULL WHERE user_id={marker}", (row["user_id"],))
        record_consent(cur, row["user_id"], "mail", False)


def create_user(username: str, password: str, email: str | None = None, mail: bool = False, terms: bool = False) -> dict[str, Any]:
    user_id = str(uuid.uuid4())
    encoded = hash_password(password)
    now = int(time.time())
    marks = ", ".join(["%s" if DATABASE_URL else "?"] * 6)
    mail = bool(mail and email)
    try:
        with connection() as conn:
            with db_cursor(conn) as cur:
                if not DATABASE_URL:
                    cur.execute("BEGIN IMMEDIATE")
                _refuse_taken(cur, username)
                _free_address(cur, email)
                cur.execute(f"INSERT INTO coach_users(user_id, username, password_hash, email, mail_consent_at, created_at) VALUES ({marks})",
                            (user_id, username, encoded, email, now if mail else None, now))
                if terms:
                    record_consent(cur, user_id, "terms", True)
                if mail:
                    record_consent(cur, user_id, "mail", True)
    except Exception as exc:
        if "unique" in str(exc).lower() or "duplicate" in str(exc).lower():
            taken = any(name in str(exc) for name in ("coach_users.email", "coach_users_email_unique"))
            raise ValueError(EMAIL_TAKEN if taken else NAME_TAKEN) from exc
        raise
    return {"user_id": user_id, "username": username, "faceit_nickname": None, "email": email, "mail_consent_at": now if mail else None}


def _check_login(name: str, password: str) -> dict[str, Any] | None:
    """Accept the username or the e-mail address. Usernames cannot contain @."""
    column, value = ("email", name.lower()) if "@" in name else ("username", name)
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute(f"SELECT user_id, username, password_hash, faceit_nickname, steam_id, steam_persona_name, steam_avatar_url, email, mail_consent_at, email_verified_at FROM coach_users WHERE {column} = {marker}", (value,))
            row = cur.fetchone()
    matches = verify_password(password, row["password_hash"] if row else _UNKNOWN_USER_HASH)
    return dict(row) if row and matches else None


def authenticate_user(name: str, password: str) -> dict[str, Any] | None:
    row = _check_login(name, password)
    return {key: value for key, value in row.items() if key != "password_hash"} if row else None


def sign_in(name: str, password: str) -> tuple[dict[str, Any], str] | None:
    """The account and its new session, if the password is still the right one when the session is written."""
    row = _check_login(name, password)
    if not row:
        return None
    try:
        token = create_session(row["user_id"], password_hash=row.pop("password_hash"))
    except ValueError:
        return None
    return row, token


def _lock_account(cur: Any, user_id: str) -> None:
    """Until this transaction ends, nothing else about the account changes."""
    if DATABASE_URL:
        cur.execute("SELECT 1 FROM coach_users WHERE user_id=%s FOR UPDATE", (user_id,))
    else:
        cur.execute("BEGIN IMMEDIATE")


def create_steam_login_state(state: str, user_id: str | None = None, session: str = "") -> None:
    """To link an account, the session that asks must still be there. The password may have been changed a moment ago."""
    state_hash = hashlib.sha256(state.encode("utf-8")).hexdigest()
    expires_at = int(time.time()) + 600
    with connection() as conn:
        with db_cursor(conn) as cur:
            if user_id:
                _lock_account(cur, user_id)
                cur.execute(f"SELECT 1 FROM coach_sessions WHERE token_hash={'%s' if DATABASE_URL else '?'}", (hashlib.sha256(session.encode()).hexdigest(),))
                if not cur.fetchone():
                    raise LinkEnded()
            cur.execute("DELETE FROM steam_login_states WHERE expires_at <= %s" if DATABASE_URL else "DELETE FROM steam_login_states WHERE expires_at <= ?", (int(time.time()),))
            cur.execute("INSERT INTO steam_login_states(state_hash, user_id, expires_at) VALUES (%s, %s, %s)" if DATABASE_URL else "INSERT INTO steam_login_states(state_hash, user_id, expires_at) VALUES (?, ?, ?)", (state_hash, user_id, expires_at))


def consume_steam_login_state(state: str) -> dict[str, Any] | None:
    """A sign-in is used up here. A link stays until link_steam_account: while Steam is asked, its owner may change the password."""
    state_hash, marker = hashlib.sha256(state.encode("utf-8")).hexdigest(), "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"DELETE FROM steam_login_states WHERE state_hash={marker} AND user_id IS NULL RETURNING user_id, expires_at", (state_hash,))
        row = cur.fetchone()
        if not row:
            cur.execute(f"SELECT user_id, expires_at FROM steam_login_states WHERE state_hash={marker}", (state_hash,))
            row = cur.fetchone()
    return {"user_id": row["user_id"]} if row and int(row["expires_at"]) > time.time() else None


def upsert_steam_user(steam_id: str, persona_name: str | None, avatar_url: str | None) -> dict[str, Any]:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT user_id, username, faceit_nickname FROM coach_users WHERE steam_id = %s" if DATABASE_URL else "SELECT user_id, username, faceit_nickname FROM coach_users WHERE steam_id = ?", (steam_id,))
            row = cur.fetchone()
            if row:
                cur.execute("UPDATE coach_users SET steam_persona_name=%s, steam_avatar_url=%s WHERE steam_id=%s" if DATABASE_URL else "UPDATE coach_users SET steam_persona_name=?, steam_avatar_url=? WHERE steam_id=?", (persona_name, avatar_url, steam_id))
                return {**dict(row), "steam_id": steam_id, "steam_persona_name": persona_name, "steam_avatar_url": avatar_url}
            user_id = str(uuid.uuid4())
            username = "steam_" + steam_id
            password_hash = hash_password(secrets.token_urlsafe(48))
            cur.execute("INSERT INTO coach_users(user_id, username, password_hash, steam_id, steam_persona_name, steam_avatar_url, created_at) VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING" if DATABASE_URL else "INSERT INTO coach_users(user_id, username, password_hash, steam_id, steam_persona_name, steam_avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", (user_id, username, password_hash, steam_id, persona_name, avatar_url, int(time.time())))
            if not cur.rowcount:  # A double click: the other request has just opened the account.
                cur.execute("SELECT user_id, username, faceit_nickname FROM coach_users WHERE steam_id = %s" if DATABASE_URL else "SELECT user_id, username, faceit_nickname FROM coach_users WHERE steam_id = ?", (steam_id,))
                return {**dict(cur.fetchone()), "steam_id": steam_id, "steam_persona_name": persona_name, "steam_avatar_url": avatar_url}
            if legal_ready():
                record_consent(cur, user_id, "terms", True)  # The Steam button states this.
    return {"user_id": user_id, "username": username, "faceit_nickname": None, "steam_id": steam_id, "steam_persona_name": persona_name, "steam_avatar_url": avatar_url}


STEAM_TAKEN = "Bu Steam hesabı başka bir Vantap hesabına bağlı."


class LinkEnded(ValueError):
    """The password was changed, or every device signed out, while Steam was being asked."""


def link_steam_account(*args: Any) -> dict[str, Any]:
    try:
        return _link_steam_account(*args)
    except Exception as exc:
        if "unique" in str(exc).lower() or "duplicate" in str(exc).lower():  # Two accounts asked for it at the same moment.
            raise ValueError(STEAM_TAKEN) from exc
        raise


def _link_steam_account(user_id: str, steam_id: str, persona_name: str | None, avatar_url: str | None, state: str | None = None) -> dict[str, Any]:
    with connection() as conn:
        with db_cursor(conn) as cur:
            if not DATABASE_URL:
                cur.execute("BEGIN IMMEDIATE")
            else:
                cur.execute("SELECT 1 FROM coach_users WHERE user_id=%s FOR UPDATE", (user_id,))
            if state is not None:
                marker = "%s" if DATABASE_URL else "?"
                cur.execute(f"DELETE FROM steam_login_states WHERE state_hash={marker} AND user_id={marker} AND expires_at>{marker}", (hashlib.sha256(state.encode()).hexdigest(), user_id, int(time.time())))
                if not cur.rowcount:
                    raise LinkEnded()
            cur.execute("SELECT user_id FROM coach_users WHERE steam_id = %s" if DATABASE_URL else "SELECT user_id FROM coach_users WHERE steam_id = ?", (steam_id,))
            owner = cur.fetchone()
            if owner and owner["user_id"] != user_id:
                raise ValueError(STEAM_TAKEN)
            cur.execute("SELECT user_id, username, faceit_nickname, steam_id FROM coach_users WHERE user_id = %s" if DATABASE_URL else "SELECT user_id, username, faceit_nickname, steam_id FROM coach_users WHERE user_id = ?", (user_id,))
            user = cur.fetchone()
            if not user:
                raise ValueError("Vantap hesabı bulunamadı.")
            if user["steam_id"] and user["steam_id"] != steam_id:
                raise ValueError("Bu Vantap hesabına zaten farklı bir Steam hesabı bağlı.")
            cur.execute("UPDATE coach_users SET steam_id=%s, steam_persona_name=%s, steam_avatar_url=%s WHERE user_id=%s" if DATABASE_URL else "UPDATE coach_users SET steam_id=?, steam_persona_name=?, steam_avatar_url=? WHERE user_id=?", (steam_id, persona_name, avatar_url, user_id))
    return {**dict(user), "steam_id": steam_id, "steam_persona_name": persona_name, "steam_avatar_url": avatar_url}

SESSION_LIFE = 60 * 60 * 24 * 30


def create_session(user_id: str, **unchanged: str) -> str:
    """unchanged is what the visitor proved, password_hash or steam_id. If it was replaced meanwhile, that change
    has already ended every session and this one must not outlive it."""
    with connection() as conn:
        with db_cursor(conn) as cur:
            if unchanged:
                if not DATABASE_URL:
                    cur.execute("BEGIN IMMEDIATE")
                cur.execute("SELECT password_hash, steam_id FROM coach_users WHERE user_id=" + ("%s FOR UPDATE" if DATABASE_URL else "?"), (user_id,))
                row = cur.fetchone()
                if not row or any(row[column] != value for column, value in unchanged.items()):
                    raise ValueError("Giriş bilgilerin hatalı.")
            return _open_session(cur, user_id)


def _open_session(cur: Any, user_id: str) -> str:
    token, now = secrets.token_urlsafe(32), int(time.time())
    cur.execute("DELETE FROM coach_sessions WHERE expires_at <= %s" if DATABASE_URL else "DELETE FROM coach_sessions WHERE expires_at <= ?", (now,))
    cur.execute("INSERT INTO coach_sessions(token_hash, user_id, expires_at) VALUES (%s, %s, %s)" if DATABASE_URL else "INSERT INTO coach_sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                (hashlib.sha256(token.encode()).hexdigest(), user_id, now + SESSION_LIFE))
    return token


def _renew_sessions(cur: Any, user_id: str) -> str:
    """End every session and open link, and give this browser a new one in the same step. Opened later, it could
    outlive the next change."""
    for table in ("coach_sessions", "steam_login_states", "account_links"):
        cur.execute(f"DELETE FROM {table} WHERE user_id={'%s' if DATABASE_URL else '?'}", (user_id,))
    return _open_session(cur, user_id)


def get_user_for_session(token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT u.user_id, u.username, u.faceit_nickname, u.steam_id, u.steam_persona_name, u.steam_avatar_url, u.email, u.mail_consent_at, u.email_verified_at FROM coach_sessions s JOIN coach_users u ON u.user_id=s.user_id WHERE s.token_hash=%s AND s.expires_at>%s" if DATABASE_URL else "SELECT u.user_id, u.username, u.faceit_nickname, u.steam_id, u.steam_persona_name, u.steam_avatar_url, u.email, u.mail_consent_at, u.email_verified_at FROM coach_sessions s JOIN coach_users u ON u.user_id=s.user_id WHERE s.token_hash=? AND s.expires_at>?", (token_hash, int(time.time())))
            row = cur.fetchone()
    return dict(row) if row else None


def signed_in_lately(token: str | None, seconds: int = 900) -> bool:
    """Accounts without a password have nothing to ask for before a step that cannot be undone. A new sign-in proves the owner."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"SELECT expires_at FROM coach_sessions WHERE token_hash={marker}", (hashlib.sha256((token or "").encode()).hexdigest(),))
        row = cur.fetchone()
    return bool(row and row["expires_at"] - SESSION_LIFE > time.time() - seconds)


def delete_session(token: str | None) -> None:
    if not token:
        return
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("DELETE FROM coach_sessions WHERE token_hash=%s RETURNING user_id" if DATABASE_URL else "DELETE FROM coach_sessions WHERE token_hash=? RETURNING user_id", (token_hash,))
            row = cur.fetchone()
            if row:  # A Steam link that was begun here must not come through after signing out.
                cur.execute(f"DELETE FROM steam_login_states WHERE user_id={'%s' if DATABASE_URL else '?'}", (row["user_id"],))


def delete_user_sessions(user_id: str) -> None:
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"DELETE FROM coach_sessions WHERE user_id={marker}", (user_id,))
        # A half-finished Steam link belongs to the browser that started it.
        cur.execute(f"DELETE FROM steam_login_states WHERE user_id={marker}", (user_id,))


def change_password(user_id: str, current: str, new: str) -> str:
    """Replace the password and end every session, including a thief's, in one transaction. Returns a new session."""
    marker = "%s" if DATABASE_URL else "?"
    encoded = hash_password(new)
    with connection() as conn, db_cursor(conn) as cur:
        if not DATABASE_URL:
            cur.execute("BEGIN IMMEDIATE")
        lock = " FOR UPDATE" if DATABASE_URL else ""
        cur.execute(f"SELECT password_hash FROM coach_users WHERE user_id={marker}{lock}", (user_id,))
        row = cur.fetchone()
        if not row or not verify_password(current, row["password_hash"]):
            raise ValueError("Şu anki parolan yanlış.")
        cur.execute(f"UPDATE coach_users SET password_hash={marker} WHERE user_id={marker}", (encoded, user_id))
        return _renew_sessions(cur, user_id)


def save_email(user_id: str, email: str | None, mail: bool, before: str | None | bool = True) -> None:
    """before is the address the player was looking at. Another window may have changed it since."""
    marker = "%s" if DATABASE_URL else "?"
    mail = bool(mail and email)
    try:
        with connection() as conn, db_cursor(conn) as cur:
            if not DATABASE_URL:
                cur.execute("BEGIN IMMEDIATE")
            lock = " FOR UPDATE" if DATABASE_URL else ""
            cur.execute(f"SELECT email, mail_consent_at FROM coach_users WHERE user_id={marker}{lock}", (user_id,))
            row = cur.fetchone()
            if not row:
                return
            if before is not True and row["email"] != before:
                raise ValueError(EMAIL_MOVED)
            _free_address(cur, email, user_id)
            allowed = row["mail_consent_at"] is not None
            # Permission belongs to one address, so a new address needs its own yes.
            since = row["mail_consent_at"] if mail and allowed and row["email"] == email else int(time.time()) if mail else None
            cur.execute(f"UPDATE coach_users SET email={marker}, mail_consent_at={marker} WHERE user_id={marker}", (email, since, user_id))
            if row["email"] != email:  # The new address is not proven yet, and links sent to the old one must die.
                cur.execute(f"UPDATE coach_users SET email_verified_at=NULL WHERE user_id={marker}", (user_id,))
                cur.execute(f"DELETE FROM account_links WHERE user_id={marker}", (user_id,))
            if mail != allowed or (mail and row["email"] != email):
                record_consent(cur, user_id, "mail", mail)
    except Exception as exc:
        if "unique" in str(exc).lower() or "duplicate" in str(exc).lower():
            raise ValueError(EMAIL_TAKEN) from exc
        raise


def steam_only(row: Any) -> bool:
    """Opened with the Steam button and never given a password."""
    return bool(row["steam_id"] and row["username"] == f'steam_{row["steam_id"]}')


def check_password(user_id: str, password: Any) -> None:
    """Ask again before something that a stolen session must not be able to do."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"SELECT username, steam_id, password_hash FROM coach_users WHERE user_id={marker}", (user_id,))
        row = cur.fetchone()
    if row and not steam_only(row) and not (isinstance(password, str) and len(password) <= 128 and verify_password(password, row["password_hash"])):
        raise ValueError("Şu anki parolan yanlış.")


def delete_user(user_id: str) -> bool:
    """Remove the account and, through the foreign keys, everything stored for it. False while something still takes money."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        if DATABASE_URL:
            cur.execute("SELECT 1 FROM coach_users WHERE user_id=%s FOR UPDATE", (user_id,))
        else:
            cur.execute("BEGIN IMMEDIATE")
        cur.execute(f"SELECT 1 FROM billing_subscriptions WHERE user_id={marker} AND provider<>'gift' AND status<>'ended'", (user_id,))
        if cur.fetchone():  # Bought in another window a moment ago.
            return False
        # Records of money stay, because the law asks for them. An order nobody paid goes: should a payment still
        # arrive for it, the owner's page then shows it instead of booking it for an account that is gone.
        cur.execute(f"DELETE FROM billing_subscriptions WHERE user_id={marker} AND provider='gift'", (user_id,))
        cur.execute(f"""DELETE FROM billing_orders WHERE user_id={marker} AND order_id NOT IN (SELECT order_id FROM billing_subscriptions WHERE order_id IS NOT NULL)
            AND (transaction_id IS NULL OR transaction_id NOT IN (SELECT transaction_id FROM billing_payments))""", (user_id,))
        cur.execute(f"DELETE FROM coach_users WHERE user_id={marker}", (user_id,))
    return True


def get_user(user_id: str) -> dict[str, Any] | None:
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"SELECT {ACCOUNT_FIELDS} FROM coach_users WHERE user_id={marker}", (user_id,))
        row = cur.fetchone()
    return dict(row) if row else None


# ---- One-time links
ACCOUNT_FIELDS = "user_id, username, faceit_nickname, steam_id, steam_persona_name, steam_avatar_url, email, mail_consent_at, email_verified_at"
LINK_LIFE = {"reset": 3600, "verify": 3 * 86400}
OLD_LINK = "Bu bağlantının süresi dolmuş veya daha önce kullanılmış. Yenisini iste."


def find_user(name: str = "", steam_id: str = "") -> dict[str, Any] | None:
    column, value = ("steam_id", steam_id) if steam_id else ("email", name.lower()) if "@" in name else ("username", name)
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"SELECT {ACCOUNT_FIELDS} FROM coach_users WHERE {column}={marker}", (value,))
        row = cur.fetchone()
    return dict(row) if row else None


def create_link(user_id: str, kind: str, email: str | None = None, steam_id: str | None = None) -> str:
    """Only the hash is stored, so a copy of the database opens no account.
    Earlier links keep working until one is used. Otherwise a stranger could end the owner's letter by asking for another."""
    token, now = secrets.token_urlsafe(32), int(time.time())
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        if steam_id:  # Whoever came in with Steam, only while that Steam account still belongs here.
            _lock_account(cur, user_id)
            cur.execute(f"SELECT 1 FROM coach_users WHERE user_id={marker} AND steam_id={marker}", (user_id, steam_id))
            if not cur.fetchone():
                raise LinkEnded()
        cur.execute(f"DELETE FROM account_links WHERE expires_at<={marker}", (now,))
        cur.execute(f"INSERT INTO account_links(token_hash, user_id, kind, email, expires_at) VALUES ({', '.join([marker] * 5)})",
                    (hashlib.sha256(token.encode()).hexdigest(), user_id, kind, email, now + LINK_LIFE[kind]))
    return token


def _take_link(cur: Any, token: str, kind: str) -> dict[str, Any]:
    marker = "%s" if DATABASE_URL else "?"
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    if DATABASE_URL:  # The account first, as everywhere else. Two links used at the same moment would wait for each other forever.
        cur.execute("SELECT user_id FROM coach_users WHERE user_id=(SELECT user_id FROM account_links WHERE token_hash=%s) FOR UPDATE", (token_hash,))
    cur.execute(f"DELETE FROM account_links WHERE token_hash={marker} AND kind={marker} AND expires_at>{marker} RETURNING user_id, email",
                (token_hash, kind, int(time.time())))
    row = cur.fetchone()
    if not row:
        raise ValueError(OLD_LINK)
    return dict(row)


def link_owner(token: str, kind: str) -> dict[str, Any]:
    """Whose link this is, without using it up. An invented link must not cost a password calculation."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"SELECT {ACCOUNT_FIELDS} FROM coach_users WHERE user_id=(SELECT user_id FROM account_links WHERE token_hash={marker} AND kind={marker} AND expires_at>{marker})",
                    (hashlib.sha256(token.encode()).hexdigest(), kind, int(time.time())))
        row = cur.fetchone()
    if not row:
        raise ValueError(OLD_LINK)
    return dict(row)


def reset_password(token: str, new: str) -> tuple[str, str]:
    """Set a password without the old one. Ends every session and returns the account with a new one."""
    marker = "%s" if DATABASE_URL else "?"
    encoded = hash_password(new)
    with connection() as conn, db_cursor(conn) as cur:
        link = _take_link(cur, token, "reset")
        user_id = link["user_id"]
        cur.execute(f"SELECT email, email_verified_at FROM coach_users WHERE user_id={marker}", (user_id,))
        row = cur.fetchone()
        if link["email"] and link["email"] != row["email"]:  # Asked for while the address was being changed.
            raise ValueError(OLD_LINK)
        cur.execute(f"UPDATE coach_users SET password_hash={marker} WHERE user_id={marker}", (encoded, user_id))
        if link["email"] and row["email_verified_at"] is None:
            # First proof of who owns this address. Whoever typed it in before may have tied their own Steam to the account.
            _forget_steam(cur, user_id)
        if link["email"]:  # The letter arrived, so the address is proven.
            cur.execute(f"UPDATE coach_users SET email_verified_at={marker} WHERE user_id={marker} AND email={marker}", (int(time.time()), user_id, link["email"]))
        return user_id, _renew_sessions(cur, user_id)


def _forget_steam(cur: Any, user_id: str) -> None:
    marker = "%s" if DATABASE_URL else "?"
    cur.execute(f"UPDATE coach_users SET steam_id=NULL, steam_persona_name=NULL, steam_avatar_url=NULL WHERE user_id={marker} AND steam_id IS NOT NULL", (user_id,))
    if cur.rowcount:
        _end_match_access(cur, user_id)


def _end_match_access(cur: Any, user_id: str) -> None:
    marker = "%s" if DATABASE_URL else "?"
    cur.execute(f"DELETE FROM cs2_tracking WHERE user_id={marker}", (user_id,))
    cur.execute(f"DELETE FROM cs2_matches WHERE user_id={marker} AND status != 'complete'", (user_id,))
    cur.execute(f"DELETE FROM match_notice_settings WHERE user_id={marker}", (user_id,))


OTHER_ACCOUNT = "Bu bağlantı başka bir hesaba ait. O hesaba giriş yapıp bağlantıyı yeniden aç."


def verify_email(token: str, user_id: str) -> None:
    """Only from inside the account. Otherwise a stranger could open one with somebody's address, and the owner's
    click on the letter would confirm it for them."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        link = _take_link(cur, token, "verify")
        if link["user_id"] != user_id:
            raise ValueError(OTHER_ACCOUNT)  # Nothing is used up: the transaction is undone.
        cur.execute(f"UPDATE coach_users SET email_verified_at={marker} WHERE user_id={marker} AND email={marker}", (int(time.time()), link["user_id"], link["email"]))
        if not cur.rowcount:  # The address was changed after the letter went out.
            raise ValueError(OLD_LINK)


# What a player may take along. Secrets and hashes are left out.
EXPORT = {
    "account": "SELECT username, email, email_verified_at, mail_consent_at, faceit_nickname, steam_id, steam_persona_name, steam_avatar_url, created_at FROM coach_users WHERE user_id=?",
    "consents": "SELECT kind, granted, version, created_at FROM coach_consents WHERE user_id=? ORDER BY created_at",
    "favorites": "SELECT player_name, team_name, created_at FROM coach_favorites WHERE user_id=? ORDER BY created_at",
    "matches": "SELECT share_code, status, result_json, created_at FROM cs2_matches WHERE user_id=? ORDER BY created_at",
    "match_tracking": "SELECT steam_id, cursor_code AS last_share_code, status, checked_at, 'kept encrypted' AS steam_access_code FROM cs2_tracking WHERE user_id=?",
    "match_messages": "SELECT steam_id, lang, since FROM match_notice_settings WHERE user_id=?",
    "messages_sent": "SELECT share_code, status, created_at FROM match_notices WHERE user_id=? ORDER BY created_at",
    "orders": "SELECT order_id, provider, plan, price, terms_version, lang, created_at FROM billing_orders WHERE user_id=? ORDER BY created_at",
    "calendar": "SELECT days, minutes, start, updated_at FROM training_calendars WHERE user_id=?",
    "subscriptions": "SELECT provider, plan, status, period_end, ends_at, created_at FROM billing_subscriptions WHERE user_id=? ORDER BY created_at",
    "payments": "SELECT transaction_id, amount, currency, refunded, paid_at FROM billing_payments WHERE user_id=? ORDER BY paid_at",
}


def export_user(user_id: str) -> dict[str, list[dict[str, Any]]]:
    found = {}
    with connection() as conn, db_cursor(conn) as cur:
        for name, query in EXPORT.items():
            cur.execute(query.replace("?", "%s") if DATABASE_URL else query, (user_id,))
            found[name] = [dict(row) for row in cur.fetchall()]
    return found


def save_faceit_nickname(user_id: str, nickname: str | None) -> None:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("UPDATE coach_users SET faceit_nickname=%s WHERE user_id=%s" if DATABASE_URL else "UPDATE coach_users SET faceit_nickname=? WHERE user_id=?", (nickname, user_id))


def unlink_steam_account(user_id: str, password: str, new_username: str | None) -> str:
    """Keep a password sign-in available and revoke matchmaking access together. Returns a new session."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        if not DATABASE_URL:
            cur.execute("BEGIN IMMEDIATE")
        lock = " FOR UPDATE" if DATABASE_URL else ""
        cur.execute(f"SELECT username, steam_id, password_hash FROM coach_users WHERE user_id={marker}{lock}", (user_id,))
        row = cur.fetchone()
        if not row or not row["steam_id"]:
            raise ValueError("Steam hesabı bağlı değil.")
        if steam_only(row):
            if not new_username:
                raise ValueError("Vantap için bir kullanıcı adı ve parola belirle.")
            _refuse_taken(cur, new_username)
            encoded = hash_password(password)
            cur.execute(
                f"UPDATE coach_users SET username={marker}, password_hash={marker}, "
                f"steam_id=NULL, steam_persona_name=NULL, steam_avatar_url=NULL WHERE user_id={marker}",
                (new_username, encoded, user_id),
            )
        else:
            if not verify_password(password, row["password_hash"]):
                raise ValueError("Vantap parolan yanlış.")
            cur.execute(
                f"UPDATE coach_users SET steam_id=NULL, steam_persona_name=NULL, steam_avatar_url=NULL WHERE user_id={marker}",
                (user_id,),
            )
        _end_match_access(cur, user_id)
        return _renew_sessions(cur, user_id)  # Whoever came in with that Steam account goes too.

def list_favorites(user_id: str) -> list[dict[str, str]]:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT player_name, team_name FROM coach_favorites WHERE user_id=%s ORDER BY created_at DESC" if DATABASE_URL else "SELECT player_name, team_name FROM coach_favorites WHERE user_id=? ORDER BY created_at DESC", (user_id,))
            rows = cur.fetchall()
    return [{"name": row["player_name"], "team": row["team_name"]} for row in rows]


def set_favorite(user_id: str, name: str, team: str, saved: bool) -> bool:
    """False when the list is full."""
    with connection() as conn:
        with db_cursor(conn) as cur:
            if saved:
                _lock_account(cur, user_id)
                cur.execute(f"SELECT player_name, team_name FROM coach_favorites WHERE user_id={'%s' if DATABASE_URL else '?'}", (user_id,))
                there = [(row["player_name"], row["team_name"]) for row in cur.fetchall()]
                if len(there) >= 200 or (name, team) in there:
                    return (name, team) in there
                cur.execute("INSERT INTO coach_favorites(user_id, player_name, team_name, created_at) VALUES (%s, %s, %s, %s) ON CONFLICT(user_id, player_name, team_name) DO NOTHING" if DATABASE_URL else "INSERT INTO coach_favorites(user_id, player_name, team_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, player_name, team_name) DO NOTHING", (user_id, name, team, int(time.time())))
            else:
                cur.execute("DELETE FROM coach_favorites WHERE user_id=%s AND player_name=%s AND team_name=%s" if DATABASE_URL else "DELETE FROM coach_favorites WHERE user_id=? AND player_name=? AND team_name=?", (user_id, name, team))
    return True
