import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

import lineup_clips as c
from security import forget_counts

ROOT = Path(__file__).resolve().parent.parent


class LineupClips(unittest.TestCase):
    def setUp(self):
        forget_counts()
        c._sent.clear()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        (Path(folder.name) / "demo-1.mp4").write_bytes(b"0123456789")
        (Path(folder.name) / "tour").mkdir()
        (Path(folder.name) / "tour" / "film-1.mp4").write_bytes(b"0123456789")
        swap = patch.object(c, "CLIPS", Path(folder.name))
        swap.start()
        self.addCleanup(swap.stop)
        app = FastAPI()
        app.include_router(c.router)
        self.client = TestClient(app)

    def test_serves_whole_and_partial_clips(self):
        r = self.client.get("/clips/demo-1.mp4")
        self.assertEqual((r.status_code, r.content, r.headers["content-type"]), (200, b"0123456789", "video/mp4"))
        self.assertIn("immutable", r.headers["cache-control"])
        r = self.client.get("/clips/demo-1.mp4", headers={"Range": "bytes=2-4"})
        self.assertEqual((r.status_code, r.content), (206, b"234"))
        self.assertEqual(sum(n for _, n, *_ in c._sent), 13)

    def test_odd_ranges_are_not_charged_wrongly(self):
        for header in ("bytes=-", "bytes=0-0,2-2", "bytes=" + "9" * 5000 + "-", "lines=1-2"):
            self.assertEqual(self.client.get("/clips/demo-1.mp4", headers={"Range": header}).status_code, 416)
        self.assertEqual(len(c._sent), 0)
        whole = self.client.get("/clips/demo-1.mp4", headers={"Range": "bytes=0-0", "If-Range": '"x"'})
        self.assertEqual((len(whole.content), c._sent[-1][1]), (10, 10))
        for mark in ("etag", "last-modified"):  # Going on with the copy the browser has.
            part = self.client.get("/clips/demo-1.mp4", headers={"Range": "bytes=0-1", "If-Range": whole.headers[mark]})
            self.assertEqual((len(part.content), c._sent[-1][1]), (2, 2))

    def test_one_visitor_leaves_videos_for_the_others(self):
        with patch.object(c, "VISITOR_BYTES", 25):
            self.assertEqual([c.within_allowance(10, visitor=who) for who in "aaab"], [True, True, False, True])

    def test_unknown_names_are_refused(self):
        for name in ("demo-2", "demo.1", "%2e%2e%2fmain"):
            self.assertEqual(self.client.get(f"/clips/{name}.mp4").status_code, 404)

    def test_daily_allowance(self):
        with patch.object(c, "DAILY_BYTES", 15):
            self.assertEqual(self.client.get("/clips/demo-1.mp4").status_code, 200)
            self.assertEqual(self.client.get("/clips/demo-1.mp4").status_code, 503)
            with patch.object(c, "DAY", -1):
                self.assertEqual(self.client.get("/clips/demo-1.mp4").status_code, 200)

    def test_films_leave_room_for_clips(self):
        with patch.object(c, "DAILY_BYTES", 30), patch.object(c, "FILM_BYTES", 15):
            self.assertEqual(self.client.get("/tour/film-1.mp4").content, b"0123456789")
            self.assertEqual(self.client.get("/tour/film-1.mp4").status_code, 503)
            self.assertEqual(self.client.get("/clips/demo-1.mp4").status_code, 200)
            self.assertEqual(self.client.get("/clips/demo-1.mp4").status_code, 200)
            self.assertEqual(self.client.get("/clips/demo-1.mp4").status_code, 503)
        self.assertEqual(self.client.get("/tour/demo-1.mp4").status_code, 404)

    def test_every_film_is_there(self):
        times = json.loads((ROOT / "static/tour/times.json").read_text(encoding="utf-8"))
        page = (ROOT / "static/index.html").read_text(encoding="utf-8")
        self.assertEqual(sorted(re.findall(r'data-film="(\w+)"', page)), sorted(times))
        names = {f"{film}-{view}-{lang}" for film in times for view in ("desktop", "phone") for lang in ("tr", "en")}
        self.assertEqual(names, {p.stem for p in (ROOT / "clips/tour").glob("*.mp4")})
        self.assertEqual(names, {p.stem for p in (ROOT / "static/tour").glob("*.webp")})
        for film in times.values():
            for view in ("desktop", "phone"):
                self.assertEqual(len(film[view]), 5)
                self.assertEqual(film[view], sorted(film[view]))

    def test_requested_bytes(self):
        for header, expected in (("", 10), ("bytes=0-1", 2), ("bytes=4-", 6), ("bytes=-3", 3), ("bytes=20-", 0), ("bytes=a", 10)):
            self.assertEqual(c.requested_bytes(header, 10), expected, header)

    def test_catalog_and_files_agree(self):
        rows = {r["id"] for r in json.loads((ROOT / "static/lineup-seed.json").read_text(encoding="utf-8")) if r.get("clip")}
        self.assertEqual(rows, {p.stem for p in (ROOT / "clips").glob("*.mp4")})
        self.assertEqual(rows, {p.stem for p in (ROOT / "static/lineup-posters").glob("*.webp")})


if __name__ == "__main__":
    unittest.main()
