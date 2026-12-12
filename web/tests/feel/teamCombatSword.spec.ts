import { describe, expect, it } from 'vitest';
import { CMD } from '../../src/sim/types';
import { Scenario } from './scenario';

// Open ground isolates the chase from walls, monsters and extraction.
const levelJson = JSON.stringify({
  schema: 1, gravity_mps2: 9.81,
  player_start: { x: 0, z: 0, yaw_deg: -90 },
  walls: [],
  raid: { preset: 'normal', seams: [{ x: 40, z: 0 }, { x: -40, z: 0 }, { x: 0, z: 40 }] },
});

async function chase() {
  const s = await Scenario.create({ levelJson });
  const ally = s.spawn('player', { team: 1, at: [3.3, -3] });
  const rival = s.spawn('player', { team: 2, at: [3.3, 2] });
  s.hold(ally, { move: [0, -1] }).hold(rival, { move: [0, -1] });
  s.hold(s.hero, { aim: -Math.PI / 2 }).press(s.hero, CMD.SKILL_E);
  s.step(13);
  expect(s.actor(s.hero).moveName).toBe('zzz_sw_judgement');
  expect(s.actor(rival).z).toBeLessThan(2);
  expect(s.distance(ally, rival)).toBeCloseTo(5);
  return { s, ally, rival };
}

describe('SPEC-0022 Swordmaster interrupts a pursuit', () => {
  it('AC-11 only shares a visible rival with the caster and allies, without resetting the window', async () => {
    const s = await Scenario.create({ extractionFixture: true });
    s.place(s.hero, -3, -9);
    const ally = s.spawn('player', { at: [-3, -7] });
    const rival = s.spawn('player', { team: 2, at: [-6, -9] });
    const opponent = s.spawn('player', { team: 2, at: [-6, -11] });
    s.place(opponent, -3, -7.9);
    const openings = (viewer: number) => s.sim.getRaidStatus(viewer).openings;
    expect(openings(ally)).toEqual([]);
    s.hold(s.hero, { aim: Math.PI / 2 }).press(s.hero, CMD.SKILL_E);
    const hit = s.waitFor('hit', { actor: s.hero, other: rival }, 25);
    const window = [{ slot: s.player(rival)!.playerSlot, start: hit.tick, expires: hit.tick + s.actor(rival).reactionTicksLeft! }];
    expect(openings(s.hero)).toEqual(window);
    expect(openings(ally)).toEqual(window);
    expect(openings(rival)).toEqual([]);
    s.place(opponent, -6, -11);
    expect(s.sim.signalSight!(opponent, rival)).toBe(true);
    expect(openings(opponent)).toEqual([]);
    // Only the ally moves behind the Citadel pillar. The target stays frozen during these two ticks.
    s.place(ally, -6, -3);
    s.step();
    expect(s.sim.signalSight!(ally, rival)).toBe(false);
    expect(openings(ally)).toEqual([]);
    expect(openings(s.hero)).toEqual(window);
    s.place(ally, -3, -7);
    s.step();
    expect(openings(ally)).toEqual(window);
  });

  it('AC-11 counts each Judgement once, shortens the second and refuses control on the third', async () => {
    const s = await Scenario.create({ levelJson });
    const rival = s.spawn('player', { team: 2, at: [3, 0] });
    const casters = [s.hero, ...[10, 20].map(z => s.spawn('player', { team: 1, at: [0, z], yawDeg: -90 }))];
    const HIT_NORMAL = 0, HIT_ARMOR = 2; // combat/events.h
    for (const [index, caster] of casters.entries()) {
      const { x, z } = s.actor(caster);
      s.place(rival, x + 3, z);
      expect(s.actor(rival).reactionTicksLeft).toBe(0);
      s.hold(caster, { aim: -Math.PI / 2 }).press(caster, CMD.SKILL_E);
      const slam = s.waitFor('hit', { actor: caster, other: rival }, 25);
      expect(s.sim.getMoveName(slam.move)).toBe('zzz_sw_judgement');
      const slamTime = s.actor(rival).reactionTicksLeft!;
      const opening = (start: number, duration: number) => duration
        ? [{ slot: s.player(rival)!.playerSlot, start, expires: start + duration }] : [];
      expect(s.sim.getRaidStatus(caster).openings).toEqual(opening(slam.tick, slamTime));
      // Keep the rival inside the inner blast even after the slam's knockback.
      s.place(rival, s.actor(caster).x + 0.8, z);
      const blast = s.waitFor('hit', { actor: caster, other: rival }, 15);
      expect(blast.move).toBe(slam.move);
      expect(s.first('hazard_burst', { actor: caster })?.tick).toBe(blast.tick);
      const blastTime = s.actor(rival).reactionTicksLeft!;
      expect(s.sim.getRaidStatus(caster).openings).toEqual(opening(blast.tick, blastTime));
      // Isolate these two hits from the later knockdown pillars.
      s.place(rival, x + 12, z);
      if (index === 2) {
        for (const hit of [slam, blast]) {
          expect(hit.detail).toBe(HIT_ARMOR);
          expect(hit.value).toBeGreaterThan(0);
          expect(hit.value2).toBeGreaterThan(0); // Hit-stop still applies without a reaction.
        }
        expect([slamTime, blastTime]).toEqual([0, 0]);
        expect(s.actor(rival).reactPhase).toBe(0);
        continue;
      }
      expect([slam.detail, blast.detail]).toEqual([HIT_NORMAL, HIT_NORMAL]);
      // Both hits have the same control duration, but different hit-stop.
      expect(slamTime - slam.value2).toBe(blastTime - blast.value2);
      const end = s.waitFor('reaction_end', { actor: rival }, 60);
      expect(blastTime).toBe(end.tick - blast.tick);
      expect(blastTime - blast.value2 - 1).toBe(index === 0 ? 30 : 15);
      expect(s.actor(rival).reactionTicksLeft).toBe(0);
      expect(s.sim.getRaidStatus(caster).openings).toEqual([]);
    }
    expect(s.events('reaction_end', { actor: rival })).toHaveLength(2);
  });

  it('AC-11 follows the pillar knockdown through bounce and recovery to the actual end tick', async () => {
    const { s, rival } = await chase();
    s.stepUntil(() => s.actor(rival).reactPhase === 3, 40, 'Judgement knockdown');
    const due = s.tick + s.actor(rival).reactionTicksLeft!;
    expect(s.sim.getRaidStatus(s.hero).openings).toEqual([{ slot: s.player(rival)!.playerSlot, start: s.tick, expires: due }]);
    const end = s.waitFor('reaction_end', { actor: rival }, 120);
    expect(s.first('bounce', { actor: rival })).toBeDefined();
    expect(end.tick).toBe(due);
    expect(s.actor(rival).reactionTicksLeft).toBe(0);
  });

  it('AC-7 keeps control away for 45 ticks and gives the ally at least 40 ticks of running distance', async () => {
    const { s, ally, rival } = await chase();
    s.waitFor('hit', { actor: s.hero, other: rival }, 10);
    expect(s.actor(rival).reactPhase).toBe(1); // RP_SLIDE on the initial stagger (combat/state.h).
    const gap = s.distance(ally, rival);
    const startZ = s.actor(ally).z;
    let runDistance = 0;
    // Count the contact tick. A later pillar can change the reaction to knockdown.
    for (let elapsed = 1; elapsed < 45; elapsed++) {
      s.step();
      expect(s.actor(rival).reactPhase).not.toBe(0); // RP_NONE restores control.
      if (elapsed === 40) runDistance = startZ - s.actor(ally).z;
    }
    expect(runDistance).toBeGreaterThan(0);
    expect(s.distance(ally, rival) - gap).toBeGreaterThanOrEqual(runDistance);
    expect(s.events('hit', { actor: s.hero, other: ally })).toHaveLength(0);
  });

  it('AC-8 lets a forward dodge during startup evade the strike and continue the chase past all bursts', async () => {
    const { s, ally, rival } = await chase();
    s.press(rival, CMD.DODGE_FORWARD);
    for (let i = 0; i < 40; i++) {
      s.step();
      expect(s.actor(rival).reactPhase).toBe(0);
    }
    expect(s.events('evade', { actor: rival, other: s.hero })).toHaveLength(1);
    expect(s.events('hazard_burst', { actor: s.hero })).toHaveLength(2);
    expect(s.events('hit', { actor: s.hero, other: rival })).toHaveLength(0);
    expect(s.sim.getRaidStatus(ally).openings).toEqual([]);
    const gap = s.distance(ally, rival);
    const z = s.actor(rival).z;
    expect(gap).toBeLessThan(5);
    s.step(20);
    expect(s.actor(rival).z).toBeLessThan(z);
    expect(s.distance(ally, rival)).toBeCloseTo(gap);
  });
});
