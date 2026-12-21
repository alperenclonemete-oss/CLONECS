"""Daily refresh for an operator-licensed JSON feed. Never scrape ranking pages."""
import asyncio
from datetime import date, datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter

router = APIRouter()
_archive = json.loads((Path(__file__).parent / "static/hltv-top30.json").read_text(encoding="utf8"))
_current = _archive
_state = {"state": "disabled", "checked_at": None, "last_success": None}


def _https(value):
    url = urlsplit(value)
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        raise ValueError("Invalid URL")
    return value


def validate(payload, previous):
    if not isinstance(payload, dict):
        raise ValueError("Invalid response")
    day = date.fromisoformat(payload["ranking_date"])
    if not date.fromisoformat(previous["ranking_date"]) <= day <= datetime.now(timezone.utc).date():
        raise ValueError("Invalid ranking date")
    teams = payload["teams"]
    if not isinstance(teams, list) or len(teams) != 30:
        raise ValueError("Incomplete ranking")
    result = {"ranking_date": day.isoformat(), "source_url": _https(payload["source_url"]),
              "teams": [], "logo_urls": {}}
    slugs = {t["name"].casefold(): t["logo"] for t in _archive["teams"]}
    squad_ids = {t["name"].casefold(): t.get("squad_id") for t in _archive["teams"]}
    seen, players = set(), set()
    for i, team in enumerate(teams, 1):
        name, roster = team["name"], team["players"]
        if type(team["rank"]) is not int or team["rank"] != i or not isinstance(roster, list) or len(roster) != 5:
            raise ValueError("Incomplete roster")
        for label in [name, *roster]:
            if not isinstance(label, str) or label != label.strip() or not 1 <= len(label) <= 64 or not label.isprintable():
                raise ValueError("Invalid name")
        if name.casefold() in seen:
            raise ValueError("Duplicate team")
        seen.add(name.casefold())
        for player in roster:
            if player.casefold() in players:
                raise ValueError("Duplicate player")
            players.add(player.casefold())
        slug = slugs.get(name.casefold(), re.sub("[^a-z0-9]", "", name.lower()))
        result["teams"].append({"name": name, "rank": i, "players": roster, "logo": slug, "squad_id": squad_ids.get(name.casefold())})
        logo = payload.get("logo_urls", {}).get(str(i))
        if logo:
            result["logo_urls"][str(i)] = _https(logo)
    return result


async def refresh(url):
    global _current
    _state["checked_at"] = datetime.now(timezone.utc).isoformat()
    try:
        host = urlsplit(_https(url)).hostname.rstrip(".")
        if host == "hltv.org" or host.endswith(".hltv.org"):
            raise ValueError("Use an authorized export")
        async with httpx.AsyncClient(timeout=8, follow_redirects=False) as client:
            response = await client.get(url, headers={"Accept": "application/json"})
            response.raise_for_status()
            data = validate(response.json(), _current)
        _current = data
        _state.update(state="ok", last_success=_state["checked_at"])
    except (httpx.HTTPError, KeyError, ValueError, AttributeError, TypeError, OverflowError):
        _state["state"] = "failed"
        logging.warning("Ranking refresh failed. Serving last available roster.")


async def daily(url):
    while True:
        await refresh(url)
        await asyncio.sleep(86400)


def start():
    url = os.getenv("CLONE_LICENSED_RANKING_URL", "").strip()
    if url:
        _state["state"] = "pending"
        return asyncio.create_task(daily(url))


@router.get("/api/rankings")
async def rankings():
    return {**_current, "update": dict(_state)}
