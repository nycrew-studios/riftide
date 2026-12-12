// Feel harness, multiplayer: a real lobby + raid server (onlineServer.ts), a squad of three (alpha, bravo,
// charlie) and a rival (delta) in headless browsers. The rival walks to alpha and downs it, bravo walks over and
// revives it, charlie watches. Every client's feel trace must hold the same down/revive timeline, and the test
// records what each client presented for it (test-results/feel/mp-*.json|txt).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { buildWalkGrid, type WalkGrid } from '../../tools/mapWalkGrid';
import { startOnlineServer, type OnlineServer } from './onlineServer';
import { describeTrace, saveTrace, TRACE_OUT_DIR, waitForRiftide, type TraceEntry } from './trace';
import type { TraceCause } from '../../src/trace/feelTrace';

const CMD_LIGHT = 0;
const RAID_OP_REVIVE = 5;
const NAMES = ['alpha', 'bravo', 'charlie', 'delta'] as const;
type Name = (typeof NAMES)[number];

interface Peer {
  name: Name;
  page: Page;
}

interface View {
  tick: number;
  phase: string;
  hero: { id: number; x: number; z: number; team: number; hp: number } | null;
  actors: Array<{ id: number; x: number; z: number; team: number; hp: number }>;
  downed: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'maps');
const MAP = 'sunken_vault'; // onlineServer.ts' default level

/** The map's walk grid and a cached distance field per target cell, to steer around walls. */
function navigator(map: string): (from: { x: number; z: number }, to: { x: number; z: number }) => [number, number] {
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(MAPS, f), 'utf8'));
  const grid: WalkGrid = buildWalkGrid(read(`${map}.arena.json`), read(`${map}.visual.json`));
  const fields = new Map<number, Float32Array>();
  return (from, to) => {
    const goal = grid.cellOf(to.x, to.z);
    let field = fields.get(goal);
    if (!field) fields.set(goal, (field = grid.distanceField([to])));
    const here = grid.cellOf(from.x, from.z);
    const [hx, hz] = [here % grid.cols, Math.floor(here / grid.cols)];
    let best = here;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const n = (hz + dz) * grid.cols + hx + dx;
        if (n >= 0 && n < field.length && field[n] < field[best]) best = n;
      }
    }
    const [tx, tz] = best === here || !Number.isFinite(field[here]) ? [to.x, to.z] : grid.centreOf(best);
    const l = Math.hypot(tx - from.x, tz - from.z) || 1;
    return [(tx - from.x) / l, (tz - from.z) / l];
  };
}
const steer = navigator(MAP);

async function view(p: Peer): Promise<View> {
  return p.page.evaluate(() => {
    const t = window.__riftide!.getTelemetry();
    const pick = (a: { id: number; x: number; z: number; team: number; hp: number }) => ({
      id: a.id,
      x: a.x,
      z: a.z,
      team: a.team,
      hp: a.hp,
    });
    return {
      tick: t.tick,
      phase: t.phase,
      hero: t.hero ? pick(t.hero) : null,
      actors: t.actors.map(pick),
      downed: Boolean(t.raidStatus?.heroDowned),
    };
  });
}

async function script(p: Peer, input: { moveX?: number; moveZ?: number; aimYaw?: number } | null, press = 0) {
  await p.page.evaluate(([i, c]) => window.__riftide!.scriptInput!(i, c), [input, press] as const);
}

async function until<T>(
  what: string,
  ms: number,
  fn: () => Promise<T | false | null | undefined>,
  detail?: () => string
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}${detail ? `\n${detail()}` : ''}`);
    await sleep(100);
  }
}

/** Walks `p` until it stands within `reach` of actor `target` (positions as p's client sees them); the aim at it. */
async function walkTo(p: Peer, target: number, reach: number, ms = 30_000): Promise<number> {
  const trail: string[] = [];
  return until(`${p.name} reaches actor ${target}`, ms, async () => {
    const v = await view(p);
    const t = v.actors.find((a) => a.id === target);
    trail.push(`${v.tick} me ${v.hero?.x.toFixed(2)},${v.hero?.z.toFixed(2)} t ${t?.x.toFixed(2)},${t?.z.toFixed(2)}`);
    if (process.env.FEEL_DEBUG) console.log(p.name, trail.at(-1));
    if (!v.hero || !t) return false;
    const dx = t.x - v.hero.x;
    const dz = t.z - v.hero.z;
    const d = Math.hypot(dx, dz);
    const aim = Math.atan2(-dx, -dz);
    if (d <= reach) {
      await script(p, { moveX: 0, moveZ: 0, aimYaw: aim });
      return aim || 1e-9; // truthy for until()
    }
    const [mx, mz] = d < 2.5 ? [dx / d, dz / d] : steer(v.hero, t);
    // A slow renderer can skip the whole approach between samples. Ease the rescuer to a stop.
    const speed = p.name === 'bravo' ? Math.min(1, d / 6) : 1;
    await script(p, { moveX: mx * speed, moveZ: mz * speed, aimYaw: aim });
    return false;
  }, () => trail.filter((_, k) => k % 10 === 0).join('\n'));
}

async function openPeer(browser: Browser, srv: OnlineServer, name: Name): Promise<Peer> {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const page = await ctx.newPage();
  await page.goto(`${srv.httpUrl}/?trace=1`);
  await waitForRiftide(page);
  await page.evaluate(([url, n]) => window.__riftide!.online!()!.connectLobby(url, n), [srv.lobbyUrl, name] as const);
  await until(`${name} in the lobby`, 15_000, () =>
    page.evaluate(() => window.__riftide!.online!()!.getState().status === 'connected')
  );
  return { name, page };
}

const lobby = (p: Peer) => p.page.evaluate(() => window.__riftide!.online!()!.getState());

/** Forms the squad (alpha, bravo, charlie) against delta, and has delta put alpha down. */
async function squadWithAlphaDown(browser: Browser, srv: OnlineServer) {
  const peers = await Promise.all(NAMES.map((n) => openPeer(browser, srv, n)));
  const [alpha, bravo, charlie, delta] = peers;

  // Squad: alpha invites bravo and charlie; delta queues alone as the rival team.
  for (const p of [bravo, charlie]) {
    await alpha.page.evaluate((n) => window.__riftide!.online!()!.invite(n), p.name);
    await until(`${p.name} invited`, 10_000, async () => (await lobby(p)).invites.includes('alpha'));
    await p.page.evaluate(() => window.__riftide!.online!()!.acceptInvite('alpha'));
  }
  await until('squad of three', 10_000, async () => (await lobby(alpha)).squad.length === 3);
  for (const p of peers) await p.page.evaluate(() => window.__riftide!.online!()!.setReady(true, false, ''));
  for (const p of peers) {
    await until(`${p.name} in the raid`, 60_000, async () => {
      const v = await view(p);
      return v.phase === 'playing' && v.hero !== null && v;
    });
  }
  for (const p of peers) await p.page.evaluate(() => window.__riftideTrace!.clear());

  const a = (await view(alpha)).hero!;
  const d = (await view(delta)).hero!;
  expect(d.team).not.toBe(a.team);

  // bravo and charlie step away from alpha, out of delta's swings.
  const away = [a.x - d.x, a.z - d.z];
  const al = Math.hypot(away[0], away[1]) || 1;
  for (const p of [bravo, charlie]) await script(p, { moveX: away[0] / al, moveZ: away[1] / al });
  await sleep(1200);
  for (const p of [bravo, charlie]) await script(p, { moveX: 0, moveZ: 0 });

  // 1. delta walks to alpha and swings until alpha is down.
  await until('alpha down', 90_000, async () => {
    if ((await view(alpha)).downed) return true;
    const aim = await walkTo(delta, a.id, 1.6);
    await script(delta, { aimYaw: aim }, 1 << CMD_LIGHT);
    await sleep(250);
    return false;
  });
  await script(delta, { moveX: -1, moveZ: 0 }); // leave the body alone
  await sleep(1500);
  await script(delta, null);
  return { peers, alpha, bravo, charlie, delta, a };
}

/** bravo walks to alpha and holds the revive until alpha stands; the interrupts that made it try again. */
async function bravoRevivesAlpha(bravo: Peer, alpha: Peer, a: { id: number }): Promise<string[]> {
  // 2. bravo walks to alpha and holds the revive (5 s), charlie watches.
  // A roaming monster or a nudge can interrupt it (revive_end detail != 0): walk back and hold again.
  const interrupts: string[] = [];
  for (let attempt = 0; attempt < 4 && (await view(alpha)).downed; attempt++) {
    await walkTo(bravo, a.id, 1.5); // inside the sim's 2.0 m revive reach
    await script(bravo, { moveX: 0, moveZ: 0 });
    await sleep(300); // let the server see bravo stopped inside reach before the channel starts
    await bravo.page.evaluate(([op, target]) => window.__riftide!.raidAction!(op, -1, target), [RAID_OP_REVIVE, a.id] as const);
    let diag = '';
    await until(
      'revive settles',
      20_000, // a 5 s channel on a slow headless client can run well past 9 s of wall time
      async () => {
        const evs: TraceCause[] = await bravo.page.evaluate(() => window.__riftideTrace!.events());
        const v = await view(bravo);
        const t = v.actors.find((x) => x.id === a.id);
        diag =
          `bravo ${JSON.stringify(v.hero)} alpha ${JSON.stringify(t)}\n` +
          evs
            .filter((e) => ['REVIVE', 'REVIVE_END', 'ITEM_REFUSED', 'REVIVED'].includes(e.type))
            .map((e) => `${e.tick} ${e.type} ${e.actor}>${e.other} d${e.detail} v${e.value}`)
            .join('\n');
        return !(await view(alpha)).downed || (await bravoInterrupted());
      },
      () => diag
    );
  }
  async function bravoInterrupted(): Promise<boolean> {
    const evs: TraceCause[] = await bravo.page.evaluate(() => window.__riftideTrace!.events());
    // an interrupted channel, or the action refused (ITEM_REFUSED value = RAID_OP_REVIVE, e.g. out of reach)
    const ends = evs.filter(
      (e) =>
        (e.type === 'REVIVE_END' && e.other === a.id && e.detail !== 0) ||
        (e.type === 'ITEM_REFUSED' && e.actor !== a.id && e.value === RAID_OP_REVIVE)
    );
    if (ends.length > interrupts.length) {
      interrupts.push(...ends.slice(interrupts.length).map((e) => `${e.tick} ${e.type} d${e.detail}`));
      return true;
    }
    return false;
  }
  return interrupts;
}

test.describe('multiplayer feel harness', () => {
  let srv: OnlineServer | null = null;
  test.afterEach(async () => {
    await srv?.stop();
    srv = null;
  });

  test('a squad sees the same down → revive timeline; each client records what it presented', async ({ browser }, info) => {
    test.setTimeout(240_000);
    srv = await startOnlineServer();
    const { peers, alpha, bravo, a } = await squadWithAlphaDown(browser, srv);
    const interrupts = await bravoRevivesAlpha(bravo, alpha, a);
    expect((await view(alpha)).downed, `alpha still down; interrupts: ${interrupts.join(', ')}`).toBe(false);
    if (interrupts.length) await info.attach('revive-interrupts.txt', { body: interrupts.join('\n') });
    await sleep(1000); // let every client catch up past the revive
    for (const p of peers) await script(p, null);

    // Each client's timeline of the down/revive events, and what it presented.
    const KEY = new Set(['DOWN', 'REVIVE', 'REVIVE_END', 'REVIVED', 'DOWN_OUT']);
    const timelines = new Map<Name, string[]>();
    const presented = new Map<Name, TraceEntry[]>();
    for (const p of peers) {
      const evs: TraceCause[] = await p.page.evaluate(() => window.__riftideTrace!.events());
      // alpha's down/revive events, up to its revive (clients are read one after another, so later events differ)
      const mine = evs.filter((e) => KEY.has(e.type) && (e.actor === a.id || e.other === a.id));
      const upTo = mine.find((e) => e.type === 'REVIVED')?.tick ?? Infinity;
      timelines.set(p.name, mine.filter((e) => e.tick <= upTo).map((e) => `${e.tick} ${e.type} ${e.actor}>${e.other} d${e.detail}`));
      const entries = await p.page.evaluate(() => window.__riftideTrace!.entries());
      presented.set(p.name, entries.filter((e) => e.cause && KEY.has(e.cause.type)));
      await saveTrace(info, `mp-${p.name}`, entries);
    }
    const lag = (n: Name) =>
      presented.get(n)!.filter((e) => e.kind !== 'anim').map((e) => `+${e.tick - e.cause!.tick} ${e.kind} ${e.id}`);
    const summary = NAMES.map(
      (n) =>
        `## ${n}\n${timelines.get(n)!.join('\n')}\n-- presented --\n${describeTrace(presented.get(n)!).join('\n')}` +
        `\n-- presentation lag (ticks after the sim event) --\n${lag(n).join('\n')}`
    ).join('\n\n');
    fs.writeFileSync(path.join(TRACE_OUT_DIR, 'mp-summary.txt'), summary + '\n');
    await info.attach('mp-summary.txt', { body: summary, contentType: 'text/plain' });

    const ref = timelines.get('alpha')!;
    expect(ref.some((l) => l.includes(` DOWN ${a.id}>`)), summary).toBe(true);
    expect(ref.some((l) => l.includes(` REVIVED ${a.id}>`)), summary).toBe(true);
    for (const n of NAMES) expect(timelines.get(n), `${n} vs alpha\n${summary}`).toEqual(ref);

    // What each client presented for the same events.
    const banners = (n: Name, type: string) =>
      presented.get(n)!.filter((e) => e.kind === 'banner' && e.cause!.type === type).map((e) => e.id);
    expect(banners('alpha', 'DOWN')).toEqual(['DOWNED · CRAWL TO COVER OR CALL SQUAD FOR REVIVE']);
    for (const n of ['bravo', 'charlie'] as const) expect(banners(n, 'DOWN')[0], summary).toMatch(/DOWNED · HOLD \[F\] TO REVIVE!$/);
    expect(banners('delta', 'DOWN')).toEqual([]); // a rival's down: no banner for the enemy team
    expect(banners('alpha', 'REVIVED')).toEqual(['BACK IN THE FIGHT!']);
    for (const n of NAMES) {
      const floats = presented.get(n)!.filter((e) => e.kind === 'float' && e.cause!.type === 'REVIVED').map((e) => e.id);
      expect(floats, `${n}\n${summary}`).toEqual(['REVIVED!']);
      // Every client presents the revive's start: the ring on the downed ally and the cast sound (SPEC-0001 AC-4/AC-9).
      // Clip changes are left out: their cause is the latest event on the actor, so the reviver stopping to walk
      // reads as caused by REVIVE. A retried revive repeats the pair, so compare the set of presented kinds.
      const startKinds = [...new Set(presented.get(n)!.filter((e) => e.cause!.type === 'REVIVE' && e.kind !== 'anim').map((e) => `${e.kind}:${e.id}`))].sort();
      expect(startKinds, n).toEqual(['sound:rescue_start', 'vfx:revive_ring', 'vfx:shockwave_ring']);
      const outcomes = presented.get(n)!.filter((e) => e.cause!.type === 'REVIVED' && e.kind === 'sound');
      expect(outcomes.map((e) => e.id), n).toEqual(['rescue_gasp']);
      // Online, the ledger confirms an event before the client presents it: today 10-25 ticks after its sim tick.
      for (const e of presented.get(n)!.filter((x) => x.kind === 'banner' || x.kind === 'float')) {
        expect(e.tick - e.cause!.tick, `${n} ${e.id}`).toBeLessThan(90);
      }
    }
  });

  test('AC-14 (SPEC-0003): a stone revive shows the 180-tick ring on every client of the squad', async ({ browser }, info) => {
    test.setTimeout(240_000);
    srv = await startOnlineServer({ startingItems: ['healing_stone'] });
    const { peers, alpha, bravo, charlie, a } = await squadWithAlphaDown(browser, srv);
    const interrupts = await bravoRevivesAlpha(bravo, alpha, a);
    expect((await view(alpha)).downed, `alpha still down; interrupts: ${interrupts.join(', ')}`).toBe(false);
    await sleep(1000);
    for (const p of peers) await script(p, null);
    for (const p of [alpha, bravo, charlie]) {
      const entries: TraceEntry[] = await p.page.evaluate(() => window.__riftideTrace!.entries());
      await saveTrace(info, `mp-stone-${p.name}`, entries);
      const starts = entries.filter((e) => e.kind === 'sound' && e.id === 'rescue_start');
      expect(starts.length, p.name).toBeGreaterThan(0);
      for (const start of starts) expect(start.data?.pitch, p.name).toBe(1.3);
      expect(entries.filter((e) => e.kind === 'sound' && e.id === 'rescue_gasp'), p.name).toHaveLength(1);
      const rings = entries.filter((e) => e.kind === 'vfx' && e.id === 'revive_ring');
      expect(rings.length, p.name).toBeGreaterThan(0);
      for (const ring of rings) expect(ring.data, p.name).toMatchObject({ channelTicks: 180, stone: true, color: '#4cc9f0' });
    }
  });
});
