// SPEC-0002's client helpers (src/feedback/drinkFeedback.ts): the drink's progress to its commit, the HP bar's ghost
// segment and smoothed fill (AC-8), the countdown, EV.HEAL's presentation, and the interrupted-drink watcher. Pure.
import { describe, expect, it } from 'vitest';
import {
  DrinkWatcher,
  drinkProgress,
  healPresentation,
  regenCountdownText,
  regenGhost,
  smoothHpDisplay,
} from '../src/feedback/drinkFeedback';
import type { ActorSnapshot } from '../src/sim/types';

// drink_tonic: startup 30, so its active window would open on frame 31 and the commit is frame 30.
function hero(moveName: string, moveFrame: number, extra: Partial<ActorSnapshot> = {}): ActorSnapshot {
  return {
    id: 0, kindId: 0, kind: 'player', active: true, team: 1, hp: 400, maxHp: 1000, ko: false, x: 0, y: 0, z: 0,
    faceX: 0, faceZ: -1, moveId: moveName ? 1 : -1, moveName, moveFrame, moveDuration: 45, moveActiveStart: 31,
    moveActiveEnd: 30, heldMask: 0, stamina: 100, mana: 0, reactPhase: 0, reactFrame: 0, wakeState: 0, walkSpeed: 0,
    ...extra,
  };
}

describe('SPEC-0002 drink feedback helpers', () => {
  it('drinkProgress runs 0..1 to the commit frame and is null otherwise', () => {
    expect(drinkProgress(hero('drink_tonic', 0))).toBe(0);
    expect(drinkProgress(hero('drink_tonic', 15))).toBeCloseTo(0.5);
    expect(drinkProgress(hero('drink_tonic', 30))).toBe(1);
    expect(drinkProgress(hero('drink_tonic', 31))).toBeNull();
    expect(drinkProgress(hero('light_1', 10))).toBeNull();
    expect(drinkProgress(hero('drink_tonic', 10, { ko: true }))).toBeNull();
    expect(drinkProgress(null)).toBeNull();
  });

  it('regenGhost: the fill, and the ghost past it by the health still to come, capped at max', () => {
    expect(regenGhost(400, 1000, 300)).toEqual({ fill: 0.4, ghost: 0.7 });
    expect(regenGhost(900, 1000, 300)).toEqual({ fill: 0.9, ghost: 1 });
    expect(regenGhost(400, 1000, 0)).toEqual({ fill: 0.4, ghost: 0.4 });
    expect(regenGhost(400, 0, 300)).toEqual({ fill: 0, ghost: 0 });
  });

  it('smoothHpDisplay rises at a capped rate and falls at once (AC-8: it fills, it does not jump)', () => {
    expect(smoothHpDisplay(Number.NaN, 400, 0.016)).toBe(400);
    expect(smoothHpDisplay(400, 700, 0.5, true, 240)).toBe(520);
    expect(smoothHpDisplay(690, 700, 0.5, true, 240)).toBe(700);
    expect(smoothHpDisplay(700, 300, 0.016)).toBe(300);
  });

  it('smoothHpDisplay snaps a rise with no regen running (a respawn or revive does not crawl)', () => {
    expect(smoothHpDisplay(0, 850, 0.016, false)).toBe(850);
  });

  it('the countdown reads seconds left, empty with no regen', () => {
    expect(regenCountdownText(300)).toBe('5.0s');
    expect(regenCountdownText(57)).toBe('0.9s');
    expect(regenCountdownText(0)).toBe('');
  });

  it("EV.HEAL: a drink's commit floats its dose; an instant heal floats its gain", () => {
    expect(healPresentation({ value: 0, value2: 300 })).toEqual({ amount: 300, regen: true });
    expect(healPresentation({ value: 150, value2: 150 })).toEqual({ amount: 150, regen: false });
  });

  it('DrinkWatcher reports a drink lost before its commit, not one that committed or ran out', () => {
    const w = new DrinkWatcher();
    expect(w.update(hero('drink_tonic', 5))).toBeNull();
    expect(w.update(hero('', 0, { reactPhase: 2 }))).toBe('interrupted'); // a stagger ended it on frame 5

    expect(w.update(hero('drink_tonic', 1))).toBeNull();
    expect(w.update(hero('drink_tonic', 29))).toBeNull();
    w.noteCommit();
    expect(w.update(hero('drink_tonic', 31))).toBeNull();
    expect(w.update(hero('', 0))).toBeNull(); // committed, then walked out

    expect(w.update(hero('drink_tonic', 2))).toBeNull(); // a new drink forgets the last commit
    expect(w.update(hero('light_1', 1))).toBe('interrupted'); // cancelled into an attack
  });

  it("DrinkWatcher stays quiet when a KO or going down ends the drink (that reads as the KO, not a kept potion)", () => {
    const w = new DrinkWatcher();
    expect(w.update(hero('drink_tonic', 10))).toBeNull();
    expect(w.update(hero('', 0, { ko: true }))).toBeNull();
    expect(w.update(hero('drink_tonic', 10))).toBeNull();
    expect(w.update(hero('', 0, { hp: 0 }))).toBeNull();
    expect(w.update(hero('', 0))).toBeNull();
  });
});
