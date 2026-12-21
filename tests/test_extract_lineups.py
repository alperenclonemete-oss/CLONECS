import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import extract_lineups as x


def frame(tick, speed=0, air=False, strength=1.0, position=(0, 0, 0)):
    return {"tick": tick, "position": list(position), "angles": [-10, 90], "speed": speed, "air": air, "duck": False, "place": "TSpawn", "strength": strength}


def throw(player="a", match=1, position=(0, 0, 0), target=(1000, 0, 0), angles=(-10, 179.5), **extra):
    return {"player": player, "match": match, "type": "smoke", "team": "T", "jump": True, "click": "left", "move": "stand", "duck": False, "settled": True,
            "position": list(position), "target": list(target), "angles": list(angles), "map": "mirage", "place": "TSpawn", "target_place": "TopofMid", **extra}


def test_each_throw_gets_its_own_landing():
    throws = [{"tick": 100, "player": "a", "type": "flash"}, {"tick": 150, "player": "a", "type": "flash"}, {"tick": 120, "player": "b", "type": "flash"}]
    landings = [{"tick": 250, "player": "a", "type": "flash", "position": [2, 0, 0]}, {"tick": 200, "player": "a", "type": "flash", "position": [1, 0, 0]},
                {"tick": 9000, "player": "b", "type": "flash", "position": [3, 0, 0]}]
    paired = x.pair_landings(throws, landings)
    assert [(p["tick"], p["target"][0]) for p in paired] == [(100, 1), (150, 2)]  # b's landing is minutes later: not the same flash


def test_technique_tells_jump_run_and_click_apart():
    standing = x.technique([frame(t) for t in range(80, 109, 2)], 100)
    assert (standing["jump"], standing["move"], standing["click"], standing["settled"]) == (False, "stand", "left", True)
    jump = x.technique([frame(t, air=t >= 102) for t in range(80, 109, 2)], 100)
    assert jump["jump"] and x.describe(jump) == "Zıplayarak at (jump throw)."
    run = x.technique([frame(t, speed=0 if t < 60 else 240, strength=0.0, position=(t, 0, 0)) for t in range(40, 109, 2)], 100)
    assert run["move"] == "run" and run["click"] == "right" and run["position"][0] == 58  # where the player stood before running
    assert x.technique([frame(100, air=True)], 100) is None


def test_cluster_counts_players_and_matches_and_wraps_angles():
    groups = x.cluster([throw("a", 1), throw("b", 2, position=(20, 0, 0), angles=(-10, -179.5)), throw("a", 1, target=(3000, 0, 0))])
    assert [(g["times"], g["players"], g["matches"]) for g in groups] == [(2, 2, 2), (1, 1, 1)]


def test_random_throws_are_left_out():
    group = {"players": 1, "times": 1, "settled": False, "move": "run", "type": "smoke"}
    assert not x.worth_reviewing(group)
    assert x.worth_reviewing({**group, "players": 2})
    assert x.worth_reviewing({**group, "settled": True, "move": "stand"})


def test_record_matches_the_radar_and_holds_no_player():
    row = x.record(throw("76561190000000000", position=(-3230, 1713, 0)))
    assert (row["x"], row["y"], row["title"]) == (0, 0, "T Spawn → Top of Mid")
    assert "7656119" not in json.dumps(row)


def test_radar_numbers_agree_with_the_published_catalog():
    seed = json.loads(x.SEED.read_text(encoding="utf-8"))
    checked = set()
    for row in seed:
        if row.get("coordinateSpace") == "world":
            assert x.project(row["map"], *row["worldStart"][:2]) == pytest.approx((row["x"], row["y"]), abs=.01)
            checked.add(row["map"])
    assert checked == set(x.RADARS)


def test_approval_adds_once_and_rejects_bad_rows(tmp_path, monkeypatch):
    seed, picked = tmp_path / "seed.json", tmp_path / "approved.json"
    seed.write_text("[]", encoding="utf-8")
    monkeypatch.setattr(x, "SEED", seed)
    row = x.record(throw())
    picked.write_text(json.dumps([row]), encoding="utf-8")
    assert (x.approve(picked), x.approve(picked)) == (1, 0)
    picked.write_text(json.dumps([{**row, "id": "demo-<script>"}]), encoding="utf-8")
    with pytest.raises(ValueError):
        x.approve(picked)
    assert len(json.loads(seed.read_text(encoding="utf-8"))) == 1


def test_not_a_demo_is_refused(tmp_path):
    fake = tmp_path / "x.dem"
    fake.write_bytes(b"hello world")
    with pytest.raises(ValueError):
        x.unpack(fake, tmp_path)
