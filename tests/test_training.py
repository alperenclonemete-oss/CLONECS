import asyncio

import pytest
from fastapi import HTTPException

import main
from training_analysis import compact, compare, map_records, rank


def details(me=None, rounds="20", others=None, players=10):
    base = {"Kills": "15", "Deaths": "15", "Headshots": "7", "ADR": "80", "Sniper Kills": "0", "Entry Count": "4",
            "Entry Wins": "2", "Enemies Flashed": "5", "Utility Damage": "40"}
    rows = [{"player_id": "me", "player_stats": {**base, **(me or {})}}]
    rows += [{"player_id": f"p{i}", "player_stats": {**base, **(others or {})}} for i in range(players - 1)]
    return {"rounds": [{"round_stats": {"Rounds": rounds}, "teams": [{"players": rows[:5]}, {"players": rows[5:]}]}]}


def test_only_full_matches_count():
    assert compact(details())["rounds"] == 20
    assert compact(details(players=4)) is None
    assert compact(details(rounds="5")) is None
    assert compact({}) is None


def test_rank_shares_ties():
    assert rank(5, [1, 2, 3]) == 1
    assert rank(1, [2] * 9) == 10
    assert rank(1, [1] * 9) == 5.5


def test_weakest_topic_comes_first_and_uses_the_lobby():
    rows = [compact(details({"Enemies Flashed": "0", "ADR": "95"})) for _ in range(6)]
    topics = compare("me", rows)
    assert topics[0]["key"] == "flash" and topics[0]["place"] == 10
    assert (topics[0]["you"], topics[0]["lobby"]) == (0, 5)
    assert topics[-1]["key"] == "adr" and topics[-1]["place"] == 1
    assert len(topics[0]["places"]) == 6


def test_missing_values_are_not_zero():
    rows = [compact(details({"Utility Damage": None})) for _ in range(6)]
    assert "utility" not in {t["key"] for t in compare("me", rows)}
    assert compare("me", rows[:4]) == []


def test_awp_players_are_not_told_to_aim_for_the_head():
    rows = [compact(details({"Headshots": "1", "Sniper Kills": "10"})) for _ in range(6)]
    assert "hs" not in {t["key"] for t in compare("me", rows)}


def test_hardest_map_first():
    items = [{"stats": {"Map": m, "Result": r}} for m, r in
             [("de_mirage", "0"), ("de_mirage", "0"), ("de_mirage", "1"), ("de_nuke", "1"), ("de_nuke", "1"), ("de_nuke", "1"), ("de_cache", "0")]]
    assert [(r["map"], r["won"], r["played"]) for r in map_records(items)] == [("mirage", 1, 3), ("nuke", 3, 3)]


def test_report_reads_each_finished_match_once(monkeypatch):
    calls = []

    async def fake(path, params=None):
        calls.append(path)
        if path == "/players":
            return {"player_id": "me", "nickname": "Me"}
        if path.endswith("/games/cs2/stats"):
            return {"items": [{"stats": {"Match Id": f"1-m{i}", "Map": "de_mirage", "Result": "1"}} for i in range(8)]}
        if path == "/matches/1-m3/stats":
            raise HTTPException(404, "yok")
        return details()

    monkeypatch.setattr(main, "faceit_get", fake)
    main._training_reports.clear()
    main._match_numbers.clear()
    report = asyncio.run(main.training_report("Me"))
    assert report["compared"] == 7 and report["maps"][0]["map"] == "mirage"
    asyncio.run(main.training_report("me"))
    assert len(calls) == 10  # The second request came from memory.
    main._training_reports.clear()
    asyncio.run(main.training_report("Me"))
    assert len(calls) == 13  # Player, history and only the match that failed.


def test_training_needs_a_session():
    from fastapi.testclient import TestClient
    assert TestClient(main.app).get("/api/training").status_code == 401
