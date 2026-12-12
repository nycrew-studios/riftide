// Feel harness, sim side: today's downed / crawl / revive / give-up / finish rules (combat_core/src/downed.cpp,
// poses/raid.json + balance.json `down`), pinned through the WASM bridge with scripted players. SPEC-0001's ACs
// (docs/specs/0001-downed-and-revive-feel.md) add their own cases here as one-liners over Scenario.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Scenario, TICKS_PER_SECOND, yawTo } from './scenario';
import { CMD, EV, RAID_OP, RAID_PLACE } from '../../src/sim/types';
import { ITEM_REFUSAL } from '../../src/sim/refusalCodes';
import { createWasmSimBridge } from '../../src/sim/wasmBridge';

// combat/downed.h ReviveEnd and DownOut, as EV revive_end's and down_out's detail.
const REVIVE_END = { done: 0, released: 1, hit: 2, moved: 3, command: 4, reach: 5, down: 6, gone: 7 } as const;
const DOWN_OUT = { finished: 0, bled_out: 1, squad_out: 2, raid: 3, gave_up: 4 } as const;
const HIT_DOWNED = 4; // combat/events.h HitDetail
const REFUSE_SQUADMATE = 19; // combat/events.h ItemRefusal (SPEC-0001 AC-7)

interface Squad {
  s: Scenario;
  /** The hero: the one who goes down. */
  a: number;
  /** A squadmate who revives. */
  b: number;
  /** A rival who downs `a`. */
  r: number;
}

/** a down by r's lights, lying; b standing 1.5 m east of it; r 20 m off. */
async function downedSquad(): Promise<Squad & { downTick: number }> {
  const s = await Scenario.create();
  const a = s.hero;
  const h = s.actor(a);
  const b = s.spawn('player', { team: 1, at: [h.x + 8, h.z] });
  const r = s.spawn('player', { team: 2, at: [h.x - 8, h.z] });
  const down = s.knockDown(a, r);
  const v = s.actor(a);
  s.place(r, v.x - 20, v.z);
  s.place(b, v.x + 1.5, v.z);
  return { s, a, b, r, downTick: down.tick };
}

describe('feel harness · downed (current rules)', () => {
  let q: Squad & { downTick: number };
  beforeEach(async () => {
    q = await downedSquad();
  });

  it('going down: EV down credits the attacker, the pool is bleed_ticks, the raid reads it as downed', () => {
    const { s, a, r, downTick } = q;
    const rules = s.down(a).rules!;
    expect(rules).toMatchObject({ bleedTicks: 3600, hp: 300, reviveTicks: 300, reviveReachM: 2, reviveHpPermille: 250 });
    expect(rules.crawlSpeedMps).toBeCloseTo(0.45, 5);

    expect(s.first('down', { actor: a })).toMatchObject({ tick: downTick, other: r, value: rules.bleedTicks });
    expect(s.first('ko', { actor: a })).toBeUndefined();
    expect(s.down(a)).toMatchObject({ down: true, downer: r, downTick });
    expect(s.actor(a).hp).toBe(0);
    expect(s.player(a)).toMatchObject({ downed: true, alive: true });
    expect(s.sim.getRaidStatus(a).heroDowned).toBe(true);
  });

  it('bleed-out: alone, it is out bled_out exactly bleed_ticks after going down, credited to the downer, then KO', () => {
    const { s, a, r, downTick } = q;
    const out = s.waitFor('down_out', { actor: a }, 3700);
    expect(out).toMatchObject({ tick: downTick + 3600, detail: DOWN_OUT.bled_out, other: r });
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out.tick, other: r });
  });

  it('crawl: a held direction moves it at crawl_speed_mps (0.45 m/s)', () => {
    const { s, a } = q;
    const p0 = s.actor(a);
    s.hold(a, { move: [1, 0] }).step(2 * TICKS_PER_SECOND);
    const p1 = s.actor(a);
    expect(Math.hypot(p1.x - p0.x, p1.z - p0.z) / 2).toBeCloseTo(0.45, 3);
    expect(s.isDown(a)).toBe(true);
  });

  it('revive: a 5 s channel (300 ticks) finishes on start + 299, standing at 25% health', () => {
    const { s, a, b } = q;
    const start = s.revive(b, a).waitFor('revive', { actor: b });
    expect(start.other).toBe(a);
    const revived = s.waitFor('revived', { actor: a }, 400);
    expect(revived.tick).toBe(start.tick + 299);
    expect(revived.other).toBe(b);
    expect(s.first('revive_end', { actor: b })).toMatchObject({ tick: revived.tick, detail: REVIVE_END.done });
    expect(s.isDown(a)).toBe(false);
    expect(s.actor(a).hp).toBe(300); // Swordmaster: 1200 x 250 / 1000
  });

  it('revive: the down player bleeds no pool while the channel runs', () => {
    const { s, a, b } = q;
    s.revive(b, a).waitFor('revive', { actor: b });
    const pool = s.down(a).pool!;
    s.step(100);
    expect(s.down(a).pool).toBe(pool);
  });

  const interrupts: Array<[keyof typeof REVIVE_END, (q: Squad) => void]> = [
    ['moved', ({ s, b }) => s.hold(b, { move: [1, 0] })],
    ['released', ({ s, b }) => s.reviveStop(b)],
    ['reach', ({ s, a, b }) => s.place(b, s.actor(a).x + 3, s.actor(a).z)],
    ['command', ({ s, b }) => s.press(b, CMD.LIGHT)],
    [
      'hit',
      ({ s, b, r }) => {
        // r swings at b from the east (a lies 1.5 m west of b), and walks off once the channel ends
        const v = s.actor(b);
        s.place(r, v.x + 1.5, v.z).hold(r, { aim: yawTo({ x: v.x + 1.5, z: v.z }, v) });
        for (let i = 0; i < 6 && !s.first('revive_end', { actor: b }); i++) s.press(r, CMD.LIGHT).step(20);
        s.hold(r, null).place(r, v.x + 20, v.z);
      },
    ],
  ];

  for (const [why, interrupt] of interrupts) {
    it(`revive interrupt: ${why} ends the channel with revive_end ${why}, the target still down`, () => {
      const { s, a, b } = q;
      s.revive(b, a).waitFor('revive', { actor: b });
      s.step(60);
      interrupt(q); // may step (a hit takes a swing)
      const end = s.first('revive_end', { actor: b }) ?? s.waitFor('revive_end', { actor: b }, 200);
      expect(end.detail, s.describe(end.tick - 30, ['revive', 'revive_end', 'hit']).join('\n')).toBe(REVIVE_END[why]);
      expect(end.other).toBe(a);
      expect(s.first('revived', { actor: a })).toBeUndefined();
      expect(s.isDown(a)).toBe(true);
    });
  }

  it('give up: down_out gave_up credited to the downer, then KO on the same tick', () => {
    const { s, a, r } = q;
    const out = s.giveUp(a).waitFor('down_out', { actor: a }, 5);
    expect(out).toMatchObject({ detail: DOWN_OUT.gave_up, other: r });
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out.tick, other: r });
  });

  it('finish by hits: another enemy empties the pool; down_out finished and the KO credit the downer', async () => {
    const { s, a, r } = q;
    const v = s.actor(a);
    const finisher = s.spawn('player', { team: 2, at: [v.x, v.z - 1.5] });
    s.hold(finisher, { aim: yawTo({ x: v.x, z: v.z - 1.5 }, v) });
    let out;
    for (let i = 0; i < 40 && !out; i++) {
      s.press(finisher, CMD.LIGHT);
      out = s.step(20).find((e) => e.type === 'down_out' && e.actor === a);
    }
    expect(out, s.describe(q.downTick, ['hit', 'down_out', 'ko']).join('\n')).toMatchObject({
      detail: DOWN_OUT.finished,
      other: r,
    });
    const drains = s.events('hit', { actor: finisher, other: a });
    expect(drains.length).toBeGreaterThan(0);
    expect(drains.every((h) => h.detail === HIT_DOWNED)).toBe(true);
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out!.tick, other: r });
  });
});

// SPEC-0001 AC-7: holding F on a downed rival finishes it after down.execute_ticks, credited to its downer; every
// interrupt leaves it down. The executor `x` is a second rival (team 2) 1.5 m east of `a`; `r` downed `a`.
describe('feel harness · SPEC-0001 AC-7 execute finisher', () => {
  let q: Squad & { x: number };
  beforeEach(async () => {
    const d = await downedSquad();
    const v = d.s.actor(d.a);
    d.s.place(d.b, v.x + 20, v.z + 20); // the squadmate stays out of it
    const x = d.s.spawn('player', { team: 2, at: [v.x + 1.5, v.z] });
    q = { ...d, x };
  });

  it('a full channel: down_out finished on start + execute_ticks - 1, credited to the downer, then KO', () => {
    const { s, a, r, x } = q;
    const ticks = s.down(a).rules!.executeTicks;
    expect(ticks).toBe(90); // balance.json down.execute_ticks: 1.5 s
    const start = s.execute(x, a).waitFor('execute', { actor: x });
    expect(start).toMatchObject({ other: a, value: ticks });
    expect(start.ev).toBe(EV.EXECUTE); // forwarded to the client
    const out = s.waitFor('down_out', { actor: a }, ticks + 5);
    expect(out).toMatchObject({ tick: start.tick + ticks - 1, detail: DOWN_OUT.finished, other: r });
    expect(s.first('execute_end', { actor: x })).toMatchObject({ tick: out.tick, detail: REVIVE_END.done, other: a });
    expect(s.first('ko', { actor: a })).toMatchObject({ tick: out.tick, other: r });
  });

  it('a squadmate is never executed (refused squadmate)', () => {
    const { s, a, b } = q;
    s.place(b, s.actor(a).x - 1.5, s.actor(a).z).execute(b, a).step(1);
    expect(s.first('item_refused', { actor: b })).toMatchObject({ value: RAID_OP.EXECUTE, detail: REFUSE_SQUADMATE });
    expect(s.first('execute', { actor: b })).toBeUndefined();
  });

  const cuts: Array<[keyof typeof REVIVE_END, (q: Squad & { x: number }) => void]> = [
    ['moved', ({ s, x }) => s.hold(x, { move: [1, 0] })],
    ['released', ({ s, x }) => s.reviveStop(x)],
    ['reach', ({ s, a, x }) => s.place(x, s.actor(a).x + 3, s.actor(a).z)],
    ['command', ({ s, x }) => s.press(x, CMD.LIGHT)],
    [
      'hit',
      ({ s, b, x }) => {
        // the squadmate swings at the executor from the east
        const v = s.actor(x);
        s.place(b, v.x + 1.5, v.z).hold(b, { aim: yawTo({ x: v.x + 1.5, z: v.z }, v) });
        for (let i = 0; i < 4 && !s.first('execute_end', { actor: x }); i++) s.press(b, CMD.LIGHT).step(20);
        s.hold(b, null).place(b, v.x + 20, v.z + 20);
      },
    ],
  ];

  for (const [why, cut] of cuts) {
    it(`execute interrupt: ${why} ends it with execute_end ${why}, the rival still down`, () => {
      const { s, a, x } = q;
      s.execute(x, a).waitFor('execute', { actor: x });
      s.step(10);
      cut(q);
      const end = s.first('execute_end', { actor: x }) ?? s.waitFor('execute_end', { actor: x }, 120);
      expect(end.detail, s.describe(end.tick - 30, ['execute', 'execute_end', 'hit']).join('\n')).toBe(REVIVE_END[why]);
      expect(s.first('down_out', { actor: a })).toBeUndefined();
      expect(s.isDown(a)).toBe(true);
    });
  }
});

// SPEC-0001 AC-8: crawling bleeds down.crawl_bleed_permille of hp a tick; lying still bleeds hp.
describe('feel harness · SPEC-0001 AC-8 crawl bleed', () => {
  it('two downed players with equal pools, one crawling: after 600 ticks the crawler lost permille / 1000 more', async () => {
    const s = await Scenario.create();
    const a = s.hero;
    const h = s.actor(a);
    const c = s.spawn('player', { team: 1, at: [h.x + 8, h.z] });
    const r = s.spawn('player', { team: 2, at: [h.x - 8, h.z] });
    s.knockDown(a, r);
    s.place(r, h.x - 30, h.z);
    s.knockDown(c, r);
    s.place(r, h.x - 30, h.z);
    s.step(90); // both lie (the fall is over)
    const rules = s.down(a).rules!;
    expect(rules.crawlBleedPermille).toBe(1500); // balance.json down.crawl_bleed_permille
    const a0 = s.down(a).pool!;
    const c0 = s.down(c).pool!;
    s.hold(a, { move: [1, 0] }).step(600);
    const crawled = a0 - s.down(a).pool!;
    const still = c0 - s.down(c).pool!;
    expect(still).toBe(600 * rules.hp);
    expect(crawled * 1000).toBe(still * rules.crawlBleedPermille);
  });
});

// SPEC-0003 (docs/specs/0003-healing-stone.md §3.1, §4, §6): the healing stone. Carried in the bag or a utility slot it
// makes a squadmate revive 180 ticks; a stranger revive needs one carried and stays 300 ticks; a completed stone
// revive uses 1 stone (bag first, then the lowest utility slot); an interrupted one uses none. `x` is a stranger to the
// downed hero `a` (team 3), standing 1.5 m west of it; `b` (the squadmate) stands 1.5 m east.
const STONE = 'healing_stone';
const WEB_ROOT = path.resolve(__dirname, '..', '..');
const BUNDLE = path.join(WEB_ROOT, 'public', 'poses-bundle.json');

async function stoneSquad(): Promise<Squad & { x: number; downTick: number }> {
  const d = await downedSquad();
  const v = d.s.actor(d.a);
  const x = d.s.spawn('player', { team: 3, at: [v.x - 1.5, v.z] });
  return { ...d, x };
}

/** The load error for a poses bundle with items.json and raid.json patched, '' when it loads and a raid starts. */
async function loadError(patch: (items: Record<string, any>, raid: Record<string, any>) => void): Promise<string> {
  const bundle = JSON.parse(fs.readFileSync(BUNDLE, 'utf8')) as Record<string, string>;
  const items = JSON.parse(bundle.items);
  const raid = JSON.parse(bundle.raid);
  patch(items, raid);
  bundle.items = JSON.stringify(items);
  bundle.raid = JSON.stringify(raid);
  const sim = await createWasmSimBridge({ nodeMode: true });
  try {
    sim.init(JSON.stringify(bundle));
    sim.loadLevel(fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', 'citadel_grounds.arena.json'), 'utf8'));
    sim.startRaid('player', 1);
    return '';
  } catch (e) {
    return String(e);
  }
}

describe('feel harness · SPEC-0003 healing stone data', () => {
  const stoneOf = (items: Record<string, any>) => items.items.find((i: { id: string }) => i.id === STONE);

  it('data (SPEC-0003): healing_stone is a stackable utility revive item, 180 ticks, used up on a revive', () => {
    const items = JSON.parse(JSON.parse(fs.readFileSync(BUNDLE, 'utf8')).items);
    expect(stoneOf(items)).toMatchObject({ kind: 'gadget', slot: 'utility', consume_on_revive: true, stats: { revive_ticks_squadmate: 180 } });
    expect(stoneOf(items).stack).toBeGreaterThan(1);
    expect(items.items[items.items.length - 1].id).toBe(STONE); // appended: no other item's def id moves
  });

  it('data (SPEC-0003): only chest_rich drops it; every other table leaves it out, so their draws do not change', () => {
    const { tables } = JSON.parse(JSON.parse(fs.readFileSync(BUNDLE, 'utf8')).items);
    for (const t of ['reliquary', 'chest_common', 'all_items']) expect(tables[t].exclude, t).toContain(STONE);
    expect(tables.chest_vault.draws.flat()).not.toContain(STONE);
    expect(tables.chest_rich.draws.flat().filter((id: string) => id === STONE)).toHaveLength(1);
  });

  it('data (SPEC-0003): load refuses revive_ticks_squadmate outside [1, down.revive_ticks] and an unknown stranger_revive_item', async () => {
    expect(await loadError(() => {})).toBe('');
    expect(await loadError((items) => (stoneOf(items).stats.revive_ticks_squadmate = 300))).toBe('');
    expect(await loadError((items) => (stoneOf(items).stats.revive_ticks_squadmate = 301))).toMatch(/revive_ticks_squadmate/);
    expect(await loadError((items) => (stoneOf(items).stats.revive_ticks_squadmate = 0))).toMatch(/revive_ticks_squadmate/);
    expect(await loadError((_, raid) => (raid.down.stranger_revive_item = 'no_such_item'))).toMatch(/stranger_revive_item/);
    expect(await loadError((_, raid) => (raid.down.stranger_revive_item = 3))).toMatch(/stranger_revive_item/);
    expect(await loadError((_, raid) => (raid.down.stranger_revive_item = null))).toBe('');
  });
});

describe('feel harness · SPEC-0003 healing stone revives', () => {
  let q: Squad & { x: number; downTick: number };
  beforeEach(async () => {
    q = await stoneSquad();
  });

  it('data (SPEC-0003): down.stranger_revive_item is healing_stone', () => {
    expect(q.s.down(q.a).rules!.strangerReviveItem).toBe(STONE);
  });

  it('AC-1 (SPEC-0003): squadmate revive without a stone is 300 ticks; EV_REVIVE carries 300', () => {
    const { s, a, b } = q;
    expect(s.itemCount(b, STONE)).toBe(0);
    const start = s.revive(b, a).waitFor('revive', { actor: b });
    expect(start).toMatchObject({ other: a, value: 300, value2: -1, ev: EV.REVIVE });
    expect(s.down(b)).toMatchObject({ reviveChannelTicks: 300, reviveStone: -1 });
    expect(s.waitFor('revived', { actor: a }, 400).tick).toBe(start.tick + 299);
  });

  it('AC-2 (SPEC-0003): squadmate stone revive is 180 ticks, completes on start + 179, and the ring fills over 180', () => {
    const { s, a, b } = q;
    s.giveItem(b, STONE);
    const start = s.revive(b, a).waitFor('revive', { actor: b });
    expect(start).toMatchObject({ other: a, value: 180, ev: EV.REVIVE });
    expect(start.value2).toBeGreaterThanOrEqual(0);
    expect(s.down(b)).toMatchObject({ reviveChannelTicks: 180, reviveStone: start.value2 });
    s.step(89); // the start tick counts: 90 ticks of 180
    expect(s.sim.getRaidStatus(a).heroBeingRevivedProgress).toBeCloseTo(0.5, 5);
    expect(s.player(a)?.reviveProgress).toBeCloseTo(0.5, 5);
    const revived = s.waitFor('revived', { actor: a }, 200);
    expect(revived.tick).toBe(start.tick + 179);
    expect(s.first('revive_end', { actor: b })).toMatchObject({ tick: revived.tick, detail: REVIVE_END.done });
    expect(s.actor(a).hp).toBe(300); // Swordmaster 1200 x 250 / 1000; SPEC-0003 Q3: the same 25% as a normal revive
    expect(s.down(b)).toMatchObject({ reviveChannelTicks: 0, reviveStone: -1 });
  });

  it('AC-3 (SPEC-0003): stranger revive without a stone is refused no_revive_item and starts no channel', () => {
    const { s, a, x } = q;
    s.revive(x, a).step(1);
    expect(s.first('item_refused', { actor: x })).toMatchObject({ value: RAID_OP.REVIVE, detail: ITEM_REFUSAL.NO_REVIVE_ITEM });
    expect(s.first('revive', { actor: x })).toBeUndefined();
    expect(s.down(x).revivingSlot).toBe(-1);
    expect(s.down(a).reviverSlot).toBe(-1);
  });

  it('AC-4 (SPEC-0003): stranger stone revive is 300 ticks and completes on start + 299', () => {
    const { s, a, x } = q;
    s.giveItem(x, STONE, 1, 0);
    const start = s.revive(x, a).waitFor('revive', { actor: x });
    expect(start).toMatchObject({ other: a, value: 300 });
    expect(start.value2).toBeGreaterThanOrEqual(0);
    expect(s.waitFor('revived', { actor: a }, 400).tick).toBe(start.tick + 299);
  });

  it('AC-5 (SPEC-0003): a completed stranger stone revive uses exactly 1 stone', () => {
    const { s, a, x } = q;
    s.giveItem(x, STONE, 2);
    s.revive(x, a).waitFor('revived', { actor: a }, 400);
    expect(s.itemCount(x, STONE)).toBe(1);
  });

  it('AC-5 (SPEC-0003): a completed 3 s squadmate stone revive uses exactly 1 stone, on the completion tick', () => {
    const { s, a, b } = q;
    s.giveItem(b, STONE, 2);
    s.revive(b, a).waitFor('revive', { actor: b });
    s.step(178);
    expect(s.itemCount(b, STONE)).toBe(2); // the tick before completion
    s.waitFor('revived', { actor: a }, 2);
    expect(s.itemCount(b, STONE)).toBe(1);
    s.step(60);
    expect(s.itemCount(b, STONE)).toBe(1); // 1 time only
  });

  it('AC-5 (SPEC-0003): an interrupted stone revive uses no stone', () => {
    const { s, a, b } = q;
    s.giveItem(b, STONE);
    s.revive(b, a).waitFor('revive', { actor: b });
    s.step(60);
    s.reviveStop(b);
    expect(s.waitFor('revive_end', { actor: b }, 5).detail).toBe(REVIVE_END.released);
    expect(s.itemCount(b, STONE)).toBe(1);
  });

  it('AC-5 (SPEC-0003): the stone comes from the bag first, then from the lowest utility slot', () => {
    const { s, a, b, r } = q;
    s.giveItem(b, STONE, 1, 2).giveItem(b, STONE, 1, 0).giveItem(b, STONE, 1);
    const slots = () => [...(s.items(b).bag ?? []), ...(s.items(b).worn ?? [])].filter((e) => e.id === STONE);
    s.revive(b, a).waitFor('revived', { actor: a }, 200);
    expect(s.items(b).bag?.some((e) => e.id === STONE)).toBe(false);
    expect(slots().map((e) => e.slot)).toEqual([5, 7]); // utility_1 (5) and utility_3 (7) kept
    s.knockDown(a, r);
    s.place(r, s.actor(a).x - 20, s.actor(a).z).place(b, s.actor(a).x + 1.5, s.actor(a).z);
    s.revive(b, a).waitFor('revived', { actor: a }, 200);
    expect(slots().map((e) => e.slot)).toEqual([7]); // utility_1 went next
  });

  it('AC-5 (SPEC-0003): the channel length is fixed on the start tick: a stone given mid-channel is not used', () => {
    const { s, a, b } = q;
    const start = s.revive(b, a).waitFor('revive', { actor: b });
    s.step(10);
    s.giveItem(b, STONE);
    expect(s.waitFor('revived', { actor: a }, 400).tick).toBe(start.tick + 299);
    expect(s.itemCount(b, STONE)).toBe(1);
  });

  // SPEC-0003 §4 rule 6 (Pablo, 2026-12-12): a reviver cannot move items, so the channel's stone cannot leave the
  // inventory and come back unused (the review's drop-and-pick-up loophole on 1 stone).
  it('AC-5 (SPEC-0003): during the channel a drop or unequip of the stone is refused busy, and the stone is used at completion', () => {
    const { s, a, b } = q;
    s.giveItem(b, STONE).giveItem(b, STONE, 1, 0);
    const bagSlot = s.items(b).bag!.find((e) => e.id === STONE)!.slot;
    const start = s.revive(b, a).waitFor('revive', { actor: b });
    expect(start.value).toBe(180);
    s.step(10);
    s.act(b, RAID_OP.DROP, { place: RAID_PLACE.BAG, index: bagSlot }).step(1);
    s.act(b, RAID_OP.UNEQUIP, { place: RAID_PLACE.WORN, index: 5 }).step(1); // utility_1
    const refused = s.events('item_refused', { actor: b });
    expect(refused.map((e) => [e.value, e.detail])).toEqual([
      [RAID_OP.DROP, ITEM_REFUSAL.BUSY],
      [RAID_OP.UNEQUIP, ITEM_REFUSAL.BUSY],
    ]);
    expect(s.itemCount(b, STONE)).toBe(2);
    expect(s.waitFor('revived', { actor: a }, 200).tick).toBe(start.tick + 179);
    expect(s.itemCount(b, STONE)).toBe(1); // the bag's stone went; the belt's stays
  });

  it('AC-5 (SPEC-0003): release still ends the channel while items are locked, and items move again after it', () => {
    const { s, a, b } = q;
    s.giveItem(b, STONE);
    const bagSlot = s.items(b).bag!.find((e) => e.id === STONE)!.slot;
    s.revive(b, a).waitFor('revive', { actor: b });
    s.step(30);
    s.reviveStop(b);
    expect(s.waitFor('revive_end', { actor: b }, 5).detail).toBe(REVIVE_END.released);
    s.act(b, RAID_OP.DROP, { place: RAID_PLACE.BAG, index: bagSlot }).step(1);
    expect(s.first('item_refused', { actor: b })).toBeUndefined();
    expect(s.itemCount(b, STONE)).toBe(0); // dropped on a pile: not used by a revive
  });

  it('AC-6 (SPEC-0003): a stone on the reviver\'s teammate does not count: the stranger revive is refused', () => {
    const { s, a, x } = q;
    const v = s.actor(a);
    const mate = s.spawn('player', { team: 3, at: [v.x - 1.5, v.z + 1] });
    s.giveItem(mate, STONE, 3);
    s.revive(x, a).step(1);
    expect(s.first('item_refused', { actor: x })).toMatchObject({ value: RAID_OP.REVIVE, detail: ITEM_REFUSAL.NO_REVIVE_ITEM });
    expect(s.first('revive', { actor: x })).toBeUndefined();
    expect(s.itemCount(mate, STONE)).toBe(3);
  });

  const stoneInterrupts: Array<[keyof typeof REVIVE_END, (q: Squad) => void]> = [
    ['moved', ({ s, b }) => s.hold(b, { move: [1, 0] })],
    ['released', ({ s, b }) => s.reviveStop(b)],
    ['reach', ({ s, a, b }) => s.place(b, s.actor(a).x + 3, s.actor(a).z)],
    ['command', ({ s, b }) => s.press(b, CMD.LIGHT)],
    [
      'hit',
      ({ s, b, r }) => {
        const v = s.actor(b);
        s.place(r, v.x + 1.5, v.z).hold(r, { aim: yawTo({ x: v.x + 1.5, z: v.z }, v) });
        for (let i = 0; i < 6 && !s.first('revive_end', { actor: b }); i++) s.press(r, CMD.LIGHT).step(20);
        s.hold(r, null).place(r, v.x + 20, v.z);
      },
    ],
    ['down', ({ s, b, r }) => void s.knockDown(b, r, 0)],
    ['gone', ({ s, a }) => s.giveUp(a)],
  ];

  for (const [why, interrupt] of stoneInterrupts) {
    it(`AC-7 (SPEC-0003): a stone revive interrupted by ${why} ends revive_end ${why} and keeps the stone`, () => {
      const { s, a, b } = q;
      s.giveItem(b, STONE);
      s.revive(b, a).waitFor('revive', { actor: b });
      s.step(30);
      interrupt(q);
      const end = s.first('revive_end', { actor: b }) ?? s.waitFor('revive_end', { actor: b }, 200);
      expect(end.detail, s.describe(end.tick - 30, ['revive', 'revive_end', 'hit', 'down']).join('\n')).toBe(REVIVE_END[why]);
      expect(s.first('revived', { actor: a })).toBeUndefined();
      expect(s.itemCount(b, STONE)).toBe(1);
    });
  }

  it('AC-8 (SPEC-0003): 2 revivers with stones on 1 squadmate: the second is refused busy; 1 stone used in total', () => {
    const { s, a, b } = q;
    const v = s.actor(a);
    const c = s.spawn('player', { team: 1, at: [v.x, v.z + 1.5] });
    s.giveItem(b, STONE).giveItem(c, STONE);
    s.revive(b, a).waitFor('revive', { actor: b });
    s.revive(c, a).step(1);
    expect(s.first('item_refused', { actor: c })).toMatchObject({ value: RAID_OP.REVIVE, detail: ITEM_REFUSAL.BUSY });
    s.waitFor('revived', { actor: a }, 200);
    expect(s.itemCount(b, STONE) + s.itemCount(c, STONE)).toBe(1);
    expect(s.itemCount(c, STONE)).toBe(1);
  });

  it('AC-9 (SPEC-0003): a finisher running on a downed stranger completes first; the 300-tick stone revive ends gone, no stone used', () => {
    const { s, a, r, x } = q;
    s.giveItem(x, STONE);
    const v = s.actor(a);
    s.place(r, v.x, v.z - 1.5);
    const exec = s.execute(r, a).waitFor('execute', { actor: r });
    const start = s.revive(x, a).waitFor('revive', { actor: x });
    expect(start).toMatchObject({ other: a, value: 300 });
    const out = s.waitFor('down_out', { actor: a }, 100);
    expect(out).toMatchObject({ tick: exec.tick + 89, detail: DOWN_OUT.finished });
    const end = s.first('revive_end', { actor: x }) ?? s.waitFor('revive_end', { actor: x }, 5);
    expect(end).toMatchObject({ other: a, detail: REVIVE_END.gone });
    expect(s.first('revived', { actor: a })).toBeUndefined();
    expect(s.itemCount(x, STONE)).toBe(1);
  });
});

// SPEC-0003 §4: down.stranger_revive_item null turns the gate off and restores SPEC-0001's stranger revive.
describe('feel harness · SPEC-0003 gate off', () => {
  it('data (SPEC-0003): with down.stranger_revive_item null a stranger with no stone revives in 300 ticks', async () => {
    const bundle = JSON.parse(fs.readFileSync(BUNDLE, 'utf8')) as Record<string, string>;
    const raid = JSON.parse(bundle.raid);
    raid.down.stranger_revive_item = null;
    bundle.raid = JSON.stringify(raid);
    const s = await Scenario.create({ bundle: JSON.stringify(bundle) });
    const a = s.hero;
    const h = s.actor(a);
    const r = s.spawn('player', { team: 2, at: [h.x - 8, h.z] });
    s.knockDown(a, r);
    const v = s.actor(a);
    s.place(r, v.x - 20, v.z);
    const x = s.spawn('player', { team: 3, at: [v.x - 1.5, v.z] });
    expect(s.down(a).rules!.strangerReviveItem).toBeNull();
    expect(s.itemCount(x, STONE)).toBe(0);
    const start = s.revive(x, a).waitFor('revive', { actor: x });
    expect(start.value).toBe(300);
    expect(s.first('item_refused', { actor: x })).toBeUndefined();
    expect(s.waitFor('revived', { actor: a }, 400).tick).toBe(start.tick + 299);
  });
});

// SPEC-0003 AC-10: a downed player inside an open seam's extract_radius_m extracts when the seam's extraction channel
// completes (two-stage seams); a stone revive on it ends gone and uses no stone. sunken_vault's quick_raid preset lets
// the first tear land on tick 1. `p` tears; `a` lies 2 m from the seam, `b` revives it from 4 m (outside the radius).
describe('feel harness · SPEC-0003 AC-10 extraction while downed', () => {
  it('AC-10 (SPEC-0003): a stone revive on a downed player who extracts ends gone, and no stone is used', async () => {
    const s = await Scenario.create({ map: 'sunken_vault' });
    const a = s.hero;
    const seamIndex = 0;
    const seam = s.sim.getSeams()[seamIndex];
    const p = s.spawn('player', { team: 1, at: [seam.x - 1, seam.z] });
    const b = s.spawn('player', { team: 1, at: [seam.x + 4, seam.z] });
    const r = s.spawn('player', { team: 2, at: [seam.x + 2, seam.z + 3] });
    s.giveItem(b, STONE);
    s.act(p, RAID_OP.TEAR, { seam: seamIndex });
    s.waitFor('seam_open', { value: seamIndex }, 4000);
    s.place(a, seam.x + 2, seam.z);
    s.knockDown(a, r);
    s.place(r, seam.x + 20, seam.z + 20).place(a, seam.x + 2, seam.z).place(b, seam.x + 4, seam.z).place(p, seam.x - 1, seam.z);
    expect(s.isDown(a)).toBe(true);
    s.act(p, RAID_OP.TEAR, { seam: seamIndex });
    s.waitFor('seam_channel', { actor: p }, 5);
    s.step(200);
    s.revive(b, a).waitFor('revive', { actor: b });
    const ext = s.waitFor('extract', { actor: a }, 200);
    const end = s.first('revive_end', { actor: b }) ?? s.waitFor('revive_end', { actor: b }, 5);
    expect(end.tick, s.describe(ext.tick - 5, ['extract', 'revive_end', 'seam_channel_end']).join('\n')).toBe(ext.tick);
    expect(end.detail).toBe(REVIVE_END.gone);
    expect(s.first('revived', { actor: a })).toBeUndefined();
    expect(s.itemCount(b, STONE)).toBe(1);
  });
});
