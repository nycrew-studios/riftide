"""Procedural sculptural geometry builders (Death's Door economical silhouette language)."""

from __future__ import annotations

import math
import random
from typing import Any

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def _link_obj(
    name: str, mesh: bpy.types.Mesh, mat: bpy.types.Material, *, flat_facets: bool = False
) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = not flat_facets
    return obj


def _bevel_bmesh(bm: bmesh.types.BMesh, width: float, segments: int = 2) -> None:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    edges = list(bm.edges)
    if edges and width > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=width,
            segments=segments,
            affect="EDGES",
            clamp_overlap=True,
            profile=0.55,
        )


def _create_faceted_rock_mesh(
    name: str,
    dims: tuple[float, float, float],
    seed: int,
    planes: int = 9,
    bevel_width: float = 0.045,
) -> bpy.types.Mesh:
    """Create a chunky sculptural rock with deliberate broad faces & soft bevels."""
    rng = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)

    # Slice with deterministic broad planes to create Death's Door sculptural facets
    w, d, h = dims
    for v in bm.verts:
        # Anisotropic silhouette with flat grounded bottom
        v.co.x *= w * 0.55
        v.co.y *= d * 0.55
        v.co.z *= h * 0.62
        if v.co.z < -h * 0.25:
            v.co.z = -h * 0.28 + (v.co.z + h * 0.25) * 0.15

    for i in range(planes):
        ang_z = (i / planes) * math.tau + rng.uniform(-0.28, 0.28)
        elev = rng.uniform(0.15, 0.92)
        n = Vector((math.cos(ang_z) * math.cos(elev), math.sin(ang_z) * math.cos(elev), math.sin(elev))).normalized()
        dist = rng.uniform(0.38, 0.56) * max(w, d, h)
        # Project verts past plane onto plane for broad planar faces
        for v in bm.verts:
            proj = v.co.dot(n)
            if proj > dist:
                v.co -= n * (proj - dist)

    # Flatten bottom slightly and compute convex hull for clean manifold sculptural planes
    for v in bm.verts:
        if v.co.z < -h * 0.22:
            v.co.z = -h * 0.22

    res = bmesh.ops.convex_hull(bm, input=list(bm.verts))
    geom_hull = set(res["geom"])
    unused = [v for v in bm.verts if v not in geom_hull]
    if unused:
        bmesh.ops.delete(bm, geom=unused, context="VERTS")

    # Merge coplanar/near-coplanar hull triangles into clean broad sculptural faces
    # and collapse tiny sliver edges so multi-segment bevels round widely and cleanly
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.dissolve_limit(
        bm,
        angle_limit=math.radians(16.0),
        use_dissolve_boundaries=False,
        verts=list(bm.verts),
        edges=list(bm.edges),
    )
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=min(dims) * 0.035)
    bmesh.ops.dissolve_degenerate(bm, edges=list(bm.edges), dist=0.002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    _bevel_bmesh(bm, width=bevel_width, segments=2)

    # Gentle Laplacian smoothing for painterly rounded stone shoulders while keeping base flat
    min_z_pre = min(v.co.z for v in bm.verts)
    non_base_verts = [v for v in bm.verts if v.co.z > min_z_pre + 0.02]
    if non_base_verts:
        bmesh.ops.smooth_vert(
            bm,
            verts=non_base_verts,
            factor=0.30,
            use_axis_x=True,
            use_axis_y=True,
            use_axis_z=True,
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Normalize exact bounding box and anchor base at Z = 0
    _normalize_bmesh_bounds(bm, dims)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def _normalize_bmesh_bounds(bm: bmesh.types.BMesh, target_dims: tuple[float, float, float]) -> None:
    if not bm.verts:
        return
    xs = [v.co.x for v in bm.verts]
    ys = [v.co.y for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    cx, cy = (min(xs) + max(xs)) * 0.5, (min(ys) + max(ys)) * 0.5
    min_z = min(zs)
    sx = max(max(xs) - min(xs), 1e-4)
    sy = max(max(ys) - min(ys), 1e-4)
    sz = max(max(zs) - min(zs), 1e-4)
    tx, ty, tz = target_dims
    for v in bm.verts:
        v.co.x = (v.co.x - cx) * (tx / sx)
        v.co.y = (v.co.y - cy) * (ty / sy)
        v.co.z = (v.co.z - min_z) * (tz / sz)


def _add_beveled_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    bevel: float = 0.025,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    taper_top: float = 1.0,
) -> None:
    sub = bmesh.new()
    bmesh.ops.create_cube(sub, size=1.0)
    sx, sy, sz = size
    for v in sub.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
        if v.co.z > 0.0 and abs(taper_top - 1.0) > 1e-4:
            v.co.x *= taper_top
            v.co.y *= taper_top
    if bevel > 0.0:
        _bevel_bmesh(sub, width=min(bevel, min(size) * 0.25), segments=2)

    rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(center))
    bmesh.ops.transform(sub, matrix=trans_m @ rot_m, verts=sub.verts)

    # Merge sub into bm
    vert_map = {}
    for v in sub.verts:
        vert_map[v] = bm.verts.new(v.co)
    for f in sub.faces:
        try:
            bm.faces.new([vert_map[v] for v in f.verts])
        except ValueError:
            pass
    sub.free()


def build_rock_moss_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    dims = tuple(spec["dimensions_m"])
    mesh = _create_faceted_rock_mesh("rock_moss_01_mesh", dims, seed=spec["seed"], planes=8, bevel_width=0.065)
    return [_link_obj("rock_moss_01", mesh, mats["stone_moss"], flat_facets=False)]


def build_rock_pillar_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Thick tapering cave pillar built from 3 sculpted stacked rock tiers (shares stone_moss)."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])
    bm = bmesh.new()

    tiers = [
        (0.0, h * 0.36, 1.0, 0.90),
        (h * 0.31, h * 0.38, 0.88, 0.78),
        (h * 0.64, h * 0.36, 0.78, 0.64),
    ]
    for idx, (z0, th, s_bot, s_top) in enumerate(tiers):
        sub = bmesh.new()
        segs = 7
        rings = []
        for r_i, (z_off, scale_r) in enumerate([(0.0, s_bot), (th * 0.52, (s_bot + s_top) * 0.52), (th, s_top)]):
            ring = []
            for k in range(segs):
                ang = (k / segs) * math.tau + idx * 0.42
                rad_jitter = rng.uniform(0.84, 1.12)
                x = math.cos(ang) * (w * 0.50) * scale_r * rad_jitter
                y = math.sin(ang) * (d * 0.50) * scale_r * rad_jitter
                ring.append(sub.verts.new((x, y, z0 + z_off)))
            rings.append(ring)

        for r_i in range(len(rings) - 1):
            for k in range(segs):
                kn = (k + 1) % segs
                sub.faces.new((rings[r_i][k], rings[r_i][kn], rings[r_i + 1][kn], rings[r_i + 1][k]))
        sub.faces.new(list(reversed(rings[0])))
        sub.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
        _bevel_bmesh(sub, width=0.055, segments=1)

        vmap = {v: bm.verts.new(v.co) for v in sub.verts}
        for f in sub.faces:
            try:
                bm.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                pass
        sub.free()

    _normalize_bmesh_bounds(bm, (w, d, h))
    mesh = bpy.data.meshes.new("rock_pillar_01_mesh")
    bm.to_mesh(mesh)
    bm.free()
    return [_link_obj("rock_pillar_01", mesh, mats["stone_moss"], flat_facets=True)]


def build_wall_ruin_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Modular ruined dungeon wall: chunky beveled masonry courses + broken upper silhouette."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])
    bm_wall = bmesh.new()
    bm_trim = bmesh.new()

    # Grounded plinth base
    _add_beveled_box(bm_trim, (w, d * 1.08, 0.28), (0.0, 0.0, 0.14), bevel=0.03)

    # 4 staggered courses with broken ruin cutout on right/upper center
    course_h = (h - 0.28) / 4.0
    for row in range(4):
        z_c = 0.28 + (row + 0.5) * course_h
        cols = 5 if row % 2 == 0 else 4
        block_w = w / cols
        for col in range(cols):
            # Ruined stepped silhouette on top courses
            if row == 3 and col in (1, 2):
                continue
            if row == 2 and col == 2:
                # Shorter broken block
                bh = course_h * 0.62
                xc = -w * 0.5 + (col + 0.5) * block_w
                _add_beveled_box(
                    bm_wall,
                    (block_w * 0.94, d * rng.uniform(0.92, 1.02), bh),
                    (xc, rng.uniform(-0.02, 0.02), 0.28 + row * course_h + bh * 0.5),
                    bevel=0.035,
                    rot_euler=(0.0, rng.uniform(-0.03, 0.03), rng.uniform(-0.02, 0.02)),
                )
                continue

            xc = -w * 0.5 + (col + 0.5) * block_w
            _add_beveled_box(
                bm_wall,
                (block_w * 0.95, d * rng.uniform(0.92, 1.04), course_h * 0.95),
                (xc, rng.uniform(-0.02, 0.02), z_c),
                bevel=0.038,
                rot_euler=(0.0, rng.uniform(-0.02, 0.02), rng.uniform(-0.02, 0.02)),
            )

    # Corner stone pilaster caps sitting cleanly on top of plinth (stone_ruin)
    pil_h_l = h * 0.96 - 0.28
    pil_h_r = h * 0.80 - 0.28
    _add_beveled_box(bm_trim, (0.58, d * 1.15, pil_h_l), (-w * 0.5 + 0.29, 0.0, 0.28 + pil_h_l * 0.5), bevel=0.035)
    _add_beveled_box(bm_trim, (0.58, d * 1.15, pil_h_r), (w * 0.5 - 0.29, 0.0, 0.28 + pil_h_r * 0.5), bevel=0.035)

    m_wall = bpy.data.meshes.new("wall_ruin_01_blocks")
    bm_wall.to_mesh(m_wall)
    bm_wall.free()

    m_trim = bpy.data.meshes.new("wall_ruin_01_trim")
    bm_trim.to_mesh(m_trim)
    bm_trim.free()

    return [
        _link_obj("wall_ruin_01_blocks", m_wall, mats["stone_moss"]),
        _link_obj("wall_ruin_01_trim", m_trim, mats["stone_ruin"]),
    ]


def build_floor_stone_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Modular broad flagstone floor tile (3x3x0.18m) with quiet low-contrast seams."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])
    bm = bmesh.new()

    # Recessed mortar base slab
    _add_beveled_box(bm, (w, d, h * 0.65), (0.0, 0.0, h * 0.325), bevel=0.01)

    # 3x3 broad calm flagstones (Death's Door arena style: generous slabs, quiet seams)
    grid = 3
    tile_w = w / grid
    tile_d = d / grid
    for gx in range(grid):
        for gy in range(grid):
            xc = -w * 0.5 + (gx + 0.5) * tile_w + rng.uniform(-0.015, 0.015)
            yc = -d * 0.5 + (gy + 0.5) * tile_d + rng.uniform(-0.015, 0.015)
            slab_h = h * rng.uniform(0.46, 0.54)
            _add_beveled_box(
                bm,
                (tile_w * 0.94, tile_d * 0.94, slab_h),
                (xc, yc, h * 0.50 + slab_h * 0.46),
                bevel=0.025,
                rot_euler=(rng.uniform(-0.006, 0.006), rng.uniform(-0.006, 0.006), 0.0),
            )

    _normalize_bmesh_bounds(bm, (w, d, h))
    mesh = bpy.data.meshes.new("floor_stone_01_mesh")
    bm.to_mesh(mesh)
    bm.free()
    return [_link_obj("floor_stone_01", mesh, mats["stone_ruin"])]


def build_crystal_teal_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Cluster of tapered teal crystals (3 large + 2 medium prisms) rooted in a stone base."""
    w, d, h = spec["dimensions_m"]
    rng = random.Random(spec["seed"])

    # Dark stone base (shares stone_moss!)
    base_mesh = _create_faceted_rock_mesh(
        "crystal_teal_01_base",
        (w * 0.96, d * 0.92, h * 0.28),
        seed=spec["seed"] + 5,
        planes=8,
        bevel_width=0.035,
    )
    base_obj = _link_obj("crystal_teal_01_base", base_mesh, mats["stone_moss"])

    # Faceted crystal prisms
    bm_c = bmesh.new()
    shards = [
        # (x, y, z0, radius, height, tilt_x, tilt_y, sides)
        (0.0, 0.0, h * 0.14, 0.21, h * 0.86, 0.06, -0.08, 6),
        (-0.24, 0.12, h * 0.12, 0.16, h * 0.64, -0.22, -0.26, 5),
        (0.26, -0.08, h * 0.12, 0.15, h * 0.58, 0.24, 0.18, 6),
        (0.08, 0.24, h * 0.10, 0.12, h * 0.42, -0.34, 0.14, 5),
        (-0.18, -0.20, h * 0.10, 0.11, h * 0.36, 0.28, -0.28, 5),
    ]
    for sx, sy, z0, rad, ch, tx, ty, sides in shards:
        sub = bmesh.new()
        r_bot = [
            sub.verts.new((math.cos(k / sides * math.tau) * rad * 0.85, math.sin(k / sides * math.tau) * rad * 0.85, 0.0))
            for k in range(sides)
        ]
        r_mid = [
            sub.verts.new((math.cos(k / sides * math.tau) * rad * 1.05, math.sin(k / sides * math.tau) * rad * 1.05, ch * 0.72))
            for k in range(sides)
        ]
        tip = sub.verts.new((rng.uniform(-0.02, 0.02), rng.uniform(-0.02, 0.02), ch))
        for k in range(sides):
            kn = (k + 1) % sides
            sub.faces.new((r_bot[k], r_bot[kn], r_mid[kn], r_mid[k]))
            sub.faces.new((r_mid[k], r_mid[kn], tip))
        sub.faces.new(list(reversed(r_bot)))
        bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
        _bevel_bmesh(sub, width=0.012, segments=1)

        m = Matrix.Translation((sx, sy, z0)) @ Euler((tx, ty, rng.uniform(0, math.tau)), "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(sub, matrix=m, verts=sub.verts)

        vmap = {v: bm_c.verts.new(v.co) for v in sub.verts}
        for f in sub.faces:
            try:
                bm_c.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                pass
        sub.free()

    c_mesh = bpy.data.meshes.new("crystal_teal_01_shards")
    bm_c.to_mesh(c_mesh)
    bm_c.free()
    c_obj = _link_obj("crystal_teal_01_shards", c_mesh, mats["crystal_teal"])
    # Crystals benefit from crisp flat-shaded facets
    for poly in c_obj.data.polygons:
        poly.use_smooth = False

    return [base_obj, c_obj]


def build_chest_iron_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Chunky wood chest with iron bands and a SEPARATE interactive lid object."""
    w, d, h = spec["dimensions_m"]
    body_h = h * 0.62
    lid_h = h * 0.38

    # Wood body
    bm_bw = bmesh.new()
    _add_beveled_box(bm_bw, (w * 0.94, d * 0.92, body_h), (0.0, 0.0, body_h * 0.5), bevel=0.025, taper_top=1.05)
    m_bw = bpy.data.meshes.new("chest_iron_01_body_wood")
    bm_bw.to_mesh(m_bw)
    bm_bw.free()

    # Iron bands on body + lock plate
    bm_bi = bmesh.new()
    for x_off in (-w * 0.44, 0.0, w * 0.44):
        _add_beveled_box(bm_bi, (0.085, d * 0.98, body_h * 0.98), (x_off, 0.0, body_h * 0.5), bevel=0.012, taper_top=1.04)
    # Bottom iron rim + front lock plate
    _add_beveled_box(bm_bi, (w * 0.98, d * 0.96, 0.075), (0.0, 0.0, 0.04), bevel=0.012)
    _add_beveled_box(bm_bi, (0.18, 0.06, 0.20), (0.0, -d * 0.49, body_h * 0.82), bevel=0.012)
    m_bi = bpy.data.meshes.new("chest_iron_01_body_iron")
    bm_bi.to_mesh(m_bi)
    bm_bi.free()

    # Separate domed lid (wood)
    bm_lw = bmesh.new()
    _add_beveled_box(bm_lw, (w * 0.98, d * 0.96, lid_h * 0.65), (0.0, 0.0, body_h + lid_h * 0.32), bevel=0.032, taper_top=0.88)
    _add_beveled_box(bm_lw, (w * 0.94, d * 0.72, lid_h * 0.45), (0.0, 0.0, body_h + lid_h * 0.74), bevel=0.035, taper_top=0.78)
    m_lw = bpy.data.meshes.new("chest_iron_01_lid_wood")
    bm_lw.to_mesh(m_lw)
    bm_lw.free()

    # Separate lid iron bands hugging domed lid
    bm_li = bmesh.new()
    for x_off in (-w * 0.45, 0.0, w * 0.45):
        _add_beveled_box(bm_li, (0.09, d * 1.00, lid_h * 0.68), (x_off, 0.0, body_h + lid_h * 0.34), bevel=0.014, taper_top=0.88)
        _add_beveled_box(bm_li, (0.09, d * 0.78, lid_h * 0.44), (x_off, 0.0, body_h + lid_h * 0.76), bevel=0.014, taper_top=0.78)
    m_li = bpy.data.meshes.new("chest_iron_01_lid_iron")
    bm_li.to_mesh(m_li)
    bm_li.free()

    return [
        _link_obj("chest_iron_01_body_wood", m_bw, mats["wood_planks"]),
        _link_obj("chest_iron_01_body_iron", m_bi, mats["iron_dark"]),
        _link_obj("chest_iron_01_lid_wood", m_lw, mats["wood_planks"]),
        _link_obj("chest_iron_01_lid_iron", m_li, mats["iron_dark"]),
    ]


def build_barrel_wood_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Bulging wood barrel with broad staves and two chunky iron hoops."""
    w, d, h = spec["dimensions_m"]
    r_max = w * 0.5

    bm_w = bmesh.new()
    segs = 10
    z_profile = [
        (0.0, 0.80),
        (h * 0.22, 0.94),
        (h * 0.50, 1.00),
        (h * 0.78, 0.94),
        (h, 0.80),
    ]
    rings = []
    for z, rf in z_profile:
        ring = [
            bm_w.verts.new((math.cos(k / segs * math.tau) * r_max * rf, math.sin(k / segs * math.tau) * r_max * rf, z))
            for k in range(segs)
        ]
        rings.append(ring)
    for ri in range(len(rings) - 1):
        for k in range(segs):
            kn = (k + 1) % segs
            bm_w.faces.new((rings[ri][k], rings[ri][kn], rings[ri + 1][kn], rings[ri + 1][k]))
    bm_w.faces.new(list(reversed(rings[0])))
    # Recessed top lid
    top_inner = [
        bm_w.verts.new((math.cos(k / segs * math.tau) * r_max * 0.70, math.sin(k / segs * math.tau) * r_max * 0.70, h - 0.04))
        for k in range(segs)
    ]
    for k in range(segs):
        kn = (k + 1) % segs
        bm_w.faces.new((rings[-1][k], rings[-1][kn], top_inner[kn], top_inner[k]))
    bm_w.faces.new(top_inner)
    bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)
    _bevel_bmesh(bm_w, width=0.012, segments=1)

    m_w = bpy.data.meshes.new("barrel_wood_01_wood")
    bm_w.to_mesh(m_w)
    bm_w.free()

    # Two forged iron hoops hugging the barrel staves cleanly
    bm_i = bmesh.new()
    for z_hoop, r_f in [(h * 0.22, 0.925), (h * 0.78, 0.925)]:
        sub = bmesh.new()
        bmesh.ops.create_cone(
            sub,
            cap_ends=False,
            cap_tris=False,
            segments=segs,
            radius1=r_max * r_f,
            radius2=r_max * r_f,
            depth=0.075,
        )
        bmesh.ops.transform(sub, matrix=Matrix.Translation((0.0, 0.0, z_hoop)), verts=sub.verts)
        geom_ext = bmesh.ops.extrude_face_region(sub, geom=list(sub.faces))
        ext_verts = [e for e in geom_ext["geom"] if isinstance(e, bmesh.types.BMVert)]
        for v in ext_verts:
            radial = Vector((v.co.x, v.co.y, 0.0))
            if radial.length > 1e-4:
                v.co += radial.normalized() * 0.024
        bmesh.ops.recalc_face_normals(sub, faces=sub.faces)
        vmap = {v: bm_i.verts.new(v.co) for v in sub.verts}
        for f in sub.faces:
            try:
                bm_i.faces.new([vmap[v] for v in f.verts])
            except ValueError:
                pass
        sub.free()

    m_i = bpy.data.meshes.new("barrel_wood_01_iron")
    bm_i.to_mesh(m_i)
    bm_i.free()

    return [
        _link_obj("barrel_wood_01_wood", m_w, mats["wood_planks"]),
        _link_obj("barrel_wood_01_iron", m_i, mats["iron_dark"]),
    ]


def build_lantern_amber_01(spec: dict[str, Any], mats: dict[str, bpy.types.Material]) -> list[bpy.types.Object]:
    """Squat forged iron lantern with warm glowing amber glass inset (<= 800 tris)."""
    w, d, h = spec["dimensions_m"]

    bm_i = bmesh.new()
    # Stepped base
    _add_beveled_box(bm_i, (w, d, h * 0.14), (0.0, 0.0, h * 0.07), bevel=0.012, taper_top=0.88)
    # 4 corner cage ribs (economical bevel=0.0 for sub-800 tri budget)
    rib_off = w * 0.34
    for sx in (-rib_off, rib_off):
        for sy in (-rib_off, rib_off):
            _add_beveled_box(bm_i, (0.044, 0.044, h * 0.48), (sx, sy, h * 0.38), bevel=0.0)
    # Peaked cap + chimney + top ring
    _add_beveled_box(bm_i, (w * 1.06, d * 1.06, h * 0.14), (0.0, 0.0, h * 0.68), bevel=0.014, taper_top=0.62)
    _add_beveled_box(bm_i, (w * 0.44, d * 0.44, h * 0.12), (0.0, 0.0, h * 0.80), bevel=0.0, taper_top=0.72)
    _add_beveled_box(bm_i, (w * 0.42, 0.036, h * 0.14), (0.0, 0.0, h * 0.92), bevel=0.0)

    m_i = bpy.data.meshes.new("lantern_amber_01_iron")
    bm_i.to_mesh(m_i)
    bm_i.free()

    # Glowing amber glass inset
    bm_g = bmesh.new()
    _add_beveled_box(bm_g, (w * 0.62, d * 0.62, h * 0.46), (0.0, 0.0, h * 0.38), bevel=0.016, taper_top=0.92)
    m_g = bpy.data.meshes.new("lantern_amber_01_glass")
    bm_g.to_mesh(m_g)
    bm_g.free()

    return [
        _link_obj("lantern_amber_01_iron", m_i, mats["iron_dark"]),
        _link_obj("lantern_amber_01_glass", m_g, mats["lantern_amber"]),
    ]


BUILDERS = {
    "rock_moss_01": build_rock_moss_01,
    "rock_pillar_01": build_rock_pillar_01,
    "wall_ruin_01": build_wall_ruin_01,
    "floor_stone_01": build_floor_stone_01,
    "crystal_teal_01": build_crystal_teal_01,
    "chest_iron_01": build_chest_iron_01,
    "barrel_wood_01": build_barrel_wood_01,
    "lantern_amber_01": build_lantern_amber_01,
}
