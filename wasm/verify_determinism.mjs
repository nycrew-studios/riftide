import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { replayGroups } from './replay_groups.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const nativeReplayBin = path.join(repoRoot, 'build/native/combat_replay');
const wasmModulePath = path.join(repoRoot, 'web/public/wasm/combat_core.js');
const posesBundlePath = path.join(repoRoot, 'web/public/poses-bundle.json');
const replaysDir = path.join(repoRoot, 'replays');

function runNativeReplay(scriptPath, nativeArgs) {
  const stdout = execFileSync(nativeReplayBin, [scriptPath, ...nativeArgs], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  const match = stdout.match(/core\s+\S+\s+tick\s+(\d+)\s+checksum\s+([0-9a-fA-F]+)/);
  if (!match) {
    throw new Error(`Could not parse combat_replay output for ${scriptPath}:\n${stdout}`);
  }
  return {
    tick: Number(match[1]),
    checksum: match[2].toLowerCase(),
    raid: stdout.match(/^raid checksum ([0-9a-f]+)/m)?.[1],
  };
}

function allocCString(mod, str) {
  const byteLen = mod.lengthBytesUTF8(str) + 1;
  const ptr = mod._malloc(byteLen);
  mod.stringToUTF8(str, ptr, byteLen);
  return ptr;
}

async function main() {
  if (!fs.existsSync(nativeReplayBin)) {
    throw new Error(`Native binary not found: ${nativeReplayBin}`);
  }
  if (!fs.existsSync(wasmModulePath)) {
    throw new Error(`WASM module not found: ${wasmModulePath}`);
  }
  if (!fs.existsSync(posesBundlePath)) {
    throw new Error(`Poses bundle not found: ${posesBundlePath}`);
  }

  const bundleText = fs.readFileSync(posesBundlePath, 'utf8');
  const files = fs.readdirSync(replaysDir).filter(f => f.endsWith('.json')).sort();
  if (!files.length) throw new Error(`No replay scripts found in ${replaysDir}`);
  for (const group of replayGroups(repoRoot, files, bundleText)) {
    await verify(group.files, group.bundle, group.nativeArgs);
  }
}

async function verify(replayFiles, bundleText, nativeArgs) {
  const { default: createCombatCore } = await import(pathToFileURL(wasmModulePath).href);
  const mod = await createCombatCore();
  const bundlePtr = allocCString(mod, bundleText);
  let initOk = 0;
  try {
    initOk = mod._cc_init_poses(bundlePtr);
  } finally {
    mod._free(bundlePtr);
  }
  if (!initOk) {
    const err = mod.UTF8ToString(mod._cc_last_error());
    throw new Error(`cc_init_poses failed: ${err}`);
  }

  let allMatched = true;
  console.log(`Verifying native vs WASM determinism across ${replayFiles.length} replays...\n`);

  for (const file of replayFiles) {
    const scriptPath = path.join(replaysDir, file);
    const scriptText = fs.readFileSync(scriptPath, 'utf8');

    const nativeRes = runNativeReplay(scriptPath, nativeArgs);
    if (nativeArgs.length) {
      const expected = JSON.parse(scriptText).expect_raid_checksum;
      const second = runNativeReplay(scriptPath, nativeArgs);
      if (!expected || nativeRes.raid !== expected || second.raid !== expected || second.checksum !== nativeRes.checksum) {
        throw new Error(`${file}: unstable or missing practice raid checksum`);
      }
    }

    const { level } = JSON.parse(scriptText);
    if (level) {
      const arena = allocCString(mod, fs.readFileSync(path.join(repoRoot, level), 'utf8'));
      try {
        if (!mod._cc_load_level(arena)) throw new Error(mod.UTF8ToString(mod._cc_last_error()));
      } finally {
        mod._free(arena);
      }
    }

    const scriptPtr = allocCString(mod, scriptText);
    let wasmJsonStr = '';
    try {
      const resPtr = mod._cc_run_replay(scriptPtr);
      wasmJsonStr = mod.UTF8ToString(resPtr);
    } finally {
      mod._free(scriptPtr);
    }
    const wasmRes = JSON.parse(wasmJsonStr);

    const tickMatch = nativeRes.tick === wasmRes.tick;
    const checksumMatch = nativeRes.checksum === String(wasmRes.checksum).toLowerCase();
    // SPEC-0017 AC-11: a committed replay's expect_checksum pins its hash across sim changes.
    const expected = JSON.parse(scriptText).expect_checksum;
    const expectedMatch = expected === undefined || String(expected).toLowerCase() === nativeRes.checksum;
    const ok = tickMatch && checksumMatch && expectedMatch && wasmRes.ok === true;

    const status = ok ? 'PASS' : 'FAIL';
    console.log(
      `[${status}] ${file.padEnd(24)} tick=${nativeRes.tick} native=${nativeRes.checksum} wasm=${wasmRes.checksum} ok=${wasmRes.ok}`
    );
    if (!ok) {
      allMatched = false;
      if (wasmRes.error) {
        console.error(`       wasm error: ${wasmRes.error}`);
      }
      if (!tickMatch) {
        console.error(`       tick mismatch: native=${nativeRes.tick} vs wasm=${wasmRes.tick}`);
      }
      if (!expectedMatch) {
        console.error(`       expect_checksum mismatch: script=${expected} vs native=${nativeRes.checksum}`);
      }
      if (!checksumMatch) {
        console.error(`       checksum mismatch: native=${nativeRes.checksum} vs wasm=${wasmRes.checksum}`);
      }
    }
  }

  console.log('');
  if (!allMatched) {
    console.error('Determinism check FAILED.');
    throw new Error('Replay mismatch');
  }
  console.log(`All ${replayFiles.length} replays matched bit-for-bit (native C++20 == Emscripten WASM == expect_checksum).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
