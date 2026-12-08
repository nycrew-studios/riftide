"""Expanded cave biome kit builders (Death's Door sculptural silhouette language)."""

from __future__ import annotations

import math
import random
from typing import Any

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

from geometry_builders import (
    _add_beveled_box,
    _bevel_bmesh,
    _create_faceted_rock_mesh,
    _link_obj,
    _normalize_bmesh_bounds,
)


def build_arch_ruin_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Sculptural ruined stone doorway arch (4.2m wide x 3.4m tall, clear 2.8m walk opening)."""
    w, d, h = spec["dimensions_m"]
    bm_stone = bmesh.new()
    bm_trim = bmesh.new()

    pillar_w = 0.68
    jamb_h = h * 0.62
    for side in (-1.0, 1.0):
        px = side * (w * 0.5 - pillar_w * 0.5)
        # Stepped plinth
        _add_beveled_box(bm_trim, (pillar_w * 1.18, d * 1.12, 0.32), (px, 0.0, 0.16), bevel=0.03)
        # 3 stacked chunky jamb blocks
        blk_h = (jamb_h - 0.32) / 3.0
        for r in range(3):
            zc = 0.32 + (r + 0.5) * blk_h
            _add_beveled_box(
                bm_stone,
                (pillar_w * (0.96 if r % 2 == 0 else 1.02), d * 0.96, blk_h * 0.94),
                (px, 0.0, zc),
                bevel=0.035,
            )
        # Capital ledge
        _add_beveled_box(bm_trim, (pillar_w * 1.24, d * 1.14, 0.24), (px, 0.0, jamb_h + 0.12), bevel=0.03)

    # 7 wedged voussoir arch stones spanning the clear opening
    span_r = (w - pillar_w) * 0.5
    arch_cz = jamb_h + 0.14
    n_vous = 7
    for i in range(n_vous):
        t = (i + 0.5) / n_vous
        ang = math.pi * (1.0 - t)  # pi -> 0
        vx = math.cos(ang) * span_r
        vz = arch_cz + math.sin(ang) * (h - arch_cz - 0.36)
        is_key = i == n_vous // 2
        bw = 0.72 if is_key else 0.58
        bh = 0.66 if is_key else 0.52
        bd = d * (1.08 if is_key else 0.95)
        rot_y = (math.pi * 0.5 - ang) * 0.88
        target_bm = bm_trim if is_key else bm_stone
        _add_beveled_box(target_bm, (bw, bd, bh), (vx, 0.0, vz), bevel=0.035, rot_euler=(0.0, rot_y, 0.0))

    m_s = bpy.data.meshes.new("arch_ruin_01_blocks")
    bm_stone.to_mesh(m_s)
    bm_stone.free()
    m_t = bpy.data.meshes.new("arch_ruin_01_trim")
    bm_trim.to_mesh(m_t)
    bm_trim.free()
    return [
        _link_obj("arch_ruin_01_blocks", m_s, mats["stone_moss"]),
        _link_obj("arch_ruin_01_trim", m_t, mats["stone_ruin"]),
    ]


def build_brazier_fire_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Chunky stone plinth + forged iron fire brazier bowl + glowing amber coals."""
    w, d, h = spec["dimensions_m"]

    # Stone pedestal base
    bm_s = bmesh.new()
    _add_beveled_box(bm_s, (w * 0.96, d * 0.96, h * 0.18), (0.0, 0.0, h * 0.09), bevel=0.025, taper_top=0.86)
    _add_beveled_box(bm_s, (w * 0.68, d * 0.68, h * 0.14), (0.0, 0.0, h * 0.24), bevel=0.02, taper_top=0.80)
    m_s = bpy.data.meshes.new("brazier_fire_01_stone")
    bm_s.to_mesh(m_s)
    bm_s.free()

    # Iron stem, 4 ribs & flared bowl
    bm_i = bmesh.new()
    _add_beveled_box(bm_i, (w * 0.30, d * 0.30, h * 0.36), (0.0, 0.0, h * 0.48), bevel=0.015, taper_top=1.18)
    _add_beveled_box(bm_i, (w * 0.98, d * 0.98, h * 0.24), (0.0, 0.0, h * 0.78), bevel=0.025, taper_top=1.12)
    for k in range(4):
        ang = k * (math.pi * 0.5) + math.pi * 0.25
        rx = math.cos(ang) * w * 0.36
        ry = math.sin(ang) * d * 0.36
        _add_beveled_box(bm_i, (0.09, 0.09, h * 0.42), (rx, ry, h * 0.62), bevel=0.01, rot_euler=(0.0, 0.0, ang))
    m_i = bpy.data.meshes.new("brazier_fire_01_iron")
    bm_i.to_mesh(m_i)
    bm_i.free()

    # Sculpted glowing coal mound
    coal_mesh = _create_faceted_rock_mesh(
        "brazier_fire_01_coals",
        (w * 0.74, d * 0.74, h * 0.22),
        seed=spec["seed"] + 9,
        planes=8,
        bevel_width=0.02,
    )
    for v in coal_mesh.vertices:
        v.co.z += h * 0.84

    return [
        _link_obj("brazier_fire_01_stone", m_s, mats["stone_ruin"]),
        _link_obj("brazier_fire_01_iron", m_i, mats["iron_dark"]),
        _link_obj("brazier_fire_01_coals", coal_mesh, mats["lantern_amber"], flat_facets=True),
    ]


def build_crate_wood_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Chunky strapped expedition crate (wood planks + forged iron corner brackets)."""
    w, d, h = spec["dimensions_m"]

    bm_w = bmesh.new()
    # Recessed inner wooden core
    _add_beveled_box(bm_w, (w * 0.88, d * 0.88, h * 0.88), (0.0, 0.0, h * 0.50), bevel=0.015)
    # Chunky outer timber frame rails (top & bottom + 4 corner posts)
    rail = 0.11
    for zc in (rail * 0.5, h - rail * 0.5):
        _add_beveled_box(bm_w, (w, rail, rail), (0.0, -d * 0.5 + rail * 0.5, zc), bevel=0.012)
        _add_beveled_box(bm_w, (w, rail, rail), (0.0, d * 0.5 - rail * 0.5, zc), bevel=0.012)
        _add_beveled_box(bm_w, (rail, d * 0.82, rail), (-w * 0.5 + rail * 0.5, 0.0, zc), bevel=0.012)
        _add_beveled_box(bm_w, (rail, d * 0.82, rail), (w * 0.5 - rail * 0.5, 0.0, zc), bevel=0.012)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            _add_beveled_box(
                bm_w,
                (rail, rail, h - rail * 1.6),
                (sx * (w * 0.5 - rail * 0.5), sy * (d * 0.5 - rail * 0.5), h * 0.5),
                bevel=0.012,
            )
    # Diagonal plank brace on front & back
    for sy in (-1.0, 1.0):
        _add_beveled_box(
            bm_w,
            (w * 0.86, 0.055, 0.10),
            (0.0, sy * (d * 0.47), h * 0.5),
            bevel=0.008,
            rot_euler=(0.0, 0.68, 0.0),
        )
    m_w = bpy.data.meshes.new("crate_wood_01_wood")
    bm_w.to_mesh(m_w)
    bm_w.free()

    # Corner iron brackets
    bm_i = bmesh.new()
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            for sz in (0.07, h - 0.07):
                _add_beveled_box(
                    bm_i,
                    (0.145, 0.145, 0.135),
                    (sx * (w * 0.5 - 0.06), sy * (d * 0.5 - 0.06), sz),
                    bevel=0.008,
                )
    m_i = bpy.data.meshes.new("crate_wood_01_iron")
    bm_i.to_mesh(m_i)
    bm_i.free()

    return [
        _link_obj("crate_wood_01_wood", m_w, mats["wood_planks"]),
        _link_obj("crate_wood_01_iron", m_i, mats["iron_dark"]),
    ]


def build_tent_camp_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Stylized pitched expedition canvas tent with chunky wooden ridge & support poles."""
    w, d, h = spec["dimensions_m"]

    # Sculpted A-frame canvas shell with slight organic drape
    bm_c = bmesh.new()
    # Two pitched thick roof walls meeting at ridge
    roof_len = math.hypot(w * 0.50, h * 0.88)
    slope_ang = math.atan2(h * 0.88, w * 0.50)
    for side in (-1.0, 1.0):
        _add_beveled_box(
            bm_c,
            (roof_len, d * 0.94, 0.11),
            (side * w * 0.25, 0.0, h * 0.48),
            bevel=0.025,
            rot_euler=(0.0, side * slope_ang, 0.0),
        )
    # Closed back gable wall
    _add_beveled_box(bm_c, (w * 0.72, 0.10, h * 0.62), (0.0, d * 0.42, h * 0.34), bevel=0.02, taper_top=0.32)
    # Rolled open front flaps on left/right of entrance
    for side in (-1.0, 1.0):
        _add_beveled_box(
            bm_c,
            (0.26, 0.22, h * 0.64),
            (side * w * 0.34, -d * 0.44, h * 0.34),
            bevel=0.04,
            rot_euler=(0.0, side * 0.28, 0.0),
        )
    # Grounded canvas mat inside
    _add_beveled_box(bm_c, (w * 0.88, d * 0.86, 0.06), (0.0, 0.0, 0.03), bevel=0.015)

    m_c = bpy.data.meshes.new("tent_camp_01_canvas")
    bm_c.to_mesh(m_c)
    bm_c.free()

    # Chunky wooden ridge beam, front/back vertical poles & corner stakes
    bm_w = bmesh.new()
    _add_beveled_box(bm_w, (0.11, d * 1.12, 0.11), (0.0, 0.0, h * 0.93), bevel=0.015)
    for sy in (-1.0, 1.0):
        _add_beveled_box(bm_w, (0.10, 0.10, h * 0.98), (0.0, sy * d * 0.48, h * 0.49), bevel=0.012)
    for sx in (-1.0, 1.0):
        for sy in (-0.42, 0.42):
            _add_beveled_box(
                bm_w,
                (0.08, 0.08, 0.34),
                (sx * w * 0.52, sy * d, 0.16),
                bevel=0.01,
                rot_euler=(0.0, -sx * 0.25, 0.0),
            )
    m_w = bpy.data.meshes.new("tent_camp_01_wood")
    bm_w.to_mesh(m_w)
    bm_w.free()

    return [
        _link_obj("tent_camp_01_canvas", m_c, mats["cloth_canvas"]),
        _link_obj("tent_camp_01_wood", m_w, mats["wood_planks"]),
    ]


def build_stalagmite_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Cluster of 3 sculptural tapered cave stone spires (shares stone_moss)."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])
    bm = bmesh.new()

    spires = [
        (0.0, 0.0, w * 0.42, h * 1.00, 0.04, -0.03),
        (-w * 0.28, d * 0.16, w * 0.30, h * 0.64, -0.10, -0.08),
        (w * 0.26, -d * 0.18, w * 0.26, h * 0.48, 0.09, 0.11),
    ]
    for ox, oy, rad, sh, tx, ty in spires:
        sub = bmesh.new()
        segs = 6
        profile = [(0.0, 1.0), (sh * 0.35, 0.76), (sh * 0.72, 0.46), (sh * 0.94, 0.20)]
        rings = []
        for z, rf in profile:
            ring = []
            for k in range(segs):
                ang = (k / segs) * math.tau + rng.uniform(-0.15, 0.15)
                r = rad * rf * rng.uniform(0.86, 1.12)
                ring.append(sub.verts.new((math.cos(ang) * r, math.sin(ang) * r, z)))
            rings.append(ring)
        tip = sub.verts.new((0.0, 0.0, sh))
        for ri in range(len(rings) - 1):
            for k in range(segs):
                kn = (k + 1) % segs
                sub.faces.new((rings[ri][k], rings[ri][kn], rings[ri + 1][kn], rings[ri + 1][k]))
        for k in range(segs):
            kn = (k + 1) % segs
            sub.faces.new((rings[-1][k], rings[-1][kn], tip))
        sub.faces.new(list(reversed(rings[0])))
        bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
        _bevel_bmesh(sub, width=0.025, segments=1)

        m = Matrix.Translation((ox, oy, 0.0)) @ Euler((tx, ty, 0.0), "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(sub, matrix=m, verts=sub.verts)

        vmap = {v: bm.verts.new(v.co) for v in sub.verts}
        for f in sub.faces:
            try:
                bm.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                pass
        sub.free()

    _normalize_bmesh_bounds(bm, (w, d, h))
    mesh = bpy.data.meshes.new("stalagmite_01_mesh")
    bm.to_mesh(mesh)
    bm.free()
    return [_link_obj("stalagmite_01", mesh, mats["stone_moss"], flat_facets=True)]


def build_mushroom_glow_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Cluster of 3 stylized glowing teal cave mushrooms on a mossy stone clump."""
    w, d, h = spec["dimensions_m"]

    base_mesh = _create_faceted_rock_mesh(
        "mushroom_glow_01_base",
        (w * 0.90, d * 0.85, h * 0.24),
        seed=spec["seed"] + 3,
        planes=7,
        bevel_width=0.025,
    )
    base_obj = _link_obj("mushroom_glow_01_base", base_mesh, mats["stone_moss"], flat_facets=True)

    bm_cap = bmesh.new()
    mush = [
        (0.0, 0.0, h * 0.14, 0.075, h * 0.62, 0.24, 0.08, -0.06),
        (-0.20, 0.12, h * 0.12, 0.055, h * 0.44, 0.17, -0.18, -0.14),
        (0.18, -0.14, h * 0.12, 0.048, h * 0.34, 0.14, 0.16, 0.18),
    ]
    bm_stalk = bmesh.new()
    for mx, my, z0, sr, sh, cap_r, tx, ty in mush:
        rot_m = Matrix.Translation((mx, my, z0)) @ Euler((tx, ty, 0.0), "XYZ").to_matrix().to_4x4()
        # Stalk
        sub_s = bmesh.new()
        bmesh.ops.create_cone(
            sub_s, cap_ends=True, cap_tris=False, segments=7, radius1=sr * 1.15, radius2=sr * 0.72, depth=sh
        )
        bmesh.ops.transform(sub_s, matrix=rot_m @ Matrix.Translation((0.0, 0.0, sh * 0.5)), verts=sub_s.verts)
        vmap = {v: bm_stalk.verts.new(v.co) for v in sub_s.verts}
        for f in sub_s.faces:
            try:
                bm_stalk.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                pass
        sub_s.free()

        # Stylized domed cap
        sub_c = bmesh.new()
        bmesh.ops.create_icosphere(sub_c, subdivisions=1, radius=cap_r)
        for v in sub_c.verts:
            if v.co.z < 0.0:
                v.co.z *= 0.22
            else:
                v.co.z *= 0.72
        bmesh.ops.transform(sub_c, matrix=rot_m @ Matrix.Translation((0.0, 0.0, sh * 0.96)), verts=sub_c.verts)
        vmap = {v: bm_cap.verts.new(v.co) for v in sub_c.verts}
        for f in sub_c.faces:
            try:
                bm_cap.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                pass
        sub_c.free()

    m_st = bpy.data.meshes.new("mushroom_glow_01_stalks")
    bm_stalk.to_mesh(m_st)
    bm_stalk.free()
    m_cp = bpy.data.meshes.new("mushroom_glow_01_caps")
    bm_cap.to_mesh(m_cp)
    bm_cap.free()

    return [
        base_obj,
        _link_obj("mushroom_glow_01_stalks", m_st, mats["stone_ruin"]),
        _link_obj("mushroom_glow_01_caps", m_cp, mats["crystal_teal"], flat_facets=True),
    ]


CAVE_KIT_BUILDERS = {
    "arch_ruin_01": build_arch_ruin_01,
    "brazier_fire_01": build_brazier_fire_01,
    "crate_wood_01": build_crate_wood_01,
    "tent_camp_01": build_tent_camp_01,
    "stalagmite_01": build_stalagmite_01,
    "mushroom_glow_01": build_mushroom_glow_01,
}
