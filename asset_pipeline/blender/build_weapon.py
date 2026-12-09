"""Blender CLI builder for standalone 1-draw-call runtime weapon/shield GLBs (`weapon_glb` route).

Pre-bakes the canonical handslot bone-local transform + glTF Y-up compensation (+90 deg X)
into the mesh vertices so runtime Three.js attaches the GLB directly onto `handslot.r` or
`handslot.l` at identity transform (0,0,0) with exact visual parity to rigged weapons.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_asset import clear_scene, sha256_file, triangle_count  # noqa: E402
from validate_glb import validate_glb_asset  # noqa: E402
from weapon_builders import build_weapon_by_id  # noqa: E402


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--repo-root", required=True)
    p.add_argument("--asset-id", required=True)
    p.add_argument("--weapon-id", required=True)
    p.add_argument("--web-out", default="")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    asset_dir = repo_root / "asset_pipeline/assets" / args.asset_id
    runtime_dir = asset_dir / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)

    clear_scene()
    obj, spec = build_weapon_by_id(args.weapon_id)

    # Bake canonical handslot alignment + +90° X so after export_yup=True (-90° X),
    # glTF vertex coords equal exact handslot bone-local coords at identity transform!
    rot_local = Euler(tuple(math.radians(a) for a in spec["euler_deg"]), "XYZ").to_matrix().to_4x4()
    bone_local_xform = Matrix.Translation(Vector(spec["offset"])) @ rot_local @ Matrix.Scale(float(spec["scale"]), 4)
    yup_comp = Matrix.Rotation(math.pi * 0.5, 4, "X")
    final_xform = yup_comp @ bone_local_xform

    for v in obj.data.vertices:
        v.co = final_xform @ v.co
    obj.data.update()

    lod0_path = runtime_dir / "lod0.glb"
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    bpy.ops.export_scene.gltf(
        filepath=str(lod0_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_materials="EXPORT",
        export_extras=True,
        export_image_format="AUTO",
    )

    web_dst: Path | None = None
    if args.web_out:
        web_dst = repo_root / args.web_out
        web_dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(lod0_path, web_dst)

    val = validate_glb_asset(
        lod0_path,
        lod0_ceiling=2000,
        require_rig=False,
        require_textures=True,
        max_primitives=1,
        check_ground_pivot=False,
    )
    meta = {
        "id": args.asset_id,
        "weapon_id": args.weapon_id,
        "route": "weapon_glb",
        "socket_bone": spec["bone"],
        "triangles": triangle_count([obj]),
        "glb_bytes": lod0_path.stat().st_size,
        "glb_sha256": sha256_file(lod0_path),
        "web_glb": str(web_dst.relative_to(repo_root)) if web_dst else None,
        "validation": val,
    }
    (asset_dir / "metadata.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(
        f"WEAPON_GLB_OK {args.asset_id} bone={spec['bone']} tris={meta['triangles']} "
        f"bytes={meta['glb_bytes']} val={val['status']}"
    )


if __name__ == "__main__":
    main()
