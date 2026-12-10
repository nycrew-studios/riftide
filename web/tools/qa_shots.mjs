// Headless multi-shot capture helper for visual QA (no desktop popups).
//
//   node tools/qa_shots.mjs --params "map=citadel_grounds_2&style=dd" --prefix base_dd \
//        --shots "start:-38,52;overview;hall:-38,10" [--size 1920x1080] [--class player]
//        [--allies 0] [--rivals 0] [--touch] [--settle 6]
//
// Each shot is `name:x,z` (teleport hero there) or the literal `overview` (whole-map top-down).
// Prints draw calls / triangles per shot and exits 1 on any console / page / HTTP error.
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const BASE_URL = opt('base', 'http://127.0.0.1:5180/');
const PARAMS = opt('params', 'map=citadel_grounds_2&style=dd');
const PREFIX = opt('prefix', 'shot');
const [W, H] = opt('size', '1920x1080').split('x').map(Number);
const CLASS_ID = opt('class', 'player');
const ALLIES = Number(opt('allies', '0'));
const RIVALS = Number(opt('rivals', '0'));
const SETTLE = Number(opt('settle', '6'));
const TOUCH = flag('touch');
const OUT_DIR = path.resolve(opt('out', 'qa-screenshots'));
const SHOTS = opt('shots', 'start').split(';').map((s) => s.trim()).filter(Boolean);

fs.mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: TOUCH });
const page = await context.newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('response', (res) => {
  if (res.status() >= 400 && !res.url().includes('favicon')) errors.push(`HTTP ${res.status()}: ${res.url()}`);
});

const url = `${BASE_URL}?${PARAMS}${TOUCH ? '&touch=1' : ''}`;
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__riftide && window.__riftide.ready), undefined, { timeout: 120000 });
await page.evaluate(
  ({ classId, allies, rivals }) => {
    window.__riftide.selectClass(classId, { allyCount: allies, rivalCount: rivals, difficulty: 'normal' });
    window.__riftide.setManualStep(true);
    window.__riftide.stepTicks(6);
  },
  { classId: CLASS_ID, allies: ALLIES, rivals: RIVALS }
);
// Async GLB kits / textures finish loading after the first frames
await page.waitForTimeout(2500);

let idx = 0;
for (const shot of SHOTS) {
  idx++;
  const [name, coords] = shot.split(':');
  const isOverview = name === 'overview' && !coords;
  await page.evaluate(
    ({ isOverview, coords, settle }) => {
      const api = window.__riftide;
      api.setCameraOverview(isOverview);
      if (!isOverview && coords) {
        const [x, z] = coords.split(',').map(Number);
        api.teleportHero(x, z);
        api.stepTicks(4, { aimYaw: Math.PI });
      }
      for (let i = 0; i < settle; i++) api.renderNow();
    },
    { isOverview, coords: coords ?? '', settle: SETTLE }
  );
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__riftide.renderNow());
  const t = await page.evaluate(() => {
    const tel = window.__riftide.getTelemetry();
    return {
      drawCalls: tel.drawCalls,
      triangles: tel.triangles,
      room: tel.roomName,
      hero: tel.hero ? { x: +tel.hero.x.toFixed(2), z: +tel.hero.z.toFixed(2) } : null,
      actors: tel.actors.length,
    };
  });
  const file = path.join(OUT_DIR, `${PREFIX}_${String(idx).padStart(2, '0')}_${name}.png`);
  await page.screenshot({ path: file });
  console.log(`[${path.basename(file)}]`, JSON.stringify(t));
}

await browser.close();
if (errors.length > 0) {
  console.error(`ERRORS (${errors.length}):\n` + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log('OK: zero console/page/HTTP errors');
