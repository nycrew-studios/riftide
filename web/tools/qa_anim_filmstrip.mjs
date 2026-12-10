// Headless animation QA: steps the sim one tick per rendered frame through scripted input
// sequences, records the hero's weapon-tip world position every tick and a cropped screenshot
// every N ticks. Frames + a JSON timeline are written to qa-screenshots/anim_frames/<tag>/...;
// tools/qa_anim_contact_sheet.py turns them into contact sheets and tools/qa_anim_tip_report.py
// compares two tags numerically.
//
//   node tools/qa_anim_filmstrip.mjs --tag after  --animblend 1 [--packs base,league]
//        [--classes player,z_archer,wizard] [--seqs combo,run_attack_run,dodge,skills]
//        [--noshots] [--resume]
//   node tools/qa_anim_filmstrip.mjs --tag before --animblend 0
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const TAG = opt('tag', 'after');
const ANIMBLEND = opt('animblend', '1');
const PACKS = opt('packs', 'base,league').split(',');
const CLASSES = opt('classes', 'player,z_archer,wizard').split(',');
const SEQS = opt('seqs', 'combo,run_attack_run,dodge,turn_attack,skills').split(',');
const NOSHOTS = args.includes('--noshots');
const RESUME = args.includes('--resume');
const SHOT_EVERY = Number(opt('every', '2'));
const CROP = Number(opt('crop', '170'));
const ZOOM_NOTCHES = Number(opt('zoom', '9'));
// The hero FACES this yaw. The sim aims attacks at aimYaw + pi, so the aim input is FACE - pi and
// attacking does not turn the hero (the 'turn_attack' sequence deliberately aims the other way).
const FACE = Number(opt('face', '1.05'));
const AIM = FACE - Math.PI;
const OUT_ROOT = path.resolve('qa-screenshots', 'anim_frames', TAG);
fs.mkdirSync(OUT_ROOT, { recursive: true });

const CMD = { LIGHT: 1 << 0, HEAVY: 1 << 1, Q: 1 << 3, E: 1 << 4, R: 1 << 5, DODGE: 1 << 12 };
const dirX = Math.sin(FACE);
const dirZ = Math.cos(FACE);
const idle = (n) => ({ n });
const run = (n) => ({ n, moveX: dirX, moveZ: dirZ });
const press = (cmd, extra = {}) => ({ n: 1, cmd, ...extra });

// Each sequence is a list of steps {n ticks, moveX, moveZ, cmd on the first tick}.
// `untilIdle` keeps stepping (with the same movement input) until the hero has no move.
const SEQUENCES = {
  combo: [idle(6), press(CMD.LIGHT), idle(13), press(CMD.LIGHT), idle(13), press(CMD.LIGHT), { untilIdle: true }, idle(14)],
  run_attack_run: [run(16), press(CMD.LIGHT, { moveX: dirX, moveZ: dirZ }), { untilIdle: true, moveX: dirX, moveZ: dirZ }, run(18)],
  dodge: [run(10), press(CMD.DODGE, { moveX: dirX, moveZ: dirZ }), { untilIdle: true, moveX: dirX, moveZ: dirZ }, run(14)],
  // Stand facing FACE, then attack with the aim pointing the opposite way: the sim flips the facing 180 deg.
  turn_attack: [idle(6), press(CMD.LIGHT, { aim: FACE }), { untilIdle: true, aim: FACE }, idle(12)],
  skill_heavy: [idle(4), press(CMD.HEAVY), { untilIdle: true }, idle(10)],
  skill_q: [idle(4), press(CMD.Q), { untilIdle: true }, idle(10)],
  skill_e: [idle(4), press(CMD.E), { untilIdle: true }, idle(10)],
  skill_r: [idle(4), press(CMD.R), { untilIdle: true }, idle(10)],
};
const seqNames = SEQS.flatMap((s) => (s === 'skills' ? ['skill_heavy', 'skill_q', 'skill_e', 'skill_r'] : [s]));

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
// Tall viewport + deviceScaleFactor 2 + max wheel zoom-in: the hero is ~150 px tall in the crops.
// (--noshots only needs telemetry, so it renders a small 1x viewport to run fast.)
const VIEW_W = NOSHOTS ? 420 : 700;
const VIEW_H = NOSHOTS ? 300 : 1000;
const context = await browser.newContext({
  viewport: { width: VIEW_W, height: VIEW_H },
  deviceScaleFactor: NOSHOTS ? 1 : 2,
});
// The camera tuner persists its zoom in localStorage: start every page load from the defaults so
// the wheel zoom below always lands on the same framing.
await context.addInitScript(() => {
  try {
    window.localStorage.clear();
  } catch {
    // storage unavailable
  }
});
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

let zoomedIn = false;
const loadPage = async () => {
  zoomedIn = false;
  // The shared dev server can be slow right after someone saves a file: be patient and retry.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(`http://127.0.0.1:5180/?map=sunken_vault&models=base&animqa=1&animblend=${ANIMBLEND}`, {
        waitUntil: 'domcontentloaded',
        timeout: 120000,
      });
      await page.waitForFunction(() => Boolean(window.__riftide && window.__riftide.ready), { timeout: 120000 });
      return;
    } catch (err) {
      if (attempt >= 4) throw err;
      console.log(`page load failed (${String(err?.message ?? err).split('\n')[0]}), retrying (${attempt})`);
      await page.waitForTimeout(3000);
    }
  }
};
await loadPage();

const captureSequence = async (pack, classId, steps, dir) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  await page.evaluate(
    async ({ pack, classId, aim, face }) => {
      const api = window.__riftide;
      await api.setHeroModelPack(pack);
      api.selectClass(classId, { allyCount: 0, rivalCount: 0, difficulty: 'normal' });
      api.setManualStep(true);
      // Settle: face the aim direction by walking a few ticks, then stand still.
      const dx = Math.sin(face);
      const dz = Math.cos(face);
      for (let i = 0; i < 6; i++) api.stepTicks(1, { moveX: dx, moveZ: dz, aimYaw: aim });
      for (let i = 0; i < 40; i++) api.stepTicks(1, { aimYaw: aim });
    },
    { pack, classId, aim: AIM, face: FACE }
  );
  // Zoom the gameplay camera all the way in (wheel = -0.06 per notch, min 0.58), then let it ease.
  // The zoom persists for the lifetime of the page, so it is applied once per page load.
  if (!zoomedIn) {
    await page.mouse.move(VIEW_W / 2, VIEW_H / 2);
    for (let i = 0; i < ZOOM_NOTCHES; i++) await page.mouse.wheel(0, -120);
    zoomedIn = true;
  }
  await page.evaluate((aim) => {
    for (let i = 0; i < 50; i++) window.__riftide.stepTicks(1, { aimYaw: aim });
  }, AIM);
  await page.waitForTimeout(300);

  const rows = [];
  let tick = 0;
  const doTick = async (input, cmd) => {
    const row = await page.evaluate(
      ({ input, cmd, aim }) => {
        const api = window.__riftide;
        api.stepTicks(1, { moveX: input.moveX ?? 0, moveZ: input.moveZ ?? 0, aimYaw: input.aim ?? aim, cmdMask: cmd ?? 0 });
        const t = api.getTelemetry();
        const h = t.hero;
        const qa = window.__riftideAnimQA?.get(h.id) ?? null;
        return {
          hand: qa?.hand ?? null, handBone: qa?.handBone ?? '', visualYaw: qa?.visualYaw ?? null, clip: qa?.clip ?? '',
          weightSum: qa?.weightSum ?? null, blended: qa?.blendedActions ?? null,
          move: h.moveName, frame: h.moveFrame, dur: h.moveDuration, aS: h.moveActiveStart, aE: h.moveActiveEnd,
          x: h.x, y: h.y, z: h.z, faceX: h.faceX, faceZ: h.faceZ, walk: h.walkSpeed, react: h.reactPhase,
          tip: t.weaponTipPos, sx: t.heroScreenPos?.x ?? 0, sy: t.heroScreenPos?.y ?? 0,
        };
      },
      { input, cmd, aim: AIM }
    );
    row.tick = tick;
    row.cmd = cmd ?? 0;
    if (!NOSHOTS && tick % SHOT_EVERY === 0) {
      const half = CROP / 2;
      const cx = Math.max(half, Math.min(VIEW_W - half, row.sx));
      const cy = Math.max(half, Math.min(VIEW_H - half, row.sy - 6));
      row.shot = `f${String(tick).padStart(3, '0')}.png`;
      await page.screenshot({
        path: path.join(dir, row.shot),
        clip: { x: cx - half, y: cy - half, width: CROP, height: CROP },
        timeout: 120000,
      });
    }
    rows.push(row);
    tick++;
    return row;
  };

  for (const st of steps) {
    if (st.untilIdle) {
      let guard = 0;
      let last = rows[rows.length - 1];
      // Let the pressed command start a move first, then run it to completion.
      while (guard++ < 8 && !last.move) last = await doTick(st, 0);
      while (guard++ < 260 && last.move) last = await doTick(st, 0);
    } else {
      for (let i = 0; i < st.n; i++) await doTick(st, i === 0 ? st.cmd : 0);
    }
  }
  return rows;
};

const summary = [];
for (const pack of PACKS) {
  for (const classId of CLASSES) {
    for (const seqName of seqNames) {
      const steps = SEQUENCES[seqName];
      if (!steps) throw new Error(`unknown sequence ${seqName}`);
      const id = `${pack}_${classId}_${seqName}`;
      const dir = path.join(OUT_ROOT, id);
      if (RESUME && fs.existsSync(path.join(dir, 'timeline.json'))) {
        console.log(`[${TAG}] ${id}: already captured (--resume)`);
        continue;
      }
      // The dev server hot-reloads the page whenever anyone saves a source file: retry the sequence.
      let rows = null;
      for (let attempt = 1; attempt <= 5 && !rows; attempt++) {
        try {
          rows = await captureSequence(pack, classId, steps, dir);
        } catch (err) {
          const msg = String(err?.message ?? err).split('\n')[0];
          if (attempt === 5) throw err;
          console.log(`[${TAG}] ${id}: capture interrupted (${msg}), reloading and retrying (${attempt})`);
          await page.waitForTimeout(2500);
          errors.length = 0;
          await loadPage();
        }
      }
      fs.writeFileSync(
        path.join(dir, 'timeline.json'),
        JSON.stringify({ id, pack, classId, seq: seqName, tag: TAG, animblend: ANIMBLEND, rows })
      );
      const moves = [...new Set(rows.map((r) => r.move).filter(Boolean))];
      const hit = rows.some((r) => r.react > 0);
      summary.push({ id, ticks: rows.length, moves: moves.join('>'), heroWasHit: hit });
      console.log(`[${TAG}] ${id}: ${rows.length} ticks, moves=${moves.join('>') || '(none)'}${hit ? ' (hero was hit!)' : ''}`);
    }
  }
}
fs.writeFileSync(path.join(OUT_ROOT, 'summary.json'), JSON.stringify(summary, null, 1));
await browser.close();
if (errors.length > 0) {
  console.error(`ERRORS (${errors.length}):\n` + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log(`OK: ${summary.length} sequences, zero console/page errors -> ${OUT_ROOT}`);
