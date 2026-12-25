"""Buying, showing and ending a Plus subscription."""
import asyncio
import json
import os
import re
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse

import billing
import mail
from account_store import get_user, get_user_for_session
from site_pages import page as site_page

router = APIRouter()
_prices: dict[tuple[str, str | None], tuple[float, dict | None]] = {}  # None after a failure, for a short time.
_asking: dict[tuple[str, str | None], asyncio.Future] = {}


async def signed_in(request: Request) -> dict:
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    if not user:
        raise HTTPException(401, "Önce giriş yap.")
    return user


def shop(user: dict):
    if not billing.open_for(user):
        raise HTTPException(409, "Plus şu an satışta değil.")
    return billing.provider()


def running(row: dict | None):
    """The company behind a subscription the player bought."""
    seller = billing.provider()
    if not row or row["provider"] == "gift":
        raise HTTPException(409, billing.NOTHING)
    if not seller or seller.name != row["provider"]:
        raise HTTPException(503, str(billing.BillingError()))
    return seller


def asking(error: billing.BillingError) -> HTTPException:
    return HTTPException(502, str(error))


async def price_for(request: Request, seller) -> dict:
    country = request.headers.get("cf-ipcountry", "").upper()
    country = country if re.fullmatch(r"[A-Z]{2}", country) and country not in ("XX", "T1") else None
    key = (seller.name, country)
    kept = _prices.get(key)
    if not kept or kept[0] <= time.monotonic():
        # Visitors who ask at the same time share one question.
        if key not in _asking:
            _asking[key] = asyncio.ensure_future(_ask_price(key, seller))
            _asking[key].add_done_callback(lambda _: _asking.pop(key, None))
        await asyncio.shield(_asking[key])
        kept = _prices[key]
    if not kept[1]:
        raise billing.BillingError()
    return kept[1]


async def _ask_price(key: tuple[str, str | None], seller) -> None:
    try:
        _prices[key] = (time.monotonic() + 3600, await seller.price(key[1]))
    except (billing.BillingError, KeyError, IndexError, TypeError):
        _prices[key] = (time.monotonic() + 30, None)


async def announce(changes: list[billing.Change]) -> None:
    """Letters go out on their own, so a slow mail service never delays an answer."""
    for change in changes:
        billing.in_background(billing.stop(change.subscription_id) if change.kind == "stop" else _letter(change))


async def _letter(change: billing.Change) -> None:
    user = await asyncio.to_thread(get_user, change.user_id)
    orders = await asyncio.to_thread(billing.read, "SELECT price, lang FROM billing_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 1", change.user_id)
    if not user or not user.get("email") or not orders:
        return
    base = os.getenv("PUBLIC_BASE_URL", "https://vantap.app").rstrip("/")
    until = time.strftime("%d.%m.%Y", time.gmtime(change.until + 3 * 3600)) if change.until else ""
    await mail.send(user["email"], change.kind, orders[0]["lang"], base + ("/refunds" if change.kind == "plus_on" else "/#/settings"),
                    name=user.get("steam_persona_name") or user["username"], price=orders[0]["price"], until=until)


def shown(row: dict | None) -> dict | None:
    if not row:
        return None
    return {"status": row["status"], "gift": row["provider"] == "gift", "renews_at": None if row["ends_at"] else row["period_end"],
            "ends_at": row["ends_at"], "open_until": billing.valid_until(row)}


async def overview(user: dict) -> dict:
    row = await billing.current(user["user_id"])
    on = billing.open_for(user)
    return {"open": on, "plus": bool(row) or not on, "subscription": shown(row)}


@router.get("/plus", include_in_schema=False)
async def plus_page(request: Request):
    user = await asyncio.to_thread(get_user_for_session, request.cookies.get("cs2coach_session"))
    on = billing.open_for(user)
    seller = billing.provider() if on else None
    paddle = seller is not None and seller.name == "paddle"
    page = site_page("plus", open=on, paddle=paddle, practice=bool(seller and seller.sandbox),
                     provider=seller.name if seller else "", token=seller.token() if seller else "")
    return HTMLResponse(page, headers={"cache-control": "no-store", **(seller.page_headers if seller else {})})


@router.get("/api/billing")
async def state(request: Request):
    return await overview(await signed_in(request))


@router.get("/api/billing/price")
async def public_price(request: Request):
    """The price on the start page, in the visitor's own currency."""
    if not billing.on_sale():
        raise HTTPException(404)
    try:
        return await price_for(request, billing.provider())
    except billing.BillingError as error:
        raise asking(error)


@router.get("/api/billing/offer")
async def offer(request: Request):
    """What the checkout page shows before the order."""
    user = await signed_in(request)
    seller = shop(user)
    try:
        return {"price": await price_for(request, seller), **await overview(user)}
    except billing.BillingError as error:
        raise asking(error)


@router.post("/api/billing/checkout")
async def checkout(payload: dict, request: Request):
    user = await signed_in(request)
    seller = shop(user)
    if payload.get("accepted") is not True:
        raise HTTPException(400, "Devam etmek için abonelik koşullarını onayla.")
    row = await billing.current(user["user_id"])
    if row and row["provider"] != "gift":
        raise HTTPException(409, billing.ALREADY)
    try:
        price = await price_for(request, seller)
        if payload.get("price") != price["text"]:  # The order must carry the price that was on the screen.
            raise HTTPException(409, "Fiyat değişti. Sayfayı yenileyip tekrar dene.")
        lang = "tr" if payload.get("lang") == "tr" else "en"
        order_id = await asyncio.to_thread(billing.save_order, user["user_id"], seller.name, price["text"], lang)
        transaction_id = await seller.checkout(order_id)
    except billing.BillingError as error:
        raise asking(error)
    await asyncio.to_thread(billing.attach_transaction, order_id, transaction_id)
    return {"transaction_id": transaction_id}


@router.post("/api/billing/confirm")
async def confirm(payload: dict, request: Request):
    """Called when the checkout says it is done, so Plus opens even if the provider's own message is late."""
    user = await signed_in(request)
    seller = shop(user)
    transaction_id = str(payload.get("transaction_id", ""))[:100]
    orders = await asyncio.to_thread(billing.read, "SELECT order_id FROM billing_orders WHERE transaction_id=? AND user_id=?", transaction_id, user["user_id"])
    if not orders:
        raise HTTPException(404, "Sipariş bulunamadı.")
    row = await billing.current(user["user_id"])
    if not row or row["provider"] == "gift":
        try:
            found = await seller.bought(transaction_id)
        except billing.BillingError as error:
            raise asking(error)
        if found:
            await announce(await asyncio.to_thread(billing.store, seller.name, found))
    return await overview(user)


async def change(request: Request, action: str) -> dict:
    user = await signed_in(request)
    row = await billing.current(user["user_id"])
    seller = running(row)
    try:
        found = await getattr(seller, action)(row["subscription_id"])
    except billing.BillingError as error:
        raise asking(error)
    await announce(await asyncio.to_thread(billing.store, seller.name, found))
    return await overview(user)


@router.post("/api/billing/cancel")
async def cancel(request: Request):
    return await change(request, "cancel")


@router.post("/api/billing/resume")
async def resume(request: Request):
    return await change(request, "resume")


@router.post("/api/billing/portal")
async def portal(request: Request):
    user = await signed_in(request)
    row = await billing.current(user["user_id"])
    seller = running(row)
    try:
        return {"url": await seller.portal(row["customer_id"], row["subscription_id"])}
    except billing.BillingError as error:
        raise asking(error)


@router.post("/api/billing/webhook/{name}")
async def webhook(name: str, request: Request):
    seller = billing.provider()
    if not seller or seller.name != name:
        raise HTTPException(404)
    raw = await request.body()
    try:
        event = seller.read_event(request.headers, raw)
    except billing.BadSignature:
        billing.log.warning("Billing message with a wrong signature")
        raise HTTPException(400, "İmza geçersiz.")
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        # Signed but not understood: an error makes the provider repeat it, and our log shows why.
        billing.log.error("Billing message could not be read: %s", exc.__class__.__name__)
        raise HTTPException(422, "Mesaj okunamadı.")
    await announce(await asyncio.to_thread(billing.apply, seller.name, event))
    return {"ok": True}


@router.post("/api/billing/test/pay")
async def practice_pay(payload: dict, request: Request):
    user = await signed_in(request)
    seller = shop(user)
    if seller.name != "test":
        raise HTTPException(404)
    try:
        event = seller.pay(str(payload.get("transaction_id", "")))
    except billing.BillingError as error:
        raise asking(error)
    await announce(await asyncio.to_thread(billing.apply, seller.name, event))
    return await overview(user)
