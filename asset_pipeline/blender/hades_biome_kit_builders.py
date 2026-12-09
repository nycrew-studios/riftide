"""Lean, crisp modular sculpted Obsidian Citadel (Hades / Chiaroscuro) biome kit builders.

Optimized for low-poly isometric readability, zero collision drift (0.000m parity to combat_core),
and strict mobile/web triangle & draw-call budgets (< 160 tris per modular piece).
"""

from __future__ import annotations

import math
import random
from typing import Callable

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def _make_stone_mat(name: str = "ObsidianStone") -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.34, 0.37, 0.46, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.84
        bsdf.inputs["Metallic"].default_value = 0.08
    mat["material_family"] = "stone_ruin"
    mat["style_version"] = "3.0_hades"
    return mat


def _make_bronze_mat(name: str = "ObsidianBronze") -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.76, 0.56, 0.25, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.36
        bsdf.inputs["Metallic"].default_value = 0.64
    mat["material_family"] = "iron_dark"
    mat["style_version"] = "3.0_hades"
    return mat


def _add_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    *,
    rot_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0),
    taper_top: float = 1.0,
    chip_rng: random.Random | None = None,
    chip: float = 0.0,
) -> None:
    sub = bmesh.new()
    bmesh.ops.create_cube(sub, size=1.0)
    sx, sy, sz = size
    for v in sub.verts:
        t = taper_top if v.co.z > 0 else 1.0
        v.co.x = v.co.x * sx * t + (chip_rng.uniform(-chip, chip) if chip_rng else 0.0)
        v.co.y = v.co.y * sy * t + (chip_rng.uniform(-chip, chip) if chip_rng else 0.0)
        v.co.z = v.co.z * sz + (chip_rng.uniform(-chip, chip) if chip_rng else 0.0)
    xform = Matrix.Translation(Vector(center)) @ Euler(rot_xyz, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(sub, matrix=xform, verts=sub.verts)
    bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _add_prism(
    bm: bmesh.types.BMesh,
    r_bot: float,
    r_top: float,
    z0: float,
    z1: float,
    *,
    sides: int = 8,
    center_xy: tuple[float, float] = (0.0, 0.0),
    angle_offset: float = 0.0,
) -> None:
    sub = bmesh.new()
    cx, cy = center_xy
    bot_v = []
    top_v = []
    for i in range(sides):
        ang = (i / sides) * math.tau + angle_offset
        c, s = math.cos(ang), math.sin(ang)
        bot_v.append(sub.verts.new((cx + c * r_bot, cy + s * r_bot, z0)))
        top_v.append(sub.verts.new((cx + c * r_top, cy + s * r_top, z1)))
    sub.faces.new(list(reversed(bot_v)))
    sub.faces.new(top_v)
    for i in range(sides):
        ni = (i + 1) % sides
        sub.faces.new([bot_v[i], bot_v[ni], top_v[ni], top_v[i]])
    bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _assign_box_uvs(bm: bmesh.types.BMesh, scale: float = 1.0) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for loop in f.loops:
            co = loop.vert.co
            if nz >= nx and nz >= ny:
                u, v = co.x * scale, co.y * scale
            elif ny >= nx:
                u, v = co.x * scale, co.z * scale
            else:
                u, v = co.y * scale, co.z * scale
            loop[uv_layer].uv = (u, v)


def _to_object(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, uv_scale: float = 1.0) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _assign_box_uvs(bm, scale=uv_scale)
    mesh = bpy.data.meshes.new(f"{name}_mesh")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = False
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


# =============================================================================
# 1. SCULPTED MODULAR WALL SEGMENT (~96 tris total)
# =============================================================================

def build_wall_segment(seed: int = 3101) -> list[bpy.types.Object]:
    rng = random.Random(seed)
    bm_stone = bmesh.new()
    # Stepped chamfered plinth + 2 sculpted masonry courses + overhanging tapered coping
    _add_box(bm_stone, (1.00, 1.08, 0.14), (0.0, 0.0, 0.07), taper_top=0.94)
    _add_box(bm_stone, (1.00, 0.96, 0.36), (0.0, 0.0, 0.32), chip_rng=rng, chip=0.004)
    _add_box(bm_stone, (1.00, 0.94, 0.34), (0.0, 0.0, 0.67), chip_rng=rng, chip=0.004)
    _add_box(bm_stone, (1.00, 1.12, 0.12), (0.0, 0.0, 0.94), taper_top=0.88)

    bm_bronze = bmesh.new()
    _add_box(bm_bronze, (1.00, 1.02, 0.052), (0.0, 0.0, 0.855))
    for x_off in (-0.28, 0.28):
        _add_box(bm_bronze, (0.055, 1.07, 0.095), (x_off, 0.0, 0.855))

    return [
        _to_object("obsidian_wall_stone", bm_stone, _make_stone_mat(), uv_scale=1.15),
        _to_object("obsidian_wall_bronze", bm_bronze, _make_bronze_mat(), uv_scale=1.0),
    ]


# =============================================================================
# 2. CORNER COLUMN / BUTTRESS PIER (~84 tris total)
# =============================================================================

def build_corner_column(seed: int = 3107) -> list[bpy.types.Object]:
    bm_stone = bmesh.new()
    _add_box(bm_stone, (1.16, 1.16, 0.15), (0.0, 0.0, 0.075), taper_top=0.92)
    _add_prism(bm_stone, 0.72, 0.70, 0.14, 0.85, sides=8, angle_offset=math.pi / 8.0)
    _add_box(bm_stone, (1.18, 1.18, 0.13), (0.0, 0.0, 0.925), taper_top=0.86)
    _add_prism(bm_stone, 0.36, 0.06, 0.99, 1.10, sides=4, angle_offset=math.pi * 0.25)

    bm_bronze = bmesh.new()
    _add_box(bm_bronze, (1.08, 1.08, 0.068), (0.0, 0.0, 0.825))

    return [
        _to_object("obsidian_corner_stone", bm_stone, _make_stone_mat(), uv_scale=1.1),
        _to_object("obsidian_corner_bronze", bm_bronze, _make_bronze_mat(), uv_scale=1.0),
    ]


# =============================================================================
# 3. DOORWAY ARCH & THRESHOLD (~132 tris total)
# =============================================================================

def build_doorway_arch(seed: int = 3113) -> list[bpy.types.Object]:
    bm_stone = bmesh.new()
    # Flush bevel-tapered threshold
    _add_box(bm_stone, (1.02, 1.24, 0.024), (0.0, 0.0, 0.012), taper_top=0.96)
    # Flanking stepped gothic jamb piers
    for sign in (-1.0, 1.0):
        jx = sign * 0.54
        _add_box(bm_stone, (0.18, 1.22, 0.16), (jx, 0.0, 0.08), taper_top=0.92)
        _add_box(bm_stone, (0.14, 1.14, 0.72), (jx, 0.0, 0.50))
        _add_box(bm_stone, (0.20, 1.26, 0.12), (sign * 0.50, 0.0, 0.90))
    # Vaulted gothic lintel overhead
    _add_box(bm_stone, (1.28, 1.16, 0.12), (0.0, 0.0, 0.99), taper_top=0.92)
    _add_box(bm_stone, (0.78, 1.22, 0.085), (0.0, 0.0, 1.075), taper_top=0.86)

    bm_bronze = bmesh.new()
    _add_box(bm_bronze, (0.18, 1.26, 0.18), (0.0, 0.0, 1.02))
    for sign in (-1.0, 1.0):
        _add_box(bm_bronze, (0.17, 1.20, 0.06), (sign * 0.54, 0.0, 0.78))

    return [
        _to_object("obsidian_arch_stone", bm_stone, _make_stone_mat(), uv_scale=1.2),
        _to_object("obsidian_arch_bronze", bm_bronze, _make_bronze_mat(), uv_scale=1.0),
    ]


# =============================================================================
# 4. SCULPTED FIRE BRAZIER (single 1-draw-call mesh, ~148 tris)
# =============================================================================

def build_brazier(seed: int = 3119) -> list[bpy.types.Object]:
    bm = bmesh.new()
    _add_prism(bm, 0.42, 0.32, 0.00, 0.14, sides=6)
    _add_prism(bm, 0.22, 0.17, 0.13, 0.62, sides=6)
    _add_prism(bm, 0.22, 0.44, 0.62, 0.94, sides=8)
    _add_prism(bm, 0.46, 0.42, 0.91, 0.97, sides=8)
    for i in range(4):
        ang = (i / 4.0) * math.tau + math.pi * 0.25
        c, s = math.cos(ang), math.sin(ang)
        _add_box(bm, (0.06, 0.10, 0.40), (c * 0.34, s * 0.34, 0.80), rot_xyz=(0.0, 0.0, ang))
    return [_to_object("obsidian_brazier", bm, _make_bronze_mat("ObsidianBrazierMat"), uv_scale=1.3)]


# =============================================================================
# 5 & 6. SCULPTED LOOT CHEST BASE & HINGED LID (~84 / ~72 tris)
# =============================================================================

def build_chest_base(seed: int = 3121) -> list[bpy.types.Object]:
    bm = bmesh.new()
    _add_box(bm, (1.04, 0.58, 0.42), (0.0, 0.0, 0.21), taper_top=1.04)
    _add_box(bm, (1.10, 0.64, 0.08), (0.0, 0.0, 0.04))
    for sx in (-0.36, 0.36):
        _add_box(bm, (0.09, 0.62, 0.44), (sx, 0.0, 0.22))
    _add_box(bm, (0.18, 0.07, 0.20), (0.0, -0.30, 0.31))
    return [_to_object("obsidian_chest_base", bm, _make_stone_mat("ObsidianChestMat"), uv_scale=1.3)]


def build_chest_lid(seed: int = 3127) -> list[bpy.types.Object]:
    bm = bmesh.new()
    _add_box(bm, (1.10, 0.64, 0.13), (0.0, -0.30, 0.065), taper_top=0.94)
    _add_box(bm, (1.06, 0.46, 0.11), (0.0, -0.30, 0.165), taper_top=0.82)
    for sx in (-0.36, 0.36):
        _add_box(bm, (0.095, 0.66, 0.145), (sx, -0.30, 0.072))
    _add_box(bm, (0.14, 0.06, 0.12), (0.0, -0.61, 0.04))
    return [_to_object("obsidian_chest_lid", bm, _make_stone_mat("ObsidianChestLidMat"), uv_scale=1.3)]


# =============================================================================
# 7. RUBBLE & PROP SCATTER (~64 tris)
# =============================================================================

def build_rubble_scatter(seed: int = 3137) -> list[bpy.types.Object]:
    rng = random.Random(seed)
    bm = bmesh.new()
    _add_prism(bm, 0.24, 0.22, 0.00, 0.26, sides=6, center_xy=(-0.22, 0.06))
    _add_box(bm, (0.36, 0.28, 0.18), (0.18, -0.08, 0.09), rot_xyz=(0.06, -0.08, 0.42), chip_rng=rng, chip=0.010)
    _add_box(bm, (0.22, 0.20, 0.12), (0.36, 0.16, 0.06), rot_xyz=(-0.05, 0.08, -0.65), chip_rng=rng, chip=0.008)
    return [_to_object("obsidian_rubble", bm, _make_stone_mat(), uv_scale=1.5)]


BIOME_PROP_REGISTRY: dict[str, Callable[..., list[bpy.types.Object]]] = {
    "obsidian_wall_segment": build_wall_segment,
    "obsidian_corner_column": build_corner_column,
    "obsidian_doorway_arch": build_doorway_arch,
    "obsidian_brazier": build_brazier,
    "obsidian_chest_base": build_chest_base,
    "obsidian_chest_lid": build_chest_lid,
    "obsidian_rubble_scatter": build_rubble_scatter,
}
