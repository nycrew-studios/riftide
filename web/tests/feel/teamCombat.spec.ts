import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CMD, EV, RAID_OP } from '../../src/sim/types';
import { createWasmSimBridge } from '../../src/sim/wasmBridge';
import { Scenario, yawTo } from './scenario';

const MARK_END = { expired: 0, replaced: 1, targetDown: 2, targetOut: 3 } as const;

async function encounter(bundleJson?: string) {
  const s = await Scenario.create({ hero: 'z_archer', extractionFixture: true, bundleJson });
  const h = s.actor(s.hero);
  const rival = s.spawn('player', { team: 2, at: [h.x, h.z - 3], kit: false });
  return { s, rival };
}

function shoot(s: Scenario, actor: number, other: number) {
  s.hold(actor, { aim: yawTo(s.actor(actor), s.actor(other)) }).press(actor, CMD.LIGHT);
  return s.waitFor('hit', { actor, other }, 60);
}

function expectExpiry(s: Scenario, actor: number, other: number, hitTick: number, duration = 240) {
  expect(s.tick).toBeLessThan(hitTick + duration);
  s.step(hitTick + duration - 1 - s.tick);
  expect(s.sim.getRaidStatus(actor)).toMatchObject({ markTarget: other, markTicks: 1 });
  s.step();
  expect(s.sim.getRaidStatus(actor)).toMatchObject({ markTarget: -1, markTicks: 0 });
}

describe('SPEC-0022 AC-1 · passive settings', () => {
  const bundle = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../public/poses-bundle.json'), 'utf8'));
  const balance = JSON.parse(bundle.balance);
  let loader: Awaited<ReturnType<typeof createWasmSimBridge>>;

  beforeAll(async () => {
    loader = await createWasmSimBridge({ nodeMode: true });
  });

  function configured(overrides: Record<string, unknown>) {
    const passives = { ...balance.passives, ...overrides };
    return JSON.stringify({ ...bundle, balance: JSON.stringify({ ...balance, passives }) });
  }

  it('AC-2 · a revive restores only the time left on a long mark', async () => {
    const { s, rival } = await encounter(configured({ innate: { window_ticks: 600, max_stacks: 3 } }));
    s.place(s.hero, 0, 3);
    s.place(rival, 0, 0);
    const helper = s.spawn('player', { team: 2, at: [4, 0] });
    const ally = s.spawn('player', { at: [-4, 0] });
    const hit = shoot(s, s.hero, rival);
    s.knockDown(rival, ally);
    s.place(ally, -4, 0);
    s.place(rival, 0, 0);
    s.place(helper, 1.5, 0);
    const revived = s.revive(helper, rival).waitFor('revived', { actor: rival }, 320);
    expect(s.events('mark')).toMatchObject([
      { tick: hit.tick, value: 600 },
      { tick: revived.tick, actor: s.hero, other: rival, value: 600 - (revived.tick - hit.tick) },
    ]);
    expectExpiry(s, s.hero, rival, hit.tick, 600);
    expect(s.events('mark_end')).toMatchObject([
      { detail: MARK_END.targetDown },
      { tick: hit.tick + 600, detail: MARK_END.expired },
    ]);
  });

  it('uses the configured duration, stack cap and personal damage bonus on real hits', async () => {
    const { s, rival } = await encounter(configured({
      innate: { window_ticks: 180, max_stacks: 1 },
      ranger_mark: { bonus_permille: 200 },
    }));
    const first = shoot(s, s.hero, rival);
    expect(s.sim.getRaidStatus(s.hero)).toMatchObject({ innateStacks: 1, markTarget: rival, markTicks: 180 });
    s.step(110);
    const second = shoot(s, s.hero, rival);
    expect(second.move).toBe(first.move);
    expect(first.value).toBeGreaterThan(0);
    expect(second.value).toBe(Math.round(first.value * 1.2));
    expect(s.events('mark')).toMatchObject([
      { tick: first.tick, actor: s.hero, other: rival, value: 180 },
      { tick: second.tick, actor: s.hero, other: rival, value: 180 },
    ]);
    expect(s.sim.getRaidStatus(s.hero)).toMatchObject({ innateStacks: 1, markTicks: 180 });
    expectExpiry(s, s.hero, rival, second.tick, 180);
    expect(s.sim.getRaidStatus(s.hero).innateStacks).toBe(0);
  });

  it.each(['player', 'wizard'] as const)('uses the same window for %s without creating a Ranger mark', async hero => {
    const s = await Scenario.create({
      hero,
      extractionFixture: true,
      bundleJson: configured({ innate: { window_ticks: 60, max_stacks: 1 } }),
    });
    if (hero === 'wizard') {
      s.press(s.hero, CMD.SKILL_R);
      s.stepUntil(() => s.sim.getRaidStatus(s.hero).innateStacks === 1, 20, 'Nova grants resonance');
    } else {
      const h = s.actor(s.hero);
      const rival = s.spawn('player', { team: 2, at: [h.x, h.z - 1.5], kit: false });
      shoot(s, s.hero, rival);
    }
    s.step(59);
    expect(s.sim.getRaidStatus(s.hero)).toMatchObject({ innateStacks: 1, markTarget: -1, markTicks: 0 });
    s.step();
    expect(s.sim.getRaidStatus(s.hero).innateStacks).toBe(0);
    expect(s.events('mark')).toEqual([]);
    expect(s.events('mark_end')).toEqual([]);
  });

  it.each([[60, 1, 0], [600, 5, 200]])(
    'accepts %i ticks, %i stacks and %i per mille',
    (window_ticks, max_stacks, bonus_permille) => {
      expect(() => loader.init(configured({
        innate: { window_ticks, max_stacks },
        ranger_mark: { bonus_permille },
      }))).not.toThrow();
    },
  );

  it.each([
    ['innate', 'window_ticks', 59],
    ['innate', 'window_ticks', 601],
    ['innate', 'max_stacks', 0],
    ['innate', 'max_stacks', 6],
    ['innate', 'max_stacks', 1.5],
    ['ranger_mark', 'bonus_permille', -1],
    ['ranger_mark', 'bonus_permille', 201],
    ['ranger_mark', 'bonus_permille', '100'],
    ['innate', 'unknown_innate', 1],
    ['ranger_mark', 'unknown_bonus', 1],
  ] as const)('rejects %s.%s = %s during load', (group, key, value) => {
    const passives = JSON.parse(bundle.balance).passives;
    passives[group][key] = value;
    expect(() => loader.init(configured(passives))).toThrow(key);
  });

  it('rejects an unknown passive group during load', () => {
    expect(() => loader.init(configured({ unknown_group: {} }))).toThrow('unknown_group');
  });

  it('rejects incomplete passive settings instead of silently restoring defaults', () => {
    expect(() => loader.init(configured({ innate: { window_ticks: 180 } }))).toThrow('max_stacks');
    expect(() => loader.init(configured({ ranger_mark: {} }))).toThrow('bonus_permille');
  });
});

describe('SPEC-0022 · Hunter’s Mark', () => {
  it('AC-2 · switching targets ends the previous mark once and starts the new mark', async () => {
    const { s, rival } = await encounter();
    const first = shoot(s, s.hero, rival);
    s.step(110);
    const h = s.actor(s.hero);
    s.place(rival, h.x + 3, h.z);
    const next = s.spawn('player', { team: 2, at: [h.x, h.z - 3], kit: false });
    const second = shoot(s, s.hero, next);
    expect(s.sim.getRaidStatus(s.hero)).toMatchObject({ markTarget: next, markTicks: 240 });
    expectExpiry(s, s.hero, next, second.tick);
    expect(s.events('mark')).toMatchObject([
      { tick: first.tick, actor: s.hero, other: rival, value: 240 },
      { tick: second.tick, actor: s.hero, other: next, value: 240 },
    ]);
    expect(s.events('mark_end')).toMatchObject([
      { tick: second.tick, actor: s.hero, other: rival, detail: MARK_END.replaced },
      { tick: second.tick + 240, actor: s.hero, other: next, detail: MARK_END.expired },
    ]);
  });

  it('AC-2 · a downed target ends the signal once, even if the target then gives up', async () => {
    const { s, rival } = await encounter();
    const ally = s.spawn('player', { at: [s.actor(s.hero).x + 3, s.actor(s.hero).z] });
    shoot(s, s.hero, rival);
    s.knockDown(rival, ally);
    expect(s.isDown(rival)).toBe(true);
    expect(s.events('mark_end')).toMatchObject([
      { actor: s.hero, other: rival, detail: MARK_END.targetDown },
    ]);
    s.giveUp(rival).waitFor('down_out', { actor: rival }, 2);
    s.step(240);
    expect(s.events('mark_end')).toHaveLength(1);
  });

  it('AC-2 · a standing rival who extracts ends the signal before the timer expires', async () => {
    const { s, rival } = await encounter();
    const seam = s.sim.getSeams()[0];
    const opener = s.spawn('player', { team: 2, at: [seam.x + 0.65, seam.z] });
    s.act(opener, RAID_OP.TEAR, { seam: seam.index }).step(240);
    shoot(s, s.hero, rival);
    s.place(rival, seam.x - 0.65, seam.z);
    s.waitFor('extract', { actor: rival }, 100);
    s.step();
    expect(s.events('mark_end')).toMatchObject([
      { actor: s.hero, other: rival, detail: MARK_END.targetOut },
    ]);
  });

  it('AC-3 · checks each viewer separately and drops sight behind a Citadel pillar', async () => {
    const s = await Scenario.create({ extractionFixture: true });
    s.place(s.hero, -6, -3);
    const ally = s.spawn('z_archer', { at: [-3, -9] });
    const rival = s.spawn('player', { team: 2, at: [-6, -9] });
    const sees = (viewer: number) => s.sim.signalSight!(viewer, rival);
    expect(sees(ally)).toBe(true);
    expect(sees(s.hero)).toBe(false);
    s.place(s.hero, -3, -7);
    expect(sees(s.hero)).toBe(true);
    s.place(s.hero, -6, -3);
    expect(sees(s.hero)).toBe(false);
    expect(sees(-1)).toBe(false);
    expect(s.sim.signalSight!(ally, 999)).toBe(false);
  });

  it('AC-3 · smoke blocks sight until the viewer’s team reveals the target with a flare', async () => {
    const s = await Scenario.create({ extractionFixture: true });
    s.place(s.hero, 0, 3);
    const ally = s.spawn('z_archer', { at: [-2, 3] });
    const outsider = s.spawn('player', { team: 3, at: [2, 3] });
    const rival = s.spawn('player', { team: 2, at: [0, -3] });
    const sees = (viewer: number) => s.sim.signalSight!(viewer, rival);
    expect(sees(ally)).toBe(true);
    expect(sees(outsider)).toBe(true);
    s.hold(s.hero, { aim: 0 }).useUtility(s.hero, 2, 600).step(65);
    expect(sees(ally)).toBe(false);
    expect(sees(outsider)).toBe(false);
    s.useUtility(s.hero, 1, 600).step();
    expect(sees(ally)).toBe(true);
    expect(sees(outsider)).toBe(false);
  });

  it('AC-2/4/6 · a Solo Ranger refreshes the personal bonus with a second hit', async () => {
    const { s, rival } = await encounter();
    const first = shoot(s, s.hero, rival);
    s.step(110);
    const second = shoot(s, s.hero, rival);
    expect(s.sim.getRaidStatus(s.hero).markTicks).toBe(240);
    expect(s.sim.getEvents().find(e => e.type === EV.MARK)).toMatchObject({
      tick: second.tick, actor: s.hero, other: rival, value: 240, x: 0, z: 0,
    });
    expect(second.move).toBe(first.move);
    expect(first.value).toBeGreaterThan(0);
    expect(second.value).toBe(Math.round(first.value * 1.1));
    expectExpiry(s, s.hero, rival, second.tick);
    expect(s.sim.getEvents().find(e => e.type === EV.MARK_END)).toMatchObject({
      tick: second.tick + 240, actor: s.hero, other: rival, detail: MARK_END.expired, x: 0, z: 0,
    });
    expect(s.events('mark')).toMatchObject([
      { tick: first.tick, actor: s.hero, other: rival, value: 240 },
      { tick: second.tick, actor: s.hero, other: rival, value: 240 },
    ]);
    expect(s.events('mark_end')).toMatchObject([
      { tick: second.tick + 240, actor: s.hero, other: rival, detail: MARK_END.expired },
    ]);
  });

  it('AC-4/5/6 · two Rangers on one target keep independent bonuses and timers', async () => {
    const { s, rival } = await encounter();
    const h = s.actor(s.hero);
    const ally = s.spawn('z_archer', { at: [h.x + 2, h.z], kit: false });
    const first = shoot(s, s.hero, rival);
    expect(s.sim.getRaidStatus(ally).markTarget).toBe(-1);
    s.step(75);
    const next = shoot(s, ally, rival);
    expect(next.move).toBe(first.move);
    expect(next.value).toBe(first.value);
    expect(s.sim.getRaidStatus(ally).markTarget).toBe(rival);
    const slot = s.sim.getPlayers().find(p => p.actorId === rival)!.playerSlot;
    const merged = { marked: false, targets: [{ slot, expires: next.tick + 240 }] };
    expect(s.sim.getRaidStatus(s.hero).marks).toEqual(merged);
    expect(s.sim.getRaidStatus(rival).marks).toEqual({ marked: true, targets: [] });
    expectExpiry(s, s.hero, rival, first.tick);
    expect(s.sim.getRaidStatus(s.hero).marks).toEqual(merged);
    expectExpiry(s, ally, rival, next.tick);
    expect(s.sim.getRaidStatus(rival).marks).toEqual({ marked: false, targets: [] });
  });

  it('AC-5 · a Swordmaster hit cannot extend the Ranger’s mark', async () => {
    const { s, rival } = await encounter();
    const h = s.actor(s.hero);
    const ally = s.spawn('player', { at: [h.x + 3, h.z] });
    const first = shoot(s, s.hero, rival);
    s.step(120);
    const target = s.actor(rival);
    s.place(ally, target.x, target.z + 1.5);
    s.hold(ally, { aim: yawTo(s.actor(ally), target) }).press(ally, CMD.LIGHT);
    expect(s.waitFor('hit', { actor: ally, other: rival }, 60).value).toBeGreaterThan(0);
    expectExpiry(s, s.hero, rival, first.tick);
  });
});
