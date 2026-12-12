import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import actors from '../../poses/actors.json';
import { CMD, EV, type BotSpawnSpec, type FrameInput, type PlayerClassId, type SimEvent } from '../src/sim/types';

const assets = path.resolve(__dirname, '../public');
const bundle = fs.readFileSync(path.join(assets, 'poses-bundle.json'), 'utf8');
const level = fs.readFileSync(path.join(assets, 'maps/sunken_vault.arena.json'), 'utf8');
const light = 1 << CMD.LIGHT;
const idle = { moveX: 0, moveZ: 0, aimYaw: 0, targetId: -1, cmdMask: 0 };
const move = (x: number, z: number) => ({ moveX: 1, aimX: x, aimZ: z });

async function setup(kind: PlayerClassId, positions: number[][], bots: BotSpawnSpec[] = [], pillar = false) {
  const arena = JSON.parse(level);
  arena.spawns = positions.map(([x, z]) => ({ kind: 'dummy', x, z, yaw_deg: 90, room: 0 }));
  arena.pillars = pillar ? [{ x: 4, z: 13, radius: 1, blocks_hits: true }] : [];
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(bundle);
  sim.loadLevel(JSON.stringify(arena));
  const id = sim.startRaid(kind, 123, bots);
  sim.teleportActor!(id, 1, 13);
  const actor = (slot = id) => sim.getActors().find(a => a.id === slot)!;
  const targets = sim.getActors().filter(a => a.kind === 'dummy').map(a => a.id);
  const events: SimEvent[] = [];
  function run(ticks: number, input: Partial<FrameInput> = {}) {
    for (let i = 0; i < ticks; ++i) {
      sim.setInputAndStep(id, { ...idle, ...input });
      events.push(...sim.getEvents());
    }
  }
  const attack = (targetId: number, ticks = 1) => run(ticks, { targetId, cmdMask: light });
  return { sim, actor, events, run, attack, id, targets };
}

describe('Authoritative point-and-click combat', () => {
  it.each([
    ['player', 60, 1200],
    ['z_archer', 49, 800],
    ['wizard', 63, 900],
  ] as const)('%s needs a hostile and can only hit the selected target', async (kind, interval, hp) => {
    const { actor, run, attack, events, targets, id } = await setup(kind, [[2, 13], [3.2, 13]]);
    expect(actor().maxHp).toBe(hp);
    run(15, { cmdMask: light | (1 << CMD.LIGHT_HOLD) });
    attack(id, 12);
    attack(127, 12);
    expect(events.some(e => e.actor === id && e.type === EV.MOVE_START)).toBe(false);
    attack(targets[1], interval + 12);
    const starts = events.filter(e => e.actor === id && e.type === EV.MOVE_START);
    expect(starts).toHaveLength(2);
    expect(starts[1].tick - starts[0].tick).toBeGreaterThanOrEqual(interval);
    const hits = events.filter(e => e.actor === id && e.type === EV.HIT);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every(e => e.other === targets[1])).toBe(true);
  });

  it('cancels wind-up but preserves a released arrow, its target and the attack clock', async () => {
    const { sim, actor, events, id, run, attack, targets: [first, second] } =
      await setup('z_archer', [[8, 13], [3, 15]]);
    attack(first, 2);
    run(10, move(1, 15));
    expect(events.some(e => e.type === EV.PROJECTILE && e.actor === id)).toBe(false);
    for (let i = 0; i < 20 && !sim.getProjectiles().length; i++) attack(first);
    expect(sim.getProjectiles()).toHaveLength(1);
    sim.teleportActor!(first, 8, 10);
    const x = actor().x;
    run(5, move(3, 15));
    expect(actor().x).toBeGreaterThan(x);
    attack(second, 20);
    expect(events.filter(e => e.actor === id && e.type === EV.PROJECTILE)).toHaveLength(1);
    expect(events.some(e => e.actor === id && e.type === EV.HIT && e.other === first)).toBe(true);
  });

  it('routes a ground order around a solid pillar and stops immediately', async () => {
    const { actor, run, attack, events, id, targets: [target] } = await setup('player', [[8.5, 13]], [], true);
    attack(target, 10);
    expect(events.some(e => e.actor === id && e.type === EV.MOVE_START)).toBe(false);
    run(130, move(7, 13));
    const end = actor();
    expect(Math.hypot(end.x - 7, end.z - 13)).toBeLessThan(0.2);
    run(8);
    expect(actor().x).toBe(end.x);
    expect(actor().z).toBe(end.z);
  });

  it('restarts wind-up on retarget and never releases the cancelled shot', async () => {
    const { attack, events, id, targets: [first, second] } = await setup('z_archer', [[5, 13], [1, 10]]);
    attack(first, 8);
    attack(second, 8);
    expect(events.some(e => e.actor === id && e.type === EV.PROJECTILE)).toBe(false);
    attack(second, 24);
    const hits = events.filter(e => e.actor === id && e.type === EV.HIT);
    expect(hits.map(e => e.other)).toEqual([second]);
  });

  it.each([
    { pillar: true, expectedX: 3 },
    { pillar: false, expectedX: 15 },
  ])('clamps Starfall to cover or max range and bursts on its telegraph (pillar=$pillar)', async ({ pillar, expectedX }) => {
    const { run, sim, id, events } = await setup('wizard', [], [], pillar);
    run(1, { cmdMask: 1 << CMD.SKILL_Q, aimX: 40, aimZ: 13 });
    run(20);
    const [point] = sim.getHazards();
    expect(point.x).toBeCloseTo(expectedX, 2);
    expect(point.z).toBeCloseTo(13, 3);
    run(24);
    const impact = events.find(e => e.actor === id && e.type === EV.HAZARD_BURST)!;
    expect([impact.x, impact.z]).toEqual([point.x, point.z]);
  });

  it('casts Starfall at the stored cursor point while resuming an unrelated attack order', async () => {
    const { run, attack, sim, targets: [target] } = await setup('wizard', [[1, 10]]);
    run(1, { cmdMask: 1 << CMD.SKILL_Q, aimX: 5.25, aimZ: 14.5 });
    attack(target, 23);
    const [meteor] = sim.getHazards();
    expect(meteor.x).toBeCloseTo(5.25, 3);
    expect(meteor.z).toBeCloseTo(14.5, 3);
    expect(meteor.radius).toBe(3);
  });

  it('locks directional skill aim through wind-up and does not snap to a chased enemy', async () => {
    const { run, attack, actor, targets: [target] } = await setup('player', [[1, 10]]);
    run(1, { cmdMask: 1 << CMD.SKILL_Q, aimX: 7, aimZ: 13 });
    attack(target, 12);
    expect(actor().faceX).toBeGreaterThan(0.98);
    expect(actor().x).toBeGreaterThan(1);
  });

  it('keeps Threadshot on the front foe while Prism Wake passes through the group', async () => {
    for (const kind of ['z_archer', 'wizard'] as const) {
      const { run, events, targets, id } = await setup(kind, [[3, 13], [5, 13], [7, 13]]);
      const ranger = kind === 'z_archer';
      run(1, { cmdMask: 1 << (ranger ? CMD.SKILL_Q : CMD.HEAVY), aimX: 9, aimZ: 13 });
      run(1, { cmdMask: 1 << (ranger ? CMD.SKILL_RELEASE : CMD.HEAVY_RELEASE) });
      run(140);
      const hits = events.filter(e => e.actor === id && e.type === EV.HIT).map(e => e.other);
      expect(new Set(hits), kind).toEqual(new Set(ranger ? targets.slice(0, 1) : targets));
      expect(events.filter(e => e.actor === id && e.type === EV.PROJECTILE), kind).toHaveLength(ranger ? 5 : 4);
    }
  });

  it('refuses a friendly target even when the input explicitly requests a basic', async () => {
    const { attack, sim, id, events } = await setup('wizard', [], [
      { kind: 'player', team: 1, level: 'easy', name: 'Friend', x: 3, z: 13, yawDeg: 0 },
    ]);
    const ally = sim.getActors().find(a => a.team === 1 && a.id !== id)!;
    attack(ally.id, 70);
    expect(events.some(e => e.actor === id && e.type === EV.MOVE_START)).toBe(false);
  });
});

describe('Champion action handoffs at 60 Hz', () => {
  const press = (command: number) => ({
    aimX: 1, aimZ: 9, cmdMask: (1 << command) |
      (command === CMD.HEAVY ? 1 << CMD.HEAVY_RELEASE : command === CMD.SKILL_Q ? 1 << CMD.SKILL_RELEASE : 0),
  });
  it.each([
    ['player', CMD.SKILL_Q, 18], ['player', CMD.HEAVY, 18],
    ['player', CMD.SKILL_E, 22], ['player', CMD.SKILL_R, 76],
    ['z_archer', CMD.SKILL_Q, 36], ['z_archer', CMD.HEAVY, 13],
    ['z_archer', CMD.SKILL_E, 20], ['z_archer', CMD.SKILL_R, 35],
    ['wizard', CMD.SKILL_Q, 18], ['wizard', CMD.HEAVY, 39],
    ['wizard', CMD.SKILL_E, 12], ['wizard', CMD.SKILL_R, 14],
  ] as const)('%s command %i hands off after %i committed ticks', async (kind, cmd, lock) => {
    const { sim, run, events, id } = await setup(kind, []);
    run(1, press(cmd));
    // Buffer an independent cast part way through. Do not lose a final arrow, dash or pulse.
    run(4);
    run(1, press(cmd === CMD.SKILL_R ? CMD.HEAVY : CMD.SKILL_R));
    run(113);
    const starts = events.filter(e => e.type === EV.MOVE_START && e.actor === id);
    expect(starts).toHaveLength(2);
    const elapsed = starts[1].tick - starts[0].tick;
    expect(elapsed, sim.getMoveName(starts[0].move)).toBe(lock);
  });

  it.each([
    ['player', ['light_1', 'light_2', 'light_3'], 60],
    ['z_archer', ['zz_bow_1', 'zz_bow_2', 'zz_bow_3', 'zz_bow_4'], 49],
    ['wizard', ['staff_1', 'staff_2', 'staff_3', 'z_staff_4'], 63],
  ] as const)('%s cycles grounded basics across stutter steps without speeding up', async (kind, chain, interval) => {
    const { sim, actor, attack, run, events, id, targets: [target] } = await setup(kind, [[2.5, 13]]);
    for (let i = 0; i <= chain.length; ++i) {
      sim.teleportActor!(target, actor().x + 1.5, actor().z);
      attack(target, 20);
      run(interval - 20);
    }
    const starts = events.filter(e => e.type === EV.MOVE_START && e.actor === id);
    expect(starts.map(e => sim.getMoveName(e.move))).toEqual([...chain, chain[0]]);
    expect(starts.map(e => e.tick - starts[0].tick)).toEqual(starts.map((_, i) => i * interval));
  });

  const classes = [['player', 14, 60], ['z_archer', 11, 49], ['wizard', 15, 63]] as const;
  it.each(classes)('%s can move at full speed one tick after contact', async (kind, windup, interval) => {
    const { actor, attack, run, events, id, targets: [target] } = await setup(kind, [[2.5, 13]]);
    attack(target, windup);
    expect(actor().basicWindupLeft).toBe(1);
    attack(target);
    const contact = actor();
    expect(contact.basicWindupLeft).toBe(0);
    expect(contact.basicRecovery).toBe(interval - windup);
    expect(events.some(e => e.actor === id && e.type === (kind === 'player' ? EV.HIT : EV.PROJECTILE))).toBe(true);
    run(1, move(1, 10));
    const step = contact.z - actor().z;
    // Compare to the class's base speed; movement passives can accelerate subsequent ticks.
    expect(step * 60).toBeCloseTo(actors.kinds[kind].run_speed_mps, 3);
    attack(target, interval);
    const starts = events.filter(e => e.type === EV.MOVE_START && e.actor === id);
    expect(starts[1].tick - starts[0].tick).toBe(interval);
  });

  it.each(classes)('%s weaves a last-moment spell without cancelling the basic or resetting its timer', async (kind, windup, interval) => {
    const { actor, run, attack, events, id, targets: [target] } = await setup(kind, [[2.5, 13]]);
    attack(target, windup - 3);
    run(1, press(CMD.SKILL_Q));
    attack(target, 4);
    const starts = events.filter(e => e.actor === id && e.type === EV.MOVE_START);
    expect(starts).toHaveLength(2);
    expect(starts[1].tick - starts[0].tick).toBe(windup + 1);
    expect(events.some(e => e.actor === id && e.move === starts[0].move &&
      e.type === (kind === 'player' ? EV.HIT : EV.PROJECTILE))).toBe(true);
    expect(actor().basicRecovery).toBe(interval - windup - 1);
    expect(actor().faceZ).toBeLessThan(-0.95);
  });

  it('a cancelled windup never spends a combo link and long pauses reset the chain', async () => {
    const { sim, events, id, run, attack, targets: [target] } = await setup('z_archer', [[5, 13]]);
    attack(target, 12);
    run(37);
    attack(target, 8);
    run(1);
    attack(target, 12);
    run(121);
    attack(target);
    expect(events.filter(e => e.type === EV.MOVE_START && e.actor === id).map(e => sim.getMoveName(e.move)))
      .toEqual(['zz_bow_1', 'zz_bow_2', 'zz_bow_2', 'zz_bow_1']);
  });

  it.each([5, 6])('a skill pressed with %i ticks remaining respects the exact weave boundary', async left => {
    const { actor, attack, run, events, id, targets: [target] } = await setup('z_archer', [[5, 13]]);
    attack(target, 12 - left);
    expect(actor().basicWindupLeft).toBe(left);
    run(1, press(CMD.SKILL_Q));
    attack(target, left);
    const starts = events.filter(e => e.actor === id && e.type === EV.MOVE_START);
    expect(starts).toHaveLength(2);
    expect(starts[1].tick - starts[0].tick).toBe(left === 5 ? 12 : 6);
    expect(events.filter(e => e.actor === id && e.type === EV.PROJECTILE)).toHaveLength(left === 5 ? 1 : 0);
  });

  it('tapping a skill on cooldown does not interrupt an early attack windup', async () => {
    const { actor, attack, run, events, id, targets: [target] } = await setup('z_archer', [[5, 13]]);
    run(1, press(CMD.HEAVY));
    run(15);
    attack(target, 2);
    expect(actor().basicWindupLeft).toBe(10);
    run(1, press(CMD.HEAVY));
    expect(actor().basicWindupLeft).toBe(9);
    attack(target, 9);
    expect(events.filter(e => e.actor === id && e.type === EV.PROJECTILE)).toHaveLength(2);
  });

  it.each([
    ['player', CMD.SKILL_R], ['wizard', CMD.HEAVY], ['z_archer', CMD.SKILL_Q], ['z_archer', CMD.SKILL_R],
  ] as const)('%s can steer during channel %i without redirecting the cast', async (kind, cmd) => {
    const { run, actor } = await setup(kind, []);
    run(1, press(cmd));
    run(10, move(6, 13));
    expect(actor().x).toBeGreaterThan(1.3);
    expect(actor().faceZ).toBeLessThan(-0.95);
    expect(actor().moveId).toBeGreaterThanOrEqual(0);
  });

  it('Threadshot can strafe on the held frame and still releases all five arrows', async () => {
    const { run, actor, events, id } = await setup('z_archer', []);
    run(1, { aimX: 1, aimZ: 9, cmdMask: 1 << CMD.SKILL_Q });
    run(12, move(6, 13));
    const hold = actor();
    run(10, move(6, 13));
    expect(actor().moveFrame).toBe(hold.moveFrame);
    expect(actor().x - hold.x).toBeGreaterThan(0.3);
    run(1, { cmdMask: 1 << CMD.SKILL_RELEASE });
    run(45);
    const shots = events.filter(e => e.actor === id && e.type === EV.PROJECTILE);
    expect(shots.map(e => e.tick - shots[0].tick)).toEqual([0, 5, 10, 15, 22]);
  });

  it('a spell queued during a dash launches toward the recorded point from the new position', async () => {
    const { run, actor } = await setup('wizard', []);
    run(1, press(CMD.SKILL_E));
    run(1, { ...press(CMD.HEAVY), aimX: 5, aimZ: 13 });
    run(11);
    const a = actor();
    expect(a.moveName).toBe('staff_heavy');
    expect(a.z).toBeCloseTo(17, 2); // Echo Step retreats four metres opposite aim.
    expect(a.faceZ).toBeCloseTo((13 - a.z) / Math.hypot(5 - a.x, 13 - a.z), 2);
  });
});
