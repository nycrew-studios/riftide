"""Local Video-to-3D Rigged Character Pipeline (ffmpeg -> PIL clean -> TRELLIS.2-4B -> Blender Auto-Rig GLB + FBX).

Usage:
  python3 asset_pipeline/video_to_character.py --all
  python3 asset_pipeline/video_to_character.py --character swordmaster
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent

# Curated frame timestamps, pedestal/VFX cleanup specs, and target archetypes for mood/characters/*.mp4
CHARACTER_SPECS: dict[str, dict[str, Any]] = {
    "swordmaster": {
        "video": "asset_pipeline/references/mood/characters/swordmaster.mp4",
        "archetype": "knight",
        "timestamp_s": 2.0,
        "seed": 1101,
        # Tight crop around full character + crimson sword + pedestal (eliminates floating dust motes)
        "crop_norm": [0.16, 0.05, 0.78, 0.96],
        # Pedestal top height as fraction of raw mesh Z height to slice off cleanly in Blender
        "pedestal_cut_frac": 0.26,
        "target_height_m": 2.08,
        "target_tris": 14000,
        "yaw_deg": 18.0,
        "mask_regions_norm": [],
    },
    "ranger": {
        "video": "asset_pipeline/references/mood/characters/ranger.mp4",
        "archetype": "ranger",
        "timestamp_s": 32.8,
        "seed": 1107,
        "crop_norm": [0.22, 0.02, 0.78, 0.98],
        "pedestal_cut_frac": 0.0,
        "target_height_m": 2.04,
        "target_tris": 14000,
        "yaw_deg": 45.0,
        # Mask floating projectile speck to the far right of the bow
        "mask_regions_norm": [[0.67, 0.25, 0.85, 0.45]],
    },
    "mage": {
        "video": "asset_pipeline/references/mood/characters/mage.mp4",
        "archetype": "mage",
        "timestamp_s": 22.8,
        "seed": 1113,
        "crop_norm": [0.26, 0.16, 0.76, 0.99],
        "pedestal_cut_frac": 0.0,
        "target_height_m": 2.06,
        "target_tris": 14000,
        "yaw_deg": 25.0,
        # Mask floating bright arcane rune beam to the right of the staff crystal so TRELLIS.2 sculpts a clean staff
        "mask_regions_norm": [[0.68, 0.25, 1.0, 0.75]],
    },
}


def load_config() -> dict[str, Any]:
    return json.loads((REPO_ROOT / "asset_pipeline/config.json").read_text(encoding="utf-8"))


def extract_and_prepare_frame(name: str, spec: dict[str, Any], out_dir: Path, py_bin: Path) -> Path:
    """Use ffmpeg + PIL (inside trellis2 env) to extract and clean a crisp 1024x1024 concept frame."""
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_frame = out_dir / "frame_raw.png"
    clean_frame = out_dir / "concept_clean.png"
    video_path = REPO_ROOT / spec["video"]

    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-ss",
            str(spec["timestamp_s"]),
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            str(raw_frame),
        ],
        check=True,
    )

    prep_code = r"""
import json, sys
from PIL import Image, ImageDraw, ImageFilter

raw_path, out_path, spec_json = sys.argv[1], sys.argv[2], sys.argv[3]
spec = json.loads(spec_json)
img = Image.open(raw_path).convert("RGB")
W, H = img.size

# Paint over unwanted detached VFX / floating projectiles with matched dark studio backdrop
bg_sample = img.getpixel((int(W * 0.04), int(H * 0.08)))
draw = ImageDraw.Draw(img)
for x0, y0, x1, y1 in spec.get("mask_regions_norm", []):
    draw.rectangle([int(x0 * W), int(y0 * H), int(x1 * W), int(y1 * H)], fill=bg_sample)

# Crop cleanly around the character bounding box
cx0, cy0, cx1, cy1 = spec["crop_norm"]
cropped = img.crop((int(cx0 * W), int(cy0 * H), int(cx1 * W), int(cy1 * H)))

# Letterbox into a centered 1024x1024 square with subtle padding so TRELLIS.2 has generous margin
cw, ch = cropped.size
side = int(max(cw, ch) * 1.12)
canvas = Image.new("RGB", (side, side), bg_sample)
canvas.paste(cropped, ((side - cw) // 2, (side - ch) // 2))
canvas = canvas.resize((1024, 1024), Image.Resampling.LANCZOS)
canvas.save(out_path)
print(f"FRAME_PREP_OK {out_path} ({cw}x{ch} -> 1024x1024)")
"""
    subprocess.run(
        [str(py_bin), "-c", prep_code, str(raw_frame), str(clean_frame), json.dumps(spec)],
        check=True,
    )
    return clean_frame


def run_trellis2_character(
    name: str,
    spec: dict[str, Any],
    config: dict[str, Any],
    clean_frame: Path,
    raw_glb_out: Path,
) -> None:
    """Run local TRELLIS.2-4B + BiRefNet on RTX 4080 to reconstruct a textured 3D character mesh."""
    trellis_py = Path(config["trellis2_python"])
    trellis_dir = Path(config["trellis2_dir"])
    raw_glb_out.parent.mkdir(parents=True, exist_ok=True)

    runner_code = r"""
import gc, os, sys
os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"

import torch
from PIL import Image

trellis_repo, concept_path, out_glb, seed_str = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
seed = int(seed_str)
sys.path.insert(0, trellis_repo)

from trellis2.pipelines import rembg as rembg_mod
_orig_init = rembg_mod.BiRefNet.__init__
def _patched_init(self, model_name="ZhengPeng7/BiRefNet"):
    _orig_init(self, "ZhengPeng7/BiRefNet")
    self.model.float()
rembg_mod.BiRefNet.__init__ = _patched_init

import o_voxel
from trellis2.pipelines import Trellis2ImageTo3DPipeline

pipeline = Trellis2ImageTo3DPipeline.from_pretrained("microsoft/TRELLIS.2-4B")
pipeline.low_vram = True
pipeline.cuda()

image = Image.open(concept_path).convert("RGB")
matted = pipeline.preprocess_image(image)
matted_path = os.path.join(os.path.dirname(concept_path), "concept_matted.png")
matted.save(matted_path)

torch.manual_seed(seed)
max_tokens = int(os.environ.get("MAX_TOKENS", "32768"))
mesh = pipeline.run(image, seed=seed, pipeline_type="512", max_num_tokens=max_tokens)[0]
mesh.simplify(16777216)
torch.cuda.empty_cache()

glb = o_voxel.postprocess.to_glb(
    vertices=mesh.vertices,
    faces=mesh.faces,
    attr_volume=mesh.attrs,
    coords=mesh.coords,
    attr_layout=mesh.layout,
    voxel_size=mesh.voxel_size,
    aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],
    decimation_target=14000,
    texture_size=1024,
    remesh=True,
    remesh_band=1,
    remesh_project=0,
    verbose=True,
)
glb.export(out_glb, extension_webp=False)
print(f"TRELLIS2_CHAR_OK out={out_glb} peak_vram_gb={torch.cuda.max_memory_allocated() / 2**30:.2f}", flush=True)
del mesh, glb
gc.collect()
torch.cuda.empty_cache()
"""
    env = {
        **dict(__import__("os").environ),
        "MAX_TOKENS": "32768",
        "HF_HUB_OFFLINE": "1",
    }
    print(f"[{name}] Running TRELLIS.2-4B image-to-3D on RTX 4080...", flush=True)
    t0 = time.monotonic()
    subprocess.run(
        [
            str(trellis_py),
            "-c",
            runner_code,
            str(trellis_dir),
            str(clean_frame),
            str(raw_glb_out),
            str(spec["seed"]),
        ],
        check=True,
        env=env,
    )
    print(f"[{name}] TRELLIS.2 finished in {time.monotonic() - t0:.1f}s -> {raw_glb_out}", flush=True)


def run_blender_rig_and_export(
    name: str,
    spec: dict[str, Any],
    config: dict[str, Any],
    raw_glb: Path,
) -> None:
    """Clean, strip pedestal, decimate, auto-rig with 17 NLA clips, and export GLB + FBX in Blender."""
    blender_bin = config.get("blender_bin", "/usr/bin/blender")
    script = REPO_ROOT / "asset_pipeline/blender/rig_ai_character.py"
    cmd = [
        blender_bin,
        "--background",
        "--python",
        str(script),
        "--",
        "--repo-root",
        str(REPO_ROOT),
        "--name",
        name,
        "--archetype",
        spec["archetype"],
        "--raw-glb",
        str(raw_glb),
        "--pedestal-cut-frac",
        str(spec["pedestal_cut_frac"]),
        "--target-height",
        str(spec["target_height_m"]),
        "--target-tris",
        str(spec["target_tris"]),
        "--yaw-deg",
        str(spec.get("yaw_deg", 0.0)),
    ]
    print(f"[{name}] Running Blender auto-rig + GLB/FBX export...", flush=True)
    subprocess.run(cmd, check=True)


def process_character(name: str, config: dict[str, Any], skip_trellis: bool = False) -> None:
    spec = CHARACTER_SPECS[name]
    asset_id = f"char_{name}_ai"
    ref_dir = REPO_ROOT / "asset_pipeline/references/production" / asset_id
    raw_glb = REPO_ROOT / "asset_pipeline/assets" / asset_id / "source/raw_trellis2.glb"
    trellis_py = Path(config["trellis2_python"])

    clean_frame = extract_and_prepare_frame(name, spec, ref_dir, trellis_py)
    if not skip_trellis or not raw_glb.is_file():
        run_trellis2_character(name, spec, config, clean_frame, raw_glb)
    run_blender_rig_and_export(name, spec, config, raw_glb)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--character", choices=list(CHARACTER_SPECS.keys()))
    p.add_argument("--all", action="store_true")
    p.add_argument("--skip-trellis", action="store_true")
    args = p.parse_args()

    config = load_config()
    targets = list(CHARACTER_SPECS.keys()) if args.all else ([args.character] if args.character else [])
    if not targets:
        p.error("Pass --all or --character <name>")

    for name in targets:
        process_character(name, config, skip_trellis=args.skip_trellis)


if __name__ == "__main__":
    main()
