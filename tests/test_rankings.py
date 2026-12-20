import asyncio
from copy import deepcopy
from unittest.mock import patch

import pytest

import ranking_routes as module


def sample():
    payload = deepcopy(module._archive)
    payload["teams"] = [
        dict(rank=i, name=f"Team {i}", players=[f"player{i}-{k}" for k in range(5)])
        for i in range(1, 31)
    ]
    payload["logo_urls"] = {}
    return payload


def test_rank_and_fallback():
    feed = sample()
    assert len(module.validate(feed, module._archive)["teams"]) == 30
    for changes in ({"players": []}, {"name": "Team 2"}, {"rank": 2}):
        broken = deepcopy(feed)
        broken["teams"][0].update(changes)
        with pytest.raises(ValueError):
            module.validate(broken, module._archive)
    for changes in ({"ranking_date": "2020-01-01"}, {"source_url": "javascript:void(0)"},
                    {"logo_urls": {"3": "data:text/html,test"}}, {"teams": []}):
        with pytest.raises(ValueError):
            module.validate(dict(feed, **changes), module._archive)


def test_failed_refresh_keeps_last_good_ranking():
    with patch.object(module, "_state", module._state.copy()), patch.object(module.httpx, "AsyncClient") as client:
        asyncio.run(module.refresh("https://www.hltv.org/ranking/teams"))
        client.assert_not_called()
        data = asyncio.run(module.rankings())
        assert data["update"]["state"] == "failed"
        assert data["teams"] == module._archive["teams"]
