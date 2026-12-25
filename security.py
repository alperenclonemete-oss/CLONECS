"""Request limits, origin checks and response headers shared by every route."""
from __future__ import annotations

import ipaddress
import json
import logging
import os
import re
import threading
import time
from collections import OrderedDict, deque
from functools import lru_cache
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi import HTTPException

# httpx logs complete URLs at INFO. Steam URLs contain the API key.
logging.getLogger("httpx").setLevel(logging.WARNING)

TOO_MANY = "Çok fazla deneme yapıldı. Biraz sonra tekrar dene."
UPLOAD_PATH = "/api/lineup-admin/video"  # Enforces its own 32 MB limit while streaming.
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

CSP = "; ".join((
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
))
HEADERS = {
    "content-security-policy": CSP,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), geolocation=(), payment=(), usb=()",
    "cross-origin-opener-policy": "same-origin",
}


def hosted() -> bool:
    return bool(os.getenv("RENDER"))


def secure_cookies() -> bool:
    """Hosted cookies are always HTTPS-only, even when COOKIE_SECURE was forgotten."""
    return hosted() or os.getenv("COOKIE_SECURE", "").lower() in ("1", "true", "yes")


class RateLimiter:
    """Bounded sliding windows in memory. The service runs as a single process."""

    def __init__(self, max_keys: int = 20000):
        self._hits: OrderedDict[tuple, deque] = OrderedDict()
        self._lock = threading.Lock()
        self._max_keys = max_keys

    def hit(self, key: tuple, limit: int, window: int) -> int:
        """Record an attempt. Return 0 when allowed, otherwise the seconds to wait."""
        return self.hit_all((key, limit, window))

    def hit_all(self, *rules: tuple[tuple, int, int]) -> int:
        """Record one attempt under several rules, or under none when any of them says no."""
        now = time.monotonic()
        with self._lock:
            found = []
            for key, limit, window in rules:
                hits = self._hits.setdefault(key, deque())
                self._hits.move_to_end(key)
                while hits and hits[0] <= now - window:
                    hits.popleft()
                if len(hits) >= limit:
                    return max(1, int(hits[0] + window - now) + 1)
                found.append(hits)
            for hits in found:
                hits.append(now)
            while len(self._hits) > self._max_keys:
                self._hits.popitem(last=False)
        return 0

    def clear(self, key: tuple | None = None) -> None:
        with self._lock:
            if key is None:
                self._hits.clear()
            else:
                self._hits.pop(key, None)


limiter = RateLimiter()  # Counts visitors by their address.
accounts = RateLimiter()  # Counts by account and by inbox. Apart, so a flood of addresses cannot push these out.


class Traffic:
    """How much each address has downloaded. The host stops the whole site when the month's traffic is used up,
    and one visitor repeating one download could do that alone. Past the limit big files stop. Pages and sign-in stop
    only at twice the limit, because a mobile network may put many players behind one address."""

    HEADERS = 800  # Bytes around every answer, also around an empty one.
    LIMITS = ((600, 60 * 1024 * 1024), (86400, 150 * 1024 * 1024))  # seconds, bytes

    def __init__(self, max_keys: int = 20000):
        self._sent: OrderedDict[str, list[list[float]]] = OrderedDict()
        self._max_keys = max_keys

    @staticmethod
    def group(ip: str) -> str:
        try:
            address = ipaddress.ip_address(ip)
        except ValueError:
            return ip
        # One home may hold a /56 of the newer addresses, so that counts as one visitor.
        return str(ipaddress.ip_network(f"{address}/56", strict=False)) if address.version == 6 else ip

    def wait(self, ip: str, times: int = 1) -> int:
        """Seconds until this address is below so many times the limit again, or 0."""
        now = time.monotonic()
        spans = self._sent.get(self.group(ip), ())
        return max((int(start + length - now) + 1 for (length, limit), (start, sent) in zip(self.LIMITS, spans)
                    if sent >= limit * times and start + length > now), default=0)

    def add(self, ip: str, size: int) -> None:
        now, key = time.monotonic(), self.group(ip)
        spans = self._sent.setdefault(key, [[now, 0] for _ in self.LIMITS])
        self._sent.move_to_end(key)
        for span, (length, _) in zip(spans, self.LIMITS):
            if span[0] + length <= now:
                span[:] = now, 0
            span[1] += size + self.HEADERS
        while len(self._sent) > self._max_keys:
            self._sent.popitem(last=False)

    def clear(self) -> None:
        self._sent.clear()


traffic = Traffic()


def forget_counts() -> None:
    for counter in (limiter, accounts, traffic):
        counter.clear()

# Every matching rule applies: (name, methods or None, path pattern, limit, window seconds).
RULES = (
    ("login", {"POST"}, re.compile(r"/api/account/login"), 30, 900),
    ("register", {"POST"}, re.compile(r"/api/account/register"), 10, 3600),
    ("password", {"POST"}, re.compile(r"/api/account/password"), 10, 900),
    ("email", {"POST"}, re.compile(r"/api/account/email"), 20, 900),
    ("forgot", {"POST"}, re.compile(r"/api/account/forgot"), 6, 3600),
    ("reset", {"POST"}, re.compile(r"/api/account/(?:reset|verify)"), 20, 900),
    ("proof", {"POST"}, re.compile(r"/api/account/verify/send"), 5, 3600),
    ("export", None, re.compile(r"/api/account/export"), 10, 3600),
    ("checkout", {"POST"}, re.compile(r"/api/billing/checkout"), 10, 900),
    ("billing", {"POST"}, re.compile(r"/api/billing/(?:cancel|resume|portal|confirm)"), 60, 900),
    ("delete", {"POST"}, re.compile(r"/api/account/delete"), 10, 900),
    ("disconnect", {"POST"}, re.compile(r"/api/account/steam/disconnect"), 10, 900),
    ("steam", None, re.compile(r"/api/auth/steam(?:/callback|/link)?"), 40, 600),
    ("steam-profile", None, re.compile(r"/api/steam/profile"), 30, 600),
    ("faceit-link", {"POST"}, re.compile(r"/api/account/faceit"), 20, 600),
    ("tracking", {"POST"}, re.compile(r"/api/cs2/tracking"), 10, 600),
    ("notices", {"POST", "DELETE"}, re.compile(r"/api/cs2/notices"), 20, 600),
    ("faceit", None, re.compile(r"/api/(?:player|match)(?:/.*)?"), 120, 60),
    ("training", None, re.compile(r"/api/training(?:/.*)?"), 40, 60),
    ("esports", None, re.compile(r"/api/esports/.*"), 60, 60),
    ("faceit-hour", None, re.compile(r"/api/(?:player|match)(?:/.*)?"), 1200, 3600),
    ("api", None, re.compile(r"/api/.*"), 300, 60),
    ("page", None, re.compile(r"(?!/api/).*"), 240, 60),  # Some pages ask the database who is there.
)


@lru_cache
def tls():
    """One set of certificates for all calls to other services. Reading it again for each call stops every page meanwhile."""
    return httpx.create_ssl_context()


def client_ip(headers: dict[str, str], client) -> str:
    """X-Forwarded-For can be forged by the visitor; Cloudflare overwrites its own header."""
    value = headers.get("cf-connecting-ip", "") if hosted() else ""
    value = value or (client[0] if client else "")
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return value[:64] or "unknown"
    if ip.version == 6:  # One home or server may hold a whole /56, so that counts as one visitor.
        return str(ipaddress.ip_network(f"{ip}/56", strict=False).network_address)
    return str(ip)


def trusted_origin(headers) -> bool:
    """Reject state changes started by another site. Non-browser clients send no Origin."""
    if headers.get("sec-fetch-site", "").lower() == "cross-site":
        return False
    origin = headers.get("origin")
    if not origin:
        return True
    allowed = {headers.get("host", "").lower(), urlsplit(os.getenv("PUBLIC_BASE_URL", "")).netloc.lower()} - {""}
    try:
        return urlsplit(origin).netloc.lower() in allowed
    except ValueError:
        return False


def cache_rule(path: str, version: str) -> str:
    """How long a browser may keep a file without asking again. Asking costs a trip, resending costs traffic."""
    from site_pages import permanent
    if path.endswith((".js", ".css", ".json", ".html")):
        # Without the check, phones may keep showing the previous version for hours.
        return "public, max-age=31536000, immutable" if permanent(path, version) else "no-cache"
    return f"public, max-age={30 * 86400 if version else 86400}"


def body_limit(path: str) -> int:
    return 2 * 1024 * 1024 if path == "/api/coach-report" else 64 * 1024


class SecurityMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path, method = scope["path"], scope["method"]
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}

        ip = client_ip(headers, scope.get("client"))
        version = parse_qs(scope.get("query_string", b"").decode("latin-1")).get("v", [""])[0]

        cut = False

        async def secure_send(message):
            nonlocal cut
            if cut:
                return
            if message["type"] == "http.response.start":
                raw = list(message.get("headers", []))
                size = next((int(v) for k, v in raw if k.lower() == b"content-length"), 0) if method != "HEAD" else 0
                # Asked again here: many downloads started at once all pass the first question.
                # Without its scripts and styles a page is empty, so they stop as late as the page does.
                retry = traffic.wait(ip, 2 if path.endswith((".js", ".css")) else 1) if hosted() and size > 65536 else 0
                if retry:
                    await refuse(429, TOO_MANY, retry)
                    cut = True
                    return
                traffic.add(ip, size)
                present = {k.lower() for k, _ in raw}
                extra = dict(HEADERS)
                if hosted():
                    extra["strict-transport-security"] = "max-age=31536000"
                if path.startswith("/api/"):
                    extra["cache-control"] = "no-store"
                elif path.startswith("/static/") and message["status"] in (200, 206, 304):
                    extra["cache-control"] = cache_rule(path, version)
                raw += [(k.encode(), v.encode()) for k, v in extra.items() if k.encode() not in present]
                message = {**message, "headers": raw}
            await send(message)

        async def refuse(status, detail, retry=0):
            body = json.dumps({"detail": detail}, ensure_ascii=False).encode()
            raw = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
            if retry:
                raw.append((b"retry-after", str(retry).encode()))
            await secure_send({"type": "http.response.start", "status": status, "headers": raw})
            await secure_send({"type": "http.response.body", "body": body})

        if hosted():
            retry = traffic.wait(ip, times=2)
            if retry:  # As short as possible, or the refusals themselves would use up the traffic.
                await send({"type": "http.response.start", "status": 429, "headers": [(b"retry-after", str(retry).encode()), (b"content-length", b"0")]})
                return await send({"type": "http.response.body", "body": b""})

        # The routes ignore a line break at the end of an address, the rules below would not see it.
        if any(c < " " or c == "\x7f" for c in path):
            return await refuse(404, "Not Found")

        # Before counting. Otherwise another website could use up a visitor's sign-in tries for them.
        if method not in SAFE_METHODS and not trusted_origin(headers):
            return await refuse(403, "Geçersiz istek kaynağı.")

        if not path.startswith(("/static/", "/clips/", "/tour/")):  # Files have their own limits.
            for name, methods, pattern, limit, window in RULES:
                if (methods is None or method in methods) and pattern.fullmatch(path):
                    retry = limiter.hit((name, ip), limit, window)
                    if retry:
                        return await refuse(429, TOO_MANY, retry)

        if method not in SAFE_METHODS:
            if path != UPLOAD_PATH:
                limit, body, more = body_limit(path), bytearray(), True
                declared = headers.get("content-length", "")
                if declared.isdecimal() and int(declared) > limit:
                    return await refuse(413, "İstek çok büyük.")
                while more:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    body += message.get("body", b"")
                    more = message.get("more_body", False)
                    if len(body) > limit:
                        return await refuse(413, "İstek çok büyük.")
                original, replayed = receive, False

                async def receive():
                    nonlocal replayed
                    if replayed:
                        return await original()
                    replayed = True
                    return {"type": "http.request", "body": bytes(body), "more_body": False}

                return await self.app(scope, receive, secure_send)

        await self.app(scope, receive, secure_send)


def email_address(value: Any) -> str:
    """The address in the form we store it. Only a sent mail can prove that it works."""
    value = value.strip().lower() if isinstance(value, str) else ""
    if len(value) > 254 or not re.fullmatch(r"[^\s@<>\"(),:;]{1,64}@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]", value):
        raise HTTPException(status_code=400, detail="Geçerli bir e-posta adresi gir.")
    return value
