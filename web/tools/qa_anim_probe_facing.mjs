// QA probe (headless): per-tick sim facing behaviour.
//  - hero: how fast does faceX/faceZ turn when the move input reverses / when only the aim changes?
//  - non-hero actors: while the locomotion clip would be playing (no move, no hit reaction,
//    walkSpeed > 0.35), how far is the travel direction from the facing direction?
//
//   node tools/qa_anim_probe_facing.mjs
import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
await page.goto('http://127.0.0.1:5180/?map=sunken_vault&models=base', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__riftide && window.__riftide.ready), { timeout: 45000 });

const res = await page.evaluate(() => {
  const api = window.__riftide;
  const deg = (r) => +(r * 57.2958).toFixed(1);
  api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
  api.setManualStep(true);
  api.stepTicks(10, { aimYaw: 0 });
  const trace = (label, ticks, input) => {
    const rows = [];
    for (let i = 0; i < ticks; i++) {
      api.stepTicks(1, input);
      const h = api.getTelemetry().hero;
      rows.push(deg(Math.atan2(h.faceX, h.faceZ)));
    }
    return { label, faceYawDegPerTick: rows };
  };
  const hero = [];
  hero.push(trace('idle, aim 0', 4, { aimYaw: 0 }));
  hero.push(trace('idle, aim +90 (aim only, no move)', 8, { aimYaw: Math.PI / 2 }));
  hero.push(trace('idle, aim 180 (aim only)', 8, { aimYaw: Math.PI }));
  hero.push(trace('move +Z, aim 180', 8, { moveZ: 1, aimYaw: Math.PI }));
  hero.push(trace('reverse: move -Z, aim 180', 8, { moveZ: -1, aimYaw: Math.PI }));
  hero.push(trace('move +X, aim 180', 8, { moveX: 1, aimYaw: Math.PI }));
  hero.push(trace('stop, aim 180', 8, { aimYaw: Math.PI }));

  // Largest per-tick facing change seen for any actor in a populated raid, plus backwards-walk stats.
  api.selectClass('player', { allyCount: 2, rivalCount: 2, difficulty: 'normal' });
  api.setManualStep(true);
  const prev = new Map();
  const stats = {};
  for (let i = 0; i < 1500; i++) {
    api.stepTicks(1, { aimYaw: 0 });
    const tel = api.getTelemetry();
    for (const a of tel.actors) {
      if (!a.active || a.ko) continue;
      const p = prev.get(a.id);
      const yaw = Math.atan2(a.faceX, a.faceZ);
      prev.set(a.id, { x: a.x, z: a.z, yaw });
      if (!p || a.id === tel.hero?.id) continue;
      const key = `${a.kind}/team${a.team}`;
      const e = (stats[key] ??= {
        locoTicks: 0, locoOver45: 0, locoOver120: 0, maxYawStepDeg: 0, yawStepsOver30: 0, ticks: 0,
      });
      e.ticks++;
      let dy = yaw - p.yaw;
      dy = Math.abs(Math.atan2(Math.sin(dy), Math.cos(dy))) * 57.2958;
      if (dy > e.maxYawStepDeg) e.maxYawStepDeg = +dy.toFixed(0);
      if (dy > 30) e.yawStepsOver30++;
      const dx = a.x - p.x;
      const dz = a.z - p.z;
      const sp = Math.hypot(dx, dz) * 60;
      if (a.moveName || a.reactPhase > 0 || a.walkSpeed <= 0.35 || sp < 0.5) continue;
      let d = Math.atan2(dx, dz) - yaw;
      d = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 57.2958;
      e.locoTicks++;
      if (d > 45) e.locoOver45++;
      if (d > 120) e.locoOver120++;
    }
  }
  return { hero, stats };
});
console.log('=== HERO per-tick facing yaw (deg) ===');
for (const r of res.hero) console.log(`${r.label}: ${r.faceYawDegPerTick.join(', ')}`);
console.log('=== NON-HERO actors over 1500 ticks ===');
console.log(JSON.stringify(res.stats, null, 1));
await browser.close();
