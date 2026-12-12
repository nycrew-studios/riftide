// Feel harness, sim side: today's downed / crawl / revive / give-up / finish rules (combat_core/src/downed.cpp,
// poses/raid.json + balance.json `down`), pinned through the WASM bridge with scripted players. SPEC-0001's ACs
// (docs/specs/0001-downed-and-revive-feel.md) add their own cases here as one-liners over Scenario.
import { beforeEach, describe, expect, it } from 'vitest';
import { Scenario, TICKS_PER_SECOND, yawTo } from './scenario';
import { CMD, EV, RAID_OP, RAID_PLACE } from '../../src/sim/types';
import { ITEM_REFUSAL } from '../../src/sim/refusalCodes';

// combat/downed.h ReviveEnd and DownOut, as EV revive_end's and down_out's detail.
const REVIVE_END = { done: 0, released: 1, hit: 2, moved: 3, command: 4, reach: 5, down: 6, gone: 7 } as const;
const DOWN_OUT = { finished: 0, bled_out: 1, squad_out: 2, raid: 3, gave_up: 4 } as const;
const HIT_DOWNED = 4; // combat/events.h HitDetail
const REFUSE_BUSY = 7; // combat/events.h ItemRefusal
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

function carrier(s: Scenario, a: number, team: number, stones: 'bag' | 'belt' | 'both' = 'bag', dx = 1.5) {
  const p = s.actor(a);
  const id = s.abi.spawnPlayer('player', team, p.x + dx, p.z, 0, false, stones);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(s.sim.getRaidStatus(id).heroHasHealingStone).toBe(true);
  return id;
}

describe('SPEC-0003 · healing stone', () => {
  it('AC-2/5/7 · the East Reliquary stone survives interruption and pays for one squad rescue', async () => {
    const s = await Scenario.create({ map: 'citadel_grounds', seed: 1337 });
    const h = s.hero;
    const home = s.actor(h);
    // Keep the normal loot roll. Move the guards away from the search and rescue.
    for (const a of s.sim.getActors()) if (a.id !== h) s.place(a.id, -29, -28);
    const source = { place: RAID_PLACE.CHEST, index: 2 };
    expect(s.sim.getRaidStatus(h).heroHasHealingStone).toBe(false);
    s.place(h, 31, 0).act(h, RAID_OP.OPEN, source);
    const item = () => s.sim.getChestInfo(h, source.index).slots.find(slot => slot.revealed && slot.name === 'healing_stone');
    s.stepUntil(() => !!item(), 600, 'East Reliquary Strongbox stone');
    const stone = item()!;
    expect(stone).toMatchObject({ slot: 1, count: 1 });
    expect(stone.uid).toBeGreaterThan(0);
    s.act(h, RAID_OP.TAKE, { ...source, slot: stone.slot }).step();
    expect(item()).toBeUndefined();
    expect(s.sim.getRaidStatus(h).heroHasHealingStone).toBe(true);

    const ally = s.spawn('player', { team: 1, at: [home.x, home.z] });
    const rival = s.spawn('player', { team: 2 });
    s.knockDown(ally, rival);
    const patient = s.actor(ally);
    s.place(rival, patient.x - 20, patient.z).place(h, patient.x + 1.5, patient.z);
    s.revive(h, ally).step(30);
    s.reviveStop(h).step();
    expect(s.first('revive_end', { actor: h })?.detail).toBe(REVIVE_END.released);
    expect(s.sim.getHeroInventory(h).bag.find(slot => slot.uid === stone.uid))
      .toMatchObject({ name: 'healing_stone', count: 1 });
    const start = s.revive(h, ally).waitFor('revive', { actor: h }, 1);
    expect(start).toMatchObject({ other: ally, value: 180, value2: 1 });
    expect(s.waitFor('revived', { actor: ally }, 179).tick).toBe(start.tick + 179);
    expect(s.sim.getRaidStatus(h).heroHasHealingStone).toBe(false);
    expect(s.sim.getHeroInventory(h).bag.some(slot => slot.name === 'healing_stone')).toBe(false);
  });

  it('AC-11 · the rescue query matches a busy refusal during a move and admits the next idle revive', async () => {
    const { s, a, b } = await downedSquad();
    const canRevive = () => s.sim.canStartDownAction!(b, a, RAID_OP.REVIVE);
    expect(canRevive()).toBe(true);
    expect(s.sim.canStartDownAction!(b, a, RAID_OP.EXECUTE)).toBe(false);
    for (const invalid of [-1, 9999]) {
      expect(s.sim.canStartDownAction!(invalid, a, RAID_OP.REVIVE)).toBe(false);
      expect(s.sim.canStartDownAction!(b, invalid, RAID_OP.REVIVE)).toBe(false);
    }
    s.press(b, CMD.LIGHT).waitFor('move_start', { actor: b }, 2);
    expect(canRevive()).toBe(false);
    s.revive(b, a).step();
    expect(s.first('item_refused', { actor: b })).toMatchObject({ detail: REFUSE_BUSY, value: RAID_OP.REVIVE });
    s.stepUntil(() => s.actor(b).moveId < 0, 120, 'finish the move');
    s.place(b, s.actor(a).x + 1.5, s.actor(a).z);
    expect(canRevive()).toBe(true);
    expect(s.revive(b, a).waitFor('revive', { actor: b }, 1).other).toBe(a);
    expect(canRevive()).toBe(false);
  });

  it('AC-11 · the seam channel blocks a rescue only until the player stops the channel', async () => {
    const s = await Scenario.create({ seed: 71, extractionFixture: true });
    const a = s.hero;
    const b = s.spawn('player', { team: 1 });
    const r = s.spawn('player', { team: 2 });
    s.knockDown(a, r);
    const seam = s.sim.getSeams()[0];
    s.place(a, seam.x - 0.65, seam.z).place(b, seam.x + 0.65, seam.z);
    const canRevive = () => s.sim.canStartDownAction!(b, a, RAID_OP.REVIVE);
    expect(canRevive()).toBe(true);
    s.act(b, RAID_OP.TEAR, { seam: seam.index }).step();
    expect(s.sim.getSeams()[0].channeler).toBe(b);
    expect(canRevive()).toBe(false);
    s.revive(b, a).step();
    expect(s.first('item_refused', { actor: b })).toMatchObject({ detail: REFUSE_BUSY, value: RAID_OP.REVIVE });
    s.hold(b, { move: [0, 1] }).step();
    s.hold(b, null).step();
    expect(s.sim.getSeams()[0].channeler).toBe(-1);
    expect(canRevive()).toBe(true);
    expect(s.revive(b, a).waitFor('revive', { actor: b }, 1).other).toBe(a);
  });

  it('AC-9/11 · an active finisher blocks a second finisher but allows a stranger with a stone to revive', async () => {
    const { s, a, r } = await downedSquad();
    const v = s.actor(a);
    s.place(r, v.x, v.z - 1.5);
    const x = carrier(s, a, 2, 'bag', -1.5);
    expect(s.sim.canStartDownAction!(r, a, RAID_OP.REVIVE)).toBe(false);
    expect(s.sim.canStartDownAction!(r, a, RAID_OP.EXECUTE)).toBe(true);
    expect(s.sim.canStartDownAction!(x, a, RAID_OP.EXECUTE)).toBe(true);
    s.execute(r, a).step();
    expect(s.sim.canStartDownAction!(x, a, RAID_OP.EXECUTE)).toBe(false);
    expect(s.sim.canStartDownAction!(x, a, RAID_OP.REVIVE)).toBe(true);
    expect(s.revive(x, a).waitFor('revive', { actor: x }, 1).other).toBe(a);
  });

  it.each([[1, 'both', 180], [2, 'belt', 300]] as const)(
    'AC-2/4/5 · team %i, %s, %i ticks', async (team, stones, ticks) => {
      const { s, a, b } = await downedSquad();
      s.place(b, s.actor(a).x + 8, s.actor(a).z);
      const x = carrier(s, a, team, stones);
      const start = s.revive(x, a).waitFor('revive', { actor: x }, 1);
      expect(start).toMatchObject({ value: ticks, value2: 1, other: a });
      s.step(ticks / 2 - 1);
      expect(s.sim.getRaidStatus(x)).toMatchObject({
        heroRevivingProgress: 0.5, heroReviveTicksTotal: ticks, heroRevivingWithStone: true,
      });
      expect(s.sim.getRaidStatus(a)).toMatchObject({
        heroBeingRevivedProgress: 0.5, heroBeingRevivedTicksTotal: ticks, heroBeingRevivedWithStone: true,
      });
      expect(s.player(a)).toMatchObject({ reviveWithStone: true, reviveProgress: 0.5 });
      s.step(ticks / 2 - 1);
      expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(true);
      expect(s.waitFor('revived', { actor: a }, 1).tick).toBe(start.tick + ticks - 1);
      expect(s.actor(a).hp).toBe(s.actor(a).maxHp * 0.25);
      const inv = s.sim.getHeroInventory(x);
      expect(inv.bag.filter(i => i.name === 'healing_stone')).toHaveLength(0);
      expect(inv.worn.utility_4 === 'healing_stone').toBe(stones === 'both');
      expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(stones === 'both');
    });

  it('AC-5/7 · reserves the last stone until a hit downs the reviver', async () => {
    const { s, a, b, r } = await downedSquad();
    s.place(b, s.actor(a).x + 8, s.actor(a).z);
    const x = carrier(s, a, 1);
    s.revive(x, a).step(5);
    s.act(x, RAID_OP.DROP, { place: RAID_PLACE.BAG, index: 0 }).step();
    expect(s.first('item_refused', { actor: x })).toMatchObject({ detail: REFUSE_BUSY, value: RAID_OP.DROP });
    s.act(x, RAID_OP.SORT, { place: RAID_PLACE.BAG, index: 0 }).step();
    expect(s.events('item_refused', { actor: x }).some(e => e.detail === REFUSE_BUSY && e.value === RAID_OP.SORT)).toBe(true);
    s.knockDown(x, r, 0);
    expect(s.first('revive_end', { actor: x })?.detail).toBe(REVIVE_END.down);
    expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(true);
  });

  it('AC-8 · only the first reviver spends a stone', async () => {
    const { s, a, b } = await downedSquad();
    s.place(b, s.actor(a).x + 8, s.actor(a).z);
    const x = carrier(s, a, 1);
    const y = carrier(s, a, 1, 'bag', -1.5);
    s.revive(x, a).revive(y, a).step(180);
    expect(s.first('item_refused', { actor: y })?.detail).toBe(REFUSE_BUSY);
    expect(s.first('revived', { actor: a })?.other).toBe(x);
    expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(false);
    expect(s.sim.getRaidStatus(y).heroHasHealingStone).toBe(true);
  });

  it('AC-9 · a successful finisher preserves the competing stranger stone', async () => {
    const { s, a, r } = await downedSquad();
    const v = s.actor(a);
    s.place(r, v.x, v.z - 1.5);
    const x = carrier(s, a, 2, 'bag', -1.5);
    s.execute(r, a).revive(x, a).step(91);
    expect(s.first('revive', { actor: x })?.value).toBe(300);
    expect(s.first('down_out', { actor: a })?.detail).toBe(DOWN_OUT.finished);
    expect(s.first('revive_end', { actor: x })?.detail).toBe(REVIVE_END.gone);
    expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(true);
  });
});

describe('#71 · rescue window evidence', () => {
  it('extracts a downed ally inside the seam without a revive or a death', async () => {
    const s = await Scenario.create({ seed: 71, extractionFixture: true });
    const a = s.hero;
    const b = s.spawn('player', { team: 1 });
    const r = s.spawn('player', { team: 2 });
    s.knockDown(a, r);
    const seam = s.sim.getSeams()[0];
    s.place(a, seam.x - 0.65, seam.z).place(b, seam.x + 0.65, seam.z);
    expect(s.isDown(a)).toBe(true);
    s.act(b, RAID_OP.TEAR, { seam: seam.index });
    s.step(240);
    // AC-10. The reviver stands outside the extraction radius but within 2 m of the target.
    const x = carrier(s, a, 1, 'bag', -1.85);
    s.revive(x, a).waitFor('revive', { actor: x }, 1);
    const exit = s.waitFor('extract', { actor: a }, 100);
    s.step(1);
    expect(s.first('revive_end', { actor: x })?.detail).toBe(REVIVE_END.gone);
    expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(true);
    expect(s.first('extract', { actor: b })?.tick).toBe(exit.tick);
    expect(s.sim.getRaidOutcome(a)).toBe('extracted');
    expect(s.isDown(a)).toBe(false);
    expect(s.timeline.filter(e => e.actor === a && ['revived', 'down_out', 'ko'].includes(e.type))).toEqual([]);
  });

  it('allows an adjacent ally to respond one tick after a visible light downs the hero', async () => {
    const s = await Scenario.create({ seed: 71 });
    const a = s.hero;
    const h = s.actor(a);
    const b = s.spawn('player', { team: 1, at: [h.x + 1.25, h.z + 0.7] });
    const r = s.spawn('player', { team: 2, at: [h.x, h.z - 1.5] });
    s.setHp(a, 1).hold(r, { aim: yawTo(s.actor(r), h) }).press(r, CMD.LIGHT);
    const start = s.waitFor('move_start', { actor: r }, 2);
    const p = s.actor(a);
    const q = s.actor(r);
    expect(s.sim.sightClearWithGadgets?.(p.x, p.y + 1.25, p.z, q.x, q.y + 1.25, q.z, 0.15)).toBe(true);
    const down = s.waitFor('down', { actor: a }, 30);
    expect(s.first('hit', { actor: r, other: a })).toMatchObject({ tick: down.tick, move: start.move });
    expect(down.tick - start.tick).toBe(6);
    s.revive(b, a);
    expect(s.waitFor('revive', { actor: b }, 1)).toMatchObject({ tick: down.tick + 1, other: a });
  });

  it.each([
    ['player', CMD.LIGHT, 1.5, 'hitbox'],
    ['wizard', CMD.LIGHT, 3, 'projectile'],
    ['wizard', CMD.SKILL_R, 2, 'hazard'],
  ] as const)('reports %s command %i at %i m as %s', async (kind, command, distance, source) => {
    const s = await Scenario.create({ seed: 71 });
    const a = s.hero;
    const h = s.actor(a);
    s.spawn('player', { team: 1, at: [h.x + 8, h.z] });
    const r = s.spawn(kind, { team: 2, at: [h.x, h.z - distance] });
    s.setHp(a, 1).hold(r, { aim: yawTo(s.actor(r), h) }).press(r, command);
    const down = s.waitFor('down', { actor: a }, 180);
    const hit = s.first('hit', { actor: r, other: a });
    expect(hit?.tick).toBe(down.tick);
    const events = s.sim.getEvents();
    expect(events.find(e => e.type === EV.HIT && e.other === a)).toMatchObject({
      tick: down.tick, actor: r, hitSource: source, move: hit?.move,
    });
    expect(events.filter(e => e.type !== EV.HIT).every(e => e.hitSource === undefined)).toBe(true);
  });
});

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
    expect(start).toMatchObject({ value: 300, value2: 0 });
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
    it(`SPEC-0003 AC-7 · ${why} preserves a carried stone`, () => {
      const { s, a, b } = q;
      s.place(b, s.actor(a).x + 8, s.actor(a).z);
      const x = carrier(s, a, 1);
      s.revive(x, a).step(30);
      interrupt({ ...q, b: x });
      s.step(1);
      expect(s.first('revive_end', { actor: x })?.detail).toBe(REVIVE_END[why]);
      expect(s.sim.getRaidStatus(x).heroHasHealingStone).toBe(true);
    });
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

// #71. The simulation handles actions on the same tick in submission order.
describe('feel harness · contested rescues', () => {
  let q: Squad & { x: number };
  beforeEach(async () => {
    const d = await downedSquad();
    const target = d.s.actor(d.a);
    // An unarmed rival without a bag or belt item stands opposite the squadmate.
    const x = d.s.spawn('player', { team: 2, at: [target.x - 1.5, target.z], kit: false });
    q = { ...d, x };
  });

  it('a revive submitted first blocks an execution for the entire channel', () => {
    const { s, a, b, x } = q;
    const start = s.revive(b, a).execute(x, a).waitFor('revive', { actor: b }, 1);
    s.step(297);
    s.execute(x, a).step();
    expect(s.events('item_refused', { actor: x })).toMatchObject([
      { tick: start.tick, value: RAID_OP.EXECUTE, detail: REFUSE_BUSY },
      { tick: start.tick + 298, value: RAID_OP.EXECUTE, detail: REFUSE_BUSY },
    ]);
    expect(s.waitFor('revived', { actor: a }, 1)).toMatchObject({ tick: start.tick + 299, other: b });
    expect(s.first('execute', { actor: x })).toBeUndefined();
    expect(s.first('down_out', { actor: a })).toBeUndefined();
  });

  it('an execution submitted first continues when a squadmate starts a revive', () => {
    const { s, a, b, r, x } = q;
    const start = s.execute(x, a).revive(b, a).waitFor('execute', { actor: x }, 1);
    expect(s.first('revive', { actor: b })).toMatchObject({ tick: start.tick, other: a });
    const out = s.waitFor('down_out', { actor: a }, 90);
    expect(out).toMatchObject({ tick: start.tick + 89, other: r, detail: DOWN_OUT.finished });
    expect(s.first('execute_end', { actor: x })).toMatchObject({ tick: out.tick, detail: REVIVE_END.done });
    // The simulation checks revives before executions. The reviver loses the target on the next tick.
    expect(s.waitFor('revive_end', { actor: b }, 1)).toMatchObject({ tick: out.tick + 1, detail: REVIVE_END.gone });
    expect(s.first('revived', { actor: a })).toBeUndefined();
  });

  it('interrupting the execution leaves the competing revive on its original timer', () => {
    const { s, a, b, x } = q;
    s.execute(x, a).waitFor('execute', { actor: x }, 1);
    const start = s.revive(b, a).waitFor('revive', { actor: b }, 1);
    s.step(30);
    const end = s.hold(x, { move: [-1, 0] }).waitFor('execute_end', { actor: x }, 1);
    expect(end).toMatchObject({ other: a, detail: REVIVE_END.moved });
    s.hold(x, null);
    expect(s.waitFor('revived', { actor: a }, 300)).toMatchObject({ tick: start.tick + 299, other: b });
    expect(s.first('down_out', { actor: a })).toBeUndefined();
  });

  it('SPEC-0003 AC-3/6 · a stranger cannot use a teammate’s stone', () => {
    const { s, a, x } = q;
    carrier(s, a, 2, 'bag', -5);
    s.revive(x, a).step();
    expect(s.first('item_refused', { actor: x })).toMatchObject({
      detail: ITEM_REFUSAL.NO_REVIVE_ITEM, value: RAID_OP.REVIVE,
    });
    expect(s.first('revive', { actor: x })).toBeUndefined();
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
