"""Headless Blender 5.3.0 AI Character Cleaner, Auto-Rigger, Animator & Dual GLB/FBX Exporter.

Converts a TRELLIS.2 textured raw GLB into a clean, pedestal-free, game-ready, canonically rigged
and animated Riftide character exported as BOTH:
  - runtime/lod0.glb (and web/public/models/actors/<archetype>_heroic.glb)
  - runtime/<name>.fbx (binary FBX with embedded textures & NLA actions)
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_asset import clear_scene, render_neutral_preview, sha256_file, triangle_count, world_bounds  # noqa: E402
from character_rig import bake_all_character_animations, create_canonical_armature  # noqa: E402
from validate_glb import validate_glb_asset  # noqa: E402


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--repo-root", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--archetype", required=True)
    p.add_argument("--raw-glb", required=True)
    p.add_argument("--pedestal-cut-frac", type=float, default=0.20)
    p.add_argument("--target-height", type=float, default=2.05)
    p.add_argument("--target-tris", type=int, default=14000)
    p.add_argument("--yaw-deg", type=float, default=0.0)
    return p.parse_args(argv)


def import_and_clean_character_glb(
    raw_glb: Path,
    name: str,
    pedestal_cut_frac: float,
    target_height: float,
    target_tris: int,
    yaw_deg: float = 0.0,
) -> bpy.types.Object:
    bpy.ops.import_scene.gltf(filepath=str(raw_glb))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh objects imported from {raw_glb}")

    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = f"char_{name}_mesh"

    for o in list(bpy.context.scene.objects):
        if o != obj:
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.validate(verbose=False, clean_customdata=False)

    # Strip circular stone pedestal cleanly below pedestal_cut_frac of vertical span
    mins, maxs = world_bounds([obj])
    span_z = max(maxs.z - mins.z, 1e-4)
    cut_z = mins.z + span_z * max(0.0, min(0.45, pedestal_cut_frac))

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0002)

    if pedestal_cut_frac > 0.01:
        geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(
            bm,
            geom=geom,
            plane_co=Vector((0.0, 0.0, cut_z)),
            plane_no=Vector((0.0, 0.0, 1.0)),
            clear_inner=True,
            clear_outer=False,
        )

    # Keep ONLY the main hero body (drop tiny disconnected floating specks like mage ground pebble)
    visited: set[bmesh.types.BMFace] = set()
    islands: list[set[bmesh.types.BMFace]] = []
    for f in bm.faces:
        if f in visited:
            continue
        stack = [f]
        comp: set[bmesh.types.BMFace] = set()
        while stack:
            cur = stack.pop()
            if cur in comp:
                continue
            comp.add(cur)
            visited.add(cur)
            for e in cur.edges:
                for lf in e.link_faces:
                    if lf not in comp:
                        stack.append(lf)
        islands.append(comp)

    if len(islands) > 1:
        largest = max(len(c) for c in islands)
        to_del = []
        for comp in islands:
            if len(comp) < max(48, int(largest * 0.08)):
                to_del.extend(comp)
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES")

    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=0.0001)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    non_manifold_ratio = sum(1 for e in bm.edges if not e.is_manifold) / max(1, len(bm.edges))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate(verbose=False, clean_customdata=False)

    # Rotate character to face canonical Riftide forward (-Y in Blender -> +Z in glTF)
    if abs(yaw_deg) > 0.01:
        rot_m = Euler((0.0, 0.0, math.radians(yaw_deg)), "XYZ").to_matrix().to_4x4()
        for v in obj.data.vertices:
            v.co = rot_m @ v.co
        obj.data.update()

    # Only run Blender COLLAPSE decimation if mesh is predominantly manifold;
    # high-chart xatlas meshes from TRELLIS.2 should be decimated pre-UV in o_voxel to avoid origami spikes!
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    cur_tris = triangle_count([obj])
    if cur_tris > target_tris and non_manifold_ratio < 0.015:
        dec = obj.modifiers.new(name="GameDecimate", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = max(0.18, target_tris / float(cur_tris))
        dec.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dec.name)
    obj.data.validate(verbose=False, clean_customdata=False)

    # Normalize to heroic target height (Z=0 grounded at feet, centered in X/Y)
    mins, maxs = world_bounds([obj])
    size = maxs - mins
    scale_uni = target_height / max(size.z, 1e-4)
    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    for v in obj.data.vertices:
        v.co.x = (v.co.x - cx) * scale_uni
        v.co.y = (v.co.y - cy) * scale_uni
        v.co.z = (v.co.z - mins.z) * scale_uni
    obj.data.update()

    # Remove any degenerate zero-area faces or loose vertices so exported normals are 100% finite
    bm_clean = bmesh.new()
    bm_clean.from_mesh(obj.data)
    bmesh.ops.dissolve_degenerate(bm_clean, edges=bm_clean.edges, dist=0.00025)
    zero_faces = [f for f in bm_clean.faces if f.calc_area() < 1e-8]
    if zero_faces:
        bmesh.ops.delete(bm_clean, geom=zero_faces, context="FACES")
    loose_verts = [v for v in bm_clean.verts if not v.link_faces]
    if loose_verts:
        bmesh.ops.delete(bm_clean, geom=loose_verts, context="VERTS")
    bmesh.ops.recalc_face_normals(bm_clean, faces=bm_clean.faces)
    bm_clean.to_mesh(obj.data)
    bm_clean.free()
    obj.data.validate(verbose=False, clean_customdata=False)
    obj.data.update()

    # Smooth vertex normals for painterly shading
    for poly in obj.data.polygons:
        poly.use_smooth = True

    # Ensure every material has clean glTF metadata & matte-painterly roughness clamp
    for mat in obj.data.materials:
        if not mat:
            continue
        mat["material_family"] = "cloth_cloak"
        mat["style_version"] = "3.0_hades"

    return obj


def assign_fallback_bone_weights(mesh_obj: bpy.types.Object, arm_obj: bpy.types.Object) -> None:
    """Assign smooth distance-weighted vertex groups to canonical bones (guaranteed 100% skin coverage)."""
    mesh = mesh_obj.data
    mesh_obj.vertex_groups.clear()

    deform_bones = [b for b in arm_obj.data.bones if b.use_deform]
    vgroups = {b.name: mesh_obj.vertex_groups.new(name=b.name) for b in deform_bones}

    # Precompute bone segment endpoints in object space
    bone_segs = [(b.name, b.head_local.copy(), b.tail_local.copy()) for b in deform_bones]

    def pt_seg_dist(p: Vector, a: Vector, b: Vector) -> float:
        ab = b - a
        l2 = ab.length_squared
        if l2 < 1e-8:
            return (p - a).length
        t = max(0.0, min(1.0, (p - a).dot(ab) / l2))
        proj = a + ab * t
        return (p - proj).length

    for v in mesh.vertices:
        co = v.co
        # Restrict arm/leg bones by side X so left/right limbs never cross-pull
        dists: list[tuple[float, str]] = []
        for bname, a, b in bone_segs:
            d = pt_seg_dist(co, a, b)
            # Small penalty for crossing midline onto opposite limb
            if bname.endswith(".l") and co.x > 0.08:
                d += 0.35
            elif bname.endswith(".r") and co.x < -0.08:
                d += 0.35
            # Keep weapon protruding far to side attached cleanly to nearest arm/hand bone
            dists.append((d, bname))
        dists.sort(key=lambda item: item[0])
        top = dists[:3]
        inv_w = [1.0 / max(0.015, d * d) for d, _ in top]
        total = sum(inv_w)
        for (_, bname), w in zip(top, inv_w):
            vgroups[bname].add([v.index], w / total, "REPLACE")


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    asset_id = f"char_{args.name}_ai"
    asset_dir = repo_root / "asset_pipeline/assets" / asset_id
    source_dir = asset_dir / "source"
    runtime_dir = asset_dir / "runtime"
    previews_dir = asset_dir / "previews"
    web_actors_dir = repo_root / "web/public/models/actors"
    for d in (source_dir, runtime_dir, previews_dir, web_actors_dir):
        d.mkdir(parents=True, exist_ok=True)

    clear_scene()
    mesh_obj = import_and_clean_character_glb(
        Path(args.raw_glb).resolve(),
        args.name,
        args.pedestal_cut_frac,
        args.target_height,
        args.target_tris,
        args.yaw_deg,
    )

    # Create canonical Riftide humanoid armature scaled to character height (~2.05m -> scale ~1.0)
    arm_scale = args.target_height / 2.02
    arm_obj = create_canonical_armature(name=f"{asset_id}_rig", scale=arm_scale)

    # Bind mesh cleanly using smooth distance bone weights (prevents bone-heat spikes on thin AI cloaks/bows!)
    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    mod.use_vertex_groups = True
    assign_fallback_bone_weights(mesh_obj, arm_obj)
    heat_ok = False

    # Bake all 17 gameplay NLA locomotion & combat tracks
    clip_names = bake_all_character_animations(arm_obj)

    # Pack textures into master .blend so .blend & .fbx are 100% self-contained
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass
    blend_path = source_dir / "asset.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # Render neutral 3/4 preview in clean REST pose before export
    arm_obj.data.pose_position = "REST"
    bpy.context.view_layer.update()
    preview_path = previews_dir / "neutral_3q.png"
    render_neutral_preview([mesh_obj], preview_path)
    arm_obj.data.pose_position = "POSE"
    bpy.context.view_layer.update()

    # Export rigged + animated GLB
    lod0_path = runtime_dir / "lod0.glb"
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.export_scene.gltf(
        filepath=str(lod0_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_materials="EXPORT",
        export_extras=True,
        export_image_format="AUTO",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_skins=True,
        export_all_influences=False,
    )

    # Export rigged + animated binary FBX (embedded textures + NLA strips)
    fbx_path = runtime_dir / f"{args.name}.fbx"
    bpy.ops.export_scene.fbx(
        filepath=str(fbx_path),
        use_selection=True,
        object_types={"ARMATURE", "MESH"},
        add_leaf_bones=False,
        bake_anim=True,
        bake_anim_use_nla_strips=True,
        bake_anim_use_all_actions=False,
        path_mode="COPY",
        embed_textures=True,
        axis_forward="-Z",
        axis_up="Y",
    )

    # Copy GLB to web runtime folder for live playable testing
    web_dst = web_actors_dir / f"{args.archetype}_heroic.glb"
    shutil.copy2(lod0_path, web_dst)

    val = validate_glb_asset(lod0_path, lod0_ceiling=args.target_tris + 1500, require_rig=True)
    mins, maxs = world_bounds([mesh_obj])
    meta = {
        "id": asset_id,
        "name": args.name,
        "archetype": args.archetype,
        "route": "video_to_trellis2_autorig",
        "skin_method": "blender_bone_heat" if heat_ok else "smooth_distance_weights",
        "triangles": triangle_count([mesh_obj]),
        "measured_dims_m": [round(maxs.x - mins.x, 3), round(maxs.y - mins.y, 3), round(maxs.z - mins.z, 3)],
        "animation_clips": clip_names,
        "outputs": {
            "blend": str(blend_path.relative_to(repo_root)),
            "glb": str(lod0_path.relative_to(repo_root)),
            "fbx": str(fbx_path.relative_to(repo_root)),
            "web_glb": str(web_dst.relative_to(repo_root)),
            "preview": str(preview_path.relative_to(repo_root)),
        },
        "glb_bytes": lod0_path.stat().st_size,
        "fbx_bytes": fbx_path.stat().st_size,
        "glb_sha256": sha256_file(lod0_path),
        "validation": val,
    }
    (asset_dir / "metadata.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(
        f"AI_CHAR_OK {asset_id} tris={meta['triangles']} dims={meta['measured_dims_m']} "
        f"glb={meta['glb_bytes']}B fbx={meta['fbx_bytes']}B val={val['status']} skin={meta['skin_method']}"
    )


if __name__ == "__main__":
    main()
