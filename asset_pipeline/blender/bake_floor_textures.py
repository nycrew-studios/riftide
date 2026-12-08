"""Headless Blender Cycles baker for seamless 3D-sculpted diagonal flagstone floor PBR textures.

Constructs a 3x3 tiled high-poly 3D mesh of 8 canonical 45°-rotated diagonal square flagstone
slabs per 1x1 unit tile (2x2 repeating diamond lattice) plus a recessed earthy mortar bed,
bakes the central [0..1, 0..1] square via Selected-to-Active Cycles CPU baking to:
  - web/public/textures/dd_floor_albedo.png  (1024x1024, sRGB neutral painterly diffuse)
  - web/public/textures/dd_floor_normal.png  (1024x1024, Linear OpenGL +Y tangent-space normal)
  - web/public/textures/dd_floor_orm.png     (1024x1024, Linear R=AO, G=Roughness, B=0.0 Metallic)
and renders an angled 3D studio preview (tiled 2x2) to:
  - asset_pipeline/runs/floor_bake_preview.png

Usage:
  blender --background --python asset_pipeline/blender/bake_floor_textures.py -- \
    --repo-root /abs/path [--res 1024] [--samples 48]
"""

from __future__ import annotations

import argparse
import hashlib
import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector, noise


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", required=True)
    parser.add_argument("--res", type=int, default=1024)
    parser.add_argument("--samples", type=int, default=48)
    parser.add_argument("--grid-n", type=int, default=44, help="Subdivision resolution per slab edge")
    return parser.parse_args(argv)


def hex_to_linear_rgb(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))

    def srgb_to_lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b))


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 <= edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def _edge_hash(mx: float, my: float) -> int:
    """Deterministic periodic hash for a shared diagonal edge midpoint (mod 1.0)."""
    qx = round((mx % 1.0) * 16.0) % 16
    qy = round((my % 1.0) * 16.0) % 16
    raw = f"edge_{qx}_{qy}".encode("utf-8")
    return int(hashlib.md5(raw).hexdigest()[:8], 16)


def _periodic_fbm(x: float, y: float, freq: float, seed_z: float, octaves: int = 3) -> float:
    """Exact 1.0-periodic smooth 2D noise via 3D/torus sampling."""
    ax = x * math.tau
    ay = y * math.tau
    r = freq / math.tau
    val = 0.0
    amp = 0.55
    norm = 0.0
    for o in range(octaves):
        mul = 2.0 ** o
        # Combine two orthogonal torus projections for isotropic 2D periodic variation
        p1 = Vector((math.cos(ax) * r * mul, math.sin(ax) * r * mul, math.cos(ay) * r * mul + seed_z + o * 7.3))
        p2 = Vector((math.cos(ay) * r * mul + 13.1, math.sin(ay) * r * mul, math.sin(ax) * r * mul + seed_z + o * 5.7))
        n = 0.5 * (noise.noise(p1) + noise.noise(p2))
        val += n * amp
        norm += amp
        amp *= 0.5
    return val / max(norm, 1e-6)


def _edge_wobble_and_chips(edge_mid_x: float, edge_mid_y: float, s: float, side_sign: float) -> tuple[float, float]:
    """Return (meander_offset, chip_indent) along an edge for parameter s in [-1, 1].

    meander_offset is shared across both slabs meeting at this edge (pinned to 0 at s=±1)
    so grooves wind organically without pinching or overlapping.
    chip_indent is slab-specific localized bevel chipping (pinned to 0 near corners).
    """
    eh = _edge_hash(edge_mid_x, edge_mid_y)
    rng_shared = random.Random(eh)
    p1 = rng_shared.uniform(0.0, math.tau)
    p2 = rng_shared.uniform(0.0, math.tau)
    a1 = rng_shared.uniform(0.016, 0.028)
    a2 = rng_shared.uniform(0.008, 0.015)

    # Window smoothly pins corners (s = ±1) so 4-way corner junctions align cleanly
    win = max(0.0, 1.0 - s * s) ** 1.45
    meander = win * (a1 * math.sin(s * math.pi * 1.15 + p1) + a2 * math.cos(s * math.pi * 2.35 + p2))

    # Slab-specific natural chipped notches along the bevel lip
    chip_seed = eh ^ (0x51A7B3 if side_sign > 0 else 0xA93C1D)
    rng_chip = random.Random(chip_seed)
    chip = 0.0
    n_chips = rng_chip.randint(2, 4)
    for _ in range(n_chips):
        c_pos = rng_chip.uniform(-0.78, 0.78)
        c_width = rng_chip.uniform(0.075, 0.165)
        c_depth = rng_chip.uniform(0.016, 0.044)
        d = (s - c_pos) / c_width
        if abs(d) < 2.6:
            chip += c_depth * math.exp(-(d * d) * 1.65)
    chip *= win
    return meander, min(chip, 0.055)


def _edge_packed_coords(n: int) -> list[float]:
    """Generate n+1 coordinates in [-1, 1] with higher vertex density near the beveled edges."""
    coords = []
    for i in range(n + 1):
        t = (i / n) * 2.0 - 1.0  # [-1, 1]
        # Blend linear with subtle cubic compression near ±1 for crisp bevel curvature
        s = math.copysign(1.0, t)
        a = abs(t)
        packed = 0.62 * a + 0.38 * (1.0 - (1.0 - a) ** 1.85)
        coords.append(s * packed)
    return coords


def build_flagstone_highpoly(grid_n: int = 44) -> tuple[bpy.types.Object, bpy.types.Object]:
    """Build 3x3 tiled high-poly 3D sculpted diagonal flagstones + recessed mortar bed.

    8 canonical 45°-rotated square slabs tile [0..1, 0..1]:
      - Sublattice A: (0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75)
      - Sublattice B: (0.00, 0.00), (0.50, 0.00), (0.00, 0.50), (0.50, 0.50)
    Every slab is replicated cleanly across tx, ty in {-1, 0, 1} for 100% seamless baking.
    """
    canonical_centers = [
        (0.25, 0.25),
        (0.75, 0.25),
        (0.25, 0.75),
        (0.75, 0.75),
        (0.00, 0.00),
        (0.50, 0.00),
        (0.00, 0.50),
        (0.50, 0.50),
    ]

    # Per-slab subtle deterministic variations (tonal offset, height bias, sub-masonry split layout)
    slab_specs = []
    for idx, (cx, cy) in enumerate(canonical_centers):
        rng = random.Random(4200 + idx * 137)
        # Sub-masonry faint worn interior block divisions (2x2 or 2x1 irregular splits)
        split_u = rng.uniform(-0.18, 0.18)
        split_v = rng.uniform(-0.18, 0.18)
        has_v_split = rng.random() > 0.22
        sub_tones = [rng.uniform(-1.0, 1.0) for _ in range(4)]
        sub_heights = [rng.uniform(-0.0011, 0.0011) for _ in range(4)]
        slab_specs.append(
            {
                "idx": idx,
                "cx": cx,
                "cy": cy,
                "tone": rng.uniform(-1.0, 1.0),
                "warmth": rng.uniform(-1.0, 1.0),
                "height_bias": rng.uniform(-0.0016, 0.0016),
                "tilt_u": rng.uniform(-0.0012, 0.0012),
                "tilt_v": rng.uniform(-0.0012, 0.0012),
                "split_u": split_u,
                "split_v": split_v,
                "has_v_split": has_v_split,
                "sub_tones": sub_tones,
                "sub_heights": sub_heights,
                "noise_seed": idx * 9.3 + 2.7,
            }
        )

    uv_samples = _edge_packed_coords(grid_n)
    mortar_z = -0.045
    skirt_z = -0.052

    # Pre-build geometry + vertex attributes for the 8 canonical slabs once, then tile 3x3
    canonical_slabs_data = []
    for spec in slab_specs:
        cx, cy = spec["cx"], spec["cy"]
        # Edge midpoints for the 4 edges: u=+1, u=-1, v=+1, v=-1
        # Recall: dx = (u - v) * 0.125, dy = (u + v) * 0.125
        e_u_pos = (cx + 0.125, cy + 0.125)
        e_u_neg = (cx - 0.125, cy - 0.125)
        e_v_pos = (cx - 0.125, cy + 0.125)
        e_v_neg = (cx + 0.125, cy - 0.125)

        verts_local = []
        attrs_local = []  # (slab_tone_01, bevel_lip_01, sub_groove_01, sub_tone_01, mortar_blend_01)

        for iv, v in enumerate(uv_samples):
            # Shared meander + slab-specific chip along u=+1 and u=-1 edges
            m_up, chip_up = _edge_wobble_and_chips(e_u_pos[0], e_u_pos[1], v, +1.0)
            m_un, chip_un = _edge_wobble_and_chips(e_u_neg[0], e_u_neg[1], v, -1.0)

            for iu, u in enumerate(uv_samples):
                m_vp, chip_vp = _edge_wobble_and_chips(e_v_pos[0], e_v_pos[1], u, +1.0)
                m_vn, chip_vn = _edge_wobble_and_chips(e_v_neg[0], e_v_neg[1], u, -1.0)

                # Interpolate meander smoothly across slab interior so coordinates stay diffeomorphic
                tu = 0.5 * (u + 1.0)
                tv = 0.5 * (v + 1.0)
                u_wobbled = u + (tu * m_up + (1.0 - tu) * m_un)
                v_wobbled = v + (tv * m_vp + (1.0 - tv) * m_vn)

                # World XY position of this canonical slab vertex
                wx = cx + (u_wobbled - v_wobbled) * 0.125
                wy = cy + (u_wobbled + v_wobbled) * 0.125

                # Signed inward distances from each of the 4 meandering slab edges (0 at groove centerline)
                d_up = (1.0 - u) - chip_up
                d_un = (1.0 + u) - chip_un
                d_vp = (1.0 - v) - chip_vp
                d_vn = (1.0 + v) - chip_vn

                # Rounded corner pocket inset at 4-way corner junctions
                corner_r = 0.15
                cu = max(0.0, corner_r - min(d_up, d_un))
                cv = max(0.0, corner_r - min(d_vp, d_vn))
                corner_pull = math.hypot(cu, cv) - max(cu, cv)
                d_edge = min(d_up, d_un, d_vp, d_vn) - corner_pull * 0.78

                # Groove half-width (~2.8% of slab width) + rounded sculpted bevel shoulder (~4.5-5.5%)
                groove_half = 0.028
                bevel_span = 0.118  # smooth rounded bevel shoulder

                # Compute sculpted 3D bevel height profile (quarter-ellipse / smooth rounded stone shoulder)
                if d_edge <= groove_half:
                    # Tuck outer perimeter skirt cleanly below the recessed mortar bed
                    z_bevel = skirt_z
                    bevel_lip = 0.0
                    mortar_blend = 1.0
                elif d_edge < groove_half + bevel_span:
                    bt = (d_edge - groove_half) / bevel_span  # 0 at trough floor, 1 at top flat shoulder
                    # Rounded stone bevel profile: steeper near mortar, smoothly easing onto top face
                    h_curve = math.sin(bt * math.pi * 0.5) ** 0.72
                    z_bevel = mortar_z + (0.0 - mortar_z) * h_curve
                    # Lip highlight peaks on the upper worn bevel shoulder (bt around 0.55..0.95)
                    lip_bell = math.exp(-(((bt - 0.72) / 0.27) ** 2))
                    # Slightly boost lip highlight right around chipped notches for crisp light catch
                    chip_boost = min(0.28, (chip_up + chip_un + chip_vp + chip_vn) * 4.0)
                    bevel_lip = min(1.0, lip_bell * (0.94 + chip_boost))
                    mortar_blend = 1.0 - smoothstep(0.0, 0.28, bt)
                else:
                    z_bevel = 0.0
                    # Gentle tail fade of worn lip highlight just inside shoulder
                    tail = smoothstep(groove_half + bevel_span + 0.065, groove_half + bevel_span, d_edge)
                    bevel_lip = tail * 0.30
                    mortar_blend = 0.0

                # Top surface organic rolling wear + slight worn dish in center
                interior_mask = smoothstep(groove_half + 0.02, groove_half + bevel_span + 0.05, d_edge)
                r2_center = u * u + v * v
                center_dish = -0.0024 * math.exp(-r2_center * 1.45)

                # Smooth periodic undulating stone surface wear
                undul_broad = _periodic_fbm(wx, wy, freq=4.5, seed_z=3.1, octaves=2) * 0.0032
                undul_med = _periodic_fbm(wx, wy, freq=11.0, seed_z=19.4, octaves=2) * 0.0012

                # Faint worn rectangular sub-masonry block relief inside each large slab
                su = spec["split_u"]
                sv = spec["split_v"]
                # Soft organic wobble on sub-masonry seam lines
                seam_wob = 0.032 * math.sin(v * 3.8 + spec["idx"] * 1.7)
                seam_wob_v = 0.032 * math.cos(u * 3.8 + spec["idx"] * 2.3)
                d_sub_u = abs(u - su - seam_wob)
                d_sub_v = abs(v - sv - seam_wob_v) if spec["has_v_split"] else 9.0
                d_sub = min(d_sub_u, d_sub_v)
                sub_fade = smoothstep(0.10, 0.24, d_edge)
                sub_groove = (1.0 - smoothstep(0.010, 0.052, d_sub)) * sub_fade

                # Smooth blend across sub-seam so rectangular sub-block patches read soft & painterly
                bu = smoothstep(-0.055, 0.055, u - su - seam_wob)
                bv = smoothstep(-0.055, 0.055, v - sv - seam_wob_v) if spec["has_v_split"] else 0.0
                st0 = spec["sub_tones"][0] * (1.0 - bu) + spec["sub_tones"][1] * bu
                st1 = spec["sub_tones"][2] * (1.0 - bu) + spec["sub_tones"][3] * bu
                sub_tone_val = st0 * (1.0 - bv) + st1 * bv

                sh0 = spec["sub_heights"][0] * (1.0 - bu) + spec["sub_heights"][1] * bu
                sh1 = spec["sub_heights"][2] * (1.0 - bu) + spec["sub_heights"][3] * bu
                sub_height_step = (sh0 * (1.0 - bv) + sh1 * bv) * sub_fade

                z_top_detail = (
                    spec["height_bias"]
                    + u * spec["tilt_u"]
                    + v * spec["tilt_v"]
                    + center_dish
                    + undul_broad
                    + undul_med
                    + sub_height_step
                    - sub_groove * 0.0028
                ) * interior_mask

                wz = z_bevel + z_top_detail

                # Encode vertex color attributes in [0..1] for Cycles shader
                # R = slab_tone (0.5 neutral), G = bevel_lip, B = sub_tone (0.5 neutral), A = sub_groove
                slab_tone_01 = max(0.0, min(1.0, 0.5 + spec["tone"] * 0.45))
                sub_tone_01 = max(0.0, min(1.0, 0.5 + sub_tone_val * 0.45))
                # Encode secondary attribute: (mortar_blend, warmth_01, interior_mask, 1.0)
                warmth_01 = max(0.0, min(1.0, 0.5 + spec["warmth"] * 0.45))

                verts_local.append((wx, wy, wz))
                attrs_local.append((slab_tone_01, bevel_lip, sub_tone_01, sub_groove, mortar_blend, warmth_01))

        canonical_slabs_data.append((verts_local, attrs_local))

    # Assemble all 3x3 tiled copies into one clean high-poly slabs mesh
    bm = bmesh.new()
    stride = grid_n + 1
    layer_attr1 = bm.loops.layers.color.new("SlabMasks")
    layer_attr2 = bm.loops.layers.color.new("SlabAux")

    for ty in (-1, 0, 1):
        for tx in (-1, 0, 1):
            for verts_local, attrs_local in canonical_slabs_data:
                bm_verts = [bm.verts.new((vx + tx, vy + ty, vz)) for (vx, vy, vz) in verts_local]
                for iv in range(grid_n):
                    row0 = iv * stride
                    row1 = (iv + 1) * stride
                    for iu in range(grid_n):
                        i00 = row0 + iu
                        i10 = row0 + iu + 1
                        i11 = row1 + iu + 1
                        i01 = row1 + iu
                        f = bm.faces.new((bm_verts[i00], bm_verts[i10], bm_verts[i11], bm_verts[i01]))
                        f.smooth = True
                        for loop, idx_v in zip(f.loops, (i00, i10, i11, i01)):
                            a = attrs_local[idx_v]
                            loop[layer_attr1] = (a[0], a[1], a[2], a[3])
                            loop[layer_attr2] = (a[4], a[5], 1.0, 1.0)

    # Enforce upward +Z normals on open heightfield slab sheets (NEVER recalc_face_normals on open sheets!)
    for f in bm.faces:
        f.normal_update()
        if f.normal.z < 0.0:
            f.normal_flip()
    slabs_mesh = bpy.data.meshes.new("FlagstoneSlabs_HP")
    bm.to_mesh(slabs_mesh)
    bm.free()
    slabs_obj = bpy.data.objects.new("FlagstoneSlabs_HP", slabs_mesh)
    bpy.context.collection.objects.link(slabs_obj)

    # Build continuous 3x3 tiled earthy recessed mortar trough bed underneath (z ≈ -0.045)
    bm_m = bmesh.new()
    m_res = 96
    x_min, x_max = -0.6, 1.6
    m_verts = []
    for iy in range(m_res + 1):
        wy = x_min + (x_max - x_min) * (iy / m_res)
        for ix in range(m_res + 1):
            wx = x_min + (x_max - x_min) * (ix / m_res)
            # Subtle periodic organic earthen bump in mortar grooves
            mz = mortar_z + _periodic_fbm(wx, wy, freq=14.0, seed_z=41.2, octaves=2) * 0.0032
            m_verts.append(bm_m.verts.new((wx, wy, mz)))

    m_stride = m_res + 1
    for iy in range(m_res):
        r0 = iy * m_stride
        r1 = (iy + 1) * m_stride
        for ix in range(m_res):
            f = bm_m.faces.new((m_verts[r0 + ix], m_verts[r0 + ix + 1], m_verts[r1 + ix + 1], m_verts[r1 + ix]))
            f.smooth = True

    for f in bm_m.faces:
        f.normal_update()
        if f.normal.z < 0.0:
            f.normal_flip()
    mortar_mesh = bpy.data.meshes.new("FlagstoneMortar_HP")
    bm_m.to_mesh(mortar_mesh)
    bm_m.free()
    mortar_obj = bpy.data.objects.new("FlagstoneMortar_HP", mortar_mesh)
    bpy.context.collection.objects.link(mortar_obj)

    return slabs_obj, mortar_obj


def _add_periodic_4d_noise(
    nt: bpy.types.NodeTree,
    pos_socket: bpy.types.NodeSocket,
    freq: float,
    detail: float,
    roughness: float,
    seed_offset: float,
    x_loc: int,
    y_loc: int,
) -> bpy.types.NodeSocket:
    """Create a 100% 1.0-periodic seamless 4D Cycles noise texture from world XY coordinates."""
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    sep.location = (x_loc, y_loc)
    nt.links.new(pos_socket, sep.inputs["Vector"])

    # ax = X * 2*pi, ay = Y * 2*pi
    mx = nt.nodes.new("ShaderNodeMath")
    mx.operation = "MULTIPLY"
    mx.inputs[1].default_value = math.tau
    mx.location = (x_loc + 160, y_loc + 80)
    nt.links.new(sep.outputs["X"], mx.inputs[0])

    my = nt.nodes.new("ShaderNodeMath")
    my.operation = "MULTIPLY"
    my.inputs[1].default_value = math.tau
    my.location = (x_loc + 160, y_loc - 80)
    nt.links.new(sep.outputs["Y"], my.inputs[0])

    radius = freq / math.tau

    def trig_scaled(op: str, in_sock: bpy.types.NodeSocket, dx: int, dy: int, offset: float = 0.0):
        t = nt.nodes.new("ShaderNodeMath")
        t.operation = op
        t.location = (x_loc + dx, y_loc + dy)
        nt.links.new(in_sock, t.inputs[0])

        s = nt.nodes.new("ShaderNodeMath")
        s.operation = "MULTIPLY_ADD"
        s.inputs[1].default_value = radius
        s.inputs[2].default_value = offset
        s.location = (x_loc + dx + 150, y_loc + dy)
        nt.links.new(t.outputs["Value"], s.inputs[0])
        return s.outputs["Value"]

    cx = trig_scaled("COSINE", mx.outputs["Value"], 320, 140, seed_offset)
    sx = trig_scaled("SINE", mx.outputs["Value"], 320, 40, seed_offset * 0.7)
    cy = trig_scaled("COSINE", my.outputs["Value"], 320, -60, -seed_offset * 0.5)
    sy = trig_scaled("SINE", my.outputs["Value"], 320, -160, seed_offset * 1.3)

    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    comb.location = (x_loc + 640, y_loc + 20)
    nt.links.new(cx, comb.inputs["X"])
    nt.links.new(sx, comb.inputs["Y"])
    nt.links.new(cy, comb.inputs["Z"])

    n4d = nt.nodes.new("ShaderNodeTexNoise")
    n4d.noise_dimensions = "4D"
    n4d.location = (x_loc + 820, y_loc)
    n4d.inputs["Scale"].default_value = 1.0
    n4d.inputs["Detail"].default_value = detail
    n4d.inputs["Roughness"].default_value = roughness
    nt.links.new(comb.outputs["Vector"], n4d.inputs["Vector"])
    nt.links.new(sy, n4d.inputs["W"])
    return n4d.outputs["Fac"]


def build_flagstone_materials() -> tuple[bpy.types.Material, bpy.types.Material]:
    """Build Cycles procedural materials for the sculpted slabs and recessed earthy mortar bed."""
    # Target palette colors (sRGB -> Linear)
    # Stone faces: weathered olive-sage-grey #83866c .. #93967a
    c_stone_dark = hex_to_linear_rgb("#7e8267")
    c_stone_mid = hex_to_linear_rgb("#8b8e73")
    c_stone_light = hex_to_linear_rgb("#96997d")
    c_stone_warm = hex_to_linear_rgb("#949272")
    # Sunlit ochre-buff bevel lip highlight (#b2a376)
    c_lip_ochre = hex_to_linear_rgb("#b2a376")
    # Recessed earthy umber-brown mortar (#3a2e1f .. #2c2216) — NEVER digital black!
    c_mortar_mid = hex_to_linear_rgb("#3a2e1f")
    c_mortar_deep = hex_to_linear_rgb("#2c2216")
    c_sub_groove = hex_to_linear_rgb("#65644e")

    # 1. Sculpted Stone Slabs Material
    mat_slab = bpy.data.materials.new("Mat_FlagstoneSlabs")
    mat_slab.use_nodes = True
    nt = mat_slab.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (1800, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (1450, 0)
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    geom.location = (-1400, 100)

    # Read sculpted vertex attribute masks
    attr1 = nt.nodes.new("ShaderNodeAttribute")
    attr1.attribute_name = "SlabMasks"
    attr1.location = (-1000, 620)
    sep1 = nt.nodes.new("ShaderNodeSeparateColor")
    sep1.location = (-780, 620)
    nt.links.new(attr1.outputs["Color"], sep1.inputs["Color"])
    # Red=slab_tone, Green=bevel_lip, Blue=sub_tone, Alpha=sub_groove

    attr2 = nt.nodes.new("ShaderNodeAttribute")
    attr2.attribute_name = "SlabAux"
    attr2.location = (-1000, 360)
    sep2 = nt.nodes.new("ShaderNodeSeparateColor")
    sep2.location = (-780, 360)
    nt.links.new(attr2.outputs["Color"], sep2.inputs["Color"])
    # Red=mortar_blend, Green=warmth

    # Seamless 4D periodic painterly noise layers
    n_broad = _add_periodic_4d_noise(nt, geom.outputs["Position"], freq=3.5, detail=3.0, roughness=0.52, seed_offset=1.2, x_loc=-1100, y_loc=-40)
    n_med = _add_periodic_4d_noise(nt, geom.outputs["Position"], freq=9.5, detail=4.0, roughness=0.58, seed_offset=5.7, x_loc=-1100, y_loc=-420)
    n_fine = _add_periodic_4d_noise(nt, geom.outputs["Position"], freq=22.0, detail=3.0, roughness=0.50, seed_offset=11.4, x_loc=-1100, y_loc=-780)

    # Base per-slab color between dark and light weathered olive-sage stone
    mix_slab = nt.nodes.new("ShaderNodeMix")
    mix_slab.data_type = "RGBA"
    mix_slab.location = (100, 560)
    mix_slab.inputs["A"].default_value = (*c_stone_dark, 1.0)
    mix_slab.inputs["B"].default_value = (*c_stone_light, 1.0)
    nt.links.new(sep1.outputs["Red"], mix_slab.inputs["Factor"])

    # Subtle warm/sage shift per slab
    mix_warm = nt.nodes.new("ShaderNodeMix")
    mix_warm.data_type = "RGBA"
    mix_warm.location = (280, 560)
    mix_warm.inputs["B"].default_value = (*c_stone_warm, 1.0)
    warm_fac = nt.nodes.new("ShaderNodeMath")
    warm_fac.operation = "MULTIPLY"
    warm_fac.inputs[1].default_value = 0.35
    warm_fac.location = (100, 380)
    nt.links.new(sep2.outputs["Green"], warm_fac.inputs[0])
    nt.links.new(warm_fac.outputs["Value"], mix_warm.inputs["Factor"])
    nt.links.new(mix_slab.outputs["Result"], mix_warm.inputs["A"])

    # Faint painterly sub-masonry tonal patch modulation inside each slab (low contrast, soft organic patches)
    sub_patch_fac = nt.nodes.new("ShaderNodeMath")
    sub_patch_fac.operation = "MULTIPLY"
    sub_patch_fac.inputs[1].default_value = 0.34
    sub_patch_fac.location = (280, 340)
    nt.links.new(sep1.outputs["Blue"], sub_patch_fac.inputs[0])

    mix_sub_patch = nt.nodes.new("ShaderNodeMix")
    mix_sub_patch.data_type = "RGBA"
    mix_sub_patch.location = (470, 540)
    mix_sub_patch.inputs["B"].default_value = (*c_stone_light, 1.0)
    nt.links.new(sub_patch_fac.outputs["Value"], mix_sub_patch.inputs["Factor"])
    nt.links.new(mix_warm.outputs["Result"], mix_sub_patch.inputs["A"])

    # Broad painterly mottling (calm weathered stone clouds)
    mottle_ramp = nt.nodes.new("ShaderNodeMapRange")
    mottle_ramp.location = (280, 120)
    mottle_ramp.inputs["From Min"].default_value = 0.28
    mottle_ramp.inputs["From Max"].default_value = 0.76
    mottle_ramp.inputs["To Min"].default_value = 0.0
    mottle_ramp.inputs["To Max"].default_value = 0.28
    nt.links.new(n_broad, mottle_ramp.inputs["Value"])

    mix_mottle = nt.nodes.new("ShaderNodeMix")
    mix_mottle.data_type = "RGBA"
    mix_mottle.location = (660, 520)
    mix_mottle.inputs["B"].default_value = (*c_stone_dark, 1.0)
    nt.links.new(mottle_ramp.outputs["Result"], mix_mottle.inputs["Factor"])
    nt.links.new(mix_sub_patch.outputs["Result"], mix_mottle.inputs["A"])

    # Subtle darkening along faint worn sub-masonry seams
    sub_g_fac = nt.nodes.new("ShaderNodeMath")
    sub_g_fac.operation = "MULTIPLY"
    sub_g_fac.inputs[1].default_value = 0.20
    sub_g_fac.location = (660, 300)
    nt.links.new(attr1.outputs["Alpha"], sub_g_fac.inputs[0])

    mix_sub_g = nt.nodes.new("ShaderNodeMix")
    mix_sub_g.data_type = "RGBA"
    mix_sub_g.location = (850, 500)
    mix_sub_g.inputs["B"].default_value = (*c_sub_groove, 1.0)
    nt.links.new(sub_g_fac.outputs["Value"], mix_sub_g.inputs["Factor"])
    nt.links.new(mix_mottle.outputs["Result"], mix_sub_g.inputs["A"])

    # Warm sunlit ochre-buff bevel lip highlight (#b2a376), organically modulated by medium noise
    lip_mod = nt.nodes.new("ShaderNodeMapRange")
    lip_mod.location = (660, 80)
    lip_mod.inputs["From Min"].default_value = 0.25
    lip_mod.inputs["From Max"].default_value = 0.78
    lip_mod.inputs["To Min"].default_value = 0.55
    lip_mod.inputs["To Max"].default_value = 1.0
    nt.links.new(n_med, lip_mod.inputs["Value"])

    lip_mul = nt.nodes.new("ShaderNodeMath")
    lip_mul.operation = "MULTIPLY"
    lip_mul.location = (850, 160)
    nt.links.new(sep1.outputs["Green"], lip_mul.inputs[0])
    nt.links.new(lip_mod.outputs["Result"], lip_mul.inputs[1])

    lip_str = nt.nodes.new("ShaderNodeMath")
    lip_str.operation = "MULTIPLY"
    lip_str.inputs[1].default_value = 0.68
    lip_str.location = (1010, 160)
    nt.links.new(lip_mul.outputs["Value"], lip_str.inputs[0])

    mix_lip = nt.nodes.new("ShaderNodeMix")
    mix_lip.data_type = "RGBA"
    mix_lip.location = (1050, 480)
    mix_lip.inputs["B"].default_value = (*c_lip_ochre, 1.0)
    nt.links.new(lip_str.outputs["Value"], mix_lip.inputs["Factor"])
    nt.links.new(mix_sub_g.outputs["Result"], mix_lip.inputs["A"])

    # Blend lower bevel wall smoothly into warm earthy umber-brown mortar near trough bottom
    mix_wall_mortar = nt.nodes.new("ShaderNodeMix")
    mix_wall_mortar.data_type = "RGBA"
    mix_wall_mortar.location = (1240, 460)
    mix_wall_mortar.inputs["B"].default_value = (*c_mortar_mid, 1.0)
    nt.links.new(sep2.outputs["Red"], mix_wall_mortar.inputs["Factor"])
    nt.links.new(mix_lip.outputs["Result"], mix_wall_mortar.inputs["A"])

    nt.links.new(mix_wall_mortar.outputs["Result"], bsdf.inputs["Base Color"])

    # Roughness: 0.56..0.74 across weathered stone faces, 0.44..0.54 on polished worn bevel lips, 0.90..0.95 in mortar
    r_face = nt.nodes.new("ShaderNodeMapRange")
    r_face.location = (660, -240)
    r_face.inputs["From Min"].default_value = 0.22
    r_face.inputs["From Max"].default_value = 0.78
    r_face.inputs["To Min"].default_value = 0.57
    r_face.inputs["To Max"].default_value = 0.73
    nt.links.new(n_broad, r_face.inputs["Value"])

    # Slightly smoother satin sheen on polished worn bevel lips (0.44..0.54)
    r_lip_mix = nt.nodes.new("ShaderNodeMix")
    r_lip_mix.data_type = "FLOAT"
    r_lip_mix.location = (960, -240)
    r_lip_mix.inputs["B"].default_value = 0.44
    nt.links.new(lip_mul.outputs["Value"], r_lip_mix.inputs["Factor"])
    nt.links.new(r_face.outputs["Result"], r_lip_mix.inputs["A"])

    # Matte in mortar transition (0.92)
    r_mortar_mix = nt.nodes.new("ShaderNodeMix")
    r_mortar_mix.data_type = "FLOAT"
    r_mortar_mix.location = (1180, -240)
    r_mortar_mix.inputs["B"].default_value = 0.92
    nt.links.new(sep2.outputs["Red"], r_mortar_mix.inputs["Factor"])
    nt.links.new(r_lip_mix.outputs["Result"], r_mortar_mix.inputs["A"])
    nt.links.new(r_mortar_mix.outputs["Result"], bsdf.inputs["Roughness"])

    # Subtle painterly stone micro-undulation bump (macro bevels come from 3D sculpted geometry!)
    bump_mix = nt.nodes.new("ShaderNodeMath")
    bump_mix.operation = "MULTIPLY_ADD"
    bump_mix.inputs[1].default_value = 0.65
    bump_mix.location = (860, -560)
    nt.links.new(n_med, bump_mix.inputs[0])
    nt.links.new(n_fine, bump_mix.inputs[2])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (1160, -560)
    bump.inputs["Strength"].default_value = 0.14
    bump.inputs["Distance"].default_value = 0.004
    nt.links.new(bump_mix.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    # 2. Recessed Earthy Mortar Bed Material
    mat_mortar = bpy.data.materials.new("Mat_FlagstoneMortar")
    mat_mortar.use_nodes = True
    mnt = mat_mortar.node_tree
    mnt.nodes.clear()

    m_out = mnt.nodes.new("ShaderNodeOutputMaterial")
    m_out.location = (900, 0)
    m_bsdf = mnt.nodes.new("ShaderNodeBsdfPrincipled")
    m_bsdf.location = (600, 0)
    m_bsdf.inputs["Metallic"].default_value = 0.0
    mnt.links.new(m_bsdf.outputs["BSDF"], m_out.inputs["Surface"])

    m_geom = mnt.nodes.new("ShaderNodeNewGeometry")
    m_geom.location = (-1200, 0)
    mn_earth = _add_periodic_4d_noise(mnt, m_geom.outputs["Position"], freq=16.0, detail=4.0, roughness=0.65, seed_offset=23.1, x_loc=-900, y_loc=0)

    m_mix = mnt.nodes.new("ShaderNodeMix")
    m_mix.data_type = "RGBA"
    m_mix.location = (220, 120)
    m_mix.inputs["A"].default_value = (*c_mortar_deep, 1.0)
    m_mix.inputs["B"].default_value = (*c_mortar_mid, 1.0)
    mnt.links.new(mn_earth, m_mix.inputs["Factor"])
    mnt.links.new(m_mix.outputs["Result"], m_bsdf.inputs["Base Color"])

    m_rough = mnt.nodes.new("ShaderNodeMapRange")
    m_rough.location = (220, -100)
    m_rough.inputs["From Min"].default_value = 0.2
    m_rough.inputs["From Max"].default_value = 0.8
    m_rough.inputs["To Min"].default_value = 0.90
    m_rough.inputs["To Max"].default_value = 0.95
    mnt.links.new(mn_earth, m_rough.inputs["Value"])
    mnt.links.new(m_rough.outputs["Result"], m_bsdf.inputs["Roughness"])

    m_bump = mnt.nodes.new("ShaderNodeBump")
    m_bump.location = (280, -300)
    m_bump.inputs["Strength"].default_value = 0.22
    m_bump.inputs["Distance"].default_value = 0.005
    mnt.links.new(mn_earth, m_bump.inputs["Height"])
    mnt.links.new(m_bump.outputs["Normal"], m_bsdf.inputs["Normal"])

    return mat_slab, mat_mortar


def build_ao_override_material() -> bpy.types.Material:
    """Dedicated Cycles Ambient Occlusion shader (Distance=0.11m) for crisp local trough & pocket AO."""
    mat = bpy.data.materials.new("Mat_FlagstoneAO_Bake")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.location = (380, 0)
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 32
    ao.inside = False
    ao.only_local = False
    ao.inputs["Distance"].default_value = 0.11
    ao.location = (-120, 0)

    # Calibrate AO cleanly: 0.93-1.0 on open slab tops, crisp warm shadow depth (0.28-0.55) in mortar troughs/pockets
    remap = nt.nodes.new("ShaderNodeMapRange")
    remap.location = (120, 0)
    remap.clamp = True
    remap.inputs["From Min"].default_value = 0.18
    remap.inputs["From Max"].default_value = 0.96
    remap.inputs["To Min"].default_value = 0.24
    remap.inputs["To Max"].default_value = 1.00
    nt.links.new(ao.outputs["AO"], remap.inputs["Value"])
    nt.links.new(remap.outputs["Result"], emit.inputs["Color"])
    return mat


def create_bake_plane() -> bpy.types.Object:
    """Create the flat 1x1 unit bake plane spanning [0..1, 0..1] with exact [0..1] UVs."""
    bm = bmesh.new()
    v0 = bm.verts.new((0.0, 0.0, 0.0))
    v1 = bm.verts.new((1.0, 0.0, 0.0))
    v2 = bm.verts.new((1.0, 1.0, 0.0))
    v3 = bm.verts.new((0.0, 1.0, 0.0))
    f = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(f.loops, uvs):
        loop[uv_layer].uv = uv
    for face in bm.faces:
        face.normal_update()
        if face.normal.z < 0.0:
            face.normal_flip()

    mesh = bpy.data.meshes.new("BakePlane_1x1")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("BakePlane_1x1", mesh)
    bpy.context.collection.objects.link(obj)

    mat = bpy.data.materials.new("Mat_BakeTarget")
    mat.use_nodes = True
    obj.data.materials.append(mat)
    return obj


def _new_bake_image(name: str, res: int, colorspace: str) -> bpy.types.Image:
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name], do_unlink=True)
    img = bpy.data.images.new(name=name, width=res, height=res, alpha=False)
    img.colorspace_settings.name = colorspace
    return img


def bake_selected_to_active(
    hp_objs: list[bpy.types.Object],
    target_obj: bpy.types.Object,
    img: bpy.types.Image,
    bake_type: str,
) -> np.ndarray:
    scene = bpy.context.scene
    mat = target_obj.data.materials[0]
    nt = mat.node_tree
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = img
    for n in nt.nodes:
        n.select = False
    tex_node.select = True
    nt.nodes.active = tex_node

    bpy.ops.object.select_all(action="DESELECT")
    for o in hp_objs:
        o.select_set(True)
    target_obj.select_set(True)
    bpy.context.view_layer.objects.active = target_obj

    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = 0.055
    scene.render.bake.max_ray_distance = 0.16
    scene.render.bake.margin = 0  # Exact 1x1 full-bleed UV quad needs zero bleed margin
    scene.render.bake.use_clear = True

    if bake_type == "DIFFUSE":
        scene.render.bake.use_pass_direct = False
        scene.render.bake.use_pass_indirect = False
        scene.render.bake.use_pass_color = True
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"})
    elif bake_type == "NORMAL":
        scene.render.bake.normal_space = "TANGENT"
        scene.render.bake.normal_r = "POS_X"
        scene.render.bake.normal_g = "POS_Y"
        scene.render.bake.normal_b = "POS_Z"
        bpy.ops.object.bake(type="NORMAL")
    elif bake_type == "ROUGHNESS":
        bpy.ops.object.bake(type="ROUGHNESS")
    elif bake_type == "EMIT":
        bpy.ops.object.bake(type="EMIT")

    res = img.size[0]
    px = np.array(img.pixels[:], dtype=np.float32).reshape((res, res, 4))
    nt.nodes.remove(tex_node)
    return px


def render_studio_preview(
    albedo_path: Path,
    normal_path: Path,
    orm_path: Path,
    out_preview: Path,
) -> None:
    """Render an angled 3D studio preview of a 2x2 tiled PBR floor plane under directional sunlight."""
    out_preview.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 768
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"

    # Build a flat 4m x 4m floor plane tiled 2x2 in UV space [0..2, 0..2] to visually prove zero seams
    bm = bmesh.new()
    v0 = bm.verts.new((-2.0, -2.0, 0.0))
    v1 = bm.verts.new((2.0, -2.0, 0.0))
    v2 = bm.verts.new((2.0, 2.0, 0.0))
    v3 = bm.verts.new((-2.0, 2.0, 0.0))
    f = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for loop, uv in zip(f.loops, [(0.0, 0.0), (2.0, 0.0), (2.0, 2.0), (0.0, 2.0)]):
        loop[uv_layer].uv = uv
    for face in bm.faces:
        face.normal_update()
        if face.normal.z < 0.0:
            face.normal_flip()
    mesh = bpy.data.meshes.new("PreviewFloor")
    bm.to_mesh(mesh)
    bm.free()
    floor_obj = bpy.data.objects.new("PreviewFloor", mesh)
    scene.collection.objects.link(floor_obj)

    # Wire exact PBR material matching Three.js (Albedo * AO, Roughness=ORM.G, Normal OpenGL +Y)
    mat = bpy.data.materials.new("PreviewFloorPBR")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (280, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    t_alb = nt.nodes.new("ShaderNodeTexImage")
    t_alb.location = (-420, 260)
    img_alb = bpy.data.images.load(str(albedo_path))
    img_alb.colorspace_settings.name = "sRGB"
    t_alb.image = img_alb

    t_orm = nt.nodes.new("ShaderNodeTexImage")
    t_orm.location = (-420, -20)
    img_orm = bpy.data.images.load(str(orm_path))
    img_orm.colorspace_settings.name = "Non-Color"
    t_orm.image = img_orm

    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-120, -20)
    nt.links.new(t_orm.outputs["Color"], sep.inputs["Color"])

    # Multiply Albedo by AO (R) just like Three.js aoMapIntensity ~ 0.85
    ao_mix = nt.nodes.new("ShaderNodeMix")
    ao_mix.data_type = "RGBA"
    ao_mix.blend_type = "MULTIPLY"
    ao_mix.inputs["Factor"].default_value = 0.85
    ao_mix.location = (-40, 240)
    nt.links.new(t_alb.outputs["Color"], ao_mix.inputs["A"])
    nt.links.new(sep.outputs["Red"], ao_mix.inputs["B"])
    nt.links.new(ao_mix.outputs["Result"], bsdf.inputs["Base Color"])

    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    t_nrm = nt.nodes.new("ShaderNodeTexImage")
    t_nrm.location = (-420, -320)
    img_nrm = bpy.data.images.load(str(normal_path))
    img_nrm.colorspace_settings.name = "Non-Color"
    t_nrm.image = img_nrm

    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.location = (-80, -320)
    nmap.inputs["Strength"].default_value = 1.0
    nt.links.new(t_nrm.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    floor_obj.data.materials.append(mat)

    # Cool ambient cave sky world fill
    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.20, 0.24, 0.30, 1.0)
        bg.inputs["Strength"].default_value = 0.75

    # Warm raking directional sunlight to clearly showcase beveled grooves & worn lip sheen
    sun_data = bpy.data.lights.new("SunKey", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.94, 0.82)
    sun_data.angle = math.radians(3.5)
    sun_obj = bpy.data.objects.new("SunKey", sun_data)
    sun_obj.rotation_euler = (math.radians(52.0), math.radians(14.0), math.radians(-38.0))
    scene.collection.objects.link(sun_obj)

    # Subtle warm point light accent (simulating dungeon brazier light grazing across tiles)
    pt_data = bpy.data.lights.new("BrazierAccent", type="POINT")
    pt_data.energy = 28.0
    pt_data.color = (1.0, 0.68, 0.35)
    pt_data.shadow_soft_size = 0.25
    pt_obj = bpy.data.objects.new("BrazierAccent", pt_data)
    pt_obj.location = (-0.95, 0.75, 0.75)
    scene.collection.objects.link(pt_obj)

    # Angled top-down 3/4 gameplay camera framing the central 2x2 tiled seam cleanly
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    cam_pos = Vector((0.0, -2.15, 2.35))
    cam_target = Vector((0.0, 0.05, 0.0))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).normalized().to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.filepath = str(out_preview)
    bpy.ops.render.render(write_still=True)


def report_texture_stats(name: str, px: np.ndarray) -> None:
    # Seam check: compare row 0 vs row -1 and col 0 vs col -1
    seam_lr = float(np.mean(np.abs(px[:, 0, :3] - px[:, -1, :3])))
    seam_tb = float(np.mean(np.abs(px[0, :, :3] - px[-1, :, :3])))
    cmin = [round(float(px[:, :, c].min()), 3) for c in range(3)]
    cmean = [round(float(px[:, :, c].mean()), 3) for c in range(3)]
    cmax = [round(float(px[:, :, c].max()), 3) for c in range(3)]
    print(f"STAT {name}: min={cmin} mean={cmean} max={cmax} seam_lr={seam_lr:.4f} seam_tb={seam_tb:.4f}")


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    tex_dir = repo_root / "web/public/textures"
    tex_dir.mkdir(parents=True, exist_ok=True)
    preview_path = repo_root / "asset_pipeline/runs/floor_bake_preview.png"

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = False

    # Build 3x3 tiled high-poly 3D sculpted slabs + mortar trough
    slabs_obj, mortar_obj = build_flagstone_highpoly(grid_n=args.grid_n)
    mat_slab, mat_mortar = build_flagstone_materials()
    slabs_obj.data.materials.append(mat_slab)
    mortar_obj.data.materials.append(mat_mortar)

    target_obj = create_bake_plane()
    hp_objs = [slabs_obj, mortar_obj]
    res = args.res

    # 1. Bake Albedo (sRGB, neutral-lit painterly diffuse)
    img_alb = _new_bake_image("dd_floor_albedo", res, "sRGB")
    px_alb = bake_selected_to_active(hp_objs, target_obj, img_alb, "DIFFUSE")
    albedo_path = tex_dir / "dd_floor_albedo.png"
    img_alb.filepath_raw = str(albedo_path)
    img_alb.file_format = "PNG"
    img_alb.save()
    report_texture_stats("albedo(lin)", px_alb)

    # 2. Bake Tangent-Space Normal (Linear OpenGL +Y)
    img_nrm = _new_bake_image("dd_floor_normal", res, "Non-Color")
    px_nrm = bake_selected_to_active(hp_objs, target_obj, img_nrm, "NORMAL")
    normal_path = tex_dir / "dd_floor_normal.png"
    img_nrm.filepath_raw = str(normal_path)
    img_nrm.file_format = "PNG"
    img_nrm.save()
    report_texture_stats("normal", px_nrm)

    # 3. Bake Roughness (Linear)
    img_rough = _new_bake_image("dd_floor_rough_tmp", res, "Non-Color")
    px_rough = bake_selected_to_active(hp_objs, target_obj, img_rough, "ROUGHNESS")

    # 4. Bake Cycles Raytraced Ambient Occlusion (Linear, Distance=0.11m via AO shader)
    mat_ao = build_ao_override_material()
    slabs_obj.data.materials[0] = mat_ao
    mortar_obj.data.materials[0] = mat_ao
    img_ao = _new_bake_image("dd_floor_ao_tmp", res, "Non-Color")
    px_ao = bake_selected_to_active(hp_objs, target_obj, img_ao, "EMIT")

    # Pack ORM (Linear: R=AO, G=Roughness, B=0.0 Metallic)
    orm_px = np.ones((res, res, 4), dtype=np.float32)
    orm_px[:, :, 0] = np.clip(px_ao[:, :, 0], 0.18, 1.0)
    orm_px[:, :, 1] = np.clip(px_rough[:, :, 0], 0.42, 0.96)
    orm_px[:, :, 2] = 0.0
    orm_px[:, :, 3] = 1.0

    img_orm = _new_bake_image("dd_floor_orm", res, "Non-Color")
    img_orm.pixels.foreach_set(orm_px.ravel())
    orm_path = tex_dir / "dd_floor_orm.png"
    img_orm.filepath_raw = str(orm_path)
    img_orm.file_format = "PNG"
    img_orm.save()
    report_texture_stats("orm", orm_px)

    # 5. Render angled 3D studio preview on a 2x2 tiled PBR plane
    render_studio_preview(albedo_path, normal_path, orm_path, preview_path)

    print(
        f"FLOOR_BAKE_OK res={res}x{res} "
        f"albedo={albedo_path.stat().st_size}B "
        f"normal={normal_path.stat().st_size}B "
        f"orm={orm_path.stat().st_size}B "
        f"preview={preview_path.stat().st_size}B"
    )


if __name__ == "__main__":
    main()
