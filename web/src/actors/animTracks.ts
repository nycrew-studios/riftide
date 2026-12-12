import type { ActorRig } from './rig';
import { enemyArmorHighlight, rakeCut, roarLift } from './enemyMotion';
import { HELD } from '../sim/types';

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface MovePose {
  rightArmRot: Vec3Tuple;
  leftArmRot: Vec3Tuple;
  torsoYaw: number;
  torsoPitch: number;
  torsoRoll: number;
  hipY: number;
  hipPitch: number;
  legSwing: number;
  capeTilt: number;
  weaponRot: Vec3Tuple;
  offhandRot: Vec3Tuple;
  headPitch: number;
  /** True when the actor is in a heavy/poise attack window for visual rim highlight */
  isPoiseWindow: boolean;
  /** True during enemy attack startup windup for telegraph clarity */
  isWindup: boolean;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutQuad(t: number): number {
  const u = clamp01(t);
  return 1 - (1 - u) * (1 - u);
}

function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

/**
 * Computes 4-phase normalized progress from combat_core tick numbers:
 * Phase 1: Startup / Anticipation (frame < activeStart) -> windup curve
 * Phase 2: Active Snap (activeStart <= frame <= activeEnd) -> fast cubic-in whip
 * Phase 3: Hitstop Hold (caller freezes moveFrame/time during local hitstop)
 * Phase 4: Follow-through & Recovery (frame > activeEnd) -> overshoot + damped return
 */
interface PhaseSample {
  phase: 'startup' | 'active' | 'recovery';
  u: number; // 0..1 within the current phase
}

function resolvePhase(
  frame: number,
  duration: number,
  activeStart: number,
  activeEnd: number
): PhaseSample {
  const dur = Math.max(1, duration);
  const aStart = activeStart > 0 ? activeStart : Math.max(1, Math.floor(dur * 0.3));
  const aEnd = activeEnd >= aStart ? activeEnd : Math.max(aStart + 1, Math.floor(dur * 0.5));

  if (frame < aStart) {
    return { phase: 'startup', u: clamp01(frame / Math.max(1, aStart)) };
  }
  if (frame <= aEnd) {
    return { phase: 'active', u: clamp01((frame - aStart) / Math.max(1, aEnd - aStart)) };
  }
  return { phase: 'recovery', u: clamp01((frame - aEnd) / Math.max(1, dur - aEnd)) };
}

function baseIdlePose(walkSpeed: number, time: number, heldMask: number): MovePose {
  const moving = walkSpeed > 0.25;
  const sprint = (heldMask & HELD.SPRINTING) !== 0;
  const freq = sprint ? 11.5 : 8.2;
  const stride = moving ? Math.min(1, walkSpeed / 4.2) : 0;
  const swing = moving ? Math.sin(time * freq) * 0.72 * stride : 0;
  const bob = moving ? Math.abs(Math.cos(time * freq)) * 0.065 * stride : Math.sin(time * 2.6) * 0.018;
  const guardHeld = (heldMask & HELD.GUARD) !== 0;

  const pose: MovePose = {
    rightArmRot: { x: -0.25 - swing * 0.45, y: 0, z: -0.14 },
    leftArmRot: { x: -0.25 + swing * 0.45, y: 0, z: 0.14 },
    torsoYaw: moving ? -swing * 0.14 : Math.sin(time * 1.4) * 0.04,
    torsoPitch: moving ? (sprint ? 0.22 : 0.11) * stride : 0.03,
    torsoRoll: 0,
    hipY: bob,
    hipPitch: 0,
    legSwing: swing,
    capeTilt: 0.16 + stride * (sprint ? 0.55 : 0.34) + Math.sin(time * 3.8) * 0.05,
    weaponRot: { x: 1.05, y: 0, z: 0 },
    offhandRot: { x: 0, y: 0, z: 0 },
    headPitch: 0,
    isPoiseWindow: false,
    isWindup: false,
  };

  if (guardHeld) {
    // Shield raised forward across chest, sword ready on right
    pose.leftArmRot = { x: -1.18, y: -0.58, z: 0.22 };
    pose.rightArmRot = { x: -0.68, y: 0.18, z: -0.32 };
    pose.torsoYaw = -0.22;
    pose.torsoPitch = 0.10;
    pose.weaponRot = { x: 1.45, y: 0, z: 0.18 };
    pose.offhandRot = { x: 0.15, y: 0.45, z: 0 };
  }

  return pose;
}

function blendPose(
  a: MovePose,
  b: Partial<{
    rx: number; ry: number; rz: number;
    lx: number; ly: number; lz: number;
    ty: number; tp: number; tr: number;
    hy: number; hp: number;
    wx: number; wy: number; wz: number;
    ox: number; oy: number; oz: number;
    cape: number; head: number;
  }>,
  t: number
): MovePose {
  const k = clamp01(t);
  return {
    rightArmRot: {
      x: lerp(a.rightArmRot.x, b.rx ?? a.rightArmRot.x, k),
      y: lerp(a.rightArmRot.y, b.ry ?? a.rightArmRot.y, k),
      z: lerp(a.rightArmRot.z, b.rz ?? a.rightArmRot.z, k),
    },
    leftArmRot: {
      x: lerp(a.leftArmRot.x, b.lx ?? a.leftArmRot.x, k),
      y: lerp(a.leftArmRot.y, b.ly ?? a.leftArmRot.y, k),
      z: lerp(a.leftArmRot.z, b.lz ?? a.leftArmRot.z, k),
    },
    torsoYaw: lerp(a.torsoYaw, b.ty ?? a.torsoYaw, k),
    torsoPitch: lerp(a.torsoPitch, b.tp ?? a.torsoPitch, k),
    torsoRoll: lerp(a.torsoRoll, b.tr ?? a.torsoRoll, k),
    hipY: lerp(a.hipY, b.hy ?? a.hipY, k),
    hipPitch: lerp(a.hipPitch, b.hp ?? a.hipPitch, k),
    legSwing: a.legSwing,
    capeTilt: lerp(a.capeTilt, b.cape ?? a.capeTilt, k),
    weaponRot: {
      x: lerp(a.weaponRot.x, b.wx ?? a.weaponRot.x, k),
      y: lerp(a.weaponRot.y, b.wy ?? a.weaponRot.y, k),
      z: lerp(a.weaponRot.z, b.wz ?? a.weaponRot.z, k),
    },
    offhandRot: {
      x: lerp(a.offhandRot.x, b.ox ?? a.offhandRot.x, k),
      y: lerp(a.offhandRot.y, b.oy ?? a.offhandRot.y, k),
      z: lerp(a.offhandRot.z, b.oz ?? a.offhandRot.z, k),
    },
    headPitch: lerp(a.headPitch, b.head ?? a.headPitch, k),
    isPoiseWindow: a.isPoiseWindow,
    isWindup: a.isWindup,
  };
}

/**
 * Tick-locked 4-phase combat animation solver.
 * Guarantees that melee weapons sweep cleanly into the combat_core hitbox arc on active frames.
 */
export function sampleMovePose(
  moveName: string,
  moveFrame: number,
  moveDuration: number,
  activeStart: number,
  activeEnd: number,
  heldMask: number,
  reactPhase: number,
  reactFrame: number,
  walkSpeed: number,
  time: number
): MovePose {
  const idle = baseIdlePose(walkSpeed, time, heldMask);

  // -------------------------------------------------------------------------
  // Hit Reactions (RP_SLIDE=1, RP_AIR=2, RP_KD_AIR=3, RP_DOWN=4, RP_GETUP=5)
  // -------------------------------------------------------------------------
  if (reactPhase > 0) {
    if (reactPhase === 1) {
      // Flinch / Stagger recoil backward
      const k = Math.exp(-reactFrame * 0.16);
      return blendPose(idle, {
        tp: -0.45 * k,
        ty: Math.sin(reactFrame * 0.7) * 0.22 * k,
        rx: -0.55 - 0.65 * k,
        rz: -0.45 * k,
        lx: -0.55 - 0.65 * k,
        lz: 0.45 * k,
        head: -0.35 * k,
        cape: 0.55 * k,
      }, 1);
    }
    if (reactPhase === 2 || reactPhase === 3) {
      // Airborne launch / knockdown arc
      return blendPose(idle, {
        hp: -0.95,
        hy: 0.12,
        rx: -2.1,
        lx: -2.1,
        cape: 0.8,
      }, 1);
    }
    if (reactPhase === 4) {
      // Lying down on the ground
      return blendPose(idle, {
        hp: -1.48,
        hy: -0.52,
        rx: -0.4,
        rz: -0.7,
        lx: -0.4,
        lz: 0.7,
        cape: 0.05,
      }, 1);
    }
    if (reactPhase === 5) {
      // Getting back up
      const up = clamp01(reactFrame / 16);
      return blendPose(idle, {
        hp: lerp(-1.4, 0, easeOutCubic(up)),
        hy: lerp(-0.48, 0, easeOutCubic(up)),
        tp: lerp(0.4, 0, up),
      }, 1);
    }
  }

  const m = (moveName || '').toLowerCase();
  if (!m || m === 'idle') {
    return idle;
  }

  // -------------------------------------------------------------------------
  // Block / Guard stance
  // -------------------------------------------------------------------------
  if (m.includes('block') || m.includes('guard') && !m.includes('guard_break')) {
    return blendPose(idle, {
      lx: -1.24, ly: -0.62, lz: 0.24,
      rx: -0.65, ry: 0.2, rz: -0.3,
      ty: -0.26, tp: 0.12,
      wx: 1.5, wz: 0.18,
      ox: 0.15, oy: 0.52,
    }, 1);
  }

  const cut = rakeCut(m, moveFrame);
  const ph = cut
    ? resolvePhase(moveFrame - cut.start, cut.end - cut.start, cut.strike - cut.start, cut.follow - cut.start)
    : resolvePhase(moveFrame, moveDuration, activeStart, activeEnd);
  const armored = enemyArmorHighlight(m, moveFrame);
  if (m === 'bell_roar') {
    const lift = roarLift(moveFrame);
    const pose = blendPose(idle, { tp: -0.26, rx: -2.72, rz: -0.22, lx: -1.35, lz: 0.25, head: -0.3 }, lift);
    pose.isPoiseWindow = armored;
    return pose;
  }

  // -------------------------------------------------------------------------
  // Dodge / Roll / Blink / Step
  // -------------------------------------------------------------------------
  if (m.includes('dodge') || m.includes('roll') || m.includes('blink') || m.includes('step') || m.includes('vault') || m.includes('leap')) {
    const t = clamp01(moveFrame / Math.max(1, moveDuration));
    const tuck = Math.sin(t * Math.PI);
    const isRoll = m.includes('roll');
    return blendPose(idle, {
      hp: isRoll ? t * Math.PI * 2 : 0.42 * tuck,
      hy: isRoll ? -0.28 * tuck : -0.18 * tuck,
      tp: 0.35 * tuck,
      rx: -0.9 * tuck,
      lx: -0.9 * tuck,
      cape: 0.85 * tuck + 0.2,
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Drink Tonic / Heal
  // -------------------------------------------------------------------------
  if (m.includes('tonic') || m.includes('potion') || m.includes('heal')) {
    const t = clamp01(moveFrame / Math.max(1, moveDuration));
    const lift = Math.sin(t * Math.PI);
    return blendPose(idle, {
      lx: -1.85 * lift - 0.2,
      ly: -0.45 * lift,
      head: -0.35 * lift,
      tp: -0.1 * lift,
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Spinning Attack (360° whirlwind!)
  // -------------------------------------------------------------------------
  if (m.includes('spin') || m.includes('whirl') || m.includes('cyclone')) {
    const spinTurns = 2.0;
    if (ph.phase === 'startup') {
      const k = easeOutQuad(ph.u);
      return blendPose(idle, {
        ty: -1.1 * k,
        tp: 0.16 * k,
        rx: -1.35 * k - 0.2,
        rz: -0.75 * k,
        wx: lerp(1.05, 2.78, k),
        cape: 0.65 * k,
      }, 1);
    }
    if (ph.phase === 'active') {
      const angle = ph.u * Math.PI * 2 * spinTurns;
      return blendPose(idle, {
        ty: angle,
        tp: 0.18,
        rx: -1.42,
        rz: -0.35,
        lx: -0.95,
        lz: 0.55,
        wx: 2.84,
        cape: 0.92,
        hy: 0.04,
      }, 1);
    }
    const rec = easeOutCubic(ph.u);
    return blendPose(idle, {
      ty: lerp(0.75, 0, rec),
      rx: lerp(-1.3, idle.rightArmRot.x, rec),
      wx: lerp(2.5, idle.weaponRot.x, rec),
      cape: lerp(0.7, idle.capeTilt, rec),
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Bow / Archer Shots (zz_bow_*)
  // -------------------------------------------------------------------------
  if (m.includes('bow') || /(^|_)arrow(_|$)/.test(m) || m.includes('scatter') || m.includes('barrage') || m.includes('pierce') || m.includes('hawk')) {
    // Bow is in rightArm's weaponSocket aimed forward; leftArm draws the string back!
    if (ph.phase === 'startup') {
      const k = easeOutQuad(ph.u);
      return blendPose(idle, {
        ty: 0.45 * k,
        tp: 0.06 * k,
        rx: -1.45 * k - 0.1,
        ry: 0.35 * k,
        wx: lerp(1.05, 1.55, k),
        lx: -1.35 * k,
        ly: 0.65 * k,
        lz: 0.45 * k,
        cape: 0.35 * k,
      }, 1);
    }
    if (ph.phase === 'active') {
      const snap = easeInCubic(ph.u);
      return blendPose(idle, {
        ty: lerp(0.45, 0.22, snap),
        tp: lerp(0.06, -0.04, snap),
        rx: -1.52,
        ry: 0.32,
        wx: 1.58,
        lx: lerp(-1.35, -0.75, snap),
        ly: lerp(0.65, 1.15, snap),
        lz: 0.65,
        cape: 0.45,
      }, 1);
    }
    const rec = easeOutCubic(ph.u);
    return blendPose(idle, {
      ty: lerp(0.22, idle.torsoYaw, rec),
      rx: lerp(-1.45, idle.rightArmRot.x, rec),
      wx: lerp(1.55, idle.weaponRot.x, rec),
      lx: lerp(-0.75, idle.leftArmRot.x, rec),
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Mage Spells / Staff Casts (staff_*, wz_*, ember_bolt, flame_pillar, flare_cast)
  // -------------------------------------------------------------------------
  if (
    m.includes('staff') ||
    m.includes('wz_') ||
    m.includes('ember') ||
    m.includes('flame') ||
    m.includes('flare') ||
    m.includes('searing') ||
    m.includes('meteor') ||
    m.includes('nova') ||
    m.includes('beam') ||
    (m.includes('lamp_') && m !== 'lamp_swipe')
  ) {
    const isHeavySpell = m.includes('meteor') || m.includes('nova') || m.includes('pillar') || m.includes('heavy') || m.includes('supernova');
    if (ph.phase === 'startup') {
      const k = easeOutQuad(ph.u);
      const pose = blendPose(idle, {
        ty: -0.45 * k,
        tp: -0.16 * k,
        rx: lerp(-0.25, isHeavySpell ? -2.45 : -1.85, k),
        rz: -0.28 * k,
        wx: lerp(1.05, isHeavySpell ? 0.55 : 1.15, k),
        lx: lerp(-0.25, -1.65, k),
        lz: 0.35 * k,
        hy: isHeavySpell ? 0.10 * k : 0.03 * k,
        cape: 0.5 * k,
      }, 1);
      pose.isWindup = m.includes('flare') || m.includes('lamp');
      pose.isPoiseWindow = armored && ph.u > 0.35;
      return pose;
    }
    if (ph.phase === 'active') {
      const snap = easeInCubic(ph.u);
      return blendPose(idle, {
        ty: lerp(-0.45, 0.38, snap),
        tp: lerp(-0.12, 0.22, snap),
        rx: lerp(-1.9, -1.38, snap),
        wx: lerp(1.3, 2.75, snap),
        lx: lerp(-1.55, -1.35, snap),
        lz: 0.15,
        cape: 0.65,
      }, 1);
    }
    const rec = easeOutCubic(ph.u);
    return blendPose(idle, {
      ty: lerp(0.38, idle.torsoYaw, rec),
      tp: lerp(0.22, idle.torsoPitch, rec),
      rx: lerp(-1.38, idle.rightArmRot.x, rec),
      wx: lerp(2.6, idle.weaponRot.x, rec),
      lx: lerp(-1.35, idle.leftArmRot.x, rec),
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Heavy Overhead / Slam / Guard Break / Boss Slams (with Poise Rim!)
  // -------------------------------------------------------------------------
  const isOverhead =
    m.includes('light_3') ||
    m.includes('guard_break') ||
    m.includes('gap_closer') ||
    m.includes('finisher') ||
    m.includes('overhead') ||
    m.includes('slam') ||
    m === 'marrow_fall' ||
    m.includes('heavy') ||
    m.includes('plunge') ||
    m.includes('toll') ||
    m.includes('roar');

  const isEnemyHeavyPoise = armored || m.includes('guard_break');

  const isEnemyMove =
    m.includes('grunt_') ||
    m.includes('bulwark_') ||
    m.includes('bell_') ||
    m.includes('wretch_') ||
    m === 'marrow_fall' ||
    m.includes('lamp_') ||
    m.includes('flare_');

  if (isOverhead) {
    if (ph.phase === 'startup') {
      const k = easeOutQuad(ph.u);
      const pose = blendPose(idle, {
        ty: -0.45 * k,
        tp: -0.26 * k,
        rx: lerp(-0.25, -2.72, k),
        rz: -0.22 * k,
        wx: lerp(1.05, 1.35, k),
        lx: lerp(-0.25, -1.35, k),
        lz: 0.25 * k,
        hy: m.includes('gap_closer') || m.includes('slam') ? 0.18 * k : 0.04 * k,
        cape: 0.45 * k + 0.16,
      }, 1);
      pose.isWindup = isEnemyMove;
      pose.isPoiseWindow = isEnemyHeavyPoise && ph.u > 0.35;
      return pose;
    }
    if (ph.phase === 'active') {
      // Fast snap already descending into the strike zone on first active frame!
      const snap = easeOutQuad(ph.u);
      const pose = blendPose(idle, {
        ty: lerp(-0.28, 0.24, snap),
        tp: lerp(0.12, 0.30, snap),
        rx: lerp(-1.55, -1.05, snap),
        rz: -0.06,
        wx: lerp(2.72, 2.98, snap),
        lx: lerp(-1.05, -0.45, snap),
        hy: lerp(0.08, -0.04, snap),
        cape: 0.72,
      }, 1);
      pose.isPoiseWindow = isEnemyHeavyPoise;
      return pose;
    }
    const rec = easeOutCubic(ph.u);
    return blendPose(idle, {
      ty: lerp(0.32, idle.torsoYaw, rec),
      tp: lerp(0.32, idle.torsoPitch, rec),
      rx: lerp(-1.15, idle.rightArmRot.x, rec),
      wx: lerp(2.9, idle.weaponRot.x, rec),
      hy: lerp(-0.06, idle.hipY, rec),
      cape: lerp(0.65, idle.capeTilt, rec),
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Light 2 / Backhand Sweep (Left-to-Right horizontal cleave)
  // -------------------------------------------------------------------------
  const isLeftToRight = m.includes('light_2') || m.includes('light_4') || m.includes('backstep') || m.includes('rake') || m === 'lamp_swipe';
  if (isLeftToRight) {
    if (ph.phase === 'startup') {
      const k = easeOutQuad(ph.u);
      const pose = blendPose(idle, {
        ty: 0.82 * k,
        tp: 0.10 * k,
        rx: lerp(-0.25, -1.28, k),
        ry: 0.55 * k,
        rz: 0.38 * k,
        wx: lerp(1.05, 2.55, k),
        lx: lerp(-0.25, -0.85, k),
        cape: 0.35 * k + 0.16,
      }, 1);
      pose.isWindup = isEnemyMove;
      pose.isPoiseWindow = armored && ph.u > 0.4;
      return pose;
    }
    if (ph.phase === 'active') {
      const snap = easeInCubic(ph.u);
      // Sweeps smoothly from left (+0.65) through forward (0) to right (-0.75)
      return blendPose(idle, {
        ty: lerp(0.68, -0.78, snap),
        tp: 0.16,
        rx: -1.36,
        ry: lerp(0.45, -0.35, snap),
        rz: lerp(0.25, -0.45, snap),
        wx: 2.82,
        wz: 0.28,
        lx: -0.72,
        cape: 0.62,
      }, 1);
    }
    const rec = easeOutCubic(ph.u);
    return blendPose(idle, {
      ty: lerp(-0.78, idle.torsoYaw, rec),
      tp: lerp(0.16, idle.torsoPitch, rec),
      rx: lerp(-1.36, idle.rightArmRot.x, rec),
      wx: lerp(2.75, idle.weaponRot.x, rec),
      cape: lerp(0.55, idle.capeTilt, rec),
    }, 1);
  }

  // -------------------------------------------------------------------------
  // Default Melee Slash (light_1, grunt_slash, bulwark_sweep, bell_cleave, etc.)
  // Right-to-Left horizontal sweep right through the combat_core hitbox arc!
  // -------------------------------------------------------------------------
  if (ph.phase === 'startup') {
    const k = easeOutQuad(ph.u);
    const pose = blendPose(idle, {
      ty: -0.88 * k,
      tp: 0.08 * k,
      rx: lerp(-0.25, -1.32, k),
      ry: -0.32 * k,
      rz: -0.48 * k,
      wx: lerp(1.05, 2.48, k),
      lx: lerp(-0.25, -0.95, k),
      ly: -0.35 * k,
      cape: 0.38 * k + 0.16,
    }, 1);
    pose.isWindup = isEnemyMove;
    pose.isPoiseWindow = isEnemyHeavyPoise && ph.u > 0.4;
    return pose;
  }
  if (ph.phase === 'active') {
    const snap = easeInCubic(ph.u);
    // Sweeps from right (-0.72) straight across forward (0) to left (+0.78)
    // With armX=-1.36 and weaponX=2.82, tip sits at r ~ 1.85m, y ~ 1.28m!
    const pose = blendPose(idle, {
      ty: lerp(-0.72, 0.78, snap),
      tp: 0.16,
      rx: -1.36,
      ry: lerp(-0.28, 0.42, snap),
      rz: lerp(-0.42, 0.22, snap),
      wx: 2.82,
      wz: -0.25,
      lx: -0.82,
      ly: -0.3,
      cape: 0.68,
    }, 1);
    pose.isPoiseWindow = isEnemyHeavyPoise;
    return pose;
  }
  const rec = easeOutCubic(ph.u);
  return blendPose(idle, {
    ty: lerp(0.78, idle.torsoYaw, rec),
    tp: lerp(0.16, idle.torsoPitch, rec),
    rx: lerp(-1.36, idle.rightArmRot.x, rec),
    wx: lerp(2.75, idle.weaponRot.x, rec),
    cape: lerp(0.58, idle.capeTilt, rec),
  }, 1);
}

/**
 * Applies a sampled MovePose directly onto a 14-part ActorRig hierarchy.
 */
export function applyPoseToRig(rig: ActorRig, pose: MovePose, hitRecoilPitch = 0): void {
  rig.hips.position.y = pose.hipY;
  rig.hips.rotation.set(pose.hipPitch, 0, 0);

  rig.leftLeg.rotation.set(pose.legSwing, 0, 0);
  rig.rightLeg.rotation.set(-pose.legSwing, 0, 0);

  rig.torso.rotation.set(pose.torsoPitch + hitRecoilPitch, pose.torsoYaw, pose.torsoRoll);
  rig.cape.rotation.set(pose.capeTilt, 0, 0);
  rig.headSocket.rotation.set(pose.headPitch - hitRecoilPitch * 0.4, -pose.torsoYaw * 0.28, 0);

  rig.rightArm.rotation.set(pose.rightArmRot.x, pose.rightArmRot.y, pose.rightArmRot.z);
  rig.leftArm.rotation.set(pose.leftArmRot.x, pose.leftArmRot.y, pose.leftArmRot.z);

  rig.weaponSocket.rotation.set(pose.weaponRot.x, pose.weaponRot.y, pose.weaponRot.z);
  rig.offhandSocket.rotation.set(pose.offhandRot.x, pose.offhandRot.y, pose.offhandRot.z);
}
