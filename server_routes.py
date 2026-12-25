"""Public provider directories; no arbitrary host probing or user supplied URLs."""
import asyncio
import ipaddress
import re
import os
import json
import time
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException

from security import tls

router = APIRouter()
PROVIDERS = {
    "warmup": ("WarmupServer", "https://warmupserver.net/servers.php", "https://warmupserver.net/api/servercards/query.php"),
    "cybershoke": ("CYBERSHOKE", "https://cybershoke.net/cs2", "https://cybershoke.net/api/api/v2/main/data"),
    "xplay": ("XPLAY.GG", "https://xplay.gg/tr", "https://xplay.gg/api/play/getAllServers"),
    "pracc": ("PRACC", "https://pracc.com/play", "https://pracc.com/api/csgo/deathmatch/servers"),
}
try:
    _cache = json.loads((Path(__file__).parent / "static/server-directory-snapshot.json").read_text(encoding="utf-8"))
except (OSError, ValueError):
    _cache = {}
_lock = asyncio.Lock()
_checked = 0


def address(value):
    try:
        host, port = str(value).rsplit(":", 1)
        ip = ipaddress.ip_address(host)
        if ip.version == 4 and ip.is_global and 0 < int(port) <= 65535:
            return f"{ip}:{int(port)}"
    except (ValueError, TypeError):
        pass
    return None


def number(value):
    try:
        if isinstance(value, bool) or not str(value).strip().isdecimal():
            return None
        return int(value)
    except (ValueError, TypeError):
        return None


# What the site shows: practice modes on competitive maps. Surf, KZ, BHOP and similar stay out.
_MODES = {
    "deathmatch": ("dm", ""), "dm": ("dm", ""), "dmsingleallweapons": ("dm", ""), "dmmultipmr": ("dm", "MultiCFG"),
    "multicfg": ("dm", "MultiCFG"), "multicfgdm": ("dm", "MultiCFG"), "riflesonly": ("dm", "Rifle"), "nosound": ("dm", "No sound"),
    "hsdm": ("hs", ""), "headshotonly": ("hs", ""), "pistoldm": ("pistol", ""), "pistolsonly": ("pistol", ""),
    "awpdm": ("awp", ""), "awp": ("awp", ""), "retake": ("retake", ""), "pistolretake": ("retake", "Pistol"),
    "duels": ("duel", ""), "5x5": ("5x5", ""),
}
_MAPS = {"ancient", "anubis", "cache", "dust2", "inferno", "mirage", "nuke", "overpass", "train", "vertigo"}
# The four providers spell the same place differently; a few give only a region code.
_REGIONS = {"eu-de": ("", "DE"), "sa-br": ("", "BR"), "sa-ar": ("", "AR"), "me-uae": ("", "AE"), "asia-in": ("", "IN"),
            "asia-hk": ("Hong Kong", "HK"), "asia-sp": ("Singapore", "SG"), "aus-sy": ("Sydney", "AU"),
            "na-ch": ("Chicago", "US"), "na-da": ("Dallas", "US"), "na-la": ("Los Angeles", "US")}
_CITIES = {"San Paulo": "Sao Paulo", "São Paulo": "Sao Paulo", "HongKong": "Hong Kong", "Kiev": "Kyiv", "Nürnberg": "Nuremberg"}
_COUNTRIES = {"UK": "GB", "SEA": "SG", "OCE": "AU", "PO": "PL"}


def listing(row):
    """One provider row in the site's own words, or None when it is not a practice server."""
    mode = _MODES.get(re.sub(r"[^a-z0-9]", "", row.get("mode", "").lower()))
    game_map = next((m for m in row.get("map", "").lower().split("_") if m in _MAPS), None)
    if not mode or not game_map or row["players"] is None:
        return None
    city, country = _REGIONS.get(row["city"], (row["city"], row["country"].upper()))
    city = _CITIES.get(city, city)
    return dict(address=row["address"], provider=row["provider"], group=mode[0], style=mode[1], map=game_map, city=city,
                country="HK" if city == "Hong Kong" else _COUNTRIES.get(country, country),
                players=row["players"], capacity=row["capacity"])


def normalize(provider, payload):
    rows = []
    if provider == "warmup":
        if payload.get("ok") is not True or payload.get("demo") or payload.get("stale"):
            raise ValueError("Provider data unavailable")
        for item in payload["cards"]:
            live = item.get("live") or {}
            rows.append(dict(address=item.get("ip"), name=" · ".join(item.get("lines", [])),
                mode=item.get("mode", "DM"), city=item.get("city", ""), country=item.get("code", ""),
                map=item.get("map", ""), players=live.get("server_current_users"), capacity=live.get("server_total_shown_slots"),
                bots=live.get("server_current_bots"), proSlots=number(live.get("server_pro_slots")),
                legendSlots=number(live.get("server_legend_slots")), stale=live.get("freshness") != "fresh"))
    elif provider == "xplay":
        modes = {1:'Deathmatch',2:'HS DM',3:'Pistol DM',4:'AWP DM',5:'BHOP',6:'Arena',7:'Retake',8:'Duels',9:'Pistol Retake',10:'Surf',11:'KZ',13:'AWP',14:'Fast Arena',15:'PUBLIC',16:'Bots',18:'Capture the Flag',25:'CS2',27:'5x5',28:'2x2',33:'Fun Modes'}
        for item in payload['serversList']:
            mode = modes.get(item.get('GameModeID'), 'Other')
            rows.append(dict(address=f"{item.get('IP')}:{item.get('Port')}", name=f"{mode} #{item.get('NameSite', '')}",
                mode=mode, city=item.get('City',''), country=item.get('CountryCode',''), map=item.get('CurrentMap',''),
                players=item.get('Online'), capacity=item.get('TotalSlots'), bots=None, stale=False))
    elif provider == "pracc":
        for item in payload:
            if item.get("Game") != "cs2":
                continue
            mode = str(item.get("Mode", "")).replace(";", " · ")
            rows.append(dict(address=item.get("Address"), name="PRACC · " + mode,
                mode=mode, city=item.get("Region", ""), country="", map=item.get("MapName", ""),
                players=item.get("NumPlayersLive"), capacity=item.get("MaxPlayers"), bots=None, stale=False))
    else:
        modules = payload["data"]["modules"]
        locations = {x["location"]: x for x in modules["servers_locations"]["data"]}
        # Game 2 is CS2. Game 1 is legacy CS:GO and must never be included.
        groups = modules["servers"]["data"]["servers"]["2"]
        for categories in groups.values():
            for servers in categories.values():
                for item in servers:
                    if item.get("id_games") != 2:
                        continue
                    loc = locations.get(item.get("location"), {})
                    rows.append(dict(address=f"{item.get('ip')}:{item.get('port')}",
                        name=f"{item.get('mode', '')} #{item.get('num', '')}", mode=item.get("mode", ""),
                        city=loc.get("city", item.get("location", "")), country=loc.get("country", ""),
                        map=item.get("map", ""), players=item.get("players"), capacity=item.get("maxplayers"), bots=None, stale=False))
    clean = {}
    for row in rows:
        addr = address(row["address"])
        if not addr:
            continue
        row.update(address=addr, id=f"{provider}:{addr}", provider=provider)
        for field in ("players", "capacity", "bots"):
            row[field] = number(row[field])
        for field in ("name", "mode", "city", "country", "map"):
            row[field] = str(row[field] or "")[:180]
        clean[addr] = row
    if not clean:
        raise ValueError("Empty directory")
    return list(clean.values())


# Provider domains in Steam hostnames alone do not prove server ownership.
# Only accept game endpoints also listed by the provider. Never accept client filters.
_STEAM_NAMES = {"cybershoke": "cybershoke", "xplay": "xplay.gg"}
_catalog = {k: {r["address"]: r for r in _cache.get(k, {}).get("servers", [])}
            for k in _STEAM_NAMES}


def steam_mode(name):
    text = name.upper().split("#")[0].split("[")[0]
    for pattern, label in (
        (r"CUSTOM MATCHES", "Custom Matches"), (r"SKIN (?:INSPECT|VIEWER)", "Skin Inspect"),
        (r"RETAKE CARDS", "Retake Cards"), (r"DUELS 2X2", "Duels 2x2"),
        (r"DM MULTICFG", "MultiCFG DM"), (r"SURF COMBAT", "Surf Combat"),
        (r"PISTOL\s*RETAKE", "Pistol Retake"), (r"RETAKE", "Retake"),
        (r"PISTOL\s*(?:DM|DEATHMATCH)", "Pistol DM"),
        (r"HS\s*(?:DM|DEATHMATCH)", "HS DM"), (r"AWP\s*DM", "AWP DM"),
        (r"AIM\s*DM", "AIM-DM"), (r"(?:DEATHMATCH|DM)\b", "Deathmatch"),
        (r"DUELS?", "Duels"), (r"5[XХV]5", "5x5"), (r"2[XХV]2", "2x2"),
        (r"\b(AWP|ARENA|SURF|KZ|BHOP|CLUTCH|PUBLIC|EXECUTE|RUSH|HNS|JAIL|KNIFE|MANIAC|DEATHRUN|MINIGAMES)\b", None),
    ):
        match = re.search(pattern, text)
        if match:
            return label or match.group()
    return ""


def steam_capacity(name, reported):
    # Some hosts publish the engine ceiling even for e.g. 9-slot rooms.
    limit = number(reported)
    slots = re.search(r"\b([1-9]\d?) SLOTS?\b", name, re.I)
    if slots and int(slots[1]) <= (limit or 64):
        return int(slots[1])
    return limit if limit and limit < 64 else None


def steam_rows(key, items):
    clean = {}
    for row in items:
        if not isinstance(row, dict) or number(row.get("appid")) != 730 or row.get("password"):
            continue
        name = str(row.get("name") or "")[:180]
        if _STEAM_NAMES[key] not in name.casefold():
            continue
        query = address(row.get("addr"))
        if not query:
            continue
        host, port = query.split(":")
        endpoint = address(f"{host}:{row.get('gameport', port)}")
        known = _catalog[key].get(endpoint)
        if not known:
            continue
        code = re.search(r"\[([A-Z]{2})\]", name)
        if code and code[1] != known["country"].upper():
            continue
        players = number(row.get("players"))
        capacity = steam_capacity(name, row.get("max_players"))
        if capacity is None and (known.get("capacity") or 0) >= (players or 0):
            capacity = known.get("capacity")
        clean[endpoint] = dict(id=f"{key}:{endpoint}", provider=key, address=endpoint,
            name=name, mode=steam_mode(name), city=known["city"], country=known["country"],
            map=str(row.get("map") or "")[:100], players=players,
            capacity=capacity, bots=number(row.get("bots")), stale=False)
    return list(clean.values())


async def steam_directory(client, key):
    api_key = os.getenv("STEAM_API_KEY", "").strip()
    if not api_key:
        return [], "not_configured"
    try:
        response = await client.get("https://api.steampowered.com/IGameServersService/GetServerList/v1/",
            params={"filter": rf"\appid\730\name_match\*{_STEAM_NAMES[key]}*", "limit": 5000},
            headers={"x-webapi-key": api_key}, timeout=6)
        if not response.is_success:
            return [], f"HTTP {response.status_code}"
        items = response.json()["response"].get("servers", [])
        rows = steam_rows(key, items)
        return rows, "matched" if rows else "no_match" if items else "empty"
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return [], "unavailable"


async def refresh(client, key):
    try:
        response = await client.get(PROVIDERS[key][2], timeout=6)
        response.raise_for_status()
        rows = normalize(key, response.json())
        if key in _STEAM_NAMES:
            _catalog[key] = {row["address"]: row for row in rows}
        now = time.time()
        _cache[key] = {"servers": rows, "updatedAt": now, "checkedAt": now, "stale": False}
        return
    except httpx.TimeoutException:
        reason = "Sağlayıcı zamanında yanıt vermedi."
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        reason = {403: "Sağlayıcı erişime izin vermedi (403).",
                  429: "İstek sınırına ulaşıldı (429)."}.get(status, f"Sağlayıcı yanıtı HTTP {status}.")
    except httpx.HTTPError:
        reason = "Sağlayıcıya bağlanılamadı."
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OverflowError):
        reason = "Geçerli bir sunucu listesi alınamadı."
    steam_status = None
    if key in _STEAM_NAMES:
        rows, steam_status = await steam_directory(client, key)
        if rows:
            now = time.time()
            _cache[key] = {"servers": rows, "updatedAt": now, "checkedAt": now, "stale": False,
                           "source": "steam", "directError": reason, "steamStatus": steam_status}
            return
    _cache[key] = {**_cache.get(key, {}), "stale": True, "error": reason,
                   "steamStatus": steam_status, "checkedAt": time.time()}


@router.get("/api/servers")
async def server_directory(retry: str = ""):
    global _checked
    if retry and retry != "all" and retry not in PROVIDERS:
        raise HTTPException(400, "Bilinmeyen sağlayıcı")
    async with _lock:
        if not _checked or time.monotonic() - _checked > 90 or not _cache:
            async with httpx.AsyncClient(timeout=10, follow_redirects=False, verify=tls()) as client:
                await asyncio.gather(*(refresh(client, key) for key, info in PROVIDERS.items() if info[2]))
            _checked = time.monotonic()
        elif retry:
            keys = PROVIDERS if retry == "all" else [retry]
            due = [k for k in keys if time.time() - _cache.get(k, {}).get("checkedAt", 0) >= 20]
            if due:
                async with httpx.AsyncClient(timeout=10, follow_redirects=False, verify=tls()) as client:
                    await asyncio.gather(*(refresh(client, k) for k in due))
                if retry == "all":
                    _checked = time.monotonic()
    providers, servers = [], []
    for key, (name, url, endpoint) in PROVIDERS.items():
        cached = _cache.get(key, {})
        age = time.time() - cached.get("updatedAt", 0)
        live = age < 86400 and not cached.get("stale", True)
        # Old numbers would send players to full or closed servers, so only fresh rows are listed.
        rows = [r for r in map(listing, (s for s in cached.get("servers", []) if not s["stale"])) if r] if live else []
        servers += rows
        providers.append(dict(id=key, name=name, url=url, count=len(rows), updatedAt=cached.get("updatedAt"),
            source=cached.get("source", "provider"), directError=cached.get("directError"),
            steamStatus=cached.get("steamStatus"), checkedAt=cached.get("checkedAt"), error=cached.get("error"),
            retryAfter=max(0, 20 - int(time.time() - cached.get("checkedAt", 0))),
            status="directory" if not endpoint else "updated" if live else "unavailable"))
    # Configured by the operator. This is not a live occupancy or ping measurement.
    own = address(os.getenv("CLONE_WARMUP_ADDRESS", ""))
    return {"providers": providers, "servers": servers, "cloneWarmup": {"address": own} if own else None}
