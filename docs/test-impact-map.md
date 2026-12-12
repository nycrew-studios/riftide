# Riftide — Code Impact & Path-Scoped Test Map

> **Core Rule:** Never compile or run test suites for areas untouched by a change. Both local verification (`make test-changed` / `cd web && npm run test:changed`) and GitHub Actions CI ([.github/workflows/ci.yml](../.github/workflows/ci.yml)) resolve changed paths through one single source of truth: [web/tools/test_impact.ts](../web/tools/test_impact.ts).

---

## 1. Dependency Architecture ("What Touches What")

```mermaid
flowchart TD
    Core["combat_core/ & poses/ (non-feedback)"] --> Native["build/native/combat_replay\n• verify_determinism.mjs\n• wasm.spec.ts"]
    Core --> Net["netcode/ (combat_server + ctest)"]
    Core --> Wasm["wasm/ (combat_core.wasm)"]
    Net --> Online["deploy/ + supabase/ + web/src/sim/online*\n• epics3_4.spec.ts\n• supabase_auth.spec.ts"]
    Wasm --> Maps["web/maps/ + mapCompiler.ts\n• map.spec.ts · raidPacing.spec.ts"]
    Wasm --> Client["web/src/{actors,meta,ui,world,main.ts}\n• epics1_2 · epic5_meta · epic7_skins_ui\n• visual.spec.ts (Playwright when visual/UI touched)"]
    Assets["asset_pipeline/ + *.glb"] --> AssetGate["verify-measurements + weaponGltf.spec.ts"]
    Audio["poses/feedback.json + web/src/feedback/"] --> AudioGate["audio.spec.ts"]
    Editor["web/src/editor/ + losOcclusion.ts"] --> EditorGate["mapEditor.spec.ts + losOcclusion.spec.ts"]
    GDD["docs/gdd* + AGENTS.md + CLAUDE.md + build_gdd.ts"] --> GddGate["check-gdd + gdd.spec.ts"]
    Docs["README.md + non-GDD docs/*.md + moodboard"] --> Zero["0 Builds · 0 Tests"]
    Wasm --> Feel["web/tests/feel/ + web/src/trace/\n• downed · heal (sim scenarios) · coverage\n• client_trace.feel.ts (Playwright, local)"]
    Client --> Feel
    Online --> FeelMp["multiplayer.feel.ts (scratch combat_server + gateway, local)"]
```

---

## 2. Canonical Area → Build → Test Matrix

| Area ID | Touched Paths | Required Build Steps | Tests Executed |
|---|---|---|---|
| **`docs-only`** | `README.md`, `docs/*.md` *(except `gdd*` & `test-impact-map.md`)*, `art-study/**`, `.claude/skills/**`, `deploy/README.md`, `asset_pipeline/*.md`, `asset_pipeline/*.html`, `.gitignore`, `.dockerignore` | **None** | **None (`0` tests)** |
| **`gdd-governance`** | `docs/gdd.md`, `docs/gdd-changes.md`, `docs/gdd-changes/**`, `AGENTS.md`, `CLAUDE.md`, `web/tools/build_gdd.ts`, `web/tests/gdd.spec.ts` | **None** | `npm run check-gdd`<br>`tests/gdd.spec.ts` |
| **`test-impact`** | `docs/test-impact-map.md`, `web/tools/test_impact.ts`, `web/tools/test_impact_suites.ts`, `web/tools/test_impact_run.ts`, `web/tests/testImpact.spec.ts` | `tsc --noEmit` | `tests/testImpact.spec.ts` *(includes the no-orphans guard; runs whenever any `web/tests/**/*.spec.ts` changes)* |
| **`assets-glb`** | `asset_pipeline/**/*.py`, `asset_pipeline/manifest.json`, `asset_pipeline/config.json`, `asset_pipeline/style/**`, `asset_pipeline/assets/**`, `web/public/assets/**/*.glb`, `web/src/actors/weaponGltf.ts`, `web/tests/weaponGltf.spec.ts` | `tsc --noEmit` | `python3 -m asset_pipeline verify-measurements` *(when `asset_pipeline/` or `.glb` touched)*<br>`tests/weaponGltf.spec.ts` |
| **`audio-sfx`** | `poses/feedback.json`, `web/src/feedback/**`, `web/tools/generate_sfx.py`, `web/public/sfx/**`, `web/tests/audio.spec.ts`, `web/tests/combatSfx.spec.ts`, `web/tests/drinkFeedback.spec.ts` | `sfx` *(if `generate_sfx.py` touched)*, `tsc --noEmit` | `tests/audio.spec.ts`<br>`tests/combatSfx.spec.ts`<br>`tests/drinkFeedback.spec.ts`<br>`tests/playtest_fixes.spec.ts` |
| **`editor-and-los`** | `web/src/editor/**`, `web/src/world/losOcclusion.ts`, `web/src/world/mapZones.ts`, `web/tools/mapEditorPlugin.ts`, `web/map-editor.html`, `web/tests/mapEditor.spec.ts`, `web/tests/losOcclusion.spec.ts` | `tsc --noEmit` *(+ `vite build` if HTML/plugin touched)* | `tests/mapEditor.spec.ts`<br>`tests/losOcclusion.spec.ts` |
| **`maps-and-pacing`** | `web/maps/**`, `web/public/maps/**`, `web/src/world/mapCompiler.ts`, `web/src/world/mapTypes.ts`, `web/tools/compile_map.ts`, `web/tools/check_map.ts`, `web/tools/mapSquadChecks.ts`, `web/tests/map.spec.ts`, `web/tests/raidPacing.spec.ts` | `wasm` *(if missing)*, `poses`, `map` | `tests/mapEditor.spec.ts`<br>`tests/hollow.spec.ts`<br>`tests/map.spec.ts`<br>`tests/raidPacing.spec.ts`<br>`tests/epic11_hud_queues.spec.ts` |
| **`web-meta`** | `web/src/meta/**`, `web/tests/epic5_meta.spec.ts`, `web/tests/epic9_economy_roster.spec.ts`, `web/tests/phase1Contract.spec.ts`, `web/tests/playtest_fixes.spec.ts` | `wasm` *(if missing)*, `poses`, `tsc --noEmit` | `tests/epic5_meta.spec.ts`<br>`tests/epic7_skins_ui.spec.ts`<br>`tests/epic9_economy_roster.spec.ts`<br>`tests/phase1Contract.spec.ts`<br>`tests/full_map.spec.ts`<br>`tests/mobaControls.spec.ts`<br>`tests/playtest_fixes.spec.ts`<br>`tests/hubNav.spec.ts`<br>`tests/diveFlow.spec.ts`<br>`tests/noGuildCopy.spec.ts` *(SPEC-0015: `noGuildCopy` scans `web/src/**/*.ts` and `poses/*.json`; `hubNav` reads `MetaSnapshot`)*, `tests/listLedger.spec.ts`, `tests/storeModel.spec.ts`, `tests/merchantsModel.spec.ts`, `tests/marketModel.spec.ts`, `tests/contractsModel.spec.ts` |
| **`web-visual-ui`** | `web/src/actors/**` *(other)*, `web/src/ui/**` *(includes the Riftcut kit `web/src/ui/riftcut/*.css`)*, `web/public/fonts/**`, `web/src/world/**` *(other)*, `web/src/styleLab/**`, `web/src/main.ts`, `web/src/style.css`, `web/*.html`, `web/vite*.ts`, `web/tests/epic7_skins_ui.spec.ts`, `web/tests/visual.spec.ts`, `web/tests/uiTokens.spec.ts` *(SPEC-0011: CSS token, contrast, rarity, font-floor and font-size checks; reads CSS and fonts as text)*, and any `web/tests/*.spec.ts` not mapped to another area (for example `animBlend`, `full_map`, `hollow`) | `wasm` *(if missing)*, `poses`, `map`, `npm run build` | `tests/weaponGltf.spec.ts`, `tests/losOcclusion.spec.ts`, `tests/animBlend.spec.ts`, `tests/full_map.spec.ts`, `tests/hollow.spec.ts`, `tests/playtest_fixes.spec.ts`, `tests/presentationPose.spec.ts`, `tests/downedPresentation.spec.ts`, `tests/uiTokens.spec.ts`, `tests/hubNav.spec.ts`, `tests/diveFlow.spec.ts`, `tests/noGuildCopy.spec.ts` *(SPEC-0015: hub tabs, Dive flow, no-guild copy scan)*, `tests/epics1_2.spec.ts`, `tests/epic7_skins_ui.spec.ts`, `tests/epic11_hud_queues.spec.ts`<br>+ **Headless 3-Viewport Playwright (`npm run test:visual`)** locally, `tests/listLedger.spec.ts`, `tests/listLedgerView.spec.ts`, `tests/storeModel.spec.ts`, `tests/merchantsModel.spec.ts`, `tests/marketModel.spec.ts`, `tests/contractsModel.spec.ts`, `tests/itemSlot.spec.ts`, `tests/kitBar.spec.ts`, `tests/actionBar.spec.ts` *(SPEC-0017)*, `tests/refusalReasons.spec.ts` *(SPEC-0017)*, `tests/lootPanels.spec.ts` *(SPEC-0018)*, `tests/deployVeil.spec.ts` *(SPEC-0014)* |
| **`online-gateway-auth`** | `deploy/**` *(non-README)*, `supabase/**`, `web/src/sim/onlineClient.ts`, `web/src/sim/supabaseAuth.ts`, `web/src/sim/onlineAuthBar.ts`, `web/tests/epics3_4.spec.ts`, `web/tests/epic10_gateway_telemetry.spec.ts`, `web/tests/online_client_session.spec.ts`, `web/tests/supabase_auth.spec.ts` | `combat_server` binary, `wasm` *(if missing)*, `poses`, `map`, `tsc --noEmit` | `tests/epics3_4.spec.ts`<br>`tests/epic10_gateway_telemetry.spec.ts`<br>`tests/online_client_session.spec.ts`<br>`tests/supabase_auth.spec.ts`<br>`tests/epic5_meta.spec.ts`<br>`tests/epic9_economy_roster.spec.ts`<br>`tests/phase1Contract.spec.ts`<br>`tests/hubNav.spec.ts`<br>`tests/diveFlow.spec.ts`<br>`tests/noGuildCopy.spec.ts` *(SPEC-0015: `noGuildCopy` scans `web/src/**/*.ts` and `poses/*.json`; `hubNav` reads `MetaSnapshot`)* |
| **`netcode-cpp`** | `netcode/**` | `net-build` (`combat_server` + `combat_net_tests`), `wasm` *(if missing)*, `poses`, `map` | `ctest --test-dir build/net`<br>`tests/epics3_4.spec.ts`<br>`tests/supabase_auth.spec.ts` |
| **`wasm-bridge`** | `wasm/**`, `web/src/sim/**` *(core sim bridge/types/bots/input)*, `web/tools/pack_poses.ts`, `web/tests/wasm.spec.ts`, `web/tests/gameplay.spec.ts`, `web/tests/epics1_2.spec.ts`, `web/tests/actor_interpolator.spec.ts`, `web/tests/mobaControls.spec.ts`, `web/tests/spectate.spec.ts`, `web/tests/botRoster.spec.ts` | `native` (`combat_replay`), `combat_server`, `wasm`, `poses`, `map`, `npm run build` | `node wasm/verify_determinism.mjs`<br>All WASM-backed Vitest suites *(skips C++ `netcode` `ctest`)*<br>All fourteen orphan pure suites *(`actor_interpolator`, `animBlend`, `botRoster`, `combatSfx`, `drinkFeedback`, `full_map`, `hollow`, `mobaControls`, `online_client_session`, `playtest_fixes`, `spectate`, plus the three SPEC-0015 suites `hubNav`, `diveFlow`, `noGuildCopy`; also run for `combat-core` and web-config changes)* |
| **`combat-core`** | `combat_core/**`, `poses/**` *(non-feedback)*, `replays/**` | `native`, `net-build`, `wasm`, `poses`, `map`, `npm run build` | `ctest --test-dir build/net`<br>`node wasm/verify_determinism.mjs`<br>All sim, map, meta & online Vitest suites *(includes the SPEC-0015 pure suites `hubNav`, `diveFlow`, `noGuildCopy`, because `poses/*.json` feeds the no-guild scan)* |
| **`feel-harness`** | `web/tests/feel/**`, `web/src/trace/**`, `web/playwright.feel.config.ts` *(see [testing/feel-harness.md](testing/feel-harness.md))* | `wasm` *(if missing)*, `poses`, `map`, `npm run build` *(+ `combat_server` for the multiplayer harness)* | `tests/feel/coverage.spec.ts`, `tests/feel/downed.spec.ts`, `tests/feel/heal.spec.ts`<br>+ **`npm run test:feel`** locally<br>+ **`npm run test:feel:mp`** locally, only when `multiplayer.feel.ts`, `onlineServer.ts`, `trace.ts` or `playwright.feel.config.ts` change |
| **`build-infra`** | `.github/workflows/ci.yml`, `Makefile`, `web/package*.json`, `web/tsconfig.json`, `web/vitest.config.ts`, `web/playwright.config.ts` | Full affected toolchain | Full CI verification so build-pipeline edits prove every target works |

### Feel harness fan-in

The feel harness also runs when its dependencies change, not only its own files:

- `tests/feel/coverage.spec.ts` *(text-only: `main.ts` `processEvents`, `src/trace/eventPresentation.ts`, `events.h`, `combat_wasm.cpp`)* runs with `web-visual-ui`, `wasm-bridge`, `combat-core` and web config changes.
- `tests/feel/downed.spec.ts` + `heal.spec.ts` are WASM suites: they run with every `wasm-bridge` / `combat-core` change (they use the test-only `cc_scn_*` exports in `wasm/scenario_wasm.cpp`).
- `npm run test:feel` (one traced client in Chromium) runs locally with `web-visual-ui`, `wasm-bridge` and `combat-core` changes.
- `npm run test:feel:mp` (a scratch lobby + gateway, a 3-player squad and a rival) runs locally with `online-gateway-auth`, `netcode-cpp` and `combat-core` changes. It needs `build/net/combat_server`.

Both Playwright runs are local-only, like the visual suite; CI does not run them yet. Skip them with `npm run test:changed -- --skip-feel`.

---

### Orphan guard

Every `web/tests/**/*.spec.ts` must be in `PURE_TESTS` or `WASM_TESTS` (`web/tools/test_impact_suites.ts`), or in the `NOT_IMPACT_MAPPED` allowlist in `web/tests/testImpact.spec.ts` with a reason. The same spec checks that each registered file exists and that touching a spec's own file schedules it. A new spec therefore fails `make test-changed` until it is registered. `tests/visual.spec.ts` is allowlisted because it is Playwright (`npm run test:visual`).

`test_impact.ts` imports the suite names with an explicit `.ts` extension, which CI's `node --experimental-strip-types` run needs. `web/tsconfig.json` sets `allowImportingTsExtensions` to allow it.

---

## 3. Daily Usage Commands

```bash
# Inspect which areas, builds, and exact test files your current git changes touch:
make test-plan
# (or: cd web && npm run test:plan)

# Build and run ONLY the tests touched by your current branch / working tree:
make test-changed
# (or: cd web && npm run test:changed)

# Preview the exact impact plan for arbitrary file paths:
cd web && npx tsx tools/test_impact.ts --plan --files docs/gdd.md
```
