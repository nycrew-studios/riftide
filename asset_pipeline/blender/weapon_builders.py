"""Clean, undeformed stylized 1-draw-call Blender weapon & shield builders for Riftide.

Every weapon uses a SINGLE compact palette-atlas PBR material (1 albedo + 1 ORM + optional 1 emissive)
so every weapon renders in 1 single draw call with crisp metallic steel, warm leather, tarnished bronze,
and glowing runes/crystals.

Also exposes `WEAPON_REGISTRY` so both standalone runtime GLB export (`build_weapon.py`) and
rig-embedded enemy/preview socketing (`rig_apose_character.py`) share one canonical socket frame.
"""

from __future__ import annotations

import math
from typing import Any, Callable

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def _make_atlas_material(
    name: str,
    slots: list[dict[str, object]],
    family: str = "armor_steel",
) -> bpy.types.Material:
    """Create 1 single glTF-clean PBR material packing up to N material swatches horizontally along U."""
    n = max(1, len(slots))
    slot_w = 16
    w = n * slot_w
    h = 4

    col_pixels = [0.0] * (w * h * 4)
    orm_pixels = [0.0] * (w * h * 4)
    em_pixels = [0.0] * (w * h * 4)
    has_emissive = False

    for idx, sl in enumerate(slots):
        rgba = sl["base"]  # type: ignore[index]
        rough = float(sl.get("roughness", 0.45))  # type: ignore[arg-type]
        metal = float(sl.get("metallic", 0.25))  # type: ignore[arg-type]
        em = sl.get("emissive")
        if em is not None:
            has_emissive = True
        for y in range(h):
            for x in range(idx * slot_w, (idx + 1) * slot_w):
                off = (y * w + x) * 4
                col_pixels[off : off + 4] = rgba  # type: ignore[assignment]
                orm_pixels[off : off + 4] = (1.0, rough, metal, 1.0)
                em_pixels[off : off + 4] = em if em is not None else (0.0, 0.0, 0.0, 1.0)  # type: ignore[assignment]

    img_col = bpy.data.images.new(f"{name}_albedo", width=w, height=h, alpha=True)
    img_col.pixels = col_pixels
    img_col.pack()

    img_orm = bpy.data.images.new(f"{name}_orm", width=w, height=h, alpha=True)
    img_orm.colorspace_settings.name = "Non-Color"
    img_orm.pixels = orm_pixels
    img_orm.pack()

    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        n_col = nt.nodes.new("ShaderNodeTexImage")
        n_col.image = img_col
        n_col.interpolation = "Closest"
        nt.links.new(n_col.outputs["Color"], bsdf.inputs["Base Color"])

        n_orm = nt.nodes.new("ShaderNodeTexImage")
        n_orm.image = img_orm
        n_orm.interpolation = "Closest"
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(n_orm.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

        if has_emissive:
            img_em = bpy.data.images.new(f"{name}_emissive", width=w, height=h, alpha=True)
            img_em.pixels = em_pixels
            img_em.pack()
            n_em = nt.nodes.new("ShaderNodeTexImage")
            n_em.image = img_em
            n_em.interpolation = "Closest"
            nt.links.new(n_em.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = 2.2

    mat["material_family"] = family
    mat["style_version"] = "3.0_hades"
    return mat


def _add_part(
    bm: bmesh.types.BMesh,
    sub: bmesh.types.BMesh,
    slot_idx: int,
    slot_count: int,
    xform: Matrix | None = None,
    bevel: float = 0.0,
) -> None:
    bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
    if bevel > 0.0:
        bmesh.ops.bevel(
            sub,
            geom=list(sub.edges),
            offset=bevel,
            segments=1,
            affect="EDGES",
            clamp_overlap=True,
        )
    if xform is not None:
        bmesh.ops.transform(sub, matrix=xform, verts=sub.verts)

    uv_layer = bm.loops.layers.uv.verify()
    u_center = (slot_idx + 0.5) / float(slot_count)
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            nf = bm.faces.new([vmap[v] for v in f.verts])
            nf.material_index = 0
            for loop in nf.loops:
                loop[uv_layer].uv = (u_center, 0.5)
        except ValueError:
            pass
    sub.free()


def _box_bmesh(sx: float, sy: float, sz: float) -> bmesh.types.BMesh:
    sub = bmesh.new()
    bmesh.ops.create_cube(sub, size=1.0)
    for v in sub.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    return sub


def _cyl_bmesh(r_bot: float, r_top: float, h: float, segs: int = 8) -> bmesh.types.BMesh:
    sub = bmesh.new()
    bmesh.ops.create_cone(
        sub,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=h,
    )
    return sub


def _finalize_weapon(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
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
# SWORDS (T1 Charter Steel, T2 Crimson Runeblade, T3 Belfry Gilded Greatsword)
# =============================================================================

def _build_sword_variant(
    name: str,
    *,
    mat_name: str,
    blade_rgba: tuple[float, float, float, float],
    guard_rgba: tuple[float, float, float, float],
    grip_rgba: tuple[float, float, float, float],
    rune_rgba: tuple[float, float, float, float] | None = None,
    rune_emissive: tuple[float, float, float, float] | None = None,
    blade_scale: float = 1.0,
    width_scale: float = 1.0,
    winged_guard: bool = False,
) -> bpy.types.Object:
    slots: list[dict[str, object]] = [
        {"base": blade_rgba, "roughness": 0.28, "metallic": 0.82},  # 0: blade steel
        {"base": guard_rgba, "roughness": 0.40, "metallic": 0.72},  # 1: guard / pommel
        {"base": grip_rgba, "roughness": 0.78, "metallic": 0.05},  # 2: leather grip
    ]
    if rune_rgba is not None:
        sl: dict[str, object] = {"base": rune_rgba, "roughness": 0.22, "metallic": 0.20}
        if rune_emissive is not None:
            sl["emissive"] = rune_emissive
        slots.append(sl)

    mat = _make_atlas_material(mat_name, slots, family="armor_steel")
    n_slots = len(slots)
    bm = bmesh.new()

    # Longer two-handed heavy longsword grip (0.38m) + pommel counterweight
    _add_part(bm, _cyl_bmesh(0.036, 0.048, 0.075, segs=6), 1, n_slots, Matrix.Translation((0.0, 0.0, -0.285)), bevel=0.005)
    _add_part(bm, _cyl_bmesh(0.048, 0.014, 0.045, segs=6), 1, n_slots, Matrix.Translation((0.0, 0.0, -0.340)))
    _add_part(bm, _cyl_bmesh(0.025, 0.028, 0.39, segs=8), 2, n_slots, Matrix.Translation((0.0, 0.0, -0.055)))
    _add_part(bm, _box_bmesh(0.115 * width_scale, 0.082, 0.072), 1, n_slots, Matrix.Translation((0.0, 0.0, 0.155)), bevel=0.008)

    wing_len = (0.195 if winged_guard else 0.165) * width_scale
    for sign in (-1.0, 1.0):
        wing = _box_bmesh(wing_len, 0.046, 0.042)
        xm = (
            Matrix.Translation((sign * (0.112 + wing_len * 0.12), 0.0, 0.168))
            @ Euler((0.0, sign * math.radians(-20.0 if winged_guard else -14.0), 0.0), "XYZ").to_matrix().to_4x4()
        )
        _add_part(bm, wing, 1, n_slots, xm, bevel=0.006)
        if winged_guard:
            spike = _cyl_bmesh(0.024, 0.004, 0.13, segs=4)
            sx = Matrix.Translation((sign * (0.225 * width_scale), 0.0, 0.23)) @ Euler((0.0, sign * math.radians(-28.0), 0.0), "XYZ").to_matrix().to_4x4()
            _add_part(bm, spike, 1, n_slots, sx)

    if n_slots > 3:
        _add_part(
            bm,
            _box_bmesh(0.044, 0.088, 0.044),
            3,
            n_slots,
            Matrix.Translation((0.0, 0.0, 0.155)) @ Euler((0.0, math.radians(45.0), 0.0), "XYZ").to_matrix().to_4x4(),
        )

    sub = bmesh.new()
    # Heavy two-handed longsword / greatsword blade proportions
    b_scale = blade_scale * 1.15
    sections = [
        (0.185, 0.076 * width_scale, 0.023),
        (0.185 + 0.155 * b_scale, 0.086 * width_scale, 0.023),
        (0.185 + 0.625 * b_scale, 0.078 * width_scale, 0.020),
        (0.185 + 0.965 * b_scale, 0.064 * width_scale, 0.017),
        (0.185 + 1.105 * b_scale, 0.034 * width_scale, 0.010),
    ]
    rings = []
    for z, hw, ht in sections:
        rings.append(
            (
                sub.verts.new((-hw, 0.0, z)),
                sub.verts.new((0.0, ht, z)),
                sub.verts.new((hw, 0.0, z)),
                sub.verts.new((0.0, -ht, z)),
            )
        )
    tip = sub.verts.new((0.0, 0.0, 0.185 + 1.205 * b_scale))
    sub.faces.new(list(reversed(rings[0])))
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            nk = (k + 1) % 4
            sub.faces.new([r0[k], r0[nk], r1[nk], r1[k]])
    last = rings[-1]
    for k in range(4):
        nk = (k + 1) % 4
        sub.faces.new([last[k], last[nk], tip])
    _add_part(bm, sub, 0, n_slots)

    if n_slots > 3:
        _add_part(bm, _box_bmesh(0.042 * width_scale, 0.030, 0.86 * b_scale), 3, n_slots, Matrix.Translation((0.0, 0.0, 0.19 + 0.49 * b_scale)), bevel=0.004)
        for sign in (-1.0, 1.0):
            _add_part(bm, _box_bmesh(0.014, 0.016, 0.78 * b_scale), 3, n_slots, Matrix.Translation((sign * 0.056 * width_scale, 0.0, 0.19 + 0.47 * b_scale)))

    return _finalize_weapon(name, bm, mat)


def build_charter_sword(name: str = "weapon_charter_sword") -> bpy.types.Object:
    return _build_sword_variant(
        name,
        mat_name="CharterSwordAtlas",
        blade_rgba=(0.66, 0.70, 0.78, 1.0),
        guard_rgba=(0.30, 0.28, 0.30, 1.0),
        grip_rgba=(0.36, 0.21, 0.12, 1.0),
        blade_scale=0.92,
        width_scale=0.90,
    )


def build_crimson_runeblade(name: str = "weapon_crimson_runeblade") -> bpy.types.Object:
    return _build_sword_variant(
        name,
        mat_name="CrimsonRunebladeAtlas",
        blade_rgba=(0.60, 0.64, 0.72, 1.0),
        guard_rgba=(0.20, 0.21, 0.26, 1.0),
        grip_rgba=(0.34, 0.16, 0.10, 1.0),
        rune_rgba=(0.94, 0.14, 0.20, 1.0),
        rune_emissive=(1.0, 0.14, 0.22, 1.0),
        blade_scale=1.00,
        width_scale=1.00,
    )


def build_belfry_greatsword(name: str = "weapon_belfry_greatsword") -> bpy.types.Object:
    return _build_sword_variant(
        name,
        mat_name="BelfryGreatswordAtlas",
        blade_rgba=(0.82, 0.80, 0.76, 1.0),
        guard_rgba=(0.86, 0.65, 0.24, 1.0),
        grip_rgba=(0.24, 0.14, 0.30, 1.0),
        rune_rgba=(1.0, 0.78, 0.28, 1.0),
        rune_emissive=(1.0, 0.66, 0.18, 1.0),
        blade_scale=1.16,
        width_scale=1.14,
        winged_guard=True,
    )


# =============================================================================
# OFFHAND SHIELDS (T1 Buckler, T2 Charter Heater, T3 Gilded Aegis)
# =============================================================================

def _build_shield_variant(
    name: str,
    *,
    mat_name: str,
    body_rgba: tuple[float, float, float, float],
    rim_rgba: tuple[float, float, float, float],
    crest_rgba: tuple[float, float, float, float],
    emissive: tuple[float, float, float, float] | None = None,
    round_buckler: bool = False,
    w: float = 0.48,
    h: float = 0.68,
) -> bpy.types.Object:
    slots: list[dict[str, object]] = [
        {"base": body_rgba, "roughness": 0.56, "metallic": 0.42},
        {"base": rim_rgba, "roughness": 0.34, "metallic": 0.76},
        {"base": crest_rgba, "roughness": 0.28, "metallic": 0.50},
    ]
    if emissive is not None:
        slots[2]["emissive"] = emissive
    mat = _make_atlas_material(mat_name, slots, family="armor_steel")
    n_slots = len(slots)
    bm = bmesh.new()

    if round_buckler:
        # Face normal along +Y (shield points outward along handslot.l +Y)
        disc = _cyl_bmesh(w * 0.52, w * 0.52, 0.055, segs=10)
        _add_part(bm, disc, 0, n_slots, Matrix.Translation((0.0, 0.04, 0.0)) @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4(), bevel=0.006)
        rim = _cyl_bmesh(w * 0.56, w * 0.56, 0.036, segs=10)
        _add_part(bm, rim, 1, n_slots, Matrix.Translation((0.0, 0.035, 0.0)) @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())
        boss = _cyl_bmesh(0.095, 0.025, 0.065, segs=8)
        _add_part(bm, boss, 2, n_slots, Matrix.Translation((0.0, 0.085, 0.0)) @ Euler((math.radians(-90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())
    else:
        # Sculpted faceted Gothic heater/kite shield: face normal along +Y, top at +Z, tapered point at -Z
        half_w = w * 0.5
        half_h = h * 0.5
        t_thick = 0.052
        # 6-point heater silhouette in XZ plane (CCW when viewed from +Y)
        outline = [
            (-half_w * 0.92, half_h * 0.96),
            (0.0, half_h * 1.04),
            (half_w * 0.92, half_h * 0.96),
            (half_w * 0.86, -half_h * 0.08),
            (0.0, -half_h * 1.00),
            (-half_w * 0.86, -half_h * 0.08),
        ]
        sub = bmesh.new()
        back_v = [sub.verts.new((px, 0.015, pz)) for px, pz in outline]
        # Gently vaulted armored front face (center spine protrudes slightly further in +Y)
        front_v = [sub.verts.new((px, 0.015 + t_thick + (0.024 if abs(px) < 0.01 else 0.0), pz)) for px, pz in outline]
        center_f = sub.verts.new((0.0, 0.015 + t_thick + 0.042, half_h * 0.14))
        center_b = sub.verts.new((0.0, 0.010, half_h * 0.14))
        n_pts = len(outline)
        for i in range(n_pts):
            ni = (i + 1) % n_pts
            sub.faces.new([front_v[i], front_v[ni], center_f])
            sub.faces.new([back_v[ni], back_v[i], center_b])
            sub.faces.new([back_v[i], back_v[ni], front_v[ni], front_v[i]])
        _add_part(bm, sub, 0, n_slots, bevel=0.008)

        # Raised forged steel/gold rim following the exact heater perimeter
        rim_sub = bmesh.new()
        rim_out = [(px * 1.07, pz * 1.05) for px, pz in outline]
        rim_in = [(px * 0.84, pz * 0.84) for px, pz in outline]
        ro_b = [rim_sub.verts.new((px, 0.012, pz)) for px, pz in rim_out]
        ro_f = [rim_sub.verts.new((px, 0.015 + t_thick + 0.022, pz)) for px, pz in rim_out]
        ri_f = [rim_sub.verts.new((px, 0.015 + t_thick + 0.026, pz)) for px, pz in rim_in]
        for i in range(n_pts):
            ni = (i + 1) % n_pts
            rim_sub.faces.new([ro_b[i], ro_b[ni], ro_f[ni], ro_f[i]])
            rim_sub.faces.new([ro_f[i], ro_f[ni], ri_f[ni], ri_f[i]])
        _add_part(bm, rim_sub, 1, n_slots, bevel=0.004)

        # Bold faceted diamond rune boss + central ridge on shield face
        boss = _cyl_bmesh(w * 0.22, 0.015, 0.055, segs=4)
        _add_part(
            bm,
            boss,
            2,
            n_slots,
            Matrix.Translation((0.0, 0.095, half_h * 0.12))
            @ Euler((math.radians(-90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((0.85, 1.35, 1.0, 1.0)),
        )
        _add_part(bm, _box_bmesh(0.055, 0.045, h * 0.56), 1, n_slots, Matrix.Translation((0.0, 0.088, -half_h * 0.06)), bevel=0.006)
        _add_part(bm, _box_bmesh(w * 0.56, 0.045, 0.055), 1, n_slots, Matrix.Translation((0.0, 0.088, half_h * 0.14)), bevel=0.006)

    # Rear grip handle
    _add_part(bm, _cyl_bmesh(0.020, 0.020, 0.18, segs=6), 1, n_slots, Matrix.Translation((0.0, -0.02, 0.0)))
    return _finalize_weapon(name, bm, mat)


def build_buckler_shield(name: str = "weapon_buckler_shield") -> bpy.types.Object:
    return _build_shield_variant(
        name,
        mat_name="BucklerShieldAtlas",
        body_rgba=(0.42, 0.28, 0.17, 1.0),
        rim_rgba=(0.48, 0.52, 0.58, 1.0),
        crest_rgba=(0.74, 0.78, 0.84, 1.0),
        round_buckler=True,
        w=0.52,
    )


def build_heater_shield(name: str = "weapon_heater_shield") -> bpy.types.Object:
    return _build_shield_variant(
        name,
        mat_name="HeaterShieldAtlas",
        body_rgba=(0.24, 0.28, 0.38, 1.0),
        rim_rgba=(0.64, 0.68, 0.76, 1.0),
        crest_rgba=(0.82, 0.22, 0.26, 1.0),
        w=0.48,
        h=0.68,
    )


def build_gilded_aegis(name: str = "weapon_gilded_aegis") -> bpy.types.Object:
    return _build_shield_variant(
        name,
        mat_name="GildedAegisAtlas",
        body_rgba=(0.20, 0.22, 0.34, 1.0),
        rim_rgba=(0.88, 0.68, 0.26, 1.0),
        crest_rgba=(1.0, 0.76, 0.30, 1.0),
        emissive=(0.95, 0.64, 0.20, 1.0),
        w=0.56,
        h=0.78,
    )


# =============================================================================
# BOWS & ARROW (T1 Shortbow, T2 Huntress Bow, T3 Belfry Warbow + Arrow)
# =============================================================================

def _build_bow_variant(
    name: str,
    *,
    mat_name: str,
    wood_rgba: tuple[float, float, float, float],
    cuff_rgba: tuple[float, float, float, float],
    string_rgba: tuple[float, float, float, float],
    string_emissive: tuple[float, float, float, float] | None = None,
    scale_len: float = 1.0,
) -> bpy.types.Object:
    slots: list[dict[str, object]] = [
        {"base": wood_rgba, "roughness": 0.54, "metallic": 0.08},
        {"base": cuff_rgba, "roughness": 0.32, "metallic": 0.72},
        {"base": (0.24, 0.14, 0.09, 1.0), "roughness": 0.80, "metallic": 0.04},
        {"base": string_rgba, "roughness": 0.55, "metallic": 0.08},
    ]
    if string_emissive is not None:
        slots[3]["emissive"] = string_emissive
    mat = _make_atlas_material(mat_name, slots, family="wood")
    n_slots = len(slots)
    bm = bmesh.new()

    profile = [
        (-0.67 * scale_len, 0.14, 0.014),
        (-0.56 * scale_len, 0.17, 0.020),
        (-0.40 * scale_len, 0.07, 0.025),
        (-0.22 * scale_len, -0.02, 0.028),
        (-0.08 * scale_len, -0.04, 0.026),
        (0.00, -0.03, 0.026),
        (0.08 * scale_len, -0.04, 0.026),
        (0.22 * scale_len, -0.02, 0.028),
        (0.40 * scale_len, 0.07, 0.025),
        (0.56 * scale_len, 0.17, 0.020),
        (0.67 * scale_len, 0.14, 0.014),
    ]
    sub = bmesh.new()
    rings = []
    for z, y, rad in profile:
        rx, ry = rad * 0.72, rad * 1.15
        rings.append([sub.verts.new((math.cos(k / 6.0 * math.tau) * rx, y + math.sin(k / 6.0 * math.tau) * ry, z)) for k in range(6)])
    sub.faces.new(list(reversed(rings[0])))
    sub.faces.new(rings[-1])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(6):
            nk = (k + 1) % 6
            sub.faces.new([r0[k], r0[nk], r1[nk], r1[k]])
    _add_part(bm, sub, 0, n_slots)

    _add_part(bm, _cyl_bmesh(0.028, 0.028, 0.18, segs=8), 2, n_slots, Matrix.Translation((0.0, -0.032, 0.0)))
    for sign in (-1.0, 1.0):
        _add_part(bm, _cyl_bmesh(0.030, 0.027, 0.055, segs=6), 1, n_slots, Matrix.Translation((0.0, -0.01, sign * 0.24 * scale_len)))
        _add_part(bm, _cyl_bmesh(0.018, 0.008, 0.05, segs=6), 1, n_slots, Matrix.Translation((0.0, 0.14, sign * 0.68 * scale_len)))
    _add_part(bm, _cyl_bmesh(0.006, 0.006, 1.32 * scale_len, segs=6), 3, n_slots, Matrix.Translation((0.0, 0.145, 0.0)))

    return _finalize_weapon(name, bm, mat)


def build_shortbow(name: str = "weapon_shortbow") -> bpy.types.Object:
    return _build_bow_variant(
        name,
        mat_name="ShortbowAtlas",
        wood_rgba=(0.54, 0.36, 0.20, 1.0),
        cuff_rgba=(0.52, 0.54, 0.58, 1.0),
        string_rgba=(0.86, 0.84, 0.78, 1.0),
        scale_len=0.88,
    )


def build_huntress_bow(name: str = "weapon_huntress_bow") -> bpy.types.Object:
    return _build_bow_variant(
        name,
        mat_name="HuntressBowAtlas",
        wood_rgba=(0.48, 0.30, 0.15, 1.0),
        cuff_rgba=(0.80, 0.62, 0.28, 1.0),
        string_rgba=(0.88, 0.90, 0.84, 1.0),
        scale_len=1.00,
    )


def build_belfry_warbow(name: str = "weapon_belfry_warbow") -> bpy.types.Object:
    return _build_bow_variant(
        name,
        mat_name="BelfryWarbowAtlas",
        wood_rgba=(0.16, 0.38, 0.32, 1.0),
        cuff_rgba=(0.90, 0.70, 0.26, 1.0),
        string_rgba=(0.38, 0.98, 0.72, 1.0),
        string_emissive=(0.28, 0.96, 0.66, 1.0),
        scale_len=1.14,
    )


def build_huntress_arrow(name: str = "weapon_huntress_arrow") -> bpy.types.Object:
    """Clean glowing emerald-fletched huntress arrow (~0.82m), 1 single draw call."""
    slots = [
        {"base": (0.50, 0.34, 0.18, 1.0), "roughness": 0.62, "metallic": 0.05},
        {"base": (0.28, 0.94, 0.62, 1.0), "roughness": 0.25, "metallic": 0.15, "emissive": (0.24, 0.96, 0.58, 1.0)},
    ]
    mat = _make_atlas_material("HuntressArrowAtlas", slots, family="crystal_teal")
    n_slots = len(slots)
    bm = bmesh.new()

    _add_part(bm, _cyl_bmesh(0.009, 0.009, 0.76, segs=6), 0, n_slots, Matrix.Translation((0.0, -0.04, 0.0)) @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())
    _add_part(bm, _cyl_bmesh(0.028, 0.002, 0.11, segs=4), 1, n_slots, Matrix.Translation((0.0, -0.46, 0.0)) @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())
    for i in range(3):
        ang = (i / 3.0) * math.tau
        xm = Matrix.Translation((0.0, 0.28, 0.0)) @ Euler((0.0, ang, 0.0), "XYZ").to_matrix().to_4x4() @ Matrix.Translation((0.0, 0.0, 0.018))
        _add_part(bm, _box_bmesh(0.005, 0.12, 0.036), 1, n_slots, xm)

    return _finalize_weapon(name, bm, mat)


# =============================================================================
# STAVES (T1 Lampwood, T2 Arcane Crystal, T3 Belfry Grand Staff)
# =============================================================================

def _build_staff_variant(
    name: str,
    *,
    mat_name: str,
    wood_rgba: tuple[float, float, float, float],
    metal_rgba: tuple[float, float, float, float],
    crystal_rgba: tuple[float, float, float, float],
    crystal_emissive: tuple[float, float, float, float],
    has_halo: bool = False,
    crystal_scale: float = 1.0,
) -> bpy.types.Object:
    slots = [
        {"base": wood_rgba, "roughness": 0.58, "metallic": 0.08},
        {"base": metal_rgba, "roughness": 0.30, "metallic": 0.78},
        {"base": crystal_rgba, "roughness": 0.18, "metallic": 0.10, "emissive": crystal_emissive},
    ]
    mat = _make_atlas_material(mat_name, slots, family="crystal_teal")
    n_slots = len(slots)
    bm = bmesh.new()

    _add_part(bm, _cyl_bmesh(0.022, 0.028, 1.54, segs=8), 0, n_slots, Matrix.Translation((0.0, 0.0, -0.01)))
    _add_part(bm, _cyl_bmesh(0.010, 0.036, 0.12, segs=6), 1, n_slots, Matrix.Translation((0.0, 0.0, -0.82)))
    _add_part(bm, _cyl_bmesh(0.034, 0.030, 0.045, segs=8), 1, n_slots, Matrix.Translation((0.0, 0.0, -0.74)))
    for z_ring, r_ring in ((-0.12, 0.030), (0.14, 0.032), (0.72, 0.044)):
        _add_part(bm, _cyl_bmesh(r_ring, r_ring, 0.045, segs=8), 1, n_slots, Matrix.Translation((0.0, 0.0, z_ring)))

    for i in range(4):
        ang = (i / 4.0) * math.tau + math.pi * 0.25
        xm_lo = Matrix.Translation((math.cos(ang) * 0.065, math.sin(ang) * 0.065, 0.80)) @ Euler((0.0, 0.0, ang), "XYZ").to_matrix().to_4x4() @ Euler((0.0, math.radians(24.0), 0.0), "XYZ").to_matrix().to_4x4()
        _add_part(bm, _box_bmesh(0.022, 0.022, 0.14), 1, n_slots, xm_lo, bevel=0.004)
        xm_hi = Matrix.Translation((math.cos(ang) * 0.072, math.sin(ang) * 0.072, 0.92)) @ Euler((0.0, 0.0, ang), "XYZ").to_matrix().to_4x4() @ Euler((0.0, math.radians(-22.0), 0.0), "XYZ").to_matrix().to_4x4()
        _add_part(bm, _box_bmesh(0.020, 0.020, 0.13), 1, n_slots, xm_hi, bevel=0.004)

    _add_part(bm, _cyl_bmesh(0.064 * crystal_scale, 0.004, 0.15 * crystal_scale, segs=6), 2, n_slots, Matrix.Translation((0.0, 0.0, 0.965)))
    _add_part(bm, _cyl_bmesh(0.004, 0.064 * crystal_scale, 0.12 * crystal_scale, segs=6), 2, n_slots, Matrix.Translation((0.0, 0.0, 0.83)))

    if has_halo:
        for i in range(6):
            ang = (i / 6.0) * math.tau
            bar = _box_bmesh(0.022, 0.095, 0.022)
            xm = Matrix.Translation((math.cos(ang) * 0.135, math.sin(ang) * 0.135, 0.90)) @ Euler((0.0, 0.0, ang), "XYZ").to_matrix().to_4x4()
            _add_part(bm, bar, 1, n_slots, xm, bevel=0.003)

    return _finalize_weapon(name, bm, mat)


def build_lampwood_staff(name: str = "weapon_lampwood_staff") -> bpy.types.Object:
    return _build_staff_variant(
        name,
        mat_name="LampwoodStaffAtlas",
        wood_rgba=(0.44, 0.28, 0.16, 1.0),
        metal_rgba=(0.56, 0.46, 0.30, 1.0),
        crystal_rgba=(1.0, 0.56, 0.22, 1.0),
        crystal_emissive=(1.0, 0.52, 0.16, 1.0),
        crystal_scale=0.90,
    )


def build_arcane_staff(name: str = "weapon_arcane_staff") -> bpy.types.Object:
    return _build_staff_variant(
        name,
        mat_name="ArcaneStaffAtlas",
        wood_rgba=(0.34, 0.20, 0.12, 1.0),
        metal_rgba=(0.86, 0.67, 0.26, 1.0),
        crystal_rgba=(0.44, 0.74, 1.00, 1.0),
        crystal_emissive=(0.38, 0.70, 1.0, 1.0),
        crystal_scale=1.00,
    )


def build_belfry_staff(name: str = "weapon_belfry_staff") -> bpy.types.Object:
    return _build_staff_variant(
        name,
        mat_name="BelfryStaffAtlas",
        wood_rgba=(0.18, 0.14, 0.28, 1.0),
        metal_rgba=(0.94, 0.74, 0.28, 1.0),
        crystal_rgba=(0.76, 0.44, 1.00, 1.0),
        crystal_emissive=(0.72, 0.36, 1.0, 1.0),
        has_halo=True,
        crystal_scale=1.18,
    )


# =============================================================================
# ENEMY SIGNATURE WEAPONS (Rupture Revenants — 1 draw call each)
# =============================================================================

def build_stalker_cleaver(name: str = "weapon_stalker_cleaver") -> bpy.types.Object:
    """Jagged obsidian-iron cleaver with glowing coral rupture edge for Ash Stalker."""
    slots = [
        {"base": (0.28, 0.26, 0.30, 1.0), "roughness": 0.46, "metallic": 0.72},
        {"base": (0.24, 0.15, 0.12, 1.0), "roughness": 0.82, "metallic": 0.05},
        {"base": (0.98, 0.34, 0.22, 1.0), "roughness": 0.24, "metallic": 0.15, "emissive": (1.0, 0.30, 0.16, 1.0)},
    ]
    mat = _make_atlas_material("StalkerCleaverAtlas", slots, family="enemy_glow")
    bm = bmesh.new()
    _add_part(bm, _cyl_bmesh(0.026, 0.030, 0.30, segs=6), 1, 3, Matrix.Translation((0.0, 0.0, 0.0)))
    _add_part(bm, _box_bmesh(0.16, 0.05, 0.05), 0, 3, Matrix.Translation((0.0, 0.0, 0.16)), bevel=0.006)
    _add_part(bm, _box_bmesh(0.14, 0.036, 0.68), 0, 3, Matrix.Translation((0.02, 0.0, 0.52)), bevel=0.008)
    _add_part(bm, _box_bmesh(0.19, 0.040, 0.24), 0, 3, Matrix.Translation((0.05, 0.0, 0.84)) @ Euler((0.0, math.radians(-14.0), 0.0), "XYZ").to_matrix().to_4x4(), bevel=0.006)
    _add_part(bm, _box_bmesh(0.024, 0.022, 0.72), 2, 3, Matrix.Translation((0.095, 0.0, 0.56)))
    return _finalize_weapon(name, bm, mat)


def build_bulwark_maul(name: str = "weapon_bulwark_maul") -> bpy.types.Object:
    """Heavy iron-bound rupture war maul with glowing coral furnace core for Ironclad Bulwark."""
    slots = [
        {"base": (0.22, 0.23, 0.28, 1.0), "roughness": 0.44, "metallic": 0.76},
        {"base": (0.76, 0.56, 0.24, 1.0), "roughness": 0.36, "metallic": 0.70},
        {"base": (1.0, 0.36, 0.18, 1.0), "roughness": 0.22, "metallic": 0.10, "emissive": (1.0, 0.34, 0.16, 1.0)},
    ]
    mat = _make_atlas_material("BulwarkMaulAtlas", slots, family="enemy_glow")
    bm = bmesh.new()
    _add_part(bm, _cyl_bmesh(0.030, 0.036, 1.24, segs=8), 0, 3, Matrix.Translation((0.0, 0.0, 0.42)))
    _add_part(bm, _box_bmesh(0.40, 0.26, 0.26), 0, 3, Matrix.Translation((0.0, 0.0, 1.04)), bevel=0.018)
    _add_part(bm, _box_bmesh(0.45, 0.10, 0.29), 1, 3, Matrix.Translation((0.0, 0.0, 1.04)), bevel=0.008)
    _add_part(bm, _cyl_bmesh(0.07, 0.008, 0.20, segs=4), 1, 3, Matrix.Translation((0.0, 0.0, 1.26)))
    _add_part(bm, _box_bmesh(0.18, 0.29, 0.12), 2, 3, Matrix.Translation((0.0, 0.0, 1.04)))
    return _finalize_weapon(name, bm, mat)


def build_bulwark_tower_shield(name: str = "weapon_bulwark_tower_shield") -> bpy.types.Object:
    return _build_shield_variant(
        name,
        mat_name="BulwarkTowerShieldAtlas",
        body_rgba=(0.20, 0.21, 0.26, 1.0),
        rim_rgba=(0.76, 0.56, 0.24, 1.0),
        crest_rgba=(1.0, 0.34, 0.18, 1.0),
        emissive=(1.0, 0.32, 0.16, 1.0),
        w=0.62,
        h=0.98,
    )


def build_acolyte_censer_staff(name: str = "weapon_acolyte_censer_staff") -> bpy.types.Object:
    """Crooked iron lantern/censer staff with coral-amber flame core for Lantern Acolyte."""
    slots = [
        {"base": (0.24, 0.18, 0.16, 1.0), "roughness": 0.62, "metallic": 0.30},
        {"base": (0.76, 0.54, 0.22, 1.0), "roughness": 0.36, "metallic": 0.72},
        {"base": (1.0, 0.48, 0.18, 1.0), "roughness": 0.18, "metallic": 0.05, "emissive": (1.0, 0.44, 0.14, 1.0)},
    ]
    mat = _make_atlas_material("AcolyteCenserStaffAtlas", slots, family="enemy_glow")
    bm = bmesh.new()
    _add_part(bm, _cyl_bmesh(0.024, 0.030, 1.56, segs=8), 0, 3, Matrix.Translation((0.0, 0.0, 0.02)))
    _add_part(bm, _box_bmesh(0.04, 0.28, 0.05), 1, 3, Matrix.Translation((0.0, -0.10, 0.78)), bevel=0.005)
    _add_part(bm, _cyl_bmesh(0.11, 0.07, 0.22, segs=6), 2, 3, Matrix.Translation((0.0, -0.22, 0.62)))
    _add_part(bm, _cyl_bmesh(0.14, 0.03, 0.11, segs=6), 1, 3, Matrix.Translation((0.0, -0.22, 0.77)))
    _add_part(bm, _cyl_bmesh(0.04, 0.12, 0.08, segs=6), 1, 3, Matrix.Translation((0.0, -0.22, 0.48)))
    return _finalize_weapon(name, bm, mat)


def build_greatbell_hammer(name: str = "weapon_greatbell_hammer") -> bpy.types.Object:
    """Colossal bronze-banded Greatbell War Hammer with molten clapper core for Bellwarden Boss."""
    slots = [
        {"base": (0.20, 0.18, 0.22, 1.0), "roughness": 0.48, "metallic": 0.70},
        {"base": (0.82, 0.60, 0.24, 1.0), "roughness": 0.34, "metallic": 0.76},
        {"base": (1.0, 0.38, 0.14, 1.0), "roughness": 0.18, "metallic": 0.10, "emissive": (1.0, 0.34, 0.12, 1.0)},
    ]
    mat = _make_atlas_material("GreatbellHammerAtlas", slots, family="enemy_glow")
    bm = bmesh.new()
    _add_part(bm, _cyl_bmesh(0.042, 0.050, 1.68, segs=8), 0, 3, Matrix.Translation((0.0, 0.0, 0.56)))
    _add_part(bm, _cyl_bmesh(0.058, 0.025, 0.14, segs=6), 1, 3, Matrix.Translation((0.0, 0.0, -0.32)))
    # Flared bronze greatbell head oriented perpendicular to haft
    bell_rot = Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4()
    _add_part(bm, _cyl_bmesh(0.24, 0.38, 0.64, segs=8), 0, 3, Matrix.Translation((0.0, 0.04, 1.38)) @ bell_rot, bevel=0.015)
    _add_part(bm, _cyl_bmesh(0.27, 0.30, 0.11, segs=8), 1, 3, Matrix.Translation((0.0, -0.16, 1.38)) @ bell_rot)
    _add_part(bm, _cyl_bmesh(0.36, 0.41, 0.12, segs=8), 1, 3, Matrix.Translation((0.0, 0.24, 1.38)) @ bell_rot)
    # Molten fissure clapper
    _add_part(bm, _cyl_bmesh(0.14, 0.02, 0.24, segs=6), 2, 3, Matrix.Translation((0.0, 0.34, 1.38)) @ Euler((math.radians(-90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())
    return _finalize_weapon(name, bm, mat)


# =============================================================================
# CANONICAL WEAPON REGISTRY (builder + exact handslot bone alignment)
# =============================================================================

WeaponSpec = dict[str, Any]

WEAPON_REGISTRY: dict[str, WeaponSpec] = {
    # Hero two-handed heavy longswords
    "weapon_charter_sword": {"builder": build_charter_sword, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.06, 0.0), "scale": 1.06},
    "weapon_crimson_runeblade": {"builder": build_crimson_runeblade, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.06, 0.0), "scale": 1.08},
    "weapon_belfry_greatsword": {"builder": build_belfry_greatsword, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.06, 0.0), "scale": 1.12},
    # Hero offhand shields (180° around Y aligns shield +Z upright with handslot.l world up)
    "weapon_buckler_shield": {"builder": build_buckler_shield, "bone": "handslot.l", "euler_deg": (0.0, 180.0, 0.0), "offset": (0.0, 0.05, 0.0), "scale": 1.00},
    "weapon_heater_shield": {"builder": build_heater_shield, "bone": "handslot.l", "euler_deg": (0.0, 180.0, 0.0), "offset": (0.0, 0.05, 0.0), "scale": 1.00},
    "weapon_gilded_aegis": {"builder": build_gilded_aegis, "bone": "handslot.l", "euler_deg": (0.0, 180.0, 0.0), "offset": (0.0, 0.05, 0.0), "scale": 1.02},
    # Hero bows + arrow
    "weapon_shortbow": {"builder": build_shortbow, "bone": "handslot.l", "euler_deg": (0.0, 0.0, 180.0), "offset": (0.03, 0.04, 0.0), "scale": 1.00},
    "weapon_huntress_bow": {"builder": build_huntress_bow, "bone": "handslot.l", "euler_deg": (0.0, 0.0, 180.0), "offset": (0.03, 0.04, 0.0), "scale": 1.02},
    "weapon_belfry_warbow": {"builder": build_belfry_warbow, "bone": "handslot.l", "euler_deg": (0.0, 0.0, 180.0), "offset": (0.03, 0.04, 0.0), "scale": 1.04},
    "weapon_huntress_arrow": {"builder": build_huntress_arrow, "bone": "handslot.r", "euler_deg": (0.0, 0.0, 180.0), "offset": (0.08, 0.34, 0.02), "scale": 1.00},
    # Hero staves
    "weapon_lampwood_staff": {"builder": build_lampwood_staff, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.0, 0.0), "scale": 1.00},
    "weapon_arcane_staff": {"builder": build_arcane_staff, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.0, 0.0), "scale": 1.02},
    "weapon_belfry_staff": {"builder": build_belfry_staff, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.0, 0.0), "scale": 1.04},
    # Enemy signature weapons
    "weapon_stalker_cleaver": {"builder": build_stalker_cleaver, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.02, 0.0), "scale": 1.04},
    "weapon_bulwark_maul": {"builder": build_bulwark_maul, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.02, 0.0), "scale": 1.06},
    "weapon_bulwark_tower_shield": {"builder": build_bulwark_tower_shield, "bone": "handslot.l", "euler_deg": (0.0, 180.0, 0.0), "offset": (0.0, 0.05, 0.0), "scale": 1.02},
    "weapon_acolyte_censer_staff": {"builder": build_acolyte_censer_staff, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.0, 0.0), "scale": 1.02},
    "weapon_greatbell_hammer": {"builder": build_greatbell_hammer, "bone": "handslot.r", "euler_deg": (-90.0, 0.0, 0.0), "offset": (0.0, 0.02, 0.0), "scale": 1.08},
}


def build_weapon_by_id(weapon_id: str) -> tuple[bpy.types.Object, WeaponSpec]:
    if weapon_id not in WEAPON_REGISTRY:
        raise ValueError(f"Unknown weapon_id '{weapon_id}'. Known: {sorted(WEAPON_REGISTRY)}")
    spec = WEAPON_REGISTRY[weapon_id]
    builder: Callable[[str], bpy.types.Object] = spec["builder"]
    return builder(weapon_id), spec
