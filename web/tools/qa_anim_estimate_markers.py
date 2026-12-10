"""Estimate strike / follow-through markers for clips that were not authored by our bake
(KayKit melee / cast / shoot clips, League pack attack clips). Read-only on the GLBs.

Method: FK the weapon bone at 60 Hz, tStrike = time of its peak world speed, tFollow = first
time after the strike where the speed has fallen below 30% of that peak. `clean` tells how
dominant that peak is (peak / second-highest local maximum): only clips with one clear strike
are worth warping; multi-hit / channelled clips should stay on the linear map.

Usage: python tools/qa_anim_estimate_markers.py
"""

from __future__ import annotations

import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from qa_anim_clip_smoothness import lerp_sample, q_mul, q_rot, slerp_sample  # noqa: E402
from rebuild_base_hero_rigs_and_anims import ACTORS_DIR, GlbRigDoc  # noqa: E402

RATE = 60.0
TARGETS = [
    ("knight.glb", "kaykit", ["handslot.r", "hand.r"], [
        "1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Slice_Horizontal",
        "1H_Melee_Attack_Stab", "2H_Melee_Attack_Chop", "2H_Melee_Attack_Slice", "2H_Ranged_Shoot",
        "Spellcast_Shoot", "Spellcast_Long", "Dodge_Forward",
    ]),
    ("skeleton_minion.glb", "kaykit-skeleton", ["handslot.r", "hand.r"], [
        "1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Slice_Horizontal",
        "1H_Melee_Attack_Stab", "2H_Melee_Attack_Chop", "2H_Melee_Attack_Slice", "2H_Ranged_Shoot", "Spellcast_Shoot",
    ]),
    ("sentinel_riven.glb", "knight", ["Buffbone_Glb_Weapon_1", "R_Hand"], ["Attack1", "Attack2", "Attack3", "Crit", "Spell1C", "Spell2", "Whirling", "Spell3"]),
    ("caitlyn.glb", "ranger", ["Buffbone_Cstm_Rifle_Barrel_Loc", "R_Hand"], ["Attack1", "Attack2", "Crit", "Passive", "Spell1", "Spell2", "Spell3", "Spell4"]),
    ("final_boss_veigar.glb", "mage", ["Buffbone_Glb_Weapon_1", "R_Hand_Skn"], ["Attack1", "Attack2", "Crit", "Spell1", "Spell2", "Spell3", "Spell4"]),
]


def weapon_speed(doc: GlbRigDoc, clip: str, bone_names: list[str]) -> tuple[np.ndarray, float] | None:
    nodes = doc.json["nodes"]
    bone = next((b for b in bone_names if b in doc.node_by_name), None)
    anim = doc.anims_by_name.get(clip)
    if bone is None or anim is None:
        return None
    rot, trn = {}, {}
    dur = 0.0
    for ch in anim["channels"]:
        samp = anim["samplers"][ch["sampler"]]
        if samp.get("interpolation", "LINEAR") == "CUBICSPLINE":
            return None
        times = doc.read_accessor(samp["input"]).astype(np.float64)
        vals = doc.read_accessor(samp["output"]).astype(np.float64)
        dur = max(dur, float(times[-1]))
        if ch["target"]["path"] == "rotation":
            rot[ch["target"]["node"]] = (times, vals)
        elif ch["target"]["path"] == "translation":
            trn[ch["target"]["node"]] = (times, vals)
    n = int(round(dur * RATE)) + 1
    ts = np.linspace(0.0, dur, n)
    chain = [doc.node_by_name[bone]]
    while chain[-1] in doc.parent_of:
        chain.append(doc.parent_of[chain[-1]])
    pos = np.zeros((n, 3))
    q = np.tile(np.array([0.0, 0.0, 0.0, 1.0]), (n, 1))
    for ni in reversed(chain):
        nd = nodes[ni]
        if ni in trn and len(trn[ni][0]) > 1:
            t_local = lerp_sample(trn[ni][0], trn[ni][1], ts)
        else:
            t_local = np.tile(np.array(trn[ni][1][0] if ni in trn else nd.get("translation", [0.0, 0.0, 0.0]), dtype=np.float64), (n, 1))
        if ni in rot and len(rot[ni][0]) > 1:
            r_local = slerp_sample(rot[ni][0], rot[ni][1], ts)
        else:
            r_local = np.tile(np.array(rot[ni][1][0] if ni in rot else nd.get("rotation", [0.0, 0.0, 0.0, 1.0]), dtype=np.float64), (n, 1))
        pos = pos + q_rot(q, t_local * np.array(nd.get("scale", [1.0, 1.0, 1.0])) if False else t_local)
        q = q_mul(q, r_local)
    speed = np.linalg.norm(np.diff(pos, axis=0), axis=1) * RATE
    # light smoothing so single-sample noise does not win
    k = np.array([0.25, 0.5, 0.25])
    speed = np.convolve(np.pad(speed, 1, mode="edge"), k, mode="valid")
    return speed, dur


def main() -> None:
    print(f"{'glb':22s} {'scope':16s} {'clip':34s} {'dur':>5s} {'tStrike':>7s} {'tFollow':>7s} {'clean':>6s}  verdict")
    for fname, scope, bones, clips in TARGETS:
        doc = GlbRigDoc(os.path.join(ACTORS_DIR, fname))
        for clip in clips:
            res = weapon_speed(doc, clip, bones)
            if res is None:
                print(f"{fname:22s} {scope:16s} {clip:34s}   (missing clip / bone or cubic interpolation)")
                continue
            speed, dur = res
            n = len(speed)
            norm = (np.arange(n) + 0.5) / n
            ip = int(np.argmax(speed))
            peak = float(speed[ip])
            follow = ip
            while follow < n - 1 and speed[follow] > 0.30 * peak:
                follow += 1
            t_strike = float(norm[ip])
            t_follow = float(min(0.92, max(norm[follow], t_strike + 0.06)))
            # second-highest local maximum at least 0.12 away from the strike
            others = [float(speed[i]) for i in range(1, n - 1)
                      if speed[i] >= speed[i - 1] and speed[i] >= speed[i + 1] and abs(norm[i] - t_strike) > 0.12]
            clean = peak / max(1e-6, max(others, default=1e-6))
            ok = clean >= 1.6 and 0.12 <= t_strike <= 0.75 and peak > 1.0
            print(
                f"{fname:22s} {scope:16s} {clip:34s} {dur:5.2f} {t_strike:7.3f} {t_follow:7.3f} {min(clean, 99.0):6.2f}  "
                f"{'single clear strike' if ok else 'keep linear'}"
            )


if __name__ == "__main__":
    main()
