"""Headless Blender adapters for all Riftide manifest routes.

Supported routes:
  - procedural / ai_trellis2       -> asset_pipeline/blender/build_asset.py
  - character_procedural           -> asset_pipeline/blender/build_character.py
  - qwen_apose_trellis2            -> asset_pipeline/blender/rig_apose_character.py
  - weapon_glb                     -> asset_pipeline/blender/build_weapon.py
  - hades_prop                     -> asset_pipeline/blender/build_hades_prop.py
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from asset_pipeline.state import run_subprocess


def _blender_base_cmd(config: dict[str, Any], script: Path) -> list[str]:
    blender_bin = config.get("blender_bin", "/usr/bin/blender")
    return [blender_bin, "--background", "--factory-startup", "--python", str(script), "--"]


def run_blender_build(
    repo_root: Path,
    config: dict[str, Any],
    asset_id: str,
    *,
    raw_glb: Path | None = None,
    character: bool = False,
    log_path: Path | None = None,
) -> dict[str, Any]:
    script = repo_root / ("asset_pipeline/blender/build_character.py" if character else "asset_pipeline/blender/build_asset.py")
    tex_res = int(config.get("texture_resolution", 512))
    timeout_s = int(config.get("stage_timeout_seconds", {}).get("build", 240))

    cmd = _blender_base_cmd(config, script) + [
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


def run_blender_apose_rig(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    *,
    raw_glb: Path,
    log_path: Path | None = None,
) -> dict[str, Any]:
    script = repo_root / "asset_pipeline/blender/rig_apose_character.py"
    timeout_s = int(config.get("stage_timeout_seconds", {}).get("build_apose", 360))
    archetype = spec["archetype"]
    kaykit_rel = spec.get("kaykit_glb", f"web/public/models/actors/{archetype}.glb")
    cmd = _blender_base_cmd(config, script) + [
        "--repo-root",
        str(repo_root),
        "--asset-id",
        spec["id"],
        "--name",
        spec.get("character_name", spec["id"]),
        "--archetype",
        archetype,
        "--pose-profile",
        spec.get("pose_profile", spec.get("character_name", archetype)),
        "--raw-glb",
        str(raw_glb),
        "--kaykit-glb",
        str((repo_root / kaykit_rel).resolve()),
        "--target-height",
        str(float(spec.get("target_height_m", 2.06))),
        "--yaw-deg",
        str(float(spec.get("yaw_deg", 0.0))),
        "--material-family",
        str(spec.get("material_families", ["cloth_cloak"])[0]),
    ]
    if spec.get("unarmed", False):
        cmd.append("--unarmed")
    if spec.get("socket_weapons"):
        cmd.extend(["--socket-weapons", ",".join(spec["socket_weapons"])])
    if spec.get("preview_weapons"):
        cmd.extend(["--preview-weapons", ",".join(spec["preview_weapons"])])
    if spec.get("web_out"):
        cmd.extend(["--web-out", str(spec["web_out"])])
    return run_subprocess(cmd, timeout_s=timeout_s, cwd=repo_root, log_path=log_path)


def run_blender_weapon_build(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    *,
    log_path: Path | None = None,
) -> dict[str, Any]:
    script = repo_root / "asset_pipeline/blender/build_weapon.py"
    timeout_s = int(config.get("stage_timeout_seconds", {}).get("build_weapon", 120))
    cmd = _blender_base_cmd(config, script) + [
        "--repo-root",
        str(repo_root),
        "--asset-id",
        spec["id"],
        "--weapon-id",
        spec.get("weapon_id", spec["id"]),
    ]
    if spec.get("web_out"):
        cmd.extend(["--web-out", str(spec["web_out"])])
    return run_subprocess(cmd, timeout_s=timeout_s, cwd=repo_root, log_path=log_path)


def run_blender_hades_prop_build(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    *,
    log_path: Path | None = None,
) -> dict[str, Any]:
    script = repo_root / "asset_pipeline/blender/build_hades_prop.py"
    timeout_s = int(config.get("stage_timeout_seconds", {}).get("build_hades_prop", 180))
    cmd = _blender_base_cmd(config, script) + [
        "--repo-root",
        str(repo_root),
        "--asset-id",
        spec["id"],
        "--builder",
        spec.get("builder", spec["id"]),
        "--seed",
        str(int(spec.get("seed", 3042))),
    ]
    if spec.get("web_out"):
        cmd.extend(["--web-out", str(spec["web_out"])])
    if spec.get("also_copy"):
        cmd.extend(["--also-copy", ",".join(spec["also_copy"])])
    return run_subprocess(cmd, timeout_s=timeout_s, cwd=repo_root, log_path=log_path)
