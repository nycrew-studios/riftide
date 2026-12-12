// SPEC-0018 AC-6 (run by hand, not part of CI): frame time at 1280x720 with both loot panels open and the action bar running.
//   cd web && npx vite build && RAID_DENSITY_LABEL=before npx playwright test tests/raidDensity.visual.ts   (on the base commit)
//   cd web && npx vite build && RAID_DENSITY_LABEL=after  npx playwright test tests/raidDensity.visual.ts   (on this branch)
// RAID_DENSITY_FRAMES (default 600) shortens the run on a slow software renderer. Same machine, same GPU, headed for real numbers (add --headed). Headless uses SwiftShader (software GL): the report says which.
// Samples 600 requestAnimationFrame intervals with the sim free-running, prints p50 / p95 / max, and writes
// qa-screenshots/raid-density-<label>.json. The pass rule is p95(after) - p95(before) <= 1.0 ms.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const FRAMES = Number(process.env.RAID_DENSITY_FRAMES || 600);
const WARMUP_FRAMES = 60;

test('raid density: 600 frames at 1280x720 with both loot panels open (SPEC-0018 AC-6)', async ({ page }) => {
  test.setTimeout(900_000); // software GL (SwiftShader) can take ~1 s per frame; a real GPU takes about 10 s
  const label = process.env.RAID_DENSITY_LABEL || 'run';
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds');
  await page.waitForFunction(() => Boolean((window as unknown as { __riftide?: { ready?: boolean } }).__riftide?.ready), undefined, { timeout: 20_000 });

  const opened = await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setManualStep(true);
    api.teleportHero(1.0, 1.4);
    const ok = api.openNearestChestDrawer!();
    api.setManualStep(false); // free-running: the real frame loop, not stepped
    return ok;
  });
  expect(opened).toBe(true);
  await expect(page.locator('#loot-drawer')).not.toHaveClass(/hidden/);

  const result = await page.evaluate(
    ({ FRAMES, WARMUP_FRAMES }) =>
      new Promise<{ p50: number; p95: number; max: number; mean: number; renderer: string; actionBar: boolean; panels: number }>((resolve) => {
        const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        const renderer = gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
        const dts: number[] = [];
        let last = performance.now();
        let n = 0;
        const tick = (now: number) => {
          if (n >= WARMUP_FRAMES) dts.push(now - last);
          last = now;
          n++;
          if (dts.length < FRAMES) requestAnimationFrame(tick);
          else {
            const sorted = [...dts].sort((a, b) => a - b);
            const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
            resolve({
              p50: q(0.5),
              p95: q(0.95),
              max: sorted[sorted.length - 1],
              mean: dts.reduce((a, b) => a + b, 0) / dts.length,
              renderer,
              actionBar: Boolean(document.querySelector('#raid-actions .rc-action')),
              panels: document.querySelectorAll('#loot-drawer .loot-coffer, #loot-drawer .loot-satchel, #loot-drawer.loot-grid-drawer').length,
            });
          }
        };
        requestAnimationFrame(tick);
      }),
    { FRAMES, WARMUP_FRAMES },
  );

  const software = /swiftshader|llvmpipe|software/i.test(result.renderer);
  const report = { label, viewport: '1280x720', frames: FRAMES, ...result, glKind: software ? 'software' : 'hardware' };
  fs.writeFileSync(path.join(SHOT_DIR, `raid-density-${label}.json`), JSON.stringify(report, null, 2));
  console.log(`raid-density ${label}: p50 ${result.p50.toFixed(2)} ms · p95 ${result.p95.toFixed(2)} ms · max ${result.max.toFixed(1)} ms · ${report.glKind} GL (${result.renderer})`);
  expect(result.p95).toBeGreaterThan(0);
});
