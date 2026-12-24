"""Letters to players: password reset, address check and subscription notices.

Render's free plan blocks the mail ports, so letters go out through Resend's web address.
Without RESEND_API_KEY and MAIL_FROM nothing is sent and the page hides what needs a letter."""
import html
import logging
import os

import httpx

from security import limiter

log = logging.getLogger("vantap.mail")
ENDPOINT = "https://api.resend.com/emails"
DAILY = 95  # The free plan ends at 100 a day.
PER_ADDRESS = 5  # An hour. Nobody's inbox may be flooded through our forms.

# subject, first line, button, closing line
TEXT = {
    "reset": {
        "tr": ("Parolanı yenile", "{name} hesabın için yeni parola istendi. Yeni parolanı aşağıdaki bağlantıdan belirle. Bağlantı 1 saat geçerli.", "Yeni parola belirle", "Bunu sen istemediysen bir şey yapmana gerek yok, parolan değişmedi."),
        "en": ("Reset your password", "Someone asked for a new password for your account {name}. Choose it with the link below. The link works for 1 hour.", "Choose a new password", "If it wasn’t you, ignore this message. Your password has not changed."),
    },
    "steam": {
        "tr": ("Hesabına Steam ile giriyorsun", "Bu adrese bağlı {name} hesabının parolası yok, çünkü Steam ile açıldı. Giriş yaparken Steam düğmesini kullan.", "vantap’ı aç", "Bunu sen istemediysen bir şey yapmana gerek yok."),
        "en": ("You sign in with Steam", "The account {name} at this address was opened with Steam and has no password. Use the Steam button to sign in.", "Open vantap", "If it wasn’t you, ignore this message."),
    },
    "verify": {
        "tr": ("E-posta adresini onayla", "{name} hesabına bu adres eklendi. Adresin sende olduğunu aşağıdaki bağlantıyla onayla. Bağlantı 3 gün geçerli.", "Adresimi onayla", "Bu hesabı sen açmadıysan bu mesajı sil."),
        "en": ("Confirm your email address", "This address was added to the account {name}. Confirm that it is yours with the link below. The link works for 3 days.", "Confirm my address", "If you didn’t open this account, delete this message."),
    },
    "changed": {
        "tr": ("Parolan değişti", "{name} hesabının parolası az önce değişti ve bütün cihazlardaki oturumlar kapandı.", "vantap’ı aç", "Bunu sen yapmadıysan giriş ekranındaki “Parolamı unuttum” ile hemen yeni parola al."),
        "en": ("Your password changed", "The password of your account {name} has just been changed and every device was signed out.", "Open vantap", "If it wasn’t you, choose a new password right away with “Forgot password” on the sign-in screen."),
    },
    "test": {
        "tr": ("Mail gönderimi çalışıyor", "Bu, {name} için gönderilen deneme mesajı. Oyunculara giden mailler de bu adresten çıkacak.", "vantap’ı aç", "Bir şey yapmana gerek yok."),
        "en": ("Sending mail works", "This is a test message for {name}. Letters to players will come from the same address.", "Open vantap", "There is nothing you need to do."),
    },
    "plus_on": {
        "tr": ("Plus açıldı", "{name}, vantap Plus aboneliğin başladı. Ücret: {price}, her ay yenilenir. İstediğin an Ayarlar’dan iptal edebilirsin, ödediğin dönemin sonuna kadar kullanmaya devam edersin. İlk ödemeni 14 gün içinde geri isteyebilirsin.", "Abonelik, iptal ve iade", "Faturan ödemeyi alan firmadan ayrıca gelir."),
        "en": ("Plus is on", "{name}, your vantap Plus subscription has started. Price: {price}, renewed every month. You can cancel in Settings at any time and keep Plus until the end of the period you paid for. You can ask for your first payment back within 14 days.", "Subscription, cancelling and refunds", "Your invoice comes separately from the company that takes the payment."),
    },
    "plus_off": {
        "tr": ("Aboneliğin iptal edildi", "{name}, vantap Plus aboneliğin iptal edildi. Bir daha ücret alınmayacak. Plus {until} tarihine kadar açık kalır.", "Ayarlar", "Vazgeçersen bu tarihe kadar Ayarlar’dan devam ettirebilirsin."),
        "en": ("Your subscription is cancelled", "{name}, your vantap Plus subscription is cancelled. You will not be charged again. Plus stays on until {until}.", "Settings", "If you change your mind, you can keep it from Settings until that day."),
    },
}


def ready() -> bool:
    return bool(os.getenv("RESEND_API_KEY", "").strip() and os.getenv("MAIL_FROM", "").strip())


def letter(kind: str, lang: str, link: str, **values: str) -> tuple[str, str, str]:
    subject, line, button, closing = TEXT[kind]["tr" if lang == "tr" else "en"]
    line = line.format(**values)
    text = f"{line}\n\n{button}: {link}\n\n{closing}\n\nvantap.app"
    safe = html.escape
    body = (f'<div style="max-width:480px;margin:auto;padding:28px 20px;font:16px/1.6 system-ui,sans-serif;color:#1b1b1c">'
            f'<p style="margin:0 0 20px;font-weight:700;font-size:20px">vantap</p><p style="margin:0 0 22px">{safe(line)}</p>'
            f'<p style="margin:0 0 22px"><a href="{safe(link)}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#161617;color:#f1efe9;text-decoration:none;font-weight:600">{safe(button)}</a></p>'
            f'<p style="margin:0;color:#6a6965;font-size:14px">{safe(closing)}</p></div>')
    return subject, text, body


async def send(to: str | None, kind: str, lang: str, link: str, **values: str) -> bool:
    """Never raises: a letter that fails must not undo what the player just did."""
    if not to or not ready():
        return False
    if limiter.hit(("mail-to", to), PER_ADDRESS, 3600) or limiter.hit(("mail-day",), DAILY, 86400):
        log.warning("Letter %s held back by the sending limit", kind)
        return False
    subject, text, body = letter(kind, lang, link, **values)
    message = {"from": os.environ["MAIL_FROM"].strip(), "to": [to], "subject": subject, "text": text, "html": body}
    reply = os.getenv("CONTACT_EMAIL", "").strip()
    if reply:
        message["reply_to"] = reply
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            answer = await client.post(ENDPOINT, json=message, headers={"Authorization": f"Bearer {os.environ['RESEND_API_KEY'].strip()}"})
    except httpx.HTTPError as exc:
        log.warning("Letter %s failed: %s", kind, exc.__class__.__name__)
        return False
    if answer.status_code >= 300:
        log.warning("Letter %s refused: HTTP %s", kind, answer.status_code)  # The answer may repeat the address.
        return False
    return True
