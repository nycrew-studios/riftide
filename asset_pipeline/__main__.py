"""Reproducible CLI for Riftide local-first 3D asset pipeline (v2.0).

Commands:
  python3 -m asset_pipeline preflight
  python3 -m asset_pipeline generate --asset <id> [--route procedural|ai_trellis2]
  python3 -m asset_pipeline build --asset <id>
  python3 -m asset_pipeline validate --asset <id>
  python3 -m asset_pipeline run --manifest asset_pipeline/manifest.json [--resume] [--max-hours 6]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

from asset_pipeline.adapters.ai_trellis2_adapter import generate_sdxl_concept, run_trellis2_generation
from asset_pipeline.adapters.blender_adapter import run_blender_build
from asset_pipeline.blender.validate_glb import validate_glb_asset
from asset_pipeline.state import (
    JobStateStore,
    atomic_write_json,
    check_disk_reserve,
    sha256_json,
    utc_now_iso,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def load_config() -> dict[str, Any]:
    return json.loads((REPO_ROOT / "asset_pipeline/config.json").read_text(encoding="utf-8"))


def load_manifest(path: Path | None = None) -> dict[str, Any]:
    mpath = path if path else (REPO_ROOT / "asset_pipeline/manifest.json")
    return json.loads(mpath.read_text(encoding="utf-8"))


def find_spec(manifest: dict[str, Any], asset_id: str) -> dict[str, Any]:
    for a in manifest["assets"]:
        if a["id"] == asset_id:
            return a
    raise SystemExit(f"Asset '{asset_id}' not found in manifest.")


def stage_input_hash(spec: dict[str, Any], config: dict[str, Any], stage: str) -> str:
    return sha256_json(
        {
            "stage": stage,
            "spec": spec,
            "tex_res": config.get("texture_resolution", 512),
            "style_version": spec.get("style_version", "2.0"),
        }
    )


def cmd_preflight(args: argparse.Namespace) -> int:
    cfg = load_config()
    ok_disk, avail = check_disk_reserve(REPO_ROOT, float(cfg.get("disk_reserve_gib", 30)))
    run_id = cfg["run_id"]
    preflight_path = REPO_ROOT / "asset_pipeline/runs" / run_id / "preflight.json"
    print(f"[preflight] run_id={run_id} disk_free={avail} GiB (ok={ok_disk})")
    if preflight_path.is_file():
        print(f"[preflight] existing report: {preflight_path.relative_to(REPO_ROOT)}")
    return 0 if ok_disk else 1


def cmd_generate(args: argparse.Namespace) -> int:
    cfg = load_config()
    manifest = load_manifest()
    spec = find_spec(manifest, args.asset)
    route = args.route or spec["route"]
    run_dir = REPO_ROOT / "asset_pipeline/runs" / cfg["run_id"]
    store = JobStateStore(run_dir / "state.json")
    in_hash = stage_input_hash(spec, cfg, f"generate:{route}")

    prev = store.get_stage(args.asset, "generate")
    if not args.force and prev.get("status") == "succeeded" and prev.get("input_hash") == in_hash:
        print(f"[generate] {args.asset} skipped (cached hash match)")
        return 0

    if args.dry_run:
        print(f"[dry-run] would generate {args.asset} via route={route}")
        return 0

    ok_disk, avail = check_disk_reserve(REPO_ROOT, float(cfg.get("disk_reserve_gib", 30)))
    if not ok_disk:
        store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details={"error": f"Low disk {avail} GiB"})
        print(f"[generate] FAILED: disk free {avail} GiB below reserve")
        return 1

    store.set_stage(args.asset, "generate", "running", input_hash=in_hash)

    if route in ("procedural", "character_procedural"):
        store.set_stage(args.asset, "generate", "succeeded", input_hash=in_hash, details={"route": route})
        print(f"[generate] {args.asset} ready for {route} Blender build")
        return 0

    if route == "ai_trellis2":
        prod_dir = REPO_ROOT / "asset_pipeline/references/production" / args.asset
        concept_png = prod_dir / "concept_3q.png"
        logs_dir = run_dir / "logs"

        if args.force or not concept_png.is_file():
            print(f"[generate] {args.asset}: generating original 3/4 concept via local ComfyUI SDXL...")
            c_res = generate_sdxl_concept(REPO_ROOT, cfg, spec, concept_png, logs_dir)
            if not c_res.get("ok"):
                store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details=c_res)
                print(f"[generate] {args.asset} SDXL concept failed: {c_res.get('error')}")
                return 1

        raw_glb = REPO_ROOT / "asset_pipeline/assets" / args.asset / "source/raw.glb"
        print(f"[generate] {args.asset}: running local TRELLIS.2-4B on {concept_png.name}...")
        t_res = run_trellis2_generation(
            REPO_ROOT, cfg, spec, concept_png, raw_glb, logs_dir / f"{args.asset}_trellis2.log"
        )
        if t_res.get("returncode") != 0 or not raw_glb.is_file():
            store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details=t_res)
            print(f"[generate] {args.asset} TRELLIS.2 failed (rc={t_res.get('returncode')})")
            return 1

        store.set_stage(
            args.asset,
            "generate",
            "succeeded",
            input_hash=in_hash,
            details={"route": "ai_trellis2", "raw_glb": str(raw_glb.relative_to(REPO_ROOT)), "elapsed_s": t_res["elapsed_s"]},
        )
        print(f"[generate] {args.asset} AI raw.glb succeeded in {t_res['elapsed_s']}s")
        return 0

    print(f"[generate] Unsupported route: {route}")
    return 1


def cmd_build(args: argparse.Namespace) -> int:
    cfg = load_config()
    manifest = load_manifest()
    spec = find_spec(manifest, args.asset)
    run_dir = REPO_ROOT / "asset_pipeline/runs" / cfg["run_id"]
    store = JobStateStore(run_dir / "state.json")
    in_hash = stage_input_hash(spec, cfg, "build")

    lod0 = REPO_ROOT / "asset_pipeline/assets" / args.asset / "runtime/lod0.glb"
    prev = store.get_stage(args.asset, "build")
    if not args.force and prev.get("status") == "succeeded" and prev.get("input_hash") == in_hash and lod0.is_file():
        print(f"[build] {args.asset} skipped (cached hash match)")
        return 0

    if args.dry_run:
        print(f"[dry-run] would build {args.asset}")
        return 0

    raw_glb = None
    if spec["route"] == "ai_trellis2":
        candidate = REPO_ROOT / "asset_pipeline/assets" / args.asset / "source/raw.glb"
        if not candidate.is_file():
            print(f"[build] {args.asset} missing raw.glb; run generate first")
            return 1
        raw_glb = candidate

    store.set_stage(args.asset, "build", "running", input_hash=in_hash)
    res = run_blender_build(
        REPO_ROOT,
        cfg,
        args.asset,
        raw_glb=raw_glb,
        character=(spec["route"] == "character_procedural"),
        log_path=run_dir / "logs" / f"{args.asset}_build.log",
    )
    if res["returncode"] != 0 or not lod0.is_file():
        store.set_stage(args.asset, "build", "failed", input_hash=in_hash, details=res)
        print(f"[build] {args.asset} FAILED (rc={res['returncode']}, timed_out={res['timed_out']})")
        print(res["stderr_tail"][-800:])
        return 1

    store.set_stage(args.asset, "build", "succeeded", input_hash=in_hash, details={"elapsed_s": res["elapsed_s"]})
    print(f"[build] {args.asset} succeeded in {res['elapsed_s']}s")
    return 0


def cmd_validate(args: argparse.Namespace) -> int:
    cfg = load_config()
    manifest = load_manifest()
    spec = find_spec(manifest, args.asset)
    run_dir = REPO_ROOT / "asset_pipeline/runs" / cfg["run_id"]
    store = JobStateStore(run_dir / "state.json")

    asset_dir = REPO_ROOT / "asset_pipeline/assets" / args.asset
    lod0 = asset_dir / "runtime/lod0.glb"
    res = validate_glb_asset(
        lod0,
        target_dims_m=spec["dimensions_m"],
        lod0_ceiling=spec["lod0_ceiling"],
        expected_families=spec["material_families"],
        license_status=spec["license_status"],
        require_rig=(spec["route"] == "character_procedural"),
    )
    meta_path = asset_dir / "metadata.json"
    if meta_path.is_file():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        meta["validation"] = res
        atomic_write_json(meta_path, meta)

    store.set_stage(
        args.asset,
        "validate",
        "succeeded" if res["status"] == "passed" else "failed",
        details=res,
    )
    print(
        f"[validate] {args.asset}: {res['status']} | tris={res.get('triangles')} | "
        f"bounds={res.get('bounds_gltf_xyz_m')} | errors={len(res['errors'])} warnings={len(res['warnings'])}"
    )
    for err in res["errors"]:
        print(f"  ERROR: {err}")
    for warn in res["warnings"]:
        print(f"  WARN: {warn}")
    return 0 if res["status"] == "passed" else 1


def cmd_run(args: argparse.Namespace) -> int:
    manifest = load_manifest(Path(args.manifest))
    deadline = time.monotonic() + float(args.max_hours) * 3600.0
    only_set = set(args.only.split(",")) if args.only else None

    assets = sorted(manifest["assets"], key=lambda a: (a.get("priority", 99), a["id"]))
    failures = 0
    for spec in assets:
        aid = spec["id"]
        if only_set and aid not in only_set:
            continue
        if time.monotonic() > deadline:
            print(f"[run] Deadline reached before {aid}; stopping cleanly.")
            break

        print(f"\n=== Asset: {aid} (route={spec['route']}) ===")
        rc = cmd_generate(
            argparse.Namespace(asset=aid, route=spec["route"], force=args.force, dry_run=args.dry_run)
        )
        if rc != 0:
            failures += 1
            continue
        rc = cmd_build(argparse.Namespace(asset=aid, force=args.force, dry_run=args.dry_run))
        if rc != 0:
            failures += 1
            continue
        if not args.dry_run:
            rc = cmd_validate(argparse.Namespace(asset=aid))
            if rc != 0:
                failures += 1

    print(f"\n[run] Finished at {utc_now_iso()} with {failures} failure(s).")
    return 0 if failures == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="python3 -m asset_pipeline", description="Riftide v2.0 local asset pipeline")
    sub = p.add_subparsers(dest="command", required=True)

    sp = sub.add_parser("preflight")
    sp.set_defaults(func=cmd_preflight)

    sg = sub.add_parser("generate")
    sg.add_argument("--asset", required=True)
    sg.add_argument("--route", choices=["procedural", "character_procedural", "ai_trellis2"], default=None)
    sg.add_argument("--force", action="store_true")
    sg.add_argument("--dry-run", action="store_true")
    sg.set_defaults(func=cmd_generate)

    sb = sub.add_parser("build")
    sb.add_argument("--asset", required=True)
    sb.add_argument("--force", action="store_true")
    sb.add_argument("--dry-run", action="store_true")
    sb.set_defaults(func=cmd_build)

    sv = sub.add_parser("validate")
    sv.add_argument("--asset", required=True)
    sv.set_defaults(func=cmd_validate)

    sr = sub.add_parser("run")
    sr.add_argument("--manifest", default="asset_pipeline/manifest.json")
    sr.add_argument("--resume", action="store_true")
    sr.add_argument("--max-hours", type=float, default=6.0)
    sr.add_argument("--force", action="store_true")
    sr.add_argument("--dry-run", action="store_true")
    sr.add_argument("--only", default=None, help="Comma-separated subset of asset IDs")
    sr.set_defaults(func=cmd_run)
    return p


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    sys.exit(args.func(args))


if __name__ == "__main__":
    main()
