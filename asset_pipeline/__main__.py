"""Reproducible CLI for Riftide local-first 3D asset pipeline (v3.0 unified manifest).

Routes:
  - procedural           : procedural Blender prop + Cycles bake
  - character_procedural : procedural Blender character
  - ai_trellis2          : local SDXL concept -> TRELLIS.2-4B -> Blender clean/retexture
  - qwen_apose_trellis2  : Qwen-Image-Edit-2511 A-pose -> TRELLIS.2-4B -> Blender auto-rig + KayKit retarget
  - weapon_glb           : standalone 1-draw-call atlas-PBR weapon/shield GLB
  - hades_prop           : sculpted Hades / biome modular architectural prop GLB

Commands:
  python3 -m asset_pipeline preflight
  python3 -m asset_pipeline list [--route <route>]
  python3 -m asset_pipeline generate --asset <id> [--route ...] [--force] [--dry-run]
  python3 -m asset_pipeline build --asset <id> [--force] [--dry-run]
  python3 -m asset_pipeline validate --asset <id>
  python3 -m asset_pipeline run --manifest asset_pipeline/manifest.json [--only a,b] [--route <r>] [--force] [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

from asset_pipeline.adapters.ai_trellis2_adapter import generate_sdxl_concept, run_trellis2_generation
from asset_pipeline.adapters.blender_adapter import (
    run_blender_apose_rig,
    run_blender_build,
    run_blender_hades_prop_build,
    run_blender_weapon_build,
)
from asset_pipeline.adapters.qwen_apose_adapter import (
    generate_qwen_apose_concept,
    run_trellis2_apose_reconstruction,
)
from asset_pipeline.blender.validate_glb import validate_glb_asset
from asset_pipeline.state import (
    JobStateStore,
    atomic_write_json,
    check_disk_reserve,
    sha256_json,
    utc_now_iso,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
ALL_ROUTES = (
    "procedural",
    "character_procedural",
    "ai_trellis2",
    "qwen_apose_trellis2",
    "weapon_glb",
    "hades_prop",
)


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
            "style_version": spec.get("style_version", "3.0"),
        }
    )


def cmd_preflight(args: argparse.Namespace) -> int:
    cfg = load_config()
    ok_disk, avail = check_disk_reserve(REPO_ROOT, float(cfg.get("disk_reserve_gib", 30)))
    run_id = cfg["run_id"]
    blender_ok = Path(cfg.get("blender_bin", "/usr/bin/blender")).is_file()
    qwen_ok = Path(cfg.get("qwen_edit_script", "")).is_file()
    trellis_ok = Path(cfg.get("trellis2_dir", "")).is_dir()
    print(
        f"[preflight] run_id={run_id} disk_free={avail} GiB (ok={ok_disk}) "
        f"blender={blender_ok} qwen_edit={qwen_ok} trellis2={trellis_ok}"
    )
    return 0 if (ok_disk and blender_ok) else 1


def cmd_list(args: argparse.Namespace) -> int:
    manifest = load_manifest(Path(args.manifest))
    for spec in sorted(manifest["assets"], key=lambda a: (a.get("priority", 99), a["id"])):
        if args.route and spec["route"] != args.route:
            continue
        out = spec.get("web_out", "")
        print(f"  p{spec.get('priority', 99):02d}  {spec['id']:<28s}  {spec['route']:<20s}  {out}")
    return 0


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

    if route in ("procedural", "character_procedural", "weapon_glb", "hades_prop"):
        store.set_stage(args.asset, "generate", "succeeded", input_hash=in_hash, details={"route": route})
        print(f"[generate] {args.asset} ready for {route} Blender build")
        return 0

    logs_dir = run_dir / "logs"

    if route == "ai_trellis2":
        prod_dir = REPO_ROOT / "asset_pipeline/references/production" / args.asset
        concept_png = prod_dir / "concept_3q.png"
        if args.force or not concept_png.is_file():
            print(f"[generate] {args.asset}: generating 3/4 concept via local ComfyUI SDXL...")
            c_res = generate_sdxl_concept(REPO_ROOT, cfg, spec, concept_png, logs_dir)
            if not c_res.get("ok"):
                store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details=c_res)
                print(f"[generate] {args.asset} SDXL concept failed: {c_res.get('error')}")
                return 1

        raw_glb = REPO_ROOT / "asset_pipeline/assets" / args.asset / "source/raw.glb"
        print(f"[generate] {args.asset}: running local TRELLIS.2-4B on {concept_png.name}...")
        t_res = run_trellis2_generation(REPO_ROOT, cfg, spec, concept_png, raw_glb, logs_dir / f"{args.asset}_trellis2.log")
        if t_res.get("returncode") != 0 or not raw_glb.is_file():
            store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details=t_res)
            print(f"[generate] {args.asset} TRELLIS.2 failed (rc={t_res.get('returncode')})")
            return 1

        store.set_stage(
            args.asset,
            "generate",
            "succeeded",
            input_hash=in_hash,
            details={"route": route, "raw_glb": str(raw_glb.relative_to(REPO_ROOT)), "elapsed_s": t_res["elapsed_s"]},
        )
        print(f"[generate] {args.asset} AI raw.glb succeeded in {t_res['elapsed_s']}s")
        return 0

    if route == "qwen_apose_trellis2":
        char_name = spec.get("character_name", args.asset)
        concept_rel = spec.get("apose_concept", f"asset_pipeline/references/production/apose_concepts/{char_name}_apose.png")
        concept_png = REPO_ROOT / concept_rel
        raw_glb = REPO_ROOT / "asset_pipeline/assets" / args.asset / "source/raw_trellis2_apose.glb"

        # If raw_trellis2_apose.glb already exists and --force is NOT set, reuse cleanly (zero wasted GPU!)
        if not args.force and raw_glb.is_file():
            store.set_stage(
                args.asset,
                "generate",
                "succeeded",
                input_hash=in_hash,
                details={"route": route, "raw_glb": str(raw_glb.relative_to(REPO_ROOT)), "reused_existing": True},
            )
            print(f"[generate] {args.asset} reusing existing {raw_glb.relative_to(REPO_ROOT)}")
            return 0

        if args.force or not concept_png.is_file():
            if not spec.get("prompt"):
                store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details={"error": "Missing prompt for Qwen A-pose"})
                print(f"[generate] {args.asset} missing concept PNG and no prompt configured")
                return 1
            print(f"[generate] {args.asset}: generating A-pose concept via Qwen-Image-Edit-2511...")
            q_res = generate_qwen_apose_concept(REPO_ROOT, cfg, spec, concept_png, logs_dir, force=args.force)
            if not q_res.get("ok"):
                store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details=q_res)
                print(f"[generate] {args.asset} Qwen A-pose failed: {q_res.get('error')}")
                return 1

        print(f"[generate] {args.asset}: reconstructing 3D mesh via TRELLIS.2-4B on {concept_png.name}...")
        t_res = run_trellis2_apose_reconstruction(
            REPO_ROOT, cfg, spec, concept_png, raw_glb, logs_dir / f"{args.asset}_trellis2_apose.log"
        )
        if t_res.get("returncode") != 0 or not raw_glb.is_file():
            store.set_stage(args.asset, "generate", "failed", input_hash=in_hash, details=t_res)
            print(f"[generate] {args.asset} TRELLIS.2 A-pose failed (rc={t_res.get('returncode')})")
            return 1

        store.set_stage(
            args.asset,
            "generate",
            "succeeded",
            input_hash=in_hash,
            details={"route": route, "raw_glb": str(raw_glb.relative_to(REPO_ROOT)), "elapsed_s": t_res["elapsed_s"]},
        )
        print(f"[generate] {args.asset} Qwen+TRELLIS.2 succeeded in {t_res['elapsed_s']}s")
        return 0

    print(f"[generate] Unsupported route: {route}")
    return 1


def cmd_build(args: argparse.Namespace) -> int:
    cfg = load_config()
    manifest = load_manifest()
    spec = find_spec(manifest, args.asset)
    route = spec["route"]
    run_dir = REPO_ROOT / "asset_pipeline/runs" / cfg["run_id"]
    store = JobStateStore(run_dir / "state.json")
    in_hash = stage_input_hash(spec, cfg, "build")

    lod0 = REPO_ROOT / "asset_pipeline/assets" / args.asset / "runtime/lod0.glb"
    prev = store.get_stage(args.asset, "build")
    if not args.force and prev.get("status") == "succeeded" and prev.get("input_hash") == in_hash and lod0.is_file():
        print(f"[build] {args.asset} skipped (cached hash match)")
        return 0

    if args.dry_run:
        print(f"[dry-run] would build {args.asset} (route={route})")
        return 0

    log_path = run_dir / "logs" / f"{args.asset}_build.log"
    store.set_stage(args.asset, "build", "running", input_hash=in_hash)

    if route == "qwen_apose_trellis2":
        raw_glb = REPO_ROOT / "asset_pipeline/assets" / args.asset / "source/raw_trellis2_apose.glb"
        if not raw_glb.is_file():
            print(f"[build] {args.asset} missing {raw_glb.relative_to(REPO_ROOT)}; run generate first")
            return 1
        res = run_blender_apose_rig(REPO_ROOT, cfg, spec, raw_glb=raw_glb, log_path=log_path)
    elif route == "weapon_glb":
        res = run_blender_weapon_build(REPO_ROOT, cfg, spec, log_path=log_path)
    elif route == "hades_prop":
        res = run_blender_hades_prop_build(REPO_ROOT, cfg, spec, log_path=log_path)
    else:
        raw_glb = None
        if route == "ai_trellis2":
            candidate = REPO_ROOT / "asset_pipeline/assets" / args.asset / "source/raw.glb"
            if not candidate.is_file():
                print(f"[build] {args.asset} missing raw.glb; run generate first")
                return 1
            raw_glb = candidate
        res = run_blender_build(
            REPO_ROOT,
            cfg,
            args.asset,
            raw_glb=raw_glb,
            character=(route == "character_procedural"),
            log_path=log_path,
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
    route = spec["route"]
    run_dir = REPO_ROOT / "asset_pipeline/runs" / cfg["run_id"]
    store = JobStateStore(run_dir / "state.json")

    asset_dir = REPO_ROOT / "asset_pipeline/assets" / args.asset
    lod0 = asset_dir / "runtime/lod0.glb"
    res = validate_glb_asset(
        lod0,
        target_dims_m=spec.get("dimensions_m"),
        measurements=spec.get("measurements"),
        lod0_ceiling=spec.get("lod0_ceiling"),
        expected_families=spec.get("material_families") if route in ("procedural", "character_procedural", "ai_trellis2") else None,
        license_status=spec.get("license_status"),
        require_rig=(route in ("character_procedural", "qwen_apose_trellis2")),
        require_textures=(route != "hades_prop"),
        max_primitives=(1 if route == "weapon_glb" else spec.get("max_primitives")),
        check_ground_pivot=(route not in ("weapon_glb", "hades_prop")),
    )
    meta_path = asset_dir / "metadata.json"
    if meta_path.is_file():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        meta["validation"] = res
        atomic_write_json(meta_path, meta)

    store.set_stage(args.asset, "validate", "succeeded" if res["status"] == "passed" else "failed", details=res)
    print(
        f"[validate] {args.asset}: {res['status']} | tris={res.get('triangles')} | prims={res.get('primitives_count')} | "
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
        if args.route and spec["route"] != args.route:
            continue
        if time.monotonic() > deadline:
            print(f"[run] Deadline reached before {aid}; stopping cleanly.")
            break

        print(f"\n=== Asset: {aid} (route={spec['route']}) ===")
        rc = cmd_generate(argparse.Namespace(asset=aid, route=spec["route"], force=args.force, dry_run=args.dry_run))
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


def cmd_verify_measurements(args: argparse.Namespace) -> int:
    manifest = load_manifest(Path(args.manifest))
    only_set = set(args.only.split(",")) if args.only else None

    checked = 0
    failed = 0
    for spec in manifest["assets"]:
        meas = spec.get("measurements")
        if not meas:
            continue
        aid = spec["id"]
        route = spec["route"]
        if only_set and aid not in only_set:
            continue
        if args.route and route != args.route:
            continue

        glb_path = (REPO_ROOT / spec["web_out"]) if spec.get("web_out") else (REPO_ROOT / "asset_pipeline/assets" / aid / "runtime/lod0.glb")
        res = validate_glb_asset(
            glb_path,
            measurements=meas,
            lod0_ceiling=spec.get("lod0_ceiling"),
            license_status=spec.get("license_status"),
            require_rig=(route in ("character_procedural", "qwen_apose_trellis2")),
            require_textures=(route != "hades_prop"),
            max_primitives=(1 if route == "weapon_glb" else spec.get("max_primitives")),
            check_ground_pivot=(route not in ("weapon_glb", "hades_prop")),
        )
        checked += 1
        ok = res["status"] == "passed"
        if not ok:
            failed += 1
        bounds_key = "body_bounds_gltf_xyz_m" if "body_bounds_gltf_xyz_m" in meas else "bounds_gltf_xyz_m"
        measured_b = res.get(bounds_key, res.get("bounds_gltf_xyz_m"))
        status_str = "PASS" if ok else "FAIL"
        print(
            f"[{status_str}] {aid:28s} | space={meas.get('space', '?'):15s} | "
            f"measured={str(measured_b):22s} | pivot_y={res.get('pivot_min_y_m')} | "
            f"prims={res.get('primitives_count')} | tris={res.get('triangles')}"
        )
        for err in res["errors"]:
            print(f"       ERROR: {err}")

    print(f"\n[verify-measurements] Checked {checked} asset(s): {checked - failed} passed, {failed} failed.")
    return 0 if failed == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="python3 -m asset_pipeline", description="Riftide v3.0 unified asset pipeline")
    sub = p.add_subparsers(dest="command", required=True)

    sp = sub.add_parser("preflight")
    sp.set_defaults(func=cmd_preflight)

    sl = sub.add_parser("list")
    sl.add_argument("--manifest", default="asset_pipeline/manifest.json")
    sl.add_argument("--route", choices=ALL_ROUTES, default=None)
    sl.set_defaults(func=cmd_list)

    sg = sub.add_parser("generate")
    sg.add_argument("--asset", required=True)
    sg.add_argument("--route", choices=ALL_ROUTES, default=None)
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

    svm = sub.add_parser("verify-measurements", help="Verify all production GLBs against canonical manifest measurement contracts")
    svm.add_argument("--manifest", default="asset_pipeline/manifest.json")
    svm.add_argument("--only", default=None, help="Comma-separated subset of asset IDs")
    svm.add_argument("--route", choices=ALL_ROUTES, default=None, help="Filter by declarative route")
    svm.set_defaults(func=cmd_verify_measurements)

    sr = sub.add_parser("run")
    sr.add_argument("--manifest", default="asset_pipeline/manifest.json")
    sr.add_argument("--resume", action="store_true")
    sr.add_argument("--max-hours", type=float, default=6.0)
    sr.add_argument("--force", action="store_true")
    sr.add_argument("--dry-run", action="store_true")
    sr.add_argument("--only", default=None, help="Comma-separated subset of asset IDs")
    sr.add_argument("--route", choices=ALL_ROUTES, default=None, help="Filter by declarative route")
    sr.set_defaults(func=cmd_run)
    return p


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    sys.exit(args.func(args))


if __name__ == "__main__":
    main()
