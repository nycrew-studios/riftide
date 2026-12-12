import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ActorViewManager } from '../src/actors/actorView';
import { heroClass, heroClips, HeroMotion } from '../src/actors/heroMotion';
import { getWeaponTipWorldPos } from '../src/actors/rig';
import { resolveHeroModelPack } from '../src/actors/gltfActors';
import { resolveClipMarkers } from '../src/actors/animClipMarkers';
import type { ActorSnapshot, PlayerClassId } from '../src/sim/types';
import actors from '../../poses/actors.json';

// Keep the real skeleton, animation channels and mount transforms, without
// needing an image decoder or WebGL in the Node test runner.
async function loadModel(path: string) {
  const bytes = readFileSync(`public/${path}`);
  const end = 20 + bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, end));
  json.materials = json.materials.map(() => ({}));
  bytes.fill(32, 20, end);
  bytes.write(JSON.stringify(json), 20, end - 20);
  return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
}

const dt = 1 / 60;
const kinds = ['player', 'z_archer', 'wizard'] as const;
const view = new ActorViewManager(undefined, 4, undefined, resolveHeroModelPack(null));
const instantiate = vi.spyOn(view.gltfLib, 'instantiate');

beforeAll(async () => {
  const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(loadModel);
  vi.stubGlobal('window', { location: { search: '' } });
  try {
    await Promise.all([view.gltfLib.preloadHeroes(), view.gltfLib.weapons.preloadCore()]);
  } finally {
    loader.mockRestore();
    vi.unstubAllGlobals();
  }
  view.setHeroId(1);
});

afterAll(() => {
  instantiate.mockRestore();
  view.dispose();
});

function actor(kind: PlayerClassId, moveName = ''): ActorSnapshot {
  const { startup, active, recovery } = moveName
    ? JSON.parse(readFileSync(`../poses/moves/${moveName}.json`, 'utf8')).phases
    : { startup: 0, active: 0, recovery: 0 };
  return {
    id: 1, kindId: 0, kind, active: true, team: 1, hp: 100, maxHp: 100, ko: false,
    x: 0, y: 0, z: 0, faceX: 0, faceZ: 1, moveId: moveName ? 1 : -1, moveName,
    moveFrame: 0, moveDuration: startup + active + recovery, moveActiveStart: moveName ? startup + 1 : 0,
    moveActiveEnd: startup + active, heldMask: 0, stamina: 0, mana: 0, reactPhase: 0, reactFrame: 0,
    wakeState: 0, walkSpeed: 0,
  };
}

function render(a: ActorSnapshot, frame: number) {
  a.moveFrame = frame;
  view.sync([a], dt, frame * dt);
  const inst = instantiate.mock.results.at(-1)!.value!;
  expect(inst.heroRig).toBeTruthy();
  return inst;
}

const pos = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3());
const shaft = (node: THREE.Object3D) =>
  new THREE.Vector3(0, 1, 0).applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()));

describe.each(kinds)('%s default and instanced animation', kind => {
  const commands = actors.kinds[kind].commands;
  const skills = [commands.SKILL_Q, commands.GUARD, commands.SKILL_E, commands.SKILL_R].map(c => c.moves[0]);
  const basics = commands.LIGHT.moves;

  it('plays every bound skill and basic, with distinct silhouettes and no root drift', () => {
    const signatures = new Set<string>();
    for (const move of [...skills, ...basics]) {
      const a = actor(kind, move);
      const name = heroClips[kind][move];
      expect(name, move).toBeTruthy();
      const { model } = render(actor(kind), 0);
      const joints = ['lowerarml', 'lowerarmr', 'handslotl', 'handslotr'].map(name => model.getObjectByName(name)!);
      const previous = joints.map(pos);
      const ready = view.getWeaponTipPos(1)!;
      let maxGripError = 0;
      let maxJointTravel = 0;
      for (let f = 1; f <= a.moveDuration; f++) {
        const inst = render(a, f);
        for (const [i, joint] of joints.entries()) {
          const point = pos(joint);
          maxJointTravel = Math.max(maxJointTravel, point.distanceTo(previous[i]));
          previous[i] = point;
        }
        expect(inst.activeClipName).toBe(name);
        expect(inst.root.position.length()).toBe(0);
        expect(inst.blend!.getWeightSum()).toBeCloseTo(1);
        const right = inst.rightHandBone!, left = inst.leftHandBone!;
        const tip = view.getWeaponTipPos(1)!;
        expect(Number.isFinite(tip.length())).toBe(true);
        if (kind === 'player') {
          const grip = right.localToWorld(new THREE.Vector3(0, -0.16, 0));
          maxGripError = Math.max(maxGripError, grip.distanceTo(pos(left)));
        }
        if (f === a.moveActiveStart) {
          const marker = resolveClipMarkers(inst.archetype, name);
          const action = inst.actions.get(name)!;
          if (marker && action.getEffectiveWeight() === 1) {
            expect(action.time / action.getClip().duration).toBeCloseTo(marker.tStrike);
          }
          expect(inst.blend!.getBlendedActionCount()).toBe(1);
          signatures.add([...pos(left).toArray(), ...shaft(right).toArray()].map(x => x.toFixed(1)).join());
          if (basics.includes(move)) {
            expect(tip.z, move).toBeGreaterThan(kind === 'z_archer' ? 0.48 : 1.1);
            expect(shaft(right).z, move).toBeGreaterThan(0.9);
            const rig = view.getActorRig(1)!;
            const fallback = kind === 'z_archer' ? pos(rig.offhandSocket) : getWeaponTipWorldPos(rig);
            expect(fallback.z, move).toBeGreaterThan(0.45);
          }
        }
      }
      // Detect elbow pole flips and one-tick sweeps across the entire body.
      expect(maxJointTravel, move).toBeLessThan(0.45);
      expect(maxGripError, move).toBeLessThan(0.075);
      expect(view.getWeaponTipPos(1)!.distanceTo(ready), move).toBeLessThan(0.09);
      if (move === skills.at(-1)) expect(signatures.size).toBe(4);
    }
  });

  it('pins contact even when hitstop begins on the release tick and holds it', () => {
    const a = actor(kind, basics.at(-1));
    a.moveDuration *= 2;
    a.moveActiveStart += 3;
    a.moveActiveEnd += 3;
    render(a, a.moveActiveStart - 1);
    view.triggerHitstop(1, 'heavy');
    const inst = render(a, a.moveActiveStart);
    expect(shaft(inst.rightHandBone!).z).toBeGreaterThan(0.9);
    if (kind === 'z_archer') expect(inst.rangedArrowNode!.visible).toBe(false);
    const impact = view.getWeaponTipPos(1)!;
    render(a, a.moveActiveStart + 1);
    expect(view.getWeaponTipPos(1)!.distanceTo(impact)).toBeLessThan(0.001);
    const cancel = { ...actor(kind), walkSpeed: 6, faceX: 1, faceZ: 0 };
    render(cancel, 0);
    expect(inst.activeClipName).toBe(heroClips[kind][a.moveName]);
    expect(view.getWeaponTipPos(1)!.distanceTo(impact)).toBeLessThan(0.001);
    for (let i = 0; i < 5; i++) render(actor(kind), 0);
  });

  it('keeps a repeated windup alive without previewing release or advancing through hitstop', () => {
    const p = new HeroMotion(kind);
    const a = actor(kind, skills[1]);
    a.moveFrame = Math.floor(a.moveActiveStart * 0.45);
    for (let i = 0; i < 10; i++) p.sample(a, dt / 2, false);
    const initial = p.right.clone(), torso = p.yaw;
    for (let i = 0; i < 24; i++) p.sample(a, dt / 2, false);
    expect(p.right.distanceTo(initial) + Math.abs(p.yaw - torso)).toBeGreaterThan(0.01);
    expect(p.frame).toBeLessThan(a.moveFrame + 1);
    const loaded = p.right.clone();
    for (let i = 0; i < 6; i++) p.sample(a, dt / 2, true);
    expect(p.right.distanceTo(loaded)).toBe(0);
    a.moveFrame = a.moveActiveStart - 1;
    for (let i = 0; i < 8; i++) p.sample(a, dt / 2, false);
    expect(p.frame).toBeLessThan(a.moveActiveStart - 0.5);
    if (kind === 'z_archer') expect(p.nocked).toBe(true);
    a.moveFrame++;
    p.sample(a, dt / 2, true);
    expect(p.frame).toBe(a.moveActiveStart);
    expect(p.nocked).toBe(false);
  });

  it('turns on a stepping foot with identical facing on the GLB and fallback', () => {
    const a = actor(kind);
    for (let i = 0; i < 16; i++) render(a, 0);
    a.faceX = 1;
    a.faceZ = 0;
    const inst = render(a, 0);
    expect(inst.root.rotation.y).toBeGreaterThan(0);
    expect(inst.root.rotation.y).toBeLessThan(1);
    const rig = view.getActorRig(1)!;
    expect(rig.root.rotation.y).toBeCloseTo(inst.root.rotation.y);
    const left = inst.model.getObjectByName('footl')!, right = inst.model.getObjectByName('footr')!;
    for (let i = 0; i < 3; i++) render(a, 0);
    expect(pos(left).y - pos(right).y).toBeGreaterThan(0.05);
    for (let i = 0; i < 25; i++) render(a, 0);
    expect(inst.root.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(pos(left).y).toBeCloseTo(pos(right).y, 2);
    expect(a.faceX).toBe(1);
    for (let i = 0; i < 24; i++) render(actor(kind), 0);
  });

  it('blends opposing casts without reversing the weapon arc mid-transition', () => {
    const moves = [...skills, ...basics].map(m => actor(kind, m));
    for (const from of moves) {
      for (const next of moves) {
        const p = new HeroMotion(kind);
        from.moveFrame = from.moveActiveEnd;
        p.sample(from, dt, false);
        const previous = p.weapon.clone();
        let maxTurn = 0;
        for (let f = 1; f <= Math.floor(next.moveActiveStart * 0.7); f++) {
          next.moveFrame = f;
          p.sample(next, dt, false);
          maxTurn = Math.max(maxTurn, p.weapon.angleTo(previous));
          previous.copy(p.weapon);
        }
        expect(maxTurn, `${from.moveName} -> ${next.moveName}`).toBeLessThan(1.35);
      }
    }
  });

  it('continues release into a running cancel and hands directly into a new cast', () => {
    const p = new HeroMotion(kind);
    const a = actor(kind, basics.at(-1));
    a.moveFrame = a.moveActiveStart;
    p.sample(a, dt, false);
    const released = p.right.clone();
    const run = { ...actor(kind), x: 0.1, walkSpeed: 6 };
    p.sample(run, dt, false);
    expect(p.gait).toBeGreaterThan(0.2);
    if (kind === 'player') expect(p.right.x).toBeGreaterThan(released.x);
    else expect(p.right.z).toBeLessThan(released.z);
    const next = actor(kind, skills[1]);
    next.x = 0.2;
    next.walkSpeed = 6;
    next.moveFrame = 1;
    const outgoing = p.weapon.clone();
    p.sample(next, dt, false);
    expect(p.weapon.angleTo(outgoing)).toBeLessThan(0.45);
    const phase = p.cycle;
    for (let f = 2; f <= next.moveActiveStart; f++) {
      next.x += 0.1;
      next.moveFrame = f;
      p.sample(next, dt, false);
    }
    expect(p.cycle).not.toBe(phase);
    expect(p.gait).toBeGreaterThan(0.95);
    const clean = new HeroMotion(kind);
    clean.sample(next, dt, false);
    expect(p.weapon.angleTo(clean.weapon)).toBeLessThan(0.001);
  });

  it('eases cancelled windups into movement but reaches the next release without lag', () => {
    const p = new HeroMotion(kind);
    const a = actor(kind, skills[1]);
    a.moveFrame = Math.floor(a.moveActiveStart * 0.6);
    p.sample(a, dt, false);
    const drawn = p.weapon.clone();
    p.sample({ ...actor(kind), walkSpeed: 6 }, dt, false);
    expect(p.weapon.angleTo(drawn)).toBeLessThan(0.22);
    const next = actor(kind, basics.at(-1));
    next.moveFrame = next.moveActiveStart;
    p.sample(next, dt, false);
    const fresh = new HeroMotion(kind);
    fresh.sample(next, dt, false);
    expect(p.weapon.angleTo(fresh.weapon)).toBeLessThan(0.001);
  });

  it('resets between repeated basic attacks at the class interval', () => {
    const interval = { player: 60, z_archer: 49, wizard: 63 }[kind];
    const a = actor(kind, basics.at(-1));
    const p = new HeroMotion(kind);
    const idle = actor(kind);
    let first: THREE.Quaternion | undefined;
    for (let tick = 0; tick < 2 * interval; tick++) {
      a.moveFrame = 1 + tick % interval;
      p.sample(a.moveFrame <= a.moveDuration ? a : idle, dt, false);
      if (a.moveFrame === a.moveActiveStart) {
        if (!first) first = p.weapon.clone();
        else expect(p.weapon.angleTo(first)).toBeLessThan(0.001);
      }
      if (a.moveFrame === interval) expect(p.nocked).toBe(false);
    }
  });

  it('advances gait by distance through walk/run, freezes when blocked, defers to reactions', () => {
    const p = new HeroMotion(kind);
    const a = actor(kind);
    a.walkSpeed = 3;
    for (let i = 0; i < 35; i++) {
      a.x += a.walkSpeed * dt;
      p.sample(a, dt, false);
    }
    const phase = p.cycle;
    expect(phase).toBeGreaterThan(0);
    expect(p.stride.x).toBeCloseTo(1);
    a.walkSpeed = 7;
    p.sample(a, dt, false);
    expect(p.cycle).toBe(phase);
    a.z += 10;
    p.sample(a, dt, false);
    expect(p.cycle).toBe(phase);
    for (let i = 0; i < 20; i++) p.sample(a, dt, false);
    expect(p.gait).toBeLessThan(0.01);
    for (let i = 0; i < 20; i++) {
      a.z -= 0.1;
      p.sample(a, dt, false);
    }
    expect(p.stride.z).toBeCloseTo(-1);
    expect(p.pitch).toBeLessThan(0);
    a.z += 0.1;
    p.sample(a, dt, false);
    expect(p.stride.z).toBeLessThan(0);
    a.walkSpeed = 0;
    for (let i = 0; i < 24; i++) p.sample(a, dt, false);
    expect(p.foot(1, new THREE.Vector3()).y).toBeLessThan(0.002);
    expect(p.sample({ ...a, reactPhase: 1 }, dt, false)).toBeNull();
    expect(p.sample({ ...a, ko: true }, dt, false)).toBeNull();
    expect(heroClass({ ...a, team: 0 })).toBeNull();
    expect(heroClass({ ...a, kind: 'skeleton_mage' })).toBeNull();
  });
});

it.each(['staff_heavy', 'z_staff_5', 'z_staff_6'])('pulses %s on the authored projectile frames', move => {
  const a = actor('wizard', move);
  const p = new HeroMotion('wizard');
  const { projectiles } = JSON.parse(readFileSync(`../poses/moves/${move}.json`, 'utf8'));
  const reach: number[] = [];
  for (let f = 1; f <= a.moveDuration; f++) {
    a.moveFrame = f;
    p.sample(a, dt, false);
    reach[f] = p.right.z;
  }
  for (const { frame } of projectiles) {
    expect(reach[frame], `release ${frame}`).toBeGreaterThan(reach[frame + 1]);
  }
});

it.each(['zz_bow_pierce', 'zz_bow_barrage', 'zz_bow_heavy', 'zz_bow_5'])('re-nocks and releases every shot in %s', move => {
  const a = actor('z_archer', move);
  const { projectiles } = JSON.parse(readFileSync(`../poses/moves/${move}.json`, 'utf8'));
  const shots = projectiles.map((p: { frame: number }) => p.frame);
  for (let f = 1; f <= a.moveDuration; f++) {
    const inst = render(a, f);
    if (shots.includes(f + 1)) expect(inst.rangedArrowNode!.visible, `draw ${f}`).toBe(true);
    if (shots.includes(f)) {
      expect(inst.rangedArrowNode!.visible, `release ${f}`).toBe(false);
      expect(shaft(inst.leftHandBone!).z).toBeGreaterThan(0.98);
    }
  }
});

it('renders the procedural path when no templates are loaded and resets it on KO', () => {
  const fallback = new ActorViewManager(undefined, 4);
  fallback.setHeroId(1);
  for (const kind of kinds) {
    const a = actor(kind, actors.kinds[kind].commands.LIGHT.moves.at(-1));
    a.moveFrame = a.moveActiveStart;
    fallback.sync([a], dt, 0);
    expect(fallback.getWeaponTipPos(1)!.z).toBeGreaterThan(0.45);
    a.ko = true;
    fallback.sync([a], dt, 0);
    expect(fallback.getActorRig(1)!.leftLeg.scale.y).toBe(1);
  }
  fallback.dispose();
});
