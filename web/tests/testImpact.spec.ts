import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyFile, resolveImpactPlan, WEB_ROOT } from '../tools/test_impact';
import { PURE_TESTS, SPEC_0015_PURE, WASM_TESTS } from '../tools/test_impact_suites';

// Vitest specs deliberately outside the impact map. Keys are paths relative to web/, values say why.
const NOT_IMPACT_MAPPED: Record<string, string> = {
  'tests/visual.spec.ts': 'Playwright, not Vitest: run by npm run test:visual (headless 3-viewport QA).',
};

const REGISTERED: string[] = [...Object.values(PURE_TESTS), ...Object.values(WASM_TESTS)];

describe('Path-scoped test impact map (what touches what)', () => {
  it('registers every tests/**/*.spec.ts in PURE_TESTS or WASM_TESTS (no orphans)', () => {
    const specs = (fs.readdirSync(path.join(WEB_ROOT, 'tests'), { recursive: true }) as string[])
      .map((p) => p.split(path.sep).join('/'))
      .filter((p) => p.endsWith('.spec.ts'))
      .map((p) => `tests/${p}`)
      .sort();

    // Guard against a vacuous pass (wrong WEB_ROOT, or a readdir that returned nothing).
    expect(specs.length).toBeGreaterThan(20);
    expect(specs).toContain('tests/feel/coverage.spec.ts');

    const orphans = specs.filter((s) => !REGISTERED.includes(s) && !(s in NOT_IMPACT_MAPPED));
    expect(orphans).toEqual([]);
  });

  it('keeps the registry free of stale entries (every registered or allowlisted file exists)', () => {
    const missing = [...REGISTERED, ...Object.keys(NOT_IMPACT_MAPPED)].filter(
      (p) => !fs.existsSync(path.join(WEB_ROOT, p))
    );
    expect(missing).toEqual([]);
  });

  it('runs the no-orphans guard for any spec change, including new and nested ones', () => {
    expect(resolveImpactPlan(['web/tests/brand_new.spec.ts']).pureVitestFiles).toContain('tests/testImpact.spec.ts');
    expect(resolveImpactPlan(['web/tests/feel/new.spec.ts']).pureVitestFiles).toContain('tests/testImpact.spec.ts');
    expect(resolveImpactPlan(['web/tests/parish.visual.ts']).pureVitestFiles).not.toContain('tests/testImpact.spec.ts');
  });

  it('runs every registered spec when its own file changes', () => {
    const unreachable = REGISTERED.filter((spec) => {
      const plan = resolveImpactPlan([`web/${spec}`]);
      return !plan.pureVitestFiles.includes(spec) && !plan.wasmVitestFiles.includes(spec);
    });
    expect(unreachable).toEqual([]);
  });

  it('runs zero builds and zero tests for pure non-GDD documentation changes', () => {
    const plan = resolveImpactPlan([
      'README.md',
      'docs/roadmap.md',
      'asset_pipeline/riftide_asset_moodboard.html',
      'deploy/README.md',
      '.claude/skills/spec-delivery/SKILL.md',
    ]);

    expect(plan.areas).toEqual(['docs-only']);
    expect(plan.checkGdd).toBe(false);
    expect(plan.verifyAssetMeasurements).toBe(false);
    expect(plan.typecheckWeb).toBe(false);
    expect(plan.viteBuildWeb).toBe(false);
    expect(plan.runNetcodeCtest).toBe(false);
    expect(plan.needsWasmBinary).toBe(false);
    expect(plan.pureVitestFiles).toEqual([]);
    expect(plan.wasmVitestFiles).toEqual([]);
    expect(plan.runPlaywrightVisual).toBe(false);
  });

  it('scopes GDD and agent-rule edits strictly to check-gdd + gdd.spec.ts', () => {
    const plan = resolveImpactPlan(['docs/gdd.md', 'docs/gdd-changes.md', 'AGENTS.md', 'CLAUDE.md']);

    expect(plan.areas).toEqual(['gdd-governance']);
    expect(plan.checkGdd).toBe(true);
    expect(plan.pureVitestFiles).toEqual(['tests/gdd.spec.ts']);
    expect(plan.wasmVitestFiles).toEqual([]);
    expect(plan.runNetcodeCtest).toBe(false);
    expect(plan.needsWasmBinary).toBe(false);
    expect(plan.runPlaywrightVisual).toBe(false);
  });

  it('scopes 3D asset pipeline and GLB changes to verify-measurements + weaponGltf.spec.ts', () => {
    const plan = resolveImpactPlan([
      'asset_pipeline/manifest.json',
      'web/public/assets/weapons/weapon_charter_sword.glb',
    ]);

    expect(plan.verifyAssetMeasurements).toBe(true);
    expect(plan.pureVitestFiles).toEqual(['tests/weaponGltf.spec.ts']);
    expect(plan.wasmVitestFiles).toEqual([]);
    expect(plan.runNetcodeCtest).toBe(false);
  });

  it('provides the server for the two-account roster test on a clean local profile build', () => {
    const plan = resolveImpactPlan(['web/src/meta/localBackend.ts']);
    expect(plan.wasmVitestFiles).toContain('tests/epic9_economy_roster.spec.ts');
    expect(plan.needsCombatServerBinary).toBe(true);
    expect(plan.runNetcodeCtest).toBe(false);
  });

  it('runs the SPEC-0015 suites for poses, web-meta, wasm-bridge and online-client changes (they read those files)', () => {
    for (const f of ['poses/items.json', 'web/src/meta/localBackend.ts', 'web/src/sim/onlineClient.ts', 'web/src/sim/wasmBridge.ts']) {
      expect(resolveImpactPlan([f]).pureVitestFiles, f).toEqual(expect.arrayContaining([...SPEC_0015_PURE]));
    }
  });

  it('keeps poses/feedback.json scoped to audio.spec.ts without rebuilding combat_core', () => {
    expect(classifyFile('poses/feedback.json')).toBe('audio-sfx');
    const plan = resolveImpactPlan(['poses/feedback.json']);

    // combatSfx, drinkFeedback and playtest_fixes read the same feedback data (sfx manifest, audio engine).
    expect(plan.pureVitestFiles).toEqual([
      'tests/audio.spec.ts',
      'tests/combatSfx.spec.ts',
      'tests/drinkFeedback.spec.ts',
      'tests/playtest_fixes.spec.ts',
    ]);
    expect(plan.wasmVitestFiles).toEqual([]);
    expect(plan.runNetcodeCtest).toBe(false);
    expect(plan.needsWasmBinary).toBe(false);
  });

  it('scopes Map Studio editor and pure LOS changes to pure TS specs without C++/WASM', () => {
    const plan = resolveImpactPlan(['web/src/editor/editorState.ts', 'web/src/world/losOcclusion.ts']);

    expect(plan.pureVitestFiles).toEqual(['tests/losOcclusion.spec.ts', 'tests/mapEditor.spec.ts', 'tests/playtest_fixes.spec.ts']);
    expect(plan.wasmVitestFiles).toEqual([]);
    expect(plan.needsWasmBinary).toBe(false);
    expect(plan.runNetcodeCtest).toBe(false);
  });

  it('scopes map JSON edits to map compilation and map/pacing WASM tests without netcode', () => {
    const plan = resolveImpactPlan(['web/maps/sunken_vault.map.json']);

    expect(plan.compileAndCheckMaps).toBe(true);
    expect(plan.needsWasmBinary).toBe(true);
    // hollow.spec.ts loads web/public/maps/*.visual.json, so map edits run it too.
    expect(plan.pureVitestFiles).toEqual(['tests/hollow.spec.ts', 'tests/mapEditor.spec.ts']);
    expect(plan.wasmVitestFiles).toEqual(['tests/epic11_hud_queues.spec.ts', 'tests/map.spec.ts', 'tests/mapStructures.spec.ts', 'tests/raidPacing.spec.ts']);
    expect(plan.runNetcodeCtest).toBe(false);
    expect(plan.needsCombatServerBinary).toBe(false);
  });

  it('distinguishes C++ netcode changes from JS gateway/Supabase changes', () => {
    const netPlan = resolveImpactPlan(['netcode/src/lobby.cpp']);
    expect(netPlan.runNetcodeCtest).toBe(true);
    expect(netPlan.needsCombatServerBinary).toBe(true);
    expect(netPlan.verifyWasmDeterminism).toBe(false);
    // The gateway spec spawns combat_server, so it runs with these (where CI builds the server), not as a pure spec.
    expect(netPlan.wasmVitestFiles).toEqual([
      'tests/epic10_gateway_telemetry.spec.ts',
      'tests/epic5_meta.spec.ts',
      'tests/epic9_economy_roster.spec.ts',
      'tests/epics3_4.spec.ts',
      'tests/supabase_auth.spec.ts',
    ]);

    const gatewayPlan = resolveImpactPlan(['deploy/riftide-gateway.mjs', 'supabase/config.toml']);
    expect(gatewayPlan.runNetcodeCtest).toBe(false);
    expect(gatewayPlan.needsCombatServerBinary).toBe(true);
    expect(gatewayPlan.wasmVitestFiles).toEqual([
      'tests/epic10_gateway_telemetry.spec.ts',
      'tests/epic5_meta.spec.ts',
      'tests/epic9_economy_roster.spec.ts',
      'tests/epics3_4.spec.ts',
      'tests/supabase_auth.spec.ts',
    ]);
  });

  it('triggers Playwright visual QA only when visual/UI/renderer files are touched', () => {
    const metaPlan = resolveImpactPlan(['web/src/meta/localBackend.ts']);
    expect(metaPlan.runPlaywrightVisual).toBe(false);

    const uiPlan = resolveImpactPlan(['web/src/ui/hud.ts', 'web/src/style.css']);
    expect(uiPlan.runPlaywrightVisual).toBe(true);
    expect(uiPlan.viteBuildWeb).toBe(true);
    expect(uiPlan.runNetcodeCtest).toBe(false);
  });

  it('fans out combat_core C++ edits to native replay determinism, netcode ctest, and WASM suites', () => {
    const corePlan = resolveImpactPlan(['combat_core/src/hits.cpp']);

    expect(corePlan.forceRebuildNativeReplay).toBe(true);
    expect(corePlan.forceRebuildWasm).toBe(true);
    expect(corePlan.runNetcodeCtest).toBe(true);
    expect(corePlan.verifyWasmDeterminism).toBe(true);
    expect(corePlan.wasmVitestFiles).toEqual([...Object.values(WASM_TESTS)].sort());
    expect(corePlan.runFeelClient).toBe(true);
    expect(corePlan.runFeelMultiplayer).toBe(true);
    expect(corePlan.wasmVitestFiles).toEqual(
      expect.arrayContaining(['tests/mobaCombat.spec.ts', 'tests/mapStructures.spec.ts'])
    );
  });

  it('keeps web/package.json changes scoped to web builds & tests without C++ netcode ctest or Python GLBs', () => {
    const webCfgPlan = resolveImpactPlan(['web/package.json']);

    expect(webCfgPlan.runNetcodeCtest).toBe(false);
    expect(webCfgPlan.verifyAssetMeasurements).toBe(false);
    expect(webCfgPlan.viteBuildWeb).toBe(true);
  });

  it('selects the SPEC-0016 suites when the poses bundle or poses/** changes (listLedger and storeModel read the bundle)', () => {
    for (const file of ['web/public/poses-bundle.json', 'poses/combat.json']) {
      const plan = resolveImpactPlan([file]);
      for (const t of [PURE_TESTS.listLedger, PURE_TESTS.storeModel, PURE_TESTS.listLedgerView]) {
        expect(plan.pureVitestFiles, `${file} -> ${t}`).toContain(t);
      }
    }
    // happy-dom lives in package.json: the view spec rides with web-config changes.
    expect(resolveImpactPlan(['web/package.json']).pureVitestFiles).toContain(PURE_TESTS.listLedgerView);
  });

  it('scopes the feel harness: scenario specs, EV coverage, and the local-only client / multiplayer runs', () => {
    const scenario = resolveImpactPlan(['web/tests/feel/scenario.ts']);
    expect(scenario.areas).toEqual(['feel-harness']);
    expect(scenario.pureVitestFiles).toEqual(['tests/feel/coverage.spec.ts', 'tests/playtest_fixes.spec.ts']);
    expect(scenario.wasmVitestFiles).toEqual([
      'tests/feel/allyBots.spec.ts', 'tests/feel/allyConfig.spec.ts', 'tests/feel/downed.spec.ts',
      'tests/feel/heal.spec.ts', 'tests/feel/reliquary.spec.ts',
      'tests/feel/teamCombat.spec.ts', 'tests/feel/teamCombatMage.spec.ts', 'tests/feel/teamCombatSword.spec.ts',
    ]);
    expect(scenario.runFeelClient).toBe(true);
    expect(scenario.runFeelMultiplayer).toBe(false);
    expect(scenario.runNetcodeCtest).toBe(false);
    expect(scenario.runPlaywrightVisual).toBe(false);

    // The multiplayer harness follows its own files and the online / netcode graph, not every UI edit.
    expect(resolveImpactPlan(['web/tests/feel/onlineServer.ts']).runFeelMultiplayer).toBe(true);
    expect(resolveImpactPlan(['netcode/src/lobby.cpp']).runFeelMultiplayer).toBe(true);
    expect(resolveImpactPlan(['web/src/sim/onlineClient.ts']).runFeelMultiplayer).toBe(true);
    const ui = resolveImpactPlan(['web/src/main.ts']);
    expect(ui.runFeelMultiplayer).toBe(false);
    expect(ui.runFeelClient).toBe(true);
    expect(ui.pureVitestFiles).toContain('tests/feel/coverage.spec.ts');

    // Docs and the meta domain never pull in the harness.
    expect(resolveImpactPlan(['docs/testing/feel-harness.md']).runFeelClient).toBe(false);
    expect(resolveImpactPlan(['web/src/meta/localBackend.ts']).runFeelClient).toBe(false);
  });
});
