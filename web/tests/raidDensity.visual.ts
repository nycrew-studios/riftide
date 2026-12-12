// SPEC-0018 AC-6 (run by hand, not part of CI): frame time at 1280x720 with both loot panels open and the action bar running.
//   cd web && npx vite build && RAID_DENSITY_LABEL=before npx playwright test tests/raidDensity.visual.ts   (on the base commit)
//   cd web && npx vite build && RAID_DENSITY_LABEL=after  npx playwright test tests/raidDensity.visual.ts   (on this branch)
// RAID_DENSITY_FRAMES (default 600) shortens the run on a slow software renderer. Same machine, same GPU, headed for real numbers (add --headed). Headless uses SwiftShader (software GL): the report says which.
// Samples 600 requestAnimationFrame intervals with the sim free-running, prints p50 / p95 / max, and writes
// qa-screenshots/raid-density-<label>.json. The pass rule is p95(after) - p95(before) <= 1.0 ms.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { CMD } from '../src/sim/types';

const SHOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const FRAMES = Number(process.env.RAID_DENSITY_FRAMES || 600);
const WARMUP_FRAMES = 60;

test('raid density: 600 frames at 1280x720 with both loot panels open (SPEC-0018 AC-6)', async ({ page }) => {
  test.setTimeout(900_000); // software GL (SwiftShader) can take ~1 s per frame; a real GPU takes about 10 s
  const label = process.env.RAID_DENSITY_LABEL || 'run';
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?map=citadel_grounds&trace=1');
  await page.waitForFunction(() => Boolean((window as unknown as { __riftide?: { ready?: boolean } }).__riftide?.ready), undefined, { timeout: 20_000 });

  const opened = await page.evaluate(() => {
    const api = window.__riftide!;
    api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setManualStep(true);
    api.teleportHero(1.0, 1.4);
    const ok = api.openNearestChestDrawer!();
    // The chest search can finish before sampling starts. Drive the HUD through the same
    // trace-only status override as Gate 6. This is a rendering workload, not a raid action.
    api.setDebugRaidStatus!({ heroRevivingSlot: 1, heroRevivingProgress: 0.1 });
    api.setManualStep(false); // free-running: the real frame loop, not stepped
    return ok;
  });
  expect(opened).toBe(true);
  await expect(page.locator('#loot-drawer')).not.toHaveClass(/hidden/);
  const panels = page.locator('#loot-drawer .loot-coffer, #loot-drawer .loot-satchel');
  const bar = page.locator('#raid-actions [data-action="reviving"]');
  await expect(panels.filter({ visible: true })).toHaveCount(2);
  await expect(bar).toBeVisible();

  const result = await page.evaluate(
    ({ FRAMES, WARMUP_FRAMES }) =>
      new Promise<{ p50: number; p95: number; max: number; mean: number; renderer: string; actionBar: boolean; panels: number; fillChanges: number }>((resolve, reject) => {
        const fill = document.querySelector<HTMLElement>('#raid-actions [data-action="reviving"] .rc-action__fill')!;
        const drawer = document.querySelector('#loot-drawer')!;
        const panels = [...drawer.querySelectorAll('.loot-coffer, .loot-satchel')];
        const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        const renderer = gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
        const dts: number[] = [];
        let last = performance.now();
        let n = 0;
        let previousFill = fill.style.transform;
        let fillChanges = 0;
        const tick = (now: number) => {
          if (!fill.isConnected || drawer.classList.contains('hidden') || panels.some(p => !p.isConnected || p.classList.contains('hidden'))) {
            reject(new Error('Raid density workload disappeared at frame ' + n));
            return;
          }
          window.__riftide!.setDebugRaidStatus!({
            heroRevivingSlot: 1, heroRevivingProgress: 0.1 + 0.8 * n / (WARMUP_FRAMES + FRAMES),
          });
          if (n >= WARMUP_FRAMES && previousFill !== fill.style.transform) fillChanges++;
          previousFill = fill.style.transform;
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
              actionBar: fill.isConnected,
              panels: panels.length,
              fillChanges,
            });
          }
        };
        requestAnimationFrame(tick);
      }),
    { FRAMES, WARMUP_FRAMES },
  );

  const software = /swiftshader|llvmpipe|software/i.test(result.renderer);
  await expect(bar).toBeVisible();
  await expect(panels.filter({ visible: true })).toHaveCount(2);
  expect(result.fillChanges).toBeGreaterThan(0);
  const report = { label, viewport: '1280x720', frames: FRAMES, workload: 'trace-revive', ...result, glKind: software ? 'software' : 'hardware' };
  await page.screenshot({ path: path.join(SHOT_DIR, `raid-density-${label}.png`) });
  fs.writeFileSync(path.join(SHOT_DIR, `raid-density-${label}.json`), JSON.stringify(report, null, 2));
  console.log(`raid-density ${label}: p50 ${result.p50.toFixed(2)} ms · p95 ${result.p95.toFixed(2)} ms · max ${result.max.toFixed(1)} ms · ${report.glKind} GL (${result.renderer})`);
  expect(result.p95).toBeGreaterThan(0);
});

/** SPEC-0026 AC-6. Keep the Mage's real burst on screen during the rival's windup.
 * Spawn the rival after the burst so the launch cannot cancel the attack. */
async function captureWindup(page: Page, x: number, z: number, filename: string) {
  const result = await page.evaluate(({ x, z, nova, light }) => {
    const api = window.__riftide!;
    const trace = window.__riftideTrace!;
    api.selectClass('wizard', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    api.setManualStep(true);
    api.teleportHero(x - 1.2, z);
    api.stepTicks(5, { aimYaw: -Math.PI / 2 }); // Look east at the rival, with normal fog enabled.
    const abi = api.scenario!()!;
    const hero = api.getTelemetry().hero!;
    const ally = abi.spawnPlayer('player', 1, x, z + 1.3, 0, true);
    if (ally < 0) throw new Error('Missing doorway ally');
    trace.clear();
    api.stepTicks(1, { cmdMask: 1 << nova, aimYaw: -Math.PI / 2 });
    const burst = () => trace.entries().find(e => e.actor === hero.id && e.kind === 'vfx' && e.id === 'class_skill:wz_nova');
    for (let i = 0; i < 90 && !burst(); i++) api.stepTicks(1);
    const effect = burst();
    if (!effect) throw new Error('The Mage did not release Nova');

    const rival = abi.spawnPlayer('player', 2, x + 1.5, z, 90, true);
    if (rival < 0) throw new Error('Missing doorway rival');
    api.stepTicks(1);
    const aim = { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2 };
    abi.queueInput(rival, { ...aim, cmdMask: 1 << light });
    api.stepTicks(1);
    const start = api.getTelemetry().actors.find(a => a.id === rival)!;
    const remaining = start.moveActiveStart - start.moveFrame;
    if (remaining < 1) throw new Error('Missing rival windup');
    for (let i = 1; i < remaining; i++) {
      abi.queueInput(rival, { ...aim, cmdMask: 0 });
      api.stepTicks(1);
    }
    const state = api.getTelemetry();
    const actor = state.actors.find(a => a.id === rival)!;
    const arc = state.activeShapes.find(s => s.actorId === rival && !s.isHurtbox && s.kind === 2);
    return {
      move: actor.moveName, frame: actor.moveFrame, activeStart: actor.moveActiveStart,
      burstAge: state.tick - effect.tick, arc,
    };
  }, { x, z, nova: CMD.SKILL_R, light: CMD.LIGHT });
  await page.screenshot({ path: path.join(SHOT_DIR, filename) });
  expect(result.move).toBe('light_1');
  expect(result.frame).toBe(result.activeStart - 1);
  expect(result.arc?.active).toBe(false);
  expect(result.arc!.radius).toBeGreaterThan(result.arc!.inner);
  expect(result.arc!.angleTo).toBeGreaterThan(result.arc!.angleFrom);
  expect(result.burstAge).toBeLessThan(0.33 * 60); // The Nova dome lasts 0.33 s.
}

// The two south hall entrances have the same width and face north.
// Use the authored doorway centre so the same fight runs on dark and pale floors.
for (const [map, entrance] of [
  ['citadel_grounds', 'd_gate_shall'],
  ['citadel_grounds_2', 'd_court__gate_s'],
] as const) {
  for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
    test(`SPEC-0026 AC-3: crowded doorway on ${map} at ${width}x${height}`, async ({ page }) => {
      const source = JSON.parse(fs.readFileSync(path.resolve(SHOT_DIR, '../maps', map + '.map.json'), 'utf8'));
      const door = source.doorways.find((d: { id: string }) => d.id === entrance);
      expect(door?.axis).toBe('z');
      const x = (door.gx + door.gw / 2) * source.tileSize;
      const z = (door.gz + door.gd / 2) * source.tileSize;
      await page.setViewportSize({ width, height });
      await page.goto(`/?map=${map}&trace=1&models=base${width === 844 ? '&touch=1' : ''}`);
      await page.waitForFunction(() => window.__riftide?.ready);
      const scene = await page.evaluate(async ({ x, z }) => {
        const api = window.__riftide!;
        api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
        api.setManualStep(true);
        api.teleportHero(x - 1.2, z);
        api.stepTicks(1);
        const abi = api.scenario!()!;
        const ally = abi.spawnPlayer('player', 1, x, z, 180, true);
        const support = abi.spawnPlayer('wizard', 1, x, z + 1.3, 0, true);
        const rival = abi.spawnPlayer('player', 2, x + 1.5, z, 90, true);
        if (Math.min(ally, support, rival) < 0) throw new Error('Missing doorway participant');
        api.stepTicks(1);
        abi.setHp(ally, 1);
        let hit = false;
        for (let i = 0; i < 180 && !abi.down(ally).down; i++) {
          abi.queueInput(rival, { moveX: 0, moveZ: 0, aimYaw: Math.PI / 2, cmdMask: i % 20 === 0 ? 1 : 0 });
          api.stepTicks(1);
          hit ||= abi.rawEvents().some(e => e.name === 'hit' && e.actor === rival && e.other === ally);
        }
        await document.fonts.ready;
        // Keep the first hit visible at the peak of its text animation.
        for (let i = 0; i < 4; i++) api.renderNow();
        const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(el => {
          const style = getComputedStyle(el);
          return el.getBoundingClientRect().width > 0 && style.visibility === 'visible' && Number(style.opacity) > 0;
        });
        const names = visible('.bot-nameplate');
        const damage = visible('.raid-float[data-damage]');
        const labels = [...names, ...visible('.gear-tier-pip')];
        const blockers = [...labels, ...damage, ...visible('#finisher-warning'), ...visible('.compass-pip:not(.hidden)')];
        const overlaps: string[] = [];
        // The camera centres this doorway fight on the player. Protect the middle of the silhouette.
        const cx = innerWidth / 2, cy = innerHeight / 2;
        for (const number of damage) {
          const a = number.getBoundingClientRect();
          if (a.left < cx + 8 && a.right > cx - 8 && a.top < cy + 8 && a.bottom > cy - 8) {
            overlaps.push(number.textContent + ' / player centre');
          }
          for (const other of damage) {
            if (number === other) continue;
            const b = other.getBoundingClientRect();
            if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
              overlaps.push(number.textContent + ' / ' + other.textContent);
            }
          }
        }
        for (const name of labels) {
          const a = name.getBoundingClientRect();
          for (const other of blockers) {
            if (name === other) continue;
            const b = other.getBoundingClientRect();
            if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
              overlaps.push(name.textContent + ' / ' + other.textContent);
            }
          }
        }
        return {
          hit, downed: abi.down(ally).down, damage: damage.length, overlaps,
          names: names.map(el => el.textContent),
          distress: visible('.bot-nameplate.downed').length,
          compact: visible('.bot-nameplate[data-compact]').map(el => ({ text: el.innerText, title: el.title })),
        };
      }, { x, z });
      await page.screenshot({ path: path.join(SHOT_DIR, `doorway-${map}-${width}x${height}.png`) });
      const why = JSON.stringify(scene);
      expect(scene.hit && scene.downed, why).toBe(true);
      expect(scene.damage, why).toBeGreaterThan(0);
      expect(scene.names.length, why).toBeGreaterThanOrEqual(2);
      expect(scene.distress, why).toBe(1);
      expect(scene.compact.length, why).toBeGreaterThan(0);
      for (const { text, title } of scene.compact) {
        expect(title.length, why).toBeGreaterThan(text.length);
        expect(title, why).toContain('(');
      }
      expect(scene.overlaps, why).toEqual([]);
      await captureWindup(page, x, z, `windup-${map}-${width}x${height}.png`);
    });
  }
}

// The doorway rivals are human slots. Use the Vault's bot fight for paired names and equipment tiers.
for (const [width, height] of [[1920, 1080], [1280, 720], [844, 390]]) {
  test(`SPEC-0021 AC-69: rival teams and gear in the Vault at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/?map=sunken_vault&trace=1${width === 844 ? '&touch=1' : ''}`);
    await page.waitForFunction(() => window.__riftide?.ready);
    const scene = await page.evaluate(async () => {
      const api = window.__riftide!;
      api.setManualStep(true);
      api.selectClass('player', { allyCount: 0, rivalCount: 9, difficulty: 'hard' });
      api.setTorchFog(false);
      api.setLosOcclusion(true);
      for (let i = 0; i < 6; i++) api.stepTicks(5);
      await document.fonts.ready;
      api.renderNow();
      const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
        .filter(el => el.offsetWidth && getComputedStyle(el).visibility === 'visible');
      const names = visible('.bot-nameplate.rival');
      const tiers = visible('.gear-tier-pip');
      const labels = [...names, ...tiers];
      const blockers = [...labels, ...visible('.compass-pip:not(.hidden), .hud-tr, .hud-bl, .raid-float[data-damage]')];
      const overlaps: string[] = [];
      for (const label of labels) {
        const a = label.getBoundingClientRect();
        for (const other of blockers) {
          if (other === label) continue;
          const b = other.getBoundingClientRect();
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
            overlaps.push(label.textContent + ' / ' + other.textContent);
          }
        }
      }
      return {
        overlaps,
        pairs: names.map(name => {
          const tier = tiers.find(p => p.dataset.actorId === name.dataset.actorId);
          return { team: name.textContent, tier: tier?.textContent, description: tier?.getAttribute('aria-label') };
        }),
      };
    });
    await page.screenshot({ path: path.join(SHOT_DIR, `rival-gear-${width}x${height}.png`) });
    const why = JSON.stringify(scene);
    expect(scene.overlaps, why).toEqual([]);
    expect(scene.pairs, why).toHaveLength(3);
    for (const pair of scene.pairs) {
      expect(pair.team, why).toMatch(/ · Team \d+/);
      expect(pair.tier, why).toMatch(/^T[1-5]$/);
      expect(pair.description, why).toMatch(/^Gear tier [1-5] · /);
    }
  });
}
