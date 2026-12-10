"""Composite the frames captured by qa_anim_filmstrip.mjs into contact-sheet PNGs.

One sheet per sequence (or several sequences stacked into one sheet with --stack). Each cell is
labelled `t<tick> <move>:<frame>` and framed by sim phase:
  grey = no move (locomotion / idle)   amber = startup   red = ACTIVE frames   blue = recovery
A white bar on the left edge marks the first captured frame after the move changed (transition).

Usage:
  python tools/qa_anim_contact_sheet.py --tag after                      # every sequence of the tag
  python tools/qa_anim_contact_sheet.py --tag after --only base_player   # filter by id substring
  python tools/qa_anim_contact_sheet.py --tag after --stack base_player_skills base_player_skill_heavy base_player_skill_q ...
"""

from __future__ import annotations

import argparse
import json
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "qa-screenshots"))
CELL = 200
LABEL_H = 15
COLS = 9
PHASE = {"none": (110, 110, 110), "startup": (235, 170, 40), "active": (240, 50, 50), "recovery": (70, 130, 240)}


def phase_of(r: dict) -> str:
    if not r["move"]:
        return "none"
    if r["aS"] > 0 and r["aE"] >= r["aS"]:
        if r["frame"] < r["aS"]:
            return "startup"
        if r["frame"] <= r["aE"]:
            return "active"
    return "recovery"


def brighten(img: Image.Image) -> Image.Image:
    # The dungeon is dark: lift the mid-tones so the pose reads in a small cell.
    lut = [min(255, int(255.0 * ((i / 255.0) ** 0.62))) for i in range(256)]
    return img.point(lut * len(img.getbands()))


def build_strip(frames_dir: str, title: str, font: ImageFont.ImageFont, first: int = 0, count: int = 10**9) -> Image.Image:
    with open(os.path.join(frames_dir, "timeline.json"), encoding="utf-8") as f:
        tl = json.load(f)
    rows = tl["rows"]
    all_shots = [(i, r) for i, r in enumerate(rows) if r.get("shot")]
    shots = all_shots[first : first + count]
    n_rows = (len(shots) + COLS - 1) // COLS
    sheet = Image.new("RGB", (COLS * CELL, 20 + n_rows * (CELL + LABEL_H)), (16, 16, 20))
    draw = ImageDraw.Draw(sheet)
    draw.text((6, 4), title, fill=(255, 255, 255), font=font)
    prev_move = all_shots[first - 1][1]["move"] if first > 0 else None
    for n, (i, r) in enumerate(shots):
        cx = (n % COLS) * CELL
        cy = 20 + (n // COLS) * (CELL + LABEL_H)
        img = brighten(Image.open(os.path.join(frames_dir, r["shot"])).convert("RGB")).resize((CELL, CELL), Image.LANCZOS)
        sheet.paste(img, (cx, cy))
        col = PHASE[phase_of(r)]
        draw.rectangle([cx, cy, cx + CELL - 1, cy + CELL - 1], outline=col, width=3)
        # Transition marker: the move changed since the previously captured frame.
        changed = prev_move is not None and any(rows[k]["move"] != prev_move for k in range(max(0, i - 1), i + 1))
        if changed:
            draw.rectangle([cx, cy, cx + 7, cy + CELL - 1], fill=(255, 255, 255))
        prev_move = r["move"]
        label = f"t{r['tick']} {r['move'] or '-'}" + (f":{r['frame']}/{r['dur']}" if r["move"] else f" v{r['walk']:.1f}")
        draw.rectangle([cx, cy + CELL, cx + CELL - 1, cy + CELL + LABEL_H - 1], fill=(0, 0, 0))
        draw.text((cx + 3, cy + CELL + 1), label, fill=col, font=font)
    return sheet


def main() -> None:
    global COLS, CELL
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", required=True)
    ap.add_argument("--only", default="")
    ap.add_argument("--cols", type=int, default=COLS)
    ap.add_argument("--cell", type=int, default=CELL)
    ap.add_argument("--page-rows", type=int, default=0, help="split each sequence into pages of this many rows (zoomed review pages)")
    ap.add_argument("--stack", nargs="+", metavar=("OUT_NAME", "SEQ_ID"), help="stack several sequences into one sheet")
    a = ap.parse_args()
    COLS, CELL = a.cols, a.cell
    frames_root = os.path.join(ROOT, "anim_frames", a.tag)
    try:
        font = ImageFont.truetype("arial.ttf", 12)
    except OSError:
        font = ImageFont.load_default()

    if a.stack:
        out_name, ids = a.stack[0], a.stack[1:]
        strips = [build_strip(os.path.join(frames_root, i), f"[{a.tag}] {i}", font) for i in ids]
        sheet = Image.new("RGB", (max(s.width for s in strips), sum(s.height for s in strips)), (16, 16, 20))
        y = 0
        for s in strips:
            sheet.paste(s, (0, y))
            y += s.height
        out = os.path.join(ROOT, f"anim_{a.tag}_{out_name}.png")
        sheet.save(out)
        print(f"{out}  {sheet.width}x{sheet.height}")
        return

    for seq_id in sorted(os.listdir(frames_root)):
        d = os.path.join(frames_root, seq_id)
        if not os.path.isfile(os.path.join(d, "timeline.json")) or a.only not in seq_id:
            continue
        if not any(n.endswith(".png") for n in os.listdir(d)):
            continue
        title = f"[{a.tag}] {seq_id}   (grey = no move, amber = startup, red = ACTIVE, blue = recovery, white bar = move changed)"
        if a.page_rows > 0:
            with open(os.path.join(d, "timeline.json"), encoding="utf-8") as f:
                n_shots = sum(1 for r in json.load(f)["rows"] if r.get("shot"))
            per_page = a.page_rows * COLS
            os.makedirs(os.path.join(ROOT, "anim_review"), exist_ok=True)
            for page, first in enumerate(range(0, n_shots, per_page)):
                sheet = build_strip(d, f"[{a.tag}] {seq_id} p{page + 1}", font, first, per_page)
                out = os.path.join(ROOT, "anim_review", f"{a.tag}_{seq_id}_p{page + 1}.png")
                sheet.save(out)
                print(f"{out}  {sheet.width}x{sheet.height}")
            continue
        sheet = build_strip(d, title, font)
        out = os.path.join(ROOT, f"anim_{a.tag}_{seq_id}.png")
        sheet.save(out)
        print(f"{out}  {sheet.width}x{sheet.height}")


if __name__ == "__main__":
    main()
