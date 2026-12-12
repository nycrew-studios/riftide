import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HitFeedbackSystem } from '../src/feedback/hitFeedback';
import type { ActorSnapshot, DebugShape } from '../src/sim/types';
import threadshot from '../../poses/moves/zz_bow_pierce.json';
import quiver from '../../poses/moves/zz_bow_barrage.json';
import prism from '../../poses/moves/staff_heavy.json';
import spin from '../../poses/moves/spinning_attack.json';
import rush from '../../poses/moves/gap_closer.json';
import meteor from '../../poses/moves/wz_meteor.json';
import basic from '../../poses/moves/zz_bow_1.json';
import slash from '../../poses/moves/light_1.json';
import vault from '../../poses/moves/zz_bow_leap.json';
import step from '../../poses/moves/zzz_wz_step.json';
import crown from '../../poses/moves/zzz_sw_judgement.json';
import nova from '../../poses/moves/wz_nova.json';

const slope = (x: number, z: number) => x * 0.12 - z * 0.2 - 2;
const team = 3;
const dt = 1 / 60;
let vfx: HitFeedbackSystem;

function actor(pose: { move: string; phases: { startup: number; active: number; recovery: number } }): ActorSnapshot {
  const { startup, active, recovery } = pose.phases;
  return {
    id: 5, kindId: 0, kind: pose.move.includes('bow') ? 'z_archer' : /staff|wz/.test(pose.move) ? 'wizard' : 'player',
    active: true, team, hp: 100, maxHp: 100, ko: false, x: 3, y: slope(3, 1), z: 1,
    faceX: 1, faceZ: 0, moveId: 0, moveName: pose.move, moveFrame: startup + 1,
    moveDuration: startup + active + recovery, moveActiveStart: startup + 1, moveActiveEnd: startup + active,
    heldMask: 0, stamina: 0, mana: 0, reactPhase: 0, reactFrame: 0, wakeState: 0, walkSpeed: 0,
  };
}

function shapes(a: ActorSnapshot, pose: typeof rush | typeof spin | typeof slash): DebugShape[] {
  return pose.hitboxes.map(h => ({
    actorId: a.id, isHurtbox: false, kind: 2, ax: a.x, ay: a.y + h.height[0], az: a.z,
    bx: a.x, by: a.y + h.height[1], bz: a.z, radius: h.reach[1], inner: h.reach[0],
    angleFrom: h.angles[0], angleTo: h.angles[1], active: h.frames[0] <= a.moveFrame && a.moveFrame <= h.frames[1],
  }));
}

function layer(name: string) {
  return vfx.group.getObjectByName(name) as THREE.Mesh;
}

afterEach(() => {
  vfx.dispose();
  vi.restoreAllMocks();
});

describe('authored release cues', () => {
  for (const pose of [basic, threadshot, quiver, prism]) {
    it(`${pose.move}: glints once per projectile at authored height, including hitstop`, () => {
      vfx = new HitFeedbackSystem();
      const a = actor(pose);
      const spawn = vi.spyOn(vfx.stylizedVfx, 'spawnPiercingCone');
      const frames: number[] = [];
      // Move the live active window; intermediate accents must shift with it.
      a.moveActiveStart += 3;
      a.moveActiveEnd += 3;
      for (a.moveFrame = 1; a.moveFrame <= a.moveActiveEnd + 1; a.moveFrame++) {
        const before = spawn.mock.calls.length;
        vfx.syncClassReleases([a], team);
        vfx.syncClassReleases([a], team);
        if (spawn.mock.calls.length > before) frames.push(a.moveFrame);
        vfx.update(dt);
      }
      expect(frames).toEqual(pose.projectiles.map(p => p.frame + 3));
      expect(spawn).toHaveBeenCalledTimes(frames.length);
      for (const [i, [cue]] of spawn.mock.calls.entries()) {
        expect(cue.x).toBeCloseTo(a.x + pose.projectiles[i].from_forward_m);
        expect(cue.y).toBeCloseTo(a.y + pose.projectiles[i].from_height_m);
        expect(cue.speed).toBe(0);
        expect(cue.endLen).toBeLessThan(1.5);
      }
      expect(layer('Ground rings').visible).toBe(false);
      for (let i = 0; i < 10; i++) vfx.update(dt);
      expect(vfx.getDrawCallCount()).toBe(0);
    });
  }

  it('does not release cancelled windups or hidden/hostile casts, and rearms the same attack', () => {
    vfx = new HitFeedbackSystem();
    const a = actor(basic);
    const release = vi.spyOn(vfx, 'triggerClassSkillVfx');
    const windup = { ...a, moveFrame: a.moveActiveStart - 1 };
    for (const snapshot of [windup, { ...a, moveId: -1 }, { ...a, ko: true },
      { ...a, active: false }, { ...a, reactPhase: 1 }, { ...a, team: 1 }]) {
      vfx.syncClassReleases([snapshot], team);
    }
    expect(release).not.toHaveBeenCalled();
    for (const snapshot of [a, a, windup, a]) vfx.syncClassReleases([snapshot], team);
    expect(release).toHaveBeenCalledTimes(2);
    vfx.clear();
    vfx.syncClassReleases([a], team);
    expect(release).toHaveBeenCalledTimes(3);
  });

  for (const pose of [slash, rush, spin]) {
    it(`${pose.move}: one attached ribbon per active window, including frames crossing multiples of eight`, () => {
      vfx = new HitFeedbackSystem();
      const a = actor(pose);
      const ribbon = vi.spyOn(vfx, 'spawnSlashRibbon');
      const accents = vi.spyOn(vfx, 'triggerClassSkillVfx');
      const frames: number[] = [];
      const blade = layer('Slash ribbons');
      for (a.moveFrame = 1; a.moveFrame <= a.moveDuration; a.moveFrame++) {
        a.x += 0.3;
        const current = shapes(a, pose);
        const before = ribbon.mock.calls.length;
        for (let i = 0; i < 2; i++) {
          vfx.syncClassReleases([a], team);
          vfx.syncCombatShapes(current, [a]);
          vfx.update(dt);
        }
        if (ribbon.mock.calls.length > before) frames.push(a.moveFrame);
        const active = current.find(s => s.active);
        if (!active) continue;
        expect(blade.visible).toBe(true);
        const outer = new THREE.Vector3().fromBufferAttribute(blade.geometry.attributes.position, 2);
        expect(Math.hypot(outer.x - a.x, outer.z - a.z)).toBeCloseTo(active.radius);
        expect(outer.y).toBeCloseTo((active.ay + active.by) / 2);
      }
      expect(frames).toEqual(pose.hitboxes.map(h => h.frames[0]));
      expect(ribbon).toHaveBeenCalledTimes(frames.length);
      expect(accents).toHaveBeenCalledTimes(frames.length);
      expect(vfx.getDrawCallCount()).toBe(0);
    });
  }
});

describe('ground and contact cues', () => {
  for (const pose of [vault, step]) {
    it(`${pose.move}: retreat accent points opposite aim, with no advance blast`, () => {
      vfx = new HitFeedbackSystem();
      const a = actor(pose);
      const cue = vi.spyOn(vfx.stylizedVfx, 'spawnPiercingCone');
      vfx.syncClassReleases([a], team);
      vfx.update(dt);
      expect(cue.mock.calls[0][0].dirX).toBe(-a.faceX);
      expect(vfx.getDrawCallCount()).toBe(1);
      expect(layer('Ground rings').visible).toBe(false);
    });
  }

  it('uses event radii for both Fault Crown pulses, Echo Step and Haven Nova', () => {
    vfx = new HitFeedbackSystem();
    const ring = vi.spyOn(vfx, 'spawnShockwaveRing');
    const x = -5, z = 2;
    const expected: number[] = [];
    for (const pose of [crown, step, nova]) {
      for (const h of pose.hazards) {
        const detail = Math.round(h.radius * 1000);
        vfx.spawnHazardBurst({ x, z, detail }, pose.move, slope(x, z), true);
        expected.push(h.radius);
      }
    }
    expect(ring.mock.calls.map(c => c[2])).toEqual(expected);
  });

  it('uses the Starfall event once, never a beam or caster burst, and stays within its radius', () => {
    vfx = new HitFeedbackSystem();
    const a = actor(meteor);
    const rune = vi.spyOn(vfx.stylizedVfx, 'spawnAoeRuneCircle');
    vfx.syncHazards([], slope, team);
    vfx.syncClassReleases([a], team);
    vfx.update(dt);
    expect(vfx.getDrawCallCount()).toBe(0);
    const x = -4, z = 6, y = slope(x, z);
    vfx.triggerClassSkillVfx({ ...a, x, y, z }, 'wz_meteor');
    expect(rune).toHaveBeenCalledTimes(1);
    expect(rune.mock.calls[0][0]).toMatchObject({ x, y: y + 0.1, z });
    expect(vfx.stylizedVfx.getActiveCount()).toBe(1);
    vfx.update(dt);
    const ring = layer('Ground rings').geometry.attributes.position;
    expect(Math.hypot(ring.getX(1) - x, ring.getZ(1) - z)).toBeLessThanOrEqual(meteor.hazards[0].radius);
  });

  it('draws one enemy windup per arc set and conforms rings and wedge edges to slopes', () => {
    vfx = new HitFeedbackSystem();
    const a = { ...actor(spin), team: 1, moveFrame: 5 };
    vfx.syncHazards([{ id: 0, active: true, nova: false, owner: a.id, x: a.x, z: a.z, radius: 3.8, progress: 0.5, team: 1 }], slope, team);
    for (let i = 0; i < 50; i++) vfx.spawnSoundRipple(i, 10);
    vfx.syncCombatShapes(shapes(a, spin), [a]);
    vfx.update(dt);
    for (const [name, height] of [['Enemy windups', 0.06], ['Ground rings', 0.075]] as const) {
      const { position, color } = layer(name).geometry.attributes;
      expect(layer(name).visible).toBe(true);
      expect(color.getX(1)).toBeGreaterThan(color.getZ(1));
      for (const i of [1, 9, 21, 37]) {
        expect(position.getY(i)).toBeCloseTo(slope(position.getX(i), position.getZ(i)) + height);
      }
    }
    const warnings = layer('Enemy windups').geometry;
    const count = warnings.drawRange.count;
    vfx.syncCombatShapes(shapes(a, spin).slice(0, 1), [a]);
    expect(warnings.drawRange.count).toBe(count);
    vfx.syncCombatShapes([], [{ ...actor(meteor), team: 1, moveFrame: 2 }]);
    expect(layer('Enemy windups').visible).toBe(false);
  });

  it('does not extend a bolt beyond its sim position or add a ground blast to heavy contact', () => {
    vfx = new HitFeedbackSystem();
    const p = { id: 1, owner: 2, team, x: -2, y: -3, z: 0, vx: 56, vz: 0, radius: 0.45, kind: 0 };
    vfx.syncProjectiles([p], team);
    vfx.spawnImpactBurst(p.x, p.y, p.z, 1, 0, 'heavy');
    vfx.update(dt);
    const bolts = layer('Projectiles') as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    bolts.getMatrixAt(0, matrix);
    const positions = bolts.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const point = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(matrix);
      expect(point.x).toBeLessThanOrEqual(p.x + 1e-5);
    }
    const tint = new THREE.Color();
    bolts.getColorAt(0, tint);
    expect(tint.g).toBeGreaterThan(tint.r);
    (layer('Contact flashes') as THREE.InstancedMesh).getMatrixAt(0, matrix);
    expect(matrix.elements[13]).toBe(p.y);
    expect(layer('Ground rings').visible).toBe(false);
    vfx.clear();
    expect(vfx.getDrawCallCount()).toBe(0);
  });
});
