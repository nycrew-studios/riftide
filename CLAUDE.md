# CLAUDE.md — Riftide Repository Guide

See [AGENTS.md](AGENTS.md) for the core engineering principles (deterministic `combat_core` C++20 WASM sim, single-source `web/maps/*.map.json`, headless Vitest + Playwright verification across `1920x1080`, `1280x720`, and `844x390 ?touch=1`, and modular files `<600` lines).

## Canonical Game Design Document (GDD) & Change History

- **Authoritative GDD:** Always consult [docs/gdd.md](docs/gdd.md) (rendered to [docs/gdd.html](docs/gdd.html)) as the canonical design source of truth before implementing or modifying classes, combat kits, gear/perks, durability, insurance, market/economy, Hideout stations, quests, raid pacing, or progression.
- **Mandatory Change Log (`Before / After / Why`):** Whenever [docs/gdd.md](docs/gdd.md) changes, you **must** log a dated entry in [docs/gdd-changes.md](docs/gdd-changes.md) with explicit **Before**, **After**, and **Why** sections so design rationale is never lost.
- **Keep HTML Synchronized:** After any edit to [docs/gdd.md](docs/gdd.md) or [docs/gdd-changes.md](docs/gdd-changes.md), run `make gdd` (`cd web && npm run build-gdd`) to rebuild [docs/gdd.html](docs/gdd.html) (verified automatically by `cd web && npm run check-gdd` and `web/tests/gdd.spec.ts`).

## Visual Reference & Asset Mood Board

- **Canonical Mood Board:** [asset_pipeline/riftide_asset_moodboard.html](asset_pipeline/riftide_asset_moodboard.html) is the single-page visual reference where we check the full asset mood board (playable heroes, Rupture Revenant foes, 1-draw-call runtime weapons, modular biome kits, and in-engine assembly keyframes). Update it whenever major character, weapon, or biome kit assets are added or revised.
- **Style Bible:** Paired with [asset_pipeline/style_bible.md](asset_pipeline/style_bible.md) for palette, lighting, roughness, and silhouette rules.
- **Reproducible Pipeline:** Every character, enemy, weapon, and biome prop is declared in [asset_pipeline/manifest.json](asset_pipeline/manifest.json) and built via `python3 -m asset_pipeline run --only <asset_id>`.
