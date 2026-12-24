"""Find grenade lineups in CS2 demos and prepare them for review.

    python tools/extract_lineups.py match1.dem match2.dem.zst event-a-vs-b-bo3.rar folder/
    python tools/extract_lineups.py --publish-pro
    python tools/extract_lineups.py --approve data/lineup-review/approved-dust2.json

The first form writes data/lineup-review/<map>.html (open it in a browser, tick
the throws you want, save) and the same candidates as JSON. The second form takes
the throws tournament teams repeated and adds them, with the team names, to
static/lineup-seed.json; known lineups only gain the team names. The last form adds
the approved throws to static/lineup-seed.json. Nothing reaches the site before that file is published.

Each match read is remembered in data/lineup-review/matches, so later runs add to
earlier ones. Player names are never stored; Steam IDs only as a short hash, to
count different throwers. Team names are kept for tournament archives alone.
"""
import argparse
import bz2
import hashlib
import html
import json
import math
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "lineup-review"
SEED = ROOT / "static" / "lineup-seed.json"
STORE = OUT / "matches"
MAX_BYTES = 2 * 1024 ** 3
SEVEN_ZIP = Path(r"C:\Program Files\7-Zip\7z.exe")

# World position of each radar image: left edge, top edge, units per pixel (1024 px wide).
RADARS = {"ancient": (-2953, 2164, 5), "anubis": (-2796, 3328, 5.22), "cache": (-2000, 3250, 5.5), "dust2": (-2476, 3239, 4.4),
          "inferno": (-2087, 3870, 4.9), "mirage": (-3230, 1713, 5), "nuke": (-3453, 2887, 7), "overpass": (-4831, 1781, 5.2),
          "train": (-2308, 2078, 4.082077), "vertigo": (-3168, 1762, 4)}
LOWER = {"vertigo": 11700, "nuke": -495, "train": -50}
KINDS = {"weapon_smokegrenade": "smoke", "weapon_flashbang": "flash", "weapon_molotov": "molotov", "weapon_incgrenade": "molotov", "weapon_hegrenade": "he"}
LANDING = {"smoke": "smokegrenade_detonate", "flash": "flashbang_detonate", "he": "hegrenade_detonate", "molotov": "inferno_startburn"}
MAX_FLIGHT = {"smoke": 14, "flash": 4, "he": 5, "molotov": 5}  # seconds
START_REACH, LANDING_REACH, ANGLE_REACH = 45, 130, 4  # units, units, degrees
TICKS = 64


def project(map_name, x, y):
    left, top, scale = RADARS[map_name]
    return round((x - left) / (scale * 1024) * 100, 3), round((top - y) / (scale * 1024) * 100, 3)


def floor_of(map_name, z):
    return "lower" if z < LOWER.get(map_name, -1e9) else "upper"


def angle_gap(a, b):
    return abs((a - b + 180) % 360 - 180)


def pair_landings(throws, landings):
    """Join each throw to the landing of the same player and grenade type, in order."""
    waiting = defaultdict(list)
    for landing in sorted(landings, key=lambda e: e["tick"]):
        waiting[landing["player"], landing["type"]].append(landing)
    paired = []
    for throw in sorted(throws, key=lambda e: e["tick"]):
        queue = waiting[throw["player"], throw["type"]]
        while queue and queue[0]["tick"] <= throw["tick"]:
            queue.pop(0)
        if queue and queue[0]["tick"] - throw["tick"] <= MAX_FLIGHT[throw["type"]] * TICKS:
            landing = queue.pop(0)
            paired.append({**throw, "target": landing["position"], "target_place": landing.get("place", ""), "flight": (landing["tick"] - throw["tick"]) / TICKS})
    return paired


def technique(frames, release):
    """Describe a throw from the player's own ticks around the release."""
    before = [f for f in frames if f["tick"] <= release]
    around = [f for f in frames if release - 12 <= f["tick"] <= release + 8]
    ground = [f for f in before if not f["air"]]
    if not ground:
        return None
    stand = ground[-1]
    jump = any(f["air"] for f in around)
    # Speed on the ground tells a standing throw from a step or a run.
    speed = max((f["speed"] for f in ground if f["tick"] >= release - 16), default=stand["speed"])
    # Someone who lined up on purpose stood still at some point shortly before the throw.
    still = [f for f in ground if f["speed"] < 5]
    anchor = still[-1] if still else stand
    strength = next((f["strength"] for f in reversed(before) if f["strength"] is not None), None)
    return {"position": anchor["position"], "angles": min(around, key=lambda f: abs(f["tick"] - release))["angles"], "place": anchor["place"],
            "jump": jump, "move": "stand" if speed < 20 else "walk" if speed < 140 else "run", "duck": stand["duck"],
            "click": "left" if strength is None or strength > .75 else "both" if strength > .25 else "right", "settled": bool(still)}


def describe(throw):
    # These phrases already exist in the site's guide, so they are translated.
    if throw["click"] == "both":
        text = "Sol ve sağ tuşu birlikte kullanarak orta kuvvetle " + ("jump throw yap." if throw["jump"] else "at.")
    elif throw["jump"]:
        text = {"stand": "Zıplayarak at (jump throw).", "walk": "Bir adım atıp jump throw yap.", "run": "Koşarak jump throw yap."}[throw["move"]]
    else:
        text = {"stand": "Sol tıkla at.", "walk": "Adım atarak bırak.", "run": "Koşarak at."}[throw["move"]]
    if throw["click"] == "right":
        text = "Sağ tıkla zıplayarak at." if throw["jump"] else "Sağ tıkla at."
    return text


def same_lineup(a, b):
    return (a["type"] == b["type"] and a["team"] == b["team"] and a["jump"] == b["jump"] and a["click"] == b["click"]
            and math.dist(a["position"], b["position"]) <= START_REACH and math.dist(a["target"][:2], b["target"][:2]) <= LANDING_REACH
            and angle_gap(a["angles"][0], b["angles"][0]) <= ANGLE_REACH and angle_gap(a["angles"][1], b["angles"][1]) <= ANGLE_REACH)


def cluster(throws):
    """Group repeated throws. The most central real throw represents each group; averages would miss."""
    groups = []
    for throw in throws:
        group = next((g for g in groups if same_lineup(g[0], throw)), None)
        if group is None:
            groups.append([throw])
        else:
            group.append(throw)
    result = []
    for group in groups:
        middle = [statistics.median(t["target"][i] for t in group) for i in range(2)]
        best = min(group, key=lambda t: (math.dist(t["target"][:2], middle), not t["settled"]))
        teams = Counter(t["clan"] for t in group if t.get("clan"))
        result.append({**best, "times": len(group), "players": len({t["player"] for t in group}), "matches": len({t["match"] for t in group}),
                       "teams": dict(teams.most_common()), "stamps": sorted({t["match"] for t in group})})
    return sorted(result, key=lambda g: (g["players"], g["matches"], g["times"], g["settled"]), reverse=True)


def worth_reviewing(group):
    """Drop throws nobody could repeat: made on the move, once, with no lined-up start."""
    return group["players"] > 1 or group["settled"] and (group["times"] > 1 or group["move"] == "stand" and group["type"] != "he")


def repeatable(group):
    """Thrown at least twice from a stand or a single step. A run-up cannot be described from one start point."""
    return group["times"] > 1 and group["settled"] and group["move"] != "run"


def known_lineup(candidate, seed):
    """An existing record with nearly the same start and landing."""
    for row in seed:
        if row.get("map") == candidate["map"] and row.get("type") == candidate["type"] and row.get("worldStart") and row.get("worldTarget"):
            if math.dist(row["worldStart"][:2], candidate["position"][:2]) < 70 and math.dist(row["worldTarget"][:2], candidate["target"][:2]) < 200:
                return row
    return None


CALLOUTS = {"Snipers Nest": "Window", "Bombsite A": "A Site", "Bombsite B": "B Site", "Middle": "Mid"}


def place_name(raw):
    name = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", str(raw or "")).replace("Topof", "Top of").strip()
    return CALLOUTS.get(name, name)


def team_name(clan):
    """Spirit, not Team Spirit: the name viewers use."""
    return re.sub(r"^Team | (Gaming|Esports)$", "", clan.strip(), flags=re.I) or clan.strip()


def event_title(event):
    return " ".join(w.upper() if w in ("pgl", "iem", "esl", "blast", "cs") else w.capitalize() for w in event.split("-"))


def record(candidate):
    x, y = project(candidate["map"], *candidate["position"][:2])
    tx, ty = project(candidate["map"], *candidate["target"][:2])
    start, target = place_name(candidate["place"]), place_name(candidate["target_place"])
    key = json.dumps([candidate["map"], candidate["type"], [round(v) for v in candidate["position"] + candidate["target"]], candidate["jump"], candidate["click"]])
    text = describe(candidate)
    return {"id": "demo-" + hashlib.sha256(key.encode()).hexdigest()[:24], "map": candidate["map"], "title": " → ".join(filter(None, (start, target))) or "?",
            "type": candidate["type"], "x": x, "y": y, "tx": tx, "ty": ty, "team": candidate["team"],
            "from": ("Çömelerek dur. " if candidate["duck"] else "") + "Haritadaki başlangıç noktasına geç.", "aim": "Bakış açısını antrenman komutuyla eşleştir.", "throwType": text,
            "jumpThrow": candidate["jump"], "worldStart": [round(v, 3) for v in candidate["position"]], "worldTarget": [round(v, 3) for v in candidate["target"]],
            "viewAngles": [round(v, 4) for v in candidate["angles"]] + [0], "startFloor": floor_of(candidate["map"], candidate["position"][2]),
            "targetFloor": floor_of(candidate["map"], candidate["target"][2]), "source": "Vantap GG", "author": "Vantap GG", "coordinateSpace": "world", "status": "demo-extracted"}


def archive_demos(path):
    """Names of the demos inside a tournament archive; one file per map."""
    command = [str(SEVEN_ZIP), "l", "-slt", "-ba", str(path)] if SEVEN_ZIP.exists() else ["tar", "-tf", str(path)]
    lines = subprocess.run(command, capture_output=True, check=True).stdout.decode("utf-8", "replace").splitlines()
    names = [line.removeprefix("Path = ").strip() for line in lines]
    return sorted({n for n in names if n.lower().endswith(".dem") and not n.startswith("-")})


def unpack_member(path, member, folder):
    """Stream one demo to our own file name, so names inside the archive never touch the disk."""
    plain = Path(folder) / (hashlib.sha256(f"{path}{member}".encode()).hexdigest()[:12] + ".dem")
    command = [str(SEVEN_ZIP), "x", "-so", "-bd", str(path), member] if SEVEN_ZIP.exists() else ["tar", "-xOf", str(path), member]
    with open(plain, "wb") as out:
        subprocess.run(command, stdout=out, stderr=subprocess.DEVNULL, check=True, timeout=600)
    return plain


def unpack(path, folder):
    """Return a plain .dem file. Downloads arrive as .dem, .dem.bz2 or .dem.zst."""
    path = Path(path)
    if path.suffix == ".dem":
        plain = path
    else:
        if path.suffix == ".bz2":
            source = bz2.open(path, "rb")
        elif path.suffix == ".zst":
            import zstandard
            source = zstandard.ZstdDecompressor().stream_reader(open(path, "rb"), closefd=True)
        else:
            raise ValueError("desteklenmeyen dosya türü")
        plain = Path(folder) / (hashlib.sha256(str(path).encode()).hexdigest()[:12] + ".dem")
        with source, open(plain, "wb") as out:
            size = 0
            while chunk := source.read(1 << 20):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise ValueError("açılmış demo çok büyük")
                out.write(chunk)
    with open(plain, "rb") as demo:
        if demo.read(8) != b"PBDEMS2\x00":
            raise ValueError("geçerli bir CS2 demosu değil")
    return plain


def clean(value):
    try:
        value = float(value)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def read_demo(path):
    """Every grenade thrown in live rounds, with where it was thrown from and where it landed."""
    from demoparser2 import DemoParser
    parser = DemoParser(str(path))
    map_name = parser.parse_header().get("map_name", "").removeprefix("de_")
    if map_name not in RADARS:
        raise ValueError(f"desteklenmeyen harita: {map_name or 'bilinmiyor'}")
    fired = parser.parse_event("weapon_fire", player=["team_name", "team_clan_name"], other=["is_warmup_period", "total_rounds_played"])
    fired = fired[fired["weapon"].isin(list(KINDS)) & ~fired["is_warmup_period"].astype(bool)]
    if fired.empty:
        return map_name, [], hashlib.sha256(b"").hexdigest()
    throws = [{"tick": int(r.tick), "player": str(r.user_steamid), "type": KINDS[r.weapon], "round": int(r.total_rounds_played),
               "team": "CT" if r.user_team_name == "CT" else "T", "clan": r.user_team_clan_name if isinstance(r.user_team_clan_name, str) else ""} for r in fired.itertuples() if r.user_team_name in ("CT", "TERRORIST")]
    wanted = sorted({t for throw in throws for t in range(max(1, throw["tick"] - 128), throw["tick"] + 9, 2)})
    frame = parser.parse_ticks(["X", "Y", "Z", "pitch", "yaw", "velocity_X", "velocity_Y", "is_airborne", "ducking", "last_place_name", "m_flThrowStrength", "is_alive"], ticks=wanted)
    frame = frame[frame["is_alive"].astype(bool)]
    ticks, places = defaultdict(list), []
    for r in frame.itertuples():
        position = [clean(r.X), clean(r.Y), clean(r.Z)]
        if None in position:
            continue
        ticks[str(r.steamid)].append({"tick": int(r.tick), "position": position, "angles": [clean(r.pitch) or 0, clean(r.yaw) or 0],
            "speed": math.hypot(clean(r.velocity_X) or 0, clean(r.velocity_Y) or 0), "air": bool(r.is_airborne), "duck": bool(r.ducking),
            "place": r.last_place_name or "", "strength": clean(r.m_flThrowStrength)})
        if r.last_place_name and not r.is_airborne:
            places.append((position, r.last_place_name))
    # One sample per 64-unit square is enough to name landing spots.
    grid = {tuple(round(v / 64) for v in p): (p, name) for p, name in places}

    def nearest_place(position):
        near = min(grid.values(), key=lambda g: math.dist(g[0], position), default=None)
        return near[1] if near and math.dist(near[0], position) < 700 else ""

    landings = []
    for kind, event in LANDING.items():
        found = parser.parse_event(event)
        if len(found):
            for r in found.itertuples():
                position = [clean(r.x), clean(r.y), clean(r.z)]
                if None not in position:
                    landings.append({"tick": int(r.tick), "player": str(r.user_steamid), "type": kind, "position": position})
    result = []
    for throw in pair_landings(throws, landings):
        own = [f for f in ticks[throw["player"]] if throw["tick"] - 128 <= f["tick"] <= throw["tick"] + 8]
        how = technique(own, throw["tick"])
        if how:
            result.append({**throw, **how, "map": map_name, "target_place": nearest_place(throw["target"])})
    # The same match downloaded twice must not count as two matches.
    stamp = hashlib.sha256(json.dumps([[t["tick"], t["player"], t["type"]] for t in throws]).encode()).hexdigest()
    return map_name, result, stamp


PAGE = """<!doctype html><html lang="tr"><meta charset="utf-8"><title>%(map)s atış onayı</title>
<style>body{margin:0;background:#12171f;color:#e2eaf6;font:15px/1.5 system-ui}main{display:grid;grid-template-columns:minmax(320px,1fr) minmax(360px,1fr);gap:24px;padding:24px;max-width:1500px;margin:auto}
#map{position:sticky;top:24px;align-self:start}#map img,#map svg{width:100%%;display:block}#map svg{position:absolute;inset:0}h1{margin:0 0 4px}p{color:#b8c7dc}
label{display:flex;gap:14px;align-items:center;padding:12px;margin-bottom:8px;background:#1b222d;border-radius:12px;cursor:pointer}label:hover,label:focus-within{background:#27384e}label:has(input[type=checkbox]:checked){outline:2px solid #8fd3a8}
input[type=checkbox]{width:22px;height:22px}input[type=text]{width:100%%;box-sizing:border-box;background:#12171f;color:#fff;border:1px solid #3a4659;border-radius:8px;padding:8px;font:inherit}label>span{flex:1}small{display:block;color:#b8c7dc}code{font-size:12px;user-select:all;overflow-wrap:anywhere}
button{position:sticky;bottom:16px;width:100%%;padding:14px;border:0;border-radius:12px;background:#a4d4ff;color:#101722;font:700 16px system-ui;cursor:pointer}</style>
<main><div id="map"><img src="../../static/radars/de_%(map)s_radar_psd.webp" alt=""><svg viewBox="0 0 100 100"></svg></div>
<div><h1>%(map)s: %(count)d aday atış</h1><p>%(note)s Beğendiklerini işaretle, adını düzelt, en altta kaydet. Üstüne gelince haritada görünür.</p><div id="rows"></div><button id="save">Seçilenleri kaydet</button></div></main>
<script>const rows=%(data)s,box=document.getElementById('rows'),svg=document.querySelector('svg');
const kinds={smoke:'Smoke',flash:'Flash',molotov:'Molotof',he:'HE'};
for(const [i,r] of rows.entries()){const l=document.createElement('label'),c=document.createElement('input'),s=document.createElement('span'),t=document.createElement('input'),a=document.createElement('small'),k=document.createElement('code');
c.type='checkbox';c.dataset.i=i;t.type='text';t.value=r.record.title;t.dataset.title=i;t.setAttribute('aria-label','Atış adı');
a.textContent=[r.record.team,kinds[r.record.type],r.record.throwType,r.players+' oyuncu',r.matches+' maç',r.times+' kez',r.known?'Sitede benzeri var: '+r.known:''].filter(Boolean).join('  |  ');
k.textContent='setpos_exact '+r.record.worldStart.join(' ')+'; setang '+r.record.viewAngles.join(' ');s.append(t,a,k);l.append(c,s);
const show=()=>{svg.innerHTML='<path d="M'+r.record.x+' '+r.record.y+'L'+r.record.tx+' '+r.record.ty+'" stroke="#fff" stroke-width=".4"/><circle cx="'+r.record.x+'" cy="'+r.record.y+'" r="1.2" fill="#a4d4ff"/><circle cx="'+r.record.tx+'" cy="'+r.record.ty+'" r="1.8" fill="#d4bdff"/>'};
l.onmouseenter=show;l.addEventListener('focusin',show);box.append(l)}
document.getElementById('save').onclick=()=>{const picked=[...document.querySelectorAll('input[type=checkbox]:checked')].map(c=>({...rows[c.dataset.i].record,title:document.querySelector('[data-title="'+c.dataset.i+'"]').value.trim()||rows[c.dataset.i].record.title}));
if(!picked.length){alert('Önce en az bir atış işaretle.');return}
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(picked,null,2)],{type:'application/json'}));a.download='approved-%(map)s.json';a.click()}</script></html>"""


def write_review(map_name, groups, matches, seed, limit):
    OUT.mkdir(parents=True, exist_ok=True)
    rows = [{"record": record(g), "players": g["players"], "matches": g["matches"], "times": g["times"], "known": (known_lineup(g, seed) or {}).get("title", "").replace("\n", " ")} for g in groups[:limit]]
    (OUT / f"{map_name}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    note = f"{matches} maçtan çıkarıldı."
    # "<" must not close the script element, whatever a place name contains.
    data = json.dumps(rows, ensure_ascii=False).replace("<", "\\u003c")
    target = OUT / f"{map_name}.html"
    target.write_text(PAGE % {"map": html.escape(map_name), "count": len(rows), "note": note, "data": data}, encoding="utf-8")
    return target


def publish_pro():
    """Merge what tournament teams repeat into the catalog. Running it again changes nothing."""
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    by_map, events = defaultdict(list), {}
    for match in stored_matches():
        if match["event"]:
            events[match["stamp"]] = event_title(match["event"])
            by_map[match["map"]] += [{**t, "map": match["map"], "match": match["stamp"]} for t in match["throws"]]
    used, added = defaultdict(Counter), 0
    seen = defaultdict(set)
    for throws in by_map.values():
        for group in filter(repeatable, cluster(throws)):
            row = known_lineup(group, seed)
            if row is None:
                row = {**record(group), "teams": {}}
                if row["title"] == "?" or not all(0 <= row[k] <= 100 for k in ("x", "y", "tx", "ty")):
                    continue
                seed.append(row)
                added += 1
            for clan, times in group["teams"].items():
                used[row["id"]][team_name(clan)] += times
            seen[row["id"]] |= {events[stamp] for stamp in group["stamps"]}
    for row in seed:
        if row["id"] in used:
            row["teams"], row["events"] = dict(used[row["id"]].most_common()), sorted(seen[row["id"]])
    SEED.write_text(json.dumps(seed, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return added, len(used) - added


def approve(path):
    approved = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    existing = {row["id"] for row in seed}
    fresh = []
    for row in approved:
        numbers = [row[k] for k in ("x", "y", "tx", "ty")]
        if (not re.fullmatch(r"demo-[a-f0-9]{24}", row["id"]) or row["map"] not in RADARS or row["type"] not in MAX_FLIGHT or row["team"] not in ("T", "CT")
                or not all(isinstance(n, (int, float)) and 0 <= n <= 100 for n in numbers) or not 0 < len(row["title"].strip()) <= 120):
            raise ValueError(f"Geçersiz kayıt: {row.get('id')}")
        if row["id"] not in existing:
            fresh.append(row)
            existing.add(row["id"])
    SEED.write_text(json.dumps(seed + fresh, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return len(fresh)


def event_name(filename):
    """Tournament archives are named event-team-vs-team-bo3-id. Anything else is not a team match."""
    found = re.match(r"(.+-20\d\d)-.+-vs-.+-bo\d", filename)
    return found[1] if found else ""


def save_match(map_name, throws, stamp, origin, event):
    keep = [{**t, "player": hashlib.sha256(t["player"].encode()).hexdigest()[:12], "clan": t["clan"] if event else ""} for t in throws]
    (STORE / f"{stamp[:24]}.json").write_text(json.dumps({"map": map_name, "origin": origin, "event": event, "stamp": stamp[:24], "throws": keep}, ensure_ascii=False), encoding="utf-8")


def stored_matches():
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(STORE.glob("*.json"))]


def main():
    options = argparse.ArgumentParser(description="CS2 demolarından bomba atışlarını çıkarır.")
    options.add_argument("demos", nargs="*", help=".dem, .dem.bz2, .dem.zst dosyaları veya klasör")
    options.add_argument("--min-players", type=int, default=1, help="en az kaç farklı oyuncu atmış olmalı")
    options.add_argument("--all", action="store_true", help="tek seferlik rastgele atışları da göster")
    options.add_argument("--publish-pro", action="store_true", help="turnuva takımlarının tekrarladığı atışları kataloğa ekle")
    options.add_argument("--read-only", action="store_true", help="maçları oku ve sakla, liste üretme")
    options.add_argument("--limit", type=int, default=150, help="harita başına en çok aday")
    options.add_argument("--approve", metavar="JSON", help="onaylanan atışları siteye ekle")
    args = options.parse_args()
    if args.approve:
        print(f"{approve(args.approve)} yeni atış eklendi.")
        return 0
    if args.publish_pro:
        added, tagged = publish_pro()
        print(f"{added} yeni atış eklendi, {tagged} kayıtlı atışa takım bilgisi yazıldı.")
        return 0
    jobs = []
    for name in args.demos:
        path = Path(name)
        found = sorted(p for p in path.iterdir() if re.search(r"\.dem(\.bz2|\.zst)?$|-vs-.*\.(rar|zip|7z)$", p.name)) if path.is_dir() else [path]
        for p in found:
            jobs += [(p, member) for member in archive_demos(p)] if p.suffix in (".rar", ".zip", ".7z") else [(p, None)]
    if not jobs and not STORE.exists():
        options.error("en az bir demo ver")
    STORE.mkdir(parents=True, exist_ok=True)
    for path, member in jobs:
        label = member or path.name
        # The archive name identifies a match, so an archive is not read again next time.
        origin = f"{path.name}/{member or ''}"
        if any(m["origin"] == origin for m in stored_matches()):
            print(f"{label}: daha önce okundu.")
            continue
        folder = tempfile.mkdtemp(prefix="vantap-demo-")
        try:
            map_name, throws, stamp = read_demo(unpack_member(path, member, folder) if member else unpack(path, folder))
            save_match(map_name, throws, stamp, origin, event_name(path.name))
            print(f"{label}: {map_name}, {len(throws)} atış", flush=True)
        except Exception as error:  # One broken demo must not lose the others.
            print(f"{label}: okunamadı ({error})", file=sys.stderr, flush=True)
        finally:
            shutil.rmtree(folder, ignore_errors=True)
    if args.read_only:
        return 0
    by_map, matches = defaultdict(list), defaultdict(int)
    for match in stored_matches():
        matches[match["map"]] += 1
        by_map[match["map"]] += [{**t, "map": match["map"], "match": match["stamp"]} for t in match["throws"]]
    seed = json.loads(SEED.read_text(encoding="utf-8"))
    for map_name, throws in by_map.items():
        groups = [g for g in cluster(throws) if g["players"] >= args.min_players and (args.all or worth_reviewing(g))]
        if groups:
            print(f"{map_name}: {len(groups)} farklı atış -> {write_review(map_name, groups, matches[map_name], seed, args.limit)}")
    return 0 if by_map else 1


if __name__ == "__main__":
    sys.exit(main())
