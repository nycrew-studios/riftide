"""Optimize Sentinel Riven rigged GLB for real-time WebGL / Three.js Riftide runtime.

Takes the raw ~8.7 MB League-exported sentinel_riven.glb (51 clips, 139 bones, 2 primitives,
unlit KHR_materials_unlit, missing vertex normals, uncompressed 798 KB PNG) and produces a
lean, pure glTF 2.0 web-optimized GLB (~650-850 KB):

1. Merges Body_MAT (8,797 tris) + sword_MAT (372 tris) into ONE single SkinnedMesh
   (= 1 draw call per actor, 9,169 tris total, sharing the single 1024x1024 atlas!).
2. Computes area-weighted smooth vertex normals welded across UV seams (zero NaN/seam bugs).
3. Strips KHR_materials_unlit so Three.js loads a proper MeshStandardMaterial compatible with
   Riftide's Chiaroscuro / Vaultbreakers / Death's Door shaders, shadows, hit-flash & poise glow.
4. Prunes unused skeleton bones (~139 -> ~70), packs uint16 indices, uint8 JOINTS_0, and
   normalized uint8 WEIGHTS_0 (exact sum=255).
5. Normalizes standing body height (1.134 m -> 2.04 m, scale ~1.799) to match Caitlyn & Mage.
6. Compresses the opaque 1024x1024 Body/Sword atlas to crisp JPEG (~150 KB, core glTF 2.0).
7. Extracts & trims Sentinel Riven's native sword attack & skill animations:
   - Idle (Idle1), Walking_A (Run), Running_A (Run_Ult)
   - Attack1 (Attack1_A), Attack2 (Attack2_A), Attack3 (Riven_Skin20_attack3), Crit (thrust)
   - Spell1C (Q: Leaping Strike / Sovereign Judgement — front-flip leaping sword slam!)
   - Spell2  (E: Guard Break — Ki Burst overhead shockwave!)
   - Whirling (R: Whirling Blade — Spell1A + Spell1B + Spell4B multi-spin whirlwind!)
   - Spell3  (Dodge / Roll / Shield Rush — Valor forward dash!)
   - Blocking (Channel), Hit_A (Spell4A recoil), Death_A (Death)
8. Applies constant-channel collapse, RDP keyframe simplification, pooled bufferViews,
   and normalized int16 quaternion tracks (pure glTF 2.0, zero external decoders).
"""

from __future__ import annotations

import io
import json
import os
import struct
import sys
from typing import Any

import numpy as np
from PIL import Image

from optimize_caitlyn import (
    BinaryBuilder,
    GlbReader,
    compute_smooth_normals,
    ensure_quat_continuity,
    pack_weights_uint8,
    rdp_simplify,
    slice_curve,
)

DEFAULT_SRC = r"C:\Users\Hiran\Downloads\sentinel_riven.glb"
DEFAULT_DST = os.path.normpath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "actors", "sentinel_riven.glb")
)

KEEP_EXTRA_BONES = {
    "Buffbone_Glb_Weapon_1",
    "Weapon",
    "R_Hand",
    "L_Hand",
    "Head",
}

TARGET_HEIGHT_M = 2.04

# Animation recipes: (output_name, [(src_clip, t_start, t_end_or_None), ...])
ANIMATION_RECIPES: list[tuple[str, list[tuple[str, float, float | None]]]] = [
    ("Idle", [("Idle1", 0.0, None)]),
    ("Walking_A", [("Run", 0.0, None)]),
    ("Running_A", [("Run_Ult", 0.0, None)]),
    # Trimmed to active strike + recovery so peak slash lands right on combat_core active frames (~30-38%)
    ("Attack1", [("Attack1_A", 0.0, 1.05)]),
    ("Attack2", [("Attack2_A", 0.0, 0.95)]),
    ("Attack3", [("Riven_Skin20_attack3.anm", 0.0, 1.15)]),
    ("Crit", [("Crit", 0.0, 1.05)]),
    # Q: Leaping Strike (front-flip leaping sword slam!)
    ("Spell1C", [("Spell1C", 0.0, None)]),
    # E: Guard Break (Ki Burst overhead shockwave stun!)
    ("Spell2", [("Spell2", 0.0, None)]),
    # R: Whirling Blade (continuous multi-spin Broken Wings + Wind Slash combo!)
    ("Whirling", [("Spell1A", 0.0, 0.55), ("Spell1B", 0.0, None), ("Spell4B", 0.0, 0.55)]),
    # Dodge / Roll / Shield Rush (Valor dash!)
    ("Spell3", [("Spell3", 0.0, None)]),
    ("Blocking", [("Channel", 0.0, None)]),
    ("Hit_A", [("Spell4A", 0.0, 0.45)]),
    ("Death_A", [("Death", 0.0, None)]),
]


def optimize_riven(src_path: str, dst_path: str) -> None:
    reader = GlbReader(src_path)
    src = reader.json

    # 1. Merge Body_MAT (prim 0) + sword_MAT (prim 1) — both share the same vertex buffer & 1024x1024 texture!
    prims = src["meshes"][0]["primitives"]
    idx_body = reader.read_accessor(prims[0]["indices"]).astype(np.uint32)
    idx_sword = reader.read_accessor(prims[1]["indices"]).astype(np.uint32)
    merged_orig_indices = np.concatenate([idx_body, idx_sword])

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

    # Measure standing body height from prim[0] (feet Y=0 -> crown Y=1.134m) so hanging rest sword doesn't skew scale!
    body_verts = np.unique(idx_body)
    body_height = float(pos_all[body_verts, 1].max() - max(0.0, float(pos_all[body_verts, 1].min())))
    root_scale = round(TARGET_HEIGHT_M / max(0.1, body_height), 4)

    # 2. Prune skeleton to weighted joints + weapon/hand socket bones + ancestors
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

    skel_root_old = 1  # 'Skeleton'
    mark_with_ancestors(skel_root_old)
    kept_skel_old = sorted(n for n in kept_old_nodes if n != 0)

    old_to_new_node: dict[int, int] = {}
    for idx, old_ni in enumerate(kept_skel_old):
        old_to_new_node[old_ni] = 2 + idx

    new_nodes: list[dict[str, Any]] = [
        {
            "name": "SentinelRiven_Rig",
            "scale": [root_scale, root_scale, root_scale],
            "children": [1, old_to_new_node[skel_root_old]],
        },
        {
            "name": "SentinelRiven_Mesh",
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

    kept_joint_slots = sorted(
        slot for slot, old_ni in enumerate(src_skin_joints) if old_ni in old_to_new_node
    )
    if len(kept_joint_slots) > 255:
        raise RuntimeError(f"Too many joints for uint8: {len(kept_joint_slots)}")
    old_slot_to_new_slot = {old_s: new_s for new_s, old_s in enumerate(kept_joint_slots)}

    new_skin_joints = [old_to_new_node[src_skin_joints[s]] for s in kept_joint_slots]
    new_ibm = src_ibm[kept_joint_slots]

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

    # 3. Compress opaque 1024x1024 Body/Sword atlas to JPEG (core glTF 2.0)
    body_png = reader.read_image_bytes(0)
    im = Image.open(io.BytesIO(body_png)).convert("RGB")
    jpeg_buf = io.BytesIO()
    im.save(jpeg_buf, format="JPEG", quality=85, optimize=True)
    body_jpeg = jpeg_buf.getvalue()

    # 4. Pack mesh, skin, texture
    bb = BinaryBuilder()
    acc_indices = bb.add_accessor(new_indices, 5123, "SCALAR", target=34963)
    acc_pos = bb.add_accessor(pos, 5126, "VEC3", target=34962, include_minmax=True)
    acc_norm = bb.add_accessor(normals, 5126, "VEC3", target=34962)
    acc_uv = bb.add_accessor(uv, 5126, "VEC2", target=34962)
    acc_joints = bb.add_accessor(new_joints, 5121, "VEC4", target=34962)
    acc_weights = bb.add_accessor(new_weights_u8, 5121, "VEC4", normalized=True, target=34962)
    acc_ibm = bb.add_accessor(new_ibm, 5126, "MAT4")
    img_bv = bb.add_bytes(body_jpeg)

    # 5. Extract, trim, stitch & compress animations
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
                    st = (
                        np.array([0.0, seg_dur], dtype=np.float32)
                        if seg_dur > 1e-5
                        else np.array([0.0], dtype=np.float32)
                    )
                    sv = np.tile(rest[None, :], (len(st), 1))

                if seg_idx > 0:
                    t_cursor += 1.0 / 30.0
                stitched_t.append(st + t_cursor)
                stitched_v.append(sv)
                t_cursor += float(st[-1])

            times = np.concatenate(stitched_t)
            vals = np.concatenate(stitched_v, axis=0)
            if is_quat:
                vals = ensure_quat_continuity(vals)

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

    # 6. Assemble core glTF 2.0 GLB (zero extensions required!)
    bb._align4()
    gltf: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "riftide-optimize-riven"},
        "scene": 0,
        "scenes": [{"name": "SentinelRivenScene", "nodes": [0]}],
        "nodes": new_nodes,
        "meshes": [
            {
                "name": "SentinelRiven_BodySword",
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
                "name": "SentinelRiven_Skin",
                "inverseBindMatrices": acc_ibm,
                "joints": new_skin_joints,
                "skeleton": old_to_new_node[skel_root_old],
            }
        ],
        "materials": [
            {
                "name": "SentinelRiven_Body",
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicFactor": 0.16,
                    "roughnessFactor": 0.72,
                },
            }
        ],
        "textures": [{"sampler": 0, "source": 0}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "images": [{"name": "SentinelRiven_Body", "mimeType": "image/jpeg", "bufferView": img_bv}],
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
    print(f"[OK] Optimized Sentinel Riven GLB -> {dst_path}")
    print(
        f"     Size: {src_kb:,.1f} KB -> {dst_kb:,.1f} KB ({100.0 * (1.0 - dst_kb / src_kb):.1f}% reduction)"
    )
    print(
        f"     Mesh: 1 SkinnedMesh | {len(pos):,} verts | {len(new_indices)//3:,} tris | "
        f"{len(new_skin_joints)} joints | scale={root_scale:.4f} (body height -> {TARGET_HEIGHT_M:.2f}m)"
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
    optimize_riven(src_arg, dst_arg)
