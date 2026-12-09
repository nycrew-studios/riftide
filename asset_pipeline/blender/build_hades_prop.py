"""Blender CLI builder for sculpted Hades / biome architectural props (`hades_prop` route).

Folds `build_hades_pillar.py` (and modular biome kit builders) into the unified manifest CLI.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path
from typing import Callable

import bpy

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_asset import clear_scene, sha256_file, triangle_count  # noqa: E402
from build_hades_pillar import build_pillar_meshes  # noqa: E402
from validate_glb import validate_glb_asset  # noqa: E402


def _get_builder(builder_name: str) -> Callable[..., list[bpy.types.Object]]:
    if builder_name == "hades_pillar":
        return lambda seed=3042: list(build_pillar_meshes())
    try:
        import hades_biome_kit_builders as biome_kit  # type: ignore[import-not-found]
    except ImportError as exc:
        raise ValueError(f"Unknown hades_prop builder '{builder_name}'") from exc
    if builder_name not in biome_kit.BIOME_PROP_REGISTRY:
        raise ValueError(
            f"Unknown hades_prop builder '{builder_name}'. "
            f"Available: ['hades_pillar', {', '.join(sorted(biome_kit.BIOME_PROP_REGISTRY))}]"
        )
    return biome_kit.BIOME_PROP_REGISTRY[builder_name]


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--repo-root", required=True)
    p.add_argument("--asset-id", required=True)
    p.add_argument("--builder", required=True)
    p.add_argument("--seed", type=int, default=3042)
    p.add_argument("--web-out", default="")
    p.add_argument("--also-copy", default="", help="Optional comma-separated extra relative output paths")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    repo_root = Path(args.repo_root).resolve()
    asset_dir = repo_root / "asset_pipeline/assets" / args.asset_id
    runtime_dir = asset_dir / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)

    clear_scene()
    builder = _get_builder(args.builder)
    objs = builder(seed=args.seed)

    lod0_path = runtime_dir / "lod0.glb"
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

    bpy.ops.export_scene.gltf(
        filepath=str(lod0_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_materials="EXPORT",
        export_extras=True,
    )

    copied: list[str] = []
    out_targets = [args.web_out] if args.web_out else []
    if args.also_copy:
        out_targets.extend([p.strip() for p in args.also_copy.split(",") if p.strip()])
    for rel in out_targets:
        dst = repo_root / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(lod0_path, dst)
        copied.append(str(dst.relative_to(repo_root)))

    val = validate_glb_asset(
        lod0_path,
        lod0_ceiling=6000,
        require_rig=False,
        require_textures=False,
        check_ground_pivot=False,
    )
    meta = {
        "id": args.asset_id,
        "builder": args.builder,
        "route": "hades_prop",
        "triangles": triangle_count(objs),
        "submeshes": [o.name for o in objs],
        "glb_bytes": lod0_path.stat().st_size,
        "glb_sha256": sha256_file(lod0_path),
        "web_outputs": copied,
        "validation": val,
    }
    (asset_dir / "metadata.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(
        f"HADES_PROP_OK {args.asset_id} builder={args.builder} tris={meta['triangles']} "
        f"submeshes={len(objs)} bytes={meta['glb_bytes']} val={val['status']}"
    )


if __name__ == "__main__":
    main()
