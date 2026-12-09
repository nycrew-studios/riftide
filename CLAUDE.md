# CLAUDE.md — Riftide Repository Guide

See [AGENTS.md](AGENTS.md) for the core engineering principles (deterministic `combat_core` C++20 WASM sim, single-source `web/maps/*.map.json`, headless Vitest + Playwright verification across `1920x1080`, `1280x720`, and `844x390 ?touch=1`, and modular files `<600` lines).

## Visual Reference & Asset Mood Board

- **Canonical Mood Board:** [asset_pipeline/riftide_asset_moodboard.html](asset_pipeline/riftide_asset_moodboard.html) is the single-page visual reference where we check the full asset mood board (playable heroes, Rupture Revenant foes, 1-draw-call runtime weapons, modular biome kits, and in-engine assembly keyframes). Update it whenever major character, weapon, or biome kit assets are added or revised.
- **Style Bible:** Paired with [asset_pipeline/style_bible.md](asset_pipeline/style_bible.md) for palette, lighting, roughness, and silhouette rules.
- **Reproducible Pipeline:** Every character, enemy, weapon, and biome prop is declared in [asset_pipeline/manifest.json](asset_pipeline/manifest.json) and built via `python3 -m asset_pipeline run --only <asset_id>`.
