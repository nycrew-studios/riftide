import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Both the standalone verifier and the bridge tests use this same data split.
export function* replayGroups(repoRoot, files, bundleText) {
  const practice = files.filter(f => f.startsWith('bot_ally_'));
  yield { files: files.filter(f => !practice.includes(f)), bundle: bundleText, nativeArgs: [] };
  if (!practice.length) return;

  // SPEC-0023 runs against an isolated copy until practice play is enabled.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'riftide-ally-'));
  try {
    const poses = path.join(root, 'poses');
    fs.cpSync(path.join(repoRoot, 'poses'), poses, { recursive: true });
    const bundle = JSON.parse(bundleText);
    const enable = text => {
      const raid = JSON.parse(text);
      raid.bots.ally.enabled = true;
      return JSON.stringify(raid);
    };
    const raidFile = path.join(poses, 'raid.json');
    fs.writeFileSync(raidFile, enable(fs.readFileSync(raidFile, 'utf8')));
    bundle.raid = enable(bundle.raid);
    const levels = 'netcode/tests/fixtures/levels';
    fs.cpSync(path.join(repoRoot, levels), path.join(root, levels), { recursive: true });
    yield { files: practice, bundle: JSON.stringify(bundle), nativeArgs: ['--poses', poses] };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
