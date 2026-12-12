# Repository Instructions

This repository holds the top-down low-poly 3D cross-platform version of Riftide (**TypeScript + Vite + Three.js + `combat_core` C++20 WASM**).

## Core Principles

1. **Deterministic sim is law:** All gameplay rules (movement, collision, hitboxes, stamina, guard, poise, stagger, loot, extraction, line-of-sight) live in `combat_core/` (compiled to WASM with `-ffp-contract=off -fno-fast-math -fno-exceptions`). Never duplicate combat rules in TypeScript.
2. **Single source of truth per map (use Map Studio):** Every dungeon map is authored once in `web/maps/*.map.json` on the `2.0m` snap grid with semantic region color spacing (`zoneType` / `zoneColor`) and compiled into both `combat_core` `ArenaDef` JSON (`WallSegment` + `PillarDef`) and Three.js `InstancedMesh` visual manifests. Use **Riftide Map Studio** (`cd web && npm run dev:editor`, documented in [docs/map-studio.md](docs/map-studio.md)) whenever creating or editing maps so grid snapping, doorways, clearances, and 3D previews stay verified.
3. **One canonical low-poly rig & dynamic weapons:** All classes (**Swordmaster** wielding a heavy two-handed longsword with no blocking, **Ranger**, **Mage**) and enemies share landmark-aligned humanoid rigs with dynamic 1-draw-call weapon GLBs (`handslot.r` / `handslot.l`). Animations are tick-locked to `combat_core` move frames with 4-phase combat curves (anticipation -> snap -> hitstop -> recovery).
4. **Path-scoped verification only (never test untouched areas, no desktop popups):** Only build and run tests for the specific area(s) touched by your changes per [docs/test-impact-map.md](docs/test-impact-map.md) via `make test-plan` and `make test-changed` (`cd web && npm run test:changed`, powered by [web/tools/test_impact.ts](web/tools/test_impact.ts) and mirrored in [.github/workflows/ci.yml](.github/workflows/ci.yml)). Pure non-GDD documentation edits run zero builds and zero tests; GDD edits run only `check-gdd` + `gdd.spec.ts`; headless Playwright visual QA across `1920x1080`, `1280x720`, and `844x390` (`?touch=1` mobile landscape) runs **only** when visual rendering, UI/HUD/CSS, or entry HTML files are touched.
5. **Prove every touched gate before finishing:** Never report an applicable check from `make test-plan` as passing unless you ran it and saw exit code 0, and visually inspect generated Playwright screenshots whenever visual/UI areas were touched.
6. **Keep files modular:** Avoid monolithic files (>600 lines); split world, actors, sim bridge, feedback, audio, and UI cleanly.
7. **Visual Style Bible & Mood Board:** Check and keep [asset_pipeline/riftide_asset_moodboard.html](asset_pipeline/riftide_asset_moodboard.html) as the canonical single-page visual mood board for all heroes, enemies, weapons, and modular biome kits, paired with [asset_pipeline/style_bible.md](asset_pipeline/style_bible.md) and reproduced from [asset_pipeline/manifest.json](asset_pipeline/manifest.json).
8. **Canonical Game Design Document (GDD) & Change Ledger:** Always reference and follow [docs/gdd.md](docs/gdd.md) (and its generated HTML viewer [docs/gdd.html](docs/gdd.html)) as the canonical design specification for classes (`1 Class = 1 Hero`, shared stash), fixed MOBA ability kits (no skill trees), unified 4-slot universal armor + class-unique 3D weapons, 5 rarity tiers & deterministic perks, Tarkov-style durability decay, pure unextracted insurance, Player Market, Sanctuary Hideout, `15–20m` / `21–30` player Solos & Trios raids, and voluntary prestige. Any modification to [docs/gdd.md](docs/gdd.md) **must** record a dated **Before / After / Why** entry in [docs/gdd-changes.md](docs/gdd-changes.md) and regenerate [docs/gdd.html](docs/gdd.html) via `make gdd` (`cd web && npm run build-gdd`).
9. **Spec before build (required for these changes):** New player interactions, player-visible rule or tunable changes, new HUD/feedback loops, and any change spanning sim + client + server start as a spec in [docs/specs/](docs/specs/README.md) (copy [TEMPLATE.md](docs/specs/TEMPLATE.md)). A spec lists sim tunables with bounds, a feel matrix (animation / SFX / VFX / HUD / camera per phase, no empty cells), and testable acceptance criteria that name their tests. Implementation PRs cite `SPEC-NNNN AC-n`; if behaviour must change mid-build, edit the spec first. For all other non-trivial work, spec first is the suggested default; see "Default workflow: spec first" below.
10. **Test split work together, once:** When work is split into several tasks, slices or threads, run one combined test pass at the end, not a full pass per task. If one task will take much longer, run the cheap tests for the finished tasks while it continues. Then run the combined pass when the last task is done. Heavy suites (full `make test-changed`, `ctest`, WASM builds, Playwright) run on the linked "mini" machine when it is available.

## Default workflow: spec first (suggested, not enforced)

When a person asks an agent to build or change something, the agent suggests to define a spec first. Then the person and the agent build it together. This is the default for every person on the team and for every agent (Claude Code, Codex, Gemini and others).

1. **Suggest the spec.** At the start of a non-trivial task, propose a spec in 1 or 2 sentences. Say why: what the spec will make clear. Then continue as the person decides.
2. **Define it together.** Copy [docs/specs/TEMPLATE.md](docs/specs/TEMPLATE.md). Ask the person about behaviour, tunables, the feel matrix and edge cases. Do not guess answers to design questions. Write each open question in §8 with an owner.
3. **Check it against the code before you finalize it.** Read the code and data that the spec names. Confirm that the files, tunables, events, clips and sounds exist, or list them as new work. Confirm that each acceptance criterion (AC) can be tested, and name the test. If a behaviour is not clear, pin today's behaviour with a test marked `TODO(SPEC-NNNN)` or make a small throwaway prototype. Report what you found to the person.
4. **Finalize it.** Open a docs-only PR (0 builds, 0 tests). The spec is ready when §6 has testable ACs and §8 has no blocking questions. Update the GDD in the same PR if the design changes.
5. **Implement it.** Build from the accepted spec, cite `SPEC-NNNN AC-n` in each PR, and edit the spec first if the behaviour must change.

**Deliver an accepted spec** with the `spec-delivery` skill in [.claude/skills/spec-delivery/](.claude/skills/spec-delivery/SKILL.md). It finds the real state of each AC, splits the work into slices with a model per slice, runs one combined test pass, and opens PRs with AC tables. Claude Code loads it automatically. Other agents can read its `SKILL.md` and follow it.

**Skip the spec when the person wants to.** The person decides. Skip it without discussion for:
- small or local changes: bug fixes that restore specified behaviour, refactors, copy or asset swaps, tuning inside a spec's bounds, tooling and test-only work;
- exploratory, research or prototype work, where the goal is to learn what the spec should say;
- any task where the person says to start implementing now.

When you skip it, do not ask again during that task. If exploratory work becomes a real feature, suggest to write the spec from what was learned before it goes to `main`.

## Communication: Simplified Technical English (ASD-STE100)

Write every message, report, PR body, commit message and question to the user in ASD-STE100 Simplified Technical English. Code, commands, file paths and identifiers stay as they are.

- Use short sentences: 20 words maximum for an instruction, 25 words maximum for a description.
- Put one instruction or one fact in each sentence.
- Use the active voice. Write instructions in the imperative ("Run the tests.", not "The tests should be run.").
- Use simple, common words. Use one word for one meaning, and use the same word each time for the same thing.
- Do not use idioms, slang, metaphors or phrasal verbs ("set up" → "configure", "find out" → "find").
- Use "a", "an" and "the" where English needs them. Do not use telegraphic style.
- Use numbered steps for procedures and a vertical list for three or more items.
- Put the result or the decision first. Then give the reason.
- Use exact numbers and units ("3 runs", "40 s"), not vague words ("several", "a while").
