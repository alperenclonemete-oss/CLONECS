"""Turn recorded throws into small web clips and link them to the lineup catalog.

    python tools/prepare_clips.py D:/vantap-video/clips/all D:/vantap-video/plan.json D:/vantap-video/review.json

plan.json names the demo throw each recording shows. A recording is linked only when that throw
starts, aims and lands where the catalog says, so the map and the video can never disagree.
review.json holds the choices made by eye: {"reject": [ids], "throw_only": [ids]}. "throw_only"
drops the landing shot when nothing useful can be seen in it. An optional "early" ({id: seconds})
holds the first picture that long when a recording began late, so the release meets the aim step.
"""
import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_lineups as x

# PREPARED_DIR keeps a new set apart until it has been looked at.
CLIPS = Path(os.environ["PREPARED_DIR"]) / "clips" if os.getenv("PREPARED_DIR") else x.ROOT / "clips"
POSTERS = Path(os.environ["PREPARED_DIR"]) / "lineup-posters" if os.getenv("PREPARED_DIR") else x.ROOT / "static" / "lineup-posters"
AIM, LANDING = 2.6, 4.0  # Seconds: just before the release, and the cut to the landing.
# The recordings are the top 648 rows of a 720 row picture, so players aim at row 360, not at the middle.
AIM_POINT = 640, 360
START_GAP, LANDING_GAP, ANGLE_GAP = 25, 60, 4  # units, units, degrees


def mismatch(row, throw):
    """Why this throw is not the catalog's lineup, or an empty string."""
    if math.dist(throw["position"][:2], row["worldStart"][:2]) > START_GAP:
        return "start"
    if math.dist(throw["target"][:2], row["worldTarget"][:2]) > LANDING_GAP:
        return "landing"
    if max(x.angle_gap(a, b) for a, b in zip(throw["angles"], row["viewAngles"])) > ANGLE_GAP:
        return "aim"
    if bool(throw["jump"]) != bool(row.get("jumpThrow")) or throw["team"] != row["team"]:
        return "technique"
    if x.floor_of(row["map"], throw["target"][2]) != row.get("targetFloor", "upper"):
        return "floor"
    return ""


def crosshair(until=None):
    """Many pros play with a dot of a few pixels that vanishes in the video. Draw a bright one around it."""
    gap, length, width, (cx, cy) = 8, 18, 4, AIM_POINT
    half, when = width // 2, f":enable='lt(t,{until})'" if until else ""
    parts = [(gap, -half, length, width), (-gap - length, -half, length, width), (-half, gap, width, length),
             (-half, -gap - length, width, length), (-half, -half, width, width)]
    return ",".join(f"drawbox=x={cx + a - edge}:y={cy + b - edge}:w={w + 2 * edge}:h={h + 2 * edge}:color={color}:t=fill{when}"
                    for edge, color in ((2, "black@0.9"), (0, "0x2BFF5A")) for a, b, w, h in parts)


def timed(early):
    """Filter that delays the throw by `early` seconds and leaves the landing where it is."""
    if not early:
        return "fps=30"
    return (f"fps=30,split[a][b];[a]trim=end={LANDING - early:.2f},setpts=PTS-STARTPTS,tpad=start_duration={early}:start_mode=clone[a1];"
            f"[b]trim=start={LANDING},setpts=PTS-STARTPTS[b1];[a1][b1]concat=n=2:v=1")


def encode(ffmpeg, source, name, throw_only, early=0):
    clip, poster = CLIPS / f"{name}.mp4", POSTERS / f"{name}.webp"
    if not clip.exists():
        part = clip.with_suffix(".part.mp4")
        cut = ["-t", str(LANDING - .05)] if throw_only else []
        subprocess.run([ffmpeg, "-y", "-v", "error", "-i", str(source), *cut, "-an", "-map_metadata", "-1", "-vf", f"{timed(early)},{crosshair(LANDING - .02)},unsharp=5:5:0.5", "-c:v", "libx264", "-preset", "slower",
                        "-crf", "26", "-pix_fmt", "yuv420p", "-force_key_frames", f"{AIM},{LANDING}", "-threads", "3", "-movflags", "+faststart", str(part)], check=True)
        part.replace(clip)
    if not poster.exists():
        subprocess.run([ffmpeg, "-y", "-v", "error", "-ss", str(AIM - early), "-i", str(source), "-frames:v", "1", "-vf", f"{crosshair()},scale=960:-2", "-c:v", "libwebp", "-quality", "78", str(poster)], check=True)
    return hashlib.sha256(clip.read_bytes()).hexdigest()[:8]


def main():
    options = argparse.ArgumentParser(description="Çekilen atışları site için hazırlar.")
    options.add_argument("recordings", type=Path)
    options.add_argument("plan", type=Path)
    options.add_argument("review", type=Path)
    args = options.parse_args()
    ffmpeg = shutil.which("ffmpeg") or sys.exit("ffmpeg bulunamadı.")
    review = json.loads(args.review.read_text(encoding="utf-8"))
    seed = json.loads(x.SEED.read_text(encoding="utf-8"))
    rows = {row["id"]: row for row in seed}
    throws = {(Path(m["origin"]).name, t["tick"], t["type"]): t for m in x.stored_matches() for t in m["throws"]}
    jobs, refused = [], {}
    for shot in json.loads(args.plan.read_text(encoding="utf-8")):
        source = args.recordings / f"{shot['id']}.mp4"
        if not source.exists():
            continue
        reason = "review" if shot["id"] in review["reject"] else mismatch(rows[shot["id"]], throws[shot["demo"], shot["tick"], shot["type"]])
        if reason:
            refused[shot["id"]] = reason
        else:
            jobs.append((source, shot["id"], shot["id"] in review["throw_only"], review.get("early", {}).get(shot["id"], 0)))
    CLIPS.mkdir(parents=True, exist_ok=True)
    POSTERS.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max(1, (os.cpu_count() or 4) // 4)) as pool:
        versions = list(pool.map(lambda job: encode(ffmpeg, *job), jobs))
    if os.getenv("PREPARED_DIR"):
        size = sum((CLIPS / f"{name}.mp4").stat().st_size for _, name, *_ in jobs)
        print(f"{len(jobs)} klip {CLIPS} klasöründe hazır ({size / 1e6:.0f} MB). Katalog değişmedi.")
        return
    for row in seed:
        row.pop("clip", None)
    for (_, name, *_), version in zip(jobs, versions):
        rows[name]["clip"] = version
    x.SEED.write_text(json.dumps(seed, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    size = sum((CLIPS / f"{name}.mp4").stat().st_size for _, name, *_ in jobs)
    print(f"{len(jobs)} klip bağlandı ({size / 1e6:.0f} MB), {len(refused)} klip elendi: {refused}")


if __name__ == "__main__":
    main()
