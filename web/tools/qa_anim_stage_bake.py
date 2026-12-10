"""QA helper: run the Base hero clip bake on COPIES of the hero GLBs (never the live assets).

Lets the clip authoring be iterated and measured (qa_anim_clip_smoothness.py --dir <stage>
--markers <stage>/markers.json) without making the running dev server reload the models.

Usage: python tools/qa_anim_stage_bake.py [--src public/models/actors] [--out qa-screenshots/anim_stage]
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(__file__))
import rebuild_base_hero_rigs_and_anims as bake  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=bake.ACTORS_DIR)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "qa-screenshots", "anim_stage"))
    a = ap.parse_args()
    out = os.path.normpath(a.out)
    os.makedirs(out, exist_ok=True)
    for name, fn in (
        ("knight_heroic.glb", bake.upgrade_knight),
        ("ranger_heroic.glb", bake.upgrade_ranger),
        ("mage_heroic.glb", bake.upgrade_mage),
    ):
        dst = os.path.join(out, name)
        shutil.copyfile(os.path.join(a.src, name), dst)
        before = os.path.getsize(dst)
        fn(dst)
        print(f"     {name}: {before} -> {os.path.getsize(dst)} bytes")
    with open(os.path.join(out, "markers.json"), "w", encoding="utf-8") as f:
        json.dump({"clips": bake.CLIP_MARKERS}, f, indent=2)
    print(f"staged bake + markers.json -> {out}")


if __name__ == "__main__":
    main()
