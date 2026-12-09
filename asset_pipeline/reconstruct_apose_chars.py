"""Thin compatibility wrapper for batch TRELLIS.2-4B A-pose character reconstruction.

Prefer the unified manifest CLI:
  python3 -m asset_pipeline run --only char_swordmaster_ai,char_ranger_ai,char_mage_ai
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from asset_pipeline.adapters.qwen_apose_adapter import run_trellis2_apose_reconstruction  # noqa: E402


def main() -> None:
    p = argparse.ArgumentParser(description="Batch TRELLIS.2-4B A-pose reconstruction from manifest.json")
    p.add_argument(
        "--only",
        default="char_swordmaster_ai,char_ranger_ai,char_mage_ai",
        help="Comma-separated asset IDs from asset_pipeline/manifest.json",
    )
    args = p.parse_args()

    cfg = json.loads((REPO_ROOT / "asset_pipeline/config.json").read_text(encoding="utf-8"))
    manifest = json.loads((REPO_ROOT / "asset_pipeline/manifest.json").read_text(encoding="utf-8"))
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    logs_dir = REPO_ROOT / "asset_pipeline/runs" / cfg["run_id"] / "logs"

    for spec in manifest["assets"]:
        aid = spec["id"]
        if aid not in only:
            continue
        concept_rel = spec.get("apose_concept", f"asset_pipeline/references/production/apose_concepts/{spec.get('character_name', aid)}_apose.png")
        concept_png = REPO_ROOT / concept_rel
        raw_glb = REPO_ROOT / "asset_pipeline/assets" / aid / "source/raw_trellis2_apose.glb"
        res = run_trellis2_apose_reconstruction(
            REPO_ROOT, cfg, spec, concept_png, raw_glb, logs_dir / f"{aid}_trellis2_apose.log"
        )
        if res.get("returncode") != 0:
            raise SystemExit(f"Failed reconstructing {aid}: rc={res.get('returncode')}")
        print(f"[reconstruct_apose_chars] OK {aid} -> {raw_glb.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
