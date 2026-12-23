import asyncio
from datetime import date
from unittest.mock import patch

import httpx
import pytest

import ranking_routes as module

NEWER = date(2026, 12, 8)


def table(teams):
    rows = [f"| {i:<8} | {2000 - i:>6} | {t['name']:<20} | a, b, c, d, e | [details](x) |" for i, t in enumerate(teams, 1)]
    return "\n".join(["### Standings", "", "| Standing | Points | Team Name | Roster | |", "| :- | -: | :- | :- | :- |", *rows])


def test_new_ranks_keep_lineups():
    teams = module._bundled["teams"]
    result = module.rerank(table(teams[::-1]), NEWER, module._bundled)
    assert [t["name"] for t in result["teams"]] == [t["name"] for t in teams[::-1]]
    assert result["teams"][0]["rank"] == 1 and result["teams"][0]["points"] == 1999
    assert result["teams"][0]["players"] == teams[-1]["players"]
    assert result["ranking_date"] == "2026-12-08" and result["source_url"].endswith("standings_global_2026_12_08.md")
    for text, day in ((table(teams[:10]), NEWER), ("", NEWER), (table(teams), date(2020, 1, 1)), (table(teams), date(2999, 1, 1))):
        with pytest.raises(ValueError):
            module.rerank(text, day, module._bundled)


def test_mondays():
    assert module.mondays(date(2026, 12, 7), date(2026, 12, 23)) == [date(2026, 12, 21), date(2026, 12, 14)]
    assert module.mondays(date(2026, 12, 7), date(2026, 12, 13)) == []
    assert len(module.mondays(date(2020, 1, 1), date(2026, 12, 23))) == 10


@pytest.mark.parametrize("status,text,date_shown", [
    (200, table(module._bundled["teams"]), "2026-12-14"),
    (404, "", "2026-12-07"),
    (429, "", "2026-12-07"),
    (200, "<html>odd</html>", "2026-12-07"),
])
def test_refresh(status, text, date_shown):
    def answer(request):
        assert request.url.host == "raw.githubusercontent.com"
        wanted = request.url.path.endswith("/live/2026/standings_global_2026_12_14.md")
        return httpx.Response(status, text=text) if wanted else httpx.Response(404)
    real = httpx.AsyncClient
    with patch.object(module, "_current", module._bundled), \
            patch.object(module, "mondays", lambda *_: [date(2026, 12, 21), date(2026, 12, 14)]), \
            patch.object(module.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(answer), **k)):
        asyncio.run(module.refresh())
        assert asyncio.run(module.rankings())["ranking_date"] == date_shown


def test_start_is_idle_away_from_the_server(monkeypatch):
    monkeypatch.delenv("RENDER", raising=False)
    assert module.start() is None
