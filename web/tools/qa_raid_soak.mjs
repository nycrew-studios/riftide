// Headless raid soak: seats a full lobby, lets the bots play, and reports who is alive and what it costs to draw.
//
//   node tools/qa_raid_soak.mjs [--params "map=citadel_grounds_2&models=base"] [--seconds 90]
//        [--allies 2] [--rivals 12] [--prefix soak] [--size 1280x720] [--fight x,z]
//
// The hero stands at their landing for the first third, then walks into the Bell Court and uses every skill,
// so the draw-call ceiling is measured with a fight and skill VFX on screen, and the busiest frame of each
// half is itemised object by object. Exits 1 on any console / page / HTTP error.
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { installDrawProbe } from './qa_draw_probe.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};

const BASE_URL = opt('base', 'http://127.0.0.1:5180/');
const PARAMS = opt('params', 'map=citadel_grounds_2&models=base');
const PREFIX = opt('prefix', 'soak');
const [W, H] = opt('size', '1280x720').split('x').map(Number);
const SECONDS = Number(opt('seconds', '90'));
const ALLIES = Number(opt('allies', '2'));
const RIVALS = Number(opt('rivals', '12'));
const FIGHT_AT = opt('fight', '0,6').split(',').map(Number);
const OUT_DIR = path.resolve(opt('out', 'qa-screenshots'));
fs.mkdirSync(OUT_DIR, { recursive: true });

// Command bits (sim/types.ts CMD): light, skill Q / E / R.
const CMD_LIGHT = 1 << 0;
const CMD_SKILLS = [1 << 3, 1 << 4, 1 << 5];

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('response', (res) => {
  if (res.status() >= 400 && !res.url().includes('favicon')) errors.push(`HTTP ${res.status()}: ${res.url()}`);
});

await installDrawProbe(page);
await page.goto(`${BASE_URL}?${PARAMS}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__riftide && window.__riftide.ready), undefined, { timeout: 180000 });
await page.evaluate(
  ({ allies, rivals }) => {
    window.__riftide.selectClass('player', { allyCount: allies, rivalCount: rivals, difficulty: 'normal' });
    window.__riftide.setManualStep(true);
    window.__riftide.stepTicks(6);
  },
  { allies: ALLIES, rivals: RIVALS }
);
await page.waitForTimeout(2500);

const summarise = () =>
  page.evaluate(() => {
    const tel = window.__riftide.getTelemetry();
    const teams = {};
    for (const p of tel.players) {
      const t = (teams[p.team] ??= { alive: 0, downed: 0, out: 0, goals: {} });
      if (p.extracted) t.out++;
      else if (p.downed) t.downed++;
      else if (p.alive) t.alive++;
      if (p.isBot && p.alive) t.goals[p.botGoal] = (t.goals[p.botGoal] ?? 0) + 1;
    }
    const playerIds = new Set(tel.players.map((p) => p.actorId));
    const monsters = tel.actors.filter((a) => !playerIds.has(a.id));
    return {
      tick: tel.tick,
      room: tel.roomName,
      heroHp: tel.hero ? tel.hero.hp : null,
      teams,
      monstersStanding: monsters.filter((a) => a.active && !a.ko).length,
      monstersSlain: monsters.filter((a) => a.ko || !a.active).length,
    };
  });

console.log('start', JSON.stringify(await summarise()));
const start = await page.evaluate(() => window.__riftide.getTelemetry().players.map((p) => ({ n: p.name, t: p.team, x: p.x, z: p.z })));

const CHUNK = 30;
const chunks = Math.ceil((SECONDS * 60) / CHUNK);
const fightFrom = Math.floor(chunks / 3);
const busiest = { landing: { draws: 0, rows: [] }, fight: { draws: 0, rows: [] } };
let shot = 0;
for (let c = 0; c < chunks; c++) {
  const fighting = c >= fightFrom;
  if (c === fightFrom) {
    await page.evaluate(([x, z]) => window.__riftide.teleportHero(x, z), FIGHT_AT);
  }
  const frame = await page.evaluate(
    ({ chunk, fighting, c, light, skills }) => {
      const api = window.__riftide;
      const peak = { draws: 0, rows: [] };
      // Software GL is slow: draw four frames a second at the landing, ten in the fight.
      const stride = fighting ? 6 : 15;
      // Leaps and lunges carry the hero along their aim; turning about every two seconds keeps them in the fight.
      const aimYaw = Math.floor(c / 4) % 2 === 0 ? Math.PI : 0;
      for (let i = 0; i < chunk; i += stride) {
        let cmdMask = 0;
        if (fighting) {
          // One skill every two seconds, light attacks in between.
          if (i === 0 && c % 4 === 0) cmdMask = skills[(c / 4) % skills.length];
          else if (i % 12 === 0) cmdMask = light;
        }
        api.stepTicks(1, { aimYaw, cmdMask });
        api.stepTicks(stride - 1, { aimYaw });
        window.__drawProbe.arm();
        api.renderNow();
        const draws = api.getTelemetry().drawCalls;
        if (draws > peak.draws) {
          peak.draws = draws;
          peak.rows = window.__drawProbe.read();
        }
      }
      return peak;
    },
    { chunk: CHUNK, fighting, c, light: CMD_LIGHT, skills: CMD_SKILLS }
  );
  const half = fighting ? busiest.fight : busiest.landing;
  if (frame.draws > half.draws) Object.assign(half, frame);
  if ((c + 1) % Math.floor(chunks / 6) === 0) {
    shot++;
    const file = path.join(OUT_DIR, `${PREFIX}_${String(shot).padStart(2, '0')}.png`);
    await page.screenshot({ path: file, timeout: 180000 });
    console.log(`t=${(((c + 1) * CHUNK) / 60).toFixed(0)}s [${path.basename(file)}]`, JSON.stringify(await summarise()));
  }
}

const end = await page.evaluate(() => window.__riftide.getTelemetry().players.map((p) => ({ n: p.name, t: p.team, x: p.x, z: p.z })));
const moved = end.map((p, i) => Math.hypot(p.x - start[i].x, p.z - start[i].z));
console.log(
  'travelled (m) by player:',
  end.map((p, i) => `${p.n}/T${p.t}:${moved[i].toFixed(0)}`).join(' ')
);
for (const [name, peak] of Object.entries(busiest)) {
  console.log(`\n== busiest frame, ${name}: ${peak.draws} draw calls ==`);
  for (const row of peak.rows) console.log(row);
}

await browser.close();
if (errors.length > 0) {
  console.error(`ERRORS (${errors.length}):\n` + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log('OK: zero console/page/HTTP errors');
