# Riftide Style Bible — Version 2.0

**Visual Direction:** *Death's Door*-inspired 3D stylized fantasy (primary), *Hades II*-inspired cool/warm color contrast and selective magic accents (secondary), *Vaultbreakers*-inspired combat spacing and readability (gameplay layout only).  
**Core Production Law:** 500 cohesive, moderately detailed assets unified by shared stylized shader families, lighting, and biome palettes outweigh individually hyper-sculpted assets that fight each other.  
**Live Visual Mood Board:** Open [riftide_asset_moodboard.html](riftide_asset_moodboard.html) for the canonical single-page visual reference of all current heroes, Rupture Revenant foes, 1-draw-call runtime weapons, Obsidian Citadel biome kit pieces, and in-engine keyframes (all reproducible from [manifest.json](manifest.json)).

---

## 1. Visual Pillars (Synthesized from Mood Inventory)

1. **Economical Sculptural Geometry**
   - Build stone, ruins, wood, and crystals from chunky, deliberate broad planes with generous soft bevels (`0.03–0.08 m` bevel width depending on prop scale).
   - Silhouette carries 80% of readability at 80–150 screen pixels. Avoid noisy micro-sculpting, random triangulation, and fragile thin details.
   - Static prop pivot convention: **ground-level center (`Y = 0` at base in glTF / `Z = 0` at base in Blender)**, meters, outward normals, applied transforms.

2. **Quiet Matte Painterly Surfaces**
   - Default environment roughness: `0.78–0.92` (stone, wood, matte iron, moss). Reserve lower roughness (`0.22–0.38`) strictly for crystal facets, glass, and calm shallow water.
   - Surface variation comes from **large, low-frequency tonal patches**, subtle cavity darkening, upward-facing moss caps, and sparse graphic wear lines (wood plank seams, selective bevel edge catches).
   - **Never bake directional shadows into base color maps.** Base color stays neutral and calm; Three.js supplies actual lighting, shadow maps, colored shadow fill, and atmospheric depth.
   - **No mandatory black ink outlines on environments. No harsh stepped cel-shading bands by default.**

3. **Soft Atmospheric Lighting & Colored Shadows**
   - Primary directional key light casts soft shadows (`PCFSoftShadowMap`); cool hemisphere fill ensures unlit faces read as slate-blue/indigo/olive rather than dead black.
   - Shadow tinting in the shared shader respects **actual shadow-map occlusion** (distinguishing real lit diffuse from occluded areas — never painting light into cast shadows).
   - Warm local light pools (amber camp lantern `#F3AF65`) contrast calmly against cool cave depth (`#252D3B`) and luminous teal crystal accents (`#41D4D1`).

4. **Gameplay Plane First**
   - Walkable flagstones stay muted with very low mortar contrast so actors, loot markers, and enemy telegraphs (`#EA665D`) read effortlessly in both bright and dark lighting scenarios, on 1080p desktop and 390×844 mobile screens.
   - Selective Fresnel rim highlights are reserved for **actors and interactables** (hero, enemies, chest, loot) — never plastered across background walls or floors.

---

## 2. Starting Biome Palette — Ruined Cave Camp (`palette_cave_v2.json`)

Exposed as a hot-swappable biome configuration (never hardcoded into meshes):

| Role | Hex (sRGB) | Usage |
|---|---:|---|
| Stone Base | `#777D87` | Primary boulders, pillars, ruined blocks, flagstones |
| Stone Recess / Cavity | `#414354` | Mortar crevices, base-contact depth, shadowed seams |
| Stone Highlight | `#A9A9AD` | Selective soft curvature/bevel edge catches |
| Moss | `#64764B` | Upward-facing stone caps & ruin ledges |
| Wood | `#76533E` | Chest planks, barrel staves, camp timber |
| Iron | `#525C70` | Chest bands, barrel hoops, lantern housing |
| Teal Crystal | `#41D4D1` | Rupture crystal clusters & shallow pool glow |
| Amber Light | `#F3AF65` | Camp lantern glass, warm local point light |
| Enemy Telegraph | `#EA665D` | Ground combat telegraphs (high visibility across all profiles) |
| Background / Mist | `#252D3B` | Scene backdrop & distance/height atmospheric falloff |

---

## 3. Shared Material Families (`material_families_v2.json`)

Every static asset assigns 1–2 named families rather than bespoke shaders:
- `stone_moss`: Broad matte slate stone with low-frequency cool/violet patch modulation, subtle cavity depth, soft curvature highlight, and world-upward moss blending. Used by `rock_moss_01`, `rock_moss_ai_01`, `rock_pillar_01`, `wall_ruin_01`, and `crystal_teal_01` base.
- `stone_ruin`: Muted low-contrast flagstone / dressed architectural stone with restrained seams and gentle base grounding. Used by `floor_stone_01` and dressed trims on `wall_ruin_01`.
- `wood_planks`: Warm desaturated timber planks with sparse graphic grain accents and soft edge warmth. Used by `chest_iron_01` and `barrel_wood_01`.
- `iron_dark`: Matte forged blue-grey iron (`metalness ~0.68`, `roughness ~0.46`) with subtle edge catch. Used by `chest_iron_01` bands, `barrel_wood_01` hoops, and `lantern_amber_01` frame.
- `crystal_teal`: Faceted translucent-feeling teal mineral (`roughness ~0.24`) with selective inner emissive mask and rim catch. Used by `crystal_teal_01`.
- `lantern_amber`: Warm glowing amber glass inset with controlled emissive luminance. Used by `lantern_amber_01`.

---

## 4. Style Profiles (`profiles_v2.json`)

All three profiles render the **exact same GLB geometry and textures** under identical lighting placement per scenario:
- **`pbr_baseline`** (Control): Unmodified `MeshStandardMaterial` PBR rendering.
- **`deaths_door`** (Primary Candidate & Default): Smooth soft lighting wrap, quiet matte palette, subtle cool slate shadows, restrained upward moss & soft edge catch, gentle atmospheric distance/height fog, zero environment outlines.
- **`hades_accent`** (Secondary Comparison): Stronger cool-indigo/plum shadow contrast, heightened warm/cool diffuse separation, crisper edge highlights, and boosted magical emissive/rim accents on the same geometry.

---

## 5. Canonical Measurements & Drop-In Replacement Contract

Every production GLB is governed by a machine-checked `measurements` contract in [manifest.json](manifest.json) and enforced by `python3 -m asset_pipeline verify-measurements` (backed by [validate_glb.py](blender/validate_glb.py)). Any future asset swap (new art pass, biome reskin, weapon redesign, or character model replacement) **must match these exact measurements, pivots, submesh names, and socket contracts** so it drops in with **zero collision drift (`0.000 m` parity with `combat_core`)**, zero floating/sinking, and zero runtime code edits.

### 5.1 Global Coordinate, Grid, & Scale Law
- **Export format & units:** glTF 2.0 `.glb`, **1 unit = 1.000 meter**, **Y-up** (`+X` right, `+Y` up, `+Z` forward), applied transforms, outward normals.
- **Map snap grid:** All dungeon maps (`web/maps/*.map.json`) snap to a **`2.0 m`** architectural grid. Standard wall thickness is **`0.8 m`** (`radius = 0.4 m`); wall height is **`2.4–3.2 m`** per map (`citadel_grounds`: `3.2 m`, `rupture_camp`: `3.0 m`, `sunken_vault`: `2.4 m`).
- **Three coordinate spaces:**
  1. `unit_normalized` — Architectural kit pieces authored in canonical unit space (`1.0` unit = 100% of map dimension) and scaled per-instance by `biomeKit.ts` to match `combat_core` `WallSegment` / `PillarDef` / doorway dimensions exactly.
  2. `world_meters` — Fixed-scale props & rigged actors authored directly in real-world meters with ground pivot `Y = 0.000 m`.
  3. `socket_local` — Standalone 1-draw-call weapons pre-baked into `handslot.r` / `handslot.l` bone-local space so Three.js attaches them at **identity transform `(0, 0, 0)`**.

### 5.2 Modular Biome Kit (`obsidian_citadel` — 8 Pieces)

| Asset ID | Space | Target Bounds (glTF X × Y × Z m) | Tolerance | Pivot Rule | Runtime Scale (`biomeKit.ts`) | Required Submeshes / Notes |
|---|---|---:|---:|---|---|---|
| `hades_pillar` | `unit_normalized` | `2.183 × 1.000 × 2.203` (nominal `R=1, H=1`) | ±12% | `ground_center_y0` (`Y=0`) | `(pillar.radius, pillar.height, pillar.radius)` | `stone`, `bronze` · Shaft `R≈0.95`, overhang `≤1.10` |
| `obsidian_wall_segment` | `unit_normalized` | `1.003 × 1.000 × 1.120` (nominal `1×1×1`) | ±10% | `ground_center_y0` (`Y=0`) | `(len + thickness, height, thickness)` | `stone`, `bronze` · Coping/plinth Z overhang `≤±0.06` |
| `obsidian_corner_column` | `unit_normalized` | `1.330 × 1.100 × 1.330` (nominal `1×1×1`) | ±12% | `ground_center_y0` (`Y=0`) | `(thickness, height, thickness)` | `stone`, `bronze` · Finial rises to `Y=1.10` |
| `obsidian_doorway_arch` | `unit_normalized` | `1.280 × 1.118 × 1.260` (nominal `1×1×1`) | ±12% | `ground_center_y0` (`Y=0`) | `(clearSpan, height, thickness)` | `stone`, `bronze` · Clear opening `X∈[-0.45,+0.45]`, lintel `Y≥0.93` |
| `obsidian_brazier` | `world_meters` | `0.920 × 1.000 × 0.920` | ±10% | `ground_center_y0` (`Y=0`) | `(1, 1, 1)` | 1 draw call · Bowl rim `Y=0.97–1.00 m` (flame at `Y=1.08 m`, light `Y=1.65 m`) |
| `obsidian_chest_base` | `world_meters` | `1.100 × 0.440 × 0.655` | ±8% | `ground_center_y0` (`Y=0`) | `(1, 1, 1)` | 1 draw call · Top lip `Y=0.440 m`, rear edge `Z=-0.300 m` |
| `obsidian_chest_lid` | `world_meters` | `1.100 × 0.240 × 0.670` | ±8% | `rear_hinge_0_0_0` | `(1, 1, 1)` | 1 draw call · Pivot at rear hinge `(0,0,0)` mounted at `(0, 0.44, -0.30)`, extends `+Z` to `+0.64 m` |
| `obsidian_rubble_scatter` | `world_meters` | `0.973 × 0.279 × 0.602` | ±15% | `ground_center_y0` (`Y≈0`) | Uniform `0.85–1.15×` | 1 draw call · Non-blocking corner scatter (`H ≤ 0.35 m`) |

### 5.3 Dynamic Runtime Weapons (`weapon_glb` — 10 Pieces, 1 Draw Call Each)

All runtime weapons must have **`primitives_count = 1`** (single atlas PBR material) and vertices pre-baked into the target hand socket frame (`grip = (0, 0, 0)`):

| Asset ID | Socket | Target Bounds (glTF X × Y × Z m) | Tolerance | Key Extents (Socket-Local) |
|---|---|---:|---:|---|
| `weapon_charter_sword` | `handslot.r` | `0.436 × 1.932 × 0.102` | ±10% | Pommel `Y=-0.324 m` → Tip `Y=+1.607 m` |
| `weapon_crimson_runeblade` | `handslot.r` | `0.465 × 2.088 × 0.104` | ±10% | Pommel `Y=-0.332 m` → Tip `Y=+1.756 m` |
| `weapon_belfry_greatsword` | `handslot.r` | `0.690 × 2.414 × 0.108` | ±10% | Pommel `Y=-0.346 m` → Tip `Y=+2.068 m` |
| `weapon_shortbow` | `handslot.l` | `0.056 × 0.256 × 1.247` | ±10% | Limb span `Z∈[-0.623, +0.623] m` |
| `weapon_huntress_bow` | `handslot.l` | `0.057 × 0.261 × 1.438` | ±10% | Limb span `Z∈[-0.719, +0.719] m` |
| `weapon_belfry_warbow` | `handslot.l` | `0.058 × 0.266 × 1.664` | ±10% | Limb span `Z∈[-0.832, +0.832] m` |
| `weapon_huntress_arrow` | `handslot.r` | `0.065 × 0.855 × 0.064` | ±10% | Nock `Y=0.000 m` → Tip `Y=+0.855 m` |
| `weapon_lampwood_staff` | `handslot.r` | `0.156 × 1.913 × 0.156` | ±10% | Butt `Y=-0.880 m` → Crown `Y=+1.033 m` |
| `weapon_arcane_staff` | `handslot.r` | `0.159 × 1.958 × 0.159` | ±10% | Butt `Y=-0.898 m` → Crown `Y=+1.061 m` |
| `weapon_belfry_staff` | `handslot.r` | `0.304 × 2.011 × 0.309` | ±10% | Butt `Y=-0.915 m` → Crown `Y=+1.096 m` |

### 5.4 Rigged Humanoid Characters (3 Heroes + 4 Rupture Revenant Enemies)

All characters share one landmark-aligned humanoid rig with boot soles at **`Y = 0.000 m ± 0.02 m`**, centered on `X = 0`, required socket nodes (`handslot.r`, `handslot.l`), and required core clips (`Idle`, `Running_A`, `1H_Melee_Attack_Slice_Horizontal`, `Dodge_Forward`, `Hit_A`, `Death_A`). Body height is enforced strictly at **±3%** on the skinned body mesh:

| Asset ID | Runtime File | Body Height (m) | A-Pose Body Bounds (X × Y × Z m) | `combat_core` Push R / Hurtbox (R, H) | Runtime Scale (`gltfActors.ts`) |
|---|---|---:|---:|---:|---|
| `char_swordmaster_ai` | `knight_heroic.glb` | `2.060` | `1.344 × 2.060 × 0.701` | `R=0.35 m` / `(0.45, 1.80 m)` | `1.14 × actorScale` |
| `char_ranger_ai` | `ranger_heroic.glb` | `2.040` | `1.181 × 2.040 × 0.629` | `R=0.35 m` / `(0.45, 1.80 m)` | `1.14 × actorScale` |
| `char_mage_ai` | `mage_heroic.glb` | `2.060` | `1.222 × 2.060 × 0.665` | `R=0.35 m` / `(0.45, 1.80 m)` | `1.14 × actorScale` |
| `enemy_ash_stalker_ai` | `skeleton_minion_heroic.glb` | `1.980` | `1.228 × 1.980 × 0.515` | `R=0.35 m` / `(0.45, 1.80 m)` | `1.14 × actorScale` |
| `enemy_ironclad_bulwark_ai` | `skeleton_warrior_heroic.glb` | `2.180` | `1.417 × 2.180 × 0.698` | `R=0.508 m` / `(0.653, 2.61 m)` | `0.90 × actorScale (1.45)` |
| `enemy_lantern_acolyte_ai` | `skeleton_mage_heroic.glb` | `2.100` | `1.181 × 2.100 × 0.610` | `R=0.35 m` / `(0.45, 1.80 m)` | `1.04 × actorScale` |
| `enemy_greatbell_warden_ai` | `barbarian_heroic.glb` | `2.380` | `1.342 × 2.380 × 0.568` | `R=0.595 m` / `(0.765, 3.06 m)` | `0.86 × actorScale (1.70)` |

### 5.5 Drop-In Asset Replacement Gate
Before committing any replacement GLB (whether procedural, AI-reconstructed, or hand-sculpted), run:
```bash
python3 -m asset_pipeline verify-measurements
```
Exit code `0` confirms all 25 production GLBs satisfy their exact dimension, pivot, draw-call, submesh, socket, and rig contracts.
