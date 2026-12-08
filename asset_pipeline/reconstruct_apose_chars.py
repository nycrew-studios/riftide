"""Batch TRELLIS.2-4B image-to-3D reconstruction for the 3 clean upright unarmed A-pose heroes."""

from __future__ import annotations

import gc
import os
import sys
import time
from pathlib import Path

os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
os.environ["HF_HUB_OFFLINE"] = "1"

REPO_ROOT = Path(__file__).resolve().parent.parent
TRELLIS_DIR = Path("/home/pablo/Dev/tools/TRELLIS.2")
sys.path.insert(0, str(TRELLIS_DIR))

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

JOBS = [
    ("swordmaster", 5101),
    ("ranger", 5107),
    ("mage", 5113),
]

CONCEPT_DIR = REPO_ROOT / "asset_pipeline/references/production/apose_concepts"


def main() -> None:
    print("Loading TRELLIS.2-4B pipeline once on RTX 4080...", flush=True)
    t_load = time.monotonic()
    pipeline = Trellis2ImageTo3DPipeline.from_pretrained("microsoft/TRELLIS.2-4B")
    pipeline.low_vram = True
    pipeline.cuda()
    print(f"Pipeline loaded in {time.monotonic() - t_load:.1f}s", flush=True)

    max_tokens = int(os.environ.get("MAX_TOKENS", "32768"))

    for name, seed in JOBS:
        t0 = time.monotonic()
        concept_path = CONCEPT_DIR / f"{name}_apose.png"
        out_glb = REPO_ROOT / f"asset_pipeline/assets/char_{name}_ai/source/raw_trellis2_apose.glb"
        out_glb.parent.mkdir(parents=True, exist_ok=True)

        image = Image.open(concept_path).convert("RGB")
        matted = pipeline.preprocess_image(image)
        matted.save(CONCEPT_DIR / f"{name}_apose_matted.png")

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
            decimation_target=16000,
            texture_size=1024,
            remesh=True,
            remesh_band=1,
            remesh_project=0,
            verbose=False,
        )
        glb.export(str(out_glb), extension_webp=False)
        vram = torch.cuda.max_memory_allocated() / 2**30
        print(
            f"TRELLIS2_APOSE_OK name={name} elapsed={time.monotonic() - t0:.1f}s "
            f"peak_vram_gb={vram:.2f} out={out_glb}",
            flush=True,
        )
        del mesh, glb
        gc.collect()
        torch.cuda.empty_cache()


if __name__ == "__main__":
    main()
