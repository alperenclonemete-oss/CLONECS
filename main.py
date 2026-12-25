from __future__ import annotations

import asyncio
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import json
from functools import lru_cache
import os
import re
import secrets
import sqlite3
import time
from urllib.parse import quote, unquote, urlencode, urlsplit
from pathlib import Path
from typing import Annotated, Any

import httpx
from dotenv import load_dotenv
from psycopg import DataError
from fastapi import Depends, FastAPI, HTTPException, Path as PathParam, Query, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
load_dotenv()

from account_store import NAME_TAKEN, THREADS, Busy, LinkEnded, account_tables, change_password, check_password, consume_steam_login_state, create_link, create_session, create_steam_login_state, create_user, delete_session, delete_user, delete_user_sessions, export_user, find_user, get_user, get_user_for_session, link_owner, link_steam_account, list_favorites, persistent_storage_configured, prepare_database, reset_password, save_email, save_faceit_nickname, set_favorite, sign_in, signed_in_lately, steam_only, unlink_steam_account, upsert_steam_user, verify_email
from training_analysis import COMPARED, compact, compare, map_records
from security import TOO_MANY, SecurityMiddleware, accounts, client_ip, email_address, secure_cookies, tls
import billing
import mail
from site_info import legal_ready

BASE_DIR = Path(__file__).resolve().parent
FACEIT_API_KEY = os.getenv("FACEIT_API_KEY", "").strip()
FACEIT_GAME_ID = os.getenv("FACEIT_GAME_ID", "cs2").strip() or "cs2"
FACEIT_BASE_URL = "https://open.faceit.com/data/v4"
STEAM_API_KEY = os.getenv("STEAM_API_KEY", "").strip()
STEAM_API_BASE = "https://api.steampowered.com"
STEAM_OPENID_URL = "https://steamcommunity.com/openid/login"
STEAM_APP_ID = 730

# API documentation is not published: it lists every endpoint for attackers.
app = FastAPI(title="Vantap", version="2.5.0", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(SecurityMiddleware)
from match_routes import router as match_router
from match_tracking import tracking_tables
from match_notices import notice_tables
app.include_router(match_router)
from server_routes import router as server_router
app.include_router(server_router)
import ranking_routes
app.include_router(ranking_routes.router)
from esports_routes import router as esports_router
app.include_router(esports_router)
from lineup_admin import router as lineup_admin_router, lineup_tables
app.include_router(lineup_admin_router)
from lineup_clips import router as lineup_clips_router
app.include_router(lineup_clips_router)
from billing_routes import router as billing_router
app.include_router(billing_router)
from training_plus import router as training_plus_router, calendar_tables
app.include_router(training_plus_router)
from owner_routes import router as owner_router
app.include_router(owner_router)
import site_pages
app.include_router(site_pages.robots)

app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")

@app.on_event("startup")
async def initialize_account_store() -> None:
    # Python would take a number that depends on the machine. On a small one the password checks could fill it.
    asyncio.get_running_loop().set_default_executor(ThreadPoolExecutor(THREADS, "vantap"))
    await asyncio.to_thread(prepare_database, account_tables, lineup_tables, tracking_tables, notice_tables, billing.billing_tables, calendar_tables)
    app.state.ranking_task = ranking_routes.start()
    later(billing.finish_stops())


@app.on_event("shutdown")
async def stop_rankings():
    task = getattr(app.state, "ranking_task", None)
    if task:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@app.exception_handler(StarletteHTTPException)
async def refused(request: Request, exc: StarletteHTTPException):
    """A visitor with a wrong address gets a page, a script gets the usual short answer."""
    if exc.status_code == 404 and not request.url.path.startswith(("/api/", "/static/")) and "text/html" in request.headers.get("accept", ""):
        return site_pages.lost(request)
    return await http_exception_handler(request, exc)


@app.exception_handler(Busy)
async def busy(request: Request, exc: Busy):
    return JSONResponse({"detail": TOO_MANY}, 503, {"Retry-After": "5"})


UNREADABLE = "İstek okunamadı. Sayfayı yenileyip tekrar dene."


@app.exception_handler(RequestValidationError)
@app.exception_handler(UnicodeEncodeError)
@app.exception_handler(DataError)
async def unreadable(request: Request, exc: Exception):
    """Half characters, zero bytes, NaN and wrong fields. The usual answer would send back what was typed, codes included."""
    return JSONResponse({"detail": UNREADABLE}, 422 if isinstance(exc, RequestValidationError) else 400)


# Provider requests spend our API quota, so only signed-in visitors may start them.
# Remember valid sessions briefly: one profile page starts several requests at once.
_session_checks: dict[str, tuple[float, str]] = {}  # token: (valid until, user id)


async def require_session(request: Request) -> None:
    token = request.cookies.get("cs2coach_session")
    now = time.monotonic()
    if token and _session_checks.get(token, (0, ""))[0] > now:
        return
    user = await asyncio.to_thread(get_user_for_session, token)
    if not user:
        raise HTTPException(status_code=401, detail="Önce giriş yap.")
    if len(_session_checks) >= 5000:
        _session_checks.clear()
    _session_checks[token] = (now + 60, user["user_id"])


async def end_session(token: str | None) -> None:
    await asyncio.to_thread(delete_session, token)
    _session_checks.pop(token or "", None)


def forget_user_sessions(user_id: str) -> None:
    for token in [token for token, (_, owner) in _session_checks.items() if owner == user_id]:
        _session_checks.pop(token, None)


SIGNED_IN = [Depends(require_session)]
# Identifiers become part of a provider URL. Never allow separators such as / ? or #.
ProviderId = Annotated[str, PathParam(pattern=r"^[A-Za-z0-9_-]{1,100}$")]


async def faceit_get(path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    if not FACEIT_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="FACEIT_API_KEY ayarlanmamış. .env dosyasına sunucu tarafı API anahtarını ekleyin.",
        )
    headers = {"Authorization": f"Bearer {FACEIT_API_KEY}", "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=20.0, verify=tls()) as client:
            response = await client.get(f"{FACEIT_BASE_URL}{path}", params=params, headers=headers)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"FACEIT API bağlantı hatası: {exc.__class__.__name__}") from exc
    if response.status_code == 404:
        raise HTTPException(status_code=404, detail="FACEIT üzerinde oyuncu veya kayıt bulunamadı.")
    if response.status_code == 429:
        raise HTTPException(status_code=429, detail="FACEIT API istek sınırına ulaşıldı. Biraz sonra tekrar deneyin.")
    if response.status_code in (401, 403):
        raise HTTPException(status_code=502, detail="FACEIT API anahtarı geçersiz veya bu istek için yetkisiz.")
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"FACEIT API hata döndürdü (HTTP {response.status_code}).")
    try:
        return response.json()
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="FACEIT API geçerli JSON döndürmedi.") from exc



PRO_CONFIG_SNAPSHOT = BASE_DIR / "static" / "pro_players.json"
PRO_CONFIG_INDEX = BASE_DIR / "static" / "player-config-index.json"
PRO_ROSTER_SNAPSHOT = BASE_DIR / "static" / "pro-teams.json"


def _read_local_json(path: Path) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return None


def _local_pro_config_fallback() -> list[dict[str, Any]]:
    """Build truthful player entries from the checked-in config index and roster."""
    config_data = _read_local_json(PRO_CONFIG_INDEX)
    roster_data = _read_local_json(PRO_ROSTER_SNAPSHOT)
    config_items = config_data if isinstance(config_data, list) else []
    by_name: dict[tuple[str, str], dict[str, Any]] = {}

    for entry in config_items:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("player") or entry.get("name") or "").strip()
        team = str(entry.get("team") or "").strip()
        if not name or not team:
            continue
        player = dict(entry)
        player["name"] = name
        player["team"] = team
        player.setdefault("config_file", player.get("file"))
        by_name[(name.casefold(), team.casefold())] = player

    teams = roster_data.get("teams", []) if isinstance(roster_data, dict) else []
    result: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    if isinstance(teams, list):
        for team_entry in teams:
            if not isinstance(team_entry, dict):
                continue
            team = str(team_entry.get("name") or "").strip()
            rank = team_entry.get("rank")
            players = team_entry.get("players", [])
            if not team or not isinstance(players, list):
                continue
            for roster_name in players:
                name = str(roster_name or "").strip()
                key = (name.casefold(), team.casefold())
                if not name or key in seen:
                    continue
                record = dict(by_name.get(key, {}))
                record.update({"name": name, "team": team, "rank": rank})
                result.append(record)
                seen.add(key)

    # If the roster snapshot is unavailable, the config index still provides
    # real player/team/config links without inventing setting values.
    if not result:
        result = list(by_name.values())
    return result


@lru_cache(maxsize=1)
def _pro_config_answer(_changed: int) -> bytes:
    return json.dumps(_pro_configs(), ensure_ascii=False, separators=(",", ":")).encode()


@app.get("/api/pro-configs")
async def pro_configs():
    # Writing out this long list again for each visitor would hold up everybody else.
    changed = PRO_CONFIG_SNAPSHOT.stat().st_mtime_ns if PRO_CONFIG_SNAPSHOT.exists() else 0
    return Response(await asyncio.to_thread(_pro_config_answer, changed), media_type="application/json")


def _pro_configs() -> dict[str, Any]:
    """Serve the bundled snapshot, then fall back to bundled index/roster files."""
    try:
        snapshot = _read_local_json(PRO_CONFIG_SNAPSHOT)
        items = snapshot.get("players", []) if isinstance(snapshot, dict) else snapshot
        if isinstance(items, list):
            valid_items = [
                item for item in items
                if isinstance(item, dict) and item.get("name") and item.get("team")
            ]
            if valid_items:
                return {
                    "items": valid_items,
                    "source": "static/pro_players.json",
                    "source_url": "https://github.com/Guewenn/cs2-pro-sensitivity-database",
                    "generated_at": snapshot.get("generated_at") if isinstance(snapshot, dict) else None,
                    "cached": True,
                    "fallback": False,
                }
    except (OSError, ValueError, httpx.HTTPError):
        # The checked-in index and roster below are independent local backups.
        pass

    fallback_items = _local_pro_config_fallback()
    return {
        "items": fallback_items,
        "source": "static/player-config-index.json + static/pro-teams.json",
        "generated_at": None,
        "cached": True,
        "fallback": True,
        "notice": "Ayar snapshot'ı okunamadı; yerel oyuncu/CFG dizini ve kadro yedeği kullanılıyor.",
    }
def _public_base_url(request: Request) -> str:
    base = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if not base:
        if os.getenv("RENDER"):
            raise HTTPException(status_code=503, detail="Steam girişini açmak için sunucuya PUBLIC_BASE_URL ayarlayın.")
        base = str(request.base_url).rstrip("/")
    parts = urlsplit(base)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.path not in ("", "/"):
        raise HTTPException(status_code=503, detail="PUBLIC_BASE_URL geçerli bir site adresi olmalı.")
    if os.getenv("RENDER") and parts.scheme != "https":
        raise HTTPException(status_code=503, detail="Yayındaki Steam girişi için PUBLIC_BASE_URL https:// ile başlamalı.")
    return base


def _steam_redirect(request: Request, result: str, reason: str | None = None, token: str | None = None, link: str | None = None) -> RedirectResponse:
    base = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if not base:
        base = str(request.base_url).rstrip("/")
    query = {"steam_login": result}
    if reason:
        query["reason"] = reason
    # Browsers never send the part after # to a server, so a one-time link stays out of every log.
    response = RedirectResponse(f"{base}/#reset={link}" if link else f"{base}/?{urlencode(query)}", status_code=303)
    response.delete_cookie("steam_oauth_state", path="/api/auth/steam", httponly=True, secure=secure_cookies(), samesite="lax")
    if token:
        set_session_cookie(response, token)
    return response


async def steam_api_get(interface: str, method: str, params: dict[str, Any]) -> dict[str, Any]:
    if not STEAM_API_KEY:
        raise HTTPException(status_code=503, detail="STEAM_API_KEY sunucuda ayarlanmamış.")
    query = {"key": STEAM_API_KEY, "format": "json", **params}
    try:
        async with httpx.AsyncClient(timeout=15.0, verify=tls()) as client:
            response = await client.get(f"{STEAM_API_BASE}/{interface}/{method}/v1/" if method != "GetPlayerSummaries" and method != "GetUserStatsForGame" else f"{STEAM_API_BASE}/{interface}/{method}/v2/", params=query)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"Steam API bağlantı hatası: {exc.__class__.__name__}") from exc
    if response.status_code in (401, 403):
        raise HTTPException(status_code=502, detail="Steam API erişimi reddedildi. API anahtarını ve profil görünürlüğünü kontrol et.")
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail=f"Steam API HTTP {response.status_code} döndürdü.")
    try:
        return response.json()
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="Steam API geçerli JSON döndürmedi.") from exc


async def steam_player_summary(steam_id: str) -> dict[str, Any] | None:
    if not STEAM_API_KEY:
        return None
    try:
        payload = await steam_api_get("ISteamUser", "GetPlayerSummaries", {"steamids": steam_id})
    except HTTPException:
        return None
    players = ((payload.get("response") or {}).get("players") or [])
    return players[0] if players else None


def keep_steam_state(response: Response, state: str) -> None:
    response.set_cookie("steam_oauth_state", state, max_age=600, path="/api/auth/steam", httponly=True, secure=secure_cookies(), samesite="lax")


@app.get("/api/auth/steam")
async def steam_auth_start(request: Request, intent: str = Query(default="login", pattern="^(login|reset)$")):
    # The state comes back unchanged from Steam and is checked, so it can carry what the visitor wants.
    state = ("reset." if intent == "reset" else "") + secrets.token_urlsafe(32)
    response = RedirectResponse(await steam_address(request, state), status_code=303)
    keep_steam_state(response, state)
    return response


@app.post("/api/auth/steam/link")
async def steam_link_start(payload: dict[str, Any], request: Request, response: Response):
    """A connected Steam account opens this one from then on, so it needs the password like a new address does."""
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(status_code=401, detail="Steam’i bağlamak için önce Vantap hesabına giriş yap.")
    await confirm_password(user, payload.get("password"))
    state = secrets.token_urlsafe(32)
    try:
        address = await steam_address(request, state, user["user_id"], request.cookies["cs2coach_session"])
    except LinkEnded as exc:
        raise HTTPException(401, "Steam’i bağlamak için önce Vantap hesabına giriş yap.") from exc
    keep_steam_state(response, state)
    return {"url": address}


async def steam_address(request: Request, state: str, user_id: str | None = None, session: str = "") -> str:
    base = _public_base_url(request)
    await asyncio.to_thread(create_steam_login_state, state, user_id, session)
    return_to = f"{base}/api/auth/steam/callback?state={quote(state)}"
    params = {
        "openid.ns": "http://specs.openid.net/auth/2.0",
        "openid.mode": "checkid_setup",
        "openid.return_to": return_to,
        "openid.realm": f"{base}/",
        "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
        "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
    }
    return f"{STEAM_OPENID_URL}?{urlencode(params)}"


@app.get("/api/auth/steam/callback")
async def steam_auth_callback(request: Request):
    state = request.query_params.get("state", "")
    state_cookie = request.cookies.get("steam_oauth_state", "")
    if not state or not state_cookie or not secrets.compare_digest(state.encode(errors="replace"), state_cookie.encode(errors="replace")):
        return _steam_redirect(request, "error", "state")
    state_record = await asyncio.to_thread(consume_steam_login_state, state)
    if not state_record:
        return _steam_redirect(request, "error", "expired")
    query = dict(request.query_params)
    if query.get("openid.mode") != "id_res":
        return _steam_redirect(request, "error", "cancelled")
    try:
        base = _public_base_url(request)
    except HTTPException:
        return _steam_redirect(request, "error", "setup")
    expected_return_to = f"{base}/api/auth/steam/callback?state={quote(state)}"
    if query.get("openid.return_to") != expected_return_to or query.get("openid.op_endpoint") != STEAM_OPENID_URL:
        return _steam_redirect(request, "error", "return")
    claimed_id = query.get("openid.claimed_id", "")
    identity = query.get("openid.identity", "")
    match = re.fullmatch(r"https://steamcommunity\.com/openid/id/(\d{17})", claimed_id)
    if not match or identity != claimed_id:
        return _steam_redirect(request, "error", "identity")
    # Steam only vouches for the fields it signed. All identity fields must be among them.
    signed = set(query.get("openid.signed", "").split(","))
    if not {"op_endpoint", "claimed_id", "identity", "return_to", "response_nonce"} <= signed:
        return _steam_redirect(request, "error", "verify")
    verification = {key: value for key, value in query.items() if key.startswith("openid.")}
    verification["openid.mode"] = "check_authentication"
    try:
        async with httpx.AsyncClient(timeout=15.0, verify=tls()) as client:
            verified = await client.post(STEAM_OPENID_URL, data=verification)
        if verified.status_code != 200 or not re.search(r"(?:^|\r?\n)is_valid:true(?:\r?\n|$)", verified.text):
            return _steam_redirect(request, "error", "verify")
    except httpx.HTTPError:
        return _steam_redirect(request, "error", "verify")
    steam_id = match.group(1)
    if state.startswith("reset."):
        owner = await asyncio.to_thread(find_user, steam_id=steam_id)
        if not owner:
            return _steam_redirect(request, "error", "unknown")
        if not steam_only(owner):
            try:
                return _steam_redirect(request, "reset", link=await asyncio.to_thread(create_link, owner["user_id"], "reset", None, steam_id))
            except LinkEnded:
                return _steam_redirect(request, "error", "expired")
        # Opened with Steam, so there is no password to renew. This sign-in is what they need.
    summary = await steam_player_summary(steam_id)
    persona_name = str(summary.get("personaname") or "") if summary else None
    avatar_url = str(summary.get("avatarfull") or "") if summary else None
    link_user_id = state_record.get("user_id")
    try:
        if link_user_id:
            await asyncio.to_thread(link_steam_account, link_user_id, steam_id, persona_name, avatar_url, state)
            return _steam_redirect(request, "linked")  # This browser is signed in already. A second session would only be left behind.
        user = await asyncio.to_thread(upsert_steam_user, steam_id, persona_name, avatar_url)
    except LinkEnded:
        return _steam_redirect(request, "error", "expired")
    except ValueError:
        return _steam_redirect(request, "error", "already_linked")
    try:
        token = await asyncio.to_thread(lambda: create_session(user["user_id"], steam_id=steam_id))
    except ValueError:
        return _steam_redirect(request, "error", "expired")
    return _steam_redirect(request, "success", token=token)


# Each profile takes four calls of a daily number that the whole site shares. steam id: (valid until, answers)
_steam_profiles: dict[str, tuple[float, list[Any]]] = {}


@app.get("/api/steam/profile")
async def steam_profile(request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(status_code=401, detail="Önce giriş yap.")
    steam_id = user.get("steam_id")
    if not steam_id:
        raise HTTPException(status_code=404, detail="Bu Vantap hesabına Steam bağlı değil.")
    if not STEAM_API_KEY:
        raise HTTPException(status_code=503, detail="Steam API anahtarı sunucuda henüz ayarlanmamış.")
    kept = _steam_profiles.get(steam_id)
    calls = kept[1] if kept and kept[0] > time.monotonic() else await asyncio.gather(
        steam_api_get("ISteamUser", "GetPlayerSummaries", {"steamids": steam_id}),
        steam_api_get("IPlayerService", "GetOwnedGames", {"steamid": steam_id, "include_appinfo": 1, "include_played_free_games": 1, "appids_filter[0]": STEAM_APP_ID}),
        steam_api_get("IPlayerService", "GetRecentlyPlayedGames", {"steamid": steam_id, "count": 0}),
        steam_api_get("ISteamUserStats", "GetUserStatsForGame", {"steamid": steam_id, "appid": STEAM_APP_ID}),
        return_exceptions=True,
    )
    if not kept or kept[1] is not calls:
        while len(_steam_profiles) >= 500:
            _steam_profiles.pop(next(iter(_steam_profiles)))
        _steam_profiles[steam_id] = (time.monotonic() + (300 if all(isinstance(call, dict) for call in calls) else 60), calls)
    summary_data = calls[0] if isinstance(calls[0], dict) else None
    owned_data = calls[1] if isinstance(calls[1], dict) else None
    recent_data = calls[2] if isinstance(calls[2], dict) else None
    stats_data = calls[3] if isinstance(calls[3], dict) else None
    summary_list = ((summary_data or {}).get("response") or {}).get("players") or []
    profile = summary_list[0] if summary_list else {}
    owned_games = ((owned_data or {}).get("response") or {}).get("games") or []
    recent_games = ((recent_data or {}).get("response") or {}).get("games") or []
    owned_cs2 = next((game for game in owned_games if int(game.get("appid", 0) or 0) == STEAM_APP_ID), None)
    recent_cs2 = next((game for game in recent_games if int(game.get("appid", 0) or 0) == STEAM_APP_ID), None)
    player_stats = (stats_data or {}).get("playerstats") or {}
    stats = player_stats.get("stats") if player_stats.get("success") else None
    stats = [{"name": str(item.get("name", "")), "value": item.get("value")} for item in (stats or []) if isinstance(item, dict) and item.get("name") and isinstance(item.get("value"), (int, float, str))]
    playtime = owned_cs2.get("playtime_forever") if owned_cs2 else None
    recent_playtime = recent_cs2.get("playtime_2weeks") if recent_cs2 else None
    failures = ["profile" if not isinstance(calls[0], dict) else None, "owned_games" if not isinstance(calls[1], dict) else None, "recent_playtime" if not isinstance(calls[2], dict) else None, "stats" if not isinstance(calls[3], dict) else None]
    return {
        "steam": {
            "steam_id": steam_id,
            "persona_name": profile.get("personaname") or user.get("steam_persona_name") or user["username"],
            "avatar_url": profile.get("avatarfull") or user.get("steam_avatar_url"),
            "profile_url": profile.get("profileurl") or f"https://steamcommunity.com/profiles/{steam_id}/",
            "visibility_state": profile.get("communityvisibilitystate"),
            "profile_state": profile.get("profilestate"),
        },
        "cs2": {
            "app_id": STEAM_APP_ID,
            "playtime_minutes": playtime,
            "recent_playtime_minutes": recent_playtime,
            "stats": stats,
            "stats_available": bool(stats),
            "match_history": {"available": False, "message": "Steam Web API kişisel CS2 maç maç geçmişi sunmuyor. Bu bölüm ELO veya sonuç uydurmaz; FACEIT maçları FACEIT sekmesinde gösterilir."},
        },
        "unavailable_sources": [item for item in failures if item],
        "source": "Steam Web API · CS2 AppID 730",
        "privacy_note": "Steam profilin veya oyun ayrıntıların gizliyse oyun süresi ve istatistikler eksik dönebilir.",
    }

@app.get("/api/health")
async def health():
    return {"ok": True, "faceit_key_configured": bool(FACEIT_API_KEY), "steam_api_key_configured": bool(STEAM_API_KEY), "game_id": FACEIT_GAME_ID}


@app.get("/api/account")
async def account(request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        return {"authenticated": False, "persistent_storage": persistent_storage_configured()}
    return account_payload(user)


def account_payload(user: dict[str, Any]) -> dict[str, Any]:
    steam_id = user.get("steam_id")
    return {
        "authenticated": True,
        "account_id": user["user_id"],
        "username": user.get("steam_persona_name") or user["username"],
        "faceit_nickname": user.get("faceit_nickname"),
        "steam_id": steam_id,
        "steam_only_login": bool(steam_id and user["username"] == f"steam_{steam_id}"),
        "steam_persona_name": user.get("steam_persona_name"),
        "steam_avatar_url": user.get("steam_avatar_url"),
        "email": user.get("email"),
        "email_verified": user.get("email_verified_at") is not None,
        "mail_service": mail.ready(),
        "mail": user.get("mail_consent_at") is not None,
        "persistent_storage": persistent_storage_configured(),
    }


def valid_local_username(value: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z0-9_.-]{3,32}", value) and not re.fullmatch(r"steam_\d{17}", value, re.IGNORECASE))


def faceit_nickname(value: str) -> str:
    value = value.strip()
    if "/" in value or value.lower().startswith(("faceit.com", "www.faceit.com")):
        try:
            url = urlsplit(value if "://" in value else "https://" + value)
            match = re.fullmatch(r"/(?:[a-z]{2}(?:-[a-z]{2})?/)?players/([^/]+)/?", url.path, re.IGNORECASE)
            value = unquote(match[1]) if url.scheme in ("https", "http") and url.netloc.lower() in ("faceit.com", "www.faceit.com") and match else ""
        except ValueError:
            value = ""
    if not re.fullmatch(r"[\w .-]{2,40}", value):
        raise HTTPException(400, "Geçerli bir FACEIT kullanıcı adı veya profil adresi gir.")
    return value


WEAK_PASSWORD = "Bu parola çok kolay tahmin edilir. Başka bir parola seç."
# What guessing lists start with, in the plain form that plain_letters gives.
COMMON_PASSWORDS = set("""password passw parola parolam sifre sifrem sifreyok yenisifre benimsifrem qwerty qwertyui qwertyuiop qwertz azerty asdf asdfgh asdfghjk
    asdfghjkl zxcvbn zxcvbnm qazwsx qazwsxedc wsxedc qweasd qweasdzxc qweqwe asdasd asdqwe zaqwsx abc abcd abcde abcdef abcdefg abcdefgh aabbcc aaabbb
    iloveyou ilove loveyou lovely love seniseviyorum seviyorum askim askimsin canim bebegim hayatim annem babam allah bismillah turkiye turkey ataturk istanbul ankara izmir
    galatasaray fenerbahce besiktas trabzonspor cimbom karakartal bursaspor fener cimbombom counterstrike counter csgo faceit steam valve vantap clone global
    gamer player headshot dragon monkey master shadow sunshine princess football baseball superman batman pokemon naruto michael jordan charlie letmein welcome
    trustno trustnoone whatever freedom starwars computer internet samsung google facebook instagram killer hunter ranger soccer hockey secret
    login admin administrator root test tester deneme user guest default changeme qwert mehmet mustafa ahmet murat emre burak yusuf eren fatma ayse zeynep elif""".split())
WALKS = ("01234567890123456789", "98765432109876543210", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm", "1q2w3e4r5t6y7u8i9o0p", "q1w2e3r4t5y6u7i8o9p0", "1qaz2wsx3edc4rfv5tgb", "zaq12wsxcde34rfv", "1a2b3c4d5e6f7g8h")


def plain_letters(value: str) -> str:
    """Fenerbahçe, FENERBAHÇE and P@ssw0rd as a guessing program tries them."""
    return value.casefold().replace("i\u0307", "i").translate(str.maketrans("çğıöşüâîû", "cgiosuaiu"))


def weak_password(password: str, username: str) -> bool:
    password.encode()  # Half a character cannot be stored. The handler above answers.
    lowered = plain_letters(password)
    # "password123!" and "1907fenerbahçe" are as easy to guess as the word inside. So are signs that stand for letters.
    bare = [re.sub(r"^[\d\W_]+|[\d\W_]+$", "", form) for form in (lowered, lowered.translate(str.maketrans("@$013457", "asoieast")))]
    return (lowered == plain_letters(username) or not COMMON_PASSWORDS.isdisjoint(bare) or len(set(lowered)) < 4
            or (len(lowered) <= 10 and len(re.sub(r"\d", "", lowered)) <= 2) or re.fullmatch(r"(.{1,4}?)\1+", lowered) is not None
            or any(lowered in walk for walk in WALKS))


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        "cs2coach_session", token, max_age=60 * 60 * 24 * 30, path="/",
        httponly=True, secure=secure_cookies(),
        samesite="strict",
    )


_later: set[asyncio.Task] = set()


def later(work) -> None:
    """Letters are sent after the answer. The time an answer takes must not tell whether an account exists."""
    task = asyncio.create_task(work)
    _later.add(task)
    task.add_done_callback(_later.discard)


def site_address() -> str:
    return os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/") or "http://localhost:8000"


def shown_name(user: dict[str, Any]) -> str:
    """A name is chosen by whoever opened the account. In a letter to somebody who never confirmed the address
    it could be an advertisement or a trap, signed by us."""
    return (user.get("steam_persona_name") or user["username"]) if user.get("email_verified_at") else "vantap"


async def ask_for_proof(user: dict[str, Any], lang: Any) -> bool:
    if not user.get("email") or user.get("email_verified_at") or not mail.ready() or accounts.hit(("proof", user["user_id"]), 5, 86400):
        return False
    link = await asyncio.to_thread(create_link, user["user_id"], "verify", user["email"])
    return await mail.send(user["email"], "verify", str(lang), f"{site_address()}/#verify={link}")


async def send_reset(name: str, lang: Any) -> None:
    user = await asyncio.to_thread(find_user, name)
    if not user or not user.get("email"):
        return
    if steam_only(user):
        await mail.send(user["email"], "steam", str(lang), site_address(), name=shown_name(user))
        return
    link = await asyncio.to_thread(create_link, user["user_id"], "reset", user["email"])
    await mail.send(user["email"], "reset", str(lang), f"{site_address()}/#reset={link}", name=shown_name(user))


async def confirm_password(user: dict[str, Any], password: Any) -> None:
    """A stolen session must not become a way to guess the password from many addresses."""
    if steam_only(user):
        return
    attempts = ("password-user", user["user_id"])
    retry = accounts.hit(attempts, 10, 900)
    if retry:
        raise HTTPException(429, TOO_MANY, headers={"Retry-After": str(retry)})
    try:
        await asyncio.to_thread(check_password, user["user_id"], password)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    accounts.clear(attempts)


async def confirm_steam(token: str | None) -> None:
    """An account without a password, left open on a shared computer, must not be taken over or removed there."""
    if not await asyncio.to_thread(signed_in_lately, token):
        raise HTTPException(403, "Güvenlik için çıkış yapıp Steam ile yeniden gir, sonra tekrar dene.")


# Where players signed in from lately: (name, address). Their own address keeps working while others guess.
_homes: OrderedDict[tuple[str, str], None] = OrderedDict()


def remember_home(user: dict[str, Any], address: str) -> None:
    for name in (user["username"], user.get("email")):
        if name:
            _homes[(name, address)] = None
            _homes.move_to_end((name, address))
    while len(_homes) > 10000:
        _homes.popitem(last=False)


@app.post("/api/account/register")
async def register_account(payload: dict[str, Any], request: Request, response: Response):
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    if not valid_local_username(username):
        raise HTTPException(status_code=400, detail="3–32 karakterlik, ayrılmamış bir kullanıcı adı gir. Harf, rakam, nokta, tire veya alt çizgi kullan.")
    if len(password) < 8 or len(password) > 128:
        raise HTTPException(status_code=400, detail="Parola 8-128 karakter arasında olmalı.")
    if weak_password(password, username):
        raise HTTPException(status_code=400, detail=WEAK_PASSWORD)
    # Before the legal pages exist nobody can agree to them, and we ask for no address.
    legal = legal_ready()
    email = email_address(payload.get("email")) if legal else None
    if legal and payload.get("terms") is not True:
        raise HTTPException(status_code=400, detail="Kayıt olmak için Kullanım Şartları’nı kabul etmen gerekiyor.")
    try:
        user = await asyncio.to_thread(create_user, username, password, email, legal and payload.get("mail") is True, legal)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    await end_session(request.cookies.get("cs2coach_session"))
    token = await asyncio.to_thread(create_session, user["user_id"])
    set_session_cookie(response, token)
    remember_home(user, client_ip(request.headers, request.client))
    later(ask_for_proof(user, payload.get("lang")))
    return account_payload(user)


@app.post("/api/account/login")
async def login_account(payload: dict[str, Any], request: Request, response: Response):
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    # The middleware limits each address. Here one address gets ten tries at one name, so it cannot lock the owner out
    # alone, and guesses spread over many addresses share thirty. An address the player used before is not part of those.
    name, address = (username.lower() if "@" in username else username)[:254], client_ip(request.headers, request.client)
    here, everyone = ("login-here", name, address), ("login-name", name)
    retry = accounts.hit(here, 10, 900) or (0 if (name, address) in _homes else accounts.hit(everyone, 30, 900))
    if retry:
        raise HTTPException(status_code=429, detail=TOO_MANY, headers={"Retry-After": str(retry)})
    found = await asyncio.to_thread(sign_in, username, password) if len(username) <= 254 and len(password) <= 128 else None
    if not found:
        raise HTTPException(status_code=401, detail="Giriş bilgilerin hatalı.")
    user, token = found
    accounts.clear(here)
    accounts.clear(everyone)
    remember_home(user, address)
    await end_session(request.cookies.get("cs2coach_session"))
    set_session_cookie(response, token)
    return account_payload(user)


@app.post("/api/account/logout")
async def logout_account(request: Request, response: Response):
    await end_session(request.cookies.get("cs2coach_session"))
    response.delete_cookie("cs2coach_session", path="/", httponly=True, secure=secure_cookies(), samesite="strict")
    return {"authenticated": False, "persistent_storage": persistent_storage_configured()}


@app.post("/api/account/logout-all")
async def logout_everywhere(request: Request, response: Response):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    await asyncio.to_thread(delete_user_sessions, user["user_id"])
    forget_user_sessions(user["user_id"])
    response.delete_cookie("cs2coach_session", path="/", httponly=True, secure=secure_cookies(), samesite="strict")
    return {"authenticated": False, "persistent_storage": persistent_storage_configured()}


@app.post("/api/account/password")
async def update_password(payload: dict[str, Any], request: Request, response: Response):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    if account_payload(user)["steam_only_login"]:
        raise HTTPException(409, "Bu hesap Steam ile giriş yapıyor. Değiştirilecek bir parola yok.")
    current, new = payload.get("current_password"), payload.get("new_password")
    if not isinstance(current, str) or not isinstance(new, str) or len(current) > 128 or not 8 <= len(new) <= 128:
        raise HTTPException(400, "Parola 8-128 karakter arasında olmalı.")
    if new == current:
        raise HTTPException(400, "Yeni parola eskisinden farklı olmalı.")
    if weak_password(new, user["username"]):
        raise HTTPException(400, WEAK_PASSWORD)
    attempts = ("password-user", user["user_id"])
    retry = accounts.hit(attempts, 10, 900)
    if retry:
        raise HTTPException(429, TOO_MANY, headers={"Retry-After": str(retry)})
    try:
        token = await asyncio.to_thread(change_password, user["user_id"], current, new)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    accounts.clear(attempts)
    forget_user_sessions(user["user_id"])
    set_session_cookie(response, token)  # Only this browser stays signed in.
    later(mail.send(user.get("email"), "changed", str(payload.get("lang")), site_address(), name=shown_name(user)))
    return account_payload(user)


@app.post("/api/account/forgot")
async def forgot_password(payload: dict[str, Any]):
    """The answer is the same whether or not the account exists."""
    name = str(payload.get("name", "")).strip()
    if not 3 <= len(name) <= 254:
        raise HTTPException(400, "E-postanı veya kullanıcı adını yaz.")
    if not mail.ready():
        raise HTTPException(503, "E-posta gönderimi henüz açık değil. Steam bağladıysan parolanı Steam ile yenileyebilirsin.")
    later(send_reset(name, payload.get("lang")))
    return {"ok": True}


@app.post("/api/account/reset")
async def renew_password(payload: dict[str, Any], request: Request, response: Response):
    token, new = str(payload.get("token", ""))[:200], payload.get("password")
    if not isinstance(new, str) or not 8 <= len(new) <= 128:
        raise HTTPException(400, "Parola 8-128 karakter arasında olmalı.")
    try:
        owner = await asyncio.to_thread(link_owner, token, "reset")
        if weak_password(new, owner["username"]):
            raise HTTPException(400, WEAK_PASSWORD)
        user_id, session = await asyncio.to_thread(reset_password, token, new)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    forget_user_sessions(user_id)
    user = await asyncio.to_thread(get_user, user_id)
    await end_session(request.cookies.get("cs2coach_session"))
    set_session_cookie(response, session)
    later(mail.send(user.get("email"), "changed", str(payload.get("lang")), site_address(), name=shown_name(user)))
    return {**account_payload(user), "steam_removed": bool(owner["steam_id"] and not user["steam_id"])}


@app.post("/api/account/verify")
async def confirm_email(payload: dict[str, Any], request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Adresini onaylamak için hesabına giriş yap.")
    try:
        await asyncio.to_thread(verify_email, str(payload.get("token", ""))[:200], user["user_id"])
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"ok": True}


@app.post("/api/account/verify/send")
async def resend_proof(payload: dict[str, Any], request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    if not mail.ready() or not user.get("email"):
        raise HTTPException(409, "Onay maili şu an gönderilemiyor.")
    if not await ask_for_proof(user, payload.get("lang")):
        raise HTTPException(503, "Onay maili şu an gönderilemiyor.")
    return {"ok": True}


@app.get("/api/account/export")
async def export_account(request: Request):
    """Everything we keep about the player, as one file."""
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    data = await asyncio.to_thread(export_user, user["user_id"])
    return JSONResponse(data, headers={"content-disposition": 'attachment; filename="vantap-verilerim.json"'})


@app.post("/api/account/email")
async def update_email(payload: dict[str, Any], request: Request):
    token = request.cookies.get("cs2coach_session")
    user = await asyncio.to_thread(get_user_for_session, token)
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    email = email_address(payload.get("email")) if payload.get("email") else None
    if email != user.get("email"):  # Whoever owns the address can renew the password.
        if steam_only(user):
            await confirm_steam(token)
        await confirm_password(user, payload.get("password"))
    try:
        await asyncio.to_thread(save_email, user["user_id"], email, payload.get("mail") is True, user.get("email"))
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    updated = await asyncio.to_thread(get_user_for_session, token) or user
    if email != user.get("email"):
        if user.get("email_verified_at"):  # The new address may be a thief's. Only the old one reaches the owner.
            later(mail.send(user["email"], "moved", str(payload.get("lang")), site_address(), name=shown_name(user)))
        later(ask_for_proof(updated, payload.get("lang")))
    return account_payload(updated)


@app.post("/api/account/delete")
async def delete_account(payload: dict[str, Any], request: Request, response: Response):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    if payload.get("confirm") is not True:
        raise HTTPException(400, "Hesabı silmeyi onayla.")
    if steam_only(user):
        await confirm_steam(request.cookies.get("cs2coach_session"))
    await confirm_password(user, payload.get("password"))
    try:
        for _ in range(3):
            await billing.end_all(user["user_id"])  # Nobody may keep paying for an account that is gone.
            if await asyncio.to_thread(delete_user, user["user_id"]):
                break
        else:
            raise billing.BillingError()
    except billing.BillingError as exc:
        raise HTTPException(502, str(exc)) from exc
    forget_user_sessions(user["user_id"])
    response.delete_cookie("cs2coach_session", path="/", httponly=True, secure=secure_cookies(), samesite="strict")
    return {"authenticated": False, "persistent_storage": persistent_storage_configured()}


@app.post("/api/account/faceit")
async def save_faceit_profile(payload: dict[str, Any], request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(status_code=401, detail="Önce giriş yap.")
    nickname = faceit_nickname(str(payload.get("nickname", "")))
    profile = await faceit_get("/players", {"nickname": nickname, "game": FACEIT_GAME_ID})
    if not profile.get("player_id"):
        raise HTTPException(status_code=404, detail="FACEIT bu kullanıcı adı için oyuncu profili döndürmedi.")
    canonical_nickname = str(profile.get("nickname") or nickname)
    await asyncio.to_thread(save_faceit_nickname, user["user_id"], canonical_nickname)
    return {"saved": True, "faceit_nickname": canonical_nickname, "ownership_verified": False, "persistent_storage": persistent_storage_configured()}


@app.delete("/api/account/faceit")
async def remove_faceit_profile(request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    await asyncio.to_thread(save_faceit_nickname, user["user_id"], None)
    return account_payload({**user, "faceit_nickname": None})


@app.post("/api/account/steam/disconnect")
async def disconnect_steam(payload: dict[str, Any], request: Request, response: Response):
    token = request.cookies.get("cs2coach_session")
    user = await asyncio.to_thread(get_user_for_session, token)
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    if not user.get("steam_id"):
        raise HTTPException(409, "Steam hesabı bağlı değil.")
    password, username = payload.get("password"), payload.get("username")
    if not isinstance(password, str) or not 8 <= len(password) <= 128:
        raise HTTPException(400, "Vantap parolan 8–128 karakter olmalı.")
    if account_payload(user)["steam_only_login"]:
        username = username.strip() if isinstance(username, str) else ""
        if not valid_local_username(username):
            raise HTTPException(400, "Vantap için geçerli bir kullanıcı adı belirle.")
        if weak_password(password, username):
            raise HTTPException(400, WEAK_PASSWORD)
        await confirm_steam(token)
    else:
        username = None
    try:
        session = await asyncio.to_thread(unlink_steam_account, user["user_id"], password, username)
    except ValueError as exc:
        raise HTTPException(409 if str(exc) == NAME_TAKEN else 400, str(exc)) from exc
    except Exception as exc:
        if getattr(exc, "sqlstate", None) == "23505" or (
            isinstance(exc, sqlite3.IntegrityError) and exc.sqlite_errorcode == sqlite3.SQLITE_CONSTRAINT_UNIQUE
        ):
            raise HTTPException(409, NAME_TAKEN) from exc
        raise
    forget_user_sessions(user["user_id"])
    updated = await asyncio.to_thread(get_user, user["user_id"])
    if not updated:
        raise HTTPException(401, "Oturum sona erdi. Vantap hesabınla tekrar giriş yap.")
    set_session_cookie(response, session)  # Only this browser stays signed in.
    return account_payload(updated)

@app.get("/api/account/favorites")
async def account_favorites(request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(status_code=401, detail="Favorilerini görmek için giriş yap.")
    items = await asyncio.to_thread(list_favorites, user["user_id"])
    return {"items": items}


@app.put("/api/account/favorites")
async def update_account_favorite(payload: dict[str, Any], request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(status_code=401, detail="Favori kaydetmek için giriş yap.")
    name = str(payload.get("name", "")).strip()
    team = str(payload.get("team", "")).strip()
    saved = payload.get("saved")
    if not name or len(name) > 80 or not team or len(team) > 100 or not isinstance(saved, bool):
        raise HTTPException(status_code=400, detail="Oyuncu, takım ve favori durumu geçerli olmalı.")
    if not await asyncio.to_thread(set_favorite, user["user_id"], name, team, saved):
        raise HTTPException(409, "En fazla 200 oyuncu kaydedebilirsin. Önce kaydettiklerinden birini çıkar.")
    return {"items": await asyncio.to_thread(list_favorites, user["user_id"])}

@app.get("/api/player", dependencies=SIGNED_IN)
async def player(nickname: str = Query(min_length=2, max_length=40)):
    nickname = nickname.strip()
    if not re.fullmatch(r"[\w .-]+", nickname, flags=re.UNICODE):
        raise HTTPException(status_code=400, detail="Kullanıcı adında desteklenmeyen karakterler var.")
    result = await faceit_get("/players", {"nickname": nickname, "game": FACEIT_GAME_ID})
    games = result.get("games") or {}
    game = games.get(FACEIT_GAME_ID) or games.get("csgo") or {}
    return {
        "player_id": result.get("player_id"),
        "nickname": result.get("nickname"),
        "avatar": result.get("avatar"),
        "country": result.get("country"),
        "faceit_url": (result.get("faceit_url") or "").replace("{lang}", "en").replace("{player_id}", str(result.get("player_id") or "")),
        "skill_level": game.get("skill_level"),
        "elo": game.get("faceit_elo"),
        "game_id_used": FACEIT_GAME_ID,
    }


@app.get("/api/player/{player_id}/matches", dependencies=SIGNED_IN)
async def matches(player_id: ProviderId, limit: int = Query(default=20, ge=1, le=50)):
    result = await faceit_get(f"/players/{player_id}/history", {"game": FACEIT_GAME_ID, "limit": limit})
    items = result.get("items", [])
    normalized = []
    for item in items:
        teams = item.get("teams") or {}
        results = item.get("results") or {}
        winner = str(results.get("winner") or "")
        my_team_key = next((key for key, team in teams.items() if any(player.get("player_id") == player_id for player in team.get("players", []))), None)
        winning_team_key = winner if winner in teams else next((key for key, team in teams.items() if team.get("team_id") == winner), None)
        won = (my_team_key == winning_team_key) if my_team_key is not None and winning_team_key is not None else None
        match_id = item.get("match_id")
        faceit_url = item.get("faceit_url") or ""
        if faceit_url:
            faceit_url = faceit_url.replace("{lang}", "en").replace("{match_id}", str(match_id or ""))
        elif match_id:
            faceit_url = f"https://www.faceit.com/en/cs2/room/{match_id}"
        normalized.append({
            "match_id": match_id,
            "finished_at": item.get("finished_at"),
            "game_mode": item.get("game_mode"),
            # The history endpoint may expose queue type rather than an actual map.
            "map": item.get("map_name") or item.get("map") or None,
            "match_type": item.get("match_type"),
            "competition_name": item.get("competition_name"),
            "results": results,
            "won": won,
            "teams": teams,
            "faceit_url": faceit_url or None,
        })
    return {"items": normalized, "count": len(normalized)}


@app.get("/api/player/{player_id}/stats", dependencies=SIGNED_IN)
async def stats(player_id: ProviderId):
    return await faceit_get(f"/players/{player_id}/stats/{FACEIT_GAME_ID}")


@app.get("/api/match/{match_id}", dependencies=SIGNED_IN)
async def match_details(match_id: ProviderId):
    return await faceit_get(f"/matches/{match_id}")


@app.get("/api/match/{match_id}/stats", dependencies=SIGNED_IN)
async def match_stats(match_id: ProviderId):
    return await faceit_get(f"/matches/{match_id}/stats")


def numeric(stats: dict[str, Any], *keys: str) -> float | None:
    for key in keys:
        value = stats.get(key)
        if value is None:
            continue
        try:
            return float(str(value).replace("%", "").replace(",", "."))
        except (TypeError, ValueError):
            continue
    return None


@app.get("/api/player/{player_id}/match-stats", dependencies=SIGNED_IN)
async def player_match_stats(player_id: ProviderId, limit: int = Query(default=20, ge=1, le=100)):
    """Return FACEIT's per-match stats without discarding provider fields."""
    response = await faceit_get(
        f"/players/{player_id}/games/{FACEIT_GAME_ID}/stats",
        {"offset": 0, "limit": limit},
    )
    items = response.get("items") or []
    rows = [item.get("stats") or {} for item in items]
    fields = sorted({str(key) for row in rows for key in row})
    field_coverage = {field: sum(field in row and row.get(field) not in (None, "") for row in rows) for field in fields}

    def values(*aliases: str) -> list[float]:
        return [value for row in rows if (value := numeric(row, *aliases)) is not None]

    def mean(values_to_average: list[float]) -> float | None:
        return round(sum(values_to_average) / len(values_to_average), 2) if values_to_average else None

    kills = values("Kills", "kills", "Total Kills")
    deaths = values("Deaths", "deaths", "Total Deaths")
    headshots = values("Headshots", "Headshot Kills", "HS Kills")
    direct_hs = values("Headshots %", "Headshot %", "HS %", "Headshot Percentage")
    total_kills = sum(kills) if kills else None
    total_deaths = sum(deaths) if deaths else None
    kd_values = values("K/D Ratio", "K/D", "KD Ratio")
    kd = round(total_kills / total_deaths, 2) if total_kills is not None and total_deaths else mean(kd_values)
    hs_source = next((key for key in ("Headshots %", "Headshot %", "HS %", "Headshot Percentage") if any(key in row and row.get(key) not in (None, "") for row in rows)), None)
    if headshots and kills and len(headshots) == len(rows) and len(kills) == len(rows) and total_kills:
        hs_pct = round(sum(headshots) / total_kills * 100, 2)
        hs_source = "derived: Headshots / Kills"
    else:
        hs_pct = mean(direct_hs)

    field_summary = {}
    for field in fields:
        lowered = field.casefold()
        if re.search(r"(^|[^a-z])(id|time|date)([^a-z]|$)", lowered) or "finished at" in lowered:
            continue
        field_values = [value for row in rows if (value := numeric(row, field)) is not None]
        if field_values:
            field_summary[field] = {
                "average": mean(field_values),
                "min": min(field_values),
                "max": max(field_values),
                "count": len(field_values),
            }

    normalized_items = []
    for item, row in zip(items, rows):
        match_id = next((row[key] for key in ("Match Id", "Match ID", "match_id", "Match") if row.get(key)), None)
        finished_at = next((row[key] for key in ("Match Finished At", "Finished At", "finished_at") if row.get(key)), None)
        map_name = next((row[key] for key in ("Map", "Map Name", "map", "map_name") if row.get(key)), None)
        normalized_items.append({"match_id": match_id, "finished_at": finished_at, "map": map_name, "stats": row})

    series = {"kd": [], "hs_pct": [], "adr": []}
    for item in normalized_items:
        row = item["stats"]
        kd_value = numeric(row, "K/D Ratio", "K/D", "KD Ratio")
        hs_value = numeric(row, "Headshots %", "Headshot %", "HS %", "Headshot Percentage")
        row_kills = numeric(row, "Kills", "kills", "Total Kills")
        row_headshots = numeric(row, "Headshots", "Headshot Kills", "HS Kills")
        if hs_value is None and row_kills and row_headshots is not None:
            hs_value = row_headshots / row_kills * 100
        adr_value = numeric(row, "ADR", "Average Damage per Round")
        for key, value in (("kd", kd_value), ("hs_pct", hs_value), ("adr", adr_value)):
            if value is not None:
                series[key].append({"match_id": item["match_id"], "finished_at": item["finished_at"], "value": round(value, 2)})
    return {
        "source": "FACEIT Data API per-match player stats",
        "requested_limit": limit,
        "count": len(rows),
        "fields": fields,
        "field_coverage": field_coverage,
        "field_summary": field_summary,
        "metric_sources": {"headshot_pct": hs_source or "not returned by FACEIT"},
        "metrics": {
            "kills_per_match": mean(kills),
            "deaths_per_match": mean(deaths),
            "assists_per_match": mean(values("Assists", "assists")),
            "headshots_per_match": mean(headshots),
            "headshot_pct": hs_pct,
            "kd": kd,
            "kr": mean(values("K/R Ratio", "K/R", "Kills per Round")),
            "adr": mean(values("ADR", "Average Damage per Round")),
            "mvp_per_match": mean(values("MVPs", "MVP")),
        },
        "items": normalized_items,
        "series": series,
    }

# Finished matches never change, so their numbers can stay in memory.
_match_numbers: dict[str, dict[str, Any] | None] = {}
_training_reports: dict[str, tuple[float, dict[str, Any]]] = {}  # nickname: (valid until, report)


async def training_report(nickname: str) -> dict[str, Any]:
    key, now = nickname.casefold(), time.monotonic()
    if key in _training_reports and _training_reports[key][0] > now:
        return _training_reports[key][1]
    player = await faceit_get("/players", {"nickname": nickname, "game": FACEIT_GAME_ID})
    player_id = str(player.get("player_id") or "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", player_id):
        raise HTTPException(status_code=404, detail="FACEIT üzerinde oyuncu veya kayıt bulunamadı.")
    history = await faceit_get(f"/players/{player_id}/games/{FACEIT_GAME_ID}/stats", {"offset": 0, "limit": 30})
    items = history.get("items") or []
    ids = [str((item.get("stats") or {}).get("Match Id") or "") for item in items]
    ids = [i for i in dict.fromkeys(ids) if re.fullmatch(r"[A-Za-z0-9_-]{1,100}", i)][:COMPARED + 2]
    gate = asyncio.Semaphore(4)

    async def load(match_id: str) -> bool:
        if match_id in _match_numbers:
            return True
        async with gate:
            try:
                numbers = compact(await faceit_get(f"/matches/{match_id}/stats"))
            except HTTPException:
                return False
        if len(_match_numbers) >= 3000:
            _match_numbers.clear()
        _match_numbers[match_id] = numbers
        return True

    await asyncio.gather(*(load(i) for i in ids))
    matches = [m for i in ids if (m := _match_numbers.get(i)) and player_id in m["players"]][:COMPARED]
    report = {"source": "faceit", "nickname": player.get("nickname") or nickname, "matches": len(items),
              "compared": len(matches), "topics": compare(player_id, matches), "maps": map_records(items)}
    if len(_training_reports) >= 1000:
        _training_reports.clear()
    _training_reports[key] = (now + 600, report)
    return report


@app.get("/api/training")
async def training(request: Request):
    """Where the signed-in player trails the lobby in their latest FACEIT matches."""
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(status_code=401, detail="Önce giriş yap.")
    if not user.get("faceit_nickname"):
        return {"source": None, "topics": [], "maps": []}
    return await training_report(user["faceit_nickname"])


@app.post("/api/coach-report", dependencies=SIGNED_IN)
async def coach_report(payload: dict[str, Any]):
    """Explain available FACEIT stats with transparent, simple heuristics; no invented demo insights."""
    stats_data = payload.get("stats") or {}
    lifetime = stats_data.get("lifetime") or {}
    segments = stats_data.get("segments") or []
    report: list[dict[str, str]] = []

    matches = payload.get("matches") or []
    known_matches = [match for match in matches if match.get("won") is not None]
    recent_wins = sum(match.get("won") is True for match in known_matches)
    def note(title: str, stat: str, body: str) -> None:
        report.append({"title": title, "stat": stat, "body": body})

    # The page translates titles and bodies, so numbers stay out of them.
    if known_matches:
        recent_rate = recent_wins / len(known_matches) * 100
        stat = f"{recent_wins} / {len(known_matches)}"
        if len(known_matches) < 5:
            note("Daha fazla maç gerekli", stat, "Formun hakkında bir şey söylemek için sonucu belli en az 5 maç gerekiyor.")
        elif recent_rate < 45:
            note("Son maçların kötü gidiyor", stat, "Son iki mağlubiyetinin demosunu aç. Roundları nerede kaybetmişsin, bak: entry mi, retake mi, eco mu?")
        elif recent_rate >= 55:
            note("Formun iyi", stat, "En iyi oynadığın haritaya bak, veto’da onu bırak.")
        else:
            note("Dengeli gidiyorsun", stat, "Kazandığın kadar kaybediyorsun. Antrenman sayfasından bir konu seç, bu hafta ona çalış.")

    map_records: dict[str, list[bool]] = {}
    for match in known_matches:
        map_name = match.get("map")
        if map_name:
            map_records.setdefault(str(map_name), []).append(match["won"] is True)
    for map_name, outcomes in map_records.items():
        if len(outcomes) >= 3:
            note(map_name, f"{sum(outcomes)} / {len(outcomes)}", "Az maç var, kesin konuşmak için erken." if len(outcomes) < 10 else "")

    win_rate = numeric(lifetime, "Win Rate %", "Win Rate", "win_rate")
    recent_stats = payload.get("recent_stats") or {}
    recent_metrics = recent_stats.get("metrics") or {}
    adr = recent_metrics.get("adr")
    if adr is None:
        adr = numeric(lifetime, "Average Damage per Round", "ADR", "Average Damage")
    kd = recent_metrics.get("kd")
    if kd is None:
        kd = numeric(lifetime, "K/D Ratio", "K/D", "KD Ratio")
    hs = recent_metrics.get("headshot_pct")
    if hs is None:
        hs = numeric(lifetime, "Headshots %", "Headshot %", "HS %")

    if win_rate is not None:
        if win_rate < 48:
            note("Win rate’in düşük", f"{win_rate:.1f}%", "Hep aynı haritada mı kaybediyorsun? Harita sonuçlarına bak, en kötüsünü veto’da banla.")
        elif win_rate >= 55:
            note("Win rate’in yüksek", f"{win_rate:.1f}%", "Zayıf olduğun haritada lineup ve taktik çalışıp map pool’unu genişlet.")
    if adr is not None:
        if adr < 65:
            note("ADR’ın düşük", f"{adr:.1f}", "Demoda bak: utility’n hasar veriyor mu, trade alacak kadar yakın mısın? ADR tek başına aim’ini göstermez.")
        elif adr >= 80:
            note("ADR’ın iyi", f"{adr:.1f}", "Hasarın yüksek, kill’in azsa low kalan rakipleri bitirmeye çalış.")
    if kd is not None:
        if kd < 0.9:
            note("K/D’n düşük", f"{kd:.2f}", "Demoda ilk ölümlerine bak: tek başına mı peek attın, trade alacak biri var mıydı?")
        elif kd >= 1.15:
            note("K/D’n iyi", f"{kd:.2f}", "İlk kill’den sonra hayatta kal. Sayı üstünlüğün varken gereksiz peek atma.")
    if hs is not None and hs < 40:
        note("HS oranın düşük", f"{hs:.1f}%", "10 dakika only HS DM at, crosshair’i kafa hizasında tut. AWP oynuyorsan bu oran zaten düşük çıkar.")

    if not report:
        note("Yeterli veri yok", "", "FACEIT bu profil için istatistik göndermedi.")

    return {
        "source": "FACEIT Data API lifetime stats, per-match stats, and match history",
        "confidence_note": "Bu notlar yalnızca istatistiklerinden çıkarıldı. Kesin konuşmak için demoyu izlemek gerekir.",
        "metrics_detected": {"win_rate": win_rate, "adr": adr, "kd": kd, "headshot_pct": hs},
        "recent_results": {"wins": recent_wins, "losses": len(known_matches) - recent_wins, "matches_with_result": len(known_matches), "win_rate": round(recent_wins / len(known_matches) * 100, 1) if known_matches else None},
        "recommendations": report,
        "segments_count": len(segments),
    }


# Last, because it takes every address with a single name.
app.include_router(site_pages.router)
