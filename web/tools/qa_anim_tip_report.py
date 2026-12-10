"""Compare weapon-tip motion at clip transitions between two qa_anim_filmstrip.mjs captures.

Per rendered frame (one sim tick each) the hero-relative weapon-tip position is
rel = weaponTipPos - heroPos (world axes, so it also contains any facing change). Reported:
  d   = |rel[i] - rel[i-1]|                frame-to-frame tip displacement (m)
  dd  = |rel[i+1] - 2 rel[i] + rel[i-1]|   frame-to-frame change of tip velocity (m), a one-frame
                                           spike here is what the eye reads as a "pop"
A transition is the first rendered frame after the hero's move name changed:
  start = locomotion/idle -> move, combo = move -> move, end = move -> locomotion/idle.

Usage: python tools/qa_anim_tip_report.py --before before_num --after after [--json out.json]
"""

from __future__ import annotations

import argparse
import json
import math
import os

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "qa-screenshots", "anim_frames"))


def load(tag: str) -> dict[str, list[dict]]:
    out = {}
    base = os.path.join(ROOT, tag)
    for seq_id in sorted(os.listdir(base)):
        p = os.path.join(base, seq_id, "timeline.json")
        if os.path.isfile(p):
            with open(p, encoding="utf-8") as f:
                out[seq_id] = json.load(f)["rows"]
    return out


def analyse(rows: list[dict]) -> dict:
    # Prefer the GLB weapon-hand bone exposed by ?animqa=1; the telemetry weaponTipPos only follows
    # the GLB on the League pack (KayKit / Base rigs report the primitive fallback rig there).
    def src(r: dict):
        return r.get("hand") or r.get("tip")

    rel = [(src(r)["x"] - r["x"], src(r)["y"] - r["y"], src(r)["z"] - r["z"]) if src(r) else None for r in rows]
    n = len(rows)
    d = [0.0] * n
    dd = [0.0] * n
    for i in range(1, n):
        if rel[i] and rel[i - 1]:
            d[i] = math.dist(rel[i], rel[i - 1])
    for i in range(1, n - 1):
        if rel[i - 1] and rel[i] and rel[i + 1]:
            dd[i] = math.sqrt(sum((rel[i + 1][k] - 2 * rel[i][k] + rel[i - 1][k]) ** 2 for k in range(3)))
    trans = []
    for i in range(1, n):
        a, b = rows[i - 1]["move"], rows[i]["move"]
        if a != b:
            kind = "start" if not a else ("end" if not b else "combo")
            # dd[i-1] is the velocity change INTO the transition frame, dd[i] the one right after it.
            trans.append({
                "tick": rows[i]["tick"], "kind": kind, "from": a or "-", "to": b or "-",
                "d": d[i], "dd": max(dd[i - 1], dd[i] if i < n - 1 else 0.0),
            })
    ws = [abs(r["weightSum"] - 1.0) for r in rows if r.get("weightSum") is not None]
    return {"d": d, "dd": dd, "trans": trans, "maxD": max(d), "maxDD": max(dd), "maxWeightErr": max(ws, default=0.0),
            "maxBlended": max((r.get("blended") or 1 for r in rows), default=1)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--before", required=True)
    ap.add_argument("--after", required=True)
    ap.add_argument("--json", default="")
    ap.add_argument("--verbose", action="store_true", help="list every transition")
    a = ap.parse_args()
    before, after = load(a.before), load(a.after)
    agg: dict[str, dict[str, list[float]]] = {}
    out_rows = []
    weight_err = 0.0
    max_blended = 1
    src_bones: set[str] = set()
    print(f"{'sequence':34s} {'transitions':>11s} | {'max d @transition (m)':>24s} | {'max dd @transition (m)':>24s} | {'max d whole seq':>18s}")
    print(f"{'':34s} {'':>11s} | {'before':>11s} {'after':>12s} | {'before':>11s} {'after':>12s} | {'before':>8s} {'after':>9s}")
    for seq_id, rows_b in before.items():
        if seq_id not in after:
            continue
        b, c = analyse(rows_b), analyse(after[seq_id])
        if len(b["trans"]) != len(c["trans"]) or any(x["tick"] != y["tick"] or x["to"] != y["to"] for x, y in zip(b["trans"], c["trans"])):
            print(f"{seq_id:34s} sim timeline differs between captures (not comparable)")
            continue
        weight_err = max(weight_err, c["maxWeightErr"])
        max_blended = max(max_blended, c["maxBlended"])
        src_bones.update(r.get("handBone") or "telemetry weaponTipPos" for r in after[seq_id][:1])
        mdb = max((t["d"] for t in b["trans"]), default=0.0)
        mdc = max((t["d"] for t in c["trans"]), default=0.0)
        mddb = max((t["dd"] for t in b["trans"]), default=0.0)
        mddc = max((t["dd"] for t in c["trans"]), default=0.0)
        print(
            f"{seq_id:34s} {len(b['trans']):11d} | {mdb:11.3f} {mdc:12.3f} | {mddb:11.3f} {mddc:12.3f} | {b['maxD']:8.3f} {c['maxD']:9.3f}"
        )
        for tb, tc in zip(b["trans"], c["trans"]):
            pack = seq_id.split("_")[0]
            for key in (f"{pack}:{tb['kind']}", f"all:{tb['kind']}", "all:any"):
                e = agg.setdefault(key, {"db": [], "dc": [], "ddb": [], "ddc": []})
                e["db"].append(tb["d"])
                e["dc"].append(tc["d"])
                e["ddb"].append(tb["dd"])
                e["ddc"].append(tc["dd"])
            if a.verbose:
                print(
                    f"    t{tb['tick']:<4d} {tb['kind']:5s} {tb['from']:>16s} -> {tb['to']:<16s} d {tb['d']:.3f} -> {tc['d']:.3f}   dd {tb['dd']:.3f} -> {tc['dd']:.3f}"
                )
        out_rows.append({"id": seq_id, "before": b["trans"], "after": c["trans"], "maxD": [b["maxD"], c["maxD"]]})

    print()
    print(f"{'transition class':18s} {'n':>4s} | {'d max before':>12s} {'d max after':>12s} {'d mean before':>13s} {'d mean after':>12s} | {'dd max before':>13s} {'dd max after':>12s} {'dd mean before':>14s} {'dd mean after':>13s}")
    for key in sorted(agg):
        e = agg[key]
        k = len(e["db"])
        print(
            f"{key:18s} {k:4d} | {max(e['db']):12.3f} {max(e['dc']):12.3f} {sum(e['db']) / k:13.3f} {sum(e['dc']) / k:12.3f} | "
            f"{max(e['ddb']):13.3f} {max(e['ddc']):12.3f} {sum(e['ddb']) / k:14.3f} {sum(e['ddc']) / k:13.3f}"
        )
    print()
    print(f"position source(s): {', '.join(sorted(src_bones))}")
    print(f"[{a.after}] max |sum of blend weights - 1| over every rendered frame: {weight_err:.2e}; most actions blended at once: {max_blended}")
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump({"sequences": out_rows, "aggregate": {k: {m: [max(v), sum(v) / len(v)] for m, v in e.items()} for k, e in agg.items()}}, f, indent=1)
        print(f"wrote {a.json}")


if __name__ == "__main__":
    main()
