import { Vector3 } from 'three';
import type { ActorSnapshot, PlayerClassId } from '../sim/types';
import { clamp01, expSmooth, smoothstep01 as smooth, stepYawSpring, wrapAngle } from './animBlendMath';

const TAU = Math.PI * 2;
const signed = (value: number) => Math.max(-1, Math.min(1, value));

/** Shared by the GLB and instanced rigs. Travel is measured in the displayed
 * facing frame; nothing here moves the actor, its aim ring or its hitboxes. */
export class HeroFootwork {
  readonly stride = new Vector3(0, 0, 1);
  cycle = 0;
  gait = 0;
  run = 0;
  shiftX = 0;
  shiftZ = 0;
  plant = 0;
  protected pivot = 0;
  protected drive = 0;
  protected initialized = false;
  private readonly heading = { yaw: 0, vel: 0 };
  private x = 0;
  private z = 0;
  private stopped = 0;
  private lastSpeed = 0;

  constructor(readonly kind: PlayerClassId) {}

  get facing(): number { return this.heading.yaw; }

  reset(): void {
    this.initialized = false;
    this.stride.set(0, 0, 1);
    this.gait = this.run = this.cycle = this.stopped = 0;
    this.pivot = this.drive = this.lastSpeed = 0;
  }

  protected trackPosition(a: ActorSnapshot): void {
    this.x = a.x;
    this.z = a.z;
  }

  protected step(a: ActorSnapshot, dt: number, yaw: number, startup: number): void {
    const dx = a.x - this.x, dz = a.z - this.z;
    const distance = Math.hypot(dx, dz);
    this.trackPosition(a);
    const snap = !this.initialized || distance >= 2.5 || dt <= 0;
    const previous = this.facing;
    if (snap || (a.moveName && startup === 1 && a.moveFrame <= a.moveActiveEnd)) {
      this.heading.yaw = yaw;
      this.heading.vel = 0;
    } else {
      // Close the last few degrees during anticipation, before the contact lock.
      stepYawSpring(this.heading, yaw, dt, 34 + 32 * smooth(startup));
    }
    const turn = snap ? 0 : wrapAngle(this.facing - previous);
    this.pivot = snap ? 0 : expSmooth(this.pivot, signed(turn / (dt * 7)), 19, dt);
    let speed = a.walkSpeed;
    if (!snap && distance > 0.00001) {
      this.stopped = 0;
      const c = Math.cos(this.facing), s = Math.sin(this.facing);
      // Blend through zero on reversals. Normalizing here would flip both
      // planted feet by a whole stride on a direction change.
      const k = this.gait < 0.05 ? 1 : 1 - Math.exp(-24 * dt);
      this.stride.x += ((dx * c - dz * s) / distance - this.stride.x) * k;
      this.stride.z += ((dx * s + dz * c) / distance - this.stride.z) * k;
      if (this.kind === 'player' && a.moveName && (a.moveName !== 'gap_closer' || startup < 1)) {
        speed = Math.max(speed, distance / dt);
      }
      if (speed > 0 || this.gait > 0.05) {
        this.cycle = (this.cycle + distance / (1.14 * this.strideLength())) % 1;
      }
    } else {
      this.stopped += dt;
      if (this.stopped > 0.04) speed = 0;
    }
    // Push into a start, then sit back over the heels when braking.
    this.drive = snap ? 0 : signed(this.drive * Math.exp(-12 * dt) + (speed - this.lastSpeed) / 6);
    this.lastSpeed = speed;
    this.run = expSmooth(this.run, smooth((speed - 2.8) / 3.2), 14, dt);
    this.gait = expSmooth(this.gait, smooth(speed / 1.6), speed ? 24 : 17, dt);
    const support = Math.cos(TAU * (this.cycle - 0.18)) * this.gait;
    this.shiftX = 0.047 * support + 0.042 * this.pivot + 0.055 * this.drive * this.stride.x;
    this.shiftZ = 0.063 * this.drive * this.stride.z;
    this.plant = 0;
    this.initialized = true;
  }

  private strideLength(): number {
    const size = this.kind === 'player' ? 1.04 : this.kind === 'z_archer' ? 0.96 : 1;
    return (1.34 + 1.12 * this.run) * size * (1 - 0.28 * Math.abs(this.stride.x));
  }

  footYaw(side: number): number {
    return this.stride.x * this.gait * 0.33 - this.pivot * (side * this.pivot > 0 ? 0.1 : 0.55);
  }

  /** Ankle target relative to the model centre. Support moves backwards at
   * root speed; swing passes outside the stance and lands toe-first. */
  foot(side: number, out: Vector3): Vector3 {
    const u = (this.cycle + (side < 0 ? 0.5 : 0)) % 1;
    const support = 0.48 - 0.19 * this.run;
    const swing = clamp01((u - support) / (1 - support));
    const air = Math.sin(Math.PI * swing) ** 2;
    const travel = this.strideLength() * support * (0.5 - Math.min(1, u / support) + smooth(swing));
    const lateral = Math.abs(this.stride.x) * this.gait;
    const pivot = this.pivot * (1 - this.gait);
    const plant = this.plant * (1 - this.gait);
    out.copy(this.stride).multiplyScalar(travel * this.gait);
    out.x += side * (0.21 + 0.08 * lateral + 0.04 * air * this.gait + 0.05 * plant);
    out.z += side * (0.12 * (1 - this.gait) + 0.1 * lateral + 0.13 * plant + 0.12 * pivot);
    out.y = air * (0.12 + 0.21 * this.run) * this.gait + Math.max(0, side * pivot) * 0.115;
    if (side > 0) out.y += 0.07 * Math.sin(Math.PI * this.plant) * (1 - this.gait);
    return out;
  }
}
