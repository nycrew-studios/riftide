import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEEL_MP_FILES, PURE_TESTS, SPEC_0015_PURE, WASM_TESTS, WEB_UI_PURE_TESTS } from './test_impact_suites.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(WEB_ROOT, '..');

export type AreaId =
  | 'docs-only'
  | 'gdd-governance'
  | 'test-impact'
  | 'assets-glb'
  | 'audio-sfx'
  | 'editor-and-los'
  | 'maps-and-pacing'
  | 'web-meta'
  | 'web-visual-ui'
  | 'online-gateway-auth'
  | 'netcode-cpp'
  | 'wasm-bridge'
  | 'combat-core'
  | 'web-config'
  | 'feel-harness'
  | 'build-infra';

export interface ImpactPlan {
  files: string[];
  areas: AreaId[];
  checkGdd: boolean;
  verifyAssetMeasurements: boolean;
  generateSfx: boolean;
  typecheckWeb: boolean;
  viteBuildWeb: boolean;
  packPoses: boolean;
  compileAndCheckMaps: boolean;
  needsWasmBinary: boolean;
  forceRebuildWasm: boolean;
  needsNativeReplayBinary: boolean;
  forceRebuildNativeReplay: boolean;
  verifyWasmDeterminism: boolean;
  needsCombatServerBinary: boolean;
  forceRebuildCombatServer: boolean;
  runNetcodeCtest: boolean;
  pureVitestFiles: string[];
  wasmVitestFiles: string[];
  runPlaywrightVisual: boolean;
  /** Local only (like the visual suite): the traced single-client feel scenario, `npm run test:feel`. */
  runFeelClient: boolean;
  /** Local only: the scratch-server squad + rival harness, `npm run test:feel:mp` (needs combat_server). */
  runFeelMultiplayer: boolean;
}

export function classifyFile(rawPath: string): AreaId {
  const f = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');

  // 1. GDD & Agent Governance
  if (
    f === 'AGENTS.md' ||
    f === 'CLAUDE.md' ||
    f === 'docs/gdd.md' ||
    f === 'docs/gdd-changes.md' ||
    f.startsWith('docs/gdd-changes/') ||
    f === 'web/tools/build_gdd.ts' ||
    f === 'web/tests/gdd.spec.ts'
  ) {
    return 'gdd-governance';
  }

  // 2. Test Impact Map & Resolver itself
  if (
    f === 'docs/test-impact-map.md' ||
    f === 'web/tools/test_impact.ts' ||
    f === 'web/tools/test_impact_run.ts' ||
    f === 'web/tools/test_impact_suites.ts' ||
    f === 'web/tests/testImpact.spec.ts'
  ) {
    return 'test-impact';
  }

  // 3. Pure Non-Code Docs & Reference Pages (0 builds, 0 tests)
  if (
    f === 'README.md' ||
    f === '.gitignore' ||
    f === '.dockerignore' ||
    f === 'deploy/README.md' ||
    f === 'asset_pipeline/README.md' ||
    f === 'asset_pipeline/style_bible.md' ||
    f === 'asset_pipeline/riftide_asset_moodboard.html' ||
    f.startsWith('art-study/') ||
    f.startsWith('.claude/skills/') ||
    f.startsWith('docs/') ||
    f.startsWith('web/qa-screenshots/')
  ) {
    return 'docs-only';
  }

  // 4. CI & Top-Level Build Infrastructure
  if (f.startsWith('.github/workflows/') || f === 'Makefile') {
    return 'build-infra';
  }

  // 4b. Web Package / TS / Vitest Config (Web-scoped, never C++ ctest)
  if (
    f === 'web/package.json' ||
    f === 'web/package-lock.json' ||
    f === 'web/tsconfig.json' ||
    f === 'web/vitest.config.ts' ||
    f === 'web/playwright.config.ts'
  ) {
    return 'web-config';
  }

  // 5. 3D Asset Pipeline & GLBs
  if (
    f.startsWith('asset_pipeline/') ||
    (f.startsWith('web/public/assets/') && f.endsWith('.glb')) ||
    f === 'web/src/actors/weaponGltf.ts' ||
    f === 'web/tests/weaponGltf.spec.ts'
  ) {
    return 'assets-glb';
  }

  // 6. Audio & Feedback Foley
  if (
    f === 'poses/feedback.json' ||
    f.startsWith('web/src/feedback/') ||
    f === 'web/tools/generate_sfx.py' ||
    f.startsWith('web/public/sfx/') ||
    f === 'web/tests/audio.spec.ts' ||
    f === 'web/tests/combatSfx.spec.ts' ||
    f === 'web/tests/drinkFeedback.spec.ts'
  ) {
    return 'audio-sfx';
  }

  // 7. Map Studio Editor & Pure TS LOS / Zone Helpers
  if (
    f.startsWith('web/src/editor/') ||
    f === 'web/src/world/losOcclusion.ts' ||
    f === 'web/src/world/mapZones.ts' ||
    f === 'web/tools/mapEditorPlugin.ts' ||
    f === 'web/map-editor.html' ||
    f === 'web/tests/mapEditor.spec.ts' ||
    f === 'web/tests/losOcclusion.spec.ts'
  ) {
    return 'editor-and-los';
  }

  // 8. Dungeon Maps, Map Compiler & Raid Pacing
  if (
    f.startsWith('web/maps/') ||
    f.startsWith('web/public/maps/') ||
    f === 'web/src/world/mapCompiler.ts' ||
    f === 'web/src/world/mapTypes.ts' ||
    f === 'web/tools/compile_map.ts' ||
    f === 'web/tools/check_map.ts' ||
    f === 'web/tools/mapSquadChecks.ts' ||
    f === 'web/tests/map.spec.ts' ||
    f === 'web/tests/mapStructures.spec.ts' ||
    f === 'web/tests/raidPacing.spec.ts'
  ) {
    return 'maps-and-pacing';
  }

  // 9. Authoritative C++ Netcode
  if (f.startsWith('netcode/')) {
    return 'netcode-cpp';
  }

  // 10. Gateway, Supabase & Online Client Auth/Transport
  if (
    f.startsWith('deploy/') ||
    f.startsWith('supabase/') ||
    f === 'web/src/sim/onlineClient.ts' ||
    f === 'web/src/sim/supabaseAuth.ts' ||
    f === 'web/src/sim/onlineAuthBar.ts' ||
    f === 'web/tests/epics3_4.spec.ts' ||
    f === 'web/tests/epic10_gateway_telemetry.spec.ts' ||
    f === 'web/tests/online_client_session.spec.ts' ||
    f === 'web/tests/supabase_auth.spec.ts'
  ) {
    return 'online-gateway-auth';
  }

  // 11. Foundational Deterministic Sim (`combat_core`, `poses/`, `replays/`)
  if (f.startsWith('combat_core/') || f.startsWith('poses/') || f.startsWith('replays/')) {
    return 'combat-core';
  }

  // 12. WASM Bridge & Sim-Side Helpers
  if (
    f.startsWith('wasm/') ||
    f.startsWith('web/public/wasm/') ||
    f.startsWith('web/src/sim/') ||
    f === 'web/tools/pack_poses.ts' ||
    f === 'web/public/poses-bundle.json' ||
    f === 'web/tests/wasm.spec.ts' ||
    f === 'web/tests/gameplay.spec.ts' ||
    f === 'web/tests/mobaCombat.spec.ts' ||
    f === 'web/tests/epics1_2.spec.ts' ||
    f === 'web/tests/actor_interpolator.spec.ts' ||
    f === 'web/tests/mobaControls.spec.ts' ||
    f === 'web/tests/spectate.spec.ts' ||
    f === 'web/tests/botRoster.spec.ts'
  ) {
    return 'wasm-bridge';
  }

  // 13. Meta-Game Domain Logic (`web/src/meta/`)
  if (
    f.startsWith('web/src/meta/') ||
    f === 'web/tests/localSaveRecovery.spec.ts' ||
    f === 'web/tests/epic5_meta.spec.ts' ||
    f === 'web/tests/epic9_economy_roster.spec.ts' ||
    f === 'web/tests/vaultParity.spec.ts' ||
    f === 'web/tests/wardParity.spec.ts' ||
    f === 'web/tests/phase1Contract.spec.ts' ||
    f === 'web/tests/playtest_fixes.spec.ts'
  ) {
    return 'web-meta';
  }

  // 14. Feel harness: scenario runner, client feedback trace, multiplayer harness
  if (f.startsWith('web/tests/feel/') || f.startsWith('web/src/trace/') || f === 'web/playwright.feel.config.ts') {
    return 'feel-harness';
  }

  // 15. Web Visual Renderer, Actors, UI, Shaders & Entry HTML
  return 'web-visual-ui';
}

export function resolveImpactPlan(rawFiles: string[]): ImpactPlan {
  const files = Array.from(
    new Set(
      rawFiles
        .map((f) => f.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
        .filter(Boolean)
    )
  ).sort();

  const areaSet = new Set<AreaId>();
  for (const f of files) {
    areaSet.add(classifyFile(f));
  }

  const has = (a: AreaId): boolean => areaSet.has(a);
  const fullInfra = has('build-infra');
  const fullWeb = fullInfra || has('web-config');
  const fullCore = fullInfra || has('combat-core');

  const pureTests = new Set<string>();
  const wasmTests = new Set<string>();

  const plan: ImpactPlan = {
    files,
    areas: Array.from(areaSet),
    checkGdd: false,
    verifyAssetMeasurements: false,
    generateSfx: false,
    typecheckWeb: false,
    viteBuildWeb: false,
    packPoses: false,
    compileAndCheckMaps: false,
    needsWasmBinary: false,
    forceRebuildWasm: false,
    needsNativeReplayBinary: false,
    forceRebuildNativeReplay: false,
    verifyWasmDeterminism: false,
    needsCombatServerBinary: false,
    forceRebuildCombatServer: false,
    runNetcodeCtest: false,
    pureVitestFiles: [],
    wasmVitestFiles: [],
    runPlaywrightVisual: false,
    runFeelClient: false,
    runFeelMultiplayer: false,
  };

  if (has('gdd-governance') || fullWeb) {
    plan.checkGdd = true;
    pureTests.add(PURE_TESTS.gdd);
  }

  if (has('test-impact') || fullWeb) {
    plan.typecheckWeb = true;
    pureTests.add(PURE_TESTS.impact);
  }

  if (has('assets-glb') || fullWeb) {
    plan.typecheckWeb = true;
    pureTests.add(PURE_TESTS.weaponGltf);
    if (
      fullInfra ||
      files.some((f) => f.startsWith('asset_pipeline/') || f.endsWith('.glb'))
    ) {
      plan.verifyAssetMeasurements = true;
    }
  }

  if (has('audio-sfx') || fullWeb) {
    plan.typecheckWeb = true;
    pureTests.add(PURE_TESTS.audio);
    pureTests.add(PURE_TESTS.combatSfx);
    pureTests.add(PURE_TESTS.drinkFeedback);
    pureTests.add(PURE_TESTS.playtestFixes);
    if (fullInfra || files.includes('web/tools/generate_sfx.py')) {
      plan.generateSfx = true;
    }
  }

  if (has('editor-and-los') || fullWeb) {
    plan.typecheckWeb = true;
    pureTests.add(PURE_TESTS.mapEditor);
    pureTests.add(PURE_TESTS.playtestFixes); // imports world/mapSwitcher, which loads losOcclusion
    pureTests.add(PURE_TESTS.los);
    if (files.some((f) => f === 'web/map-editor.html' || f === 'web/tools/mapEditorPlugin.ts')) {
      plan.viteBuildWeb = true;
    }
  }

  if (has('maps-and-pacing') || fullCore) {
    plan.typecheckWeb = true;
    plan.packPoses = true;
    plan.compileAndCheckMaps = true;
    plan.needsWasmBinary = true;
    pureTests.add(PURE_TESTS.mapEditor);
    pureTests.add(PURE_TESTS.hollow);
    wasmTests.add(WASM_TESTS.map);
    wasmTests.add(WASM_TESTS.mapStructures);
    wasmTests.add(WASM_TESTS.raidPacing);
    wasmTests.add(WASM_TESTS.epic11_hud);
  }

  if (has('web-meta') || fullCore) {
    pureTests.add(PURE_TESTS.localSaveRecovery);
    pureTests.add(PURE_TESTS.vaultParity);
    pureTests.add(PURE_TESTS.wardParity);
    plan.typecheckWeb = true;
    plan.packPoses = true;
    plan.needsWasmBinary = plan.needsCombatServerBinary = true; // epic9's 2-account E2E starts a real lobby
    pureTests.add(PURE_TESTS.phase1Contract);
    pureTests.add(PURE_TESTS.fullMap);
    pureTests.add(PURE_TESTS.mobaControls);
    for (const t of [PURE_TESTS.playtestFixes, ...SPEC_0015_PURE, PURE_TESTS.listLedger, PURE_TESTS.storeModel, PURE_TESTS.merchantsModel, PURE_TESTS.marketModel, PURE_TESTS.contractsModel]) pureTests.add(t); // SPEC-0015 + SPEC-0016 models read the meta catalog
    wasmTests.add(WASM_TESTS.epic5_meta);
    wasmTests.add(WASM_TESTS.epic7_skins);
    wasmTests.add(WASM_TESTS.epic9_roster);
  }

  if (has('web-visual-ui') || fullInfra) {
    plan.typecheckWeb = true;
    plan.viteBuildWeb = true;
    plan.packPoses = true;
    plan.compileAndCheckMaps = true;
    plan.needsWasmBinary = true;
    pureTests.add(PURE_TESTS.weaponGltf);
    pureTests.add(PURE_TESTS.los);
    pureTests.add(PURE_TESTS.animBlend);
    pureTests.add(PURE_TESTS.fullMap);
    pureTests.add(PURE_TESTS.hollow);
    pureTests.add(PURE_TESTS.playtestFixes);
    for (const t of WEB_UI_PURE_TESTS) pureTests.add(t);
    pureTests.add(PURE_TESTS.mobaControls);
    wasmTests.add(WASM_TESTS.mapStructures);
    wasmTests.add(WASM_TESTS.epics1_2);
    wasmTests.add(WASM_TESTS.epic7_skins);
    wasmTests.add(WASM_TESTS.epic11_hud);
    if (has('web-visual-ui')) {
      plan.runPlaywrightVisual = true;
    }
  }

  if (has('online-gateway-auth') || has('netcode-cpp') || fullCore) {
    plan.typecheckWeb = true;
    plan.packPoses = true;
    plan.compileAndCheckMaps = true;
    plan.needsWasmBinary = true;
    plan.needsCombatServerBinary = true;
    pureTests.add(PURE_TESTS.phase1Contract);
    for (const t of [PURE_TESTS.onlineClientSession, ...SPEC_0015_PURE]) pureTests.add(t);
    wasmTests.add(WASM_TESTS.epic10Gateway);
    wasmTests.add(WASM_TESTS.epics3_4);
    wasmTests.add(WASM_TESTS.supabaseAuth);
    wasmTests.add(WASM_TESTS.epic5_meta);
    wasmTests.add(WASM_TESTS.epic9_roster);
  }

  if (has('netcode-cpp') || fullCore) {
    plan.forceRebuildCombatServer = true;
    plan.runNetcodeCtest = true;
  }

  if (has('wasm-bridge') || fullCore || fullWeb) {
    plan.typecheckWeb = true;
    plan.viteBuildWeb = true;
    plan.packPoses = true;
    plan.compileAndCheckMaps = true;
    plan.needsWasmBinary = true;
    plan.needsNativeReplayBinary = true;
    plan.needsCombatServerBinary = true;
    if (has('wasm-bridge') || fullCore) {
      plan.verifyWasmDeterminism = true;
    }
    if (fullCore || files.some((f) => f.startsWith('wasm/'))) {
      plan.forceRebuildWasm = true;
    }
    if (fullCore) {
      plan.forceRebuildNativeReplay = true;
    }
    // Every orphan pure suite runs here: sim, poses data and web config all feed these specs. Keeps
    // web/package.json and vitest.config.ts changes from skipping them.
    const SIM_AND_CONFIG_PURE = [
      PURE_TESTS.heroAnimation, PURE_TESTS.skillFeedback,
      PURE_TESTS.actorInterpolator, PURE_TESTS.animBlend, PURE_TESTS.combatSfx, PURE_TESTS.drinkFeedback, PURE_TESTS.fullMap,
      PURE_TESTS.hollow, PURE_TESTS.botRoster, ...SPEC_0015_PURE, PURE_TESTS.listLedger, PURE_TESTS.listLedgerView, PURE_TESTS.storeModel, PURE_TESTS.merchantsModel, PURE_TESTS.marketModel, PURE_TESTS.contractsModel,
      PURE_TESTS.mobaControls, PURE_TESTS.onlineClientSession, PURE_TESTS.playtestFixes, PURE_TESTS.spectate,
    ];
    for (const t of SIM_AND_CONFIG_PURE) pureTests.add(t);
    for (const t of Object.values(WASM_TESTS)) {
      wasmTests.add(t);
    }
  }

  // Feel harness. The scenario specs ride with the WASM suites above; the event coverage check is
  // text-only; the two Playwright runs are local-only, like the visual suite.
  const feel = has('feel-harness');
  if (feel || has('web-visual-ui') || has('wasm-bridge') || fullCore || fullWeb) {
    plan.typecheckWeb = true;
    pureTests.add(PURE_TESTS.feelCoverage);
  }
  if (feel) {
    plan.packPoses = true;
    plan.compileAndCheckMaps = true;
    plan.needsWasmBinary = true;
    wasmTests.add(WASM_TESTS.feelDowned);
    wasmTests.add(WASM_TESTS.allyBots);
    wasmTests.add(WASM_TESTS.allyConfig);
    wasmTests.add(WASM_TESTS.feelHeal);
    wasmTests.add(WASM_TESTS.feelReliquary);
    wasmTests.add(WASM_TESTS.teamCombat);
    wasmTests.add(WASM_TESTS.teamCombatMage);
    wasmTests.add(WASM_TESTS.teamCombatSword);
  }
  if (feel || has('feel-harness')) pureTests.add(PURE_TESTS.playtestFixes); // AudioEngine lives in trace/feelTrace
  if (feel || has('web-visual-ui') || has('wasm-bridge') || fullCore) {
    plan.runFeelClient = true;
  }
  if (
    files.some((f) => FEEL_MP_FILES.includes(f)) ||
    has('online-gateway-auth') ||
    has('netcode-cpp') ||
    fullCore
  ) {
    plan.runFeelMultiplayer = true;
    plan.needsCombatServerBinary = true;
  }
  if (plan.runFeelClient || plan.runFeelMultiplayer) {
    plan.viteBuildWeb = true; // both serve web/dist
    plan.packPoses = true;
    plan.compileAndCheckMaps = true;
    plan.needsWasmBinary = true;
  }

  // The no-orphans guard (tests/testImpact.spec.ts) runs whenever any Vitest spec changes, so a PR that only adds
  // an unregistered spec still fails here.
  if (files.some((f) => /^web\/tests\/.+\.spec\.ts$/.test(f))) {
    pureTests.add(PURE_TESTS.impact);
  }

  // The two-account roster case also starts a real server for local profile changes.
  if (wasmTests.has(WASM_TESTS.epic9_roster)) plan.needsCombatServerBinary = true;
  plan.pureVitestFiles = Array.from(pureTests).sort();
  plan.wasmVitestFiles = Array.from(wasmTests).sort();
  return plan;
}

export function detectGitChangedFiles(baseRef?: string, headRef?: string): string[] {
  if (baseRef && headRef) {
    const safeBase = /^0+$/.test(baseRef) ? `${headRef}~1` : baseRef;
    const out = execFileSync('git', ['diff', '--name-only', safeBase, headRef], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    return out.split('\n').filter(Boolean);
  }

  const changed = new Set<string>();
  // 1. Working tree + staged + untracked files
  const statusOut = execFileSync('git', ['status', '--porcelain'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  for (const line of statusOut.split('\n')) {
    if (!line.trim()) continue;
    const raw = line.slice(3).trim();
    const arrowIdx = raw.indexOf(' -> ');
    changed.add(arrowIdx >= 0 ? raw.slice(arrowIdx + 4) : raw);
  }

  // 2. Branch commits relative to origin/main (if on a feature branch)
  const branch = execFileSync('git', ['branch', '--show-current'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();

  if (branch && branch !== 'main') {
    try {
      const diffOut = execFileSync('git', ['diff', '--name-only', 'origin/main...HEAD'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      for (const f of diffOut.split('\n')) {
        if (f.trim()) changed.add(f.trim());
      }
    } catch {
      // ignore if origin/main unavailable
    }
  } else if (changed.size === 0) {
    // Clean main checkout: inspect last commit
    const lastOut = execFileSync('git', ['diff', '--name-only', 'HEAD~1', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    for (const f of lastOut.split('\n')) {
      if (f.trim()) changed.add(f.trim());
    }
  }

  return Array.from(changed);
}

function writeGithubOutputs(plan: ImpactPlan): void {
  const runWebFast =
    plan.checkGdd ||
    plan.verifyAssetMeasurements ||
    (plan.pureVitestFiles.length > 0 && plan.wasmVitestFiles.length === 0) ||
    (plan.typecheckWeb && plan.wasmVitestFiles.length === 0);

  const runWasmSim = plan.wasmVitestFiles.length > 0 || plan.verifyWasmDeterminism;

  const kv: Record<string, string> = {
    areas: plan.areas.join(','),
    run_netcode: String(plan.runNetcodeCtest),
    run_web_fast: String(runWebFast),
    check_gdd: String(plan.checkGdd),
    verify_assets: String(plan.verifyAssetMeasurements),
    typecheck_fast: String(plan.typecheckWeb && !runWasmSim),
    vite_build_fast: String(plan.viteBuildWeb && !runWasmSim),
    pure_vitest_files: plan.pureVitestFiles.join(' '),
    run_wasm_sim: String(runWasmSim),
    needs_native_replay: String(plan.needsNativeReplayBinary),
    needs_combat_server: String(plan.needsCombatServerBinary),
    verify_determinism: String(plan.verifyWasmDeterminism),
    vite_build_sim: String(plan.viteBuildWeb),
    all_sim_vitest_files: Array.from(
      new Set([...(runWebFast ? [] : plan.pureVitestFiles), ...plan.wasmVitestFiles])
    ).join(' '),
  };

  const outPath = process.env.GITHUB_OUTPUT;
  const lines = Object.entries(kv).map(([k, v]) => `${k}=${v}`);
  if (outPath) {
    fs.appendFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  }
  console.log(lines.join('\n'));
}

function main(): void {
  const argv = process.argv.slice(2);
  let mode: 'plan' | 'run' | 'github-outputs' = 'plan';
  let baseRef: string | undefined;
  let headRef: string | undefined;
  const explicitFiles: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--run') mode = 'run';
    else if (arg === '--plan') mode = 'plan';
    else if (arg === '--github-outputs') mode = 'github-outputs';
    else if (arg === '--skip-visual' || arg === '--skip-feel') continue; // flags of test_impact_run.ts
    else if (arg === '--base') baseRef = argv[++i];
    else if (arg === '--head') headRef = argv[++i];
    else if (arg === '--files') {
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        explicitFiles.push(argv[++i]);
      }
    }
  }

  const files = explicitFiles.length > 0 ? explicitFiles : detectGitChangedFiles(baseRef, headRef);
  const plan = resolveImpactPlan(files);

  if (mode === 'github-outputs') {
    writeGithubOutputs(plan);
    return;
  }

  console.log('=== Riftide Test Impact Plan ===');
  console.log(`Changed files (${plan.files.length}): ${plan.files.join(', ') || '(none)'}`);
  console.log(`Touched areas: ${plan.areas.join(', ') || '(none)'}`);
  console.log(
    `Checks: checkGdd=${plan.checkGdd} | assets=${plan.verifyAssetMeasurements} | netcodeCtest=${plan.runNetcodeCtest} | wasmDeterminism=${plan.verifyWasmDeterminism} | playwrightVisual=${plan.runPlaywrightVisual} | feelClient=${plan.runFeelClient} | feelMultiplayer=${plan.runFeelMultiplayer}`
  );
  console.log(`Pure Vitest: ${plan.pureVitestFiles.join(', ') || '(none)'}`);
  console.log(`WASM/Sim Vitest: ${plan.wasmVitestFiles.join(', ') || '(none)'}`);

  if (mode === 'run') {
    // Kept out of this file so CI's `node --experimental-strip-types` run of it needs no relative imports.
    console.error('\n--run lives in tools/test_impact_run.ts (npm run test:changed / make test-changed).');
    process.exitCode = 2;
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
