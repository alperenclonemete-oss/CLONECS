import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from extract_tactics import lineup_for, project, route, thin, world  # noqa: E402


def test_route_keeps_places_and_skips_borders():
    places = [[0, "T Spawn"], [8, "Mid"], [8.5, "Catwalk"], [15, "A Site"]]
    assert route(places, 0, 20) == ["T Spawn", "Catwalk", "A Site"]
    assert route(places, 9, 20) == ["Catwalk", "A Site"]
    assert route(places, 10, 10) == []


def test_flight_keeps_its_bounce():
    points = [(i * 8, i * 50.0, 0.0, 0.0) for i in range(11)] + [(80 + i * 8, 500.0 - i * 50, 0.0, 0.0) for i in range(1, 6)]
    path = thin(points, "dust2", 0)
    assert len(path) == 3 and path[1][0] == 1.25


def test_radar_and_world_agree():
    x, y = project("mirage", -500, 300)
    back = world("mirage", x * 10, y * 10)
    assert abs(back[0] + 500) < 1 and abs(back[1] - 300) < 1


def test_grenade_links_only_to_the_same_throw():
    x, y = (v * 10 for v in project("mirage", 0, 0))
    nade = {"type": "smoke", "path": [[0, x, y]], "world": [1000, 0, 0]}
    row = {"id": "a", "map": "mirage", "type": "smoke", "worldStart": [20, 0, 0], "worldTarget": [1050, 0, 0]}
    assert lineup_for("mirage", nade, [row])["id"] == "a"
    assert lineup_for("mirage", nade, [{**row, "worldTarget": [1400, 0, 0]}]) is None
    assert lineup_for("mirage", nade, [{**row, "type": "flash"}]) is None
