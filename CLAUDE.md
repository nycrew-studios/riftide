# CLAUDE.md — Riftide Repository Guide

See [AGENTS.md](AGENTS.md) for the core engineering principles (deterministic `combat_core` C++20 WASM sim, single-source `web/maps/*.map.json`, path-scoped verification via `make test-changed`, headless Vitest + Playwright across `1920x1080`, `1280x720`, and `844x390 ?touch=1` only when those areas are touched, and modular files `<600` lines).

**Communication:** write to the user in ASD-STE100 Simplified Technical English. The rules are in [AGENTS.md](AGENTS.md) § Communication. **Split work:** test all the tasks together once at the end (AGENTS.md principle 10).

## Path-Scoped Testing & Impact Map

- **Only Test What Was Touched:** Consult [docs/test-impact-map.md](docs/test-impact-map.md) and run `make test-plan` / `make test-changed` (`cd web && npm run test:changed`, backed by [web/tools/test_impact.ts](web/tools/test_impact.ts) and shared with [.github/workflows/ci.yml](.github/workflows/ci.yml)).
- **Zero Wasted Builds:** Pure documentation changes run `0` builds and `0` tests; GDD edits run only `check-gdd` + `tests/gdd.spec.ts`; C++ `netcode`, `combat_core` WASM, asset measurement validation, and 3-viewport Playwright visual tests run **only** when files in their dependency graph are modified.

## Spec-Driven Development

- **Spec first:** Gameplay interactions, player-visible tunables, feedback loops (anim/SFX/VFX/HUD), and cross-stack features start as a spec in [docs/specs/](docs/specs/README.md) from [TEMPLATE.md](docs/specs/TEMPLATE.md), reviewed as a docs-only PR (0 builds, 0 tests) before code.
- **Suggest a spec by default:** For any other non-trivial request, suggest to define the spec with the person first: define, check it against the code, finalize, then implement. The person can skip it, and small changes and exploratory or research work skip it. See [AGENTS.md](AGENTS.md) § "Default workflow: spec first".
- **Feel backlog:** [docs/gameplay-feel-review.md](docs/gameplay-feel-review.md) is the prioritised list of feel gaps that specs are drawn from.

## Canonical Game Design Document (GDD) & Change History

- **Authoritative GDD:** Always consult [docs/gdd.md](docs/gdd.md) (viewer built locally to docs/gdd.html) as the canonical design source of truth before implementing or modifying classes, combat kits, gear/perks, durability, insurance, market/economy, Hideout stations, quests, raid pacing, or progression.
- **Mandatory Change Log (`Before / After / Why`):** Whenever [docs/gdd.md](docs/gdd.md) changes, you **must** add one new file in [docs/gdd-changes/](docs/gdd-changes/), named `YYYY-MM-DD-<slug>.md`, with explicit **Before**, **After**, and **Why** sections so design rationale is never lost. Do not edit an existing entry or [docs/gdd-changes.md](docs/gdd-changes.md) to add one.
- **Build the HTML Viewer:** `docs/gdd.html` is generated and not committed. Run `make gdd` (`cd web && npm run build-gdd`) to write it locally. `cd web && npm run check-gdd` validates the sources and entry files.

## Visual Reference & Asset Mood Board

- **Canonical Mood Board:** [asset_pipeline/riftide_asset_moodboard.html](asset_pipeline/riftide_asset_moodboard.html) is the single-page visual reference where we check the full asset mood board (playable heroes, Rupture Revenant foes, 1-draw-call runtime weapons, modular biome kits, and in-engine assembly keyframes). Update it whenever major character, weapon, or biome kit assets are added or revised.
- **Style Bible:** Paired with [asset_pipeline/style_bible.md](asset_pipeline/style_bible.md) for palette, lighting, roughness, and silhouette rules.
- **Reproducible Pipeline:** Every character, enemy, weapon, and biome prop is declared in [asset_pipeline/manifest.json](asset_pipeline/manifest.json) and built via `python3 -m asset_pipeline run --only <asset_id>`.
