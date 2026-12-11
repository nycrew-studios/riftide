"""Check merged GLBs: every expected clip present, durations, and pose sanity from the GLB's own skeleton.

    python3 asset_pipeline/cascadeur/check_clips.py web/public/models/actors/knight_heroic.glb [...] [--keep old.json]

For each new clip prints its duration and, at the first / last frame and over the clip, the world height of the hips
and head joints and of the lowest skinned vertex (all vertices, then body only: cloak and hand-slot vertices skipped), in metres.
--keep takes a JSON {glb file name: [clip names]} that must all still be present. Exit 1 on a missing clip.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from gltf_anim import Glb, SkinMesh  # noqa: E402

BODY_ONLY = ("cloak", "handslot")

LAYOUT = HERE.parents[1] / "asset_pipeline/assets/char_swordmaster_ai/source/downed_revive_layout.json"


def check(path: Path, clips: list[dict], keep: list[str]) -> tuple[dict, bool]:
    g = Glb(path)
    names = g.animation_names()
    idx = g.node_index()
    sk = SkinMesh(g)
    body = SkinMesh(g, BODY_ONLY)
    missing = [c["name"] for c in clips if c["name"] not in names] + [n for n in keep if n not in names]
    rep = {"glb": path.name, "animations": len(names), "missing": missing, "clips": {}}
    for c in clips:
        if c["name"] not in names:
            continue
        dur = g.animation_duration(c["name"])
        rows = []
        for t in np.linspace(0, dur, c["frames"] + 1):
            wt, wr = g.world_pose(g.sample_animation(c["name"], float(t)))
            rows.append((wt[idx["hips"]][1], wt[idx["head"]][1], sk.lowest(wt, wr), body.lowest(wt, wr)))
        r = np.array(rows)
        rep["clips"][c["name"]] = {
            "duration_s": round(dur, 3), "expected_s": round(c["frames"] / c["fps"], 3),
            "hips": [round(float(r[0, 0]), 2), round(float(r[-1, 0]), 2), round(float(r[:, 0].min()), 2)],
            "head": [round(float(r[0, 1]), 2), round(float(r[-1, 1]), 2), round(float(r[:, 1].min()), 2)],
            "lowest_vertex_min": round(float(r[:, 2].min()), 3), "lowest_body_min": round(float(r[:, 3].min()), 3),
            "lowest_body_end": round(float(r[-1, 3]), 3)}
    return rep, not missing


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("glbs", nargs="+", type=Path)
    ap.add_argument("--layout", type=Path, default=LAYOUT)
    ap.add_argument("--keep", type=Path, help="JSON {glb name: [clip names that must remain]}")
    a = ap.parse_args(argv)
    clips = json.loads(a.layout.read_text())["clips"]
    keep = json.loads(a.keep.read_text()) if a.keep else {}
    ok = True
    for p in a.glbs:
        rep, good = check(p, clips, keep.get(p.name, []))
        ok &= good
        print(f"== {rep['glb']}: {rep['animations']} animations, missing {rep['missing'] or 'none'}")
        print("   clip                 dur(s) want  hips start/end/min   head start/end/min   lowest all / body / body@end")
        for n, c in rep["clips"].items():
            print(f"   {n:20s} {c['duration_s']:.3f} {c['expected_s']:.3f}  {c['hips']}  {c['head']}  "
                  f"{c['lowest_vertex_min']:+.3f} {c['lowest_body_min']:+.3f} {c['lowest_body_end']:+.3f}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
