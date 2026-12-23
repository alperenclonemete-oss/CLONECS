"""Read each player's crosshair code and viewmodel from match demos.

python -I tools/pro/demo_settings.py out.json "PGL Major Singapore 2026" 2026-12 a-m1.dem a-m2.dem ...
Give the demos oldest first: the last one a player appears in wins. Run once per event and pass the
same out.json again to add to it.
"""
import json
import sys
from pathlib import Path

from demoparser2 import DemoParser

PAWN = "CCSPlayerPawn.m_"
FIELDS = {"x": PAWN + "flViewmodelOffsetX", "y": PAWN + "flViewmodelOffsetY",
          "z": PAWN + "flViewmodelOffsetZ", "fov": PAWN + "flViewmodelFOV"}
LEFT = PAWN + "bLeftHanded"


def main(out, event, month, demos):
    path = Path(out)
    found = json.loads(path.read_text(encoding="utf8")) if path.exists() else {}
    hands = {}
    for demo in demos:
        parser = DemoParser(demo)
        last = int(parser.parse_event("round_end")["tick"].max())
        rows = parser.parse_ticks(["crosshair_code", LEFT, *FIELDS.values()], ticks=[30000, last])
        for row in rows.sort_values("tick").to_dict("records"):
            if not str(row["crosshair_code"]).startswith("CS"):
                continue
            hands.setdefault(row["name"], set()).add(bool(row[LEFT]))
            found[row["name"]] = {"event": event, "month": month, "code": row["crosshair_code"],
                                  **{k: round(float(row[f]), 2) for k, f in FIELDS.items()}}
    for name, seen in hands.items():
        # Players can swap hands mid-round, so only an unchanging hand counts as a setting.
        found[name]["left"] = seen.pop() if len(seen) == 1 else None
    path.write_text(json.dumps(found, indent=1, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf8")
    print(len(found), "players")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
