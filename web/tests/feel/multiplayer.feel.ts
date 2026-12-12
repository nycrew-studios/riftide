import './clockScene';
import './rejoinScene';
// Feel harness, multiplayer: a real lobby + raid server (onlineServer.ts), a squad of three (alpha, bravo,
// charlie) and a rival (delta) in headless browsers. The rival walks to alpha and downs it, bravo walks over and
// revives it, charlie watches. Every client's feel trace must hold the same down/revive timeline, and the test
// records what each client presented for it (test-results/feel/mp-*.json|txt).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { buildWalkGrid, type WalkGrid } from '../../tools/mapWalkGrid';
import { startOnlineServer, type OnlineServer } from './onlineServer';
import { describeTrace, saveTrace, TRACE_OUT_DIR, waitForRiftide, type TraceEntry } from './trace';
import type { TraceCause } from '../../src/trace/feelTrace';
import { CMD } from '../../src/sim/types';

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

async function script(p: Peer, input: { moveX?: number; moveZ?: number; aimYaw?: number; targetId?: number; cmdMask?: number } | null) {
  await p.page.evaluate((i) => window.__riftide!.scriptInput!(i), input);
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
  let stoppedAt: number | undefined;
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
      // A slow renderer may report the same position for several polls. Confirm
      // that we are still in reach after the stop has reached the server.
      stoppedAt ??= v.tick;
      if (v.tick - stoppedAt < 12) return false;
      return aim || 1e-9; // truthy for until()
    }
    stoppedAt = undefined;
    const [mx, mz] = d < 2.5 ? [dx / d, dz / d] : steer(v.hero, t);
    // Scripted input persists between polls. Ease off the stick near the target.
    const speed = Math.min(1, d / 7);
    await script(p, { moveX: mx * speed, moveZ: mz * speed, aimYaw: aim });
    return false;
  }, () => trail.filter((_, k) => k % 10 === 0).join('\n'));
}

// These contexts are created manually, outside Playwright's per-test page fixture.
// Register each one before navigation so a failed handshake cannot strand a peer.
// In particular the four normal revive clients must exit before the Stone run.
const peerContexts = new Set<BrowserContext>();
test.afterEach(async () => {
  await Promise.all([...peerContexts].map(context => context.close()));
  expect(peerContexts.size).toBe(0);
});

async function openPeer(browser: Browser, srv: OnlineServer, name: Name, route?: (page: Page) => Promise<void>, hasTouch = false): Promise<Peer> {
  // Keep the CSS viewport while reducing software rasterization across four clients.
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 0.5, hasTouch });
  peerContexts.add(ctx);
  ctx.once('close', () => peerContexts.delete(ctx));
  const page = await ctx.newPage();
  await route?.(page);
  await page.goto(`${srv.httpUrl}/?trace=1`);
  await waitForRiftide(page);
  await page.evaluate(([url, n]) => window.__riftide!.online!()!.connectLobby(url, n), [srv.lobbyUrl, name] as const);
  await until(`${name} in the lobby`, 15_000, () =>
    page.evaluate(() => window.__riftide!.online!()!.getState().status === 'connected')
  );
  return { name, page };
}

const lobby = (p: Peer) => p.page.evaluate(() => window.__riftide!.online!()!.getState());

/** Hold real inbound frames on one socket. Preserve their order when the other socket catches up. */
function delayFrames(url: RegExp) {
  let held = false;
  const queued: Array<() => void> = [];
  const deliver = (send: () => void) => held ? queued.push(send) : send();
  return {
    route: (page: Page) => page.routeWebSocket(url, socket => {
      const server = socket.connectToServer();
      server.onMessage(message => deliver(() => socket.send(message)));
      server.onClose((code, reason) => deliver(() => void socket.close({ code, reason })));
    }),
    hold() { held = true; },
    release() {
      held = false;
      const count = queued.length;
      for (const send of queued.splice(0)) send();
      return count;
    },
  };
}

test('#76: a shared exit settles once in either network order', async ({ browser }) => {
  const srv = await startOnlineServer({ squadSize: 1, settlementEncounter: true });
  const snapshot = delayFrames(/\/ws\/raid\//);
  const result = delayFrames(/\/ws\/lobby$/);
  const peers: Peer[] = [];
  // SPEC-0021 AC-45: a scheduled source alone does not prove the browser unlocked audio.
  const audioState = new Map<Page, string>();
  const observeAudio = (route: (page: Page) => Promise<void>) => async (page: Page) => {
    const session = await page.context().newCDPSession(page);
    session.on('WebAudio.contextCreated', ({ context }) => audioState.set(page, context.contextState));
    session.on('WebAudio.contextChanged', ({ context }) => audioState.set(page, context.contextState));
    await session.send('WebAudio.enable');
    await route(page);
  };
  const expectSuccess = async (p: Peer) => {
    expect(audioState.get(p.page), p.name + ' audio at settlement').toBe('running');
    const cues = await p.page.evaluate(() => window.__riftideTrace!.entries()
      .filter(e => e.kind === 'sound' && e.id === 'extract_success').map(e => e.data));
    expect(cues, p.name + ' extraction sound').toEqual([expect.objectContaining({ played: true, muted: false })]);
  };
  try {
    peers.push(...await Promise.all([
      openPeer(browser, srv, 'alpha', observeAudio(snapshot.route)),
      openPeer(browser, srv, 'bravo', observeAudio(result.route)),
    ]));
    const [early, late] = peers;
    // Give both pages a real gesture before enterOnlineRaid calls audio.unlock().
    await Promise.all(peers.map(p => p.page.mouse.click(1, 1)));
    // Mirror Dive's free Charter request. The other player keeps the original account kit.
    const rev = (await lobby(early)).saveRev;
    expect(await early.page.evaluate(() => window.__riftide!.online!()!.sendAccountOp('charter_kit', {}))).toBe(true);
    await until('Charter kit', 10_000, async () => (await lobby(early)).saveRev > rev);
    await Promise.all(peers.map(p => p.page.evaluate(() => window.__riftide!.online!()!.setReady(true, false, ''))));
    for (const p of peers) {
      // The client can enter play on the frozen tick-zero snapshot. The server
      // ignores interaction commands until both players have finished loading.
      await until(p.name + ' active', 45_000, async () => {
        const state = await view(p);
        return state.phase === 'playing' && state.tick > 0;
      });
      await expect.poll(() => audioState.get(p.page), { message: p.name + ' audio unlock' }).toBe('running');
    }
    const startingValues = await Promise.all(peers.map(p => p.page.evaluate(() => {
      const inv = window.__riftide!.getTelemetry().inventory!;
      return {
        potionCount: Object.values(inv.wornItems ?? {}).filter(it => it.name === 'healing_potion')
          .reduce((sum, it) => sum + it.count, 0),
        pack: inv.bag.reduce((sum, it) => sum + it.value * it.count, 0),
        equipped: Object.values(inv.wornItems ?? {}).reduce((sum, it) => sum + it.value * it.count, 0),
      };
    })));
    expect(startingValues[0].potionCount).toBe(2);
    result.hold();
    await late.page.evaluate(() => window.__riftide!.raidAction!(4, -1, 0, -1, 0));
    await until('exit channel', 10_000, () => early.page.evaluate(() =>
      window.__riftide!.getTelemetry().seams[0]?.channelProgress > 0.5));
    snapshot.hold();
    const ledger = (p: Peer) => p.page.locator('.settle-ledger');
    for (const p of peers) await expect(ledger(p)).toBeVisible({ timeout: 15_000 });
    expect((await lobby(early)).lastResultSummary).toContain('EXTRACTED');
    expect((await lobby(late)).lastResultSummary).not.toContain('EXTRACTED');
    for (const p of peers) await expectSuccess(p);
    const before = await ledger(late).elementHandle();
    await expect(late.page.locator('.settle-xp')).toHaveText('Awaiting server XP');
    await expect(ledger(late)).toContainText('Waiting for the server');
    expect(snapshot.release()).toBeGreaterThan(0);
    expect(result.release()).toBeGreaterThan(0);
    await until('late lobby result', 10_000, async () => (await lobby(late)).lastResultSummary.includes('EXTRACTED'));
    await expect.poll(() => before.evaluate(el => el.isConnected)).toBe(false);
    for (const [i, p] of peers.entries()) {
      await expectSuccess(p);
      await expect(p.page.locator('.settle-xp')).toContainText(/\+\d+ XP/);
      await expect(ledger(p)).toContainText('What came home');
      await expect(ledger(p)).toContainText('Kept');
      await expect(ledger(p)).not.toContainText('Market item');
      await expect(ledger(p)).toContainText(`Equipped kit · ${startingValues[i].equipped} g`);
      await expect(p.page.locator('.settle-stat').filter({ hasText: 'Pack value' }).locator('.rc-num'))
        .toHaveText(`${startingValues[i].pack} g`);
    }
  } finally {
    await Promise.all(peers.map(p => p.page.context().close()));
    await srv.stop();
  }
});

test('SPEC-0034 AC-3/6/11: rivals share boss credit, bells and immediate access', async ({ browser }) => {
  test.setTimeout(180_000);
  const server = await startOnlineServer({
    level: 'web/public/maps/citadel_grounds.arena.json', squadSize: 1, cacheEncounter: true,
  });
  const peers: Peer[] = [];
  const cache = (p: Peer) => p.page.evaluate(() => window.__riftide!.cacheView!());
  const act = (p: Peer, op: number, index: number, slot = -1) =>
    p.page.evaluate(([op, index, slot]) => window.__riftide!.raidAction!(op, op === 9 ? -1 : 0, index, slot), [op, index, slot]);
  try {
    peers.push(...await Promise.all([openPeer(browser, server, 'alpha'), openPeer(browser, server, 'bravo')]));
    await Promise.all(peers.map(p => p.page.evaluate(() => window.__riftide!.online!()!.setReady(true, false, ''))));
    for (const p of peers) {
      await until('Citadel loaded', 45_000, async () => {
        const state = await view(p);
        return state.phase === 'playing' && state.tick > 0 && await cache(p);
      });
    }
    // Team assignment can vary. The player next to the boss fights it.
    const [carrier, rival] = (await view(peers[0])).hero!.x < 0 ? peers : [peers[1], peers[0]];
    const a = (await view(carrier)).hero!;
    const b = (await view(rival)).hero!;
    expect(a.team).not.toBe(b.team);
    const { source, cache: lock } = (await cache(carrier))!;
    let combatState = '';
    await until('rival defeats Bellwarden', 35_000, async () => {
      const status = (await cache(carrier))?.cache;
      if (status?.bossDefeated) return true;
      const v = await view(rival);
      const enemy = v.actors.find(actor => actor.id !== a.id && actor.id !== b.id && actor.hp > 0);
      combatState = JSON.stringify({ status, v });
      if (enemy && v.hero) {
        const dx = enemy.x - v.hero.x, dz = enemy.z - v.hero.z;
        const d = Math.hypot(dx, dz);
        const aimYaw = Math.atan2(-dx, -dz);
        if (d > 1.8) await script(rival, { aimYaw, moveX: dx/d, moveZ: dz/d });
        else await script(rival, { aimYaw, targetId: enemy.id, cmdMask: 1 << CMD_LIGHT });
      }
      await sleep(350);
      return false;
    }, () => combatState);
    await script(rival, null);
    // Boss knockback can move either player. Stop both within reach before searching.
    for (const p of peers) {
      await until('return to the cache', 20_000, async () => {
        const hero = (await view(p)).hero!;
        const dx = lock.x - hero.x;
        const dz = lock.z - hero.z;
        if (Math.hypot(dx, dz) < 1.7) {
          await script(p, { moveX: 0, moveZ: 0 });
          return true;
        }
        const scale = Math.max(3, Math.hypot(dx, dz));
        await script(p, { moveX: dx / scale, moveZ: dz / scale });
        return false;
      });
    }
    await sleep(500);
    await act(carrier, 7, source.index);
    let sourceState = '';
    const key = await until('sigil', 20_000, async () => {
      const current = (await cache(carrier))?.source;
      sourceState = JSON.stringify({ events: await carrier.page.evaluate(()=>window.__riftideTrace!.events().slice(-6)), hero: (await view(carrier)).hero, current });
      return current?.slots.find(s => s.revealed && s.kind === 'key');
    }, () => sourceState);
    await act(carrier, 0, source.index, key.slot);
    await until('carrier equipped', 10_000, async () => (await cache(carrier))?.cache.hasKey);
    await act(carrier, 9, lock.place);
    await Promise.all(peers.map(async p => {
      let last = '';
      await until(p.name + ' start marker', 10_000, async () => {
        const c = (await cache(p))?.cache;
        last = JSON.stringify({ cache: c, hero: (await view(p)).hero });
        return (c?.markerTicks ?? 0) > 0;
      }, () => last);
    }));
    await until('public unlock', 45_000, async () => (await cache(rival))?.cache.done);
    await act(rival, 7, lock.chest);
    const prize = await until('immediate rival search', 10_000, async () => (await cache(rival))?.reward.slots.find(s => s.revealed));
    await act(rival, 0, lock.chest, prize.slot);
    await until('rival owns reward', 10_000, async () =>
      rival.page.evaluate(uid => window.__riftide!.getTelemetry().inventory?.bag.some(i => i.uid === uid), prize.uid));
    for (const p of peers) {
      const bells = (await p.page.evaluate(() => window.__riftideTrace!.entries()))
        .filter(e => e.kind === 'sound' && e.id.startsWith('bell_cache_')).map(e => e.id);
      expect(bells).toEqual(['bell_cache_start', 'bell_cache_open']);
    }
  } finally {
    for (const p of peers) await p.page.context().close();
    await server.stop();
  }
});

// #71. Each observer can miss a hit. Keep the client's own event ticks, including
// predicted hits. A REVIVE records an actual response, not the first possible one.
function rescueWindow(events: TraceCause[], victim: number, rival: number) {
  const ordered = [...events].sort((a, b) => a.tick - b.tick);
  const down = ordered.find(e => e.type === 'DOWN' && e.actor === victim);
  const revived = ordered.find(e => e.type === 'REVIVED' && e.actor === victim);
  const hits = ordered.filter(e => e.type === 'HIT' && e.other === victim && e.tick <= (down?.tick ?? Infinity));
  const response = ordered.filter(e => e.other === victim && e.tick >= (down?.tick ?? 0) && e.tick <= (revived?.tick ?? Infinity));
  const starts = response.filter(e => e.type === 'REVIVE').map(e => e.tick);
  const interruptions = response.filter(e => e.type === 'REVIVE_END' && e.detail !== 0)
    .map(e => ({ tick: e.tick, detail: e.detail }));
  const attack = hits.find(e => e.actor === rival);
  return {
    firstHitTick: hits[0]?.tick ?? null,
    rivalHit: attack ? { tick: attack.tick, source: attack.hitSource, move: attack.move } : null,
    downTick: down?.tick ?? null,
    firstResponseTick: starts[0] ?? null,
    reviveStartTicks: starts,
    interruptions,
    completionTick: revived?.tick ?? null,
    downToResponseTicks: down && starts.length ? starts[0] - down.tick : null,
    channelTicks: revived && starts.length ? revived.tick - starts[starts.length - 1] + 1 : null,
  };
}

async function joinSquadRaid(browser: Browser, server: OnlineServer, ranger = false, touchHelp = false) {
  // Limit concurrent asset decoding on software renderers. All four clients
  // join the same lobby before the first invite or ready message.
  const peers: Peer[] = [];
  for (let i = 0; i < NAMES.length; i += 2) {
    peers.push(...await Promise.all(NAMES.slice(i, i + 2).map(n => openPeer(browser, server, n, undefined, touchHelp && n === 'alpha'))));
  }
  const [alpha, bravo, charlie] = peers;
  if (ranger) {
    expect(await alpha.page.evaluate(() => window.__riftide!.online!()!.setClass('z_archer'))).toBe(true);
    await until('Ranger selected', 10_000, async () =>
      (await lobby(alpha)).squad.some(m => m.name === 'alpha' && m.classId === 'archer'));
  }
  // Alpha invites Bravo and Charlie. Delta queues alone as the rival team.
  for (const p of [bravo, charlie]) {
    await alpha.page.evaluate(n => window.__riftide!.online!()!.invite(n), p.name);
    await until(`${p.name} invited`, 10_000, async () => (await lobby(p)).invites.includes('alpha'));
    await p.page.evaluate(() => window.__riftide!.online!()!.acceptInvite('alpha'));
  }
  await until('squad of three', 10_000, async () => (await lobby(alpha)).squad.length === 3);
  for (const p of peers) await p.page.evaluate(() => window.__riftide!.online!()!.setReady(true, false, ''));
  for (const p of peers) {
    await until(`${p.name} in the raid`, 60_000, async () => {
      const v = await view(p);
      return v.phase === 'playing' && v.tick > 0 && v.hero !== null && v;
    });
  }
  for (const p of peers) await p.page.evaluate(() => window.__riftideTrace!.clear());
  return peers;
}

test('SPEC-0022 AC-12: a Ranger shares one mark with allies and an anonymous flag with the rival', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const marksServer = await startOnlineServer();
  const read = (p: Peer) => p.page.evaluate(() => {
    const { tick, raidStatus } = window.__riftide!.getTelemetry();
    return { tick, marks: raidStatus?.marks };
  });
  try {
    const peers = await joinSquadRaid(browser, marksServer, true);
    const [alpha, , , delta] = peers;
    expect(await alpha.page.evaluate(() => window.__riftide!.getTelemetry().hero?.kind)).toBe('z_archer');
    const a = (await view(alpha)).hero!;
    await walkTo(peers[2], a.id, 1.8);
    await walkTo(delta, a.id, 3);
    const d = (await view(delta)).hero!;
    expect(d.team).not.toBe(a.team);
    const slot = await delta.page.evaluate(id =>
      window.__riftide!.getTelemetry().players.find(p => p.actorId === id)?.playerSlot, d.id);
    expect(slot).toBeGreaterThanOrEqual(0);
    const empty = { marked: false, targets: [] };
    for (const p of peers) expect((await read(p)).marks, p.name).toEqual(empty);
    await script(alpha, { aimYaw: Math.atan2(a.x - d.x, a.z - d.z), targetId: d.id, cmdMask: 1 << CMD_LIGHT });
    await until("Ranger releases the shot", 10000, async () => (await view(delta)).hero!.hp < d.hp);
    await script(alpha, null);
    const active = await Promise.all(peers.map(p => until(p.name + ' sees the mark', 10_000, async () => {
      const snapshot = await read(p);
      return (snapshot.marks?.marked || snapshot.marks?.targets.length) ? snapshot : false;
    })));
    await info.attach('mp-ranger-views.json', { body: JSON.stringify(active), contentType: 'application/json' });
    // AC-14: the rival alone receives the anonymous HUD tag.
    const tag = delta.page.locator('#marked-status');
    await expect(tag).toBeVisible();
    await expect(tag).toHaveText('Marked');
    for (const p of peers.slice(0, 3)) await expect(p.page.locator('#marked-status')).toHaveCount(0);
    const expires = active[0].marks!.targets[0].expires;
    for (const [i, p] of peers.entries()) {
      expect(active[i].marks, p.name).toEqual(p === delta
        ? { marked: true, targets: [] }
        : { marked: false, targets: [{ slot, expires }] });
      expect(active[i].tick, p.name).toBeLessThan(expires);
    }
    await Promise.all(peers.map(p => until(p.name + ' clears the mark', 15_000, async () => {
      const { tick, marks } = await read(p);
      return tick >= expires && marks && !marks.marked && marks.targets.length === 0;
    })));
    await expect(tag).toHaveCount(0);
    expect((await view(delta)).hero!.hp).toBeLessThan(d.hp);
    for (const p of peers) {
      const events = await p.page.evaluate(() => window.__riftideTrace!.events());
      expect(events.filter(e => e.type === 'MARK' || e.type === 'MARK_END'), p.name).toEqual([]);
      if (p === alpha) expect(events).toContainEqual(expect.objectContaining({
        type: 'HIT', actor: a.id, other: d.id, hitSource: 'projectile',
      }));
    }
  } finally {
    await marksServer.stop();
  }
});

test('SPEC-0022 AC-11: only the Swordmaster squad receives the rival opening', async ({ browser }, info) => {
  const openingServer = await startOnlineServer();
  try {
    const peers = await joinSquadRaid(browser, openingServer);
    const [alpha, , , delta] = peers;
    const a = (await view(alpha)).hero!;
    await walkTo(delta, a.id, 2.8);
    const d = (await view(delta)).hero!;
    expect(d.team).not.toBe(a.team);
    const slot = await delta.page.evaluate(id =>
      window.__riftide!.getTelemetry().players.find(p => p.actorId === id)?.playerSlot, d.id);
    expect(slot).toBeGreaterThanOrEqual(0);
    const read = (p: Peer) => p.page.evaluate(() => {
      const { tick, raidStatus } = window.__riftide!.getTelemetry();
      return { tick, openings: raidStatus?.openings };
    });
    for (const p of peers) expect((await read(p)).openings, p.name).toEqual([]);
    const before = (await read(alpha)).tick;
    await script(alpha, { aimYaw: Math.atan2(a.x - d.x, a.z - d.z), cmdMask: 1 << CMD.SKILL_E });

    // The slam, blast and pillars can replace each other before a slow client draws a frame.
    // Compare the final window. Sample the rival throughout the cast as well as after recovery.
    const views = await Promise.all(peers.map(async p => {
      const seen: Array<{ slot: number; start: number; expires: number }> = [];
      await until(p.name + ' finishes observing Judgement', 25_000, async () => {
        const { tick, openings } = await read(p);
        if (p === delta) expect(openings, p.name).toEqual([]);
        if (openings?.length) {
          expect(openings, p.name).toHaveLength(1);
          const entry = openings[0];
          expect(entry.slot).toBe(slot);
          expect(entry.start).toBeGreaterThan(before);
          expect(entry.start).toBeLessThanOrEqual(tick);
          expect(entry.expires).toBeGreaterThan(tick);
          if (seen.at(-1)?.start !== entry.start || seen.at(-1)?.expires !== entry.expires) seen.push(entry);
        }
        return tick >= before + 160 && tick >= (seen.at(-1)?.expires ?? 0) && openings?.length === 0;
      });
      return seen;
    }));
    await info.attach('mp-judgement-views.json', { body: JSON.stringify(views), contentType: 'application/json' });
    const hits = await alpha.page.evaluate(([attacker, target]) => window.__riftideTrace!.events().filter(e =>
      e.type === 'HIT' && e.actor === attacker && e.other === target && e.detail === 0), [a.id, d.id]);
    expect(hits.length).toBeGreaterThan(0);
    expect(views[0], 'Swordmaster opening history').not.toHaveLength(0);
    const { start, expires } = views[0].at(-1)!;
    expect(hits.map(hit => hit.tick)).toContain(start);
    for (const [i, p] of peers.entries()) {
      if (p === delta) expect(views[i]).toEqual([]);
      else expect(views[i].at(-1), p.name).toEqual({ slot, start, expires });
    }
  } finally {
    await openingServer.stop();
  }
});

for (const stoneEncounter of [false, true]) test.describe(stoneEncounter ? 'SPEC-0003 AC-14' : 'multiplayer feel harness', () => {
  let srv: OnlineServer | null = null;
  test.afterAll(async () => {
    await srv?.stop();
  });

  test('a squad sees the same down → revive timeline; each client records what it presented', async ({ browser }, info) => {
    test.setTimeout(240_000);
    srv = await startOnlineServer({ stoneEncounter });
    const peers = await joinSquadRaid(browser, srv, false, stoneEncounter);
    const [alpha, bravo, charlie, delta] = peers;
    // SPEC-0026 AC-4: the observing ally still gets the banner, ping, ring and recovery text.
    await charlie.page.keyboard.press('n');

    const a = (await view(alpha)).hero!;
    const d = (await view(delta)).hero!;
    expect(d.team).not.toBe(a.team);

    // The squad can start against the south wall. Move the two observers to
    // opposite sides of the room and verify separation before the first swing.
    // A fixed sleep could expire on the frozen loading snapshot.
    await Promise.all([bravo, charlie].map(async p => {
      const x = (await view(p)).hero!.x;
      const direction = x < a.x ? -1 : 1;
      await script(p, { moveX: direction, moveZ: 0 });
      await until(p.name + ' clear of the duel', 15_000, async () => {
        const hero = (await view(p)).hero;
        return hero && (hero.x - a.x) * direction >= 3.5;
      });
      await script(p, { moveX: 0, moveZ: 0 });
    }));

    // 1. Hold an order on alpha through each wind-up. Reissuing walk every poll would cancel it.
    const aim = await walkTo(delta, a.id, 1.6);
    await script(delta, { aimYaw: aim, targetId: a.id, cmdMask: 1 << CMD_LIGHT });
    await until('alpha down', 90_000, async () => {
      if ((await view(alpha)).downed) return true;
      const aim = await walkTo(delta, a.id, 1.6);
      if ((await view(alpha)).downed) return true;
      await script(delta, { aimYaw: aim, targetId: a.id, cmdMask: 1 << CMD_LIGHT });
      await sleep(250);
      return false;
    });
    await script(delta, { moveX: -1, moveZ: 0 }); // leave the body alone
    // SPEC-0027 AC-1/2: both actions share the host's minimum gap. Send the
    // first Help request in the same browser task to avoid test driver latency.
    const leaveBody = sleep(1500).then(() => script(delta, null));
    await expect(alpha.page.locator('#squad-help-btn')).toBeEnabled();
    await alpha.page.keyboard.press('m');
    const map = alpha.page.locator('#full-tactical-map .full-map-canvas');
    await expect(map).toBeVisible();
    const refused = await map.evaluate(canvas => {
      const box = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent('pointerdown', {
        clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, bubbles: true,
      }));
      document.querySelector<HTMLButtonElement>('.full-map-close')!.click();
      document.querySelector<HTMLButtonElement>('#squad-help-btn')!.click();
      return window.__riftideTrace!.entries().some(e => e.kind === 'banner' && e.id === 'PING TOO SOON · RETRY HELP');
    });
    expect(refused).toBe(true);
    await expect(map).toBeHidden();
    // Exercise both Help inputs after the 250 ms sender and relay limits.
    await sleep(400);
    if (stoneEncounter) await alpha.page.locator('#squad-help-btn').tap();
    else await alpha.page.keyboard.press('g');
    const markers = (p: Peer) => p.page.locator('#tactical-minimap .minimap-canvas').evaluate(svg => {
      // The minimap replaces the circles each frame. Read the viewport and circles together.
      // Both maps reserve 8 units per side. Compare positions in desktop units.
      const size = (svg as SVGSVGElement).viewBox.baseVal.width;
      const scale = (156 - 16) / (size - 16);
      return Array.from(svg.querySelectorAll('[data-squad-ping]'), node =>
        ['cx', 'cy'].map(axis => (Number(node.getAttribute(axis)) - 8) * scale));
    });
    await expect(alpha.page.locator('[data-squad-ping="help"]')).toHaveCount(1);
    const sent = await markers(alpha);
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toEqual(sent[0]);
    await Promise.all([bravo, charlie].map(async p => {
      await expect(p.page.locator('[data-squad-ping]'), p.name).toHaveCount(2);
      const received = await markers(p);
      // The relay rounds to decimetres. Allow half a minimap unit for projection and rounding.
      for (const i of [0, 1]) for (const axis of [0, 1]) {
        expect(Math.abs(received[i][axis] - sent[i][axis]), p.name).toBeLessThan(0.5);
      }
    }));
    await leaveBody;
    await expect(delta.page.locator('[data-squad-ping]')).toHaveCount(0);
    expect((await view(alpha)).downed).toBe(true);

    // 2. bravo walks to alpha and holds the revive (5 s), charlie watches.
    // A roaming monster or a nudge can interrupt it (revive_end detail != 0): walk back and hold again.
    const interrupts: string[] = [];
    for (let attempt = 0; attempt < 4 && (await view(alpha)).downed; attempt++) {
      await walkTo(bravo, a.id, 1.5); // inside the sim's 2.0 m revive reach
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
    expect((await view(alpha)).downed, `alpha still down; interrupts: ${interrupts.join(', ')}`).toBe(false);
    await expect(alpha.page.locator('#squad-help-btn')).toHaveCount(0);
    if (interrupts.length) await info.attach('revive-interrupts.txt', { body: interrupts.join('\n') });
    // A local recovery can precede confirmation on the other clients.
    await Promise.all(peers.map(async p => {
      await script(p, null);
      await until(`${p.name} confirms the revive`, 10_000, () =>
        p.page.evaluate(id => window.__riftideTrace!.events().some(e => e.type === 'REVIVED' && e.actor === id), a.id)
      );
    }));

    // Each client's timeline of the down/revive events, and what it presented.
    const KEY = new Set(['DOWN', 'REVIVE', 'REVIVE_END', 'REVIVED', 'DOWN_OUT']);
    const timelines = new Map<Name, string[]>();
    const presented = new Map<Name, TraceEntry[]>();
    const windows = new Map<Name, ReturnType<typeof rescueWindow>>();
    for (const p of peers) {
      const evs: TraceCause[] = await p.page.evaluate(() => window.__riftideTrace!.events());
      windows.set(p.name, rescueWindow(evs, a.id, d.id));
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
    const rescuePath = path.join(TRACE_OUT_DIR, stoneEncounter ? 'mp-stone-window.json' : 'mp-rescue-window.json');
    fs.writeFileSync(rescuePath, JSON.stringify(Object.fromEntries(windows), null, 2) + '\n');
    await info.attach('mp-rescue-window.json', { path: rescuePath, contentType: 'application/json' });

    for (const [name, w] of windows) {
      expect(w.downTick, name).not.toBeNull();
      if (name === 'alpha' || name === 'delta') expect(w.rivalHit, name).not.toBeNull();
      if (w.firstHitTick !== null) expect(w.firstHitTick, name).toBeLessThanOrEqual(w.downTick!);
      if (w.rivalHit) {
        expect(w.rivalHit.source, name).toBe('hitbox'); // Delta only uses Swordmaster light attacks.
        expect(w.rivalHit.move, name).toBeGreaterThanOrEqual(0);
      }
      expect(w.downToResponseTicks, name).toBeGreaterThanOrEqual(0);
      expect(w.channelTicks, name).toBe(stoneEncounter ? 180 : 300);
      expect(w.reviveStartTicks, name).toHaveLength(w.interruptions.length + 1);
      w.interruptions.forEach(({ tick }, i) => {
        expect(tick, name).toBeGreaterThanOrEqual(w.reviveStartTicks[i]);
        expect(tick, name).toBeLessThanOrEqual(w.reviveStartTicks[i + 1]);
      });
    }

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
      if (n === 'charlie') {
        const casts = presented.get(n)!.filter(e => e.cause?.type === 'REVIVE' && e.kind === 'sound');
        expect(casts.length).toBeGreaterThan(0);
        for (const cast of casts) expect(cast.data).toMatchObject({ muted: true, played: false });
      }
      // Every client presents the revive's start: the ring on the downed ally and the cast sound (SPEC-0001 AC-4/AC-9).
      // Clip changes are left out: their cause is the latest event on the actor, so the reviver stopping to walk
      // reads as caused by REVIVE. A retried revive repeats the pair, so compare the set of presented kinds.
      const startKinds = [...new Set(presented.get(n)!.filter((e) => e.cause!.type === 'REVIVE' && e.kind !== 'anim').map((e) => `${e.kind}:${e.id}`))].sort();
      expect(startKinds, n).toEqual([stoneEncounter ? 'sound:revive_stone' : 'sound:rescue_start', 'vfx:revive_ring', 'vfx:shockwave_ring']);
      const ring = presented.get(n)!.find(e => e.kind === 'vfx' && e.id === 'revive_ring');
      expect(ring?.data, n).toMatchObject({ stone: stoneEncounter, channelTicks: stoneEncounter ? 180 : 300 });
      // Online, the ledger confirms an event before the client presents it: today 10-25 ticks after its sim tick.
      for (const e of presented.get(n)!.filter((x) => x.kind === 'banner' || x.kind === 'float')) {
        expect(e.tick - e.cause!.tick, `${n} ${e.id}`).toBeLessThan(90);
      }
    }
  });
});
