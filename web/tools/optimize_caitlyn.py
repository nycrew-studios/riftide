"""Optimize Caitlyn rigged GLB for real-time WebGL / Three.js Riftide runtime.

Takes the raw ~10.5 MB League-exported caitlyn.glb (50 clips, 140 bones, 4 primitives
including emote Teacup & Flag props, unlit KHR_materials_unlit, missing vertex normals,
uncompressed 775 KB PNG) and produces a lean, pure glTF 2.0 web-optimized GLB (~700-950 KB):

1. Drops emote-only props (Flag & Teacup) and their textures, merging Body + Rifle into
   ONE single SkinnedMesh (= 1 draw call per actor!).
2. Computes area-weighted smooth vertex normals welded across UV seams (zero NaN/seam bugs).
3. Strips KHR_materials_unlit so Three.js loads a proper MeshStandardMaterial compatible with
   Riftide's Chiaroscuro / Vaultbreakers / Death's Door shaders, shadows, hit-flash & poise glow.
4. Prunes unused skeleton bones (~140 -> ~98), compacts vertices & indices (uint16), packs
   JOINTS_0 as uint8 and WEIGHTS_0 as normalized uint8 (exact sum=255).
5. Normalizes model height to 2.04 m (matching knight_heroic / mage_heroic) via root node scale.
6. Compresses the 1024x1024 opaque Body/Weapon atlas to crisp JPEG (~155 KB, core glTF 2.0).
7. Extracts & stitches Caitlyn's native attack & skill animations (with recoil follow-through):
   - Idle, Walking_A, Running_A, Blocking, Hit_A, Stunned, Death_A (frame-0 wrap trimmed)
   - Attack1, Attack2, Crit, Passive (crouched Headshot)
   - Spell1 (Piercing Arrow / Piltover Peacemaker)
   - Spell2 (Bramble Snare & Camo / Yordle Snap Trap)
   - Spell3 (Wind Leap & Dodge / 90 Caliber Net backward recoil vault)
   - Spell4 (Nature Barrage / Ace in the Hole kneeling sniper shot)
8. Applies constant-channel collapse, RDP keyframe reduction, shared timestamp accessors,
   and normalized int16 quaternion tracks (core glTF 2.0, zero external decoder WASM).
"""

from __future__ import annotations

import io
import json
import math
import os
import struct
import sys
from typing import Any

import numpy as np
from PIL import Image

DEFAULT_SRC = r"C:\Users\Hiran\Downloads\caitlyn.glb"
DEFAULT_DST = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "actors", "caitlyn.glb")
)

# Extra non-weighted bones we explicitly keep for weapon-tip/muzzle sockets
KEEP_EXTRA_BONES = {
    "Buffbone_Cstm_Rifle_Barrel_Loc",
    "R_Hand",
    "L_Hand",
    "Head",
}

# Target normalized height in meters (matches knight_heroic.glb / ranger_heroic.glb / mage_heroic.glb)
TARGET_HEIGHT_M = 2.04

# Animation recipes: (output_name, [(src_clip, t_start, t_end_or_None), ...])
ANIMATION_RECIPES: list[tuple[str, list[tuple[str, float, float | None]]]] = [
    ("Idle", [("Idle1", 0.0, None)]),
    ("Walking_A", [("Run.anm", 0.0, None)]),
    ("Running_A", [("run_fast.anm", 0.0, None)]),
    ("Attack1", [("Attack1", 0.0, None), ("Attack1_To_Idle", 0.033, 0.60)]),
    ("Attack2", [("Attack2", 0.0, None), ("Attack2_To_Idle", 0.033, 0.75)]),
    ("Crit", [("Crit", 0.0, None), ("Attack1_To_Idle", 0.033, 0.55)]),
    ("Passive", [("Passive", 0.0, None), ("Passive_to_Idle.anm", 0.033, 0.95)]),
    ("Spell1", [("Spell1", 0.0, None), ("Spell1_To_Idle", 0.033, 1.10)]),
    ("Spell2", [("Spell2", 0.0, None), ("Spell2_To_Idle", 0.033, 0.85)]),
    ("Spell3", [("Spell3", 0.0, None), ("Spell3_To_Idle", 0.033, 0.45)]),
    ("Spell4", [("Spell4_0", 0.0, None), ("Spell4_To_Idle", 0.033, 0.85)]),
    ("Blocking", [("Channel_Loop", 0.0, None)]),
    ("Hit_A", [("KnockUp_Start.anm", 0.0, None)]),
    ("Stunned", [("Stunned", 0.0, None)]),
    # Trim frame 0 wrap glitch on Death (t=0.000 had the final ground pose wrapped!)
    ("Death_A", [("Death", 0.033, None)]),
]


class GlbReader:
    def __init__(self, path: str) -> None:
        with open(path, "rb") as f:
            self.data = f.read()
        magic, ver, _length = struct.unpack_from("<4sII", self.data, 0)
        if magic != b"glTF" or ver != 2:
            raise ValueError(f"Unsupported GLB header: {magic!r} v{ver}")
        jlen, _jtype = struct.unpack_from("<II", self.data, 12)
        self.json: dict[str, Any] = json.loads(self.data[20 : 20 + jlen].decode("utf-8"))
        self.bin_start = 28 + jlen

    def read_accessor(self, acc_idx: int) -> np.ndarray:
        acc = self.json["accessors"][acc_idx]
        bv = self.json["bufferViews"][acc["bufferView"]]
        off = self.bin_start + bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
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
        item_sz = np.dtype(dt).itemsize * nc
        stride = bv.get("byteStride", item_sz)
        if stride == item_sz:
            arr = np.frombuffer(self.data, dtype=dt, count=cnt * nc, offset=off).copy()
            arr = arr.reshape((cnt, nc))
        else:
            arr = np.empty((cnt, nc), dtype=dt)
            for i in range(cnt):
                arr[i] = np.frombuffer(self.data, dtype=dt, count=nc, offset=off + i * stride)
        return arr if nc > 1 else arr.reshape(-1)

    def read_image_bytes(self, img_idx: int) -> bytes:
        img = self.json["images"][img_idx]
        bv = self.json["bufferViews"][img["bufferView"]]
        off = self.bin_start + bv.get("byteOffset", 0)
        return self.data[off : off + bv["byteLength"]]


def compute_smooth_normals(pos: np.ndarray, indices: np.ndarray) -> np.ndarray:
    """Compute area-weighted smooth vertex normals welded across shared 3D positions."""
    tris = indices.reshape(-1, 3)
    p0 = pos[tris[:, 0]]
    p1 = pos[tris[:, 1]]
    p2 = pos[tris[:, 2]]
    face_n = np.cross(p1 - p0, p2 - p0)

    # Weld vertices sharing the exact same 3D coordinate (eliminates UV-seam normal splits)
    rounded = np.round(pos, 5)
    uniq_coords, inv = np.unique(rounded, axis=0, return_inverse=True)
    accum = np.zeros((len(uniq_coords), 3), dtype=np.float64)

    for k in range(3):
        v_ids = inv[tris[:, k]]
        np.add.at(accum, v_ids, face_n)

    lengths = np.linalg.norm(accum, axis=1, keepdims=True)
    degenerate = (lengths[:, 0] < 1e-8) | (~np.isfinite(lengths[:, 0]))
    safe_len = np.where(degenerate[:, None], 1.0, lengths)
    unit = accum / safe_len
    unit[degenerate] = np.array([0.0, 1.0, 0.0], dtype=np.float64)

    return unit[inv].astype(np.float32)


def pack_weights_uint8(weights: np.ndarray) -> np.ndarray:
    """Quantize float32 VEC4 skin weights to normalized uint8 with exact row sum == 255."""
    w = np.clip(weights.astype(np.float64), 0.0, 1.0)
    row_sums = w.sum(axis=1, keepdims=True)
    zero_rows = row_sums[:, 0] < 1e-6
    w[zero_rows] = np.array([1.0, 0.0, 0.0, 0.0])
    row_sums = np.where(zero_rows[:, None], 1.0, row_sums)
    w = (w / row_sums) * 255.0

    floored = np.floor(w).astype(np.int32)
    rem = w - floored
    deficit = 255 - floored.sum(axis=1)

    for i in range(len(w)):
        d = int(deficit[i])
        if d > 0:
            order = np.argsort(-rem[i])
            for k in range(d):
                floored[i, order[k]] += 1
        elif d < 0:
            order = np.argsort(rem[i])
            for k in range(-d):
                if floored[i, order[k]] > 0:
                    floored[i, order[k]] -= 1

    return np.clip(floored, 0, 255).astype(np.uint8)


def ensure_quat_continuity(quats: np.ndarray) -> np.ndarray:
    """Ensure consecutive quaternions stay in the same hemisphere for clean slerp/nlerp."""
    out = quats.astype(np.float32).copy()
    norms = np.linalg.norm(out, axis=1, keepdims=True)
    norms = np.where(norms < 1e-8, 1.0, norms)
    out /= norms
    for i in range(1, len(out)):
        if float(np.dot(out[i], out[i - 1])) < 0.0:
            out[i] = -out[i]
    return out


def rdp_simplify(times: np.ndarray, vals: np.ndarray, is_quat: bool, eps: float) -> tuple[np.ndarray, np.ndarray]:
    """Iterative Ramer-Douglas-Peucker linear keyframe simplification."""
    n = len(times)
    if n <= 2:
        return times, vals

    keep = np.zeros(n, dtype=bool)
    keep[0] = True
    keep[-1] = True

    stack: list[tuple[int, int]] = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b - a <= 1:
            continue
        ta, tb = float(times[a]), float(times[b])
        dt = tb - ta
        if dt <= 1e-9:
            continue
        va, vb = vals[a], vals[b]
        u = ((times[a + 1 : b] - ta) / dt)[:, None]
        interp = va[None, :] * (1.0 - u) + vb[None, :] * u
        if is_quat:
            inorm = np.linalg.norm(interp, axis=1, keepdims=True)
            interp = interp / np.where(inorm < 1e-8, 1.0, inorm)
            dots = np.clip(np.abs((interp * vals[a + 1 : b]).sum(axis=1)), 0.0, 1.0)
            # Angular error in radians (~2 * acos(dot))
            errs = 2.0 * np.arccos(dots)
        else:
            errs = np.linalg.norm(interp - vals[a + 1 : b], axis=1)

        rel_idx = int(np.argmax(errs))
        if float(errs[rel_idx]) > eps:
            mid = a + 1 + rel_idx
            keep[mid] = True
            stack.append((a, mid))
            stack.append((mid, b))

    return times[keep], vals[keep]


def eval_curve_at(times: np.ndarray, vals: np.ndarray, t: float, is_quat: bool) -> np.ndarray:
    if t <= times[0]:
        return vals[0]
    if t >= times[-1]:
        return vals[-1]
    idx = int(np.searchsorted(times, t, side="right")) - 1
    idx = max(0, min(len(times) - 2, idx))
    t0, t1 = float(times[idx]), float(times[idx + 1])
    u = (t - t0) / max(1e-9, t1 - t0)
    v0, v1 = vals[idx], vals[idx + 1]
    if is_quat and float(np.dot(v0, v1)) < 0.0:
        v1 = -v1
    res = v0 * (1.0 - u) + v1 * u
    if is_quat:
        n = float(np.linalg.norm(res))
        if n > 1e-8:
            res = res / n
    return res


def slice_curve(
    times: np.ndarray, vals: np.ndarray, t_start: float, t_end: float | None, is_quat: bool
) -> tuple[np.ndarray, np.ndarray]:
    dur = float(times[-1])
    s = max(0.0, min(dur, t_start))
    e = dur if t_end is None else max(s, min(dur, t_end))

    out_t: list[float] = [0.0]
    out_v: list[np.ndarray] = [eval_curve_at(times, vals, s, is_quat)]

    mask = (times > s + 1e-5) & (times < e - 1e-5)
    for tk, vk in zip(times[mask], vals[mask]):
        out_t.append(float(tk - s))
        out_v.append(vk)

    if e - s > 1e-5:
        out_t.append(float(e - s))
        out_v.append(eval_curve_at(times, vals, e, is_quat))

    return np.array(out_t, dtype=np.float32), np.stack(out_v, axis=0).astype(np.float32)


class BinaryBuilder:
    def __init__(self) -> None:
        self.buf = bytearray()
        self.buffer_views: list[dict[str, Any]] = []
        self.accessors: list[dict[str, Any]] = []
        self._anim_pools: dict[str, bytearray] = {
            "time_f32": bytearray(),
            "vec3_f32": bytearray(),
            "quat_i16": bytearray(),
        }
        self._anim_pool_bv: dict[str, int] = {}
        self._anim_acc_cache: dict[tuple[str, bytes], int] = {}
        self._anim_pending: list[tuple[int, str]] = []

    def _align4(self, target_buf: bytearray | None = None) -> None:
        b = self.buf if target_buf is None else target_buf
        rem = len(b) % 4
        if rem:
            b.extend(b"\x00" * (4 - rem))

    def add_bytes(self, raw: bytes, target: int | None = None) -> int:
        self._align4()
        off = len(self.buf)
        self.buf.extend(raw)
        bv: dict[str, Any] = {
            "buffer": 0,
            "byteOffset": off,
            "byteLength": len(raw),
        }
        if target is not None:
            bv["target"] = target
        idx = len(self.buffer_views)
        self.buffer_views.append(bv)
        return idx

    def add_accessor(
        self,
        arr: np.ndarray,
        component_type: int,
        acc_type: str,
        *,
        normalized: bool = False,
        target: int | None = None,
        include_minmax: bool = False,
    ) -> int:
        raw = np.ascontiguousarray(arr).tobytes()
        bv_idx = self.add_bytes(raw, target=target)
        acc: dict[str, Any] = {
            "bufferView": bv_idx,
            "componentType": component_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if normalized:
            acc["normalized"] = True
        if include_minmax:
            if arr.ndim == 1:
                acc["min"] = [float(arr.min())]
                acc["max"] = [float(arr.max())]
            else:
                acc["min"] = [float(x) for x in arr.min(axis=0)]
                acc["max"] = [float(x) for x in arr.max(axis=0)]
        idx = len(self.accessors)
        self.accessors.append(acc)
        return idx

    def _add_pooled_anim_accessor(
        self,
        pool_name: str,
        arr: np.ndarray,
        component_type: int,
        acc_type: str,
        *,
        normalized: bool = False,
        include_minmax: bool = False,
    ) -> int:
        c_arr = np.ascontiguousarray(arr)
        raw = c_arr.tobytes()
        cache_key = (pool_name, raw)
        cached = self._anim_acc_cache.get(cache_key)
        if cached is not None:
            return cached

        pool = self._anim_pools[pool_name]
        self._align4(pool)
        byte_off = len(pool)
        pool.extend(raw)

        acc: dict[str, Any] = {
            "bufferView": -1,  # Patched during finalize_anim_pools()
            "byteOffset": byte_off,
            "componentType": component_type,
            "count": int(c_arr.shape[0]),
            "type": acc_type,
        }
        if normalized:
            acc["normalized"] = True
        if include_minmax:
            acc["min"] = [float(c_arr.min())]
            acc["max"] = [float(c_arr.max())]
        idx = len(self.accessors)
        self.accessors.append(acc)
        self._anim_pending.append((idx, pool_name))
        self._anim_acc_cache[cache_key] = idx
        return idx

    def add_time_accessor(self, times: np.ndarray) -> int:
        return self._add_pooled_anim_accessor(
            "time_f32", times.astype(np.float32), 5126, "SCALAR", include_minmax=True
        )

    def add_anim_vec3(self, vals: np.ndarray) -> int:
        return self._add_pooled_anim_accessor("vec3_f32", vals.astype(np.float32), 5126, "VEC3")

    def add_anim_quat_i16(self, vals: np.ndarray) -> int:
        q_i16 = np.clip(np.round(vals * 32767.0), -32767, 32767).astype(np.int16)
        return self._add_pooled_anim_accessor("quat_i16", q_i16, 5122, "VEC4", normalized=True)

    def finalize_anim_pools(self) -> None:
        for name, pool in self._anim_pools.items():
            if len(pool) > 0:
                self._anim_pool_bv[name] = self.add_bytes(bytes(pool))
        for acc_idx, pool_name in self._anim_pending:
            self.accessors[acc_idx]["bufferView"] = self._anim_pool_bv[pool_name]
            if self.accessors[acc_idx]["byteOffset"] == 0:
                del self.accessors[acc_idx]["byteOffset"]


def optimize_caitlyn(src_path: str, dst_path: str) -> None:
    reader = GlbReader(src_path)
    src = reader.json

    # 1. Merge Body (prim 0) + Weapon (prim 3), dropping emote props Flag (prim 1) & Teacup (prim 2)
    prims = src["meshes"][0]["primitives"]
    idx_body = reader.read_accessor(prims[0]["indices"]).astype(np.uint32)
    idx_weapon = reader.read_accessor(prims[3]["indices"]).astype(np.uint32)
    merged_orig_indices = np.concatenate([idx_body, idx_weapon])

    used_verts, remap = np.unique(merged_orig_indices, return_inverse=True)
    if len(used_verts) >= 65535:
        raise RuntimeError(f"Expected < 65535 vertices, got {len(used_verts)}")
    new_indices = remap.astype(np.uint16)

    pos_all = reader.read_accessor(prims[0]["attributes"]["POSITION"]).astype(np.float32)
    uv_all = reader.read_accessor(prims[0]["attributes"]["TEXCOORD_0"]).astype(np.float32)
    j_all = reader.read_accessor(prims[0]["attributes"]["JOINTS_0"]).astype(np.uint16)
    w_all = reader.read_accessor(prims[0]["attributes"]["WEIGHTS_0"]).astype(np.float32)

    pos = pos_all[used_verts]
    uv = uv_all[used_verts]
    joints_orig = j_all[used_verts]
    weights_orig = w_all[used_verts]

    normals = compute_smooth_normals(pos, new_indices)
    rest_height = float(pos[:, 1].max() - pos[:, 1].min())
    root_scale = round(TARGET_HEIGHT_M / max(0.1, rest_height), 4)

    # 2. Prune skeleton to weighted joints + socket bones + ancestors
    src_nodes = src["nodes"]
    src_skin = src["skins"][0]
    src_skin_joints: list[int] = list(src_skin["joints"])
    src_ibm = reader.read_accessor(src_skin["inverseBindMatrices"]).astype(np.float32)

    parent_of: dict[int, int] = {}
    for ni, nd in enumerate(src_nodes):
        for ci in nd.get("children", []):
            parent_of[ci] = ni

    weighted_joint_slots = set(int(x) for x in np.unique(joints_orig[weights_orig > 1e-4]))
    kept_old_nodes: set[int] = set()

    def mark_with_ancestors(node_idx: int) -> None:
        cur: int | None = node_idx
        while cur is not None and cur not in kept_old_nodes:
            kept_old_nodes.add(cur)
            cur = parent_of.get(cur)

    for slot in weighted_joint_slots:
        mark_with_ancestors(src_skin_joints[slot])
    for ni, nd in enumerate(src_nodes):
        if nd.get("name") in KEEP_EXTRA_BONES:
            mark_with_ancestors(ni)

    # Keep only skeleton nodes that are in kept_old_nodes (exclude original 'Meshes' root 0)
    skel_root_old = 1  # 'Skeleton'
    mark_with_ancestors(skel_root_old)
    kept_skel_old = sorted(n for n in kept_old_nodes if n != 0)

    # New node layout:
    #   0: 'Caitlyn_Rig' (root scale container, children: [1 (mesh), 2 (Skeleton)])
    #   1: 'Caitlyn_Mesh' (SkinnedMesh referencing skin 0)
    #   2..: pruned skeleton nodes
    old_to_new_node: dict[int, int] = {}
    for idx, old_ni in enumerate(kept_skel_old):
        old_to_new_node[old_ni] = 2 + idx

    new_nodes: list[dict[str, Any]] = [
        {
            "name": "Caitlyn_Rig",
            "scale": [root_scale, root_scale, root_scale],
            "children": [1, old_to_new_node[skel_root_old]],
        },
        {
            "name": "Caitlyn_Mesh",
            "mesh": 0,
            "skin": 0,
        },
    ]

    for old_ni in kept_skel_old:
        nd = src_nodes[old_ni]
        new_nd: dict[str, Any] = {}
        if "name" in nd:
            new_nd["name"] = nd["name"]
        if "translation" in nd:
            new_nd["translation"] = [float(x) for x in nd["translation"]]
        if "rotation" in nd:
            new_nd["rotation"] = [float(x) for x in nd["rotation"]]
        if "scale" in nd:
            new_nd["scale"] = [float(x) for x in nd["scale"]]
        kept_children = [old_to_new_node[c] for c in nd.get("children", []) if c in old_to_new_node]
        if kept_children:
            new_nd["children"] = kept_children
        new_nodes.append(new_nd)

    # Compact skin joints & IBMs
    kept_joint_slots = sorted(
        slot for slot, old_ni in enumerate(src_skin_joints) if old_ni in old_to_new_node
    )
    if len(kept_joint_slots) > 255:
        raise RuntimeError(f"Too many joints for uint8: {len(kept_joint_slots)}")
    old_slot_to_new_slot = {old_s: new_s for new_s, old_s in enumerate(kept_joint_slots)}

    new_skin_joints = [old_to_new_node[src_skin_joints[s]] for s in kept_joint_slots]
    new_ibm = src_ibm[kept_joint_slots]

    # Remap JOINTS_0 (uint8) and WEIGHTS_0 (normalized uint8)
    new_joints = np.zeros_like(joints_orig, dtype=np.uint8)
    new_weights_f = weights_orig.copy()
    for i in range(len(joints_orig)):
        for k in range(4):
            if new_weights_f[i, k] > 1e-4:
                new_joints[i, k] = old_slot_to_new_slot[int(joints_orig[i, k])]
            else:
                new_joints[i, k] = 0
                new_weights_f[i, k] = 0.0
    new_weights_u8 = pack_weights_uint8(new_weights_f)

    # 3. Compress Body/Weapon 1024x1024 atlas to crisp JPEG (core glTF 2.0, opaque)
    body_png = reader.read_image_bytes(0)
    im = Image.open(io.BytesIO(body_png)).convert("RGB")
    jpeg_buf = io.BytesIO()
    im.save(jpeg_buf, format="JPEG", quality=85, optimize=True)
    body_jpeg = jpeg_buf.getvalue()

    # 4. Pack geometry, skin, texture into BinaryBuilder
    bb = BinaryBuilder()
    acc_indices = bb.add_accessor(new_indices, 5123, "SCALAR", target=34963)
    acc_pos = bb.add_accessor(pos, 5126, "VEC3", target=34962, include_minmax=True)
    acc_norm = bb.add_accessor(normals, 5126, "VEC3", target=34962)
    acc_uv = bb.add_accessor(uv, 5126, "VEC2", target=34962)
    acc_joints = bb.add_accessor(new_joints, 5121, "VEC4", target=34962)
    acc_weights = bb.add_accessor(new_weights_u8, 5121, "VEC4", normalized=True, target=34962)
    acc_ibm = bb.add_accessor(new_ibm, 5126, "MAT4")
    img_bv = bb.add_bytes(body_jpeg)

    # 5. Extract, stitch & compress combat/skill animations
    src_anims_by_name = {a["name"]: a for a in src.get("animations", [])}

    def load_clip_curves(clip_name: str) -> tuple[float, dict[tuple[int, str], tuple[np.ndarray, np.ndarray]]]:
        anim = src_anims_by_name[clip_name]
        curves: dict[tuple[int, str], tuple[np.ndarray, np.ndarray]] = {}
        max_t = 0.0
        for ch in anim["channels"]:
            old_ni = ch["target"]["node"]
            if old_ni not in old_to_new_node:
                continue
            path = ch["target"]["path"]
            samp = anim["samplers"][ch["sampler"]]
            times = reader.read_accessor(samp["input"]).astype(np.float32)
            vals = reader.read_accessor(samp["output"]).astype(np.float32)
            if len(times) > 0 and float(times[-1]) > max_t:
                max_t = float(times[-1])
            curves[(old_ni, path)] = (times, vals)
        return max_t, curves

    def get_rest_val(old_ni: int, path: str) -> np.ndarray:
        nd = src_nodes[old_ni]
        if path == "rotation":
            return np.array(nd.get("rotation", [0.0, 0.0, 0.0, 1.0]), dtype=np.float32)
        if path == "scale":
            return np.array(nd.get("scale", [1.0, 1.0, 1.0]), dtype=np.float32)
        return np.array(nd.get("translation", [0.0, 0.0, 0.0]), dtype=np.float32)

    new_animations: list[dict[str, Any]] = []
    total_ch_out = 0

    for out_name, segments in ANIMATION_RECIPES:
        loaded_segs = []
        all_keys: set[tuple[int, str]] = set()
        for src_name, t_start, t_end in segments:
            seg_max_t, curves = load_clip_curves(src_name)
            eff_end = seg_max_t if t_end is None else min(seg_max_t, t_end)
            seg_dur = max(0.0, eff_end - t_start)
            loaded_segs.append((t_start, eff_end, seg_dur, curves))
            all_keys.update(curves.keys())

        channels_out: list[dict[str, Any]] = []
        samplers_out: list[dict[str, Any]] = []

        for old_ni, path in sorted(all_keys):
            is_quat = path == "rotation"
            rest = get_rest_val(old_ni, path)

            stitched_t: list[np.ndarray] = []
            stitched_v: list[np.ndarray] = []
            t_cursor = 0.0

            for seg_idx, (t_start, eff_end, seg_dur, curves) in enumerate(loaded_segs):
                if (old_ni, path) in curves:
                    raw_t, raw_v = curves[(old_ni, path)]
                    st, sv = slice_curve(raw_t, raw_v, t_start, eff_end, is_quat)
                else:
                    st = np.array([0.0, seg_dur], dtype=np.float32) if seg_dur > 1e-5 else np.array([0.0], dtype=np.float32)
                    sv = np.tile(rest[None, :], (len(st), 1))

                if seg_idx > 0:
                    # Add 1 frame (1/30s) transition gap so timestamps remain strictly increasing
                    t_cursor += 1.0 / 30.0
                stitched_t.append(st + t_cursor)
                stitched_v.append(sv)
                t_cursor += float(st[-1])

            times = np.concatenate(stitched_t)
            vals = np.concatenate(stitched_v, axis=0)
            if is_quat:
                vals = ensure_quat_continuity(vals)

            # Check if constant across clip
            if is_quat:
                dots = np.abs((vals * vals[0]).sum(axis=1))
                is_const = bool(np.all(dots > 0.99999))
            else:
                is_const = bool(np.all(np.abs(vals - vals[0]) < 1e-4))

            if is_const:
                if is_quat:
                    same_rest = abs(float(np.dot(vals[0], rest))) > 0.99999
                else:
                    same_rest = bool(np.all(np.abs(vals[0] - rest) < 1e-4))
                if same_rest:
                    continue
                times = np.array([0.0], dtype=np.float32)
                vals = vals[0:1]
            else:
                eps = 0.004 if is_quat else (0.0012 if path == "translation" else 0.003)
                times, vals = rdp_simplify(times, vals, is_quat, eps)
                if is_quat:
                    vals = ensure_quat_continuity(vals)

            in_acc = bb.add_time_accessor(times)
            if is_quat:
                out_acc = bb.add_anim_quat_i16(vals)
            else:
                out_acc = bb.add_anim_vec3(vals)

            samp_idx = len(samplers_out)
            samplers_out.append({"input": in_acc, "output": out_acc, "interpolation": "LINEAR"})
            channels_out.append(
                {
                    "sampler": samp_idx,
                    "target": {"node": old_to_new_node[old_ni], "path": path},
                }
            )

        total_ch_out += len(channels_out)
        new_animations.append(
            {
                "name": out_name,
                "channels": channels_out,
                "samplers": samplers_out,
            }
        )

    bb.finalize_anim_pools()

    # 6. Assemble clean glTF 2.0 JSON (zero required/used extensions!)
    bb._align4()
    gltf: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "riftide-optimize-caitlyn"},
        "scene": 0,
        "scenes": [{"name": "CaitlynScene", "nodes": [0]}],
        "nodes": new_nodes,
        "meshes": [
            {
                "name": "Caitlyn_BodyWeapon",
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": acc_pos,
                            "NORMAL": acc_norm,
                            "TEXCOORD_0": acc_uv,
                            "JOINTS_0": acc_joints,
                            "WEIGHTS_0": acc_weights,
                        },
                        "indices": acc_indices,
                        "material": 0,
                    }
                ],
            }
        ],
        "skins": [
            {
                "name": "Caitlyn_Skin",
                "inverseBindMatrices": acc_ibm,
                "joints": new_skin_joints,
                "skeleton": old_to_new_node[skel_root_old],
            }
        ],
        "materials": [
            {
                "name": "Caitlyn_Body",
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicFactor": 0.12,
                    "roughnessFactor": 0.78,
                },
            }
        ],
        "textures": [{"sampler": 0, "source": 0}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "images": [{"name": "Caitlyn_Body", "mimeType": "image/jpeg", "bufferView": img_bv}],
        "animations": new_animations,
        "accessors": bb.accessors,
        "bufferViews": bb.buffer_views,
        "buffers": [{"byteLength": len(bb.buf)}],
    }

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bb.buf)
    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    with open(dst_path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bb.buf), 0x004E4942))
        f.write(bb.buf)

    src_kb = os.path.getsize(src_path) / 1024.0
    dst_kb = os.path.getsize(dst_path) / 1024.0
    print(f"[OK] Optimized Caitlyn GLB -> {dst_path}")
    print(
        f"     Size: {src_kb:,.1f} KB -> {dst_kb:,.1f} KB ({100.0 * (1.0 - dst_kb / src_kb):.1f}% reduction)"
    )
    print(
        f"     Mesh: 1 SkinnedMesh | {len(pos):,} verts | {len(new_indices)//3:,} tris | "
        f"{len(new_skin_joints)} joints | scale={root_scale:.4f} (height -> {TARGET_HEIGHT_M:.2f}m)"
    )
    print(
        f"     Tex : 1024x1024 JPEG ({len(body_jpeg)/1024:.1f} KB) | "
        f"JSON: {len(json_bytes)/1024:.1f} KB | BIN: {len(bb.buf)/1024:.1f} KB"
    )
    print(f"     Anims ({len(new_animations)} clips, {total_ch_out} channels total):")
    for a in new_animations:
        max_t = max(
            (bb.accessors[s["input"]]["max"][0] for s in a["samplers"] if "max" in bb.accessors[s["input"]]),
            default=0.0,
        )
        print(f"       - {a['name']:14s} dur={max_t:.3f}s  ch={len(a['channels']):3d}")


if __name__ == "__main__":
    src_arg = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    dst_arg = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_DST
    optimize_caitlyn(src_arg, dst_arg)
