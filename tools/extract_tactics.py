"""Read every round of tournament demos, so real team tactics can be picked and animated.

    python tools/extract_tactics.py read OUT_FOLDER match1.dem match2.dem
    python tools/extract_tactics.py publish OUT_FOLDER

"read" writes one <demo>.json per match into OUT_FOLDER: where all ten players were four times
a second, the true flight of every grenade, kills and the plant. "publish" takes the rounds
listed in tools/tactics-picks.json and writes static/tactics/. Only use demos of public
tournament matches here: player names are kept.
"""
import argparse
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_lineups import KINDS, RADARS, place_name, project, team_name  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PICKS = ROOT / "tools" / "tactics-picks.json"
SITE = ROOT / "static" / "tactics"
TICKS = 64
STEP = 16  # four samples a second
PROJECTILES = {"CSmokeGrenadeProjectile": "smoke", "CFlashbangProjectile": "flash", "CMolotovProjectile": "molotov", "CHEGrenadeProjectile": "he"}
BURN, CLOUD = 7, 22  # seconds, when the demo has no end event


def rows(parser, event, **options):
    found = parser.parse_event(event, **options)
    return list(found.itertuples()) if len(found) else []


def flights(parser):
    """Path of every thrown grenade. A path that jumps in time belongs to a reused entity."""
    table = parser.parse_grenades()
    table = table[table["grenade_type"].isin(list(PROJECTILES)) & table["x"].notna()].sort_values(["grenade_entity_id", "tick"])
    result, current, last = [], None, None
    for r in table.itertuples():
        key = (r.grenade_entity_id, r.grenade_type, r.steamid)
        if last is None or key != last[0] or r.tick - last[1] > 8:
            current = {"type": PROJECTILES[r.grenade_type], "player": str(r.steamid), "entity": int(r.grenade_entity_id), "points": []}
            result.append(current)
        current["points"].append((int(r.tick), float(r.x), float(r.y), float(r.z)))
        last = (key, r.tick)
    return result


def landing_events(parser):
    found = defaultdict(list)
    for kind, event in {"smoke": "smokegrenade_detonate", "flash": "flashbang_detonate", "he": "hegrenade_detonate", "molotov": "inferno_startburn"}.items():
        for r in rows(parser, event):
            found[kind, str(r.user_steamid)].append({"tick": int(r.tick), "x": float(r.x), "y": float(r.y), "z": float(r.z), "entity": int(r.entityid)})
    ends = defaultdict(list)
    for kind, event in {"smoke": "smokegrenade_expired", "molotov": "inferno_expire"}.items():
        for r in rows(parser, event):
            ends[kind, int(r.entityid)].append(int(r.tick))
    return found, ends


def thin(points, map_name, start):
    """Keep the turns of a flight and drop the points that lie on the line between them."""
    flat = [(round((t - start) / TICKS, 2), *(round(v * 10, 1) for v in project(map_name, x, y))) for t, x, y, _ in points]

    def reduce(part):
        if len(part) < 3:
            return part
        (t0, x0, y0), (t1, x1, y1) = part[0], part[-1]
        worst, index = 0, 0
        for i, (t, x, y) in enumerate(part[1:-1], 1):
            k = (t - t0) / max(t1 - t0, 1e-6)
            gap = math.hypot(x - x0 - (x1 - x0) * k, y - y0 - (y1 - y0) * k)
            if gap > worst:
                worst, index = gap, i
        return reduce(part[:index + 1])[:-1] + reduce(part[index:]) if worst > 2.5 else [part[0], part[-1]]
    return [list(p) for p in reduce(flat)]


def read(path):
    from demoparser2 import DemoParser
    parser = DemoParser(str(path))
    map_name = parser.parse_header().get("map_name", "").removeprefix("de_")
    if map_name not in RADARS:
        raise ValueError(f"desteklenmeyen harita: {map_name}")
    live = max((int(r.tick) for r in rows(parser, "round_announce_match_start")), default=0)
    ends = [r for r in rows(parser, "round_end", other=["total_rounds_played"]) if int(r.tick) > live and r.winner in ("CT", "T")]
    starts = sorted(int(r.tick) for r in rows(parser, "round_freeze_end") if int(r.tick) >= live)
    spans = []
    for end in ends:
        before = [s for s in starts if s < end.tick]
        if before and (not spans or before[-1] != spans[-1][0]):
            spans.append((before[-1], int(end.tick), end.winner, end.reason))
    wanted = sorted({t for a, b, *_ in spans for t in range(a, b + STEP, STEP)})
    frame = parser.parse_ticks(["X", "Y", "Z", "yaw", "is_alive", "last_place_name", "team_name", "team_clan_name", "current_equip_value", "inventory"], ticks=wanted)
    by_tick = defaultdict(list)
    for r in frame.itertuples():
        if r.team_name in ("CT", "TERRORIST"):
            by_tick[int(r.tick)].append(r)
    thrown = sorted(flights(parser), key=lambda f: f["points"][0][0])
    lands, expiries = landing_events(parser)
    fired = [r for r in rows(parser, "weapon_fire", player=["last_place_name"]) if r.weapon in KINDS]
    plants = rows(parser, "bomb_planted", player=["last_place_name", "X", "Y"])
    defuses, deaths = rows(parser, "bomb_defused"), rows(parser, "player_death", player=["last_place_name", "X", "Y"])
    grid = {}
    for r in frame[frame["is_alive"].astype(bool)].itertuples():
        if isinstance(r.last_place_name, str) and r.last_place_name and math.isfinite(r.X):
            grid.setdefault((round(r.X / 96), round(r.Y / 96)), (r.X, r.Y, r.last_place_name))

    def nearest(x, y):
        near = min(grid.values(), key=lambda g: math.dist(g[:2], (x, y)))
        return place_name(near[2]) if math.dist(near[:2], (x, y)) < 500 else ""

    result = []
    for number, (start, end, winner, reason) in enumerate(spans, 1):
        def at(tick):
            return round((int(tick) - start) / TICKS, 2)
        first = by_tick[start]
        players = {str(r.steamid): {"name": r.name, "side": "CT" if r.team_name == "CT" else "T", "buy": int(r.current_equip_value or 0), "path": [], "places": []} for r in first}
        clans = {side: next((team_name(r.team_clan_name) for r in first if r.team_name == team and isinstance(r.team_clan_name, str)), "") for side, team in (("T", "TERRORIST"), ("CT", "CT"))}
        for tick in range(start, end + STEP, STEP):
            for r in by_tick[tick]:
                who = players.get(str(r.steamid))
                if who is None:
                    continue
                if not r.is_alive or not math.isfinite(r.X):
                    who["path"].append(None)
                    continue
                x, y = project(map_name, r.X, r.Y)
                has_bomb = "C4 Explosive" in (list(r.inventory) if r.inventory is not None else [])
                who["path"].append([round(x * 10), round(y * 10), round(-r.yaw) % 360, int(has_bomb)])
                place = place_name(r.last_place_name) if isinstance(r.last_place_name, str) else ""
                if not who["places"] or who["places"][-1][1] != place:
                    who["places"].append([at(tick), place])
        nades = []
        for flight in thrown:
            points = flight["points"]
            if not start <= points[0][0] < end or flight["player"] not in players:
                continue
            land = next((e for e in lands[flight["type"], flight["player"]] if points[0][0] < e["tick"] <= points[-1][0] + 128 and not e.get("used")), None)
            if land is None:
                continue
            land["used"] = True
            points = [p for p in points if p[0] <= land["tick"]] or points[:1]
            points = points + [(land["tick"], land["x"], land["y"], land["z"])]
            stop = min((t for t in expiries[flight["type"], land["entity"]] if t > land["tick"]), default=None)
            length = {"smoke": CLOUD, "molotov": BURN}.get(flight["type"], 0)
            x, y = project(map_name, land["x"], land["y"])
            throw = next((r for r in reversed(fired) if str(r.user_steamid) == flight["player"] and points[0][0] - 64 <= r.tick <= points[0][0] + 8), None)
            nades.append({"type": flight["type"], "player": flight["player"], "path": thin(points, map_name, start), "t": at(land["tick"]), "x": round(x * 10, 1), "y": round(y * 10, 1),
                          "until": at(stop) if stop and stop - land["tick"] < 30 * TICKS else round(at(land["tick"]) + length, 2), "to": nearest(land["x"], land["y"]),
                          "from": place_name(throw.user_last_place_name) if throw is not None and isinstance(throw.user_last_place_name, str) else "", "world": [round(land[k]) for k in "xyz"]})
        plant = next((r for r in plants if start < r.tick < end + 128), None)
        defuse = next((r for r in defuses if start < r.tick <= end + 128), None)
        kills = []
        for r in deaths:
            if start < r.tick <= end and str(r.user_steamid) in players:
                x, y = project(map_name, r.user_X, r.user_Y)
                kills.append({"t": at(r.tick), "by": str(r.attacker_steamid) if str(r.attacker_steamid) in players else "", "of": str(r.user_steamid), "x": round(x * 10), "y": round(y * 10),
                              "place": place_name(r.user_last_place_name), "weapon": r.weapon})
        planted = None
        if plant is not None:
            x, y = project(map_name, plant.user_X, plant.user_Y)
            planted = {"t": at(plant.tick), "player": str(plant.user_steamid), "x": round(x * 10), "y": round(y * 10), "site": "A" if "SiteA" in str(plant.user_last_place_name).replace("site", "Site") else "B"}
        result.append({"round": number, "teams": clans, "winner": winner, "reason": reason, "length": at(end), "players": players, "nades": sorted(nades, key=lambda n: n["t"]),
                       "kills": kills, "plant": planted, "defuse": at(defuse.tick) if defuse is not None else None,
                       "buy": {s: sum(p["buy"] for p in players.values() if p["side"] == s) for s in ("T", "CT")}})
    return {"map": map_name, "demo": Path(path).stem, "rounds": result}


EVENTS = {"aurora-vs-falcons": "PGL Major Singapore 2026", "furia-vs-spirit": "PGL Major Singapore 2026", "fut-vs-spirit": "PGL Major Singapore 2026", "aurora-vs-liquid": "IEM Beijing 2026"}


def route(places, start, end):
    """Callouts a player really stayed in; brushing past a border does not count."""
    if end - start < 1:  # Dead before the clip begins.
        return []
    spans = [(max(t, start), min(places[i + 1][0] if i + 1 < len(places) else end, end), name) for i, (t, name) in enumerate(places)]
    result = []
    for a, b, name in spans:
        if name and b - a >= 2 and (not result or result[-1] != name):
            result.append(name)
    return result or [name for a, b, name in spans if name and b > a][-1:]


def world(map_name, x, y):
    left, top, scale = RADARS[map_name]
    return left + x / 1000 * scale * 1024, top - y / 1000 * scale * 1024


def lineup_for(map_name, nade, seed):
    """The catalog throw this grenade matches, so the page can open its guide."""
    start = world(map_name, *nade["path"][0][1:])
    best = None
    for row in seed:
        if row.get("map") != map_name or row.get("type") != nade["type"] or not row.get("worldStart") or not row.get("worldTarget"):
            continue
        a, b = math.dist(row["worldStart"][:2], start), math.dist(row["worldTarget"][:2], nade["world"][:2])
        if a < 90 and b < 150 and (best is None or (not row.get("clip"), a + b) < best[0]):
            best = ((not row.get("clip"), a + b), row)
    return best and best[1]


def publish(folder):
    seed = json.loads((ROOT / "static" / "lineup-seed.json").read_text(encoding="utf-8"))
    picks = json.loads(PICKS.read_text(encoding="utf-8"))
    matches = {}
    SITE.mkdir(parents=True, exist_ok=True)
    index = []
    for pick in picks:
        demo = pick["demo"]
        match = matches.setdefault(demo, json.loads((folder / f"{demo}.json").read_text(encoding="utf-8")))
        r, side, (series, number, _) = match["rounds"][pick["round"] - 1], pick["side"], demo.rsplit("-", 2)
        start, end = pick["from"], min(pick["to"], r["length"])
        early = {k["of"] for k in r["kills"] if k["t"] < start + 1}
        order = sorted(r["players"], key=lambda i: (r["players"][i]["side"] != side, i in early, r["players"][i]["name"].lower()))
        numbers = {player: i for i, player in enumerate(order)}
        players = []
        for player in order:
            p = r["players"][player]
            own = {"name": p["name"], "side": p["side"], "path": p["path"][round(start * TICKS / STEP):round(end * TICKS / STEP) + 1]}
            if p["side"] == side:
                own["route"] = route(p["places"], start, min([end] + [k["t"] for k in r["kills"] if k["of"] == player]))
            players.append(own)
        nades = []
        for n in r["nades"]:
            # Smoke that is still up when the clip starts belongs to the picture.
            if n["until"] <= start or n["path"][0][0] >= end:
                continue
            row = lineup_for(match["map"], n, seed) if r["players"][n["player"]]["side"] == side else None
            nades.append({"type": n["type"], "by": numbers[n["player"]], "path": n["path"], "t": n["t"], "until": n["until"], "x": n["x"], "y": n["y"], "from": n["from"], "to": n["to"],
                          **({"lineup": row["id"], "clip": bool(row.get("clip"))} if row else {})})
        kills = [{"t": k["t"], "by": numbers.get(k["by"], -1), "of": numbers[k["of"]], "x": k["x"], "y": k["y"]} for k in r["kills"] if k["t"] <= end]
        key = f"{match['map']}-{series}-r{r['round']}"
        meta = {"id": key, "map": match["map"], "side": side, "title": pick["title"], "team": r["teams"][side], "against": r["teams"]["T" if side == "CT" else "CT"],
                "event": EVENTS[series], "round": r["round"], "won": r["winner"] == side}
        plant = r["plant"] and {k: r["plant"][k] for k in ("t", "x", "y", "site")}
        detail = {**meta, "from": start, "to": end, "step": STEP / TICKS, "unit": round(1000 / RADARS[match["map"]][2] / 1024, 4), "plant": plant, "defuse": r["defuse"], "players": players, "nades": nades, "kills": kills}
        (SITE / f"{key}.json").write_text(json.dumps(detail, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
        index.append(meta)
    for old in SITE.glob("*.json"):
        if old.stem not in {m["id"] for m in index} | {"index"}:
            old.unlink()
    (SITE / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return f"{len(index)} taktik yazıldı."


def main():
    options = argparse.ArgumentParser(description="Turnuva demolarından takım taktiklerini çıkarır.")
    options.add_argument("command", choices=["read", "publish"])
    options.add_argument("folder", type=Path)
    options.add_argument("demos", nargs="*", type=Path)
    args = options.parse_args()
    args.folder.mkdir(parents=True, exist_ok=True)
    if args.command == "publish":
        print(publish(args.folder))
        return
    for demo in args.demos:
        match = read(demo)
        (args.folder / f"{match['demo']}.json").write_text(json.dumps(match, ensure_ascii=False), encoding="utf-8")
        print(f"{match['demo']}: {match['map']}, {len(match['rounds'])} raunt", flush=True)


if __name__ == "__main__":
    main()
