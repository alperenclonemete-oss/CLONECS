import asyncio
import json
import unittest
from pathlib import Path

import main

CATALOG = (Path(main.__file__).parent / "static" / "i18n-extra.js").read_text(encoding="utf-8")


def report(wins, losses, lifetime):
    matches = [{"won": True, "map": "Mirage"}] * wins + [{"won": False, "map": "Mirage"}] * losses
    return asyncio.run(main.coach_report({"matches": matches, "stats": {"lifetime": lifetime}}))


class CoachReportTests(unittest.TestCase):
    def test_every_note_has_a_translation(self):
        low = {"Win Rate %": "40", "ADR": "50", "K/D Ratio": "0.7", "Headshots %": "30"}
        high = {"Win Rate %": "60", "ADR": "90", "K/D Ratio": "1.4", "Headshots %": "55"}
        seen = set()
        for wins, losses, lifetime in [(1, 1, {}), (2, 8, low), (8, 2, high), (5, 5, {}), (0, 0, {})]:
            data = report(wins, losses, lifetime)
            seen.add(data["confidence_note"])
            for note in data["recommendations"]:
                seen.update({note["title"], note["body"]} - {"Mirage", ""})
        self.assertGreater(len(seen), 20)
        for text in seen:
            self.assertIn(json.dumps(text, ensure_ascii=False) + ":", CATALOG)

    def test_numbers_stay_out_of_the_sentences(self):
        notes = report(2, 8, {"ADR": "50"})["recommendations"]
        self.assertIn(("Son maçların kötü gidiyor", "2 / 10"), [(n["title"], n["stat"]) for n in notes])
        self.assertIn(("ADR’ın düşük", "50.0"), [(n["title"], n["stat"]) for n in notes])


if __name__ == "__main__":
    unittest.main()
