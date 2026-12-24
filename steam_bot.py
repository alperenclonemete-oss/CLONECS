"""Run one bot process: python steam_bot.py. It stays off unless STEAM_BOT_ENABLED=1."""
import json
import os
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path
from dotenv import load_dotenv
ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env.bot")
from account_store import init_database
from match_tracking import init_tracking
import match_notices as notices


class Bridge:
    """Moves jobs between the database and the chat process."""

    def __init__(self, write):
        self.write, self.jobs, self.next_id, self.ready = write, {}, 1, False

    def tick(self):
        self.write({"allow": notices.allowed()})
        if self.ready and not self.jobs:
            for job in notices.claim():
                self.jobs[self.next_id] = job
                self.write({"send": self.next_id, "to": job["to"], "text": job["text"]})
                self.next_id += 1

    def receive(self, event):
        if event.get("ready"):
            self.ready = True
        elif "friends" in event:
            notices.set_friends([str(steam_id) for steam_id in event["friends"]])
        elif "friend" in event:
            notices.set_friend(str(event["friend"]), bool(event.get("on")))
        elif "said" in event:
            goodbye = notices.stop_by_reply(str(event["said"]), str(event.get("text", "")))
            if goodbye:
                self.write({"farewell": str(event["said"]), "text": goodbye})
        elif "sent" in event or "failed" in event:
            job = self.jobs.pop(event.get("sent", event.get("failed")), None)
            if job:
                notices.settle(job["user_id"], job["code"], "sent" in event)
                print("Notice: " + ("sent" if "sent" in event else "retry"), flush=True)


def run():
    # The chat process gets the Steam token only, never the database address.
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "SYSTEMROOT", "HOME", "TEMP", "TMP", "APPDATA", "USERPROFILE", "STEAM_BOT_REFRESH_TOKEN")}
    node = subprocess.Popen([os.getenv("NODE_BINARY", "node"), str(ROOT / "worker" / "steam-bot.cjs")], env=env,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
    events = queue.Queue()
    threading.Thread(target=lambda: [events.put(line) for line in node.stdout], daemon=True).start()

    def write(data):
        node.stdin.write(json.dumps(data, ensure_ascii=False) + "\n")
        node.stdin.flush()

    bridge, due = Bridge(write), 0
    try:
        while node.poll() is None:
            if time.monotonic() >= due:
                bridge.tick()
                due = time.monotonic() + 20
            try:
                bridge.receive(json.loads(events.get(timeout=1)))
            except queue.Empty:
                pass
            except ValueError:
                print("Bot sent an unreadable line.", flush=True)
    finally:
        if node.poll() is None:
            node.stdin.close()
            try:
                node.wait(timeout=10)
            except subprocess.TimeoutExpired:
                node.kill()  # Two chat processes on one account would fight.
                node.wait()


if __name__ == "__main__":
    if os.getenv("STEAM_BOT_ENABLED") != "1" or not notices.bot_id() or not os.getenv("STEAM_BOT_REFRESH_TOKEN"):
        sys.exit("Steam bot is off. STEAM_BOT_ENABLED=1, STEAM_BOT_ID and STEAM_BOT_REFRESH_TOKEN are needed.")
    init_database()
    init_tracking()
    notices.init_notices()
    while True:
        try:
            run()
        except Exception as exc:
            print("Steam bot stopped: " + type(exc).__name__, flush=True)
        time.sleep(300)  # Steam locks out accounts that reconnect too fast.
