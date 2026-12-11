// `make test-changed` / `npm run test:changed`: runs the plan tools/test_impact.ts resolves.
// Split from it so CI's `node --experimental-strip-types tools/test_impact.ts` runs with only its one local import (test_impact_suites.ts).
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, WEB_ROOT, detectGitChangedFiles, resolveImpactPlan, type ImpactPlan } from './test_impact';

function runShell(cmd: string, cwd = REPO_ROOT): void {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}

export function executePlan(plan: ImpactPlan, opts: { skipVisual: boolean; skipFeel: boolean }): void {
  const hasAnyWork =
    plan.checkGdd ||
    plan.verifyAssetMeasurements ||
    plan.runNetcodeCtest ||
    plan.typecheckWeb ||
    plan.viteBuildWeb ||
    plan.verifyWasmDeterminism ||
    plan.pureVitestFiles.length > 0 ||
    plan.wasmVitestFiles.length > 0 ||
    plan.runPlaywrightVisual ||
    plan.runFeelClient ||
    plan.runFeelMultiplayer;

  if (!hasAnyWork) {
    console.log('✓ Only non-code documentation touched — 0 builds and 0 tests required.');
    return;
  }

  if (plan.checkGdd) {
    runShell('npm run check-gdd', WEB_ROOT);
  }
  if (plan.verifyAssetMeasurements) {
    runShell('python3 -m asset_pipeline verify-measurements', REPO_ROOT);
  }
  if (plan.generateSfx) {
    runShell('make sfx', REPO_ROOT);
  }

  const nativeBin = path.join(REPO_ROOT, 'build', 'native', 'combat_replay');
  if (plan.forceRebuildNativeReplay || (plan.needsNativeReplayBinary && !fs.existsSync(nativeBin))) {
    runShell('make native', REPO_ROOT);
  }

  const serverBin = path.join(REPO_ROOT, 'build', 'net', 'combat_server');
  if (plan.runNetcodeCtest) {
    runShell('make net-test', REPO_ROOT);
  } else if (plan.forceRebuildCombatServer || (plan.needsCombatServerBinary && !fs.existsSync(serverBin))) {
    runShell('make net-build', REPO_ROOT);
  }

  const wasmBin = path.join(WEB_ROOT, 'public', 'wasm', 'combat_core.wasm');
  if (plan.forceRebuildWasm || (plan.needsWasmBinary && !fs.existsSync(wasmBin))) {
    runShell('make wasm', REPO_ROOT);
  }

  if (plan.packPoses) {
    runShell('make poses', REPO_ROOT);
  }
  if (plan.compileAndCheckMaps) {
    runShell('make map', REPO_ROOT);
  }
  if (plan.verifyWasmDeterminism) {
    runShell('node wasm/verify_determinism.mjs', REPO_ROOT);
  }

  if (plan.viteBuildWeb) {
    runShell('npm run build', WEB_ROOT);
  } else if (plan.typecheckWeb) {
    runShell('npx tsc --noEmit', WEB_ROOT);
  }

  const allVitest = Array.from(new Set([...plan.pureVitestFiles, ...plan.wasmVitestFiles]));
  if (allVitest.length > 0) {
    runShell(`npx vitest run ${allVitest.join(' ')}`, WEB_ROOT);
  }

  if (plan.runPlaywrightVisual && !opts.skipVisual) {
    runShell('npm run test:visual', WEB_ROOT);
  }
  if (plan.runFeelClient && !opts.skipFeel) {
    runShell('npm run test:feel', WEB_ROOT);
  }
  if (plan.runFeelMultiplayer && !opts.skipFeel) {
    runShell('npm run test:feel:mp', WEB_ROOT);
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  let baseRef: string | undefined;
  let headRef: string | undefined;
  const files: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') baseRef = argv[++i];
    else if (arg === '--head') headRef = argv[++i];
    else if (arg === '--files') {
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) files.push(argv[++i]);
    }
  }
  const plan = resolveImpactPlan(files.length > 0 ? files : detectGitChangedFiles(baseRef, headRef));
  console.log('=== Riftide Test Impact Run ===');
  console.log(`Changed files (${plan.files.length}): ${plan.files.join(', ') || '(none)'}`);
  console.log(`Touched areas: ${plan.areas.join(', ') || '(none)'}`);
  executePlan(plan, { skipVisual: argv.includes('--skip-visual'), skipFeel: argv.includes('--skip-feel') });
}

main();
