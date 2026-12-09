"""Local AI adapter for Qwen-Image-Edit-2511 A-pose concept -> TRELLIS.2-4B reconstruction.

Supports declarative manifest entries under route `qwen_apose_trellis2`:
  1. Generates or reposes a clean upright unarmed A-pose concept PNG via local headless
     Qwen-Image-Edit-2511 (`/home/pablo/Dev/tools/comfy_qwen_edit.py`).
  2. Reconstructs a clean 3D mesh via local TRELLIS.2-4B (low_vram=True, BiRefNet MIT matte,
     16k decimation target, 1024px PBR texture) to `source/raw_trellis2_apose.glb`.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from asset_pipeline.state import atomic_write_json, run_subprocess, sha256_file, utc_now_iso


def resolve_source_images(repo_root: Path, spec: dict[str, Any]) -> list[str]:
    """Resolve optional reference/source image paths relative to repo_root."""
    resolved: list[str] = []
    for raw in spec.get("source_images", []):
        p = Path(raw)
        if not p.is_absolute():
            p = (repo_root / p).resolve()
        if not p.is_file():
            raise FileNotFoundError(f"Missing source image for {spec['id']}: {p}")
        resolved.append(str(p))
    return resolved


def generate_qwen_apose_concept(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    out_png: Path,
    log_dir: Path,
    *,
    force: bool = False,
) -> dict[str, Any]:
    """Run local Qwen-Image-Edit-2511 headless job for a single A-pose concept PNG."""
    qwen_script = Path(config.get("qwen_edit_script", "/home/pablo/Dev/tools/comfy_qwen_edit.py"))
    qwen_py = Path(config.get("qwen_comfy_python", "/home/pablo/Dev/tools/mamba/envs/comfy/bin/python"))
    if not qwen_script.is_file() or not qwen_py.is_file():
        return {"ok": False, "error": f"Qwen edit tool missing: script={qwen_script} py={qwen_py}"}

    out_png.parent.mkdir(parents=True, exist_ok=True)
    log_dir.mkdir(parents=True, exist_ok=True)

    try:
        src_images = resolve_source_images(repo_root, spec)
    except FileNotFoundError as exc:
        return {"ok": False, "error": str(exc)}

    job_name = out_png.stem
    job_payload = {
        "out_dir": str(out_png.parent),
        "jobs": [
            {
                "name": job_name,
                "images": src_images,
                "prompt": spec["prompt"],
                "negative": spec.get("negative_prompt", ""),
                "width": int(spec.get("concept_width", 1024)),
                "height": int(spec.get("concept_height", 1024)),
                "seed": int(spec.get("concept_seed", spec.get("seed", 4201))),
                "steps": int(spec.get("qwen_steps", 8)),
                "cfg": float(spec.get("qwen_cfg", 1.0)),
                "lora": bool(spec.get("qwen_lora", True)),
                "force": bool(force),
            }
        ],
    }

    jobs_json = log_dir / f"{spec['id']}_qwen_job.json"
    atomic_write_json(jobs_json, job_payload)

    timeout_s = int(config.get("stage_timeout_seconds", {}).get("generate_qwen", 360))
    res = run_subprocess(
        [str(qwen_py), str(qwen_script), str(jobs_json)],
        timeout_s=timeout_s,
        cwd=repo_root,
        log_path=log_dir / f"{spec['id']}_qwen.log",
    )
    if res.get("returncode") != 0 or not out_png.is_file():
        return {
            "ok": False,
            "error": f"Qwen-Image-Edit failed (rc={res.get('returncode')})",
            "stderr_tail": res.get("stderr_tail", ""),
        }

    provenance = {
        "asset_id": spec["id"],
        "timestamp_utc": utc_now_iso(),
        "generator": "Qwen-Image-Edit-2511 local ComfyUI",
        "seed": int(spec.get("concept_seed", spec.get("seed", 4201))),
        "source_images": src_images,
        "prompt": spec["prompt"],
        "output_png": str(out_png.relative_to(repo_root)),
        "sha256": sha256_file(out_png),
    }
    atomic_write_json(out_png.parent / f"{job_name}_provenance.json", provenance)
    return {"ok": True, "concept_png": str(out_png), "elapsed_s": res["elapsed_s"], "provenance": provenance}


def run_trellis2_apose_reconstruction(
    repo_root: Path,
    config: dict[str, Any],
    spec: dict[str, Any],
    concept_png: Path,
    raw_glb_out: Path,
    log_path: Path,
) -> dict[str, Any]:
    """Run TRELLIS.2-4B image-to-3D reconstruction for an A-pose character concept."""
    trellis_py = Path(config["trellis2_python"])
    trellis_dir = Path(config["trellis2_dir"])
    if not trellis_py.is_file() or not trellis_dir.is_dir():
        return {"returncode": 1, "error": f"TRELLIS.2 not found at {trellis_dir}"}
    if not concept_png.is_file():
        return {"returncode": 1, "error": f"Missing A-pose concept image: {concept_png}"}

    raw_glb_out.parent.mkdir(parents=True, exist_ok=True)
    seed = int(spec.get("trellis_seed", spec.get("seed", 5101)))
    decimation_target = int(spec.get("decimation_target", 16000))
    texture_size = int(spec.get("trellis_texture_size", 1024))
    max_tokens = int(spec.get("max_tokens", 32768))

    runner_code = r"""
import gc, os, sys, time
os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
os.environ["HF_HUB_OFFLINE"] = "1"

trellis_repo, concept_path, out_glb, seed_s, dec_s, tex_s, max_tok_s = sys.argv[1:8]
seed, dec_target, tex_size, max_tokens = int(seed_s), int(dec_s), int(tex_s), int(max_tok_s)
sys.path.insert(0, trellis_repo)

import torch
from PIL import Image
from trellis2.pipelines import rembg as rembg_mod

_orig_init = rembg_mod.BiRefNet.__init__
def _patched_init(self, model_name="ZhengPeng7/BiRefNet"):
    _orig_init(self, "ZhengPeng7/BiRefNet")
    self.model.float()
rembg_mod.BiRefNet.__init__ = _patched_init

import o_voxel
from trellis2.pipelines import Trellis2ImageTo3DPipeline

t0 = time.monotonic()
pipeline = Trellis2ImageTo3DPipeline.from_pretrained("microsoft/TRELLIS.2-4B")
pipeline.low_vram = True
pipeline.cuda()

image = Image.open(concept_path).convert("RGB")
matted = pipeline.preprocess_image(image)
matted_path = os.path.splitext(concept_path)[0] + "_matted.png"
matted.save(matted_path)

torch.manual_seed(seed)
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
    decimation_target=dec_target,
    texture_size=tex_size,
    remesh=True,
    remesh_band=1,
    remesh_project=0,
    verbose=False,
)
glb.export(out_glb, extension_webp=False)
vram = torch.cuda.max_memory_allocated() / 2**30
print(f"TRELLIS2_APOSE_OK out={out_glb} elapsed={time.monotonic()-t0:.1f}s peak_vram_gb={vram:.2f}", flush=True)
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
        str(seed),
        str(decimation_target),
        str(texture_size),
        str(max_tokens),
    ]
    return run_subprocess(
        cmd,
        timeout_s=timeout_s,
        cwd=repo_root,
        env={"MAX_TOKENS": str(max_tokens), "HF_HUB_OFFLINE": "1", "OMP_NUM_THREADS": os.environ.get("OMP_NUM_THREADS", "4")},
        log_path=log_path,
    )
