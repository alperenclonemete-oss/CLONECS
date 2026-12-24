"""The pages themselves and everything a browser or search engine asks for next to them."""
import hashlib
import re
from datetime import date, timedelta
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, Response

import billing
import mail
from account_store import LEGAL_VERSION
from security import hosted
from site_info import details, fill, legal_ready

BASE = Path(__file__).resolve().parent
STATIC, PAGES = BASE / "static", BASE / "pages"
MONTHS = {"tr": "Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık".split(),
          "en": "January February March April May June July August September October November December".split()}
_ASSET = re.compile(r'(/static/([\w./-]+\.(?:js|css)))(?:\?v=[\w-]+)?(?=")')
router = APIRouter()


def fingerprint(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()[:10]


# A script or style whose address carries its own fingerprint can stay in the browser for good.
VERSIONS = {path.relative_to(STATIC).as_posix(): fingerprint(path) for kind in ("js", "css") for path in STATIC.rglob(f"*.{kind}")} if hosted() else {}


def permanent(path: str, version: str) -> bool:
    return bool(version) and VERSIONS.get(path.removeprefix("/static/")) == version


def stamped(page: str) -> str:
    return _ASSET.sub(lambda m: f"{m[1]}?v={VERSIONS[m[2]]}" if m[2] in VERSIONS else m[0], page)


def legal_date(lang: str) -> str:
    day = date.fromisoformat(LEGAL_VERSION)
    return f"{day.day} {MONTHS[lang][day.month - 1]} {day.year}"


def page(name: str, folder: Path = PAGES, **values: object) -> str:
    text = (folder / f"{name}.html").read_text(encoding="utf-8")
    return stamped(fill(text, date_tr=legal_date("tr"), date_en=legal_date("en"), legal=legal_ready(), mail=mail.ready(), google_mail=mail.sender() == "google", resend=mail.sender() == "resend", **values))


def answer(request: Request, text: str) -> Response:
    """The page, or 304 when the browser already has this exact text."""
    body = text.encode()
    tag = f'"{hashlib.sha256(body).hexdigest()[:20]}"'
    headers = {"etag": tag, "cache-control": "no-cache"}
    if tag in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=headers)
    return HTMLResponse(body, headers=headers)


def lost(request: Request) -> Response:
    return HTMLResponse(page("404"), status_code=404, headers={"cache-control": "no-store"})


@router.api_route("/", methods=["GET", "HEAD"])
async def home(request: Request):
    return answer(request, page("index", STATIC, sale=billing.on_sale()))


@router.api_route("/{name}", methods=["GET", "HEAD"], include_in_schema=False)
async def legal_page(name: str, request: Request):
    # These pages name who runs the site. Until that is known they do not exist.
    if name not in ("privacy", "terms", "refunds", "contact") or not legal_ready():
        raise HTTPException(404)
    return answer(request, page(name))


def places() -> list[str]:
    return ["", *(["privacy", "terms", "refunds", "contact"] if legal_ready() else [])]


robots = APIRouter()


@robots.api_route("/robots.txt", methods=["GET", "HEAD"], include_in_schema=False)
async def robots_file():
    return FileResponse(STATIC / "robots.txt", media_type="text/plain")


@robots.api_route("/sitemap.xml", methods=["GET", "HEAD"], include_in_schema=False)
async def sitemap():
    rows = "".join(f"  <url><loc>https://vantap.app/{place}</loc></url>\n" for place in places())
    return Response(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{rows}</urlset>\n', media_type="application/xml")


@robots.get("/.well-known/security.txt", include_in_schema=False)
async def security_txt():
    """Where to report a security hole."""
    contact = details()["contact"]
    if not contact:
        raise HTTPException(404)
    return Response(f"Contact: mailto:{contact}\nPreferred-Languages: tr, en\nExpires: {date.today() + timedelta(days=180)}T00:00:00Z\n", media_type="text/plain")


@robots.get("/sw.js", include_in_schema=False)
async def service_worker():
    return FileResponse(STATIC / "sw.js", media_type="application/javascript", headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})
