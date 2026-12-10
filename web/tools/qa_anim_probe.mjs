// QA probe (headless): measures how sim facing relates to movement direction, and logs the
// per-tick move timeline (moveName / moveFrame / duration / active window) for each class.
//
//   node tools/qa_anim_probe.mjs
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:5180/';
const CMD = { LIGHT: 1 << 0, HEAVY: 1 << 1, SKILL_Q: 1 << 3, SKILL_E: 1 << 4, SKILL_R: 1 << 5, DODGE: 1 << 12 };

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(`${BASE_URL}?map=sunken_vault&models=base`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__riftide && window.__riftide.ready), { timeout: 45000 });

// 1) Facing vs movement: hold aim at yaw 0 while moving in 8 directions.
const facing = await page.evaluate(() => {
  const api = window.__riftide;
  api.selectClass('player', { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
  api.setManualStep(true);
  api.stepTicks(10, { aimYaw: 0 });
  const out = [];
  const dirs = [
    [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1],
  ];
  for (const aimYaw of [0, 1.2]) {
    for (const [mx, mz] of dirs) {
      const l = Math.hypot(mx, mz);
      const h0 = api.getTelemetry().hero;
      api.stepTicks(20, { moveX: mx / l, moveZ: mz / l, aimYaw });
      const h1 = api.getTelemetry().hero;
      const dx = h1.x - h0.x;
      const dz = h1.z - h0.z;
      const travelYaw = Math.atan2(dx, dz);
      const faceYaw = Math.atan2(h1.faceX, h1.faceZ);
      let diff = travelYaw - faceYaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      out.push({
        aimYaw,
        input: [mx, mz],
        dist: +Math.hypot(dx, dz).toFixed(3),
        travelYawDeg: +(travelYaw * 57.2958).toFixed(1),
        faceYawDeg: +(faceYaw * 57.2958).toFixed(1),
        travelMinusFaceDeg: +(diff * 57.2958).toFixed(1),
        walkSpeed: +h1.walkSpeed.toFixed(2),
      });
      api.stepTicks(12, { aimYaw });
    }
  }
  // Bots / enemies: sample every non-hero actor that is moving.
  api.selectClass('player', { allyCount: 2, rivalCount: 2, difficulty: 'normal' });
  api.setManualStep(true);
  const prev = new Map();
  const botDiffs = [];
  for (let i = 0; i < 90; i++) {
    api.stepTicks(4, { aimYaw: 0 });
    const tel = api.getTelemetry();
    for (const a of tel.actors) {
      if (!a.active || a.ko || a.id === tel.hero?.id) continue;
      const p = prev.get(a.id);
      prev.set(a.id, { x: a.x, z: a.z });
      if (!p) continue;
      const dx = a.x - p.x;
      const dz = a.z - p.z;
      if (Math.hypot(dx, dz) < 0.08 || a.moveName) continue;
      let d = Math.atan2(dx, dz) - Math.atan2(a.faceX, a.faceZ);
      d = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 57.2958;
      botDiffs.push({ kind: a.kind, team: a.team, d });
    }
  }
  const byKind = {};
  for (const b of botDiffs) {
    const k = `${b.kind}/team${b.team}`;
    const e = (byKind[k] ??= { n: 0, over30: 0, over90: 0, max: 0 });
    e.n++;
    if (b.d > 30) e.over30++;
    if (b.d > 90) e.over90++;
    e.max = Math.max(e.max, +b.d.toFixed(0));
  }
  return { hero: out, bots: byKind };
});
console.log('=== FACING vs MOVEMENT (hero) ===');
for (const r of facing.hero) console.log(JSON.stringify(r));
console.log('=== FACING vs MOVEMENT (non-hero actors while walking, |travel - face| deg) ===');
console.log(JSON.stringify(facing.bots, null, 1));

// 2) Move timelines per class.
const seqs = [
  ['light x3', [CMD.LIGHT, CMD.LIGHT, CMD.LIGHT]],
  ['heavy', [CMD.HEAVY]],
  ['Q', [CMD.SKILL_Q]],
  ['E', [CMD.SKILL_E]],
  ['R', [CMD.SKILL_R]],
  ['dodge', [CMD.DODGE]],
];
for (const classId of ['player', 'z_archer', 'wizard']) {
  console.log(`=== MOVE TIMELINE ${classId} ===`);
  for (const [label, cmds] of seqs) {
    const rows = await page.evaluate(
      ({ classId, cmds }) => {
        const api = window.__riftide;
        api.selectClass(classId, { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
        api.setManualStep(true);
        api.stepTicks(20, { aimYaw: 0 });
        const rows = [];
        let last = '';
        let cmdIdx = 0;
        let sinceCmd = 999;
        for (let t = 0; t < 260; t++) {
          let mask = 0;
          // Re-press the next input of the sequence every 14 ticks (buffered combo).
          if (cmdIdx < cmds.length && sinceCmd >= 14) {
            mask = cmds[cmdIdx++];
            sinceCmd = 0;
          }
          sinceCmd++;
          api.stepTicks(1, { aimYaw: 0, moveX: 0, moveZ: 0, cmdMask: mask });
          const h = api.getTelemetry().hero;
          const key = `${h.moveName}`;
          if (key !== last) {
            rows.push({
              t,
              move: h.moveName || '(none)',
              frame: h.moveFrame,
              dur: h.moveDuration,
              actS: h.moveActiveStart,
              actE: h.moveActiveEnd,
            });
            last = key;
          }
          if (h.moveName) rows[rows.length - 1].lastFrame = h.moveFrame;
          if (cmdIdx >= cmds.length && !h.moveName && t > 40) break;
        }
        return rows;
      },
      { classId, cmds }
    );
    console.log(`-- ${label}`);
    for (const r of rows) console.log('   ' + JSON.stringify(r));
  }
}

await browser.close();
if (errors.length) {
  console.error('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
