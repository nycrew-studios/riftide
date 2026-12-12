import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CMD } from '../../src/sim/types';
import { Scenario } from './scenario';

// combat/downed.h · ReviveEnd
const REVIVE_DONE = 0;
const REVIVE_HIT = 2;

describe('SPEC-0022 AC-11 · Mage Nova boundary', () => {
  it.each([4.5, 4.25])('hands one %s m preview to the live hazard until burst', async radius => {
    // Change only the test bundle to catch hard-coded radii in either phase.
    const bundle = JSON.parse(fs.readFileSync(path.join(__dirname, '../../public/poses-bundle.json'), 'utf8'));
    const nova = JSON.parse(bundle.moves['wz_nova.json']);
    if (radius !== 4.5) {
      nova.hazards[0].radius = radius;
      bundle.moves['wz_nova.json'] = JSON.stringify(nova);
    }
    const s = await Scenario.create({ extractionFixture: true, bundleJson: JSON.stringify(bundle) });
    const mage = s.spawn('wizard', { at: [-6, 15] });
    expect(s.sim.getNovaCircles()).toEqual([]);
    s.press(mage, CMD.SKILL_R);
    for (let frame = 1; frame <= 15; ++frame) {
      s.step();
      const { x, z } = s.actor(mage);
      const checksum = s.sim.getChecksumHex();
      const circles = s.sim.getNovaCircles();
      expect(circles).toEqual([{ owner: mage, x, z, radius: expect.closeTo(radius, 5), phase: frame < 14 ? 'cast' : 'fuse' }]);
      const live = s.sim.getHazards();
      if (frame < 14) {
        expect(live).toEqual([]);
      } else {
        expect(live).toMatchObject([{ owner: mage, x, z, radius: circles[0].radius, nova: true }]);
      }
      expect(s.sim.getChecksumHex()).toBe(checksum);
    }
    const burst = s.step().find(e => e.type === 'hazard_burst' && e.actor === mage);
    expect(burst?.detail).toBe(radius * 1000);
    expect(s.sim.getNovaCircles()).toEqual([]);
    expect(s.sim.getHazards()).toEqual([]);
  });

  it('removes the preview when a Swordmaster staggers the Mage before the hazard spawns', async () => {
    const s = await Scenario.create({ extractionFixture: true });
    s.place(s.hero, 0, 12);
    // The Swordmaster travels 1.35 m during the approach. Leave room for that movement.
    const mage = s.spawn('wizard', { team: 2, at: [0, 9.25] });
    s.hold(s.hero, { aim: 0 }).press(s.hero, CMD.SKILL_E).step(12);
    s.press(mage, CMD.SKILL_R).step();
    expect(s.sim.getNovaCircles()).toMatchObject([{ owner: mage, phase: 'cast' }]);
    s.waitFor('hit', { actor: s.hero, other: mage }, 8);
    expect(s.actor(mage).reactPhase).not.toBe(0);
    expect(s.sim.getNovaCircles()).toEqual([]);
    s.waitFor('hazard', { actor: s.hero }, 20);
    expect(s.sim.getHazards()).toMatchObject([{ owner: s.hero, nova: false }]);
    s.step(30);
    expect(s.events('hazard', { actor: mage })).toEqual([]);
  });
});

describe('SPEC-0022 · Mage Nova at the south doorway of Grand Hall', () => {
  it.each([
    { name: 'AC-9 · Nova launches the approaching rival and protects the rescue', wait: false },
    { name: 'AC-10 · the rival waits outside Nova and interrupts the rescue', wait: true },
  ])('$name', async ({ wait }) => {
    // Retain the Citadel walls. Remove monsters to isolate the four players.
    const s = await Scenario.create({ extractionFixture: true });
    const ally = s.hero;
    s.place(ally, 1.25, 15);
    const reviver = s.spawn('player', { at: [6, 15] });
    const mage = s.spawn('wizard', { at: [-6, 15] });
    const rival = s.spawn('player', { team: 2, at: [1.25, 7.5] });
    s.knockDown(ally, rival);
    s.place(ally, 1.25, 15);
    s.place(reviver, 1.25, 13.5);
    s.place(mage, 0, 12.6);
    s.place(rival, 1.25, 7.5);
    const start = s.revive(reviver, ally).waitFor('revive', { actor: reviver }, 1);
    expect(start.value).toBe(300);
    // Begin the approach with 104 ticks left in the revive. Both rivals use the same route.
    s.step(195);
    const approach = () => s.hold(rival, { move: [0, 1], aim: Math.PI });
    if (!wait) approach();
    s.step(14);
    const distance = s.distance(mage, rival);
    if (wait) expect(distance).toBeGreaterThan(4.5);
    else expect(distance).toBeLessThan(4.5);
    const burst = s.press(mage, CMD.SKILL_R).waitFor('hazard_burst', { actor: mage }, 20);
    expect(burst.detail).toBe(4500);
    approach();
    s.step(25);
    const novaHit = s.first('hit', { actor: mage, other: rival });
    if (wait) {
      expect(novaHit).toBeUndefined();
    } else {
      expect(novaHit?.tick).toBe(burst.tick);
      expect(s.actor(rival).y).toBeGreaterThan(0);
    }
    for (let i = 0; i < 120; ++i) {
      if (s.distance(rival, reviver) <= 1.6) {
        s.hold(rival, { move: [0, 0] }).press(rival, CMD.LIGHT);
        break;
      }
      s.step();
    }
    s.step(80);
    const end = s.first('revive_end', { actor: reviver, other: ally });
    const due = start.tick + start.value - 1;
    if (wait) {
      const hit = s.first('hit', { actor: rival, other: reviver });
      expect(hit?.tick).toBeLessThan(due);
      expect(end).toMatchObject({ detail: REVIVE_HIT, tick: hit?.tick });
      expect(s.first('revived', { actor: ally })).toBeUndefined();
    } else {
      expect(end).toMatchObject({ detail: REVIVE_DONE, tick: due });
      expect(s.first('revived', { actor: ally })?.tick).toBe(due);
      expect(s.first('land', { actor: rival })?.tick).toBeGreaterThan(due);
    }
  });
});
