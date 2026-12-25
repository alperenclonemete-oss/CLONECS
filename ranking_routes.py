"""Team ranks from Valve's published standings, refreshed once a day. Line-ups and settings ship with the site."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import json
import logging
import os
from pathlib import Path
import re

import httpx
from fastapi import APIRouter

from security import tls

router = APIRouter()
_bundled = json.loads((Path(__file__).parent / "static/pro-teams.json").read_text(encoding="utf8"))
_current = _bundled
REPO = "ValveSoftware/counter-strike_regional_standings"
ROW = re.compile(r"^\|\s*(\d{1,4})\s*\|\s*(\d{1,5})\s*\|\s*(.+?)\s*\|", re.M)


def rerank(text, day, previous):
    """The same teams with Valve's newer ranks. Refuses a table that does not name nearly all of them."""
    if not date.fromisoformat(previous["ranking_date"]) < day <= datetime.now(timezone.utc).date():
        raise ValueError("Invalid ranking date")
    table = {}
    for rank, points, name in ROW.findall(text):
        table.setdefault(name.casefold(), (int(rank), int(points)))
    known = [t for t in previous["teams"] if t["name"].casefold() in table]
    if len(known) < 0.8 * len(previous["teams"]):
        raise ValueError("Unexpected standings")
    teams = [dict(t, rank=table[t["name"].casefold()][0], points=table[t["name"].casefold()][1]) for t in known]
    return {**previous, "ranking_date": day.isoformat(), "teams": sorted(teams, key=lambda t: t["rank"]),
            "source_url": f"https://github.com/{REPO}/blob/main/live/{day.year}/standings_global_{day:%Y_%m_%d}.md"}


def mondays(after, today):
    """Valve publishes on Mondays. Newest first, and never more than ten weeks of them."""
    latest = today - timedelta(days=today.weekday())
    return [day for week in range(10) if (day := latest - timedelta(weeks=week)) > after]


async def refresh():
    global _current
    try:
        # The files are asked for by date: GitHub's listing API refuses servers that share an address.
        async with httpx.AsyncClient(timeout=8, headers={"User-Agent": "cs2-standings-reader"}, verify=tls()) as client:
            for day in mondays(date.fromisoformat(_current["ranking_date"]), datetime.now(timezone.utc).date()):
                page = await client.get(f"https://raw.githubusercontent.com/{REPO}/main/live/{day.year}/standings_global_{day:%Y_%m_%d}.md")
                if page.status_code == 404:
                    continue
                page.raise_for_status()
                _current = rerank(page.text, day, _bundled)
                return
    except (httpx.HTTPError, KeyError, ValueError) as error:
        status = error.response.status_code if isinstance(error, httpx.HTTPStatusError) else error
        logging.warning("Ranking refresh failed (%s: %s). Serving the last good ranking.", type(error).__name__, status)


async def daily():
    while True:
        await refresh()
        await asyncio.sleep(86400)


def start():
    # Only the live server asks GitHub. Tests and local runs use the bundled file.
    if os.getenv("RENDER"):
        return asyncio.create_task(daily())


@router.get("/api/rankings")
async def rankings():
    return _current
