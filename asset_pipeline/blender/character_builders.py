"""Sculptural Death's Door-inspired rigged character & gear builders.

All 6 characters (3 hero classes + 3 cave/rupture enemies) share:
  - Canonical RiftideHeroRig armature (character_rig.py)
  - Shared material_families_v2.json templates (no bespoke shaders)
  - Clean rigid-bone vertex groups (zero auto-weight pinching or broken silhouettes)
  - Readable chunky proportions tuned for 80-150px top-down gameplay scale
"""

from __future__ import annotations

import math
from typing import Any

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

from geometry_builders import _add_beveled_box


def _make_part_obj(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    bone_name: str,
    *,
    flat: bool = False,
) -> bpy.types.Object:
    """Convert bmesh to mesh object with a clean 1.0 vertex group bound to bone_name."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}_mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = not flat

    vg = obj.vertex_groups.new(name=bone_name)
    vg.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
    return obj


def _add_prism(
    bm: bmesh.types.BMesh,
    radius_bot: float,
    radius_top: float,
    height: float,
    center: tuple[float, float, float],
    segments: int = 8,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    sub = bmesh.new()
    bmesh.ops.create_cone(
        sub,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius_bot,
        radius2=radius_top,
        depth=height,
    )
    m = Matrix.Translation(Vector(center)) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(sub, matrix=m, verts=sub.verts)
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _add_faceted_sphere(
    bm: bmesh.types.BMesh,
    radius: float,
    center: tuple[float, float, float],
    scale_xyz: tuple[float, float, float] = (1.0, 1.0, 1.0),
    subdivs: int = 1,
) -> None:
    sub = bmesh.new()
    bmesh.ops.create_icosphere(sub, subdivisions=subdivs, radius=radius)
    for v in sub.verts:
        v.co.x = v.co.x * scale_xyz[0] + center[0]
        v.co.y = v.co.y * scale_xyz[1] + center[1]
        v.co.z = v.co.z * scale_xyz[2] + center[2]
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _build_base_humanoid_limbs(
    prefix: str,
    mats: dict[str, bpy.types.Material],
    *,
    tunic_mat: str,
    boot_mat: str,
    arm_mat: str,
    cloak_mat: str | None = "cloth_cloak",
    bulk: float = 1.0,
) -> list[bpy.types.Object]:
    """Build shared Death's Door-proportioned chunky torso, legs, arms, and cloak."""
    parts: list[bpy.types.Object] = []

    # Pelvis / flowing sculpted tunic coat hem (Death's Door tapered cloak silhouette!)
    bm_hips = bmesh.new()
    _add_prism(bm_hips, 0.34 * bulk, 0.25 * bulk, 0.42, (0.0, 0.0, 0.86), segments=8)
    parts.append(_make_part_obj(f"{prefix}_hips", bm_hips, mats[tunic_mat], "hips"))

    # Tapered sculptural chest / mantle torso
    bm_ch = bmesh.new()
    _add_prism(bm_ch, 0.26 * bulk, 0.32 * bulk, 0.46, (0.0, 0.0, 1.32), segments=8)
    parts.append(_make_part_obj(f"{prefix}_chest", bm_ch, mats[tunic_mat], "chest"))

    # Flowing sculptural traveler cloak behind shoulders (+Y is back)
    if cloak_mat:
        bm_cl = bmesh.new()
        _add_beveled_box(
            bm_cl,
            (0.66 * bulk, 0.14, 0.96),
            (0.0, 0.21 * bulk, 1.00),
            bevel=0.035,
            rot_euler=(0.16, 0.0, 0.0),
            taper_top=0.68,
        )
        parts.append(_make_part_obj(f"{prefix}_cloak", bm_cl, mats[cloak_mat], "cloak"))

    # Tapered rounded arms (right = -X, left = +X)
    for side, sgn in (("r", -1.0), ("l", 1.0)):
        bm_ua = bmesh.new()
        _add_prism(bm_ua, 0.095 * bulk, 0.115 * bulk, 0.34, (sgn * 0.31 * bulk, 0.0, 1.34), segments=7)
        parts.append(_make_part_obj(f"{prefix}_uarm_{side}", bm_ua, mats[arm_mat], f"upperarm.{side}"))

        bm_fa = bmesh.new()
        _add_prism(bm_fa, 0.075 * bulk, 0.090 * bulk, 0.30, (sgn * 0.35 * bulk, -0.07, 1.04), segments=7)
        parts.append(_make_part_obj(f"{prefix}_farm_{side}", bm_fa, mats[boot_mat], f"forearm.{side}"))

    # Tapered legs & chunky boots anchored cleanly to Z = 0.0
    for side, sgn in (("r", -1.0), ("l", 1.0)):
        bm_th = bmesh.new()
        _add_prism(bm_th, 0.095 * bulk, 0.115 * bulk, 0.40, (sgn * 0.14 * bulk, 0.0, 0.64), segments=7)
        parts.append(_make_part_obj(f"{prefix}_thigh_{side}", bm_th, mats[tunic_mat], f"thigh.{side}"))

        bm_sh = bmesh.new()
        _add_prism(bm_sh, 0.082 * bulk, 0.095 * bulk, 0.38, (sgn * 0.14 * bulk, 0.01, 0.28), segments=7)
        parts.append(_make_part_obj(f"{prefix}_shin_{side}", bm_sh, mats[boot_mat], f"shin.{side}"))

        bm_ft = bmesh.new()
        _add_beveled_box(bm_ft, (0.16 * bulk, 0.27 * bulk, 0.12), (sgn * 0.14 * bulk, -0.05, 0.06), bevel=0.025)
        parts.append(_make_part_obj(f"{prefix}_foot_{side}", bm_ft, mats[boot_mat], f"foot.{side}"))

    return parts


def build_char_knight_01(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Sword & Shield adventurer: dark traveler cloak, forged steel cuirass/helm, glowing rune blade & buckler."""
    parts = _build_base_humanoid_limbs(
        "knight", mats, tunic_mat="armor_steel", boot_mat="leather_gear", arm_mat="iron_dark", cloak_mat="cloth_cloak"
    )

    # Chunky pauldrons on upper arms
    for side, sgn in (("r", -1.0), ("l", 1.0)):
        bm_p = bmesh.new()
        _add_beveled_box(bm_p, (0.26, 0.26, 0.20), (sgn * 0.35, 0.0, 1.50), bevel=0.035, taper_top=0.80)
        parts.append(_make_part_obj(f"knight_pauldron_{side}", bm_p, mats["armor_steel"], f"upperarm.{side}"))

    # Iconic chunky visored traveler knight helm + glowing eye slit
    bm_h = bmesh.new()
    _add_beveled_box(bm_h, (0.36, 0.38, 0.36), (0.0, -0.01, 1.78), bevel=0.055, taper_top=0.86)
    _add_beveled_box(bm_h, (0.10, 0.36, 0.16), (0.0, 0.03, 1.98), bevel=0.025, taper_top=0.6)
    parts.append(_make_part_obj("knight_helm", bm_h, mats["armor_steel"], "head"))

    bm_vis = bmesh.new()
    _add_beveled_box(bm_vis, (0.24, 0.06, 0.06), (0.0, -0.20, 1.79), bevel=0.01)
    parts.append(_make_part_obj("knight_visor", bm_vis, mats["lantern_amber"], "head"))

    # Glowing crimson/amber rune broadsword in handslot.r (-X, pointing forward -Y)
    bm_hilt = bmesh.new()
    _add_beveled_box(bm_hilt, (0.07, 0.24, 0.07), (-0.36, -0.18, 0.90), bevel=0.01)
    _add_beveled_box(bm_hilt, (0.26, 0.07, 0.09), (-0.36, -0.32, 0.90), bevel=0.012)
    parts.append(_make_part_obj("knight_sword_hilt", bm_hilt, mats["iron_dark"], "handslot.r"))

    bm_blade = bmesh.new()
    _add_beveled_box(bm_blade, (0.11, 0.92, 0.045), (-0.36, -0.80, 0.90), bevel=0.012)
    parts.append(_make_part_obj("knight_sword_blade", bm_blade, mats["enemy_glow"], "handslot.r", flat=True))

    # Forged iron heater shield on forearm.l (+X)
    bm_sh = bmesh.new()
    _add_beveled_box(bm_sh, (0.09, 0.56, 0.68), (0.48, -0.14, 1.04), bevel=0.025, taper_top=1.12)
    parts.append(_make_part_obj("knight_shield", bm_sh, mats["iron_dark"], "forearm.l"))

    bm_boss = bmesh.new()
    _add_beveled_box(bm_boss, (0.06, 0.22, 0.24), (0.53, -0.14, 1.08), bevel=0.015)
    parts.append(_make_part_obj("knight_shield_boss", bm_boss, mats["armor_steel"], "forearm.l"))

    return parts


def build_char_ranger_01(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Ranger adventurer: olive-moss hooded explorer cloak, leather quiver, recurve bow with teal glow."""
    parts = _build_base_humanoid_limbs(
        "ranger", mats, tunic_mat="cloth_cloak", boot_mat="leather_gear", arm_mat="cloth_canvas", cloak_mat="stone_moss", bulk=0.92
    )

    # Pointed ranger hood + scarf
    bm_hd = bmesh.new()
    _add_beveled_box(bm_hd, (0.36, 0.42, 0.36), (0.0, 0.02, 1.78), bevel=0.06, taper_top=0.72)
    _add_beveled_box(bm_hd, (0.24, 0.22, 0.20), (0.0, 0.22, 1.84), bevel=0.04, rot_euler=(0.35, 0.0, 0.0), taper_top=0.45)
    parts.append(_make_part_obj("ranger_hood", bm_hd, mats["stone_moss"], "head"))

    bm_face = bmesh.new()
    _add_beveled_box(bm_face, (0.20, 0.06, 0.14), (0.0, -0.18, 1.76), bevel=0.015)
    parts.append(_make_part_obj("ranger_eyes", bm_face, mats["crystal_teal"], "head"))

    # Quiver on back
    bm_q = bmesh.new()
    _add_prism(bm_q, 0.09, 0.11, 0.56, (0.14, 0.24, 1.32), segments=6, rot_euler=(0.12, -0.35, 0.0))
    parts.append(_make_part_obj("ranger_quiver", bm_q, mats["leather_gear"], "chest"))

    # Stylized recurve bow in left hand (+X) with glowing teal bowstring
    bm_bow = bmesh.new()
    _add_beveled_box(bm_bow, (0.06, 0.14, 0.46), (0.36, -0.26, 0.94), bevel=0.012)
    _add_beveled_box(bm_bow, (0.055, 0.12, 0.42), (0.36, -0.18, 1.32), bevel=0.012, rot_euler=(-0.42, 0.0, 0.0))
    _add_beveled_box(bm_bow, (0.055, 0.12, 0.42), (0.36, -0.18, 0.56), bevel=0.012, rot_euler=(0.42, 0.0, 0.0))
    parts.append(_make_part_obj("ranger_bow", bm_bow, mats["wood_planks"], "handslot.l"))

    bm_str = bmesh.new()
    _add_beveled_box(bm_str, (0.025, 0.03, 1.02), (0.36, -0.06, 0.94), bevel=0.0)
    parts.append(_make_part_obj("ranger_bowstring", bm_str, mats["crystal_teal"], "handslot.l", flat=True))

    return parts


def build_char_mage_01(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Mage adventurer: pointed traveler wizard hat/hood, sweeping layered robes, glowing teal crystal staff."""
    parts = _build_base_humanoid_limbs(
        "mage", mats, tunic_mat="cloth_cloak", boot_mat="cloth_canvas", arm_mat="cloth_cloak", cloak_mat="cloth_cloak", bulk=0.94
    )

    # Wide shoulder mantle
    bm_m = bmesh.new()
    _add_beveled_box(bm_m, (0.72, 0.48, 0.18), (0.0, 0.0, 1.54), bevel=0.04, taper_top=0.78)
    parts.append(_make_part_obj("mage_mantle", bm_m, mats["cloth_canvas"], "chest"))

    # Iconic pointed Death's Door-inspired traveler hat + glowing eyes
    bm_hat = bmesh.new()
    _add_prism(bm_hat, 0.36, 0.24, 0.10, (0.0, 0.0, 1.84), segments=8)
    _add_prism(bm_hat, 0.22, 0.03, 0.48, (0.0, 0.06, 2.08), segments=7, rot_euler=(0.24, 0.0, 0.0))
    parts.append(_make_part_obj("mage_hat", bm_hat, mats["cloth_cloak"], "head"))

    bm_h = bmesh.new()
    _add_faceted_sphere(bm_h, 0.18, (0.0, -0.02, 1.72))
    parts.append(_make_part_obj("mage_head", bm_h, mats["iron_dark"], "head"))

    bm_eyes = bmesh.new()
    _add_beveled_box(bm_eyes, (0.18, 0.05, 0.06), (0.0, -0.19, 1.74), bevel=0.01)
    parts.append(_make_part_obj("mage_eyes", bm_eyes, mats["crystal_teal"], "head"))

    # Wooden spell staff crowned with faceted glowing teal rupture crystal in handslot.r
    bm_st = bmesh.new()
    _add_prism(bm_st, 0.04, 0.055, 1.65, (-0.36, -0.22, 1.15), segments=6, rot_euler=(0.12, 0.0, 0.0))
    parts.append(_make_part_obj("mage_staff_wood", bm_st, mats["wood_planks"], "handslot.r"))

    bm_orb = bmesh.new()
    _add_faceted_sphere(bm_orb, 0.16, (-0.36, -0.32, 1.98), scale_xyz=(0.85, 0.85, 1.35), subdivs=1)
    parts.append(_make_part_obj("mage_staff_crystal", bm_orb, mats["crystal_teal"], "handslot.r", flat=True))

    return parts


def build_enemy_skirmisher_01(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Rupture Skirmisher (replaces skeleton_minion): stone-chitin stalker, glowing coral core, twin blades."""
    parts = _build_base_humanoid_limbs(
        "skirmisher", mats, tunic_mat="enemy_chitin", boot_mat="iron_dark", arm_mat="enemy_chitin", cloak_mat=None, bulk=0.88
    )

    # Angular stone mask head + glowing coral eye core
    bm_hd = bmesh.new()
    _add_beveled_box(bm_hd, (0.34, 0.34, 0.32), (0.0, -0.05, 1.74), bevel=0.04, taper_top=0.72)
    for sgn in (-1.0, 1.0):
        _add_beveled_box(bm_hd, (0.09, 0.09, 0.24), (sgn * 0.15, 0.02, 1.96), bevel=0.015, rot_euler=(0.2, sgn * 0.3, 0.0), taper_top=0.35)
    parts.append(_make_part_obj("skirmisher_head", bm_hd, mats["stone_moss"], "head", flat=True))

    bm_core = bmesh.new()
    _add_beveled_box(bm_core, (0.20, 0.08, 0.08), (0.0, -0.22, 1.75), bevel=0.01)
    _add_beveled_box(bm_core, (0.16, 0.08, 0.18), (0.0, -0.18, 1.34), bevel=0.01)
    parts.append(_make_part_obj("skirmisher_glow", bm_core, mats["enemy_glow"], "chest", flat=True))

    # Twin jagged iron blades
    for side, sgn in (("r", -1.0), ("l", 1.0)):
        bm_d = bmesh.new()
        _add_beveled_box(bm_d, (0.08, 0.62, 0.045), (sgn * 0.36, -0.46, 0.90), bevel=0.01)
        parts.append(_make_part_obj(f"skirmisher_blade_{side}", bm_d, mats["iron_dark"], f"handslot.{side}", flat=True))

    return parts


def build_enemy_warden_01(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Cavern Warden (replaces skeleton_warrior & barbarian boss): hulking mossy stone guardian + heavy rune maul."""
    parts = _build_base_humanoid_limbs(
        "warden", mats, tunic_mat="enemy_chitin", boot_mat="iron_dark", arm_mat="stone_moss", cloak_mat="cloth_cloak", bulk=1.28
    )

    # Massive boulder-like pauldrons
    for side, sgn in (("r", -1.0), ("l", 1.0)):
        bm_p = bmesh.new()
        _add_beveled_box(bm_p, (0.40, 0.40, 0.32), (sgn * 0.48, 0.0, 1.56), bevel=0.055, taper_top=0.78)
        parts.append(_make_part_obj(f"warden_pauldron_{side}", bm_p, mats["stone_moss"], f"upperarm.{side}", flat=True))

    # Horned stone monolith helm + glowing furnace visor
    bm_hd = bmesh.new()
    _add_beveled_box(bm_hd, (0.44, 0.44, 0.42), (0.0, -0.02, 1.84), bevel=0.055, taper_top=0.82)
    for sgn in (-1.0, 1.0):
        _add_beveled_box(bm_hd, (0.12, 0.14, 0.36), (sgn * 0.24, 0.0, 2.08), bevel=0.02, rot_euler=(0.15, sgn * 0.38, 0.0), taper_top=0.30)
    parts.append(_make_part_obj("warden_helm", bm_hd, mats["stone_moss"], "head", flat=True))

    bm_g = bmesh.new()
    _add_beveled_box(bm_g, (0.28, 0.08, 0.08), (0.0, -0.24, 1.84), bevel=0.01)
    _add_beveled_box(bm_g, (0.24, 0.10, 0.26), (0.0, -0.23, 1.36), bevel=0.015)
    parts.append(_make_part_obj("warden_core", bm_g, mats["enemy_glow"], "chest", flat=True))

    # Massive two-handed forged iron & rune war maul in handslot.r
    bm_haft = bmesh.new()
    _add_prism(bm_haft, 0.055, 0.06, 1.55, (-0.42, -0.45, 0.96), segments=6, rot_euler=(math.pi * 0.42, 0.0, 0.0))
    _add_beveled_box(bm_haft, (0.42, 0.44, 0.42), (-0.42, -1.12, 1.08), bevel=0.045)
    parts.append(_make_part_obj("warden_maul", bm_haft, mats["iron_dark"], "handslot.r", flat=True))

    bm_mg = bmesh.new()
    _add_beveled_box(bm_mg, (0.46, 0.18, 0.18), (-0.42, -1.12, 1.08), bevel=0.02)
    parts.append(_make_part_obj("warden_maul_glow", bm_mg, mats["enemy_glow"], "handslot.r", flat=True))

    return parts


def build_enemy_acolyte_01(mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Rupture Acolyte (replaces skeleton_mage): hooded cultist caster with glowing coral rupture orb staff."""
    parts = _build_base_humanoid_limbs(
        "acolyte", mats, tunic_mat="cloth_cloak", boot_mat="enemy_chitin", arm_mat="cloth_cloak", cloak_mat="cloth_cloak", bulk=0.92
    )

    # Tall pointed cultist cowl seated cleanly onto shoulders + coral eye slit
    bm_hd = bmesh.new()
    _add_prism(bm_hd, 0.30, 0.05, 0.62, (0.0, 0.03, 1.84), segments=7, rot_euler=(0.18, 0.0, 0.0))
    parts.append(_make_part_obj("acolyte_hood", bm_hd, mats["enemy_chitin"], "head"))

    bm_e = bmesh.new()
    _add_beveled_box(bm_e, (0.18, 0.06, 0.07), (0.0, -0.20, 1.70), bevel=0.01)
    parts.append(_make_part_obj("acolyte_eyes", bm_e, mats["enemy_glow"], "head"))

    # Iron caster rod + floating glowing coral orb
    bm_rod = bmesh.new()
    _add_prism(bm_rod, 0.038, 0.05, 1.62, (-0.36, -0.22, 1.14), segments=6, rot_euler=(0.12, 0.0, 0.0))
    parts.append(_make_part_obj("acolyte_rod", bm_rod, mats["iron_dark"], "handslot.r"))

    bm_orb = bmesh.new()
    _add_faceted_sphere(bm_orb, 0.18, (-0.36, -0.32, 2.02), subdivs=1)
    parts.append(_make_part_obj("acolyte_orb", bm_orb, mats["enemy_glow"], "handslot.r", flat=True))

    return parts


CHARACTER_BUILDERS = {
    "char_knight_01": build_char_knight_01,
    "char_ranger_01": build_char_ranger_01,
    "char_mage_01": build_char_mage_01,
    "enemy_skirmisher_01": build_enemy_skirmisher_01,
    "enemy_warden_01": build_enemy_warden_01,
    "enemy_acolyte_01": build_enemy_acolyte_01,
}
