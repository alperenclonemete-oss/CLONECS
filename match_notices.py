"""Opt-in Steam messages after an analysed match. Off until STEAM_BOT_ID is set."""
import json
import os
import re
import time
from account_store import connection, db_cursor, prepare_database, protect_tables, run_all
from match_tracking import sql

SITE = "https://vantap.app/#/steam"
DAY = 86400
MAPS = {"de_dust2": "Dust2"}
STOP = {"dur", "stop", "стоп", "stopp", "alto", "arrête", "arrete", "parar", "停止", "रोकें", "توقف"}
# map, kills, deaths, adr, hs / untraded, deaths / link / stop word
TEXT = {
    "tr": ("{map} maçın analiz edildi.", "{k} kill, {d} ölüm", "HS %{hs}", "{d} ölümünün {u} tanesi trade’lenmedi.", "Detaylar: ", "Mesaj istemiyorsan DUR yaz.", "Tamam, artık yazmayacağım. Ayarlar’dan tekrar açabilirsin."),
    "en": ("Your {map} match is analysed.", "Kills {k}, deaths {d}", "HS {hs}%", "Deaths not traded: {u} of {d}.", "Details: ", "Reply STOP to end these messages.", "Done, no more messages. You can turn them back on in Settings."),
    "ru": ("Твой матч на {map} разобран.", "Убийства: {k}, смерти: {d}", "HS {hs}%", "Смерти без размена: {u} из {d}.", "Подробнее: ", "Чтобы не получать сообщения, напиши СТОП.", "Готово, больше не пишу. Включить снова можно в настройках."),
    "de": ("Dein Match auf {map} ist analysiert.", "Kills {k}, Tode {d}", "HS {hs}%", "Nicht getradete Tode: {u} von {d}.", "Details: ", "Keine Nachrichten mehr? Schreib STOPP.", "Alles klar, keine Nachrichten mehr. In den Einstellungen kannst du sie wieder einschalten."),
    "es": ("Tu partida en {map} está analizada.", "Kills {k}, muertes {d}", "HS {hs}%", "Muertes sin tradear: {u} de {d}.", "Detalles: ", "Escribe ALTO para no recibir más mensajes.", "Listo, no te escribo más. Puedes activarlo de nuevo en Ajustes."),
    "fr": ("Ton match sur {map} est analysé.", "Kills {k}, morts {d}", "HS {hs} %", "Morts non tradées : {u} sur {d}.", "Détails : ", "Réponds STOP pour ne plus recevoir de messages.", "C’est fait, plus de messages. Tu peux les réactiver dans les réglages."),
    "pt": ("Sua partida na {map} foi analisada.", "Kills {k}, mortes {d}", "HS {hs}%", "Mortes sem trade: {u} de {d}.", "Detalhes: ", "Responda PARAR para não receber mais mensagens.", "Pronto, não escrevo mais. Você pode ligar de novo nas configurações."),
    "zh": ("你的 {map} 比赛已分析完。", "{k} 杀 {d} 死", "爆头率 {hs}%", "{d} 次死亡中有 {u} 次没被队友补枪。", "详情：", "不想再收到消息，回复“停止”。", "好的，不会再发消息。可以在设置里重新打开。"),
    "hi": ("आपके {map} मैच का विश्लेषण हो गया।", "किल {k}, डेथ {d}", "HS {hs}%", "बिना ट्रेड की डेथ: {d} में से {u}।", "पूरा देखें: ", "मैसेज बंद करने के लिए STOP लिखें।", "ठीक है, अब मैसेज नहीं आएंगे। सेटिंग्स से फिर चालू कर सकते हैं।"),
    "ar": ("تم تحليل مباراتك على {map}.", "القتل: {k}، الموت: {d}", "HS {hs}%", "موت بلا تريد: {u} من {d}.", "التفاصيل: ", "أرسل STOP لإيقاف الرسائل.", "تم، لن أرسل رسائل أخرى. يمكنك تشغيلها من الإعدادات."),
}


def bot_id():
    value = os.getenv("STEAM_BOT_ID", "").strip()
    return value if re.fullmatch(r"7656119\d{10}", value) else ""


def notice_tables(cur):
    run_all(cur, ["""CREATE TABLE IF NOT EXISTS match_notice_settings (
            user_id TEXT PRIMARY KEY REFERENCES coach_users(user_id) ON DELETE CASCADE,
            steam_id TEXT NOT NULL UNIQUE, lang TEXT NOT NULL, since BIGINT NOT NULL,
            friend INTEGER NOT NULL DEFAULT 0)""",
        """CREATE TABLE IF NOT EXISTS match_notices (
            user_id TEXT NOT NULL REFERENCES coach_users(user_id) ON DELETE CASCADE,
            share_code TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
            retry_at BIGINT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL,
            PRIMARY KEY(user_id, share_code))"""])
    protect_tables(cur, "match_notice_settings", "match_notices")


def init_notices():
    prepare_database(notice_tables)


def notice_state(user_id, steam_id):
    bot = bot_id()
    if not bot:
        return {"available": False}
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("SELECT friend FROM match_notice_settings WHERE user_id=? AND steam_id=?"), (user_id, steam_id))
        row = cur.fetchone()
    return {"available": True, "on": bool(row), "friend": bool(row and row["friend"]),
            "bot": f"https://steamcommunity.com/profiles/{bot}"}


def turn_on(user_id, steam_id, lang):
    if not bot_id():
        raise ValueError("Steam mesajları şu an kapalı.")
    lang = lang if lang in TEXT else "en"
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("DELETE FROM match_notice_settings WHERE steam_id=? AND user_id<>?"), (steam_id, user_id))
        cur.execute(sql("""INSERT INTO match_notice_settings(user_id,steam_id,lang,since,friend) VALUES(?,?,?,?,0)
            ON CONFLICT(user_id) DO UPDATE SET lang=excluded.lang,
            friend=CASE WHEN match_notice_settings.steam_id=excluded.steam_id THEN match_notice_settings.friend ELSE 0 END,
            steam_id=excluded.steam_id"""), (user_id, steam_id, lang, int(time.time())))


def turn_off(user_id):
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("DELETE FROM match_notice_settings WHERE user_id=?"), (user_id,))


# ---- used by steam_bot.py only ----
def allowed():
    """Steam IDs that asked for messages. A changed Steam link no longer counts."""
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute("""SELECT s.steam_id FROM match_notice_settings s
            JOIN coach_users u ON u.user_id=s.user_id AND u.steam_id=s.steam_id""")
        return sorted(row["steam_id"] for row in cur.fetchall())


def set_friend(steam_id, value):
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("UPDATE match_notice_settings SET friend=? WHERE steam_id=?"), (int(value), steam_id))


def set_friends(steam_ids):
    """The whole friend list after signing in. Someone may have removed the bot while it was offline."""
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute("UPDATE match_notice_settings SET friend=0")
        for steam_id in steam_ids:
            cur.execute(sql("UPDATE match_notice_settings SET friend=1 WHERE steam_id=?"), (steam_id,))


def stop_by_reply(steam_id, text):
    """Return the goodbye text when the message is a stop word, otherwise None."""
    if re.sub(r"[^\w]", "", text or "", flags=re.UNICODE).casefold() not in {
            re.sub(r"[^\w]", "", word, flags=re.UNICODE).casefold() for word in STOP}:
        return None
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("SELECT lang FROM match_notice_settings WHERE steam_id=?"), (steam_id,))
        row = cur.fetchone()
        cur.execute(sql("DELETE FROM match_notice_settings WHERE steam_id=?"), (steam_id,))
    return TEXT[row["lang"]][6] if row else None


def count(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value < 100000


def message(result, lang, first=False):
    intro, score, hs, untraded, link, stop, _ = TEXT.get(lang, TEXT["en"])
    raw = str(result.get("map") or "")
    # The map name comes from a demo file, so only plain names reach the message.
    name = MAPS.get(raw, raw.split("_", 1)[-1].replace("_", " ").title()) if re.fullmatch(r"[a-z]{2}_[a-z0-9_]{2,24}", raw) else "CS2"
    lines = [intro.format(map=name)]
    if count(result.get("kills")) and count(result.get("deaths")):
        parts = [score.format(k=round(result["kills"]), d=round(result["deaths"]))]
        if count(result.get("adr")):
            parts.append(f"ADR {round(result['adr'])}")
        if count(result.get("hs_percent")):
            parts.append(hs.format(hs=round(result["hs_percent"])))
        lines.append(", ".join(parts))
    review = result.get("mistakes") or {}
    deaths, traded = review.get("eligible_deaths"), review.get("traded_deaths")
    if review.get("status") == "available" and count(deaths) and count(traded) and deaths > traded:
        lines.append(untraded.format(u=round(deaths - traded), d=round(deaths)))
    lines.append(link + SITE)
    if first:
        lines.append(stop)
    return "\n".join(lines)


def claim(limit=5):
    """Take finished matches that still need a message. One row is only ever taken once at a time."""
    now, taken = int(time.time()), []
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("""SELECT m.user_id,m.share_code,m.steam_id,m.result_json,s.lang,n.attempts,
              (SELECT COUNT(*) FROM match_notices x WHERE x.user_id=m.user_id AND x.status='sent') AS earlier
            FROM cs2_matches m
            JOIN match_notice_settings s ON s.user_id=m.user_id AND s.steam_id=m.steam_id AND s.friend=1
            JOIN coach_users u ON u.user_id=m.user_id AND u.steam_id=m.steam_id
            LEFT JOIN match_notices n ON n.user_id=m.user_id AND n.share_code=m.share_code
            WHERE m.status='complete' AND m.result_json IS NOT NULL AND m.created_at>=s.since AND m.created_at>=?
              AND (n.status IS NULL OR (n.status IN ('sending','retry') AND n.retry_at<=? AND n.attempts<3))
            ORDER BY m.created_at LIMIT ?"""), (now - DAY, now, limit))
        for row in [dict(r) for r in cur.fetchall()]:
            cur.execute(sql("""INSERT INTO match_notices(user_id,share_code,status,attempts,retry_at,created_at)
                VALUES(?,?,'sending',1,?,?) ON CONFLICT(user_id,share_code) DO UPDATE
                SET status='sending',attempts=match_notices.attempts+1,retry_at=excluded.retry_at
                WHERE match_notices.attempts=? AND match_notices.status<>'sent'"""),
                (row["user_id"], row["share_code"], now + 600, now, row["attempts"] or 0))
            if cur.rowcount == 1:
                taken.append({"user_id": row["user_id"], "code": row["share_code"], "to": row["steam_id"],
                              "text": message(json.loads(row["result_json"]), row["lang"], not row["earlier"])})
    return taken


def settle(user_id, code, sent):
    with connection() as conn, db_cursor(conn) as cur:
        cur.execute(sql("UPDATE match_notices SET status=?,retry_at=? WHERE user_id=? AND share_code=? AND status='sending'"),
                    ("sent" if sent else "retry", int(time.time()) + 600, user_id, code))
