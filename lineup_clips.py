"""Short lineup clips. Hosting includes 5 GB of traffic a month and stops the whole site beyond it,
so clips have a daily allowance. When it runs out, the page shows the map drawing instead."""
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
DAY = 86400
_sent: deque[tuple[float, int]] = deque()


def requested_bytes(header: str, size: int) -> int:
    """What this request will send. Browsers first ask for a few bytes, then for the rest."""
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header or "")
    if not match or not any(match.groups()):
        return size
    first, last = match.groups()
    if not first:
        return min(int(last), size)
    return max(0, min(int(last) if last else size - 1, size - 1) - int(first) + 1)


def within_allowance(size: int) -> bool:
    now = time.monotonic()
    while _sent and _sent[0][0] <= now - DAY:
        _sent.popleft()
    if sum(n for _, n in _sent) + size > DAILY_BYTES:
        return False
    _sent.append((now, size))
    return True


@router.get("/clips/{name}.mp4")
async def clip(name: str, request: Request):
    path = CLIPS / f"{name}.mp4"
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", name) or not path.is_file():
        raise HTTPException(404)
    retry = limiter.hit(("clips", client_ip(request.headers, request.client)), 120, 600)
    if retry:
        raise HTTPException(429, TOO_MANY, {"Retry-After": str(retry)})
    if not within_allowance(requested_bytes(request.headers.get("range", ""), path.stat().st_size)):
        raise HTTPException(503, "Videolar şu an açılamıyor.", {"Cache-Control": "no-store"})
    # The address carries a version, so a browser never has to fetch the same clip twice.
    return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": "public, max-age=31536000, immutable"})
