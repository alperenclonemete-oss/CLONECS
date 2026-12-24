"""The two Plus tools of the training page: the weekly report and the training calendar."""
import asyncio
import re
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Request, Response

import billing
from account_store import connection, db_cursor, get_user_for_session, protect_tables, run_all
from billing import sql
from match_tracking import tracking_status
from weekly_report import SHOWN, WEEK, faceit_rows, report, steam_rows

router = APIRouter()
DAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")
LENGTHS = (20, 30, 45)
_reports: dict[str, tuple[float, dict]] = {}


def calendar_tables(cur):
    run_all(cur, ["""CREATE TABLE IF NOT EXISTS training_calendars (
        user_id TEXT PRIMARY KEY REFERENCES coach_users(user_id) ON DELETE CASCADE,
        days TEXT NOT NULL, minutes INTEGER NOT NULL, start TEXT NOT NULL, updated_at BIGINT NOT NULL)"""])
    protect_tables(cur, "training_calendars")


async def plus_user(request: Request) -> dict:
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    if not await billing.has_plus(user):
        raise HTTPException(402, "Bu bölüm Plus üyelere açık.")
    return user


def read_calendar(user_id: str) -> dict | None:
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("SELECT days, minutes, start FROM training_calendars WHERE user_id=?"), (user_id,))
        row = cur.fetchone()
    return {"days": [int(day) for day in row["days"]], "minutes": row["minutes"], "start": row["start"]} if row else None


def write_calendar(user_id: str, days: str, minutes: int, start: str) -> None:
    with connection() as conn, db_cursor(conn) as cur:
        if not days:
            cur.execute(sql("DELETE FROM training_calendars WHERE user_id=?"), (user_id,))
            return
        cur.execute(sql("""INSERT INTO training_calendars(user_id,days,minutes,start,updated_at) VALUES(?,?,?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET days=excluded.days, minutes=excluded.minutes, start=excluded.start, updated_at=excluded.updated_at"""),
                    (user_id, days, minutes, start, int(time.time())))


@router.get("/api/training/week")
async def week(request: Request):
    from main import FACEIT_GAME_ID, faceit_get
    user = await plus_user(request)
    key = user["user_id"] + "|" + str(user.get("faceit_nickname")) + "|" + str(user.get("steam_id"))
    kept = _reports.get(key)
    if kept and kept[0] > time.monotonic():
        return kept[1]
    now, rows, source = time.time(), [], None
    if user.get("faceit_nickname"):
        source = "faceit"
        player = await faceit_get("/players", {"nickname": user["faceit_nickname"], "game": FACEIT_GAME_ID})
        player_id = str(player.get("player_id") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", player_id):
            raise HTTPException(404, "FACEIT üzerinde oyuncu veya kayıt bulunamadı.")
        rows = faceit_rows((await faceit_get(f"/players/{player_id}/games/{FACEIT_GAME_ID}/stats", {"offset": 0, "limit": 100})).get("items") or [])
    recent = [row for row in rows if row["at"] > now - SHOWN * WEEK]
    if not recent and user.get("steam_id"):
        source = "steam"
        rows = steam_rows((await asyncio.to_thread(tracking_status, user["user_id"], user["steam_id"])).get("matches") or [])
    result = {"source": source, **report(rows, now)}
    if len(_reports) >= 1000:
        _reports.clear()
    _reports[key] = (time.monotonic() + 600, result)
    return result


@router.get("/api/training/calendar")
async def calendar(request: Request):
    return {"calendar": await asyncio.to_thread(read_calendar, (await plus_user(request))["user_id"])}


@router.put("/api/training/calendar")
async def save_calendar(payload: dict, request: Request):
    user = await plus_user(request)
    days, minutes, start = payload.get("days"), payload.get("minutes"), payload.get("start")
    if (not isinstance(days, list) or any(type(day) is not int or not 0 <= day <= 6 for day in days) or minutes not in LENGTHS
            or not isinstance(start, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", start)):
        raise HTTPException(400, "Günleri, süreyi ve saati seç.")
    await asyncio.to_thread(write_calendar, user["user_id"], "".join(map(str, sorted(set(days)))), minutes, start)
    return {"calendar": await asyncio.to_thread(read_calendar, user["user_id"])}


def ics(plan: dict, title: str, now: datetime) -> str:
    """One weekly event. The hour has no time zone, so it stays the same hour wherever the phone is."""
    hour, minute = map(int, plan["start"].split(":"))
    first = next(day for back in range(7) if (day := now + timedelta(days=back)).weekday() in plan["days"])
    begin = first.replace(hour=hour, minute=minute, second=0, microsecond=0)
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//vantap//training//TR", "BEGIN:VEVENT", "UID:training@vantap.app",
             f"DTSTAMP:{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}", f"DTSTART:{begin:%Y%m%dT%H%M%S}", f"DURATION:PT{plan['minutes']}M",
             "RRULE:FREQ=WEEKLY;BYDAY=" + ",".join(DAYS[day] for day in plan["days"]), f"SUMMARY:{title}",
             "URL:https://vantap.app/#/training", "BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{title}", "TRIGGER:-PT10M",
             "END:VALARM", "END:VEVENT", "END:VCALENDAR"]
    return "\r\n".join(lines) + "\r\n"


@router.get("/api/training/calendar.ics")
async def calendar_file(request: Request, lang: str = "tr"):
    plan = await asyncio.to_thread(read_calendar, (await plus_user(request))["user_id"])
    if not plan:
        raise HTTPException(404, "Önce günlerini seç.")
    title = "CS2 antrenmanı" if lang == "tr" else "CS2 training"
    return Response(ics(plan, title, datetime.now()), media_type="text/calendar; charset=utf-8",
                    headers={"content-disposition": 'attachment; filename="vantap.ics"'})
