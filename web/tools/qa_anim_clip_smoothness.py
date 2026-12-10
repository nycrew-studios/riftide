"""Numeric smoothness check for the baked Base_* hero clips (read-only on the GLBs).

Every clip is resampled at 60 Hz exactly like the runtime plays it (slerp / lerp between baked
keys), then per bone:  omega = log(q_k^-1 q_k+1) * 60,  alpha = d(omega) * 60,  jerk = d(alpha) * 60.

Reported per clip (max over all bones unless noted):
  maxW / maxA / maxJ   peak angular speed (rad/s), acceleration (rad/s^2), jerk (rad/s^3)
  rmsJ                 RMS angular jerk over all bones and samples
  frozen               pairs of consecutive BAKED frames in which the whole skeleton is identical
  minBodyW             slowest whole-body moment strictly inside the clip (max bone speed at that
                       sample, as % of the clip's peak) -> ~0 means a full stop-and-go stop
  handPeak             normalized time of the peak world speed of the weapon hand (FK)

Usage:
  python tools/qa_anim_clip_smoothness.py --dir qa-screenshots/anim_before_glb --json qa-screenshots/anim_smooth_before.json
  python tools/qa_anim_clip_smoothness.py --json qa-screenshots/anim_smooth_after.json --assert-fluid
  python tools/qa_anim_clip_smoothness.py --compare qa-screenshots/anim_smooth_before.json qa-screenshots/anim_smooth_after.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from rebuild_base_hero_rigs_and_anims import ACTORS_DIR, GlbRigDoc  # noqa: E402

HEROES = ["knight_heroic.glb", "ranger_heroic.glb", "mage_heroic.glb"]
MARKERS_JSON = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "src", "actors", "baseClipMarkers.json"))
RATE = 60.0


def q_mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ax, ay, az, aw = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    bx, by, bz, bw = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    return np.stack(
        [
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        ],
        axis=-1,
    )


def q_conj(q: np.ndarray) -> np.ndarray:
    return q * np.array([-1.0, -1.0, -1.0, 1.0])


def q_log(q: np.ndarray) -> np.ndarray:
    """Rotation vector (axis * angle) of unit quaternions, shortest arc."""
    q = np.where(q[..., 3:4] < 0.0, -q, q)
    v = q[..., :3]
    s = np.linalg.norm(v, axis=-1, keepdims=True)
    ang = 2.0 * np.arctan2(s, q[..., 3:4])
    return np.where(s > 1e-9, v / np.maximum(s, 1e-12) * ang, 2.0 * v)


def q_rot(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    qv = np.concatenate([v, np.zeros(v.shape[:-1] + (1,))], axis=-1)
    return q_mul(q_mul(q, qv), q_conj(q))[..., :3]


def slerp_sample(times: np.ndarray, vals: np.ndarray, ts: np.ndarray) -> np.ndarray:
    """Runtime-equivalent sampling of a LINEAR quaternion track at times ts."""
    vals = vals.astype(np.float64)
    vals /= np.linalg.norm(vals, axis=1, keepdims=True)
    for i in range(1, len(vals)):
        if np.dot(vals[i], vals[i - 1]) < 0.0:
            vals[i] = -vals[i]
    idx = np.clip(np.searchsorted(times, ts, side="right") - 1, 0, len(times) - 2)
    t0, t1 = times[idx], times[idx + 1]
    u = np.clip((ts - t0) / np.maximum(1e-9, t1 - t0), 0.0, 1.0)[:, None]
    q0, q1 = vals[idx], vals[idx + 1]
    d = np.sum(q0 * q1, axis=1, keepdims=True)
    theta = np.arccos(np.clip(d, -1.0, 1.0))
    st = np.sin(theta)
    lin = st < 1e-5
    w0 = np.where(lin, 1.0 - u, np.sin((1.0 - u) * theta) / np.where(lin, 1.0, st))
    w1 = np.where(lin, u, np.sin(u * theta) / np.where(lin, 1.0, st))
    out = w0 * q0 + w1 * q1
    return out / np.linalg.norm(out, axis=1, keepdims=True)


def lerp_sample(times: np.ndarray, vals: np.ndarray, ts: np.ndarray) -> np.ndarray:
    return np.stack([np.interp(ts, times, vals[:, c]) for c in range(vals.shape[1])], axis=1)


STRIKE_WINDOW = 0.10  # +/- normalized clip time around the strike marker
ARM_CHAIN = ("clavicle.r", "upperarm.r", "lowerarm.r")


def analyse_clip(doc: GlbRigDoc, name: str, weapon_hand: str, marker: dict | None = None) -> dict:
    anim = doc.anims_by_name[name]
    nodes = doc.json["nodes"]
    rot: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    trn: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    dur = 0.0
    for ch in anim["channels"]:
        bone = nodes[ch["target"]["node"]].get("name", "")
        samp = anim["samplers"][ch["sampler"]]
        times = doc.read_accessor(samp["input"]).astype(np.float64)
        vals = doc.read_accessor(samp["output"]).astype(np.float64)
        dur = max(dur, float(times[-1]))
        if ch["target"]["path"] == "rotation":
            rot[bone] = (times, vals)
        elif ch["target"]["path"] == "translation":
            trn[bone] = (times, vals)

    n = int(round(dur * RATE)) + 1
    ts = np.linspace(0.0, (n - 1) / RATE, n)
    ts[-1] = min(ts[-1], dur)
    sampled = {b: slerp_sample(t, v, ts) for b, (t, v) in rot.items() if len(t) > 1}

    max_w = max_a = max_j = 0.0
    worst_j_bone = ""
    worst_j_time = 0.0
    sq_sum = 0.0
    sq_n = 0
    body_w = np.zeros(n - 1)
    peak_time: dict[str, float] = {}
    speed_norm = (np.arange(n - 1) + 0.5) / RATE / dur  # normalized time of each velocity sample
    in_window = (
        np.abs(speed_norm - marker["tStrike"]) <= STRIKE_WINDOW if marker else np.ones(n - 1, dtype=bool)
    )
    arm_peak = -1.0
    arm_peak_speed = 0.0
    for bone, q in sampled.items():
        w = q_log(q_mul(q_conj(q[:-1]), q[1:])) * RATE
        a = np.diff(w, axis=0) * RATE
        j = np.diff(a, axis=0) * RATE
        wn = np.linalg.norm(w, axis=1)
        an = np.linalg.norm(a, axis=1) if len(a) else np.zeros(1)
        jn = np.linalg.norm(j, axis=1) if len(j) else np.zeros(1)
        body_w = np.maximum(body_w, wn)
        peak_time[bone] = float(speed_norm[int(np.argmax(wn))])
        if bone in ARM_CHAIN and marker:
            ww = np.where(in_window, wn, 0.0)
            if float(ww.max()) > arm_peak_speed:
                arm_peak_speed = float(ww.max())
                arm_peak = float(speed_norm[int(np.argmax(ww))])
        max_w = max(max_w, float(wn.max()))
        max_a = max(max_a, float(an.max()))
        if float(jn.max()) > max_j:
            max_j = float(jn.max())
            worst_j_bone = bone
            worst_j_time = float((int(np.argmax(jn)) + 1.5) / RATE / dur)
        sq_sum += float(np.sum(jn**2))
        sq_n += len(jn)

    # Whole-skeleton frozen frame pairs between consecutive BAKED keys (native bake rate).
    any_times = next(iter(rot.values()))[0]
    frozen = 0
    for k in range(len(any_times) - 1):
        same = True
        for bone, (t, v) in rot.items():
            if len(t) != len(any_times):
                continue
            d = abs(float(np.dot(v[k], v[k + 1]))) / (np.linalg.norm(v[k]) * np.linalg.norm(v[k + 1]))
            if 2.0 * math.acos(min(1.0, d)) > 1e-4:
                same = False
                break
        if same:
            for bone, (t, v) in trn.items():
                if len(t) == len(any_times) and float(np.max(np.abs(v[k] - v[k + 1]))) > 1e-5:
                    same = False
                    break
        frozen += 1 if same else 0

    lo, hi = int(0.08 * (n - 1)), int(0.92 * (n - 1))
    interior = body_w[lo:hi] if hi > lo else body_w
    min_body = float(interior.min() / max(1e-9, body_w.max()) * 100.0)

    # FK world position of the weapon hand -> time of peak hand speed.
    def world_pos(bone: str) -> np.ndarray:
        chain = [bone]
        while chain[-1] in doc.parent_name_of:
            chain.append(doc.parent_name_of[chain[-1]])
        pos = np.zeros((n, 3))
        q = np.tile(np.array([0.0, 0.0, 0.0, 1.0]), (n, 1))
        for b in reversed(chain):
            nd = nodes[doc.node_by_name[b]]
            t_local = (
                lerp_sample(trn[b][0], trn[b][1], ts)
                if b in trn and len(trn[b][0]) > 1
                else np.tile(np.array(nd.get("translation", [0.0, 0.0, 0.0]), dtype=np.float64), (n, 1))
            )
            r_local = sampled.get(b)
            if r_local is None:
                r_local = np.tile(np.array(nd.get("rotation", [0.0, 0.0, 0.0, 1.0]), dtype=np.float64), (n, 1))
            pos = pos + q_rot(q, t_local)
            q = q_mul(q, r_local)
        return pos

    hp = world_pos(weapon_hand)
    hs = np.linalg.norm(np.diff(hp, axis=0), axis=1) * RATE
    hs_win = np.where(in_window, hs, 0.0)
    hand_peak = float(speed_norm[int(np.argmax(hs_win))])
    hand_at_strike = -1.0
    if marker:
        k_strike = int(np.argmin(np.abs(speed_norm - marker["tStrike"])))
        hand_at_strike = float(hs[k_strike] / max(1e-9, hs_win.max()) * 100.0)

    return {
        "dur": dur,
        "keys": int(len(any_times)),
        "maxW": max_w,
        "maxA": max_a,
        "maxJ": max_j,
        "worstJerkBone": worst_j_bone,
        "worstJerkTime": worst_j_time,
        "armPeak": arm_peak,
        "handAtStrike": hand_at_strike,
        "rmsJ": math.sqrt(sq_sum / max(1, sq_n)),
        "frozen": frozen,
        "minBodyW": min_body,
        "handPeak": hand_peak,
        "handPeakSpeed": float(hs.max()),
        "peakTime": {b: peak_time.get(b, -1.0) for b in ("hips", "spine", "chest", "upperarm.r", "lowerarm.r", "head", "cloak_lower")},
    }


def analyse_dir(glb_dir: str, markers: dict) -> dict:
    out: dict[str, dict] = {}
    for fname in HEROES:
        doc = GlbRigDoc(os.path.join(glb_dir, fname))
        joints = len(doc.json["skins"][0]["joints"])
        for name in sorted(n for n in doc.anims_by_name if n.startswith("Base_")):
            # The ranger looses with the right (string) hand; knight / mage swing the right hand too.
            r = analyse_clip(doc, name, "hand.r", markers.get(name))
            r["joints"] = joints
            r["tStrike"] = markers.get(name, {}).get("tStrike", -1.0)
            out[name] = r
    return out


def print_table(res: dict, label: str) -> None:
    print(f"--- {label}: {len(res)} Base_* clips ---")
    print(
        f"{'clip':26s} {'dur':>5s} {'keys':>4s} {'maxW':>6s} {'maxA':>6s} {'maxJ':>8s} {'rmsJ':>6s} {'worst jerk bone@t':>19s} "
        f"{'frozen':>6s} {'minBodyW%':>9s} {'tStrike':>7s} {'armPeak':>7s} {'handPeak':>8s} {'hand@strike%':>12s}"
    )
    for name, r in res.items():
        print(
            f"{name:26s} {r['dur']:5.2f} {r['keys']:4d} {r['maxW']:6.1f} {r['maxA']:6.0f} {r['maxJ']:8.0f} {r['rmsJ']:6.0f} "
            f"{r['worstJerkBone']:>13s}@{r['worstJerkTime']:4.2f} {r['frozen']:6d} {r['minBodyW']:9.1f} {r['tStrike']:7.3f} "
            f"{r['armPeak']:7.3f} {r['handPeak']:8.3f} {r['handAtStrike']:12.0f}"
        )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=ACTORS_DIR)
    ap.add_argument("--json", default="")
    ap.add_argument("--label", default="")
    ap.add_argument("--assert-fluid", action="store_true", help="fail unless the clips meet the reworked-bake guarantees")
    ap.add_argument("--markers", default=MARKERS_JSON, help="clip marker JSON used by --assert-fluid")
    ap.add_argument("--compare", nargs=2, metavar=("BEFORE_JSON", "AFTER_JSON"))
    a = ap.parse_args()

    if a.compare:
        with open(a.compare[0], encoding="utf-8") as f:
            before = json.load(f)
        with open(a.compare[1], encoding="utf-8") as f:
            after = json.load(f)
        print(f"{'clip':28s} {'maxJ before':>12s} {'maxJ after':>11s} {'ratio':>6s} | {'rmsJ before':>11s} {'rmsJ after':>10s} {'ratio':>6s} | {'frozen b/a':>10s} | {'minBodyW% b/a':>14s}")
        tot = {"mjb": 0.0, "mja": 0.0, "rjb": 0.0, "rja": 0.0}
        for name in before:
            b, c = before[name], after.get(name)
            if not c:
                print(f"{name:28s} MISSING in after")
                continue
            print(
                f"{name:28s} {b['maxJ']:12.0f} {c['maxJ']:11.0f} {c['maxJ'] / b['maxJ']:6.2f} | {b['rmsJ']:11.0f} {c['rmsJ']:10.0f} "
                f"{c['rmsJ'] / b['rmsJ']:6.2f} | {b['frozen']:4d} /{c['frozen']:4d} | {b['minBodyW']:6.1f} /{c['minBodyW']:6.1f}"
            )
            tot["mjb"] = max(tot["mjb"], b["maxJ"])
            tot["mja"] = max(tot["mja"], c["maxJ"])
            tot["rjb"] += b["rmsJ"] ** 2
            tot["rja"] += c["rmsJ"] ** 2
        nclip = max(1, len(before))
        print(
            f"{'ALL CLIPS':28s} {tot['mjb']:12.0f} {tot['mja']:11.0f} {tot['mja'] / tot['mjb']:6.2f} | "
            f"{math.sqrt(tot['rjb'] / nclip):11.0f} {math.sqrt(tot['rja'] / nclip):10.0f} {math.sqrt(tot['rja'] / tot['rjb']):6.2f} | "
            f"{sum(b['frozen'] for b in before.values()):4d} /{sum(c['frozen'] for c in after.values()):4d} |"
        )
        return

    with open(a.markers, encoding="utf-8") as f:
        markers = json.load(f)["clips"]
    res = analyse_dir(a.dir, markers)
    print_table(res, a.label or a.dir)
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(res, f, indent=1)
        print(f"wrote {a.json}")

    if a.assert_fluid:
        problems: list[str] = []
        if len(res) != 19:
            problems.append(f"expected 19 Base_* clips, found {len(res)}")
        for name, r in res.items():
            if r["joints"] != 29:
                problems.append(f"{name}: {r['joints']} joints (expected 29)")
            if r["frozen"] != 0:
                problems.append(f"{name}: {r['frozen']} frozen consecutive frame pairs (strike hold not moving)")
            if r["minBodyW"] < 1.0:
                problems.append(f"{name}: whole body stops mid-clip (min body speed {r['minBodyW']:.2f}% of peak)")
            m = markers.get(name)
            if m and not name.endswith(("Whirlwind", "NatureBarrage")):
                # The weapon arm must be rotating fastest on the strike marker (within 1.5 playback
                # frames), i.e. the strike accelerates INTO contact instead of easing out before it.
                tol = 1.5 / (r["dur"] * RATE) + 0.005
                if abs(r["armPeak"] - m["tStrike"]) > tol:
                    problems.append(
                        f"{name}: weapon arm peaks at {r['armPeak']:.3f}, strike marker is {m['tStrike']:.3f} (tol {tol:.3f})"
                    )
        if problems:
            print("ASSERT-FLUID FAILED:\n  " + "\n  ".join(problems))
            sys.exit(1)
        print(f"ASSERT-FLUID OK: {len(res)} clips, 29 joints, no frozen frames, no mid-clip full stops, weapon arm fastest on the strike marker")


if __name__ == "__main__":
    main()
