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
