"""This week next to the weeks before it, from the player's own matches."""
from __future__ import annotations

from typing import Any

from training_analysis import number

WEEK = 7 * 86400
SHOWN = 4  # Weeks in the small chart.
NEEDED = 3  # With fewer matches a week says nothing about form.


def finished(value: Any) -> int | None:
    """FACEIT gives milliseconds, older rows seconds."""
    found = number(value)
    if not found:
        return None
    return int(found / 1000 if found > 1e11 else found)


def faceit_rows(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows = []
    for item in items:
        stats = item.get("stats") or {}
        at = finished(stats.get("Match Finished At"))
        if not at:
            continue
        won = {"1": True, "0": False}.get(str(stats.get("Result")))
        rows.append({"at": at, "map": str(stats.get("Map") or "").removeprefix("de_").lower(), "won": won,
                     "kills": number(stats.get("Kills")), "deaths": number(stats.get("Deaths")),
                     "adr": number(stats.get("ADR")), "hs": number(stats.get("Headshots %"))})
    return rows


def steam_rows(matches: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Demos do not say who won, so these rows have no result."""
    return [{"at": match["created_at"], "map": str(match["result"].get("map") or "").removeprefix("de_").lower(), "won": None,
             "kills": number(match["result"].get("kills")), "deaths": number(match["result"].get("deaths")),
             "adr": number(match["result"].get("adr")), "hs": number(match["result"].get("hs_percent"))}
            for match in matches if match.get("status") == "complete" and match.get("result")]


def average(rows: list[dict[str, Any]], key: str) -> float | None:
    known = [row[key] for row in rows if row[key] is not None]
    return sum(known) / len(known) if known else None


def summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    decided = [row for row in rows if row["won"] is not None]
    known = [row for row in rows if row["kills"] is not None and row["deaths"] is not None]
    kills, deaths = sum(row["kills"] for row in known), sum(row["deaths"] for row in known)
    adr, hs = average(rows, "adr"), average(rows, "hs")
    return {"matches": len(rows), "won": sum(row["won"] for row in decided) if decided else None,
            "adr": None if adr is None else round(adr, 1), "hs": None if hs is None else round(hs),
            "kd": round(kills / deaths, 2) if deaths else None}


def report(rows: list[dict[str, Any]], now: float) -> dict[str, Any]:
    """Weeks count back from now, so the report is never an almost empty Monday."""
    weeks: list[list[dict[str, Any]]] = [[] for _ in range(SHOWN)]
    for row in rows:
        back = int((now - row["at"]) // WEEK)
        if 0 <= back < SHOWN:
            weeks[back].append(row)
    this, last = summary(weeks[0]), summary(weeks[1])
    changes = {}
    if this["matches"] >= NEEDED and last["matches"] >= NEEDED:
        for key in ("adr", "kd", "hs"):
            if this[key] is not None and last[key] is not None:
                changes[key] = round(this[key] - last[key], 2)
    maps: dict[str, list[dict[str, Any]]] = {}
    for row in weeks[0]:
        if row["map"]:
            maps.setdefault(row["map"], []).append(row)
    named = [{"map": name, **summary(group)} for name, group in maps.items()]
    rated = [row for row in weeks[0] if row["adr"] is not None]
    best = max(rated, key=lambda row: row["adr"], default=None)
    return {"this": this, "last": last, "changes": changes, "maps": sorted(named, key=lambda row: -row["matches"])[:4],
            "best": best and {key: best[key] for key in ("map", "adr", "kills", "deaths", "at")},
            "weeks": [summary(group) for group in reversed(weeks)]}
