// Downed & revive presentation numbers and banner text (src/feedback/downedText.ts, downedTuning.ts): the revive
// ring's fill (AC-4), the tuning read from the poses bundle, the stranger-revive gate, and the truthful down-out and
// interrupt banners (AC-5). Pure: the tuning comes from poses/*.json, the same files the sim reads.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { downOutBanner, executeEndBanner, reviveEndBanner, reviveFill, reviveLive } from '../src/feedback/downedText';
import { ExecuteChannels, executePrompt, executingPrompt, findNearestDownedRival } from '../src/feedback/executeTarget';
import { ReviveRings } from '../src/feedback/reviveRing';
import { parseDownedTuning } from '../src/feedback/downedTuning';
import { rescueChoices } from '../src/feedback/executeTarget';
import { RAID_OP } from '../src/sim/types';

const poses = (name: string) => fs.readFileSync(path.resolve(__dirname, '../../poses', name), 'utf8');

/** A bundle shaped like the one main.ts fetches: balance and raid are JSON text under their keys. */
const bundleJson = (balance = poses('balance.json'), raid = poses('raid.json')) =>
  JSON.stringify({ balance, raid });

describe('downed tuning from the poses bundle', () => {
  it('reads the revive channel, reach and crawl speed from the same JSON the sim reads', () => {
    expect(parseDownedTuning(bundleJson())).toEqual({
      reviveChannelTicks: 300,
      reviveReachM: 2,
      crawlSpeedMps: 0.45,
      executeChannelTicks: 90,
    });
  });

  it('throws on a missing value rather than falling back to a copied number', () => {
    const balance = JSON.parse(poses('balance.json')) as { raid: Record<string, unknown> };
    delete balance.raid['down.revive_ticks'];
    expect(() => parseDownedTuning(bundleJson(JSON.stringify(balance)))).toThrow(/down\.revive_ticks/);
    const raid = JSON.parse(poses('raid.json')) as { down: Record<string, unknown> };
    delete raid.down.revive_reach_m;
    expect(() => parseDownedTuning(bundleJson(undefined, JSON.stringify(raid)))).toThrow(/revive_reach_m/);
  });
});

describe('SPEC-0003 AC-11 and AC-12', () => {
  it('gives an ally F priority and offers V only for an available rival with a stone', () => {
    const hero = { x: 0, z: 0 };
    const rival = { actorId: 7, team: 2, name: 'Sera', x: 1, z: 0, downed: true, alive: true };
    const ally = { ...rival, name: 'Ada', actorId: 8, team: 1, x: 1.5 };
    const reach = parseDownedTuning(bundleJson()).reviveReachM;
    const choices = rescueChoices([rival, ally], hero, 0, 1, reach, () => true);
    expect(choices.interact).toEqual({ op: RAID_OP.REVIVE, target: ally });
    expect(choices.stranger).toEqual({ op: RAID_OP.REVIVE, target: rival });
    const busy = rescueChoices([rival, ally], hero, 0, 1, reach, () => false);
    expect(busy).toEqual({ interact: null, stranger: null });
    const competing = rescueChoices([rival], hero, 0, 1, reach, (_, op) => op === RAID_OP.REVIVE);
    expect(competing).toEqual({ interact: null, stranger: { op: RAID_OP.REVIVE, target: rival } });
    const farther = { ...rival, actorId: 9, x: 1.4 };
    const other = rescueChoices([rival, farther], hero, 0, 1, reach, (id, op) => id === 9 && op === RAID_OP.EXECUTE);
    expect(other).toEqual({ interact: { op: RAID_OP.EXECUTE, target: farther }, stranger: null });
    for (const patch of [{ x: reach + 1 }, { alive: false }, { downed: false }, { reviveProgress: 0.5 }]) {
      expect(rescueChoices([{ ...rival, ...patch }], hero, 0, 1, reach, () => true)).toEqual({ interact: null, stranger: null });
    }
  });

  it('uses the 180-tick event for a half-filled stone ring after 90 ticks', () => {
    const rings = new ReviveRings(300, 90);
    rings.start(7, 0, 0, 100, 'revive', 180, true);
    rings.start(8, 0, 0, 100, 'revive', 300, true, true);
    rings.start(9, 0, 0, 100, 'revive', 300);
    rings.update(190);
    const [ally, stranger, standard] = rings.group.children;
    expect(ally.children[1].scale.x).toBe(0.5);
    expect(stranger.children[1].scale.x).toBe(0.3);
    expect(standard.children[1].scale.x).toBe(0.3);
    const color = (i: number) => (rings.group.children[i].children[1] as import('three').Mesh<
      import('three').CircleGeometry, import('three').MeshBasicMaterial
    >).material.color.getHex();
    expect(color(0)).toBe(color(1));
    expect(color(0)).not.toBe(color(2));
    rings.dispose();
  });
});

describe('downed & revive presentation', () => {
  it('the revive ring fills with elapsed ticks over the channel (AC-4)', () => {
    expect(reviveFill(0, 300)).toBe(0);
    expect(reviveFill(75, 300)).toBeCloseTo(0.25, 10);
    expect(reviveFill(150, 300)).toBeCloseTo(0.5, 10);
    expect(reviveFill(300, 300)).toBe(1);
    expect(reviveFill(400, 300)).toBe(1); // clamped, never overfull
    expect(reviveFill(-5, 300)).toBe(0); // clamped, never negative
    expect(reviveFill(10, 0)).toBe(0); // no channel length: no fill, no division by zero
  });

  it('a revive stays live for its channel plus the stale margin, then is over', () => {
    expect(reviveLive(100, 100, 300)).toBe(true);
    expect(reviveLive(100, 100 + 300 + 60, 300)).toBe(true);
    expect(reviveLive(100, 100 + 300 + 61, 300)).toBe(false);
    expect(reviveLive(100, 99, 300)).toBe(false);
  });

  it('a completed revive has no interrupt banner', () => {
    expect(reviveEndBanner(0)).toBeNull();
  });

  it('an interrupted revive names its cause (REVIVE_END detail)', () => {
    expect(reviveEndBanner(3)).toBe('REVIVE INTERRUPTED · MOVED');
    expect(reviveEndBanner(2)).toBe('REVIVE INTERRUPTED · HIT');
    expect(reviveEndBanner(5)).toBe('REVIVE INTERRUPTED · OUT OF REACH');
    expect(reviveEndBanner(99)).toBe('REVIVE INTERRUPTED'); // unknown detail: still says it was cut
  });

  it('a finished down names the killer (AC-5)', () => {
    expect(downOutBanner(0, 'Rival Ash')).toBe('FINISHED BY RIVAL ASH');
    expect(downOutBanner(0, null)).toBe('FINISHED BY AN ENEMY');
  });

  it('the other down-out causes are told truthfully (AC-5)', () => {
    expect(downOutBanner(1, 'Ash')).toBe('BLED OUT · SAFE POCKET ITEMS SECURED');
    expect(downOutBanner(4, null)).toBe('GAVE UP · SAFE POCKET ITEMS SECURED');
    expect(downOutBanner(3, null)).toBe('RAID OVER · SAFE POCKET ITEMS SECURED');
  });
});

describe('execute finisher (SPEC-0001 AC-7)', () => {
  const player = (actorId: number, team: number, x: number, over: Partial<{ downed: boolean; alive: boolean }> = {}) => ({
    actorId,
    name: `P${actorId}`,
    team,
    downed: true,
    alive: true,
    x,
    z: 0,
    ...over,
  });

  it('targets the nearest downed, living rival within the revive reach, never a squadmate or the hero', () => {
    const hero = { x: 0, z: 0 };
    const players = [
      player(0, 1, 0), // the hero
      player(1, 1, 0.5), // a downed squadmate: revived, never executed
      player(2, 2, 1.8),
      player(3, 2, 1.2),
      player(4, 3, 0.4, { alive: false }),
      player(5, 3, 0.3, { downed: false }),
      player(6, 2, 2.1), // out of reach
    ];
    expect(findNearestDownedRival(players, hero, 0, 1, 2.0)?.actorId).toBe(3);
    expect(findNearestDownedRival(players.slice(0, 2), hero, 0, 1, 2.0)).toBeNull();
    expect(findNearestDownedRival([player(6, 2, 2.1)], hero, 0, 1, 2.0)).toBeNull();
    // A rival under a running revive is not offered: the sim refuses the finisher (busy).
    expect(findNearestDownedRival([{ ...player(3, 2, 1.2), reviveProgress: 0.4 }], hero, 0, 1, 2.0)).toBeNull();
  });

  it('prompts the finisher and its progress, and names an interrupted finisher', () => {
    expect(executePrompt('P2')).toBe('[HOLD F] Finish P2');
    expect(executingPrompt('p2', 0.5)).toBe('FINISHING P2… 50% (HOLD F)');
    expect(executingPrompt('p2', 1.4)).toBe('FINISHING P2… 100% (HOLD F)');
    expect(executeEndBanner(0)).toBeNull();
    expect(executeEndBanner(3)).toBe('FINISHER INTERRUPTED · MOVED');
    expect(executeEndBanner(2)).toBe('FINISHER INTERRUPTED · HIT');
    expect(executeEndBanner(5)).toBe('FINISHER INTERRUPTED · OUT OF REACH');
    expect(executeEndBanner(6)).toBe('FINISHER INTERRUPTED · YOU WENT DOWN');
  });

  it('the execute ring shares the revive ring, keyed apart, over its own channel', () => {
    const rings = new ReviveRings(300, 90);
    rings.start(7, 0, 0, 100, 'revive');
    rings.start(7, 0, 0, 100, 'execute');
    expect(rings.size()).toBe(2);
    // The execute ring runs out after its 90-tick channel plus the stale margin; the revive ring is still live.
    rings.update(100 + 90 + 61);
    expect(rings.size()).toBe(1);
    // retain keeps each kind by its own channelled set.
    rings.start(7, 0, 0, 260, 'execute');
    rings.retain(new Set([7]), new Set());
    expect(rings.size()).toBe(1);
    rings.start(7, 0, 0, 260, 'execute');
    rings.end(7, false, 'execute');
    expect(rings.size()).toBe(1);
    rings.dispose();
  });

  it('SPEC-0026 AC-5: hides both rings without pausing progress or replaying an interruption', () => {
    const rings = new ReviveRings(300, 90);
    const sight = new Map([[7, true]]);
    rings.start(7, 0, 0, 100, 'revive');
    rings.start(7, 0, 0, 100, 'execute');
    rings.update(101, sight);
    const [rescue, execute] = rings.group.children;
    expect(rescue.visible && execute.visible).toBe(true);
    sight.clear();
    rings.update(120, sight);
    expect(rescue.visible || execute.visible).toBe(false);
    sight.set(7, true);
    rings.update(145, sight);
    expect(execute.visible && rescue.visible).toBe(true);
    expect(execute.children[1].scale.x).toBeCloseTo(0.5);
    expect(rescue.children[1].scale.x).toBeCloseTo(0.15);
    rings.end(7, true, 'execute');
    sight.set(7, false);
    rings.update(146, sight);
    expect(execute.visible).toBe(false);
    sight.set(7, true);
    rings.update(170, sight);
    expect(rings.group.children).toEqual([rescue]);
    rings.dispose();
  });

  it('tracks execute channels from the events and drops stale or finished ones', () => {
    const ch = new ExecuteChannels(90, 60);
    ch.start(10, 7, 100);
    ch.start(11, 8, 100);
    expect([...ch.refresh(new Set([7, 8]), 120)].sort()).toEqual([7, 8]);
    ch.end(11);
    expect([...ch.refresh(new Set([7, 8]), 120)]).toEqual([7]);
    expect([...ch.refresh(new Set([]), 121)]).toEqual([]); // the target is no longer downed
    ch.start(10, 7, 100);
    expect([...ch.refresh(new Set([7]), 100 + 90 + 61)]).toEqual([]); // past its channel and the margin
  });
  it('SPEC-0026 AC-5: removes the finisher bearing on lost sight, camera change, end or stale state', () => {
    const channels = new ExecuteChannels(90, 60);
    const sight = new Map([[2, true]]);
    channels.start(2, 4, 20);
    expect(channels.visibleExecutor(4, 21, sight)).toBe(2);
    expect(channels.visibleExecutor(3, 21, sight)).toBeUndefined();
    sight.set(2, false);
    expect(channels.visibleExecutor(4, 22, sight)).toBeUndefined();
    sight.clear();
    expect(channels.visibleExecutor(4, 23, sight)).toBeUndefined();
    sight.set(2, true);
    expect(channels.visibleExecutor(4, 110, sight)).toBeUndefined();
    channels.end(2);
    expect(channels.visibleExecutor(4, 111, sight)).toBeUndefined();
  });
});
