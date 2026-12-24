"""The owner's page: what is still missing before the opening, and how the shop is doing."""
import asyncio
import os
import re
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse

import billing
import billing_paddle
import mail
from account_store import find_user, persistent_storage_configured
from lineup_admin import require_admin
from security import email_address
from site_info import details
from site_pages import page

router = APIRouter()


def setup() -> list[dict]:
    """Only whether a setting is there. Its value is never sent anywhere."""
    known = details()
    on = lambda name: bool(os.getenv(name, "").strip())
    chosen = os.getenv("BILLING_PROVIDER", "").strip().lower()
    return [
        {"title": "Site sahibi", "why": "Gizlilik, şartlar ve iletişim sayfaları açılır, kayıtta e-posta istenir.",
         "needs": [{"name": "OPERATOR_NAME", "ok": bool(known["operator"])}, {"name": "CONTACT_EMAIL", "ok": bool(known["contact"])}]},
        {"title": "Satış için ek bilgiler", "why": "Alıcının satıcıyı bulabilmesi için. Vergi no ve telefon şirket kurulunca.",
         "needs": [{"name": "OPERATOR_ADDRESS", "ok": bool(known["address"])}, {"name": "OPERATOR_TAX", "ok": bool(known["tax"]), "optional": True},
                   {"name": "OPERATOR_PHONE", "ok": bool(known["phone"]), "optional": True}]},
        {"title": "E-posta gönderimi", "why": "Parola yenileme, adres onayı ve abonelik mailleri Google mailinden gider.",
         "needs": [{"name": "GOOGLE_MAIL_URL", "ok": bool(mail.google_address())}, {"name": "GOOGLE_MAIL_KEY", "ok": on("GOOGLE_MAIL_KEY"), "optional": True}] if mail.sender() != "resend"
         else [{"name": "RESEND_API_KEY", "ok": True}, {"name": "MAIL_FROM", "ok": True}]},
        {"title": "Ödeme (Paddle)", "why": "Hepsi girilince Plus satışa açılır. Deneme anahtarlarıyla yalnızca sen görürsün.",
         "needs": [{"name": "BILLING_PROVIDER = paddle", "ok": chosen == "paddle"},
                   *({"name": "PADDLE_" + name, "ok": on("PADDLE_" + name)} for name in ("API_KEY", "CLIENT_TOKEN", "WEBHOOK_SECRET", "PRICE_PLUS"))]},
        {"title": "Temel ayarlar", "why": "Site bunlarsız düzgün çalışmaz.",
         "needs": [{"name": "DATABASE_URL", "ok": persistent_storage_configured()}, {"name": "PUBLIC_BASE_URL", "ok": on("PUBLIC_BASE_URL")},
                   {"name": "FACEIT_API_KEY", "ok": on("FACEIT_API_KEY")}, {"name": "STEAM_API_KEY", "ok": on("STEAM_API_KEY")}]},
    ]


def numbers() -> dict:
    now = int(time.time())
    one = lambda query, *values: billing.read(query, *values)[0]["n"]
    rows = billing.read("SELECT * FROM billing_subscriptions")
    live = [row for row in rows if row["provider"] != "gift" and billing.valid_until(row) > now]
    return {
        "users": one("SELECT COUNT(*) AS n FROM coach_users"),
        "users_week": one("SELECT COUNT(*) AS n FROM coach_users WHERE created_at>?", now - 7 * billing.DAY),
        "mails": one("SELECT COUNT(*) AS n FROM coach_users WHERE mail_consent_at IS NOT NULL"),
        "plus": len(live), "leaving": sum(bool(row["ends_at"]) for row in live), "unpaid": sum(row["status"] == "past_due" for row in live),
        "gifts": sum(row["provider"] == "gift" and billing.valid_until(row) > now for row in rows),
        "money": billing.read("SELECT currency, SUM(amount-refunded) AS amount, COUNT(*) AS payments FROM billing_payments WHERE paid_at>? GROUP BY currency", now - 30 * billing.DAY),
        "problems": billing.read("SELECT kind, note, received_at FROM billing_events WHERE note<>'' ORDER BY received_at DESC LIMIT 10"),
    }


@router.get("/admin", include_in_schema=False)
async def owner_page():
    return HTMLResponse(page("admin"), headers={"cache-control": "no-store", "x-robots-tag": "noindex"})


@router.get("/api/admin/status")
async def status(request: Request):
    user = await require_admin(request)
    seller = billing.provider()
    return {"setup": setup(), "numbers": await asyncio.to_thread(numbers), "sale": billing.on_sale(),
            "practice": bool(seller and seller.sandbox and billing.open_for(user)), "mail": mail.ready(),
            "clash": billing_paddle.PROVIDER.missing() if billing_paddle.setting("API_KEY") else []}


@router.post("/api/admin/gift")
async def gift(payload: dict, request: Request):
    """Plus for a friend, a tester or a player we owe something."""
    await require_admin(request, mutation=True)
    name, days = str(payload.get("name", "")).strip()[:254], payload.get("days")
    if type(days) is not int or not 1 <= days <= 366:
        raise HTTPException(400, "Gün sayısı 1 ile 366 arasında olmalı.")
    user = await asyncio.to_thread(find_user, **({"steam_id": name} if re.fullmatch(r"\d{17}", name) else {"name": name})) if name else None
    if not user:
        raise HTTPException(404, "Bu isimde bir hesap yok.")
    return {"until": await asyncio.to_thread(billing.gift, user["user_id"], days)}


@router.post("/api/admin/mail-test")
async def mail_test(payload: dict, request: Request):
    """One letter to an address the owner types, to see that sending works."""
    user = await require_admin(request, mutation=True)
    if not await mail.send(email_address(payload.get("to")), "test", "tr", "https://vantap.app", name=user.get("steam_persona_name") or user["username"]):
        raise HTTPException(502, "Mail gönderilemedi. Google betiğinde “Erişimi olanlar” ayarı “Herkes” olmalı ve adresi Render’a eksiksiz yazılmalı.")
    return {"ok": True}
