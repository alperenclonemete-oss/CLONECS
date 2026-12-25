"""Lineup clips and the home page films. Hosting includes 5 GB of traffic a month and stops the whole
site beyond it, so videos have a daily allowance. When it runs out, the page shows a still picture."""
import re
import time
from collections import deque
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from security import TOO_MANY, client_ip, limiter

router = APIRouter()
CLIPS = Path(__file__).resolve().parent / "clips"
DAILY_BYTES = 120 * 1024 * 1024
# Films may use this much of it. The rest is kept for players opening a lineup.
FILM_BYTES = 80 * 1024 * 1024
VISITOR_BYTES = DAILY_BYTES // 3  # Nobody may switch the videos off for everyone else.
DAY = 86400
_sent: deque[tuple[float, int, bool, str]] = deque()


ONE_RANGE = re.compile(r"bytes=(?!-$)([0-9]{0,15})-([0-9]{0,15})")


def requested_bytes(header: str, size: int) -> int:
    """What this request will send. Browsers first ask for a few bytes, then for the rest."""
    match = ONE_RANGE.fullmatch(header or "")
    if not match or not any(match.groups()):
        return size
    first, last = match.groups()
    if not first:
        return min(int(last), size)
    return max(0, min(int(last) if last else size - 1, size - 1) - int(first) + 1)


def within_allowance(size: int, film: bool = False, visitor: str = "") -> bool:
    now = time.monotonic()
    while _sent and _sent[0][0] <= now - DAY:
        _sent.popleft()
    if sum(n for _, n, _, _ in _sent) + size > DAILY_BYTES or sum(n for _, n, _, v in _sent if v == visitor) + size > VISITOR_BYTES:
        return False
    if film and sum(n for _, n, f, _ in _sent if f) + size > FILM_BYTES:
        return False
    _sent.append((now, size, film, visitor))
    return True


def send(folder: Path, name: str, request: Request, film: bool = False) -> FileResponse:
    path = folder / f"{name}.mp4"
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", name) or not path.is_file():
        raise HTTPException(404)
    visitor = client_ip(request.headers, request.client)
    retry = limiter.hit(("films" if film else "clips", visitor), 120, 600)
    if retry:
        raise HTTPException(429, TOO_MANY, {"Retry-After": str(retry)})
    part = request.headers.get("range", "")
    if part and not ONE_RANGE.fullmatch(part):  # Browsers ask for one piece. Anything else would be counted wrongly.
        raise HTTPException(416, headers={"Content-Range": f"bytes */{path.stat().st_size}"})
    # The address carries a version, so a browser never has to fetch the same clip twice.
    answer = FileResponse(path, media_type="video/mp4", stat_result=path.stat(), headers={"Cache-Control": "public, max-age=31536000, immutable"})
    # If-Range names the copy the browser has. When it is another one, the whole file is sent whatever piece was asked for.
    if request.headers.get("if-range") not in (None, answer.headers["etag"], answer.headers["last-modified"]):
        part = ""
    if not within_allowance(requested_bytes(part, path.stat().st_size), film, visitor):
        raise HTTPException(503, "Videolar şu an açılamıyor.", {"Cache-Control": "no-store"})
    return answer


@router.get("/clips/{name}.mp4")
async def clip(name: str, request: Request):
    return send(CLIPS, name, request)


@router.get("/tour/{name}.mp4")
async def film(name: str, request: Request):
    return send(CLIPS / "tour", name, request, film=True)
