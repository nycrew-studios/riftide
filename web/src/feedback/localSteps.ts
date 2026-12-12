import type { ActorSnapshot, FrameInput } from '../sim/types';

type Position = Pick<ActorSnapshot, 'x' | 'z'>;
type Walker = Pick<ActorSnapshot, 'x' | 'z' | 'active' | 'ko' | 'moveName' | 'reactPhase' | 'walkSpeed'>;
type Direction = Pick<FrameInput, 'moveX' | 'moveZ'>;

// Sole minima from the three base rigs, in frames of the source clips at 30 fps.
// Sample the playing action. The mixer handles speed changes, interpolation and hitstop.
const contacts = {
  Walking_A: [0, 13 / 25],
  Running_A: [3.65 / 19, 13 / 19],
} as const;
export type Gait = keyof typeof contacts;
export type StrideAction = { time: number; getClip(): { name: string; duration: number } };

/** Local presentation only. Remote footfalls stay under the fog controller. */
export class LocalSteps {
  private moving = false;
  private travel = 0;
  private lastPhase = 0;
  private lastClip: Gait | null = null;

  clear(): void {
    this.moving = false;
    this.travel = 0;
    this.lastClip = null;
  }

  // Snapshot travel once per simulation tick. A held direction against a wall or
  // residual motion after the player released the controls is not a stride.
  advance(prev: Position | undefined, next: Walker | undefined, input: Direction, dt: number): void {
    if (!prev || !next || !next.active || next.ko || next.moveName || next.reactPhase || next.walkSpeed <= 0.35) {
      this.clear();
      return;
    }
    const dx = next.x - prev.x, dz = next.z - prev.z;
    const distance = Math.hypot(dx, dz);
    if (dx * input.moveX + dz * input.moveZ <= 0 || distance < 1e-5 || distance > 2 * next.walkSpeed * dt + 0.001) {
      this.clear();
      return;
    }
    this.moving = true;
    this.travel += distance;
  }

  // Called after the mixer. There can be multiple display frames per tick, or
  // multiple ticks in one frame. Never drain a queue of steps after a stall.
  contact(action: StrideAction | 'fallback' | null): boolean {
    if (!this.moving || !action) {
      this.clear();
      return false;
    }
    if (action === 'fallback') {
      this.lastClip = null;
      if (this.travel < 1.85) return false;
      this.travel %= 1.85;
      return true;
    }
    this.travel = 0;
    const { name, duration } = action.getClip();
    if ((name !== 'Running_A' && name !== 'Walking_A') || duration <= 0) {
      this.lastClip = null;
      return false;
    }
    const phase = action.time / duration;
    const previous = this.lastPhase;
    const same = this.lastClip === name;
    this.lastClip = name;
    this.lastPhase = phase;
    if (!same || previous === phase) return false;
    const wrap = phase < previous;
    // A 50 ms display step at the fastest run advances at most 0.131 cycles.
    if (phase - previous + Number(wrap) > 0.2) return false;
    for (const mark of contacts[name]) {
      if (wrap ? mark > previous || mark <= phase : mark > previous && mark <= phase) return true;
    }
    return false;
  }
}
