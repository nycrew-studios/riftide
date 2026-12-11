"""Retarget the Cascadeur downed / revive / drink clips onto the shipped character GLBs and append them.

    python3 asset_pipeline/cascadeur/merge_clips.py                      # dump the FBX with Blender, merge all six
    python3 asset_pipeline/cascadeur/merge_clips.py --dump d.npz         # reuse a blender_dump_fbx.py dump
    python3 asset_pipeline/cascadeur/merge_clips.py --only knight_heroic knight --backup-dir /tmp/glb_bak
    python3 asset_pipeline/cascadeur/merge_clips.py --out-dir /tmp/trial  # write merged copies elsewhere
    python3 asset_pipeline/cascadeur/merge_clips.py --dry-run            # retarget and report, write nothing

Source: downed_revive.fbx sampled by blender_dump_fbx.py (world joint matrices, glTF axes, metres; frames[i] is
Cascadeur frame i) and downed_revive_layout.json (clip name, start frame, length). The shipped GLB's skeleton is the
source of truth: only its rotations and the hips translation change, every other joint keeps its rest TRS.

Retarget, per bone found in both rigs (by name):
  world-rotation delta    D(t) = Rsrc(t) * Rsrc_rest^-1            (what the clip does to the bone, in world space)
  direction correction    C = shortest arc from the target's rest bone direction to the source's (bone -> child),
                          so a bone that rests at another angle (KayKit's arms, chibi legs) still points where the
                          source bone points
  target world rotation   Wtgt(t) = D(t) * C * Wtgt_rest, then made local to its (retargeted) parent.
Bones the dump lacks (KayKit IK and roll controls) keep their rest local rotation. The hips' world offset from rest
is scaled by target hips height / source hips height, so a shorter rig lies on the ground too.

Ground fit (default; --no-ground-fit skips it): hips height alone does not set how high a lying body rests (that is
the torso's thickness, and the KayKit chibi torso is far thicker for its height). Per frame, the hips are lifted or
lowered so the target's lowest body vertex (skinned, cloak and hand-slot vertices skipped) matches the lowest body
vertex of knight_heroic, the authoring rig, in the same frame. The lift is 0 on knight_heroic and on standing frames.

Every existing clip and its name are kept. A clip name that already exists is refused unless --replace, which drops
the old one (its bytes stay in the buffer as dead weight, see gltf_anim.remove_animation).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from gltf_anim import Glb, SkinMesh, q_between, q_continuous, q_from_mat, qinv, qmul, qnorm, qrot  # noqa: E402

REPO = HERE.parents[1]
SRC = REPO / "asset_pipeline/assets/char_swordmaster_ai/source"
CLIPS_FBX = SRC / "downed_revive.fbx"
LAYOUT = SRC / "downed_revive_layout.json"
ACTORS = REPO / "web/public/models/actors"
TARGETS = ["knight_heroic", "ranger_heroic", "mage_heroic", "knight", "ranger", "mage"]
GROUND_REF = "knight_heroic"  # the rig the clips were authored on: its lowest body vertex per frame is the target
BODY_ONLY = ("cloak", "handslot")  # skinned vertices led by these joints are cloth / weapons, not the body

# bone -> child that defines its direction (first one present in both rigs wins). Bones not listed (root, hips,
# head, hands, toes, slots, cloak) take no direction correction: their delta is applied to their own rest rotation.
DIRECTION_CHILD = {
    "spine": ["chest"], "chest": ["neck", "head"], "neck": ["head"],
    "clavicle.l": ["upperarm.l"], "upperarm.l": ["lowerarm.l"], "lowerarm.l": ["wrist.l"],
    "clavicle.r": ["upperarm.r"], "upperarm.r": ["lowerarm.r"], "lowerarm.r": ["wrist.r"],
    "upperleg.l": ["lowerleg.l"], "lowerleg.l": ["foot.l"], "foot.l": ["toes.l"],
    "upperleg.r": ["lowerleg.r"], "lowerleg.r": ["foot.r"], "foot.r": ["toes.r"],
}


# ---------------------------------------------------------------- source (Cascadeur dump)
class Source:
    def __init__(self, npz: Path, layout: Path):
        d = np.load(npz)
        self.names = [str(n) for n in d["names"]]
        self.idx = {n: i for i, n in enumerate(self.names)}
        rest, frames = d["rest"], d["frames"]
        self.rest_pos = rest[:, :3, 3]
        self.rest_rot = np.array([q_from_mat(_unscale(m[:3, :3])) for m in rest])
        self.pos = frames[:, :, :3, 3]
        self.rot = np.array([[q_from_mat(_unscale(m[:3, :3])) for m in f] for f in frames])
        lay = json.loads(Path(layout).read_text())
        self.fps = lay["fps"]
        self.clips = lay["clips"]
        if len(frames) <= max(c["start"] + c["frames"] for c in self.clips):
            raise SystemExit(f"{npz}: {len(frames)} frames, the layout needs {lay['last'] + 1}")

    def direction(self, bone: str, child: str) -> np.ndarray:
        return self.rest_pos[self.idx[child]] - self.rest_pos[self.idx[bone]]


def _unscale(m: np.ndarray) -> np.ndarray:
    return m / np.linalg.norm(m, axis=0, keepdims=True)


def dump_fbx(fbx: Path, out: Path, last: int) -> None:
    subprocess.run(["blender", "-b", "--factory-startup", "-P", str(HERE / "blender_dump_fbx.py"), "--",
                    str(fbx), str(out), str(last)], check=True, stdout=subprocess.DEVNULL)


# ---------------------------------------------------------------- target (shipped GLB)
class Target:
    def __init__(self, glb: Glb):
        self.glb = glb
        self.joints = list(glb.json["skins"][0]["joints"])
        self.par = glb.parents()
        self.name = {i: glb.nodes[i].get("name", f"node{i}") for i in range(len(glb.nodes))}
        self.by_name = {self.name[j]: j for j in self.joints}
        self.rest_wt, self.rest_wr = glb.world_pose()
        # topological order: parents before children
        order, seen = [], set()

        def visit(i):
            if i in seen:
                return
            p = self.par.get(i)
            if p is not None and p in self.joints:
                visit(p)
            seen.add(i)
            order.append(i)

        for j in self.joints:
            visit(j)
        self.order = order
        for j in self.joints:
            _t, _r, s = glb.rest_trs(j)
            p = self.par.get(j)
            if p is not None and p not in self.joints and not np.allclose(glb.rest_trs(p)[2], 1, atol=1e-3):
                raise SystemExit(f"{glb.path.name}: scaled skeleton parent {self.name[p]} is not supported")

    def direction(self, bone: str, child: str) -> np.ndarray:
        return self.rest_wt[self.by_name[child]] - self.rest_wt[self.by_name[bone]]


def corrections(src: Source, tgt: Target) -> dict[str, np.ndarray]:
    out = {}
    for bone, kids in DIRECTION_CHILD.items():
        if bone not in tgt.by_name or bone not in src.idx:
            continue
        kid = next((k for k in kids if k in tgt.by_name and k in src.idx), None)
        if kid is None:
            continue
        out[bone] = q_between(tgt.direction(bone, kid), src.direction(bone, kid))
    return out


def check_frames(src: Source, tgt: Target) -> None:
    """Both rigs must face the same way with left on the same side, or the deltas mean something else."""
    for side, sign in (("upperleg.l", 1), ("upperleg.r", -1)):
        if side in src.idx and side in tgt.by_name:
            a = src.rest_pos[src.idx[side]][0] - src.rest_pos[src.idx["hips"]][0]
            b = tgt.rest_wt[tgt.by_name[side]][0] - tgt.rest_wt[tgt.by_name["hips"]][0]
            if np.sign(a) != np.sign(b) or np.sign(a) != sign:
                raise SystemExit(f"{tgt.glb.path.name}: {side} is on the other side than in the source rig")


def retarget_clip(src: Source, tgt: Target, clip: dict, corr: dict[str, np.ndarray]):
    """Local rotation tracks for every joint and the hips translation, sampled once per source frame."""
    frames = range(clip["start"], clip["start"] + clip["frames"] + 1)
    hips_s = src.idx["hips"]
    hips_t = tgt.by_name["hips"]
    k = (tgt.rest_wt[hips_t][1] - tgt.rest_wt[tgt.by_name["root"]][1]) / (src.rest_pos[hips_s][1] - src.rest_pos[src.idx["root"]][1])
    rot = {j: [] for j in tgt.joints}
    hips_t_local = []
    for f in frames:
        world = {}
        for j in tgt.order:
            nm = tgt.name[j]
            p = tgt.par.get(j)
            pw = world[p] if p in world else tgt.rest_wr[p] if p is not None else np.array([0, 0, 0, 1.0])
            if nm in src.idx:
                s = src.idx[nm]
                delta = qmul(src.rot[f, s], qinv(src.rest_rot[s]))
                w = qmul(delta, qmul(corr.get(nm, np.array([0, 0, 0, 1.0])), tgt.rest_wr[j]))
            else:
                w = qmul(pw, tgt.glb.rest_trs(j)[1])
            world[j] = qnorm(w)
            rot[j].append(qnorm(qmul(qinv(pw), world[j])))
        # hips: scaled world offset from rest, expressed in the hips' parent space (unit scale, checked in Target)
        off = (src.pos[f, hips_s] - src.rest_pos[hips_s]) * k
        p = tgt.par[hips_t]
        pw_t, pw_r = (tgt.rest_wt[p], world.get(p, tgt.rest_wr[p]))
        hips_t_local.append(qrot(qinv(pw_r), tgt.rest_wt[hips_t] + off - pw_t))
    times = np.arange(len(frames), dtype=float) / src.fps
    tracks, const = {}, {}
    for j in tgt.joints:
        t0, r0, s0 = tgt.glb.rest_trs(j)
        qs = q_continuous(rot[j])
        if np.max(np.abs(qs - qs[0])) < 1e-6:
            const.setdefault(j, {})["rotation"] = qs[0]
        else:
            tracks.setdefault(j, {})["rotation"] = qs
        if j == hips_t:
            tracks.setdefault(j, {})["translation"] = np.array(hips_t_local)
        else:
            const.setdefault(j, {})["translation"] = t0
        const.setdefault(j, {})["scale"] = s0
    return times, tracks, const


def frame_pose(tgt: Target, tracks, const, i: int):
    ov = {j: dict(paths) for j, paths in const.items()}
    for j, paths in tracks.items():
        for path, vals in paths.items():
            ov.setdefault(j, {})[path] = vals[i]
    return tgt.glb.world_pose(ov)


def body_lows(tgt: Target, times, tracks, const) -> np.ndarray:
    mesh = SkinMesh(tgt.glb, BODY_ONLY)
    return np.array([mesh.lowest(*frame_pose(tgt, tracks, const, i)) for i in range(len(times))])


def ground_fit(tgt: Target, times, tracks, const, ref_lows: np.ndarray) -> np.ndarray:
    """Shift the hips vertically so the lowest body vertex matches the reference rig's, frame by frame."""
    lift = ref_lows - body_lows(tgt, times, tracks, const)
    hips = tgt.by_name["hips"]
    p = tgt.par[hips]
    for i in range(len(times)):
        _wt, wr = frame_pose(tgt, tracks, const, i)
        tracks[hips]["translation"][i] += qrot(qinv(wr[p]), [0.0, lift[i], 0.0])
    return lift


def reference_lows(src: Source) -> dict[str, np.ndarray]:
    ref = Target(Glb(ACTORS / f"{GROUND_REF}.glb"))
    corr = corrections(src, ref)
    return {c["name"]: body_lows(ref, *retarget_clip(src, ref, c, corr)) for c in src.clips}


def merge(glb_path: Path, src: Source, replace: bool, dry_run: bool, backup_dir: Path | None,
          out_dir: Path | None = None, ref_lows: dict[str, np.ndarray] | None = None) -> dict:
    glb = Glb(glb_path)
    tgt = Target(glb)
    check_frames(src, tgt)
    corr = corrections(src, tgt)
    before = glb.animation_names()
    clash = [c["name"] for c in src.clips if c["name"] in before]
    if clash and not replace:
        raise SystemExit(f"{glb_path.name}: already has {clash}; pass --replace to swap them")
    for name in clash:
        glb.remove_animation(name)
    lifts = {}
    for clip in src.clips:
        times, tracks, const = retarget_clip(src, tgt, clip, corr)
        if ref_lows is not None:
            lift = ground_fit(tgt, times, tracks, const, ref_lows[clip["name"]])
            lifts[clip["name"]] = [round(float(lift.min()), 3), round(float(lift.max()), 3)]
        glb.add_animation(clip["name"], times, tracks, const)
    after = glb.animation_names()
    lost = [n for n in before if n not in after]
    if lost:
        raise SystemExit(f"{glb_path.name}: would lose {lost}")
    mapped = sorted(tgt.name[j] for j in tgt.joints if tgt.name[j] in src.idx)
    if not dry_run:
        if backup_dir:
            backup_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(glb_path, backup_dir / glb_path.name)
        out = (out_dir / glb_path.name) if out_dir else glb_path
        if out_dir:
            out_dir.mkdir(parents=True, exist_ok=True)
        glb.save(out)
    return {"glb": glb_path.name, "joints": len(tgt.joints), "mapped": len(mapped),
            "rest_pinned": sorted(tgt.name[j] for j in tgt.joints if tgt.name[j] not in src.idx),
            "corrected_deg": {b: round(float(np.degrees(2 * np.arccos(min(1.0, abs(q[3]))))), 1)
                              for b, q in corr.items()},
            "added": [c["name"] for c in src.clips], "animations": len(after), "ground_lift_m": lifts,
            "written": None if dry_run else str(out_dir / glb_path.name if out_dir else glb_path)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dump", type=Path, help="blender_dump_fbx.py output (.npz); default: dump CLIPS_FBX now")
    ap.add_argument("--fbx", type=Path, default=CLIPS_FBX)
    ap.add_argument("--layout", type=Path, default=LAYOUT)
    ap.add_argument("--only", nargs="*", default=TARGETS, help="GLB stems under web/public/models/actors")
    ap.add_argument("--replace", action="store_true", help="swap clips that already exist under the same name")
    ap.add_argument("--backup-dir", type=Path, help="copy each GLB here before writing it")
    ap.add_argument("--out-dir", type=Path, help="write the merged GLBs here instead of over the shipped ones")
    ap.add_argument("--no-ground-fit", action="store_true", help="only scale the hips offset by rig height")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    lay = json.loads(a.layout.read_text())
    with tempfile.TemporaryDirectory() as tmp:
        dump = a.dump
        if dump is None:
            dump = Path(tmp) / "clips.npz"
            dump_fbx(a.fbx, dump, lay["last"])
        src = Source(dump, a.layout)
    ref_lows = None if a.no_ground_fit else reference_lows(src)
    for stem in a.only:
        print(json.dumps(merge(ACTORS / f"{stem}.glb", src, a.replace, a.dry_run, a.backup_dir, a.out_dir,
                               ref_lows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
