"""Headless Blender 5.3.0 asset builder for both procedural and AI-imported meshes.

Usage:
  blender --background --python asset_pipeline/blender/build_asset.py -- \
    --repo-root /abs/path --asset-id rock_moss_01 [--raw-glb /abs/path/raw.glb]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import shutil
import sys
from pathlib import Path
from typing import Any

import bmesh
import bpy
from mathutils import Vector

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from geometry_builders import BUILDERS  # noqa: E402
from cave_kit_builders import CAVE_KIT_BUILDERS  # noqa: E402
from material_library import (  # noqa: E402
    bake_asset_materials,
    build_procedural_material,
    load_style_configs,
)

ALL_BUILDERS = {**BUILDERS, **CAVE_KIT_BUILDERS}


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", required=True)
    parser.add_argument("--asset-id", required=True)
    parser.add_argument("--raw-glb", default=None)
    parser.add_argument("--tex-res", type=int, default=512)
    return parser.parse_args(argv)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def triangle_count(objs: list[bpy.types.Object]) -> int:
    total = 0
    deps = bpy.context.evaluated_depsgraph_get()
    for obj in objs:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(deps)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        eval_obj.to_mesh_clear()
    return total


def world_bounds(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in objs:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
    return mins, maxs


def import_and_clean_raw_glb(
    raw_glb: Path,
    asset_id: str,
    target_dims: tuple[float, float, float],
    target_tris: int,
    mat: bpy.types.Material,
) -> list[bpy.types.Object]:
    """Import raw AI GLB, remove tiny detached islands, normalize scale/origin, decimate, assign shared mat."""
    bpy.ops.import_scene.gltf(filepath=str(raw_glb))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh objects found in {raw_glb}")

    # Join all imported meshes into one static prop mesh
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = asset_id

    # Remove non-mesh empties/lights/cameras from import
    for o in list(bpy.context.scene.objects):
        if o != obj:
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Clean topology in bmesh: merge close verts, delete tiny disconnected islands, outward normals
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=0.0002)

    # Keep ONLY the single largest connected component (removes detached AI fragments cleanly)
    visited = set()
    islands: list[set[bmesh.types.BMFace]] = []
    for f in bm.faces:
        if f in visited:
            continue
        stack = [f]
        comp = set()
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
        largest_comp = max(islands, key=len)
        to_del = []
        for comp in islands:
            if comp is not largest_comp:
                to_del.extend(comp)
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES")

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()

    # Normalize dimensions to target meter bounds & ground-level center (Z=0) BEFORE remesh
    mins, maxs = world_bounds([obj])
    size = maxs - mins
    tx, ty, tz = target_dims
    sx = tx / max(size.x, 1e-4)
    sy = ty / max(size.y, 1e-4)
    sz = tz / max(size.z, 1e-4)
    uni = (sx + sy + sz) / 3.0
    fit_x = uni * 0.25 + sx * 0.75
    fit_y = uni * 0.25 + sy * 0.75
    fit_z = uni * 0.25 + sz * 0.75

    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    for v in obj.data.vertices:
        v.co.x = (v.co.x - cx) * fit_x
        v.co.y = (v.co.y - cy) * fit_y
        v.co.z = (v.co.z - mins.z) * fit_z
    obj.data.update()

    # Clean manifold voxel remesh (eliminates AI self-intersections/non-manifold holes) then decimate cleanly
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    rem = obj.modifiers.new(name="CleanRemesh", type="REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 0.045
    rem.use_smooth_shade = False
    bpy.ops.object.modifier_apply(modifier=rem.name)

    # Decimate manifold mesh cleanly to LOD0 budget
    cur_tris = triangle_count([obj])
    if cur_tris > target_tris:
        ratio = max(0.01, (target_tris * 0.85) / float(cur_tris))
        mod = obj.modifiers.new(name="LOD0_Decimate", type="DECIMATE")
        mod.ratio = ratio
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Re-anchor ground base exactly at Z=0 after remesh/decimate
    mins, maxs = world_bounds([obj])
    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    for v in obj.data.vertices:
        v.co.x -= cx
        v.co.y -= cy
        v.co.z -= mins.z
    obj.data.update()

    # Crisp sculptural flat-facet shading matching procedural stone_moss rocks
    for poly in obj.data.polygons:
        poly.use_smooth = False
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return [obj]


def smart_unwrap_all(objs: list[bpy.types.Object]) -> None:
    for obj in objs:
        if obj.type != "MESH":
            continue
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        if not obj.data.uv_layers:
            obj.data.uv_layers.new(name="UVMap")
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(55.0), island_margin=0.025)
        bpy.ops.object.mode_set(mode="OBJECT")


def export_glb(objs: list[bpy.types.Object], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_materials="EXPORT",
        export_extras=True,
        export_image_format="AUTO",
        export_apply=True,
    )


def create_collision_proxy(objs: list[bpy.types.Object], out_path: Path) -> dict[str, Any]:
    """Create a simple low-poly convex/box collision proxy GLB."""
    mins, maxs = world_bounds(objs)
    size = maxs - mins
    center = (mins + maxs) * 0.5

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x = v.co.x * size.x + center.x
        v.co.y = v.co.y * size.y + center.y
        v.co.z = v.co.z * size.z + center.z
    mesh = bpy.data.meshes.new("collision_proxy")
    bm.to_mesh(mesh)
    bm.free()
    col_obj = bpy.data.objects.new("collision_proxy", mesh)
    bpy.context.collection.objects.link(col_obj)

    export_glb([col_obj], out_path)
    tris = triangle_count([col_obj])
    bpy.data.objects.remove(col_obj, do_unlink=True)
    return {
        "file": str(out_path),
        "triangles": tris,
        "bounds_m": [round(size.x, 3), round(size.y, 3), round(size.z, 3)],
        "sha256": sha256_file(out_path),
    }


def render_neutral_preview(objs: list[bpy.types.Object], out_png: Path) -> None:
    """Render an even diffuse neutral studio preview (mid-grey backdrop) to inspect base maps & geometry."""
    out_png.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 480
    scene.render.resolution_y = 480
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"

    # Neutral mid-grey world background (no cast shadows / neutral illumination)
    world = bpy.data.worlds.new("NeutralPreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.28, 0.29, 0.31, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    mins, maxs = world_bounds(objs)
    center = (mins + maxs) * 0.5
    radius = max((maxs - mins).length * 0.5, 0.25)

    # Camera at 3/4 view framing entire asset with ~15% margin
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 50.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam_obj)
    dist = radius * 3.1
    cam_pos = center + Vector((dist * 0.68, -dist * 0.68, dist * 0.52))
    cam_obj.location = cam_pos
    direction = (center - cam_pos).normalized()
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    # Soft studio key + fill lights (neutral white)
    lights = []
    for lname, loc, energy in [
        ("KeyLight", center + Vector((dist, -dist * 0.6, dist * 1.1)), 120.0 * (radius ** 2)),
        ("FillLight", center + Vector((-dist * 0.9, -dist * 0.5, dist * 0.6)), 55.0 * (radius ** 2)),
    ]:
        ldata = bpy.data.lights.new(lname, type="AREA")
        ldata.energy = energy
        ldata.size = radius * 2.5
        lobj = bpy.data.objects.new(lname, ldata)
        lobj.location = loc
        lobj.rotation_euler = (center - loc).normalized().to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lobj)
        lights.append(lobj)

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)

    bpy.data.objects.remove(cam_obj, do_unlink=True)
    for lobj in lights:
        bpy.data.objects.remove(lobj, do_unlink=True)


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    manifest = json.loads((repo_root / "asset_pipeline/manifest.json").read_text(encoding="utf-8"))
    spec = next((a for a in manifest["assets"] if a["id"] == args.asset_id), None)
    if spec is None:
        raise ValueError(f"Asset '{args.asset_id}' not found in manifest.json")

    palette, families = load_style_configs(repo_root)
    asset_dir = repo_root / "asset_pipeline/assets" / args.asset_id
    source_dir = asset_dir / "source"
    textures_dir = asset_dir / "textures"
    runtime_dir = asset_dir / "runtime"
    previews_dir = asset_dir / "previews"
    web_out_dir = repo_root / "web/public/assets_v2" / args.asset_id
    for d in (source_dir, textures_dir, runtime_dir, previews_dir, web_out_dir):
        d.mkdir(parents=True, exist_ok=True)

    clear_scene()

    # Build shared procedural materials needed by this asset
    mats: dict[str, bpy.types.Material] = {}
    for fam_name in spec["material_families"]:
        mats[fam_name] = build_procedural_material(fam_name, palette, families, seed=spec["seed"])

    # Create or import geometry
    if args.raw_glb:
        raw_path = Path(args.raw_glb).resolve()
        primary_fam = spec["material_families"][0]
        objs = import_and_clean_raw_glb(
            raw_path,
            args.asset_id,
            tuple(spec["dimensions_m"]),
            int(spec["lod0_ceiling"]),
            mats[primary_fam],
        )
    else:
        builder = ALL_BUILDERS.get(args.asset_id)
        if builder is None:
            raise ValueError(f"No procedural builder registered for '{args.asset_id}'")
        objs = builder(spec, mats)

    # Smart UV unwrap cleanly before saving .blend and baking
    smart_unwrap_all(objs)

    # Save master source .blend preserving procedural node graphs!
    blend_path = source_dir / "asset.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # Bake portable neutral PBR maps via Cycles CPU and rewire to glTF ORM output
    baked_maps = bake_asset_materials(objs, args.asset_id, textures_dir, families, res=args.tex_res)

    # Render neutral studio preview BEFORE LOD decimation
    preview_path = previews_dir / "neutral_3q.png"
    render_neutral_preview(objs, preview_path)

    # Export LOD0, LOD1, LOD2
    lod_records = []
    lod_ratios = spec.get("lod_ratios", [1.0])
    base_tris = triangle_count(objs)
    for lod_idx, ratio in enumerate(lod_ratios):
        lod_path = runtime_dir / f"lod{lod_idx}.glb"
        if lod_idx == 0:
            export_glb(objs, lod_path)
            tris = base_tris
        else:
            # Duplicate objects temporarily and apply decimate modifier
            dups = []
            for o in objs:
                d = o.copy()
                d.data = o.data.copy()
                bpy.context.collection.objects.link(d)
                mod = d.modifiers.new(name=f"LOD{lod_idx}", type="DECIMATE")
                mod.ratio = float(ratio)
                bpy.context.view_layer.objects.active = d
                bpy.ops.object.modifier_apply(modifier=mod.name)
                dups.append(d)
            export_glb(dups, lod_path)
            tris = triangle_count(dups)
            for d in dups:
                mesh_ref = d.data
                bpy.data.objects.remove(d, do_unlink=True)
                bpy.data.meshes.remove(mesh_ref, do_unlink=True)

        # Copy to web runtime folder
        shutil.copy2(lod_path, web_out_dir / f"lod{lod_idx}.glb")
        lod_records.append(
            {
                "lod": lod_idx,
                "ratio": ratio,
                "file": str(lod_path.relative_to(repo_root)),
                "web_file": str((web_out_dir / f"lod{lod_idx}.glb").relative_to(repo_root)),
                "triangles": tris,
                "bytes": lod_path.stat().st_size,
                "sha256": sha256_file(lod_path),
            }
        )

    # Export collision proxy
    col_info = create_collision_proxy(objs, runtime_dir / "collision.glb")
    shutil.copy2(runtime_dir / "collision.glb", web_out_dir / "collision.glb")
    col_info["file"] = str((runtime_dir / "collision.glb").relative_to(repo_root))

    mins, maxs = world_bounds(objs)
    measured_dims = [round(maxs.x - mins.x, 3), round(maxs.y - mins.y, 3), round(maxs.z - mins.z, 3)]

    tex_bytes = 0
    rel_maps = {}
    for fam_name, paths in baked_maps.items():
        rel_maps[fam_name] = {}
        for k, p_str in paths.items():
            p = Path(p_str)
            tex_bytes += p.stat().st_size
            rel_maps[fam_name][k] = str(p.relative_to(repo_root))

    metadata = {
        "id": args.asset_id,
        "route": "ai_trellis2" if args.raw_glb else spec["route"],
        "seed": spec["seed"],
        "brief": spec["brief"],
        "target_dimensions_m": spec["dimensions_m"],
        "measured_dimensions_m": measured_dims,
        "material_families": spec["material_families"],
        "style_version": "2.0",
        "masks": {
            "orm": "R=AO,G=Roughness,B=Metallic (Linear)",
            "basecolor": "Neutral Albedo sRGB (zero baked directional shadows)",
            "normal": "OpenGL Tangent-Space Normal (Linear)",
            "uv_set": 0,
        },
        "source_blend": str(blend_path.relative_to(repo_root)),
        "source_raw_glb": str(Path(args.raw_glb).resolve().relative_to(repo_root)) if args.raw_glb else None,
        "input_sha256": sha256_file(Path(args.raw_glb)) if args.raw_glb else None,
        "textures": rel_maps,
        "texture_total_bytes": tex_bytes,
        "preview_neutral": str(preview_path.relative_to(repo_root)),
        "license_status": spec["license_status"],
        "lod0_ceiling": spec["lod0_ceiling"],
        "lods": lod_records,
        "collision": col_info,
        "object_names": [o.name for o in objs],
        "validation": {"status": "pending"},
    }
    meta_path = asset_dir / "metadata.json"
    meta_path.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(f"BUILD_OK {args.asset_id} lod0_tris={lod_records[0]['triangles']} dims={measured_dims} bytes={lod_records[0]['bytes']}")


if __name__ == "__main__":
    main()
