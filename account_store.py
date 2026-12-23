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
    """Close Supabase's public data API for our tables. The table owner is unaffected."""
    if not DATABASE_URL:
        return
    cur.execute("SELECT name FROM unnest(%s::text[]) AS name JOIN pg_class ON oid = to_regclass(name) WHERE NOT relrowsecurity", (list(tables),))
    for row in cur.fetchall():  # Fixed names from our own modules. Only new ones: this needs an exclusive lock.
        cur.execute(f"ALTER TABLE {row['name']} ENABLE ROW LEVEL SECURITY")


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
    columns = ("steam_id", "steam_persona_name", "steam_avatar_url")
    if DATABASE_URL:
        added = [f"ALTER TABLE coach_users ADD COLUMN IF NOT EXISTS {column} TEXT" for column in columns]
    else:
        present = {row["name"] for row in cur.execute("PRAGMA table_info(coach_users)").fetchall()}
        added = [f"ALTER TABLE coach_users ADD COLUMN {column} TEXT" for column in columns if column not in present]
    run_all(cur, added + [
        "CREATE UNIQUE INDEX IF NOT EXISTS coach_users_steam_id_unique ON coach_users(steam_id)",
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
    protect_tables(cur, "coach_users", "coach_sessions", "steam_login_states", "coach_favorites")


def init_database() -> None:
    prepare_database(account_tables)


# Each scrypt call needs 16 MB. Bound parallel work on small instances.
_hash_slots = threading.BoundedSemaphore(4)


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int, length: int) -> bytes:
    with _hash_slots:
        return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=length)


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


def create_user(username: str, password: str) -> dict[str, Any]:
    user_id = str(uuid.uuid4())
    encoded = hash_password(password)
    try:
        with connection() as conn:
            with db_cursor(conn) as cur:
                cur.execute("INSERT INTO coach_users(user_id, username, password_hash, created_at) VALUES (%s, %s, %s, %s)" if DATABASE_URL else "INSERT INTO coach_users(user_id, username, password_hash, created_at) VALUES (?, ?, ?, ?)", (user_id, username, encoded, int(time.time())))
    except Exception as exc:
        if "unique" in str(exc).lower() or "duplicate" in str(exc).lower():
            raise ValueError("Bu kullanıcı adı zaten kullanımda.") from exc
        raise
    return {"user_id": user_id, "username": username, "faceit_nickname": None}


def authenticate_user(username: str, password: str) -> dict[str, Any] | None:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT user_id, username, password_hash, faceit_nickname, steam_id, steam_persona_name, steam_avatar_url FROM coach_users WHERE username = %s" if DATABASE_URL else "SELECT user_id, username, password_hash, faceit_nickname, steam_id, steam_persona_name, steam_avatar_url FROM coach_users WHERE username = ?", (username,))
            row = cur.fetchone()
    matches = verify_password(password, row["password_hash"] if row else _UNKNOWN_USER_HASH)
    if not row or not matches:
        return None
    return {"user_id": row["user_id"], "username": row["username"], "faceit_nickname": row["faceit_nickname"], "steam_id": row["steam_id"], "steam_persona_name": row["steam_persona_name"], "steam_avatar_url": row["steam_avatar_url"]}


def create_steam_login_state(state: str, user_id: str | None = None) -> None:
    state_hash = hashlib.sha256(state.encode("utf-8")).hexdigest()
    expires_at = int(time.time()) + 600
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("DELETE FROM steam_login_states WHERE expires_at <= %s" if DATABASE_URL else "DELETE FROM steam_login_states WHERE expires_at <= ?", (int(time.time()),))
            cur.execute("INSERT INTO steam_login_states(state_hash, user_id, expires_at) VALUES (%s, %s, %s)" if DATABASE_URL else "INSERT INTO steam_login_states(state_hash, user_id, expires_at) VALUES (?, ?, ?)", (state_hash, user_id, expires_at))


def consume_steam_login_state(state: str) -> dict[str, Any] | None:
    state_hash = hashlib.sha256(state.encode("utf-8")).hexdigest()
    now = int(time.time())
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT user_id, expires_at FROM steam_login_states WHERE state_hash = %s" if DATABASE_URL else "SELECT user_id, expires_at FROM steam_login_states WHERE state_hash = ?", (state_hash,))
            row = cur.fetchone()
            cur.execute("DELETE FROM steam_login_states WHERE state_hash = %s" if DATABASE_URL else "DELETE FROM steam_login_states WHERE state_hash = ?", (state_hash,))
    if not row or int(row["expires_at"]) <= now:
        return None
    return {"user_id": row["user_id"]}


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
            cur.execute("INSERT INTO coach_users(user_id, username, password_hash, steam_id, steam_persona_name, steam_avatar_url, created_at) VALUES (%s, %s, %s, %s, %s, %s, %s)" if DATABASE_URL else "INSERT INTO coach_users(user_id, username, password_hash, steam_id, steam_persona_name, steam_avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", (user_id, username, password_hash, steam_id, persona_name, avatar_url, int(time.time())))
    return {"user_id": user_id, "username": username, "faceit_nickname": None, "steam_id": steam_id, "steam_persona_name": persona_name, "steam_avatar_url": avatar_url}


def link_steam_account(user_id: str, steam_id: str, persona_name: str | None, avatar_url: str | None) -> dict[str, Any]:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT user_id FROM coach_users WHERE steam_id = %s" if DATABASE_URL else "SELECT user_id FROM coach_users WHERE steam_id = ?", (steam_id,))
            owner = cur.fetchone()
            if owner and owner["user_id"] != user_id:
                raise ValueError("Bu Steam hesabı başka bir Vantap hesabına bağlı.")
            cur.execute("SELECT user_id, username, faceit_nickname, steam_id FROM coach_users WHERE user_id = %s" if DATABASE_URL else "SELECT user_id, username, faceit_nickname, steam_id FROM coach_users WHERE user_id = ?", (user_id,))
            user = cur.fetchone()
            if not user:
                raise ValueError("Vantap hesabı bulunamadı.")
            if user["steam_id"] and user["steam_id"] != steam_id:
                raise ValueError("Bu Vantap hesabına zaten farklı bir Steam hesabı bağlı.")
            cur.execute("UPDATE coach_users SET steam_id=%s, steam_persona_name=%s, steam_avatar_url=%s WHERE user_id=%s" if DATABASE_URL else "UPDATE coach_users SET steam_id=?, steam_persona_name=?, steam_avatar_url=? WHERE user_id=?", (steam_id, persona_name, avatar_url, user_id))
    return {**dict(user), "steam_id": steam_id, "steam_persona_name": persona_name, "steam_avatar_url": avatar_url}

def create_session(user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    expires_at = int(time.time()) + 60 * 60 * 24 * 30
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("DELETE FROM coach_sessions WHERE expires_at <= %s" if DATABASE_URL else "DELETE FROM coach_sessions WHERE expires_at <= ?", (int(time.time()),))
            cur.execute("INSERT INTO coach_sessions(token_hash, user_id, expires_at) VALUES (%s, %s, %s)" if DATABASE_URL else "INSERT INTO coach_sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)", (token_hash, user_id, expires_at))
    return token


def get_user_for_session(token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT u.user_id, u.username, u.faceit_nickname, u.steam_id, u.steam_persona_name, u.steam_avatar_url FROM coach_sessions s JOIN coach_users u ON u.user_id=s.user_id WHERE s.token_hash=%s AND s.expires_at>%s" if DATABASE_URL else "SELECT u.user_id, u.username, u.faceit_nickname, u.steam_id, u.steam_persona_name, u.steam_avatar_url FROM coach_sessions s JOIN coach_users u ON u.user_id=s.user_id WHERE s.token_hash=? AND s.expires_at>?", (token_hash, int(time.time())))
            row = cur.fetchone()
    return dict(row) if row else None


def delete_session(token: str | None) -> None:
    if not token:
        return
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("DELETE FROM coach_sessions WHERE token_hash=%s" if DATABASE_URL else "DELETE FROM coach_sessions WHERE token_hash=?", (token_hash,))


def delete_user_sessions(user_id: str) -> None:
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(f"DELETE FROM coach_sessions WHERE user_id={marker}", (user_id,))
        # A half-finished Steam link belongs to the browser that started it.
        cur.execute(f"DELETE FROM steam_login_states WHERE user_id={marker}", (user_id,))


def change_password(user_id: str, current: str, new: str) -> None:
    """Replace the password and end every session, including a thief's, in one transaction."""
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
        cur.execute(f"DELETE FROM coach_sessions WHERE user_id={marker}", (user_id,))
        cur.execute(f"DELETE FROM steam_login_states WHERE user_id={marker}", (user_id,))


def save_faceit_nickname(user_id: str, nickname: str | None) -> None:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("UPDATE coach_users SET faceit_nickname=%s WHERE user_id=%s" if DATABASE_URL else "UPDATE coach_users SET faceit_nickname=? WHERE user_id=?", (nickname, user_id))


def unlink_steam_account(user_id: str, password: str, new_username: str | None) -> None:
    """Keep a password sign-in available and revoke matchmaking access together."""
    marker = "%s" if DATABASE_URL else "?"
    with connection() as conn, db_cursor(conn) as cur:
        if not DATABASE_URL:
            cur.execute("BEGIN IMMEDIATE")
        lock = " FOR UPDATE" if DATABASE_URL else ""
        cur.execute(f"SELECT username, steam_id, password_hash FROM coach_users WHERE user_id={marker}{lock}", (user_id,))
        row = cur.fetchone()
        if not row or not row["steam_id"]:
            raise ValueError("Steam hesabı bağlı değil.")
        steam_only = row["username"] == f'steam_{row["steam_id"]}'
        if steam_only:
            if not new_username:
                raise ValueError("Vantap için bir kullanıcı adı ve parola belirle.")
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
        cur.execute(f"DELETE FROM steam_login_states WHERE user_id={marker}", (user_id,))
        cur.execute(f"DELETE FROM cs2_tracking WHERE user_id={marker}", (user_id,))
        cur.execute(f"DELETE FROM cs2_matches WHERE user_id={marker} AND status != 'complete'", (user_id,))

def list_favorites(user_id: str) -> list[dict[str, str]]:
    with connection() as conn:
        with db_cursor(conn) as cur:
            cur.execute("SELECT player_name, team_name FROM coach_favorites WHERE user_id=%s ORDER BY created_at DESC" if DATABASE_URL else "SELECT player_name, team_name FROM coach_favorites WHERE user_id=? ORDER BY created_at DESC", (user_id,))
            rows = cur.fetchall()
    return [{"name": row["player_name"], "team": row["team_name"]} for row in rows]


def set_favorite(user_id: str, name: str, team: str, saved: bool) -> None:
    with connection() as conn:
        with db_cursor(conn) as cur:
            if saved:
                cur.execute("INSERT INTO coach_favorites(user_id, player_name, team_name, created_at) VALUES (%s, %s, %s, %s) ON CONFLICT(user_id, player_name, team_name) DO NOTHING" if DATABASE_URL else "INSERT INTO coach_favorites(user_id, player_name, team_name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, player_name, team_name) DO NOTHING", (user_id, name, team, int(time.time())))
            else:
                cur.execute("DELETE FROM coach_favorites WHERE user_id=%s AND player_name=%s AND team_name=%s" if DATABASE_URL else "DELETE FROM coach_favorites WHERE user_id=? AND player_name=? AND team_name=?", (user_id, name, team))
