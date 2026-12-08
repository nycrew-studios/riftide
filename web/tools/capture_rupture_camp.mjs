/**
 * Headless Playwright visual QA & telemetry capture for playable The Rupture Camp (/rupture-camp.html).
 * Verifies 1920x1080, 1280x720, and 844x390 (?touch=1) with 0 console/page/HTTP errors.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const OUT_DIR = path.resolve(
  process.cwd(),
  '../asset_pipeline/runs/20261208_v2_run01/playable_screenshots'
);
fs.mkdirSync(OUT_DIR, { recursive: true });

const BASE_URL = process.env.RUPTURE_URL || 'http://127.0.0.1:4195/rupture-camp.html';

async function launchChromium() {
  const execPath = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  return chromium.launch({
    headless: true,
    executablePath: execPath,
    args: ['--use-gl=angle', '--use-angle=gl-egl', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
}

async function waitReady(page) {
  await page.waitForFunction(() => Boolean(window.__riftide?.ready), { timeout: 25000 });
  // Give async GLB kit & character loaders a moment to finish settling cleanly
  await page.waitForTimeout(1200);
}

async function main() {
  const browser = await launchChromium();
  const errors = [];
  const summary = {
    timestamp_utc: new Date().toISOString(),
    url: BASE_URL,
    shots: {},
    errors,
  };

  try {
    // 1. Desktop 1920x1080 tour of all 3 classes + 4 signature zones
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()}: ${r.url()}`); });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await waitReady(page);

    const snap = async (filename, fn) => {
      await page.evaluate(fn);
      await page.waitForTimeout(350);
      await page.evaluate(() => window.__riftide.renderNow());
      await page.screenshot({ path: path.join(OUT_DIR, filename) });
      const t = await page.evaluate(() => window.__riftide.getTelemetry());
      summary.shots[filename] = {
        room: t.roomName,
        drawCalls: t.drawCalls,
        triangles: t.triangles,
        actors: t.actors.length,
        tick: t.tick,
        checksum: t.checksum,
      };
      console.log(`CAPTURED ${filename} | room="${t.roomName}" calls=${t.drawCalls} tris=${t.triangles} actors=${t.actors.length}`);
    };

    // Shot 1: Explorer's Landing Camp opening straight into The Rupture Grounds (Knight hero, tent, lanterns, crates, rock walls)
    await snap('rupture_camp_01_camp_1920x1080.png', () => {
      const api = window.__riftide;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-0.6, 14.5);
      api.stepTicks(8, { moveX: 0, moveZ: -0.2, aimYaw: 0 });
    });

    // Shot 2: Standing near the west wall (same spot as user Reference 1!) proving:
    //  - Zero empty void outside perimeter walls (solid sculpted exterior cliff terrain)
    //  - Vaultbreakers-style LOS wall occlusion hiding Teal Crystal Shrine behind the wall
    //  - Smoothed rock_outcrop_01 & wall stones + baked sculpted diagonal flagstone floor
    await snap('rupture_camp_02_courtyard_knight_1920x1080.png', () => {
      const api = window.__riftide;
      api.selectClass('z_archer');
      api.setManualStep(true);
      api.teleportHero(-13.5, 6.2);
      api.stepTicks(10, { moveX: 0, moveZ: -0.4, aimYaw: -0.35 });
      api.stepTicks(6, { moveX: 0, moveZ: 0, aimYaw: -0.35 });
    });

    // Shot 3: Teal Crystal Shrine side room (Mage/Wizard hero + glowing crystal pool + bloom + mushrooms + stacked rock walls!)
    await snap('rupture_camp_03_crystal_cove_mage_1920x1080.png', () => {
      const api = window.__riftide;
      api.selectClass('wizard');
      api.setManualStep(true);
      api.teleportHero(-27.0, 0.2);
      api.stepTicks(12, { moveX: -0.5, moveZ: 0, aimYaw: -Math.PI * 0.5 });
      api.stepTicks(6, { moveX: 0, moveZ: 0, aimYaw: -Math.PI * 0.5, cmdMask: 1 << 0 });
    });

    // Shot 4: The Rupture Sanctum + live Camera Tuner HUD open (proving interactive sliders, orbit toggle & Copy Preset)
    await snap('rupture_camp_04_sanctum_ranger_1920x1080.png', () => {
      const api = window.__riftide;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(0.0, -22.5);
      api.stepTicks(10, { moveX: 0, moveZ: -0.5, aimYaw: 0 });
      api.stepTicks(6, { moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 1 << 0 });
      api.setCameraTunerOpen(true);
    });
    await page.evaluate(() => window.__riftide.setCameraTunerOpen(false));

    // Shot 5: Full open-world layout overview (showing huge open Rupture Grounds + 3 side chambers!)
    await snap('rupture_camp_07_overview_1920x1080.png', () => {
      const api = window.__riftide;
      api.setCameraOverview(true);
    });
    await page.evaluate(() => window.__riftide.setCameraOverview(false));

    // Shot 6: 1280x720 Laptop check
    await page.setViewportSize({ width: 1280, height: 720 });
    await snap('rupture_camp_05_laptop_1280x720.png', () => {
      const api = window.__riftide;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(0.0, 3.5);
      api.stepTicks(4, { moveX: 0, moveZ: -0.2, aimYaw: 0 });
    });

    await ctx.close();

    // Shot 6: Mobile landscape 844x390 (?touch=1)
    const mCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    mPage.on('console', (m) => { if (m.type() === 'error') errors.push(`[mobile] console: ${m.text()}`); });
    mPage.on('pageerror', (e) => errors.push(`[mobile] pageerror: ${String(e)}`));
    mPage.on('response', (r) => { if (r.status() >= 400) errors.push(`[mobile] HTTP ${r.status()}: ${r.url()}`); });

    await mPage.goto(`${BASE_URL}?touch=1`, { waitUntil: 'networkidle' });
    await waitReady(mPage);
    await mPage.evaluate(() => {
      const api = window.__riftide;
      api.selectClass('player');
      api.setManualStep(true);
      api.teleportHero(-0.5, 2.0);
      api.stepTicks(8, { moveX: 0, moveZ: -0.3, aimYaw: 0 });
      api.renderNow();
    });
    await mPage.waitForTimeout(350);
    await mPage.screenshot({ path: path.join(OUT_DIR, 'rupture_camp_06_mobile_844x390.png') });
    const mt = await mPage.evaluate(() => window.__riftide.getTelemetry());
    summary.shots['rupture_camp_06_mobile_844x390.png'] = {
      room: mt.roomName,
      drawCalls: mt.drawCalls,
      triangles: mt.triangles,
      actors: mt.actors.length,
    };
    console.log(`CAPTURED rupture_camp_06_mobile_844x390.png | calls=${mt.drawCalls} tris=${mt.triangles}`);
    await mCtx.close();
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'qa_summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf-8');
  console.log(`QA_DONE errors=${errors.length}`);
  if (errors.length > 0) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
