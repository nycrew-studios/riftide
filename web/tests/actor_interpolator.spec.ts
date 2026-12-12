// Desync review C7 / L1: the render interpolator and rollback corrections.
import { describe, expect, it } from 'vitest';
import { ActorInterpolator } from '../src/sim/actorInterpolator';
import type { ActorSnapshot } from '../src/sim/types';

function actor(id: number, x: number, z: number, extra: Partial<ActorSnapshot> = {}): ActorSnapshot {
  return {
    id, kindId: 0, kind: 'player', active: true, team: 1, hp: 100, maxHp: 100, ko: false,
    x, y: 0, z, faceX: 0, faceZ: 1, moveId: -1, moveName: '', moveFrame: 0, moveDuration: 0,
    moveActiveStart: 0, moveActiveEnd: 0, heldMask: 0, stamina: 0, mana: 0, reactPhase: 0, reactFrame: 0,
    wakeState: 0, walkSpeed: 0, ...extra,
  } as ActorSnapshot;
}

describe('ActorInterpolator', () => {
  it('SPEC-0022 AC-11 keeps the current reaction timer while interpolating position and clears it on reuse', () => {
    const interp = new ActorInterpolator();
    const previous = actor(3, 0, 0, { reactPhase: 1, reactionTicksLeft: 2 });
    interp.capture([previous]);
    interp.interpolate([previous], 1);
    const [current] = interp.interpolate([actor(3, 1, 0, { reactPhase: 1, reactionTicksLeft: 1 })], 0.5);
    expect(current).toMatchObject({ x: 0.5, reactionTicksLeft: 1 });
    const [next] = interp.interpolate([actor(4, 0, 0, { reactionTicksLeft: 0 })], 1);
    expect(next.reactionTicksLeft).toBe(0);
  });

  it('C7: after a rollback correction, frame 0 draws where the actor was, not twice the error away', () => {
    const interp = new ActorInterpolator();
    // Drawn tick T: the old prediction had the actor at x=1.0.
    interp.capture([actor(3, 1.0, 0)]);
    // The rollback says it was really at 0.6 on T (correction dx = old - new = 0.4), and steps it to 0.7 on T+1.
    const c = { actor: 3, dx: 0.4, dy: 0, dz: 0, dyaw: 0 };
    interp.shiftPrevious([c]);
    const [atZero] = interp.interpolate([actor(3, 0.7, 0)], 0);
    // The view adds the correction offset on top (actorView): 0.6 + 0.4 = 1.0, the old drawn spot.
    expect(atZero.x + c.dx).toBeCloseTo(1.0, 6);
    const [atOne] = interp.interpolate([actor(3, 0.7, 0)], 1);
    expect(atOne.x).toBeCloseTo(0.7, 6);
  });

  it('C7: a facing correction shifts the stored facing the same way', () => {
    const interp = new ActorInterpolator();
    interp.capture([actor(3, 0, 0, { faceX: 0, faceZ: 1 })]); // yaw 0
    interp.shiftPrevious([{ actor: 3, dx: 0, dy: 0, dz: 0, dyaw: Math.PI / 2 }]);
    const [a] = interp.interpolate([actor(3, 0, 0, { faceX: -1, faceZ: 0 })], 0);
    expect(Math.atan2(a.faceX, a.faceZ) + Math.PI / 2).toBeCloseTo(0, 5);
  });

  it('L1: pooled snapshots carry each actor rarity fields', () => {
    const interp = new ActorInterpolator();
    interp.interpolate([actor(1, 0, 0, { weaponRarity: 5, gearRarityMax: 5 } as Partial<ActorSnapshot>)], 1);
    const [b] = interp.interpolate([actor(2, 0, 0, { weaponRarity: 1, gearRarityMax: 2 } as Partial<ActorSnapshot>)], 1);
    expect((b as ActorSnapshot & { weaponRarity?: number }).weaponRarity).toBe(1);
    expect((b as ActorSnapshot & { gearRarityMax?: number }).gearRarityMax).toBe(2);
  });
});
