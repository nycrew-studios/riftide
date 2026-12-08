"""Headless Blender 5.3.0 rigged character builder (uses shared v2.0 material library & ORM baking).

Usage:
  blender --background --python asset_pipeline/blender/build_character.py -- \
    --repo-root /abs/path --asset-id char_knight_01
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import shutil
import sys
from pathlib import Path

import bpy
from mathutils import Vector

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_asset import clear_scene, render_neutral_preview, sha256_file, smart_unwrap_all, triangle_count, world_bounds  # noqa: E402
from character_builders import CHARACTER_BUILDERS  # noqa: E402
from character_rig import bake_all_character_animations, create_canonical_armature  # noqa: E402
from material_library import bake_asset_materials, build_procedural_material, load_style_configs  # noqa: E402


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--repo-root", required=True)
    p.add_argument("--asset-id", required=True)
    p.add_argument("--tex-res", type=int, default=512)
    return p.parse_args(argv)


def join_parts_by_material(parts: list[bpy.types.Object], asset_id: str) -> list[bpy.types.Object]:
    """Merge rigid body parts sharing the same material family into one SkinnedMesh per material (lean draw calls!)."""
    by_mat: dict[bpy.types.Material, list[bpy.types.Object]] = {}
    for obj in parts:
        mat = obj.data.materials[0]
        by_mat.setdefault(mat, []).append(obj)

    merged_objs: list[bpy.types.Object] = []
    for mat, group in by_mat.items():
        fam = str(mat.get("material_family", "mat"))
        bpy.ops.object.select_all(action="DESELECT")
        for o in group:
            o.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        if len(group) > 1:
            bpy.ops.object.join()
        merged = bpy.context.view_layer.objects.active
        merged.name = f"{asset_id}_{fam}"
        merged_objs.append(merged)
    return merged_objs


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    manifest = json.loads((repo_root / "asset_pipeline/manifest.json").read_text(encoding="utf-8"))
    spec = next((a for a in manifest["assets"] if a["id"] == args.asset_id), None)
    if spec is None:
        raise ValueError(f"Character '{args.asset_id}' not found in manifest.json")

    palette, families = load_style_configs(repo_root)
    asset_dir = repo_root / "asset_pipeline/assets" / args.asset_id
    source_dir = asset_dir / "source"
    textures_dir = asset_dir / "textures"
    runtime_dir = asset_dir / "runtime"
    previews_dir = asset_dir / "previews"
    web_char_dir = repo_root / "web/public/assets_v2/characters"
    for d in (source_dir, textures_dir, runtime_dir, previews_dir, web_char_dir):
        d.mkdir(parents=True, exist_ok=True)

    clear_scene()

    # Build shared procedural materials needed by this character
    mats: dict[str, bpy.types.Material] = {}
    for fam_name in spec["material_families"]:
        mats[fam_name] = build_procedural_material(fam_name, palette, families, seed=spec["seed"])

    # 1. Build sculptural character parts with clean vertex groups
    builder = CHARACTER_BUILDERS[args.asset_id]
    raw_parts = builder(mats)

    # 2. Merge parts per material family (keeps draw calls at 3-4 per character!)
    mesh_objs = join_parts_by_material(raw_parts, args.asset_id)

    # 3. Smart UV unwrap all character meshes
    smart_unwrap_all(mesh_objs)

    # 4. Create canonical armature & bind skinned meshes via Armature modifier
    arm_scale = float(spec.get("armature_scale", 1.0))
    arm_obj = create_canonical_armature(name=f"{args.asset_id}_rig", scale=arm_scale)
    for mobj in mesh_objs:
        mobj.parent = arm_obj
        mod = mobj.modifiers.new(name="Armature", type="ARMATURE")
        mod.object = arm_obj
        mod.use_vertex_groups = True

    # 5. Bake all 17 combat & locomotion NLA tracks
    clip_names = bake_all_character_animations(arm_obj)

    # 6. Save master source .blend preserving procedural materials, rig & NLA animations
    blend_path = source_dir / "asset.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # 7. Bake portable neutral PBR/ORM maps via Cycles CPU
    baked_maps = bake_asset_materials(mesh_objs, args.asset_id, textures_dir, families, res=args.tex_res)

    # 8. Render neutral 3/4 preview (in clean Idle rest pose)
    preview_path = previews_dir / "neutral_3q.png"
    render_neutral_preview(mesh_objs, preview_path)

    # 9. Export rigged + animated GLB (LOD0)
    lod0_path = runtime_dir / "lod0.glb"
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for mobj in mesh_objs:
        mobj.select_set(True)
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

    # Copy to web/public/assets_v2/characters/<archetype>.glb (and any aliases)
    archetypes = spec.get("archetypes", [args.asset_id])
    web_copies = []
    for arch in archetypes:
        dst = web_char_dir / f"{arch}.glb"
        shutil.copy2(lod0_path, dst)
        web_copies.append(str(dst.relative_to(repo_root)))

    tris = triangle_count(mesh_objs)
    mins, maxs = world_bounds(mesh_objs)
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
        "route": "character_procedural",
        "seed": spec["seed"],
        "brief": spec["brief"],
        "archetypes": archetypes,
        "target_dimensions_m": spec["dimensions_m"],
        "measured_dimensions_m": measured_dims,
        "material_families": spec["material_families"],
        "style_version": "2.0",
        "rig": {
            "armature": arm_obj.name,
            "bones_count": len(arm_obj.data.bones),
            "animation_clips": clip_names,
            "socket_right_hand": "handslot.r",
        },
        "source_blend": str(blend_path.relative_to(repo_root)),
        "textures": rel_maps,
        "texture_total_bytes": tex_bytes,
        "preview_neutral": str(preview_path.relative_to(repo_root)),
        "license_status": spec["license_status"],
        "lod0_ceiling": spec["lod0_ceiling"],
        "lods": [
            {
                "lod": 0,
                "ratio": 1.0,
                "file": str(lod0_path.relative_to(repo_root)),
                "web_files": web_copies,
                "triangles": tris,
                "bytes": lod0_path.stat().st_size,
                "sha256": sha256_file(lod0_path),
            }
        ],
        "validation": {"status": "pending"},
    }
    (asset_dir / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(f"CHAR_BUILD_OK {args.asset_id} tris={tris} clips={len(clip_names)} dims={measured_dims} bytes={lod0_path.stat().st_size}")


if __name__ == "__main__":
    main()
