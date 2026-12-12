import { Euler, Quaternion, Vector3 } from 'three';
import type { ActorSnapshot, PlayerClassId } from '../sim/types';
import { HeroFootwork } from './heroFootwork';
import { advanceSubTick, clamp01, expSmooth, hasActiveWindow, SIM_TICK_RATE, smoothstep01 as smooth, wrapAngle } from './animBlendMath';
import pierce from '../../../poses/moves/zz_bow_pierce.json';
import barrage from '../../../poses/moves/zz_bow_barrage.json';
import lance from '../../../poses/moves/staff_heavy.json';
import whirl from '../../../poses/moves/spinning_attack.json';
import sweep from '../../../poses/moves/heavy.json';
import powerShot from '../../../poses/moves/zz_bow_heavy.json';
import volley from '../../../poses/moves/zz_bow_5.json';
import echo from '../../../poses/moves/z_staff_5.json';
import twin from '../../../poses/moves/z_staff_6.json';

// Only the first/last active ticks cross the snapshot bridge. Keep intermediate
// accents relative to that window, using authored events rather than a second
// set of timers (sim tempo, cancels and attack intervals can all change).
function accents(move: { phases: typeof pierce.phases }, frames: number[]) {
  const { startup, active } = move.phases;
  return [...new Set(frames.map(f => (f - startup - 1) / Math.max(1, active - 1)))];
}
const beats: Record<string, number[]> = {
  zz_bow_5: accents(volley, volley.projectiles.map(p => p.frame)),
  z_staff_5: accents(echo, echo.projectiles.map(p => p.frame)),
  z_staff_6: accents(twin, twin.projectiles.map(p => p.frame)),
  zz_bow_pierce: accents(pierce, pierce.projectiles.map(p => p.frame)),
  zz_bow_barrage: accents(barrage, barrage.projectiles.map(p => p.frame)),
  staff_heavy: accents(lance, lance.projectiles.map(p => p.frame)),
  spinning_attack: accents(whirl, whirl.hitboxes.map(h => h.frames[0])),
};

function beatAt(fraction: number, start: number, end: number): number {
  return Math.round(start + fraction * (end - start));
}

export const heroClips: Record<PlayerClassId, Record<string, string>> = {
  player: {
    light_1: 'Base_Knight_Light1', light_2: 'Base_Knight_Light2', light_3: 'Base_Knight_HeavyCleave',
    gap_closer: 'Base_Knight_LeapStrike', heavy: 'Base_Knight_HeavyCleave',
    zzz_sw_judgement: 'Base_Knight_GuardBreak', spinning_attack: 'Base_Knight_Whirlwind',
  },
  z_archer: {
    zz_bow_1: 'Base_Ranger_Shot1', zz_bow_2: 'Base_Ranger_Shot2', zz_bow_3: 'Base_Ranger_Shot1',
    zz_bow_4: 'Base_Ranger_Shot2', zz_bow_5: 'Base_Ranger_PowerShot',
    zz_bow_pierce: 'Base_Ranger_PiercingShot', zz_bow_heavy: 'Base_Ranger_PowerShot',
    zz_bow_leap: 'Base_Ranger_WindLeap', zz_bow_barrage: 'Base_Ranger_NatureBarrage',
  },
  wizard: {
    staff_1: 'Base_Mage_Cast1', staff_2: 'Base_Mage_Cast2', staff_3: 'Base_Mage_Cast1',
    z_staff_4: 'Base_Mage_Cast2', z_staff_5: 'Base_Mage_Cast1', z_staff_6: 'Base_Mage_Cast2',
    wz_meteor: 'Base_Mage_Starfall', staff_heavy: 'Base_Mage_ArcaneLance',
    zzz_wz_step: 'Base_Mage_AstralStep', wz_nova: 'Base_Mage_SanctuaryNova',
  },
};

export function heroClass(actor: ActorSnapshot): PlayerClassId | null {
  const k = actor.kind;
  return actor.team > 0 && (k === 'player' || k === 'z_archer' || k === 'wizard') ? k : null;
}

const TAU = Math.PI * 2;
const angles = new Euler();
const up = new Vector3(0, 1, 0);
const single = [0];
const holds: Record<string, number> = {
  heavy: sweep.charge.hold_frame / (sweep.phases.startup + 1),
  zz_bow_heavy: powerShot.charge.hold_frame / (powerShot.phases.startup + 1),
  zz_bow_pierce: pierce.charge.hold_frame / (pierce.phases.startup + 1),
};

// Each basic stage has its own line of action even where the source clip
// is reused. These are visual offsets, never attack order or gameplay timing.
const bowBank: Record<string, number> = {
  zz_bow_1: 0, zz_bow_2: 0.48, zz_bow_3: -0.58, zz_bow_4: 0.28, zz_bow_5: -0.32,
  zz_bow_pierce: -0.95, zz_bow_heavy: -0.16, zz_bow_barrage: 0.78,
};
const castArc: Record<string, number> = {
  staff_1: 0, staff_2: 0.5, staff_3: -0.65, z_staff_4: 0.86, z_staff_5: 0.33, z_staff_6: -0.42,
};

/** Model-space hand targets are relative to the shoulder centre, before whole-body turns. */
export class HeroMotion extends HeroFootwork {
  readonly right = new Vector3();
  readonly left = new Vector3();
  readonly weapon = new Quaternion();
  yaw = 0;
  pitch = 0;
  roll = 0;
  drop = 0;
  lift = 0;
  turn = 0;
  nocked = false;
  draw = 0;
  frame = 0;
  paused = false;
  private lastMove = '';
  private lastFrame = 0;
  private lastStart = 0;
  private lastDuration = 0;
  private clock = 0;
  private tension = 0;
  private frameAge = 0;
  private bladeYaw = 0;
  private bladePitch = 0;
  private readonly outgoing = {
    right: new Vector3(), left: new Vector3(), weapon: new Quaternion(),
    yaw: 0, pitch: 0, roll: 0, turn: 0, lift: 0, drop: 0, draw: 0, time: 0,
    shiftX: 0, shiftZ: 0, plant: 0, follow: 0,
    bladeYaw: 0, bladePitch: 0, overhead: false,
  };

  override reset(): void {
    super.reset();
    this.outgoing.time = 0;
    this.tension = 0;
  }

  // Movement orders can cancel a windup, and a new skill can interrupt a
  // recovery. Blend from the actual outgoing arm targets, never through idle.
  private interrupt(): void {
    const b = this.outgoing;
    b.right.copy(this.right);
    b.left.copy(this.left);
    b.weapon.copy(this.weapon);
    b.yaw = this.yaw;
    b.pitch = this.pitch;
    b.roll = this.roll;
    b.turn = wrapAngle(this.turn);
    b.lift = this.lift;
    b.drop = this.drop;
    b.draw = this.draw;
    b.plant = this.plant;
    b.shiftX = this.shiftX;
    b.shiftZ = this.shiftZ;
    b.bladeYaw = this.bladeYaw;
    b.bladePitch = this.bladePitch;
    b.overhead = this.lastMove === 'light_3' || this.lastMove === 'zzz_sw_judgement';
    const since = this.frame - this.lastStart;
    b.follow = since < 0 ? 0 : 1 - smooth(since / 6);
    if (this.lastMove === 'light_2') b.follow *= -1;
    b.time = 1;
  }

  private blendOut(dt: number, startup: number): this {
    const b = this.outgoing;
    if (b.time <= 0) return this;
    b.time = Math.max(0, Math.min(b.time - dt / (b.follow ? 0.16 : 0.115), 1 - startup / 0.93));
    const u = smooth(b.time);
    this.right.lerp(b.right, u);
    this.left.lerp(b.left, u);
    this.yaw += (b.yaw - this.yaw) * u;
    this.pitch += (b.pitch - this.pitch) * u;
    this.roll += (b.roll - this.roll) * u;
    this.turn += wrapAngle(b.turn - this.turn) * u;
    this.lift += (b.lift - this.lift) * u;
    this.drop += (b.drop - this.drop) * u;
    this.draw += (b.draw - this.draw) * u;
    this.plant += (b.plant - this.plant) * u;
    this.shiftX += (b.shiftX - this.shiftX) * u;
    this.shiftZ += (b.shiftZ - this.shiftZ) * u;
    // A move order on the release tick may remove the entire authored
    // follow-through. Let the upper body finish while the legs start to run.
    const carry = b.follow * Math.sin(Math.PI * b.time) * u;
    if (this.kind === 'player') {
      // A moving target can cross 180° from the previous cut. Re-selecting
      // the shortest quaternion arc each frame flips the blade mid-blend.
      // Use the authored, continuous sweep and elevation axes instead.
      const sweep = b.overhead ? 0 : carry;
      this.aim(this.bladeYaw + (b.bladeYaw - this.bladeYaw) * u + 0.82 * sweep,
        this.bladePitch + (b.bladePitch - this.bladePitch) * u + (b.overhead ? 0.47 * carry : 0));
      this.right.x += 0.12 * sweep;
      this.right.y -= b.overhead ? 0.12 * carry : 0;
      this.yaw += 0.31 * sweep;
      this.grip();
    } else {
      this.weapon.slerp(b.weapon, u);
      this.right.z -= 0.14 * carry;
      this.right.x -= 0.1 * carry;
      this.pitch -= 0.12 * carry;
    }
    return this;
  }

  sample(a: ActorSnapshot, dt: number, frozen: boolean, yaw = Math.atan2(a.faceX, a.faceZ)): HeroMotion | null {
    const m = a.moveName;
    if (a.ko || a.reactPhase || (m && (!heroClips[this.kind][m] ||
        !hasActiveWindow(a.moveDuration, a.moveActiveStart, a.moveActiveEnd)))) {
      this.reset();
      return null;
    }
    const fresh = !this.initialized || m !== this.lastMove || a.moveFrame + 3 < this.lastFrame;
    const markers = beats[m] ?? single;
    const start = a.moveActiveStart, end = a.moveActiveEnd;
    const impact = !!m && markers.some(u => {
      const tick = beatAt(u, start, end);
      return (fresh || this.lastFrame < tick) && a.moveFrame >= tick;
    });
    this.paused = frozen && this.initialized && !impact;
    if (this.paused) {
      this.trackPosition(a);
      return this;
    }
    if (fresh && this.initialized && this.lastMove && this.lastFrame < this.lastDuration) this.interrupt();
    this.frameAge = fresh || a.moveFrame !== this.lastFrame ? 0 : this.frameAge + dt;
    const holding = this.frameAge >= 1 / SIM_TICK_RATE && a.moveFrame < start;
    this.tension = fresh ? 0 : expSmooth(this.tension, holding ? 1 : 0, holding ? 6 : 10, dt);
    if (fresh || impact) {
      this.frame = a.moveFrame;
    } else if (m && a.moveFrame < start) {
      // Basic windups can repeat an authored frame for several ticks. Approach
      // a bounded fractional lead instead of racing to the next pose and
      // freezing there. The real release sample always wins, even in hitstop.
      const target = a.moveFrame + (a.moveFrame === start - 1 ? 0.32 : 0.6);
      this.frame = Math.min(target, expSmooth(this.frame, target, 58, dt));
    } else {
      this.frame = advanceSubTick(this.frame, a.moveFrame, dt, false);
    }
    this.lastFrame = a.moveFrame;
    this.lastStart = start;
    this.lastDuration = a.moveDuration;
    this.lastMove = m;
    const startup = m ? clamp01(this.frame / start) : 0;
    this.step(a, dt, yaw, startup);
    this.clock += dt;
    this.ready();
    if (!m) return this.blendOut(dt, 0);

    const progress = clamp01((this.frame - start) / Math.max(1, end - start));
    const recovery = clamp01((this.frame - end) / Math.max(1, a.moveDuration - end));
    // Load early enough to read a held charge. The final part of the draw
    // continues into the release instead of parking at full extension.
    const span = Math.max(0.24, Math.min(0.46, 4 / start));
    const coil = 1 - span;
    const load = 0.8 * smooth(startup / (holds[m] ?? coil)) + 0.2 * smooth(startup / coil);
    const snap = smooth((startup - coil) / span);
    const settle = 1 - smooth(recovery * (1 + 0.22 * this.gait));
    // A short contact window must not cram the entire arc into one tick.
    const arc = clamp01((this.frame - start) / Math.max(4, end - start));
    const follow = (1 - (1 - arc) ** 2) * settle;
    const wind = (load - snap) * settle;
    const hit = snap * settle;
    const strain = wind * this.tension * (0.82 + 0.18 * Math.sin(this.clock * 13));
    this.plant = smooth(startup / 0.92) * (1 - smooth(recovery / 0.84));
    this.shiftZ += -0.062 * wind + 0.09 * hit - 0.034 * strain;
    this.shiftX += (m === 'light_2' ? -1 : 1) * (0.05 * hit - 0.046 * wind);
    this.drop += 0.043 * strain;
    this.yaw -= 0.12 * strain;
    let index = 0;
    while (index + 1 < markers.length && this.frame >= beatAt(markers[index + 1], start, end)) index++;
    const from = beatAt(markers[index], start, end);
    const more = index + 1 < markers.length;
    const to = more ? beatAt(markers[index + 1], start, end) : a.moveDuration;
    const pulse = clamp01((this.frame - from) / Math.max(1, to - from));
    const peak = Math.min(0.25, 3 / Math.max(1, to - from));
    const kick = smooth(pulse / peak) * (1 - smooth((pulse - peak) / (1 - peak))) * hit;

    if (this.kind === 'player') {
      this.sword(m, wind, hit, follow, progress, index, pulse);
      this.right.y += strain * 0.072;
      this.grip();
    } else if (this.kind === 'z_archer') {
      const reload = more ? Math.sin(Math.PI * smooth((pulse - 0.22) / 0.78)) : 0;
      this.bow(m, wind, hit, kick, progress, startup, recovery, reload);
      this.right.z -= strain * 0.084;
      this.nocked = m !== 'zz_bow_leap' && (this.frame < start || (more && pulse > 0.4));
    } else if (m === 'zzz_wz_step') {
      // Echo Step opens on frame two: the off-hand leaves the echo then
      // the staff sweeps out with the retreat, rather than a one-tick cast.
      const open = smooth((startup + progress) * 0.5) * settle;
      const glide = Math.sin(Math.PI * (progress * 0.4 + recovery * 0.6));
      this.left.z += 0.22 * hit - 0.33 * open;
      this.left.x += 0.22 * open;
      this.left.y += 0.2 * open;
      this.right.x -= 0.19 * open;
      this.right.y += 0.28 * glide;
      this.yaw -= 0.74 * open;
      this.roll += 0.2 * glide;
      this.pitch += 0.36 * open;
      this.lift = 0.33 * glide;
      this.aim(-0.35 - 0.92 * open, 0.17 + 0.23 * this.gait + 0.025 * Math.sin(this.clock * 2.7)
        + 0.94 * open, 0.72 * glide);
    } else {
      this.staff(m, wind, hit, follow, kick);
      this.left.y += strain * 0.09;
    }
    return this.blendOut(dt, startup);
  }

  private ready(): void {
    const swing = Math.cos(TAU * this.cycle) * this.gait;
    const breath = Math.sin(this.clock * 2.7);
    const lean = this.gait * (0.06 + this.run * 0.13) + 0.1 * this.drive;
    this.pitch = 0.045 + lean * this.stride.z + 0.018 * breath;
    this.roll = -0.045 * swing - lean * this.stride.x - 0.085 * this.pivot;
    this.yaw = -0.13 * swing * this.stride.z + 0.26 * this.pivot - 0.16 * this.stride.x * this.gait;
    this.drop = 0.052 + 0.012 * breath + 0.05 * this.gait * Math.cos(TAU * (this.cycle - 0.13) * 2)
      + 0.062 * Math.abs(this.drive) + 0.04 * Math.abs(this.pivot);
    this.turn = this.lift = 0;
    this.nocked = false;
    this.draw = 0;
    if (this.kind === 'player') {
      this.yaw -= 0.18;
      this.right.set(-0.1, -0.24 + 0.03 * swing, 0.36);
      this.aim(-0.69 + 0.13 * swing, 0.84 + 0.12 * this.gait);
      this.grip();
    } else if (this.kind === 'z_archer') {
      this.yaw -= 0.26;
      this.pitch += 0.06;
      this.left.set(0.33, -0.32, 0.21 + 0.18 * swing);
      this.right.set(-0.28, -0.36, 0.07 - 0.22 * swing);
      this.aim(0.18, 1.79, -0.75);
    } else {
      this.yaw += 0.25;
      this.right.set(-0.37, -0.26, 0.25 - 0.09 * swing);
      this.left.set(0.34, -0.25 + 0.03 * breath, 0.18 + 0.21 * swing);
      this.aim(-0.35, 0.17 + 0.23 * this.gait + 0.025 * breath);
    }
  }

  private aim(yaw: number, pitch: number, bank = 0): void {
    this.bladeYaw = yaw;
    this.bladePitch = pitch;
    this.weapon.setFromEuler(angles.set(pitch, yaw, bank, 'YZX'));
  }

  private grip(): void {
    this.left.copy(up).applyQuaternion(this.weapon).multiplyScalar(-0.16).add(this.right);
  }

  private sword(m: string, w: number, h: number, f: number, progress: number, cut: number, pulse: number): void {
    const weight = w + h;
    let yaw = 0, pitch = 0;
    if (m === 'spinning_attack') {
      // Each authored cut crosses the facing direction once. Carry momentum
      // through the last pass, then release without unwinding the body.
      const turns = cut + (cut + 1 < beats[m].length ? pulse + 0.054 * Math.sin(TAU * pulse) : 0);
      this.turn = TAU * turns;
      yaw = -1.32 * w + (cut + 1 === beats[m].length ? 0.91 * smooth(pulse / 0.26) * h : 0);
      pitch = 1.38 * w + 1.58 * h + 0.15 * Math.cos(turns * Math.PI) * h;
      this.yaw += -0.68 * w + 0.3 * h;
      this.drop += 0.105 * weight;
      this.roll += 0.14 * Math.sin(this.turn) * h;
    } else if (m === 'heavy') {
      yaw = -2.27 * w - 0.54 * h + 2.18 * f;
      pitch = 1.12 * w + 1.63 * h + 0.11 * f;
      this.yaw += -0.97 * w + 0.14 * h + 0.96 * f;
      this.pitch += -0.12 * w + 0.26 * h;
      this.drop += 0.14 * w + 0.11 * h;
    } else if (m === 'light_1' || m === 'light_2') {
      const dir = m === 'light_1' ? 1 : -1;
      yaw = dir * (-1.87 * w - 0.22 * h + 1.55 * f);
      pitch = 1.45 * weight + dir * (-0.4 * w + 0.2 * f);
      this.yaw += dir * (-0.76 * w + 0.34 * h + 0.56 * f);
      this.roll += dir * (-0.13 * w + 0.09 * f);
      this.drop += 0.075 * w + 0.045 * h;
    } else {
      const dash = m === 'gap_closer', slam = m === 'zzz_sw_judgement';
      yaw = (dash ? -0.65 : slam ? 0.22 : -0.92) * w + (slam ? -0.11 : 0.05) * h + 0.14 * f;
      pitch = (dash ? 0.74 : slam ? -0.78 : -0.36) * w + (dash ? 1.56 : slam ? 1.8 : 1.48) * h + (dash ? -0.12 : 0.26) * f;
      this.yaw += -0.48 * w + 0.31 * h;
      this.pitch += (dash ? 0.28 : -0.25) * w + (dash ? 0.42 : 0.24) * h + 0.16 * f;
      this.drop += (dash ? 0.14 : 0.03) * w + (slam ? 0.21 : 0.1) * h;
      this.lift = dash ? 0.15 * h * (1 - smooth(progress)) : 0;
    }
    this.right.multiplyScalar(1 - weight);
    this.right.x += 0.16 * Math.sin(yaw);
    this.right.y += -0.14 * weight + 0.43 * w * (1 - clamp01(pitch)) - 0.08 * f;
    this.right.z += 0.29 * w + 0.43 * h - 0.1 * f;
    this.aim((-0.69 + 0.13 * Math.cos(TAU * this.cycle) * this.gait) * (1 - weight) + yaw,
      (0.84 + 0.12 * this.gait) * (1 - weight) + pitch);
  }

  private bow(m: string, w: number, h: number, kick: number, p: number, startup: number, recovery: number, reload: number): void {
    const weight = w + h;
    if (m === 'zz_bow_leap') {
      const air = Math.sin(Math.PI * p);
      const land = smooth((p - 0.65) / 0.35) * (1 - smooth(recovery));
      this.drop += 0.17 * (Math.sin(Math.PI * startup) + land);
      this.lift = 0.63 * air;
      this.pitch += -0.36 * air + 0.32 * land;
      this.roll += 0.31 * air;
      this.left.y += 0.4 * air;
      this.right.x -= 0.32 * air;
      this.aim(0.18 + 0.38 * air, 1.79, -0.75 + 1.4 * air);
      return;
    }
    this.draw = weight - 0.58 * reload;
    const rapid = m === 'zz_bow_barrage', low = m === 'zz_bow_pierce', power = m === 'zz_bow_heavy';
    const quick = m === 'zz_bow_2' || m === 'zz_bow_4';
    const bank = bowBank[m];
    const high = m === 'zz_bow_3' || m === 'zz_bow_4';
    const height = (high ? 0.085 : 0) * weight;
    this.yaw -= (power ? 0.93 : 0.73) * weight + 0.13 * w - 0.2 * reload;
    this.pitch += (low ? 0.2 : rapid ? 0.08 : -0.08) * weight - 0.14 * kick;
    this.drop += (low ? 0.22 : power ? 0.14 : quick ? 0.11 : 0.045) * weight;
    this.roll += bank * weight * 0.22;
    this.left.multiplyScalar(1 - weight);
    this.left.x += 0.04 * weight;
    this.left.y += (low ? 0.1 : -0.035) * weight + 0.08 * kick + height + 0.062 * w;
    this.left.z += 0.59 * weight - 0.08 * kick - 0.07 * w - 0.045 * reload;
    this.right.multiplyScalar(1 - weight);
    // Keep the string hand on the shot line and clear of the right shoulder
    // throughout recoil; passing through the shoulder inverts the elbow IK.
    const reach = Math.sin(Math.PI * weight);
    this.right.x += 0.04 * weight - 0.026 * kick + 0.116 * reach;
    this.right.y += (low ? 0.1 : -0.035) * weight + height - 0.04 * reload;
    this.right.z += 0.13 * reach - (power ? 0.18 : 0.1) * weight - 0.085 * kick + 0.16 * reload - 0.048 * w;
    this.aim(0.18 * (1 - weight), 1.79 * (1 - weight) + Math.PI / 2 * weight - 0.12 * kick - 0.14 * w,
      -0.75 * (1 - weight) + bank * weight - 0.16 * w + 0.16 * reload);
  }

  private staff(m: string, w: number, h: number, f: number, kick: number): void {
    const weight = w + h;
    const sky = m === 'wz_meteor', nova = m === 'wz_nova';
    const beam = m === 'staff_heavy', reverse = m === 'staff_2' || m === 'z_staff_4';
    const dir = reverse ? -1 : 1;
    const arc = castArc[m] ?? 0;
    this.yaw += dir * (-0.61 * w + 0.32 * h + 0.16 * f);
    this.pitch += -0.23 * w + (nova ? -0.22 : 0.19) * h - 0.1 * kick;
    this.roll += dir * (0.12 * w - 0.09 * h);
    this.lift = sky ? 0.22 * w : nova ? 0.4 * h : 0;
    this.drop += (nova ? 0.16 : 0.055) * w + (sky ? 0.15 : 0.045) * h;
    this.right.multiplyScalar(1 - weight);
    this.right.x -= (nova ? 0.08 : 0.35) * w + (nova ? 0.63 : 0.14) * h;
    this.right.y += (sky ? 0.37 : -0.07) * w + (nova ? 0.18 : -0.1) * h - 0.12 * f
      + arc * (0.23 * w + 0.12 * h);
    this.right.z += 0.18 * w + (nova ? 0.05 : 0.51) * h - 0.12 * kick;
    this.left.multiplyScalar(1 - weight);
    this.left.x += 0.13 * w + (nova ? 0.63 : 0.24) * h + 0.14 * kick;
    this.left.y += (sky ? 0.35 : 0.04) * w + (nova ? 0.22 : -0.06) * h - 0.18 * arc * h;
    this.left.z += 0.32 * w + (nova ? 0.05 : 0.38) * h;
    this.aim(-0.35 * (1 - weight) - (0.65 + 0.62 * arc) * w + 0.12 * h + 0.28 * arc * f,
      (0.17 + 0.23 * this.gait + 0.025 * Math.sin(this.clock * 2.7)) * (1 - weight)
      + (sky ? -0.3 : 0.53) * w + (nova ? 0.25 : beam ? 1.58 : sky ? 1.83 : 1.43) * h
      - 0.14 * kick, nova ? 0.76 * h : arc * (0.66 * w + 0.32 * f));
  }
}
