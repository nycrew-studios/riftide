import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  advanceSubTick,
  capAttackFadeSeconds,
  CrossFader,
  FADE_SECONDS,
  MAX_CLIP_NORM,
  MIN_ATTACK_FADE_SECONDS,
  pickFadeSeconds,
  shortestAngleDelta,
  stepYawSpring,
  SUBTICK_MAX_LEAD,
  warpMoveToClipNorm,
  wrapAngle,
  YAW_SPRING_OMEGA,
  type ClipMarkers,
} from '../src/actors/animBlendMath';
import { ActorAnimBlender, type ClipChoice } from '../src/actors/animBlend';
import { pickCombatClipName, resetGltfActorSmoothing, syncGltfActor, type GltfActorInstance } from '../src/actors/gltfActors';
import { sampleMovePose } from '../src/actors/animTracks';
import { configureEnemyMotion } from '../src/actors/enemyMotion';
import { KnockdownPose } from '../src/actors/knockdownPose';
import { crawlTimeScale, DOWN_CRAWL_STRIDE_M } from '../src/actors/presentationPose';
import { listBaseClipMarkers, resolveClipMarkers } from '../src/actors/animClipMarkers';
import type { ActorSnapshot } from '../src/sim/types';

const DT = 1 / 60;

/** Real move windows measured from the sim (duration, activeStart, activeEnd). */
const SIM_MOVES: Array<[string, number, number, number]> = [
  ['light_1', 26, 7, 10],
  ['light_3', 32, 10, 14],
  ['heavy', 42, 15, 18],
  ['gap_closer', 35, 13, 18],
  ['spinning_attack', 97, 15, 76],
  ['zz_bow_1', 21, 7, 8],
  ['zz_bow_pierce', 109, 14, 89],
  ['staff_1', 18, 5, 8],
  ['wz_nova', 38, 14, 16],
];

describe('phase-aware move frame -> clip time warp', () => {
  const markers: ClipMarkers = { tStrike: 0.46, tFollow: 0.62 };

  it('pins the strike marker to moveActiveStart and the follow marker to moveActiveEnd', () => {
    for (const [name, dur, aS, aE] of SIM_MOVES) {
      expect(warpMoveToClipNorm(0, dur, aS, aE, markers), name).toBe(0);
      expect(warpMoveToClipNorm(aS, dur, aS, aE, markers), name).toBeCloseTo(markers.tStrike, 9);
      expect(warpMoveToClipNorm(aE, dur, aS, aE, markers), name).toBeCloseTo(markers.tFollow, 9);
      expect(warpMoveToClipNorm(dur, dur, aS, aE, markers), name).toBeCloseTo(MAX_CLIP_NORM, 9);
    }
  });

  it('is monotonic and continuous over fractional frames for every measured move and marker set', () => {
    const markerSets: ClipMarkers[] = [markers, { tStrike: 0.14, tFollow: 0.84 }, { tStrike: 0.7, tFollow: 0.74 }];
    for (const m of [...markerSets, ...Object.values(listBaseClipMarkers())]) {
      for (const [name, dur, aS, aE] of SIM_MOVES) {
        const step = 0.05;
        let prev = warpMoveToClipNorm(0, dur, aS, aE, m);
        // The steepest phase bounds how far clip time may move per 0.05 frame (PCHIP slope <= 3x secant).
        const maxSlope = 3 * Math.max(m.tStrike / aS, (m.tFollow - m.tStrike) / Math.max(1, aE - aS), (1 - m.tFollow) / Math.max(1, dur - aE));
        const bad: string[] = [];
        for (let f = step; f <= dur + 1e-9; f += step) {
          const v = warpMoveToClipNorm(f, dur, aS, aE, m);
          if (v < prev - 1e-12) bad.push(`${name} not monotonic @${f.toFixed(2)}`);
          if (v - prev > maxSlope * step + 1e-9) bad.push(`${name} jumps @${f.toFixed(2)}: ${v - prev}`);
          if (v < 0 || v > MAX_CLIP_NORM) bad.push(`${name} out of range @${f.toFixed(2)}: ${v}`);
          prev = v;
        }
        expect(bad, JSON.stringify(m)).toEqual([]);
      }
    }
  });

  it('has no playback-rate kink at the phase boundaries (C1)', () => {
    const [, dur, aS, aE] = SIM_MOVES[0];
    const h = 1e-4;
    for (const knot of [aS, aE]) {
      const left = (warpMoveToClipNorm(knot, dur, aS, aE, markers) - warpMoveToClipNorm(knot - h, dur, aS, aE, markers)) / h;
      const right = (warpMoveToClipNorm(knot + h, dur, aS, aE, markers) - warpMoveToClipNorm(knot, dur, aS, aE, markers)) / h;
      expect(Math.abs(left - right)).toBeLessThan(1e-3);
    }
  });

  it('degrades to the linear frame / duration map without an active window or without markers', () => {
    const cases: Array<[number, number, number, ClipMarkers | null]> = [
      [20, 0, 0, markers], // no window (tonic, guard)
      [20, 12, 5, markers], // end before start
      [20, 4, 30, markers], // window outside the move
      [20, 20, 20, markers], // start not inside the move
      [26, 7, 10, null], // clip without markers
      [26, 7, 10, { tStrike: 0.6, tFollow: 0.5 }], // unusable markers
    ];
    for (const [dur, aS, aE, m] of cases) {
      for (let f = 0; f <= dur; f += 0.5) {
        expect(warpMoveToClipNorm(f, dur, aS, aE, m)).toBeCloseTo(Math.min(MAX_CLIP_NORM, f / dur), 12);
      }
    }
    expect(warpMoveToClipNorm(5, 0, 0, 0, markers)).toBe(0);
  });

  it('handles windows that touch the move end or have zero length', () => {
    // Active until the last frame: no recovery phase, strike still pinned.
    expect(warpMoveToClipNorm(6, 20, 6, 20, markers)).toBeCloseTo(markers.tStrike, 9);
    expect(warpMoveToClipNorm(20, 20, 6, 20, markers)).toBeCloseTo(MAX_CLIP_NORM, 9);
    // Zero-length window: follow-through knot sits one frame after the strike.
    expect(warpMoveToClipNorm(6, 20, 6, 6, markers)).toBeCloseTo(markers.tStrike, 9);
    expect(warpMoveToClipNorm(7, 20, 6, 6, markers)).toBeCloseTo(markers.tFollow, 9);
  });

  it('every authored Base_* marker pair is usable and resolves for its archetype', () => {
    const table = listBaseClipMarkers();
    expect(Object.keys(table).length).toBeGreaterThanOrEqual(16);
    for (const [name, m] of Object.entries(table)) {
      expect(m.tStrike, name).toBeGreaterThan(0);
      expect(m.tFollow, name).toBeGreaterThan(m.tStrike);
      expect(m.tFollow, name).toBeLessThan(1);
      expect(resolveClipMarkers('knight', name)).toEqual(m);
    }
    // Dodges / leaps / blinks have no strike: they stay on the linear map.
    expect(resolveClipMarkers('knight', 'Base_Knight_Dodge')).toBeNull();
    expect(resolveClipMarkers('mage', 'Base_Mage_AstralStep')).toBeNull();
    expect(resolveClipMarkers('ranger', 'Base_Ranger_WindLeap')).toBeNull();
    expect(resolveClipMarkers('knight', 'Idle')).toBeNull();
  });

  it('keys the estimated League markers per hero and leaves multi-hit / channelled clips linear', () => {
    const riven = resolveClipMarkers('knight', 'Attack1');
    const caitlyn = resolveClipMarkers('ranger', 'Attack1');
    const veigar = resolveClipMarkers('mage', 'Attack1');
    expect(riven && caitlyn && veigar).toBeTruthy();
    expect(riven!.tStrike).not.toBe(caitlyn!.tStrike); // same clip name, different rigs
    for (const m of [riven!, caitlyn!, veigar!, resolveClipMarkers('skeleton_minion', '1H_Melee_Attack_Chop')!]) {
      expect(m.tStrike).toBeGreaterThan(0);
      expect(m.tFollow).toBeGreaterThan(m.tStrike);
      expect(m.tFollow).toBeLessThan(1);
    }
    expect(resolveClipMarkers('knight', 'Whirling')).toBeNull();
    expect(resolveClipMarkers('ranger', 'Spell4')).toBeNull();
    expect(resolveClipMarkers('skeleton_mage', 'Spellcast_Long')).toBeNull();
    expect(resolveClipMarkers('skeleton_minion', 'Attack1')).toBeNull(); // League names only exist on the heroes
  });
});

describe('weight-driven cross-fader', () => {
  const sum = (f: CrossFader<string>) => f.getEntries().reduce((a, e) => a + e.weight, 0);

  it('keeps weights summing to 1 and bounded per frame through a single fade', () => {
    for (const seconds of Object.values(FADE_SECONDS)) {
      const f = new CrossFader<string>('idle');
      f.fadeTo('attack', seconds);
      const maxStep = (1.5 * DT) / seconds + 1e-9; // smoothstep's steepest slope
      let prevIn = 0;
      let frames = 0;
      while (f.isFading() && frames < 200) {
        const done = f.update(DT);
        frames++;
        expect(sum(f)).toBeCloseTo(1, 12);
        const wIn = f.weightOf('attack');
        expect(wIn).toBeGreaterThanOrEqual(prevIn - 1e-12);
        if (done.length === 0) expect(wIn - prevIn).toBeLessThanOrEqual(maxStep);
        prevIn = wIn;
      }
      expect(f.getEntries()).toHaveLength(1);
      expect(f.weightOf('attack')).toBe(1);
      expect(frames).toBe(Math.ceil(seconds / DT - 1e-9));
    }
  });

  it('never moves a locomotion blend weight by more than 0.16 per 60 fps frame', () => {
    const f = new CrossFader<string>('idle');
    f.fadeTo('run', FADE_SECONDS.locoToLoco);
    let prev = 0;
    while (f.isFading()) {
      f.update(DT);
      expect(f.weightOf('run') - prev).toBeLessThanOrEqual(0.16);
      prev = f.weightOf('run');
    }
  });

  it('folds a transition that starts mid-fade without any weight jumping', () => {
    const f = new CrossFader<string>('run');
    f.fadeTo('light_1', 0.07);
    f.update(DT);
    f.update(DT);
    const before = new Map(f.getEntries().map((e) => [e.key, e.weight]));
    f.fadeTo('light_2', 0.08); // combo input lands while the first fade is still running
    expect(sum(f)).toBeCloseTo(1, 12);
    for (const [k, w] of before) expect(f.weightOf(k)).toBeCloseTo(w, 12);
    expect(f.weightOf('light_2')).toBe(0);
    const stopped: string[] = [];
    let prev = new Map(f.getEntries().map((e) => [e.key, e.weight]));
    while (f.isFading()) {
      stopped.push(...f.update(DT));
      expect(sum(f)).toBeCloseTo(1, 12);
      for (const e of f.getEntries()) {
        const was = prev.get(e.key) ?? 0;
        if (e.key === 'light_2') expect(e.weight).toBeGreaterThanOrEqual(was - 1e-12);
        else expect(e.weight).toBeLessThanOrEqual(was + 1e-12);
        expect(Math.abs(e.weight - was)).toBeLessThanOrEqual((1.5 * DT) / 0.08 + 1e-9);
      }
      prev = new Map(f.getEntries().map((e) => [e.key, e.weight]));
    }
    expect(stopped.sort()).toEqual(['light_1', 'run']);
    expect(f.weightOf('light_2')).toBe(1);
  });

  it('ramps an action that is fading out back up from its current weight', () => {
    const f = new CrossFader<string>('walk');
    f.fadeTo('run', 0.16);
    for (let i = 0; i < 4; i++) f.update(DT);
    const walkMid = f.weightOf('walk');
    expect(walkMid).toBeGreaterThan(0);
    expect(walkMid).toBeLessThan(1);
    f.fadeTo('walk', 0.16);
    expect(f.weightOf('walk')).toBeCloseTo(walkMid, 12);
    expect(f.getEntries()).toHaveLength(2);
    while (f.isFading()) {
      f.update(DT);
      expect(sum(f)).toBeCloseTo(1, 12);
    }
    expect(f.weightOf('walk')).toBe(1);
  });

  it('picks the documented durations and finishes combat fade-ins before the first active frame', () => {
    expect(pickFadeSeconds('loco', 'attack')).toBe(0.07);
    expect(pickFadeSeconds('attack', 'attack')).toBe(0.08);
    expect(pickFadeSeconds('attack', 'loco')).toBe(0.18);
    expect(pickFadeSeconds('idle', 'loco')).toBe(0.16);
    expect(pickFadeSeconds('attack', 'hit')).toBe(0.05);
    expect(pickFadeSeconds('hit', 'death')).toBe(0.08);
    for (const [name, dur, aS] of SIM_MOVES) {
      const s = capAttackFadeSeconds(FADE_SECONDS.attackToAttack, aS, dur);
      expect(s, name).toBeLessThanOrEqual(aS / 60);
      expect(s, name).toBeGreaterThanOrEqual(MIN_ATTACK_FADE_SECONDS);
    }
    expect(capAttackFadeSeconds(0.07, 0, 20)).toBe(0.07); // no active window -> nominal
    // Dodge (i-frames from frame 2, no strike markers): full nominal fade instead of a 2-frame hard cut.
    expect(capAttackFadeSeconds(0.07, 2, 20, false)).toBe(0.07);
    expect(capAttackFadeSeconds(0.07, 2, 20, true)).toBe(0.03);
    expect(capAttackFadeSeconds(0.07, 17, 62, false)).toBe(0.07);
  });
});

describe('sub-tick smoothing of the move frame', () => {
  it('advances every rendered frame at 144 Hz without leading the sim by a full tick or drifting', () => {
    const dt = 1 / 144;
    let simTime = 0;
    let moveFrame = 1;
    let smooth = 1;
    let acc = 0;
    let maxLead = 0;
    let prev = smooth;
    for (let i = 0; i < 2000; i++) {
      acc += dt;
      simTime += dt;
      while (acc >= DT) {
        moveFrame++;
        acc -= DT;
      }
      smooth = advanceSubTick(smooth, moveFrame, dt, false);
      expect(smooth).toBeGreaterThan(prev); // moves on every rendered frame
      expect(smooth - prev).toBeLessThanOrEqual(1.5 + 1e-9);
      expect(smooth).toBeLessThanOrEqual(moveFrame + SUBTICK_MAX_LEAD);
      expect(smooth).toBeGreaterThanOrEqual(moveFrame - 1e-9); // never behind the sim either
      maxLead = Math.max(maxLead, smooth - moveFrame);
      prev = smooth;
    }
    expect(maxLead).toBeLessThan(1);
    // No drift: after 2000 frames the smoothed frame is still within one tick of real sim time.
    expect(Math.abs(smooth - (1 + simTime * 60))).toBeLessThan(1);
  });

  it('is exact when stepping one tick per 60 Hz frame and caps at one tick when the sim stalls', () => {
    let smooth = 1;
    for (let f = 2; f < 40; f++) {
      smooth = advanceSubTick(smooth, f, DT, false);
      expect(smooth).toBeCloseTo(f, 9);
    }
    for (let i = 0; i < 10; i++) smooth = advanceSubTick(smooth, 39, DT, false);
    expect(smooth).toBeCloseTo(39 + SUBTICK_MAX_LEAD, 9);
  });

  it('freezes during hitstop and then catches up smoothly instead of popping', () => {
    let smooth = 8;
    let moveFrame = 8;
    for (let i = 0; i < 5; i++) {
      moveFrame++;
      smooth = advanceSubTick(smooth, moveFrame, DT, true);
      expect(smooth).toBe(8);
    }
    const steps: number[] = [];
    for (let i = 0; i < 6; i++) {
      moveFrame++;
      const next = advanceSubTick(smooth, moveFrame, DT, false);
      steps.push(next - smooth);
      smooth = next;
    }
    expect(Math.max(...steps)).toBeLessThanOrEqual(3.5 + 1e-9); // 5 frames behind, no single 6-frame pop
    expect(smooth).toBeCloseTo(moveFrame, 9);
  });
});

describe('smoothed facing', () => {
  it('takes the short way around across +/-pi', () => {
    expect(shortestAngleDelta(3.0, -3.0)).toBeCloseTo(2 * Math.PI - 6.0, 12);
    expect(shortestAngleDelta(-3.0, 3.0)).toBeCloseTo(-(2 * Math.PI - 6.0), 12);
    expect(Math.abs(shortestAngleDelta(0, Math.PI))).toBeCloseTo(Math.PI, 12);

    const s = { yaw: 3.0, vel: 0 };
    let travelled = 0;
    let prev = s.yaw;
    for (let i = 0; i < 60; i++) {
      stepYawSpring(s, -3.0, DT);
      const d = shortestAngleDelta(prev, s.yaw);
      expect(d).toBeGreaterThanOrEqual(-1e-9); // always turning the short (positive) way
      travelled += d;
      prev = s.yaw;
      expect(s.yaw).toBeGreaterThanOrEqual(-Math.PI - 1e-9);
      expect(s.yaw).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
    expect(travelled).toBeCloseTo(2 * Math.PI - 6.0, 4); // 0.283 rad, not 6 rad the long way
    expect(Math.abs(shortestAngleDelta(s.yaw, -3.0))).toBeLessThan(1e-4);
  });

  it('is responsive (90% of a 180 degree turn within ~0.11 s), never overshoots and is frame-rate independent', () => {
    const run = (dt: number, seconds: number) => {
      const s = { yaw: 0, vel: 0 };
      const n = Math.round(seconds / dt);
      for (let i = 0; i < n; i++) {
        stepYawSpring(s, Math.PI * 0.999, dt);
        expect(s.yaw).toBeLessThanOrEqual(Math.PI * 0.999 + 1e-9);
      }
      return s.yaw;
    };
    const target = Math.PI * 0.999;
    expect(run(DT, 0.11)).toBeGreaterThan(0.9 * target);
    expect(run(DT, 0.3)).toBeCloseTo(target, 2);
    expect(run(1 / 120, 0.1)).toBeCloseTo(run(1 / 30, 0.1), 6); // 12 steps vs 3 steps, same 0.1 s
    expect(YAW_SPRING_OMEGA).toBeGreaterThanOrEqual(25);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
  });
});

// ---------------------------------------------------------------------------------------------
// Integration: the three.js driver on a tiny rig (AnimationMixer runs fine without WebGL)
// ---------------------------------------------------------------------------------------------

function makeRig(markedAttacks: string[] = []) {
  const root = new THREE.Group();
  const arm = new THREE.Bone();
  arm.name = 'arm';
  root.add(arm);
  const q = (deg: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (deg * Math.PI) / 180);
  const clip = (name: string, dur: number, keys: Array<[number, number]>) =>
    new THREE.AnimationClip(name, dur, [
      new THREE.QuaternionKeyframeTrack(
        'arm.quaternion',
        keys.map(([t]) => t * dur),
        keys.flatMap(([, d]) => q(d).toArray())
      ),
    ]);
  const clips = [
    clip('Idle', 1.0, [[0, 0], [0.5, 4], [1, 0]]),
    clip('Running_A', 0.6, [[0, 20], [0.5, -20], [1, 20]]),
    clip('Walking_A', 0.8, [[0, 10], [0.5, -10], [1, 10]]),
    clip('Attack', 0.72, [[0, 0], [0.3, -70], [0.46, 40], [0.62, 95], [1, 0]]),
    ...markedAttacks.map(name => {
      const { tStrike, tFollow } = resolveClipMarkers('knight', name)!;
      return clip(name, 0.72, [[0, 0], [0.25, -70], [tStrike, 40], [tFollow, 95], [1, 0]]);
    }),
    clip('Hit_A', 0.5, [[0, 0], [0.2, -30], [1, 0]]),
    clip('Down_Crawl', 40 / 30, [[0, -10], [0.75, 10], [1, -10]]), // the shipped cycle: 40 frames at 30 fps
  ];
  const mixer = new THREE.AnimationMixer(root);
  const actions = new Map<string, THREE.AnimationAction>();
  for (const c of clips) actions.set(c.name, mixer.clipAction(c));
  actions.get('Idle')!.play();
  const angleDeg = () => (2 * Math.atan2(arm.quaternion.z, arm.quaternion.w) * 180) / Math.PI;
  return { root, arm, mixer, actions, angleDeg };
}

function makeActor(over: Partial<ActorSnapshot> = {}): ActorSnapshot {
  return {
    id: 1, kindId: 0, kind: 'player', active: true, team: 1, hp: 100, maxHp: 100, ko: false,
    x: 0, y: 0, z: 0, faceX: 0, faceZ: 1, moveId: 0, moveName: '', moveFrame: 0, moveDuration: 0,
    moveActiveStart: 0, moveActiveEnd: 0, heldMask: 0, stamina: 0, mana: 0, reactPhase: 0, reactFrame: 0,
    wakeState: 0, walkSpeed: 0,
    ...over,
  };
}

const IDLE: ClipChoice = { name: 'Idle', tickLocked: false, loop: true };
const RUN: ClipChoice = { name: 'Running_A', tickLocked: false, loop: true };
const ATTACK: ClipChoice = { name: 'Attack', tickLocked: true, loop: false };

describe('SPEC-0021 AC-33 standard GLB reactions', () => {
  it.each(['knight', 'ranger', 'mage', 'skeleton_minion', 'skeleton_mage', 'skeleton_warrior', 'barbarian'])(
    'holds %s in flight, lands, rises and gives the mixer its original pose back', archetype => {
      // Read the shipped bind transforms without decoding textures or starting WebGL.
      const bytes = readFileSync(new URL(`../public/models/actors/${archetype}_heroic.glb`, import.meta.url));
      const { nodes } = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
      const rig = makeRig();
      for (const node of nodes) {
        if (!node.name) continue;
        const bone = new THREE.Bone();
        bone.name = THREE.PropertyBinding.sanitizeNodeName(node.name);
        if (node.translation) bone.position.fromArray(node.translation);
        if (node.rotation) bone.quaternion.fromArray(node.rotation);
        rig.root.add(bone);
      }
      const hips = rig.root.getObjectByName('hips')!;
      const height = hips.position.y;
      const rest = hips.quaternion.clone();
      const inst = {
        ...rig, archetype, model: rig.root, materials: [], activeClipName: 'Idle',
        knockdown: new KnockdownPose(rig.root),
      } as unknown as GltfActorInstance;
      const step = (reactPhase: number, reactFrame: number, freeze = false, ko = false, y = 0.4) =>
        syncGltfActor(inst, makeActor({ reactPhase, reactFrame, ko, x: 2, y, z: -3 }), DT, freeze, 0, 0, false, { xz: 1, y: 1 });
      step(1, 4);
      expect(hips.position.y).toBe(height);
      step(2, 8);
      expect(hips.quaternion.angleTo(rest)).toBeGreaterThan(0.9);
      expect(inst.root.position.toArray()).toEqual([2, 0.4, -3]);
      step(3, 8);
      const air = hips.position.y;
      step(4, 0, true);
      expect(hips.position.y).toBe(air);
      step(3, 11, false, false, 0.15);
      const falling = hips.position.y;
      expect(falling).toBeLessThan(air);
      step(3, 12, false, false, 0);
      const contact = hips.position.y;
      expect(contact).toBeLessThan(falling);
      step(4, 0);
      expect(hips.position.y).toBeCloseTo(contact);
      const down = hips.position.y;
      expect(down).toBeLessThan(0.3 * height);
      expect(hips.quaternion.angleTo(rest)).toBeGreaterThan(1.4);
      step(4, 12);
      expect(hips.position.y).toBeCloseTo(down);
      step(5, 12);
      expect(hips.position.y).toBeGreaterThan(down);
      expect(hips.position.y).toBeLessThan(height);
      step(0, 0);
      expect(hips.position.y).toBe(height);
      expect(hips.quaternion.equals(rest)).toBe(true);
      step(4, 5);
      resetGltfActorSmoothing(inst);
      expect(hips.position.y).toBe(height);
      step(4, 5);
      step(4, 6, true, true);
      expect(hips.position.y).toBe(height);
    }
  );
});

describe('SPEC-0021 AC-67 enemy gestures', () => {
  const data = readFileSync(new URL('../public/poses-bundle.json', import.meta.url), 'utf8');
  configureEnemyMotion(data);
  const moves = JSON.parse(data).moves;
  const pose = (name: string, frame: number) => {
    const { startup, active, recovery } = JSON.parse(moves[name + '.json']).phases;
    return sampleMovePose(name, frame, startup + active + recovery, startup + 1, startup + active, 0, 0, 0, 0, 0);
  };

  it.each([
    ['barbarian', 'bell_slam', '2H_Melee_Attack_Chop'],
    ['barbarian', 'bell_cleave', '2H_Melee_Attack_Slice'],
    ['barbarian', 'marrow_fall', '2H_Melee_Attack_Chop'],
    ['skeleton_mage', 'lamp_swipe', '1H_Melee_Attack_Slice_Diagonal'],
    ['skeleton_mage', 'flare_cast', 'Spellcast_Shoot'],
  ] as const)('selects the shipped %s gesture for %s', (kind, moveName, clip) => {
    const bytes = readFileSync(new URL(`../public/models/actors/${kind}_heroic.glb`, import.meta.url));
    const { animations } = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    const { actions, mixer } = makeRig();
    for (const { name } of animations) actions.set(name, mixer.clipAction(new THREE.AnimationClip(name, 1, [])));
    expect(pickCombatClipName(kind, makeActor({ moveName }), actions)).toEqual({ ...ATTACK, name: clip });
    const startup = JSON.parse(moves[moveName + '.json']).phases.startup;
    expect(pose(moveName, startup).isWindup).toBe(true);
    expect(pose(moveName, startup + 1).isWindup).toBe(false);
  });

  it('shows the armor highlight only during the armored overhead', () => {
    expect(pose('grunt_overhead', 30).isPoiseWindow).toBe(false);
    expect(pose('grunt_elite_overhead', 30).isPoiseWindow).toBe(true);
    expect(pose('grunt_elite_overhead', 37).isPoiseWindow).toBe(false);
  });

  it('holds the Warden above its head, then returns to guard without a strike', () => {
    const name = '2H_Melee_Attack_Chop';
    const rig = makeRig([name]);
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'barbarian', 'Idle');
    const actor = makeActor({ moveName: 'bell_roar', moveDuration: 90 });
    const choice = pickCombatClipName('barbarian', actor, rig.actions);
    expect(choice.name).toBe(name);
    const times = [0];
    for (let f = 1; f <= actor.moveDuration; f++) {
      actor.moveFrame = f;
      blender.update(choice, actor, DT, false);
      const action = rig.actions.get(name)!;
      times.push(action.time / action.getClip().duration);
    }
    expect(times[30]).toBeGreaterThan(times[16]);
    expect(times[62]).toBeCloseTo(times[30]);
    expect(Math.max(...times)).toBeLessThan(resolveClipMarkers('barbarian', name)!.tStrike);
    expect(times[90]).toBeCloseTo(0);
    expect(pose('bell_roar', 45).isWindup).toBe(false);
  });

  it('repeats windup, contact and follow-through for each Wretch rake', () => {
    const name = '1H_Melee_Attack_Slice_Diagonal';
    const rig = makeRig([name]);
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'skeleton_minion', 'Idle');
    const actor = makeActor({ moveName: 'wretch_rake', moveDuration: 68, moveActiveStart: 13, moveActiveEnd: 42 });
    const choice = pickCombatClipName('skeleton_minion', actor, rig.actions);
    expect(choice.name).toBe(name);
    const contacts = [13, 27, 40];
    for (let f = 1; f <= actor.moveDuration; f++) {
      actor.moveFrame = f;
      blender.update(choice, actor, DT, contacts.includes(f));
      if (contacts.includes(f)) {
        expect(pose('wretch_rake', f - 1).isWindup).toBe(true);
        expect(pose('wretch_rake', f).isWindup).toBe(false);
        expect(rig.angleDeg()).toBeCloseTo(40, 3);
      }
      if (contacts.includes(f - 2)) expect(rig.angleDeg()).toBeCloseTo(95, 3);
    }
  });
});

describe('ActorAnimBlender (three.js driver)', () => {
  it('blends run -> attack -> attack (same clip) -> run with weights summing to 1 and no pose pop', () => {
    const rig = makeRig();
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'test', 'Idle');
    const run = makeActor({ walkSpeed: 6 });
    for (let i = 0; i < 30; i++) blender.update(RUN, run, DT, false);
    expect(blender.getActiveClipName()).toBe('Running_A');
    expect(blender.getBlendedActionCount()).toBe(1);

    let prevAngle = rig.angleDeg();
    let maxStep = 0;
    const stepFrame = (choice: ClipChoice, actor: ActorSnapshot) => {
      blender.update(choice, actor, DT, false);
      expect(blender.getWeightSum()).toBeCloseTo(1, 9);
      const a = rig.angleDeg();
      maxStep = Math.max(maxStep, Math.abs(a - prevAngle));
      prevAngle = a;
    };
    // light_1 (26 frames, active 7-10), cancelled at frame 14 into a second move on the same clip.
    for (let f = 1; f <= 14; f++) {
      stepFrame(ATTACK, makeActor({ moveId: 5, moveName: 'light_1', moveFrame: f, moveDuration: 26, moveActiveStart: 7, moveActiveEnd: 10 }));
    }
    expect(blender.getBlendedActionCount()).toBe(1); // fade-in finished before the cancel
    stepFrame(ATTACK, makeActor({ moveId: 6, moveName: 'light_2', moveFrame: 1, moveDuration: 26, moveActiveStart: 7, moveActiveEnd: 10 }));
    expect(blender.getBlendedActionCount()).toBe(2); // old swing still blending out behind the new one
    for (let f = 2; f <= 26; f++) {
      stepFrame(ATTACK, makeActor({ moveId: 6, moveName: 'light_2', moveFrame: f, moveDuration: 26, moveActiveStart: 7, moveActiveEnd: 10 }));
    }
    for (let i = 0; i < 20; i++) stepFrame(RUN, run);
    expect(blender.getActiveClipName()).toBe('Running_A');
    expect(blender.getBlendedActionCount()).toBe(1);
    // The clip itself swings 110 degrees in 4 frames (27.5 deg/frame); a hard cut from the
    // follow-through (95 deg) to the run cycle or back to frame 1 would be a >70 degree pop.
    expect(maxStep).toBeLessThan(45);
  });

  it.each([30, 60, 120])('SPEC-0021 AC-59 holds the Swordmaster chain at contact at %i fps', fps => {
    const chain = ['Base_Knight_Light1', 'Base_Knight_Light2', 'Base_Knight_HeavyCleave'];
    const rig = makeRig(chain);
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'knight', 'Idle');
    const dt = 1 / fps;
    for (const [i, name] of chain.entries()) {
      const start = i === 2 ? 10 : 7;
      const move = makeActor({
        moveId: i + 1, moveName: `light_${i + 1}`, moveDuration: i === 2 ? 32 : 26,
        moveActiveStart: start, moveActiveEnd: i === 2 ? 14 : 10,
      });
      const step = (frame: number, frozen: boolean) => {
        move.moveFrame = Math.floor(frame);
        return blender.update({ ...ATTACK, name }, move, dt, frozen);
      };
      let frame = 1;
      for (; frame < start; frame += 60 / fps) step(frame, false);
      // At 30 fps the last swing can pass frame 10 between two renders.
      const contact = step(frame, true);
      expect(contact.pastActiveStart).toBe(true);
      expect(contact.moveProgress).toBeCloseTo(start / move.moveDuration, 6);
      expect(rig.angleDeg()).toBeCloseTo(40, 3);
      step(frame, true);
      expect(rig.angleDeg()).toBeCloseTo(40, 3);
      step(start + 2, false);
      const follow = rig.angleDeg();
      expect(follow).toBeGreaterThan(40);
      step(start + 3, true);
      expect(rig.angleDeg()).toBeCloseTo(follow, 5);
    }
  });

  it('uses linear clip time at full weight for an unmarked attack', () => {
    const rig = makeRig();
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'test', 'Idle');
    for (let i = 0; i < 5; i++) blender.update(IDLE, makeActor(), DT, false);
    // Frame 13 of 26 -> clip 0.5 -> between the 40 and 95 degree keys.
    for (let f = 1; f <= 13; f++) {
      blender.update(ATTACK, makeActor({ moveId: 5, moveName: 'light_1', moveFrame: f, moveDuration: 26, moveActiveStart: 7, moveActiveEnd: 10 }), DT, false);
    }
    expect(blender.getBlendedActionCount()).toBe(1);
    expect(rig.angleDeg()).toBeCloseTo(40 + ((0.5 - 0.46) / (0.62 - 0.46)) * 55, 3);
  });

  it('holds the tick-locked pose through hitstop and keeps the outgoing run cycle frozen too', () => {
    const rig = makeRig();
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'test', 'Idle');
    const atk = (f: number) => makeActor({ moveId: 5, moveName: 'light_1', moveFrame: f, moveDuration: 26, moveActiveStart: 7, moveActiveEnd: 10 });
    for (let f = 1; f <= 8; f++) blender.update(ATTACK, atk(f), DT, false);
    const held = rig.angleDeg();
    for (let f = 9; f <= 12; f++) {
      const info = blender.update(ATTACK, atk(f), DT, true);
      expect(info.tickLocked).toBe(true);
      expect(rig.angleDeg()).toBeCloseTo(held, 6);
    }
    // Released: catches up over a few frames, then matches the sim frame again.
    let last = held;
    for (let f = 13; f <= 20; f++) {
      blender.update(ATTACK, atk(f), DT, false);
      last = rig.angleDeg();
    }
    const expected = makeRig();
    const ref = new ActorAnimBlender(expected.mixer, expected.actions, 'test', 'Idle');
    for (let f = 1; f <= 20; f++) ref.update(ATTACK, atk(f), DT, false);
    expect(last).toBeCloseTo(expected.angleDeg(), 4);
  });

  it('reports the arrow-release flag from the sim active window, and restarts a re-triggered flinch', () => {
    const rig = makeRig();
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'test', 'Idle');
    const shot = (f: number) => makeActor({ moveId: 9, moveName: 'zz_bow_1', moveFrame: f, moveDuration: 21, moveActiveStart: 7, moveActiveEnd: 8 });
    expect(blender.update(ATTACK, shot(6), DT, false).pastActiveStart).toBe(false);
    expect(blender.update(ATTACK, shot(7), DT, false).pastActiveStart).toBe(true);

    const hit: ClipChoice = { name: 'Hit_A', tickLocked: false, loop: false };
    for (let f = 1; f <= 12; f++) blender.update(hit, makeActor({ reactPhase: 1, reactFrame: f }), DT, false);
    expect(blender.getBlendedActionCount()).toBe(1);
    blender.update(hit, makeActor({ reactPhase: 1, reactFrame: 1 }), DT, false);
    expect(blender.getBlendedActionCount()).toBe(2);
    expect(blender.getWeightSum()).toBeCloseTo(1, 9);
  });

  it('smooths facing along the shortest arc and snaps on first use, teleports and reset', () => {
    const rig = makeRig();
    const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'test', 'Idle');
    const e = new THREE.Euler();
    const actor = makeActor();
    blender.updateFacing(3.0, 0, 0, actor, DT, e);
    expect(e.y).toBeCloseTo(3.0, 9); // first frame snaps
    blender.updateFacing(-3.0, 0, 0, actor, DT, e);
    expect(Math.abs(shortestAngleDelta(3.0, e.y))).toBeLessThan(0.283); // heading the short way
    expect(shortestAngleDelta(3.0, e.y)).toBeGreaterThan(0);
    expect(e.order).toBe('YXZ');
    blender.updateFacing(1.0, 10, 0, actor, DT, e); // 10 m jump = teleport
    expect(e.y).toBeCloseTo(1.0, 9);
    blender.updateFacing(2.0, 10, 0, actor, DT, e);
    expect(e.y).not.toBeCloseTo(2.0, 3);
    blender.resetSmoothing();
    blender.updateFacing(2.5, 10, 0, actor, DT, e);
    expect(e.y).toBeCloseTo(2.5, 9);
  });
});

// SPEC-0001 AC-3: a crawling downed actor plays Down_Crawl at speed / clip speed, within 10%.
describe('Down_Crawl playback rate (SPEC-0001 AC-3)', () => {
  const CRAWL: ClipChoice = { name: 'Down_Crawl', tickLocked: false, loop: true };
  const clipSeconds = 40 / 30;
  const clipMps = DOWN_CRAWL_STRIDE_M / clipSeconds; // 0.45 m/s, the sim's down.crawl_speed_mps

  it('is speed over the clip speed, 1x at the sim crawl speed, and clamped', () => {
    expect(clipMps).toBeCloseTo(0.45, 9);
    expect(crawlTimeScale(0.45, clipSeconds)).toBeCloseTo(1, 9);
    expect(crawlTimeScale(0.225, clipSeconds)).toBeCloseTo(0.5, 9);
    expect(crawlTimeScale(0.9, clipSeconds)).toBeCloseTo(2, 9);
    expect(crawlTimeScale(0, clipSeconds)).toBe(0.3);
    expect(crawlTimeScale(50, clipSeconds)).toBe(2.5);
    expect(crawlTimeScale(0.45, 0)).toBe(1); // no clip length: untouched
  });

  it('the blender drives the crawl clip from the measured ground speed (error under 10%)', () => {
    for (const speed of [0.45, 0.3, 0.6]) {
      const rig = makeRig();
      const blender = new ActorAnimBlender(rig.mixer, rig.actions, 'test', 'Idle');
      const e = new THREE.Euler();
      const actor = makeActor({ walkSpeed: 0, reactPhase: 0 }); // a downed crawl: the sim reports walkSpeed 0
      let x = 0;
      for (let f = 0; f < 90; f++) {
        x += speed * DT;
        blender.updateFacing(Math.PI / 2, x, 0, actor, DT, e);
        blender.update(CRAWL, actor, DT, false);
      }
      expect(blender.getActiveClipName()).toBe('Down_Crawl');
      const scale = rig.actions.get('Down_Crawl')!.timeScale;
      const want = speed / clipMps;
      expect(Math.abs(scale - want) / want, `crawl at ${speed} m/s`).toBeLessThan(0.1);
    }
  });
});
