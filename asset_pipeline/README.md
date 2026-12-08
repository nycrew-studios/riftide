# Riftide Local-First 3D Asset Pipeline (Version 2.0)

Zero-paid-service, local-first 3D asset production pipeline and Three.js shared stylized rendering lab targeting a *Death's Door*-inspired primary visual direction, *Hades II*-inspired secondary accents, and *Vaultbreakers*-inspired combat readability.

## Philosophy

> **500 cohesive, moderately detailed assets unified by shared stylized shader families, lighting, and biome palettes outweigh 500 individually hyper-sculpted assets that fight each other.**

Source meshes carry clean sculptural silhouettes and **neutral** PBR maps (zero baked directional lighting). Runtime lighting, colored shadow response, biome palette remapping, upward moss refinement, subtle bevel edge catches, and height mist live in a single shared Three.js shader adapter (`web/src/styleLab/stylizedMaterialAdapter.ts`).

---

## Reproducible Commands

Run from repository root (`/home/pablo/Dev/riftide`):

```bash
# 1. Verify environment & disk reserve
python3 -m asset_pipeline preflight

# 2. Generate + build + validate a single procedural asset
python3 -m asset_pipeline generate --asset rock_moss_01 --route procedural
python3 -m asset_pipeline build --asset rock_moss_01
python3 -m asset_pipeline validate --asset rock_moss_01

# 3. Run the entire manifest (with resume, input-hash caching, and deadline cap)
python3 -m asset_pipeline run --manifest asset_pipeline/manifest.json --resume --max-hours 6

# 4. Run a subset or force rebuild / dry-run
python3 -m asset_pipeline run --manifest asset_pipeline/manifest.json --only rock_moss_01,chest_iron_01,crystal_teal_01 --force
python3 -m asset_pipeline run --manifest asset_pipeline/manifest.json --dry-run

# 5. Launch the isolated Three.js Style Lab dev server (leaves existing game intact)
cd web && npm run dev
# Open http://localhost:5180/style-lab.html

# 6. Build web bundle & run existing unit tests
cd web && npm run build && npm run test:unit

# 7. Capture all controlled comparison screenshots & real performance telemetry headlessly
cd web && npx vite preview --port 4193 &
node web/tools/capture_style_lab.mjs
```

---

## Key Workflows (No Shader Duplication, No Mesh Regeneration)

### How to Add a New Asset Without Creating a New Shader
1. Add an entry in [`asset_pipeline/manifest.json`](manifest.json) specifying `id`, `dimensions_m`, `lod0_ceiling`, `route`, and 1–2 existing `material_families` (`stone_moss`, `stone_ruin`, `wood_planks`, `iron_dark`, `crystal_teal`, `lantern_amber`).
2. Add its procedural builder in [`asset_pipeline/blender/geometry_builders.py`](blender/geometry_builders.py) (or set `route: "ai_trellis2"` with an original isolated 3/4 prompt).
3. Run `python3 -m asset_pipeline run --only <new_asset_id>`.
4. The Blender exporter tags every material with glTF `extras.material_family`. When loaded in Three.js, `SharedStylizedMaterialRegistry.registerMesh()` automatically binds it to the shared compiled shader program for that family (`customProgramCacheKey` is keyed by `(family, mapFlags)`, never by asset ID).
   - **Proven in this slice:** `rock_moss_01`, `rock_moss_ai_01`, `rock_pillar_01`, `wall_ruin_01`, and `crystal_teal_01` base all share `stone_moss`; `chest_iron_01` and `barrel_wood_01` share `wood_planks` + `iron_dark`.

### How to Change a Biome Palette Without Regenerating Source Meshes
1. Add or edit a palette JSON under [`asset_pipeline/style/`](style/) (see `palette_cave_v2.json` and `palette_autumn_v2.json`) and register it in `BIOME_PALETTES` in [`web/src/styleLab/styleConfig.ts`](../web/src/styleLab/styleConfig.ts).
2. Switch palettes live via UI button (`Cave Camp` ↔ `Autumn Swap`), URL query (`?palette=autumn_courtyard_v2`), or `window.__styleLab.setConfig({ palette: 'autumn_courtyard_v2' })`.
3. Because baked base color textures are neutral and unlit, the shared shader computes linear palette tint shifts + recess/highlight/moss uniform swaps immediately with zero Blender rebaking and zero shader recompilation.

### How to Switch Style Profiles
- Switch live via UI (`PBR Control` / `Death's Door` / `Hades Accent`), URL query (`?profile=deaths_door&lighting=dark&tier=desktop`), or `window.__styleLab.setConfig({ profile, lighting, tier })`.
- `pbr_baseline` restores untouched `MeshStandardMaterial` meshes as a portable fallback control.

---

## Implemented Shared Shader Features Status

| Feature | Status | Implementation Notes |
|---|---|---|
| Shared material families (`stone_moss`, `stone_ruin`, `wood_planks`, `iron_dark`, `crystal_teal`, `lantern_amber`, actors) | **Implemented** | Cached by `(family, mapFlags)` via `customProgramCacheKey`; never per-asset. |
| Live biome palette remapping | **Implemented** | Linear color shift + recess/highlight/moss uniforms; zero mesh regen. |
| Occlusion-aware soft lighting response | **Implemented** | Smooth diffuse wrap (`uDiffuseSoftness`, `uDiffuseMidpoint`) using real `reflectedLight.directDiffuse`. |
| Occlusion-aware cool/warm colored shadows | **Implemented** | Tints shadowed/occluded pixels via `1.0 - smoothstep(0.015, 0.24, directLum)` without painting light into cast shadows. |
| World-space low-frequency tonal variation | **Implemented** | Camera-stable 2-octave trigonometric world patch; zero per-pixel noise loops. |
| World-upward moss cap refinement | **Implemented** | Uses world-space normal `vStWorldNormal.y` modulated by low-frequency world patch. |
| Contact & cavity depth | **Implemented** | Baked Cycles AO packed in glTF ORM `R` channel + world-space base contact darkening + soft blob decals. |
| Subtle edge catch & selective actor rim | **Implemented** | Restrained grazing highlight on bevels; rim reserved for actors/crystals/interactables (zero environment ink outlines). |
| Height + distance atmospheric fog | **Implemented** | Restrained low-lying height mist weighted toward room perimeter so central combat stays crisp. |
| Emissive accents & desktop selective bloom | **Implemented** | `UnrealBloomPass` active on desktop tier only (`deaths_door` / `hades_accent`); bypassed on mobile & `pbr_baseline`. |
| Meshopt / KTX2 compression | **Deferred** | Uncompressed validated GLB baseline verified first (total room payload < 2 MB); Meshopt/KTX2 ready for scale-out pass. |

---

## Directory Layout

```text
asset_pipeline/
  __init__.py, __main__.py, state.py   # Reproducible Python CLI & atomic job state
  config.json, manifest.json           # Tool paths, budgets, asset briefs
  style_bible.md                       # Visual direction distilled from inspected references
  style/                               # Versioned palettes, material families & profiles
  adapters/                            # Blender procedural + local SDXL/TRELLIS.2 adapters
  blender/                             # Shared material library, geometry builders, builder & GLB validator
  references/
    mood/                              # User-supplied references (untouched in-place)
    production/                        # Original isolated concept images & provenance only
  assets/<asset_id>/                   # source/, textures/, runtime/, previews/, metadata.json
  runs/<run_id>/                       # preflight.json, reference_inventory.md, logs/, screenshots/, report.md
```

---

## Multi-Machine Parallelism (`omarchy-mini`)

- **Local workstation (RTX 4080, 16 GiB VRAM):** Keep GPU-bound tasks here — ComfyUI SDXL concept generation, TRELLIS.2-4B image-to-3D, and hardware-accelerated WebGL2 GPU benchmarks.
- **Linked remote node `omarchy-mini`** (`label: "mini"`, `environmentId: "e3a5b6e1-67bf-43d9-bb21-1b866cc01e8e"`, 32 CPU cores / 65 GiB RAM / 832 GiB free): Offload non-GPU parallel work and testing here (e.g., batch Blender CPU procedural generation & Cycles CPU baking, GLB validation, TypeScript/Vitest/C++20 `combat_core` builds & tests, and headless non-GPU checks) once the `riftide` branch is pushed/synced to `omarchy-mini`.

---

## Tooling, Pinned Versions & Licenses

| Component | Version / Path | License / Commercial Note |
|---|---|---|
| Blender | `5.3.0` (`/usr/bin/blender`) | GPLv3 (generated assets & textures belong to project; no paid add-ons) |
| Three.js | `^0.175.0` (`web/package.json`) | MIT |
| Playwright | `^1.52.0` (`web/package.json`) | Apache-2.0 |
| ComfyUI + SDXL 1.0 | Local `/home/pablo/ComfyUI`, `sd_xl_base_1.0.safetensors` | ComfyUI GPLv3; SDXL CreativeML Open RAIL++-M (review before commercial distribution) |
| TRELLIS.2-4B + BiRefNet | Local `/home/pablo/Dev/tools/TRELLIS.2`, `microsoft/TRELLIS.2-4B`, `ZhengPeng7/BiRefNet` | MIT (verify upstream third-party component notices & DINOv3 license before commercial shipping; non-commercial RMBG-2.0 is NOT used) |
| Mood References (`deaths-door/`, `hades/`, `vaulbreakers/`) | Private local visual reference only | Copyrighted third-party game screenshots; never redistributed, never passed to AI image-to-3D or training |
