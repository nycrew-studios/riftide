# SPEC-0035 — Dungeon art at raid scale

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Riftide art |
| Reviewers | Game design |
| Created | 2026-12-12 |
| GDD sections | §1, §3 |
| Tracking | Local art review |

## 1. Problem

The default Citadel floor repeats a high-contrast crop every 2 m. The dark hero and enemies lose most surface detail. The fire lacks detail at the base.

## 2. References

Use the [mood board](../../asset_pipeline/riftide_asset_moodboard.html) for silhouettes and the [style bible](../../asset_pipeline/style_bible.md) for materials.
Keep the contrast of warm light against cool shadows. Keep the floor quiet around combat cues.

## 3. Player-facing behaviour

Preserve the original Torch-Ink art style. Keep the painted obsidian stones, the palette, amber light, ink outlines and silhouettes.
Use the full stone texture across adjacent tiles. Keep fire in the existing bowls.
Keep the same fog, visibility rules, prompts and animation timing for all players.

## 4. Rules and tunables

No simulation changes, events or new controls. Use the existing models and map data.

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Arrival | Existing idle | Existing ambience | Painted obsidian and warm fire | Existing brief | Unchanged |
| Combat | Existing clips | Existing combat audio | Keep actors distinct from the floor | Existing cues | Unchanged |
| Exit or interruption | Existing transitions | Existing cues | Release room materials with the map | Existing results | Unchanged |

## 6. Acceptance criteria

1. **AC-1** — At the South Gatehouse and Grand Contested Hall, floor joints cross tile boundaries without a repeated 2 m pattern. Inspect `web/tools/qa_shots.mjs` captures.
2. **AC-2** — At raid scale, the hero, enemies, fire and chest stand apart from the floor. Inspect `web/tests/visual.spec.ts` raid and impact captures.
3. **AC-3** — In the Citadel hall, keep at most 50 draw calls and 150,000 triangles. Check `web/tests/visual.spec.ts` and `web/tools/qa_shots.mjs`.
4. **AC-4** — Each library model contains one primitive and an embedded painted material. Check the bounds with `verify-measurements` and the GLBs with `asset_pipeline/library/preview.mjs`.
5. **AC-5** — The Obsidian course uses the original stone painting. Inspect the repeated stone, wall and hatch in the library viewer.
6. **AC-6** — Walls show staggered horizontal courses. Floors retain their interlocking pattern. Inspect the South Gatehouse and long walls with `web/tools/qa_shots.mjs`.
7. **AC-7** — Fire fades behind the existing sight mask. Inspect the corners of the Grand Contested Hall and the visible Gatehouse braziers with `web/tools/qa_shots.mjs`.

## 7. Test plan

Use the web-visual-ui plan and the client trace.

1. Capture the gatehouse and hall with the same camera before and after the change.
2. Inspect the raid at 1920×1080, 1280×720 and 844×390 with touch controls.
3. Compare the render counts and inspect the hidden areas.

## 8. Scope and open questions

Exclude new motifs, palette changes, map edits, collision, progression and HUD changes. The art owner decides the final visual rating.

## 9. Changelog

- 2026-12-12 — Record the first visual review.
- 2026-12-12 — Preserve the current art style at the owner's request.
- 2026-12-12 — Use the supplied painted stone reference for a separate library of modular assets.
