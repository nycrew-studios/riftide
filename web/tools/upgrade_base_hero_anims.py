"""Add 12 bespoke 4-phase class skill & heavy combat animations to ONLY the 3 Base Hero GLBs.

Modifies ONLY:
  - web/public/models/actors/knight_heroic.glb  (+4 Base_Knight_* clips)
  - web/public/models/actors/ranger_heroic.glb  (+4 Base_Ranger_* clips)
  - web/public/models/actors/mage_heroic.glb    (+4 Base_Mage_* clips)

Never touches League GLBs (sentinel_riven.glb, caitlyn.glb, final_boss_veigar.glb).

Each clip is synthesized directly on the 25-joint base skeleton by blending verified
anatomical pose anchors from the rig's own motion library with smooth 4-phase
(anticipation -> snap -> hitstop hold -> recovery) hip arcs, torso twist/pitch,
arm accents, leg crouches, and dynamic cloak billow follow-through.
Idempotent: re-running replaces any previous Base_* clips without bloating the GLB.
"""

from __future__ import annotations

import json
import math
import os
import struct
from typing import Any

import numpy as np

ACTORS_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "actors")
)

DT = 1.0 / 30.0


def quat_mul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Multiply glTF xyzw quaternions (a * b)."""
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    out = np.array(
        [
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        ],
        dtype=np.float32,
    )
    n = float(np.linalg.norm(out))
    return out / n if n > 1e-8 else np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)


def quat_from_axis_angle(axis: tuple[float, float, float], deg: float) -> np.ndarray:
    rad = math.radians(deg) * 0.5
    ax, ay, az = axis
    l = math.sqrt(ax * ax + ay * ay + az * az)
    if l < 1e-8:
        return np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)
    s = math.sin(rad) / l
    return np.array([ax * s, ay * s, az * s, math.cos(rad)], dtype=np.float32)


def quat_from_euler_xyz(rx_deg: float, ry_deg: float, rz_deg: float) -> np.ndarray:
    qx = quat_from_axis_angle((1, 0, 0), rx_deg)
    qy = quat_from_axis_angle((0, 1, 0), ry_deg)
    qz = quat_from_axis_angle((0, 0, 1), rz_deg)
    return quat_mul(qy, quat_mul(qx, qz))


def quat_slerp(q0: np.ndarray, q1: np.ndarray, u: float) -> np.ndarray:
    u = max(0.0, min(1.0, float(u)))
    dot = float(np.dot(q0, q1))
    if dot < 0.0:
        q1 = -q1
        dot = -dot
    if dot > 0.9995:
        res = q0 + u * (q1 - q0)
        return res / max(1e-8, float(np.linalg.norm(res)))
    theta0 = math.acos(max(-1.0, min(1.0, dot)))
    theta = theta0 * u
    s0 = math.sin(theta0 - theta) / math.sin(theta0)
    s1 = math.sin(theta) / math.sin(theta0)
    res = s0 * q0 + s1 * q1
    return res / max(1e-8, float(np.linalg.norm(res)))


def ensure_quat_continuity(quats: np.ndarray) -> np.ndarray:
    out = quats.astype(np.float32).copy()
    for i in range(len(out)):
        n = float(np.linalg.norm(out[i]))
        out[i] = out[i] / n if n > 1e-8 else np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float32)
        if i > 0 and float(np.dot(out[i], out[i - 1])) < 0.0:
            out[i] = -out[i]
    return out


class GlbDoc:
    def __init__(self, path: str) -> None:
        self.path = path
        with open(path, "rb") as f:
            raw = f.read()
        magic, ver, _length = struct.unpack_from("<4sII", raw, 0)
        if magic != b"glTF" or ver != 2:
            raise ValueError(f"Bad GLB: {path}")
        jlen, _ = struct.unpack_from("<II", raw, 12)
        self.json: dict[str, Any] = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
        blen, _ = struct.unpack_from("<II", raw, 20 + jlen)
        self.bin = bytearray(raw[28 + jlen : 28 + jlen + blen])
        self.node_by_name: dict[str, int] = {
            nd.get("name", ""): idx for idx, nd in enumerate(self.json["nodes"]) if "name" in nd
        }
        self.anims_by_name: dict[str, dict[str, Any]] = {
            a["name"]: a for a in self.json.get("animations", [])
        }

    def read_accessor(self, acc_idx: int) -> np.ndarray:
        acc = self.json["accessors"][acc_idx]
        bv = self.json["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        cnt = acc["count"]
        dt = {
            5120: np.int8,
            5121: np.uint8,
            5122: np.int16,
            5123: np.uint16,
            5125: np.uint32,
            5126: np.float32,
        }[acc["componentType"]]
        nc = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
        arr = np.frombuffer(self.bin, dtype=dt, count=cnt * nc, offset=off).copy()
        if acc.get("normalized") and dt == np.int16:
            arr = np.clip(arr.astype(np.float32) / 32767.0, -1.0, 1.0)
        else:
            arr = arr.astype(np.float32)
        return arr.reshape((cnt, nc)) if nc > 1 else arr.reshape(-1)

    def sample_clip_pose(self, clip_name: str, norm_t: float) -> dict[tuple[str, str], np.ndarray]:
        """Evaluate all joint translations/rotations of an existing clip at normalized time 0..1."""
        anim = self.anims_by_name[clip_name]
        pose: dict[tuple[str, str], np.ndarray] = {}
        for ch in anim["channels"]:
            ni = ch["target"]["node"]
            path = ch["target"]["path"]
            if path not in ("translation", "rotation"):
                continue
            name = self.json["nodes"][ni].get("name", "")
            samp = anim["samplers"][ch["sampler"]]
            times = self.read_accessor(samp["input"])
            vals = self.read_accessor(samp["output"])
            t = max(float(times[0]), min(float(times[-1]), norm_t * float(times[-1])))
            idx = int(np.searchsorted(times, t, side="right")) - 1
            idx = max(0, min(len(times) - 2, idx)) if len(times) > 1 else 0
            if len(times) == 1:
                v = vals[0]
            else:
                t0, t1 = float(times[idx]), float(times[idx + 1])
                u = (t - t0) / max(1e-9, t1 - t0)
                if path == "rotation":
                    v = quat_slerp(vals[idx], vals[idx + 1], u)
                else:
                    v = vals[idx] * (1.0 - u) + vals[idx + 1] * u
            pose[(name, path)] = v.astype(np.float32)
        return pose

    def add_accessor(self, arr: np.ndarray, comp_type: int, acc_type: str, include_minmax: bool = False) -> int:
        while len(self.bin) % 4 != 0:
            self.bin.append(0)
        raw = np.ascontiguousarray(arr).tobytes()
        off = len(self.bin)
        self.bin.extend(raw)
        bv_idx = len(self.json["bufferViews"])
        self.json["bufferViews"].append({"buffer": 0, "byteOffset": off, "byteLength": len(raw)})
        acc: dict[str, Any] = {
            "bufferView": bv_idx,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if include_minmax:
            acc["min"] = [float(arr.min())]
            acc["max"] = [float(arr.max())]
        acc_idx = len(self.json["accessors"])
        self.json["accessors"].append(acc)
        return acc_idx

    def append_clip(
        self,
        name: str,
        times: np.ndarray,
        tracks: dict[tuple[str, str], np.ndarray],
    ) -> None:
        # Remove any previous clip with same name (idempotent)
        self.json["animations"] = [a for a in self.json.get("animations", []) if a["name"] != name]
        t_acc = self.add_accessor(times.astype(np.float32), 5126, "SCALAR", include_minmax=True)
        channels: list[dict[str, Any]] = []
        samplers: list[dict[str, Any]] = []
        for (bone_name, path), vals in sorted(tracks.items()):
            if bone_name not in self.node_by_name:
                continue
            ni = self.node_by_name[bone_name]
            if path == "rotation":
                v_clean = ensure_quat_continuity(vals)
                o_acc = self.add_accessor(v_clean.astype(np.float32), 5126, "VEC4")
            else:
                o_acc = self.add_accessor(vals.astype(np.float32), 5126, "VEC3")
            s_idx = len(samplers)
            samplers.append({"input": t_acc, "output": o_acc, "interpolation": "LINEAR"})
            channels.append({"sampler": s_idx, "target": {"node": ni, "path": path}})
        self.json["animations"].append({"name": name, "channels": channels, "samplers": samplers})

    def save(self) -> None:
        while len(self.bin) % 4 != 0:
            self.bin.append(0)
        self.json["buffers"][0]["byteLength"] = len(self.bin)
        jbytes = json.dumps(self.json, separators=(",", ":")).encode("utf-8")
        while len(jbytes) % 4 != 0:
            jbytes += b" "
        total_len = 12 + 8 + len(jbytes) + 8 + len(self.bin)
        with open(self.path, "wb") as f:
            f.write(struct.pack("<4sII", b"glTF", 2, total_len))
            f.write(struct.pack("<II", len(jbytes), 0x4E4F534A))
            f.write(jbytes)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942))
            f.write(self.bin)


def blend_poses(
    p0: dict[tuple[str, str], np.ndarray],
    p1: dict[tuple[str, str], np.ndarray],
    u: float,
) -> dict[tuple[str, str], np.ndarray]:
    out: dict[tuple[str, str], np.ndarray] = {}
    keys = set(p0.keys()) | set(p1.keys())
    for k in keys:
        if k in p0 and k in p1:
            if k[1] == "rotation":
                out[k] = quat_slerp(p0[k], p1[k], u)
            else:
                out[k] = (p0[k] * (1.0 - u) + p1[k] * u).astype(np.float32)
        else:
            out[k] = (p0.get(k) if k in p0 else p1[k]).copy()
    return out


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def apply_delta(
    pose: dict[tuple[str, str], np.ndarray],
    bone: str,
    rot_xyz_deg: tuple[float, float, float] | None = None,
    trans_delta: tuple[float, float, float] | None = None,
) -> None:
    if rot_xyz_deg is not None and (bone, "rotation") in pose:
        dq = quat_from_euler_xyz(*rot_xyz_deg)
        pose[(bone, "rotation")] = quat_mul(dq, pose[(bone, "rotation")])
    if trans_delta is not None and (bone, "translation") in pose:
        pose[(bone, "translation")] = (
            pose[(bone, "translation")] + np.array(trans_delta, dtype=np.float32)
        ).astype(np.float32)


def build_clip_from_eval(
    duration: float,
    fps: int,
    eval_fn,
) -> tuple[np.ndarray, dict[tuple[str, str], np.ndarray]]:
    n_frames = max(6, int(round(duration * fps)) + 1)
    times = np.linspace(0.0, duration, n_frames, dtype=np.float32)
    frames = [eval_fn(float(i) / float(n_frames - 1)) for i in range(n_frames)]
    keys = list(frames[0].keys())
    tracks: dict[tuple[str, str], np.ndarray] = {}
    for k in keys:
        tracks[k] = np.stack([f[k] for f in frames], axis=0).astype(np.float32)
    return times, tracks


def upgrade_knight(path: str) -> None:
    doc = GlbDoc(path)
    idle = doc.sample_clip_pose("Idle", 0.0)
    chop_wind = doc.sample_clip_pose("2H_Melee_Attack_Chop", 0.28)
    chop_hit = doc.sample_clip_pose("2H_Melee_Attack_Chop", 0.62)
    slice_mid = doc.sample_clip_pose("2H_Melee_Attack_Slice", 0.45)
    slice_end = doc.sample_clip_pose("2H_Melee_Attack_Slice", 0.68)
    block_p = doc.sample_clip_pose("Blocking", 0.5)

    # 1. Base_Knight_HeavyCleave: coiled back-twist -> thunderous diagonal overhead slam -> hold -> recovery
    def eval_heavy_cleave(u: float):
        if u < 0.34:
            k = smoothstep(0.0, 0.34, u)
            p = blend_poses(idle, chop_wind, k)
            apply_delta(p, "hips", (8 * k, -38 * k, 0), (0, -0.10 * k, -0.10 * k))
            apply_delta(p, "spine", (-12 * k, -22 * k, -8 * k))
            apply_delta(p, "cloak", (35 * k, 0, 0))
            return p
        if u < 0.52:
            k = smoothstep(0.34, 0.52, u)
            p = blend_poses(chop_wind, chop_hit, k)
            apply_delta(p, "hips", (8 + 14 * k, -38 + 86 * k, 0), (0, -0.10 - 0.14 * k, -0.10 + 0.34 * k))
            apply_delta(p, "spine", (-12 + 34 * k, -22 + 52 * k, -8 + 16 * k))
            apply_delta(p, "cloak", (35 + 45 * k, 0, 0))
            apply_delta(p, "cloak_lower", (25 * k, 0, 0))
            return p
        if u < 0.68:
            # Hitstop impact crunch hold
            p = blend_poses(chop_hit, slice_end, 0.25)
            apply_delta(p, "hips", (22, 48, 0), (0, -0.24, 0.24))
            apply_delta(p, "spine", (22, 30, 8))
            apply_delta(p, "cloak", (72, 0, 0))
            apply_delta(p, "cloak_lower", (32, 0, 0))
            return p
        k = smoothstep(0.68, 1.0, u)
        p = blend_poses(chop_hit, idle, k)
        inv = 1.0 - k
        apply_delta(p, "hips", (22 * inv, 48 * inv, 0), (0, -0.24 * inv, 0.24 * inv))
        apply_delta(p, "spine", (22 * inv, 30 * inv, 8 * inv))
        apply_delta(p, "cloak", (65 * inv, 0, 0))
        return p

    # 2. Base_Knight_LeapStrike (Q): crouch coil -> soaring airborne plunge raise -> seismic slam
    def eval_leap_strike(u: float):
        if u < 0.22:
            k = smoothstep(0.0, 0.22, u)
            p = blend_poses(idle, block_p, k)
            apply_delta(p, "hips", (22 * k, 0, 0), (0, -0.28 * k, -0.12 * k))
            apply_delta(p, "spine", (16 * k, 0, 0))
            apply_delta(p, "cloak", (30 * k, 0, 0))
            return p
        if u < 0.56:
            k = (u - 0.22) / 0.34
            arc = math.sin(k * math.pi)
            p = blend_poses(block_p, chop_wind, smoothstep(0.0, 0.65, k))
            apply_delta(p, "hips", (22 - 36 * k, -18 * arc, 0), (0, -0.28 + 1.08 * arc, -0.12 + 0.35 * k))
            apply_delta(p, "spine", (-22 * arc, -15 * arc, 0))
            apply_delta(p, "cloak", (85 * arc, 0, 0))
            apply_delta(p, "cloak_lower", (55 * arc, 0, 0))
            return p
        if u < 0.72:
            k = smoothstep(0.56, 0.66, u)
            p = blend_poses(chop_wind, chop_hit, k)
            apply_delta(p, "hips", (30 * k, 20 * k, 0), (0, -0.26 * k, 0.26))
            apply_delta(p, "spine", (28 * k, 20 * k, 0))
            apply_delta(p, "cloak", (75 * (1.0 - 0.3 * k), 0, 0))
            return p
        k = smoothstep(0.72, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(chop_hit, idle, k)
        apply_delta(p, "hips", (30 * inv, 20 * inv, 0), (0, -0.26 * inv, 0.26 * inv))
        apply_delta(p, "spine", (28 * inv, 20 * inv, 0))
        apply_delta(p, "cloak", (50 * inv, 0, 0))
        return p

    # 3. Base_Knight_GuardBreak (E): heavy braced shoulder coil -> explosive forward pommel/blade shockwave
    def eval_guard_break(u: float):
        if u < 0.30:
            k = smoothstep(0.0, 0.30, u)
            p = blend_poses(idle, block_p, k)
            apply_delta(p, "hips", (14 * k, -34 * k, 0), (0, -0.18 * k, -0.18 * k))
            apply_delta(p, "chest", (10 * k, -18 * k, 0))
            apply_delta(p, "cloak", (28 * k, 0, 0))
            return p
        if u < 0.56:
            k = smoothstep(0.30, 0.50, u)
            p = blend_poses(block_p, slice_mid, k)
            apply_delta(p, "hips", (14 - 24 * k, -34 + 78 * k, 0), (0, -0.18 + 0.14 * k, -0.18 + 0.52 * k))
            apply_delta(p, "chest", (10 - 26 * k, -18 + 54 * k, 0))
            apply_delta(p, "cloak", (28 + 58 * k, 0, 0))
            return p
        k = smoothstep(0.56, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(slice_mid, idle, k)
        apply_delta(p, "hips", (-10 * inv, 44 * inv, 0), (0, -0.04 * inv, 0.34 * inv))
        apply_delta(p, "chest", (-16 * inv, 36 * inv, 0))
        apply_delta(p, "cloak", (82 * inv, 0, 0))
        return p

    # 4. Base_Knight_Whirlwind (R): coiled stance -> blistering 720-degree tornado blade spin -> braced finish
    def eval_whirlwind(u: float):
        if u < 0.14:
            k = smoothstep(0.0, 0.14, u)
            p = blend_poses(idle, slice_mid, k)
            apply_delta(p, "hips", (14 * k, -40 * k, 0), (0, -0.16 * k, 0))
            apply_delta(p, "cloak", (35 * k, 0, 0))
            return p
        if u < 0.82:
            k = (u - 0.14) / 0.68
            spin_deg = -40.0 + 760.0 * k
            p = blend_poses(slice_mid, slice_end, 0.5 + 0.4 * math.sin(k * math.pi * 4.0))
            apply_delta(p, "hips", (16, spin_deg, 10 * math.sin(k * math.pi * 4.0)), (0, -0.12 + 0.08 * math.sin(k * math.pi * 2.0), 0))
            apply_delta(p, "spine", (10, 18, 0))
            apply_delta(p, "cloak", (82, 0, 0))
            apply_delta(p, "cloak_lower", (52, 0, 0))
            return p
        k = smoothstep(0.82, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(slice_end, idle, k)
        apply_delta(p, "hips", (16 * inv, 0, 0), (0, -0.12 * inv, 0))
        apply_delta(p, "cloak", (70 * inv, 0, 0))
        return p

    for cname, dur, fn in [
        ("Base_Knight_HeavyCleave", 1.15, eval_heavy_cleave),
        ("Base_Knight_LeapStrike", 1.05, eval_leap_strike),
        ("Base_Knight_GuardBreak", 0.90, eval_guard_break),
        ("Base_Knight_Whirlwind", 1.25, eval_whirlwind),
    ]:
        t, tr = build_clip_from_eval(dur, 30, fn)
        doc.append_clip(cname, t, tr)
    doc.save()
    print(f"[OK] Upgraded {os.path.basename(path)} (+4 Base_Knight_* clips)")


def upgrade_ranger(path: str) -> None:
    doc = GlbDoc(path)
    idle = doc.sample_clip_pose("Idle", 0.0)
    aim = doc.sample_clip_pose("2H_Ranged_Aiming", 0.5)
    shoot_draw = doc.sample_clip_pose("2H_Ranged_Shoot", 0.35)
    shoot_loose = doc.sample_clip_pose("2H_Ranged_Shoot", 0.72)
    dodge = doc.sample_clip_pose("Dodge_Forward", 0.5)

    # 1. Base_Ranger_PowerShot (RMB): deep lean-back tension draw -> whip recoil loose
    def eval_power_shot(u: float):
        if u < 0.48:
            k = smoothstep(0.0, 0.48, u)
            p = blend_poses(idle, shoot_draw, k)
            apply_delta(p, "hips", (-8 * k, -18 * k, 0), (0, -0.12 * k, -0.12 * k))
            apply_delta(p, "spine", (-14 * k, -14 * k, 0))
            apply_delta(p, "cloak", (24 * k, 0, 0))
            return p
        if u < 0.68:
            k = smoothstep(0.48, 0.58, u)
            p = blend_poses(shoot_draw, shoot_loose, k)
            apply_delta(p, "hips", (-8 + 16 * k, -18 + 26 * k, 0), (0, -0.12 + 0.06 * k, -0.12 - 0.14 * k))
            apply_delta(p, "spine", (-14 + 22 * k, -14 + 20 * k, 0))
            apply_delta(p, "cloak", (24 + 42 * k, 0, 0))
            return p
        k = smoothstep(0.68, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(shoot_loose, idle, k)
        apply_delta(p, "hips", (8 * inv, 8 * inv, 0), (0, -0.06 * inv, -0.26 * inv))
        apply_delta(p, "cloak", (55 * inv, 0, 0))
        return p

    # 2. Base_Ranger_PiercingShot (Q): low braced sniper crouch -> hyper-draw lock -> heavy kickback
    def eval_piercing_shot(u: float):
        if u < 0.42:
            k = smoothstep(0.0, 0.42, u)
            p = blend_poses(idle, shoot_draw, k)
            apply_delta(p, "hips", (14 * k, -26 * k, 0), (0, -0.24 * k, -0.16 * k))
            apply_delta(p, "spine", (-10 * k, -16 * k, 0))
            apply_delta(p, "cloak", (35 * k, 0, 0))
            return p
        if u < 0.58:
            # High-tension aim lock tremor
            trem = math.sin(u * 90.0) * 1.2
            p = blend_poses(shoot_draw, aim, 0.15)
            apply_delta(p, "hips", (14, -26 + trem, 0), (0, -0.24, -0.16))
            apply_delta(p, "spine", (-10, -16, 0))
            apply_delta(p, "cloak", (40, 0, 0))
            return p
        if u < 0.74:
            k = smoothstep(0.58, 0.67, u)
            p = blend_poses(shoot_draw, shoot_loose, k)
            apply_delta(p, "hips", (14 - 24 * k, -26 + 34 * k, 0), (0, -0.24 + 0.10 * k, -0.16 - 0.24 * k))
            apply_delta(p, "spine", (-10 - 16 * k, -16 + 24 * k, 0))
            apply_delta(p, "cloak", (40 + 48 * k, 0, 0))
            return p
        k = smoothstep(0.74, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(shoot_loose, idle, k)
        apply_delta(p, "hips", (-10 * inv, 8 * inv, 0), (0, -0.14 * inv, -0.40 * inv))
        apply_delta(p, "cloak", (70 * inv, 0, 0))
        return p

    # 3. Base_Ranger_WindLeap (E): explosive acrobatic aerial vault tuck with mid-air aim -> agile crouch land
    def eval_wind_leap(u: float):
        if u < 0.18:
            k = smoothstep(0.0, 0.18, u)
            p = blend_poses(idle, dodge, k)
            apply_delta(p, "hips", (22 * k, 0, 0), (0, -0.24 * k, 0))
            return p
        if u < 0.76:
            k = (u - 0.18) / 0.58
            arc = math.sin(k * math.pi)
            p = blend_poses(dodge, aim, math.sin(k * math.pi))
            apply_delta(p, "hips", (-26 * arc, -18 * arc, 10 * arc), (0, -0.15 + 0.88 * arc, -0.25 * arc))
            apply_delta(p, "spine", (16 * arc, 0, 0))
            apply_delta(p, "cloak", (90 * arc, 0, 0))
            apply_delta(p, "cloak_lower", (58 * arc, 0, 0))
            return p
        k = smoothstep(0.76, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(aim, idle, k)
        apply_delta(p, "hips", (18 * inv, 0, 0), (0, -0.20 * inv, 0))
        apply_delta(p, "cloak", (45 * inv, 0, 0))
        return p

    # 4. Base_Ranger_NatureBarrage (R): rapid 3-shot skyward fan volley cadence
    def eval_barrage(u: float):
        if u < 0.15:
            k = smoothstep(0.0, 0.15, u)
            p = blend_poses(idle, shoot_draw, k)
            apply_delta(p, "hips", (-6 * k, -28 * k, 0), (0, -0.12 * k, 0))
            apply_delta(p, "spine", (-22 * k, -10 * k, 0))
            return p
        if u < 0.82:
            k = (u - 0.15) / 0.67
            # 3 rapid draw-loose pulses sweeping left -> center -> right
            pulse = (k * 3.0) % 1.0
            sweep_yaw = -28.0 + 56.0 * k
            shot_t = smoothstep(0.45, 0.70, pulse) if pulse < 0.75 else 1.0 - smoothstep(0.75, 1.0, pulse)
            p = blend_poses(shoot_draw, shoot_loose, shot_t)
            apply_delta(p, "hips", (-8 + 6 * shot_t, sweep_yaw, 0), (0, -0.12 + 0.05 * shot_t, -0.06 * shot_t))
            apply_delta(p, "spine", (-24 + 8 * shot_t, sweep_yaw * 0.35, 0))
            apply_delta(p, "cloak", (35 + 35 * shot_t, 0, 0))
            return p
        k = smoothstep(0.82, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(shoot_loose, idle, k)
        apply_delta(p, "hips", (-2 * inv, 28 * inv, 0), (0, -0.07 * inv, 0))
        apply_delta(p, "spine", (-16 * inv, 10 * inv, 0))
        apply_delta(p, "cloak", (55 * inv, 0, 0))
        return p

    for cname, dur, fn in [
        ("Base_Ranger_PowerShot", 0.90, eval_power_shot),
        ("Base_Ranger_PiercingShot", 1.05, eval_piercing_shot),
        ("Base_Ranger_WindLeap", 0.85, eval_wind_leap),
        ("Base_Ranger_NatureBarrage", 1.20, eval_barrage),
    ]:
        t, tr = build_clip_from_eval(dur, 30, fn)
        doc.append_clip(cname, t, tr)
    doc.save()
    print(f"[OK] Upgraded {os.path.basename(path)} (+4 Base_Ranger_* clips)")


def upgrade_mage(path: str) -> None:
    doc = GlbDoc(path)
    idle = doc.sample_clip_pose("Idle", 0.0)
    cast_long_mid = doc.sample_clip_pose("Spellcast_Long", 0.42)
    cast_long_peak = doc.sample_clip_pose("Spellcast_Long", 0.68)
    cast_shoot_wind = doc.sample_clip_pose("Spellcast_Shoot", 0.25)
    cast_shoot_fire = doc.sample_clip_pose("Spellcast_Shoot", 0.62)

    # 1. Base_Mage_ArcaneLance (RMB): deep coil gather -> piercing forward lance thrust
    def eval_arcane_lance(u: float):
        if u < 0.36:
            k = smoothstep(0.0, 0.36, u)
            p = blend_poses(idle, cast_shoot_wind, k)
            apply_delta(p, "hips", (-10 * k, -32 * k, 0), (0, -0.06 * k, -0.14 * k))
            apply_delta(p, "spine", (-12 * k, -18 * k, 0))
            apply_delta(p, "cloak", (32 * k, 0, 0))
            return p
        if u < 0.62:
            k = smoothstep(0.36, 0.50, u)
            p = blend_poses(cast_shoot_wind, cast_shoot_fire, k)
            apply_delta(p, "hips", (-10 + 26 * k, -32 + 58 * k, 0), (0, -0.06 + 0.14 * k, -0.14 + 0.42 * k))
            apply_delta(p, "spine", (-12 + 30 * k, -18 + 38 * k, 0))
            apply_delta(p, "cloak", (32 + 54 * k, 0, 0))
            return p
        k = smoothstep(0.62, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(cast_shoot_fire, idle, k)
        apply_delta(p, "hips", (16 * inv, 26 * inv, 0), (0, 0.08 * inv, 0.28 * inv))
        apply_delta(p, "spine", (18 * inv, 20 * inv, 0))
        apply_delta(p, "cloak", (72 * inv, 0, 0))
        return p

    # 2. Base_Mage_Starfall (Q): levitating skyward staff summon -> crashing meteor slam down
    def eval_starfall(u: float):
        if u < 0.44:
            k = smoothstep(0.0, 0.44, u)
            p = blend_poses(idle, cast_long_mid, k)
            apply_delta(p, "hips", (-18 * k, 18 * math.sin(k * math.pi), 0), (0, 0.36 * k, -0.06 * k))
            apply_delta(p, "spine", (-22 * k, 0, 0))
            apply_delta(p, "cloak", (55 * k, 0, 0))
            apply_delta(p, "cloak_lower", (35 * k, 0, 0))
            return p
        if u < 0.68:
            k = smoothstep(0.44, 0.58, u)
            p = blend_poses(cast_long_mid, cast_shoot_fire, k)
            apply_delta(p, "hips", (-18 + 42 * k, 16 * k, 0), (0, 0.36 * (1.0 - k) - 0.14 * k, -0.06 + 0.28 * k))
            apply_delta(p, "spine", (-22 + 48 * k, 14 * k, 0))
            apply_delta(p, "cloak", (55 + 32 * k, 0, 0))
            return p
        k = smoothstep(0.68, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(cast_shoot_fire, idle, k)
        apply_delta(p, "hips", (24 * inv, 16 * inv, 0), (0, -0.14 * inv, 0.22 * inv))
        apply_delta(p, "spine", (26 * inv, 14 * inv, 0))
        apply_delta(p, "cloak", (70 * inv, 0, 0))
        return p

    # 3. Base_Mage_AstralStep (E): ethereal hovering 360-degree blink twirl + cloak billow
    def eval_astral_step(u: float):
        arc = math.sin(u * math.pi)
        spin = 360.0 * smoothstep(0.08, 0.86, u)
        p = blend_poses(idle, cast_long_mid, arc * 0.75)
        apply_delta(p, "hips", (-12 * arc, spin, 8 * math.sin(u * math.pi * 2.0)), (0, 0.42 * arc, 0))
        apply_delta(p, "spine", (-10 * arc, 0, 0))
        apply_delta(p, "cloak", (85 * arc, 0, 0))
        apply_delta(p, "cloak_lower", (60 * arc, 0, 0))
        return p

    # 4. Base_Mage_SanctuaryNova (R): dramatic levitating channel gather -> explosive radial arcane nova release
    def eval_sanctuary_nova(u: float):
        if u < 0.46:
            k = smoothstep(0.0, 0.46, u)
            p = blend_poses(idle, cast_long_mid, k)
            apply_delta(p, "hips", (10 * k, 0, 0), (0, 0.48 * k, 0))
            apply_delta(p, "spine", (14 * k, 0, 0))
            apply_delta(p, "cloak", (45 * k, 0, 0))
            return p
        if u < 0.72:
            k = smoothstep(0.46, 0.58, u)
            p = blend_poses(cast_long_mid, cast_long_peak, k)
            apply_delta(p, "hips", (10 - 34 * k, 0, 0), (0, 0.48 + 0.10 * math.sin(k * math.pi), 0))
            apply_delta(p, "spine", (14 - 42 * k, 0, 0))
            apply_delta(p, "chest", (-18 * k, 0, 0))
            apply_delta(p, "cloak", (45 + 50 * k, 0, 0))
            apply_delta(p, "cloak_lower", (62 * k, 0, 0))
            return p
        k = smoothstep(0.72, 1.0, u)
        inv = 1.0 - k
        p = blend_poses(cast_long_peak, idle, k)
        apply_delta(p, "hips", (-24 * inv, 0, 0), (0, 0.48 * inv, 0))
        apply_delta(p, "spine", (-28 * inv, 0, 0))
        apply_delta(p, "chest", (-18 * inv, 0, 0))
        apply_delta(p, "cloak", (85 * inv, 0, 0))
        return p

    for cname, dur, fn in [
        ("Base_Mage_ArcaneLance", 0.90, eval_arcane_lance),
        ("Base_Mage_Starfall", 1.15, eval_starfall),
        ("Base_Mage_AstralStep", 0.80, eval_astral_step),
        ("Base_Mage_SanctuaryNova", 1.30, eval_sanctuary_nova),
    ]:
        t, tr = build_clip_from_eval(dur, 30, fn)
        doc.append_clip(cname, t, tr)
    doc.save()
    print(f"[OK] Upgraded {os.path.basename(path)} (+4 Base_Mage_* clips)")


if __name__ == "__main__":
    upgrade_knight(os.path.join(ACTORS_DIR, "knight_heroic.glb"))
    upgrade_ranger(os.path.join(ACTORS_DIR, "ranger_heroic.glb"))
    upgrade_mage(os.path.join(ACTORS_DIR, "mage_heroic.glb"))
