"""Local AI adapter: ComfyUI SDXL concept -> TRELLIS.2-4B image-to-3D (sequential GPU)."""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Any

from asset_pipeline.state import atomic_write_json, run_subprocess, sha256_file, utc_now_iso


def _wait_comfy_ready(url: str, timeout_s: float = 45.0) -> bool:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{url}/system_stats", timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(1.0)
    return False


def generate_sdxl_concept(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    out_png: Path,
    log_dir: Path,
) -> dict[str, Any]:
    """Generate an original isolated 3/4 concept image using local ComfyUI + SDXL."""
    comfy_dir = Path(config["comfyui_dir"])
    comfy_py = Path(config["comfyui_python"])
    ckpt = config.get("comfyui_checkpoint", "sd_xl_base_1.0.safetensors")

    if not comfy_py.is_file() or not (comfy_dir / "main.py").is_file():
        return {"ok": False, "error": f"ComfyUI not installed at {comfy_dir}"}
    if not (comfy_dir / "models/checkpoints" / ckpt).is_file():
        return {"ok": False, "error": f"Checkpoint missing: {ckpt}"}

    out_png.parent.mkdir(parents=True, exist_ok=True)
    port = 8197
    url = f"http://127.0.0.1:{port}"
    prefix = f"riftide_v2_{spec['id']}"

    workflow = {
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "seed": int(spec.get("seed", 42)),
                "steps": 24,
                "cfg": 6.5,
                "sampler_name": "euler",
                "scheduler": "normal",
                "denoise": 1.0,
                "model": ["4", 0],
                "positive": ["6", 0],
                "negative": ["7", 0],
                "latent_image": ["5", 0],
            },
        },
        "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": ckpt}},
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": spec["prompt"], "clip": ["4", 1]}},
        "7": {
            "class_type": "CLIPTextEncode",
            "inputs": {
                "text": "grid, collage, sprite sheet, tile pattern, repeating, multiple rocks, pebbles, pile of stones, scatter, ground shadow, cast shadow, scenery, grass field, sky, text, watermark, wireframe, outlines, ink lines, photographic noise, blurry",
                "clip": ["4", 1],
            },
        },
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
        "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": prefix, "images": ["8", 0]}},
    }

    log_file = log_dir / f"{spec['id']}_comfyui.log"
    log_file.parent.mkdir(parents=True, exist_ok=True)
    log_fh = log_file.open("w", encoding="utf-8")

    proc = subprocess.Popen(
        [str(comfy_py), "main.py", "--listen", "127.0.0.1", "--port", str(port), "--disable-auto-launch"],
        cwd=str(comfy_dir),
        stdout=log_fh,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    try:
        if not _wait_comfy_ready(url, timeout_s=55.0):
            return {"ok": False, "error": "ComfyUI server failed to become ready within 55s"}

        req = urllib.request.Request(
            f"{url}/prompt",
            data=json.dumps({"prompt": workflow}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=15) as r:
            pid = json.load(r)["prompt_id"]

        deadline = time.monotonic() + 180.0
        img_rel = None
        while time.monotonic() < deadline:
            with urllib.request.urlopen(f"{url}/history/{pid}", timeout=10) as r:
                hist = json.load(r)
            if pid in hist and hist[pid]["status"].get("completed") is not None:
                entry = hist[pid]
                if entry["status"]["status_str"] != "success":
                    return {"ok": False, "error": f"ComfyUI status={entry['status']['status_str']}"}
                for node_out in entry["outputs"].values():
                    for img in node_out.get("images", []):
                        sub = img.get("subfolder", "")
                        img_rel = Path("output") / sub / img["filename"]
                        break
                break
            time.sleep(1.5)

        if img_rel is None:
            return {"ok": False, "error": "ComfyUI did not produce an image before timeout"}

        src_img = comfy_dir / img_rel
        shutil.copy2(src_img, out_png)
        provenance = {
            "asset_id": spec["id"],
            "timestamp_utc": utc_now_iso(),
            "generator": "ComfyUI local SDXL",
            "checkpoint": ckpt,
            "seed": int(spec.get("seed", 42)),
            "resolution": [1024, 1024],
            "steps": 24,
            "cfg": 6.5,
            "prompt": spec["prompt"],
            "output_png": str(out_png.relative_to(repo_root)),
            "sha256": sha256_file(out_png),
            "copyrighted_screenshot_used": False,
        }
        atomic_write_json(out_png.parent / "provenance.json", provenance)
        return {"ok": True, "concept_png": str(out_png), "provenance": provenance}
    finally:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            proc.wait(timeout=10)
        except Exception:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except Exception:
                pass
        log_fh.close()
        time.sleep(2.0)


def run_trellis2_generation(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    concept_png: Path,
    raw_glb_out: Path,
    log_path: Path,
) -> dict[str, Any]:
    """Run local TRELLIS.2-4B (low_vram=True, BiRefNet MIT matte) -> raw.glb."""
    trellis_py = Path(config["trellis2_python"])
    trellis_dir = Path(config["trellis2_dir"])
    if not trellis_py.is_file() or not trellis_dir.is_dir():
        return {"returncode": 1, "error": f"TRELLIS.2 not found at {trellis_dir}"}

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
if max(image.size) < 1024:
    s = 1024 / max(image.size)
    image = image.resize((int(image.width * s), int(image.height * s)), Image.Resampling.LANCZOS)

torch.manual_seed(seed)
max_tokens = int(os.environ.get("MAX_TOKENS", "24576"))
mesh = pipeline.run(image, seed=seed, pipeline_type="512", max_num_tokens=max_tokens)[0]
matted_path = os.path.join(os.path.dirname(concept_path), "concept_3q_matted.png")
pipeline.preprocess_image(image).save(matted_path)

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
    decimation_target=120000,
    texture_size=1024,
    remesh=True,
    remesh_band=1,
    remesh_project=0,
    verbose=True,
)
glb.export(out_glb, extension_webp=False)
print(f"TRELLIS2_OK out={out_glb} peak_vram_gb={torch.cuda.max_memory_allocated() / 2**30:.2f}", flush=True)
del mesh, glb
gc.collect()
torch.cuda.empty_cache()
"""
    timeout_s = int(config.get("stage_timeout_seconds", {}).get("generate_ai", 600))
    cmd = [
        str(trellis_py),
        "-c",
        runner_code,
        str(trellis_dir),
        str(concept_png),
        str(raw_glb_out),
        str(int(spec.get("seed", 42))),
    ]
    return run_subprocess(
        cmd,
        timeout_s=timeout_s,
        cwd=repo_root,
        env={"MAX_TOKENS": "32768", "HF_HUB_OFFLINE": "1"},
        log_path=log_path,
    )
