"""Headless Blender adapter for procedural generation and raw AI mesh building."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from asset_pipeline.state import run_subprocess


def run_blender_build(
    repo_root: Path,
    config: dict[str, Any],
    asset_id: str,
    *,
    raw_glb: Path | None = None,
    character: bool = False,
    log_path: Path | None = None,
) -> dict[str, Any]:
    blender_bin = config.get("blender_bin", "/usr/bin/blender")
    script = repo_root / ("asset_pipeline/blender/build_character.py" if character else "asset_pipeline/blender/build_asset.py")
    tex_res = int(config.get("texture_resolution", 512))
    timeout_s = int(config.get("stage_timeout_seconds", {}).get("build", 240))

    cmd = [
        blender_bin,
        "--background",
        "--factory-startup",
        "--python",
        str(script),
        "--",
        "--repo-root",
        str(repo_root),
        "--asset-id",
        asset_id,
        "--tex-res",
        str(tex_res),
    ]
    if raw_glb is not None and not character:
        cmd.extend(["--raw-glb", str(raw_glb)])

    return run_subprocess(cmd, timeout_s=timeout_s, cwd=repo_root, log_path=log_path)
