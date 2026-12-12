// SPEC-0023: use real raid bots. The script controls only the human and the rival.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CMD, RAID_OP, RAID_PLACE } from '../../src/sim/types';
import { Scenario, yawTo } from './scenario';

const packed = fs.readFileSync(path.resolve(__dirname, '../../public/poses-bundle.json'), 'utf8');

interface Setup {
  enabled?: boolean;
  team?: number;
  botZ?: number;
  stone?: boolean;
  rock?: boolean;
  loot?: boolean | 'diversion';
}

async function practice({ enabled = true, team = 1, botZ = 24, stone, rock, loot }: Setup = {}) {
  const bundle = JSON.parse(packed);
  const raid = JSON.parse(bundle.raid);
  raid.bots.ally.enabled = enabled;
  if (stone) raid.bots.kits.player.bag.push('healing_stone');
  bundle.raid = JSON.stringify(raid);
  // An open test plane. The optional wall blocks the rival without blocking the path to the hero.
  const arena = {
    schema: 1, gravity_mps2: 9.81,
    player_start: { x: 0, z: 0, yaw_deg: 0 },
    walls: rock ? [{ points: [[-8, -3], [8, -3]], closed: false, radius: 0.3 }] : [],
    raid: {
      preset: 'normal',
      seams: [{ x: 0, z: 20 }, { x: 40, z: 0 }, { x: -40, z: 0 }],
      chests: loot === 'diversion'
        ? [{ x: 0, z: 21, table: 'chest_vault' }, { x: 7, z: 11, table: 'all_items' }]
        : loot ? [{ x: 0, z: 21, table: 'all_items' }, { x: 0, z: 15, table: 'all_items' }] : [],
    },
  };
  const s = await Scenario.create({
    levelJson: JSON.stringify(arena), bundleJson: JSON.stringify(bundle), seed: 72,
    bots: [{ kind: 'player', level: 'normal', name: 'Ally', team, x: 0, z: botZ, yawDeg: 0 }],
  });
  const bot = s.sim.getPlayers().find(p => p.isBot);
  if (!bot) throw new Error('The test raid did not spawn its bot');
  const b = bot.actorId;
  return { s, b, a: s.hero, goal: () => s.player(b)?.botGoal };
}

async function rescue(options: Setup = {}, distance = 15) {
  const party = await practice(options);
  const { s, a, b } = party;
  const r = s.spawn('player', { team: 2, at: [0, -1.5] });
  const down = s.knockDown(a, r, 0);
  s.place(r, 50, 0);
  // The downer was out of the bot's sight and hearing. Allow the knockback to settle.
  s.step(60);
  const v = s.actor(a);
  s.place(b, v.x, v.z + distance);
  return { ...party, r, down };
}

describe('SPEC-0023 · practice squad decisions', () => {
  it.each([false, true])('AC-2 · rescues a downed ally 15 m away (stone %s)', async stone => {
    const { s, a, b, down } = await rescue({ stone });
    const start = s.waitFor('revive', { actor: b, other: a }, 600);
    expect(start.tick - down.tick).toBeGreaterThanOrEqual(60);
    expect(start.value).toBe(stone ? 180 : 300);
    expect(s.distance(a, b)).toBeLessThanOrEqual(2);
    const result = s.waitFor('revive_end', { actor: b }, start.value);
    expect(result).toMatchObject({ detail: 0, tick: start.tick + start.value - 1 });
    expect(s.first('revived', { actor: a, other: b })?.tick).toBe(result.tick);
    expect(s.sim.getRaidStatus(b).heroHasHealingStone).toBe(false);
  });

  it('AC-3 · fights a visible rival 5 m from the victim before attempting a rescue', async () => {
    const { s, a, b, r } = await rescue({}, 4);
    const v = s.actor(a);
    s.place(r, v.x, v.z - 5);
    s.waitFor('move_start', { actor: b }, 240);
    expect(s.first('revive', { actor: b })).toBeUndefined();
    s.place(r, 50, 0);
    const retry = s.waitFor('revive', { actor: b, other: a }, 600);
    expect(s.waitFor('revived', { actor: a }, 300).tick).toBe(retry.tick + 299);
  });

  it('AC-4 · stops a stone revive on danger, then retries without losing the stone', async () => {
    const { s, a, b, r } = await rescue({ stone: true });
    s.waitFor('revive', { actor: b, other: a });
    s.step(15);
    const p = s.actor(b);
    s.place(r, p.x + 3 * p.faceX, p.z + 3 * p.faceZ);
    expect(s.distance(a, r)).toBeLessThan(6);
    expect(s.waitFor('revive_end', { actor: b }, 10).detail).toBe(1); // released
    expect(s.sim.getRaidStatus(b).heroHasHealingStone).toBe(true);
    s.waitFor('move_start', { actor: b }, 180);
    s.place(r, 50, 0);
    expect(s.waitFor('revive', { actor: b, other: a }).value).toBe(180);
    s.waitFor('revived', { actor: a, other: b }, 180);
    expect(s.sim.getRaidStatus(b).heroHasHealingStone).toBe(false);
  });

  it('AC-5 · a rival behind rock does not delay the rescue', async () => {
    async function start(hidden: boolean) {
      const { s, a, b, r } = await rescue({ rock: true });
      if (hidden) {
        s.place(r, 0, -5);
        const p = s.actor(b);
        expect(s.distance(a, r)).toBeLessThan(10);
        expect(s.sim.lineClear(p.x, 1, p.z, 0, 1, -5, 0.05)).toBe(false);
      }
      return s.waitFor('revive', { actor: b, other: a }).tick;
    }
    expect(await start(true)).toBe(await start(false));
  });

  it('AC-6/8 · leaves a chest to protect a hurt teammate, then resumes that same chest', async () => {
    const { s, a, b, goal } = await practice({ botZ: 22.5, loot: true });
    const take = { actor: b, value: RAID_OP.TAKE };
    const first = s.waitFor('item', take, 900);
    expect(first.detail >>> 16).toBe(RAID_PLACE.CHEST << 8); // chest 0
    expect(goal()).toBe('loot');
    // The panel shows the damage. The attacker stays beyond sight and hearing range.
    const r = s.spawn('player', { team: 2, at: [0, -1.5] });
    s.hold(r, { aim: yawTo(s.actor(r), s.actor(a)) }).press(r, CMD.LIGHT);
    const hit = s.waitFor('hit', { actor: r, other: a }, 30);
    s.hold(r, null).place(r, 50, 0);
    const z = s.actor(b).z;
    s.stepUntil(() => goal() === 'protect' && s.actor(b).z < z, 105, 'protect the hero');
    const next = s.waitFor('item', take, 1200);
    expect(next.tick - hit.tick).toBeGreaterThanOrEqual(180);
    expect(next.detail >>> 16).toBe(first.detail >>> 16);
    expect(goal()).toBe('loot');
  });

  it.each([false, true])('AC-8 · resumes a chest beyond sight after a rescue (emptied during rescue: %s)', async emptied => {
    const { s, a, b, goal } = await practice({ botZ: 22.5, loot: 'diversion' });
    const take = { actor: b, value: RAID_OP.TAKE };
    const first = s.waitFor('item', take, 900);
    expect(first.detail >>> 16).toBe(RAID_PLACE.CHEST << 8);
    // The rescue takes the bot outside its 20 m loot sight but within the 25 m follow limit.
    s.place(a, 0, -3.5);
    const r = s.spawn('player', { team: 2, at: [0, -5] });
    s.knockDown(a, r, 0);
    s.place(r, 50, 0);
    if (emptied) {
      s.waitFor('revive', { actor: b, other: a }, 900);
      const source = { place: RAID_PLACE.CHEST, index: 0 };
      s.place(r, 0, 21).act(r, RAID_OP.OPEN, source).step();
      const remaining = () => s.sim.getChestInfo(r, 0).slots;
      s.stepUntil(() => remaining().length === 2 && remaining().every(it => it.revealed), 250, 'inspect chest');
      for (const { slot } of remaining()) s.act(r, RAID_OP.TAKE, { ...source, slot }).step();
      expect(remaining()).toHaveLength(0);
      s.place(r, 50, 0);
    }
    const revived = s.waitFor('revived', { actor: a, other: b }, 1200);
    const bot = s.actor(b);
    expect(Math.hypot(bot.x, bot.z - 21)).toBeGreaterThan(20);
    expect(Math.hypot(bot.x - 7, bot.z - 11)).toBeLessThan(20);
    // The bot heads to the remembered location before it can know which chest still contains loot.
    s.stepUntil(() => goal() === 'loot', 240, 'resume looting');
    s.step(8);
    expect(s.actor(b).z).toBeGreaterThan(bot.z);
    expect(Math.abs(s.actor(b).x - bot.x)).toBeLessThan(0.1);
    const next = s.waitFor('item', take, 1200);
    expect(next.tick - revived.tick).toBeGreaterThanOrEqual(180);
    expect(next.detail >>> 16).toBe((RAID_PLACE.CHEST << 8) + (emptied ? 1 : 0));
  });

  it('AC-7 · retreats toward a standing teammate and away from the visible rival', async () => {
    const { s, a, b, goal } = await practice({ botZ: -10 });
    const r = s.spawn('player', { team: 2, at: [0, -15] });
    s.setHp(b, 200);
    s.step(1);
    expect(goal()).toBe('retreat');
    s.step(10);
    expect(s.distance(b, a)).toBeLessThan(10);
    expect(s.distance(b, r)).toBeGreaterThan(5);
  });

  it.each([
    [true, 1, 'follow'], [false, 1, 'roam'], [true, 2, 'roam'],
  ] as const)('AC-1/10 · enabled %s and team %i produce %s beyond 25 m', async (enabled, team, expected) => {
    const { s, a, b, goal } = await practice({ botZ: 32, enabled, team });
    s.step(20);
    expect(goal()).toBe(expected);
    if (expected === 'follow') expect(s.distance(a, b)).toBeLessThan(32);
    else expect(s.distance(a, b)).toBeCloseTo(32);
  });

  it.each([10, 40])('AC-13 · a downed bot chooses a crawl target with its teammate %i m away', async distance => {
    const { s, a, b, goal } = await practice({ botZ: 10 });
    const r = s.spawn('player', { team: 2, at: [0, 8.5] });
    s.knockDown(b, r, 0);
    s.place(r, 50, 0).step(60);
    const p = s.actor(b);
    s.place(a, p.x, p.z - distance);
    s.step(90);
    expect(goal()).toBe('crawl');
    if (distance === 40) {
      expect(s.actor(b).z).toBeGreaterThan(p.z); // nearest seam at z = 20
    } else {
      expect(s.distance(a, b)).toBeLessThan(distance);
      s.stepUntil(() => s.distance(a, b) <= 2, 1400, 'crawl within revive reach');
      const stopped = s.actor(b).z;
      s.step(45);
      expect(s.actor(b).z).toBeCloseTo(stopped, 1);
    }
  });
});
