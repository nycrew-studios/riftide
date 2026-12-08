"""Clean, undeformed stylized Blender weapon builders for Riftide hero classes.

Each weapon uses a SINGLE compact palette-atlas PBR material (1 albedo + 1 ORM + 1 emissive map)
so every weapon renders in 1 single draw call with crisp metallic steel, warm leather, and glowing
runes/crystals (zero multi-material draw-call bloat!).
"""

from __future__ import annotations

import math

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
                if em is not None:
                    em_pixels[off : off + 4] = em  # type: ignore[assignment]
                else:
                    em_pixels[off : off + 4] = (0.0, 0.0, 0.0, 1.0)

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


def build_crimson_runeblade(name: str = "weapon_crimson_runeblade") -> bpy.types.Object:
    """Clean, straight, undeformed heroic crimson runeblade (~1.42m), 1 single draw call."""
    slots = [
        {"base": (0.60, 0.64, 0.72, 1.0), "roughness": 0.30, "metallic": 0.78},  # 0: blade steel
        {"base": (0.20, 0.21, 0.26, 1.0), "roughness": 0.46, "metallic": 0.65},  # 1: dark iron guard/pommel
        {"base": (0.34, 0.16, 0.10, 1.0), "roughness": 0.78, "metallic": 0.05},  # 2: leather grip
        {"base": (0.94, 0.14, 0.20, 1.0), "roughness": 0.25, "metallic": 0.20, "emissive": (1.0, 0.14, 0.22, 1.0)},  # 3: glowing crimson rune
    ]
    mat = _make_atlas_material("CrimsonRunebladeAtlas", slots, family="armor_steel")
    n_slots = len(slots)
    bm = bmesh.new()

    pom = _cyl_bmesh(0.032, 0.044, 0.065, segs=6)
    _add_part(bm, pom, 1, n_slots, Matrix.Translation((0.0, 0.0, -0.175)), bevel=0.005)
    pom_cap = _cyl_bmesh(0.044, 0.012, 0.04, segs=6)
    _add_part(bm, pom_cap, 1, n_slots, Matrix.Translation((0.0, 0.0, -0.225)))

    grip = _cyl_bmesh(0.023, 0.026, 0.28, segs=8)
    _add_part(bm, grip, 2, n_slots, Matrix.Translation((0.0, 0.0, -0.005)))

    guard_center = _box_bmesh(0.095, 0.075, 0.065)
    _add_part(bm, guard_center, 1, n_slots, Matrix.Translation((0.0, 0.0, 0.148)), bevel=0.008)
    for sign in (-1.0, 1.0):
        wing = _box_bmesh(0.145, 0.042, 0.038)
        xm = (
            Matrix.Translation((sign * 0.105, 0.0, 0.162))
            @ Euler((0.0, sign * math.radians(-16.0), 0.0), "XYZ").to_matrix().to_4x4()
        )
        _add_part(bm, wing, 1, n_slots, xm, bevel=0.006)

    gem = _box_bmesh(0.038, 0.082, 0.038)
    _add_part(
        bm,
        gem,
        3,
        n_slots,
        Matrix.Translation((0.0, 0.0, 0.148)) @ Euler((0.0, math.radians(45.0), 0.0), "XYZ").to_matrix().to_4x4(),
    )

    sub = bmesh.new()
    sections = [
        (0.175, 0.068, 0.020),
        (0.32, 0.074, 0.020),
        (0.75, 0.068, 0.018),
        (1.06, 0.056, 0.015),
        (1.18, 0.030, 0.009),
    ]
    rings = []
    for z, hw, ht in sections:
        rings.append((
            sub.verts.new((-hw, 0.0, z)),
            sub.verts.new((0.0, ht, z)),
            sub.verts.new((hw, 0.0, z)),
            sub.verts.new((0.0, -ht, z)),
        ))
    tip = sub.verts.new((0.0, 0.0, 1.26))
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

    core = _box_bmesh(0.038, 0.027, 0.80)
    _add_part(bm, core, 3, n_slots, Matrix.Translation((0.0, 0.0, 0.64)), bevel=0.004)
    for sign in (-1.0, 1.0):
        edge_bar = _box_bmesh(0.012, 0.014, 0.72)
        _add_part(bm, edge_bar, 3, n_slots, Matrix.Translation((sign * 0.052, 0.0, 0.62)))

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


def build_huntress_bow(name: str = "weapon_huntress_bow") -> bpy.types.Object:
    """Clean carved recurve huntress bow (~1.34m tip-to-tip), 1 single draw call."""
    slots = [
        {"base": (0.48, 0.30, 0.15, 1.0), "roughness": 0.56, "metallic": 0.06},  # 0: bow wood
        {"base": (0.80, 0.62, 0.28, 1.0), "roughness": 0.34, "metallic": 0.68},  # 1: brass cuffs
        {"base": (0.24, 0.14, 0.09, 1.0), "roughness": 0.80, "metallic": 0.04},  # 2: leather grip
        {"base": (0.88, 0.90, 0.84, 1.0), "roughness": 0.65, "metallic": 0.05},  # 3: bowstring
    ]
    mat = _make_atlas_material("HuntressBowAtlas", slots, family="wood")
    n_slots = len(slots)
    bm = bmesh.new()

    profile = [
        (-0.67, 0.14, 0.014),
        (-0.56, 0.17, 0.020),
        (-0.40, 0.07, 0.025),
        (-0.22, -0.02, 0.028),
        (-0.08, -0.04, 0.026),
        (0.00, -0.03, 0.026),
        (0.08, -0.04, 0.026),
        (0.22, -0.02, 0.028),
        (0.40, 0.07, 0.025),
        (0.56, 0.17, 0.020),
        (0.67, 0.14, 0.014),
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

    grip = _cyl_bmesh(0.028, 0.028, 0.18, segs=8)
    _add_part(bm, grip, 2, n_slots, Matrix.Translation((0.0, -0.032, 0.0)))

    for sign in (-1.0, 1.0):
        cuff = _cyl_bmesh(0.030, 0.027, 0.055, segs=6)
        _add_part(bm, cuff, 1, n_slots, Matrix.Translation((0.0, -0.01, sign * 0.24)))
        tip_cap = _cyl_bmesh(0.018, 0.008, 0.05, segs=6)
        _add_part(bm, tip_cap, 1, n_slots, Matrix.Translation((0.0, 0.14, sign * 0.68)))

    string = _cyl_bmesh(0.0055, 0.0055, 1.32, segs=6)
    _add_part(bm, string, 3, n_slots, Matrix.Translation((0.0, 0.145, 0.0)))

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


def build_huntress_arrow(name: str = "weapon_huntress_arrow") -> bpy.types.Object:
    """Clean glowing emerald-fletched huntress arrow (~0.82m), 1 single draw call."""
    slots = [
        {"base": (0.50, 0.34, 0.18, 1.0), "roughness": 0.62, "metallic": 0.05},  # 0: wooden shaft
        {"base": (0.28, 0.94, 0.62, 1.0), "roughness": 0.25, "metallic": 0.15, "emissive": (0.24, 0.96, 0.58, 1.0)},  # 1: emerald glow
    ]
    mat = _make_atlas_material("HuntressArrowAtlas", slots, family="crystal_teal")
    n_slots = len(slots)
    bm = bmesh.new()

    shaft = _cyl_bmesh(0.009, 0.009, 0.76, segs=6)
    _add_part(bm, shaft, 0, n_slots, Matrix.Translation((0.0, -0.04, 0.0)) @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())

    head = _cyl_bmesh(0.028, 0.002, 0.11, segs=4)
    _add_part(bm, head, 1, n_slots, Matrix.Translation((0.0, -0.46, 0.0)) @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4())

    for i in range(3):
        ang = (i / 3.0) * math.tau
        vane = _box_bmesh(0.005, 0.12, 0.036)
        xm = (
            Matrix.Translation((0.0, 0.28, 0.0))
            @ Euler((0.0, ang, 0.0), "XYZ").to_matrix().to_4x4()
            @ Matrix.Translation((0.0, 0.0, 0.018))
        )
        _add_part(bm, vane, 1, n_slots, xm)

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


def build_arcane_staff(name: str = "weapon_arcane_staff") -> bpy.types.Object:
    """Clean gilded arcane scholar staff (~1.86m), 1 single draw call."""
    slots = [
        {"base": (0.34, 0.20, 0.12, 1.0), "roughness": 0.58, "metallic": 0.08},  # 0: staff wood
        {"base": (0.86, 0.67, 0.26, 1.0), "roughness": 0.30, "metallic": 0.78},  # 1: gold cradle & rings
        {"base": (0.44, 0.74, 1.00, 1.0), "roughness": 0.18, "metallic": 0.10, "emissive": (0.38, 0.70, 1.0, 1.0)},  # 2: arcane crystal
    ]
    mat = _make_atlas_material("ArcaneStaffAtlas", slots, family="crystal_teal")
    n_slots = len(slots)
    bm = bmesh.new()

    shaft = _cyl_bmesh(0.022, 0.028, 1.54, segs=8)
    _add_part(bm, shaft, 0, n_slots, Matrix.Translation((0.0, 0.0, -0.01)))

    butt = _cyl_bmesh(0.010, 0.036, 0.12, segs=6)
    _add_part(bm, butt, 1, n_slots, Matrix.Translation((0.0, 0.0, -0.82)))
    butt_ring = _cyl_bmesh(0.034, 0.030, 0.045, segs=8)
    _add_part(bm, butt_ring, 1, n_slots, Matrix.Translation((0.0, 0.0, -0.74)))

    for z_ring, r_ring in ((-0.12, 0.030), (0.14, 0.032), (0.72, 0.044)):
        collar = _cyl_bmesh(r_ring, r_ring, 0.045, segs=8)
        _add_part(bm, collar, 1, n_slots, Matrix.Translation((0.0, 0.0, z_ring)))

    for i in range(4):
        ang = (i / 4.0) * math.tau + math.pi * 0.25
        prong_lo = _box_bmesh(0.022, 0.022, 0.14)
        xm_lo = (
            Matrix.Translation((math.cos(ang) * 0.065, math.sin(ang) * 0.065, 0.80))
            @ Euler((0.0, 0.0, ang), "XYZ").to_matrix().to_4x4()
            @ Euler((0.0, math.radians(24.0), 0.0), "XYZ").to_matrix().to_4x4()
        )
        _add_part(bm, prong_lo, 1, n_slots, xm_lo, bevel=0.004)

        prong_hi = _box_bmesh(0.020, 0.020, 0.13)
        xm_hi = (
            Matrix.Translation((math.cos(ang) * 0.072, math.sin(ang) * 0.072, 0.92))
            @ Euler((0.0, 0.0, ang), "XYZ").to_matrix().to_4x4()
            @ Euler((0.0, math.radians(-22.0), 0.0), "XYZ").to_matrix().to_4x4()
        )
        _add_part(bm, prong_hi, 1, n_slots, xm_hi, bevel=0.004)

    cryst_top = _cyl_bmesh(0.064, 0.004, 0.15, segs=6)
    _add_part(bm, cryst_top, 2, n_slots, Matrix.Translation((0.0, 0.0, 0.965)))
    cryst_bot = _cyl_bmesh(0.004, 0.064, 0.12, segs=6)
    _add_part(bm, cryst_bot, 2, n_slots, Matrix.Translation((0.0, 0.0, 0.83)))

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
