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


def _add_sculpted_rock_block(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    rng: random.Random,
    bevel: float = 0.055,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    """Create a chunky hand-chipped beveled rock block matching stacked-stone masonry."""
    sub = bmesh.new()
    sx, sy, sz = size
    bmesh.ops.create_cube(sub, size=1.0)
    # Organic slight trapezoidal/asymmetric vertex jitter before chipping
    for v in sub.verts:
        v.co.x *= sx * rng.uniform(0.92, 1.06)
        v.co.y *= sy * rng.uniform(0.92, 1.06)
        v.co.z *= sz * rng.uniform(0.93, 1.05)
        if v.co.z > 0:
            v.co.x *= rng.uniform(0.88, 1.03)
            v.co.y *= rng.uniform(0.86, 1.02)

    # Oblique corner chips (2-3 chisel planes) for sculpted non-box silhouette
    for _ in range(rng.randint(2, 3)):
        nx = rng.choice((-1.0, 1.0)) * rng.uniform(0.55, 1.0)
        ny = rng.choice((-1.0, 1.0)) * rng.uniform(0.35, 0.85)
        nz = rng.choice((-1.0, 1.0)) * rng.uniform(0.35, 0.90)
        n = Vector((nx, ny, nz)).normalized()
        plane_pt = Vector((
            n.x * sx * rng.uniform(0.42, 0.56),
            n.y * sy * rng.uniform(0.42, 0.56),
            n.z * sz * rng.uniform(0.42, 0.56),
        ))
        geom = list(sub.verts) + list(sub.edges) + list(sub.faces)
        res = bmesh.ops.bisect_plane(
            sub,
            geom=geom,
            plane_co=plane_pt,
            plane_no=n,
            clear_outer=True,
            clear_inner=False,
        )
        cut_edges = [g for g in res["geom_cut"] if isinstance(g, bmesh.types.BMEdge)]
        if cut_edges:
            try:
                bmesh.ops.edgeloop_fill(sub, edges=cut_edges)
            except Exception:
                bmesh.ops.contextual_create(sub, geom=cut_edges)

    bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
    _bevel_bmesh(sub, min(bevel, min(sx, sy, sz) * 0.22), segments=1)
    bmesh.ops.triangulate(sub, faces=sub.faces)

    mat = Matrix.Translation(center) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(sub, matrix=mat, verts=sub.verts)

    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _build_stacked_rock_wall(
    spec: dict[str, Any],
    mats: dict[str, bpy.types.Material],
    variant: int = 0,
) -> list[bpy.types.Object]:
    """Modular 2m-pitch sculpted stacked-rock wall with deep dark crevices and uneven crown."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])

    # 1. Recessed dark indigo-charcoal core so deep gaps between rocks read crisply
    bm_core = bmesh.new()
    _add_beveled_box(
        bm_core,
        (w * 0.90, d * 0.58, h * 0.86),
        (0.0, 0.0, h * 0.43),
        bevel=0.04,
        taper_top=0.94,
    )
    m_core = bpy.data.meshes.new(f"{spec['id']}_crevice")
    bm_core.to_mesh(m_core)
    bm_core.free()

    # 2. Chunky tightly-stacked sculpted stone blocks across 5 staggered courses
    bm_rocks = bmesh.new()
    courses = [
        # (z_center, course_h, count, y_bulge)
        (0.32, 0.64, 3 if variant == 0 else 4, 0.04),
        (0.92, 0.58, 4 if variant == 0 else 3, 0.02),
        (1.48, 0.56, 3 if variant == 0 else 4, 0.00),
        (2.04, 0.56, 4 if variant == 0 else 3, -0.02),
        (2.58, 0.54, 3, -0.04),
    ]

    usable_w = w * 0.96
    for row_idx, (zc, ch, count, bulge) in enumerate(courses):
        # Generate irregular horizontal partition splits for this course
        weights = [rng.uniform(0.72, 1.38) for _ in range(count)]
        if variant == 1 and row_idx == 1:
            weights[0] *= 1.35
        total_w = sum(weights)
        x_cursor = -usable_w * 0.5 + (0.06 if (row_idx + variant) % 2 == 0 else -0.06)

        for i, wt in enumerate(weights):
            bw = (usable_w * wt / total_w) * rng.uniform(0.95, 1.05)
            bx = x_cursor + bw * 0.5
            x_cursor += usable_w * wt / total_w

            # Slight vertical stagger on top course for an organic ruined wall silhouette
            z_jitter = rng.uniform(-0.07, 0.09) if row_idx == len(courses) - 1 else rng.uniform(-0.035, 0.035)
            bh = ch * rng.uniform(0.90, 1.06)
            if row_idx == len(courses) - 1:
                bh *= rng.uniform(0.84, 1.08)

            # Deep through-stone with subtle front/back offset so BOTH sides read sculpted
            bd = (d + bulge) * rng.uniform(0.86, 1.04)
            by = rng.uniform(-0.065, 0.065)

            rot = (
                rng.uniform(-0.065, 0.065),
                rng.uniform(-0.075, 0.075),
                rng.uniform(-0.06, 0.06),
            )
            _add_sculpted_rock_block(
                bm_rocks,
                (max(0.32, bw), max(0.54, bd), max(0.34, bh)),
                (bx, by, max(bh * 0.5, zc + z_jitter)),
                rng=rng,
                bevel=0.055,
                rot_euler=rot,
            )

        # Occasional smaller wedged accent stone jutting out slightly (reference-1 pocket detail)
        if row_idx in (1, 2, 3) and rng.random() > 0.25:
            side_y = rng.choice((-1.0, 1.0))
            wx = rng.uniform(-usable_w * 0.34, usable_w * 0.34)
            _add_sculpted_rock_block(
                bm_rocks,
                (rng.uniform(0.36, 0.52), rng.uniform(0.36, 0.48), rng.uniform(0.34, 0.46)),
                (wx, side_y * (d * 0.28), zc + rng.uniform(-0.08, 0.08)),
                rng=rng,
                bevel=0.045,
                rot_euler=(rng.uniform(-0.09, 0.09), rng.uniform(-0.08, 0.08), rng.uniform(-0.1, 0.1)),
            )

    # Keep base seated cleanly at z >= 0.0
    min_z = min(v.co.z for v in bm_rocks.verts)
    if min_z < 0.0:
        for v in bm_rocks.verts:
            if v.co.z < 0.0:
                v.co.z = 0.0

    m_rocks = bpy.data.meshes.new(f"{spec['id']}_rocks")
    bm_rocks.to_mesh(m_rocks)
    bm_rocks.free()

    return [
        _link_obj(f"{spec['id']}_crevice", m_core, mats["stone_crevice"]),
        _link_obj(f"{spec['id']}_rocks", m_rocks, mats["stone_stack"], flat_facets=False),
    ]


def build_wall_stone_stack_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    return _build_stacked_rock_wall(spec, mats, variant=0)


def build_wall_stone_stack_02(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    return _build_stacked_rock_wall(spec, mats, variant=1)


def build_rock_outcrop_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Natural stacked cluster of mossy sculpted boulders for open-world tactical cover."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])

    bm_core = bmesh.new()
    _add_beveled_box(bm_core, (w * 0.55, d * 0.52, h * 0.62), (0.0, 0.0, h * 0.31), bevel=0.05, taper_top=0.72)
    m_core = bpy.data.meshes.new("rock_outcrop_01_crevice")
    bm_core.to_mesh(m_core)
    bm_core.free()

    bm = bmesh.new()
    specs = [
        # (size, center, rot)
        ((w * 0.64, d * 0.62, h * 0.44), (-w * 0.14, -d * 0.08, h * 0.22), (0.04, -0.05, 0.25)),
        ((w * 0.56, d * 0.56, h * 0.38), (w * 0.22, d * 0.12, h * 0.19), (-0.06, 0.05, -0.40)),
        ((w * 0.46, d * 0.48, h * 0.34), (w * 0.16, -d * 0.22, h * 0.17), (0.07, 0.04, 0.80)),
        ((w * 0.58, d * 0.54, h * 0.46), (-w * 0.06, d * 0.04, h * 0.56), (-0.05, -0.06, 0.15)),
        ((w * 0.44, d * 0.42, h * 0.36), (w * 0.15, -d * 0.05, h * 0.52), (0.08, -0.04, -0.60)),
        ((w * 0.46, d * 0.44, h * 0.38), (-w * 0.02, -d * 0.02, h * 0.82), (0.05, 0.06, 0.52)),
    ]
    for sz, pos, rot in specs:
        _add_sculpted_rock_block(bm, sz, pos, rng=rng, bevel=0.065, rot_euler=rot)

    min_z = min(v.co.z for v in bm.verts)
    if min_z < 0.0:
        for v in bm.verts:
            if v.co.z < 0.0:
                v.co.z = 0.0

    m_rocks = bpy.data.meshes.new("rock_outcrop_01_rocks")
    bm.to_mesh(m_rocks)
    bm.free()

    return [
        _link_obj("rock_outcrop_01_crevice", m_core, mats["stone_crevice"]),
        _link_obj("rock_outcrop_01_rocks", m_rocks, mats["stone_stack"], flat_facets=False),
    ]


CAVE_KIT_BUILDERS = {
    "arch_ruin_01": build_arch_ruin_01,
    "brazier_fire_01": build_brazier_fire_01,
    "crate_wood_01": build_crate_wood_01,
    "tent_camp_01": build_tent_camp_01,
    "stalagmite_01": build_stalagmite_01,
    "mushroom_glow_01": build_mushroom_glow_01,
    "wall_stone_stack_01": build_wall_stone_stack_01,
    "wall_stone_stack_02": build_wall_stone_stack_02,
    "rock_outcrop_01": build_rock_outcrop_01,
}
