"""Compare a player with the other nine players of the same FACEIT matches.

No outside benchmark is used: the lobby is the yardstick, so the numbers fit the player's own level.
Missing FACEIT fields stay missing and are never counted as zero.
"""
from __future__ import annotations

import math
from typing import Any

MIN_MATCHES = 5
COMPARED = 10
FIELDS = {"kills": "Kills", "deaths": "Deaths", "heads": "Headshots", "adr": "ADR", "snipes": "Sniper Kills",
          "entries": "Entry Count", "entry_wins": "Entry Wins", "blinded": "Enemies Flashed", "utility": "Utility Damage"}


def number(value: Any) -> float | None:
    try:
        result = float(str(value).replace("%", "").replace(",", "."))
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) and result >= 0 else None


def compact(details: dict[str, Any]) -> dict[str, Any] | None:
    """Keep the few numbers needed from one match. None unless it is a full 5v5."""
    rounds = details.get("rounds") or []
    if len(rounds) != 1:
        return None
    played = number((rounds[0].get("round_stats") or {}).get("Rounds"))
    players = {}
    for team in rounds[0].get("teams") or []:
        for player in team.get("players") or []:
            stats = player.get("player_stats") or {}
            players[str(player.get("player_id"))] = {key: number(stats.get(field)) for key, field in FIELDS.items()}
    if len(players) != 10 or not played or played < 13:
        return None
    return {"rounds": played, "players": players}


# Each measure: value of one player in one match (for the rank), higher is better.
def _hs(p):
    return p["heads"] / p["kills"] if p["heads"] is not None and p["kills"] and p["kills"] >= 5 else None


def _entry(p):
    return 2 * p["entry_wins"] - p["entries"] if p["entries"] is not None and p["entry_wins"] is not None else None


MEASURES = {
    "adr": lambda p: p["adr"],
    "hs": _hs,
    "survive": lambda p: -p["deaths"] if p["deaths"] is not None else None,
    "entry": _entry,
    "flash": lambda p: p["blinded"],
    "utility": lambda p: p["utility"],
}


def rank(mine: float, others: list[float]) -> float:
    """1 is best. Equal values share the middle place."""
    return 1 + sum(v > mine for v in others) + sum(v == mine for v in others) / 2


def _value(key: str, rows: list[tuple[dict, float]]) -> float | None:
    """The number shown for a group of (player, rounds) rows."""
    total = lambda field: sum(p[field] for p, _ in rows)
    if not rows:
        return None
    if key == "adr":
        return sum(p["adr"] * r for p, r in rows) / sum(r for _, r in rows)
    if key == "survive":
        return total("deaths") / sum(r for _, r in rows)
    if key in ("hs", "entry"):
        won, tried = ("heads", "kills") if key == "hs" else ("entry_wins", "entries")
        return 100 * total(won) / total(tried) if total(tried) else None
    return total("blinded" if key == "flash" else "utility") / len(rows)


def compare(player_id: str, matches: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Weakest topic first. Matches are ordered newest first."""
    matches = [m for m in matches if player_id in m["players"]][:COMPARED]
    own = [m["players"][player_id] for m in matches]
    kills, snipes = sum(p["kills"] or 0 for p in own), sum(p["snipes"] or 0 for p in own)
    topics = []
    for key, measure in MEASURES.items():
        if key == "hs" and kills and snipes / kills > .4:
            continue  # An AWP player needs no headshots.
        places, mine, lobby = [], [], []
        for match in matches:
            value = measure(match["players"][player_id])
            others = [p for pid, p in match["players"].items() if pid != player_id and measure(p) is not None]
            if value is None or len(others) < 5:
                places.append(None)
                continue
            places.append(rank(value, [measure(p) for p in others]) * 9 / len(others))
            mine.append((match["players"][player_id], match["rounds"]))
            lobby += [(p, match["rounds"]) for p in others]
        known = [p for p in places if p is not None]
        if len(known) < MIN_MATCHES:
            continue
        you, them = _value(key, mine), _value(key, lobby)
        if you is None or them is None:
            continue
        topics.append({"key": key, "you": round(you, 2), "lobby": round(them, 2), "place": round(sum(known) / len(known), 1),
                       "places": [None if p is None else round(min(10, p), 1) for p in reversed(places)]})
    return sorted(topics, key=lambda t: -t["place"])


def map_records(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Wins per map, hardest map first. Only maps with at least three results."""
    games: dict[str, list[bool]] = {}
    for item in items:
        stats = item.get("stats") or {}
        name, result = str(stats.get("Map") or "").removeprefix("de_").lower(), str(stats.get("Result") or "")
        if name and result in ("0", "1"):
            games.setdefault(name, []).append(result == "1")
    rows = [{"map": name, "played": len(won), "won": sum(won)} for name, won in games.items() if len(won) >= 3]
    return sorted(rows, key=lambda r: (r["won"] / r["played"], -r["played"]))
