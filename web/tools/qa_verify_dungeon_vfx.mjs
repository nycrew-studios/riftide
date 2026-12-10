import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

const BASE_URL = 'http://127.0.0.1:5180/';
const OUT_DIR = path.resolve('qa-screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const CMD = {
  LIGHT: 1 << 0,
  HEAVY: 1 << 1,
  SKILL_Q: 1 << 3,
  SKILL_E: 1 << 4,
  SKILL_R: 1 << 5,
  DODGE_FORWARD: 1 << 12,
};

async function waitReady(page) {
  await page.waitForFunction(() => Boolean(window.__riftide && window.__riftide.ready), { timeout: 30000 });
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    channel: 'chrome',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });

  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon')) {
      errors.push(`HTTP ${res.status()}: ${res.url()}`);
    }
  });

  // Load with Citadel Grounds 2 + Base Hero pack
  await page.goto(`${BASE_URL}?map=citadel_grounds_2&pack=base`, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await page.evaluate(async () => {
    await window.__riftide.setMap('citadel_grounds_2');
    await window.__riftide.setHeroModelPack('base');
    window.__riftide.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    window.__riftide.setManualStep(true);
    window.__riftide.stepTicks(6);
  });
  await page.waitForTimeout(350);

  // 1) Full Linear Dungeon Overview (torchFog disabled automatically in overviewMode)
  await page.evaluate(() => {
    window.__riftide.setCameraOverview(true);
    window.__riftide.renderNow();
  });
  await page.waitForTimeout(200);
  const tOverview = await page.evaluate(() => window.__riftide.getTelemetry());
  await page.screenshot({ path: path.join(OUT_DIR, '01_dungeon_overview.png') });
  console.log('[01_dungeon_overview]', { drawCalls: tOverview.drawCalls, triangles: tOverview.triangles });

  await page.evaluate(() => {
    window.__riftide.setCameraOverview(false);
    window.__riftide.renderNow();
  });

  // 2) Landmark: Broken Causeway Chasm Bridge (Pilgrim's Gate -> Hall of Ash)
  await page.evaluate(() => {
    window.__riftide.teleportHero(-38, 30);
    window.__riftide.stepTicks(4, { aimYaw: Math.PI });
    window.__riftide.renderNow();
  });
  await page.waitForTimeout(200);
  const tBridge = await page.evaluate(() => window.__riftide.getTelemetry());
  await page.screenshot({ path: path.join(OUT_DIR, '02_dungeon_causeway_bridge.png') });
  console.log('[02_dungeon_causeway_bridge]', { drawCalls: tBridge.drawCalls, triangles: tBridge.triangles });

  // 3) Landmark: Sovereign Abyss Boss Cathedral (cruciform hall + glowing rune + pillars)
  await page.evaluate(() => {
    window.__riftide.teleportHero(2, -96);
    window.__riftide.stepTicks(4, { aimYaw: Math.PI });
    window.__riftide.renderNow();
  });
  await page.waitForTimeout(200);
  const tCath = await page.evaluate(() => window.__riftide.getTelemetry());
  await page.screenshot({ path: path.join(OUT_DIR, '03_dungeon_cathedral.png') });
  console.log('[03_dungeon_cathedral]', { drawCalls: tCath.drawCalls, triangles: tCath.triangles });

  // Helper to capture an isolated Base Hero class skill cleanly
  async function captureSkill(filename, classId, cmd, aimYaw, ticksAfterStart, renderFrames = 10) {
    await page.evaluate(async ({ classId, cmd, aimYaw, ticksAfterStart, renderFrames }) => {
      window.__riftide.selectClass(classId, { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      await window.__riftide.setHeroModelPack('base');
      window.__riftide.setManualStep(true);
      // Clean spacious Pilgrim's Gate / Hall of Ash clearing with zero enemy interference
      window.__riftide.teleportHero(-38, 52);
      window.__riftide.stepTicks(2, { aimYaw });
      window.__riftide.stepTicks(ticksAfterStart, { aimYaw, cmdMask: cmd });
      for (let i = 0; i < renderFrames; i++) window.__riftide.renderNow();
    }, { classId, cmd, aimYaw, ticksAfterStart, renderFrames });
    await page.waitForTimeout(160);
    const t = await page.evaluate(() => window.__riftide.getTelemetry());
    await page.screenshot({ path: path.join(OUT_DIR, filename) });
    console.log(`[${filename}]`, { drawCalls: t.drawCalls, triangles: t.triangles, move: t.hero?.moveName });
  }

  // 4) Base Knight — Q (Leaping Strike)
  await captureSkill('04_knight_q_leap_vfx.png', 'player', CMD.SKILL_Q, 0.5, 12, 8);

  // 5) Base Knight — R (Whirling Blade)
  await captureSkill('05_knight_r_whirlwind_vfx.png', 'player', CMD.SKILL_R, 0.5, 10, 10);

  // 6) Base Ranger — Q (Piercing Arrow)
  await captureSkill('06_ranger_q_piercing_vfx.png', 'z_archer', CMD.SKILL_Q, 0.55, 10, 6);

  // 7) Base Ranger — R (Nature Barrage)
  await captureSkill('07_ranger_r_barrage_vfx.png', 'z_archer', CMD.SKILL_R, 0.55, 10, 10);

  // 8) Base Mage — Q (Starfall)
  await captureSkill('08_mage_q_starfall_vfx.png', 'wizard', CMD.SKILL_Q, 0.55, 10, 10);

  // 9) Base Mage — R (Sanctuary Nova)
  await captureSkill('09_mage_r_nova_vfx.png', 'wizard', CMD.SKILL_R, 0.55, 10, 10);

  // 10) 1280x720 desktop gate — Sunken Crossroads hub (where both side chasm bridges branch!)
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    window.__riftide.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    window.__riftide.setManualStep(true);
    window.__riftide.teleportHero(2, -24);
    window.__riftide.stepTicks(4, { aimYaw: Math.PI });
    window.__riftide.renderNow();
  });
  await page.waitForTimeout(200);
  const t720 = await page.evaluate(() => window.__riftide.getTelemetry());
  await page.screenshot({ path: path.join(OUT_DIR, '10_desktop_1280x720.png') });
  console.log('[10_desktop_1280x720]', { drawCalls: t720.drawCalls, triangles: t720.triangles });

  // 11) 844x390 (?touch=1) mobile landscape gate
  const mobileCtx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
  const mPage = await mobileCtx.newPage();
  mPage.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`mobile console.error: ${msg.text()}`);
  });
  mPage.on('pageerror', (err) => errors.push(`mobile pageerror: ${err.message}`));
  await mPage.goto(`${BASE_URL}?map=citadel_grounds_2&pack=base&touch=1`, { waitUntil: 'domcontentloaded' });
  await waitReady(mPage);
  await mPage.evaluate(async (cmd) => {
    await window.__riftide.setMap('citadel_grounds_2');
    await window.__riftide.setHeroModelPack('base');
    window.__riftide.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
    window.__riftide.setManualStep(true);
    window.__riftide.teleportHero(-38, 12);
    window.__riftide.stepTicks(10, { aimYaw: 0.4, cmdMask: cmd });
    for (let i = 0; i < 8; i++) window.__riftide.renderNow();
  }, CMD.SKILL_R);
  await mPage.waitForTimeout(250);
  const tMobile = await mPage.evaluate(() => window.__riftide.getTelemetry());
  await mPage.screenshot({ path: path.join(OUT_DIR, '11_mobile_844x390_touch.png') });
  console.log('[11_mobile_844x390_touch]', { drawCalls: tMobile.drawCalls, triangles: tMobile.triangles });

  await browser.close();

  if (errors.length > 0) {
    console.error('ERRORS DETECTED:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('ALL QA CAPTURES SUCCEEDED WITH ZERO ERRORS!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
