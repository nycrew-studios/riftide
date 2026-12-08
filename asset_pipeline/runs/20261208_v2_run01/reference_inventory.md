# Reference Inventory — Run `20261208_v2_run01`

Visual analysis status: **PERFORMED** (all 21 images directly inspected via image reader; no features inferred from filenames).  
Policy compliance: All user-supplied folders and filenames were preserved in-place without moving, renaming, or modifying any file. No copyrighted game screenshot is used as an image-to-3D or model-training input.

---

## 1. Primary Visual Reference — `asset_pipeline/references/mood/deaths-door/` (8 images)

Actual on-disk spelling: `deaths-door/` (8 × `1920×1080` JPEG gameplay screenshots, provenance: user-supplied Steam gallery frames of *Death's Door*).

| Relative Path | Dimensions | Size | Scene Type | Observed Visual Characteristics |
|---|---:|---:|---|---|
| `asset_pipeline/references/mood/deaths-door/ss_06150beb6e67c430158f55a5be16cf7a3822e1fa.1920x1080.jpg` | 1920×1080 | 378 KB | Exterior stone bridge & water combat | Calm muted olive-grey stone flagstones with very low seam contrast; thick beveled wall blocks with soft edge rounding; dark silhouette player character with glowing pink sword slash + violet spell caster pop instantaneously; calm matte-sage water with soft diffused reflections and zero noisy ripples; zero black ink outlines on stonework. |
| `asset_pipeline/references/mood/deaths-door/ss_5052e94b4c36c5cdd39de4aa11bbc60af55cb3d7.1920x1080.jpg` | 1920×1080 | 422 KB | Ruined stonework courtyard & boss encounter | Modular stacked ruin walls made of chunky rectangular blocks with occasional notched/cracked seams; generous soft bevels catch light cleanly; drifting soft pale fog over floor and water edge; high-contrast glowing magenta mace and doorway beacon immediately draw focus against quiet mid-value stone. |
| `asset_pipeline/references/mood/deaths-door/ss_65e1e8a0dbc3a8c6f8c46efb82db532b5baf1047.1920x1080.jpg` | 1920×1080 | 434 KB | Stylized hub exterior & wooden dock props | Broad matte gradients across ground and wall faces; chunky wooden planks on bridge and crates with minimal sparse grain lines; blue-slate shaded wall faces vs warm cream sunlit plaster; soft ambient contact shadows anchoring every crate, rock, and fence post; glowing pale-cyan neon emblem reads cleanly without harsh bloom. |
| `asset_pipeline/references/mood/deaths-door/ss_83e57d823ecb8559cd3c70cef500b33d4b841787.1920x1080.jpg` | 1920×1080 | 343 KB | Mossy forest camp & warm firelight | Textbook upward-facing moss caps sitting softly on chunky stone blocks; warm amber campfire pool softly illuminating matte ground and dark character cloak; sculptural simplified tree trunk and foliage blobs; calm value hierarchy keeps NPC and player effortlessly readable in dim atmosphere. |
| `asset_pipeline/references/mood/deaths-door/ss_931b380e6a36debc084ff61e890ba126ff5157cb.1920x1080.jpg` | 1920×1080 | 372 KB | Boss arena platform over calm water | Crisp square flagstone grid with subtle weathered tonal patches and quiet mortar lines; twin warm flickering braziers framing corners; clear gameplay telegraph/explosion VFX reading strongly against restrained floor value; soft directional shadows cast cleanly without harsh black crush. |
| `asset_pipeline/references/mood/deaths-door/ss_adca43bf058172c358202d6cba1d8671fcd155cf.1920x1080.jpg` | 1920×1080 | 355 KB | Cave/crypt rocks, wooden coffins & flagstones | **Key reference for our cave biome:** sculptural faceted boulders with broad calm faces, soft bevels, cool teal-grey shadows, and muted slate tops; chunky wooden coffins with sparse hand-painted wood cracks and rope bands; irregular light stone stepping stones over muted olive-grey dirt; tiny glowing ground flowers and red glowing player blade pop cleanly. |
| `asset_pipeline/references/mood/deaths-door/ss_dd9b5a2e40d3d512d1c978a5dfda5999c458a517.1920x1080.jpg` | 1920×1080 | 473 KB | Bright warm-lit stone terrace & iron gate | Demonstrates bright/daylight readability: warm cream/rose stone lighting paired with cool plum/mauve shadowed undersides (never muddy grey or black); clean silhouette wrought-iron gate; warm brazier flames and crisp player silhouette remain high-contrast even in bright daylight lighting. |
| `asset_pipeline/references/mood/deaths-door/ss_e3daf6b07bb732c199d6be1088bda90f6527dd84.1920x1080.jpg` | 1920×1080 | 355 KB | Dim interior hall with specular floor & red bow glow | Shows restrained interior contrast: dim warm-slate lighting, subtle specular sheen on polished floor, soft directional shadows, glowing keyhole accent, and vibrant crimson bow silhouette providing instant combat focal clarity in dark environments. |

### Key Takeaways from Death's Door (Primary Direction)
- **Silhouette & Geometry:** Economical sculptural forms with broad planar faces and soft bevels. Chunky stacked stone blocks, faceted boulders with 5–8 primary faces, thick wooden planks. Zero micro-displacement or noisy high-frequency sculpting.
- **Surfaces:** Mostly matte (`roughness 0.78–0.92`) with large, calm tonal patches, subtle cavity darkening, upward-facing moss patches, and sparse graphic lines on wood/stone. No photographic grit, no ubiquitous black ink outlines, no harsh stepped cel bands.
- **Light & Shadow:** Soft directional key light + cool/tinted atmospheric fill so shadows hold slate-blue, sage, or plum color rather than black. Grounded contact shadows everywhere. Local warm fire/lantern light pools and cool atmospheric edge haze.
- **Gameplay Visibility:** Walkable floors stay quiet and mid-valued with low-contrast seams so actors, attacks, and glowing loot/interactables command immediate attention at 80–150 px gameplay scale.

---

## 2. Secondary Reference (Color, Shadows & Magic Accents) — `asset_pipeline/references/mood/hades/` (4 images)

Actual on-disk spelling: `hades/` (4 × `1920×1080` JPEG gameplay screenshots, provenance: user-supplied *Hades II* press/gallery screenshots).

| Relative Path | Dimensions | Size | Scene Type | Observed Visual Characteristics |
|---|---:|---:|---|---|
| `asset_pipeline/references/mood/hades/hades2_apr30_09.jpg` | 1920×1080 | 391 KB | Twilight combat arena with spell circles | Luminous cyan/violet magic rings and bold crimson impacts popping strongly against muted brown-violet terrain; strong ink outlines & hand-painted 2D style (explicitly NOT copied as default for Riftide's 3D world, used only for accent contrast inspiration). |
| `asset_pipeline/references/mood/hades/hades2_apr30_10.jpg` | 1920×1080 | 307 KB | Dark deck/chamber with emerald doorway & warm fire | Rich cool slate-teal shadow mass contrasted against vivid emerald portal glow and bright amber-gold fireballs; readable barrels/crates with painted wood highlights. |
| `asset_pipeline/references/mood/hades/hades2_apr30_11.jpg` | 1920×1080 | 261 KB | Deep indigo town street & warm torch | Dramatic cool cobalt-indigo shadow wash across cobblestones balanced by a single warm amber torch and bright cyan spell burst. Useful reference for the `hades_accent` comparison profile's stronger cool/warm shadow split. |
| `asset_pipeline/references/mood/hades/hades2_dec22_01.jpg` | 1920×1080 | 309 KB | Erebus nocturnal forest & glowing teal crystals | Deep violet-indigo forest floor with subtle glowing teal stones/crystals and sharp magenta/cyan weapon arcs. Inspires selective teal crystal emissives and optional `hades_accent` shadow hue shift. |

### Key Takeaways from Hades II (Secondary Accent Reference Only)
- Adopt selective cool-indigo/plum shadow contrast and crisp luminous magical accents (teal crystals, amber lanterns, combat telegraphs) for the `hades_accent` comparison profile and subtle spell/emissive pop.
- Do **not** mandate hand-painted 2D ink outlines or heavy black cel-shaded shadow crush on 3D environments.

---

## 3. Gameplay Readability & Layout Reference — `asset_pipeline/references/mood/vaulbreakers/` (9 images)

Actual on-disk spelling: `vaulbreakers/` (9 × `1920×1080` JPEG gameplay screenshots, provenance: user-supplied *Vaultbreakers* Steam gallery frames; original folder spelling preserved).

| Relative Path | Dimensions | Size | Scene Type | Observed Gameplay / Layout Characteristics |
|---|---:|---:|---|---|
| `asset_pipeline/references/mood/vaulbreakers/ss_4b2c72bf280deac495010ef2ed303d58ace396f6.1920x1080.jpg` | 1920×1080 | 443 KB | Enclosed cave combat arena | Wide ~10–14 m central fight space surrounded by rocky walls, glowing interactable barrels/chests along perimeter, bright crisp linear telegraphs and AOE gas reading clearly over dark dirt floor. |
| `asset_pipeline/references/mood/vaulbreakers/ss_4d04004ea1bb3446f57c8020d8dbad482c686987.1920x1080.jpg` | 1920×1080 | 648 KB | Outdoor forest encounter | Clear actor proportions (~1.8 m humanoid height relative to boulders/trees), distinct silhouette separation between enemies and cover foliage. |
| `asset_pipeline/references/mood/vaulbreakers/ss_52e3cd85743b207b45c7cf7bd842c496ec56b0bf.1920x1080.jpg` | 1920×1080 | 634 KB | Multi-actor ruin plaza skirmish | Multiple squads fighting around a central warm brazier landmark; barrel/chest clusters tucked cleanly at arena edges so central combat plane stays unobstructed. |
| `asset_pipeline/references/mood/vaulbreakers/ss_786ac180c6914753956c4d80ba0ff688f9c44966.1920x1080.jpg` | 1920×1080 | 545 KB | Hub courtyard with central crystal landmark | Strong cool cyan crystal centerpiece contrasted with warm campfires at perimeter; wide stone walkways guiding movement between interactive zones. |
| `asset_pipeline/references/mood/vaulbreakers/ss_aaca7c3ed735fabc12cc228ba0bfd48c62566698.1920x1080.jpg` | 1920×1080 | 326 KB | Boss encounter inside circular stone room | Circular combat clearing framed by stone ruins; strong teal/cyan magic contrast against shadowed stone floor. |
| `asset_pipeline/references/mood/vaulbreakers/ss_abd94c45c96fc525532601520fb3a36dfa12dbd7.1920x1080.jpg` | 1920×1080 | 484 KB | Loot/inventory modal over dungeon floor | Shows extraction-RPG chest interaction context and equipment icon clarity. |
| `asset_pipeline/references/mood/vaulbreakers/ss_b29ee3a06cd9edebcac2085255ef85a2f8ceb82a.1920x1080.jpg` | 1920×1080 | 415 KB | Camp hub upgrade UI over stone terrace | Shows warm lantern/table camp nook nestled beside flagstone path. |
| `asset_pipeline/references/mood/vaulbreakers/ss_c5f8b7d13d24aeed66a31ffbebfd03e8a82ffd72.1920x1080.jpg` | 1920×1080 | 339 KB | Narrow cavern passage with glowing spiders | Demonstrates readable path width, glowing enemy accents in dim cave corridor, and clear rocky wall framing. |
| `asset_pipeline/references/mood/vaulbreakers/ss_e9bb13a888d73710dd73b28695164ffb89d8f736.1920x1080.jpg` | 1920×1080 | 396 KB | Hazard zone with barricades & electrical beams | Clear obstacle silhouettes (timber barricade, crystal/stone blocks) and unmistakable combat hazard VFX. |

### Key Takeaways from Vaultbreakers (Gameplay & Layout Only)
- Keep a generous open ~10 × 10 m central combat clearing inside the ~22 × 18 m test room.
- Anchor visual landmarks at opposite perimeter pockets (warm amber lantern/chest/barrel camp vs cool teal crystal pool) and keep perimeter props tucked cleanly outside the combat lane.
- Size actors and props consistently in meters (`player ~1.75 m tall`, `chest 1.1×0.65×0.75 m`, `barrel 0.65×0.65×0.9 m`) so interactables read instantly at top-down extraction camera distance.

---

## 4. Existing In-Repo Baseline Reference

- `web/qa-screenshots/compare-chiaroscuro-hall-1920x1080.png` (`1920×1080` PNG, visually inspected): Current Riftide Citadel Grounds build. Exhibits high-contrast dark/grey alternating floor tiles, very dark flat wall tops, and untextured faceted pillars. Establishes why v2.0 prioritizes quiet low-contrast flagstones, soft sculptural stonework, cool colored shadows, and a shared stylized shader system.
