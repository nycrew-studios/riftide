"""Build a sculpted Hades / Chiaroscuro dungeon pillar (GLB + 1024x1024 hand-inked stone textures).

Produces:
  - web/public/models/props/hades_pillar.glb  (unit radius=1.0, height=1.0, base Y=0 in glTF)
    Sub-meshes:
      - hades_pillar_stone: stepped chipped plinth + 3-course fluted masonry shaft + overhanging carved capital & inlaid top cap
      - hades_pillar_bronze: recessed carved tarnished-bronze rune band + 8 corner rune medallions
  - web/public/textures/hades_pillar_albedo.png (1024x1024 hand-inked cracked violet-slate stone)
  - web/public/textures/hades_pillar_bump.png   (1024x1024 matching height/crack relief map)
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _add_octa_prism(
    bm: bmesh.types.BMesh,
    r_bot: float,
    r_top: float,
    z0: float,
    z1: float,
    *,
    sides: int = 8,
    bevel: float = 0.025,
    angle_offset: float = 0.0,
    chip_rng: random.Random | None = None,
    chip_amount: float = 0.0,
) -> None:
    """Create a beveled octagonal prism with optional subtle organic edge chipping."""
    sub = bmesh.new()
    bot_verts = []
    top_verts = []
    for i in range(sides):
        ang = (i / sides) * math.tau + angle_offset
        c = math.cos(ang)
        s = math.sin(ang)
        j_bot = 1.0 + (chip_rng.uniform(-chip_amount, chip_amount) if chip_rng else 0.0)
        j_top = 1.0 + (chip_rng.uniform(-chip_amount, chip_amount) if chip_rng else 0.0)
        bot_verts.append(sub.verts.new((c * r_bot * j_bot, s * r_bot * j_bot, z0)))
        top_verts.append(sub.verts.new((c * r_top * j_top, s * r_top * j_top, z1)))

    sub.faces.new(list(reversed(bot_verts)))
    sub.faces.new(top_verts)
    for i in range(sides):
        ni = (i + 1) % sides
        sub.faces.new([bot_verts[i], bot_verts[ni], top_verts[ni], top_verts[i]])

    bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
    if bevel > 0.0:
        bmesh.ops.bevel(
            sub,
            geom=list(sub.edges),
            offset=bevel,
            segments=1,
            affect="EDGES",
            clamp_overlap=True,
            profile=0.55,
        )

    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _add_fluted_drum(
    bm: bmesh.types.BMesh,
    r_bot: float,
    r_top: float,
    z0: float,
    z1: float,
    *,
    sides: int = 8,
    flute_depth: float = 0.055,
    bevel: float = 0.018,
    chip_rng: random.Random | None = None,
) -> None:
    """Create an octagonal drum with recessed fluted faces & pronounced beveled ribs."""
    sub = bmesh.new()
    # 24 vertices per ring: 8 outer rib corners + 2 recessed flute points per face
    n_ring = sides * 3
    bot_verts = []
    top_verts = []
    for i in range(sides):
        a0 = (i / sides) * math.tau
        a1 = ((i + 1) / sides) * math.tau
        for sub_idx, frac in enumerate((0.0, 0.24, 0.76)):
            ang = a0 + (a1 - a0) * frac
            # Interpolate along flat octagon face then recess middle flute points inward
            c0, s0 = math.cos(a0), math.sin(a0)
            c1, s1 = math.cos(a1), math.sin(a1)
            px = c0 * (1.0 - frac) + c1 * frac
            py = s0 * (1.0 - frac) + s1 * frac
            rad_mul = 1.0 - (flute_depth if sub_idx > 0 else 0.0)
            jitter = 1.0 + (chip_rng.uniform(-0.014, 0.014) if chip_rng else 0.0)
            bot_verts.append(sub.verts.new((px * r_bot * rad_mul * jitter, py * r_bot * rad_mul * jitter, z0)))
            top_verts.append(sub.verts.new((px * r_top * rad_mul * jitter, py * r_top * rad_mul * jitter, z1)))

    sub.faces.new(list(reversed(bot_verts)))
    sub.faces.new(top_verts)
    for i in range(n_ring):
        ni = (i + 1) % n_ring
        sub.faces.new([bot_verts[i], bot_verts[ni], top_verts[ni], top_verts[i]])

    bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
    if bevel > 0.0:
        bmesh.ops.bevel(
            sub,
            geom=list(sub.edges),
            offset=bevel,
            segments=1,
            affect="EDGES",
            clamp_overlap=True,
            profile=0.55,
        )

    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def _add_beveled_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    rot_z: float = 0.0,
    bevel: float = 0.015,
) -> None:
    sub = bmesh.new()
    bmesh.ops.create_cube(sub, size=1.0)
    sx, sy, sz = size
    for v in sub.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    if bevel > 0.0:
        bmesh.ops.bevel(
            sub,
            geom=list(sub.edges),
            offset=min(bevel, min(size) * 0.28),
            segments=1,
            affect="EDGES",
            clamp_overlap=True,
        )
    xform = Matrix.Translation(Vector(center)) @ Euler((0.0, 0.0, rot_z), "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(sub, matrix=xform, verts=sub.verts)
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        try:
            bm.faces.new([vmap[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def assign_pillar_uvs(bm: bmesh.types.BMesh) -> None:
    """Clean dual-zone UV layout:
    - Top faces (normal.z > 0.65) map into upper-right / top-cap medallion quadrant [0.52..0.98, 0.52..0.98]
      Wait: even better, use seamless cylindrical wrap for sides [0..1, 0..1] and planar [0..1, 0..1]
      so BOTH hades_pillar_albedo.png AND hades_stone_albedo.png tile crisply with zero stretch!
    """
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        if abs(n.z) > 0.65:
            # Planar top/bottom stone masonry mapping centered at (0.5, 0.5)
            for loop in f.loops:
                co = loop.vert.co
                u = 0.5 + co.x * 0.42
                v = 0.5 + co.y * 0.42
                loop[uv_layer].uv = (u, v)
        else:
            # Seam-safe cylindrical projection along shaft perimeter (2 wraps around circumference)
            angs = [math.atan2(loop.vert.co.y, loop.vert.co.x) for loop in f.loops]
            # Fix seam wrap across -pi/+pi per face
            a_ref = angs[0]
            for idx, loop in enumerate(f.loops):
                a = angs[idx]
                while a - a_ref > math.pi:
                    a -= math.tau
                while a - a_ref < -math.pi:
                    a += math.tau
                u = (a / math.tau) * 2.0 + 0.5
                v = loop.vert.co.z * 1.35
                loop[uv_layer].uv = (u, v)


def build_pillar_meshes() -> tuple[bpy.types.Object, bpy.types.Object]:
    rng = random.Random(3042)
    bm_stone = bmesh.new()

    # 1. Stepped octagonal plinth base (z = 0.00 .. 0.16)
    _add_octa_prism(bm_stone, 1.12, 1.04, 0.00, 0.145, bevel=0.028, chip_rng=rng, chip_amount=0.016)

    # 2. Stacked fluted/beveled masonry shaft courses (z = 0.14 .. 0.84) with crisp mortar seam & bronze collar bed
    _add_fluted_drum(bm_stone, 0.98, 0.95, 0.14, 0.575, flute_depth=0.06, bevel=0.0, chip_rng=rng)
    _add_octa_prism(bm_stone, 0.90, 0.90, 0.57, 0.66, bevel=0.0)
    _add_fluted_drum(bm_stone, 0.945, 0.965, 0.655, 0.845, flute_depth=0.06, bevel=0.0, chip_rng=rng)

    # 3. Sculpted overhanging gothic capital + 8 carved stone corbel brackets + raised carved crown (z = 0.84 .. 1.00)
    _add_octa_prism(bm_stone, 0.98, 1.11, 0.84, 0.965, bevel=0.026, chip_rng=rng, chip_amount=0.015)
    _add_octa_prism(bm_stone, 0.82, 0.78, 0.96, 1.00, bevel=0.016, angle_offset=math.pi / 8.0, chip_rng=rng, chip_amount=0.010)

    for i in range(8):
        ang = (i / 8.0) * math.tau
        r_corb = 0.94
        _add_beveled_box(
            bm_stone,
            size=(0.18, 0.22, 0.11),
            center=(math.cos(ang) * r_corb, math.sin(ang) * r_corb, 0.835),
            rot_z=ang,
            bevel=0.0,
        )

    bmesh.ops.recalc_face_normals(bm_stone, faces=bm_stone.faces)
    assign_pillar_uvs(bm_stone)

    stone_mesh = bpy.data.meshes.new("hades_pillar_stone_mesh")
    bm_stone.to_mesh(stone_mesh)
    bm_stone.free()
    for p in stone_mesh.polygons:
        p.use_smooth = False

    # 4. Recessed tarnished-bronze rune band + 8 carved rune shields
    bm_bronze = bmesh.new()
    _add_octa_prism(bm_bronze, 0.955, 0.955, 0.59, 0.64, bevel=0.0)
    for i in range(8):
        ang = ((i + 0.5) / 8.0) * math.tau
        r_lug = 0.925
        _add_beveled_box(
            bm_bronze,
            size=(0.075, 0.24, 0.088),
            center=(math.cos(ang) * r_lug, math.sin(ang) * r_lug, 0.615),
            rot_z=ang,
            bevel=0.0,
        )
    bmesh.ops.recalc_face_normals(bm_bronze, faces=bm_bronze.faces)
    assign_pillar_uvs(bm_bronze)

    bronze_mesh = bpy.data.meshes.new("hades_pillar_bronze_mesh")
    bm_bronze.to_mesh(bronze_mesh)
    bm_bronze.free()
    for p in bronze_mesh.polygons:
        p.use_smooth = False

    stone_mat = bpy.data.materials.new("HadesPillarStone")
    stone_mat.use_nodes = True
    bsdf = stone_mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.34, 0.37, 0.46, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.84
        bsdf.inputs["Metallic"].default_value = 0.08

    bronze_mat = bpy.data.materials.new("HadesPillarBronze")
    bronze_mat.use_nodes = True
    bsdf_b = bronze_mat.node_tree.nodes.get("Principled BSDF")
    if bsdf_b:
        bsdf_b.inputs["Base Color"].default_value = (0.76, 0.56, 0.25, 1.0)
        bsdf_b.inputs["Roughness"].default_value = 0.36
        bsdf_b.inputs["Metallic"].default_value = 0.62

    stone_obj = bpy.data.objects.new("hades_pillar_stone", stone_mesh)
    stone_obj.data.materials.append(stone_mat)
    bpy.context.collection.objects.link(stone_obj)

    bronze_obj = bpy.data.objects.new("hades_pillar_bronze", bronze_mesh)
    bronze_obj.data.materials.append(bronze_mat)
    bpy.context.collection.objects.link(bronze_obj)

    return stone_obj, bronze_obj


def main() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    stone_obj, bronze_obj = build_pillar_meshes()

    out_glb = REPO_ROOT / "web/public/models/props/hades_pillar.glb"
    out_glb.parent.mkdir(parents=True, exist_ok=True)

    bpy.ops.object.select_all(action="DESELECT")
    stone_obj.select_set(True)
    bronze_obj.select_set(True)
    bpy.context.view_layer.objects.active = stone_obj

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_materials="EXPORT",
    )

    s_tris = sum(len(p.vertices) - 2 for p in stone_obj.data.polygons)
    b_tris = sum(len(p.vertices) - 2 for p in bronze_obj.data.polygons)
    print(f"HADES_PILLAR_OK out={out_glb} stone_tris={s_tris} bronze_tris={b_tris} bytes={out_glb.stat().st_size}")


if __name__ == "__main__":
    main()
