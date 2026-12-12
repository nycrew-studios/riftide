import type { CursorPress, InputCursor } from './inputCursor';
import { CMD } from './types';

const SKILL_MASK = (1 << CMD.SKILL_Q) | (1 << CMD.SKILL_E) | (1 << CMD.SKILL_R);
const PRESS_MASK =
  SKILL_MASK | (1 << CMD.HEAVY) |
  (1 << CMD.DODGE_FORWARD) | (1 << CMD.DODGE_BACK) |
  (1 << CMD.DODGE_LEFT) | (1 << CMD.DODGE_RIGHT);
const RELEASE_SKILL = 1 << CMD.SKILL_RELEASE;
const RELEASE_W = 1 << CMD.HEAVY_RELEASE;

interface Action {
  mask: number;
  cast: boolean;
  press: CursorPress | null;
  yaw: number;
}

/** A simulation tick carries only one aim point. Keep browser events in press order. */
export class InputActions {
  private readonly pending: Action[] = [];
  private heldReleases = 0;

  get heavyHeld(): boolean {
    return (this.heldReleases & RELEASE_W) !== 0;
  }

  enqueue(cmd: number, cursor: InputCursor | null, yaw: number, releasedSkill: number = CMD.SKILL_Q): boolean {
    const mask = 1 << cmd;
    const cast = (mask & PRESS_MASK) !== 0;
    if (!cast) {
      if (!(mask & (RELEASE_SKILL | RELEASE_W))) return false;
      // A single quick tap is one command. Never fold an earlier key-up into a
      // new press, or attach it to another spell when the keys overlap.
      const last = this.pending.at(-1);
      const matchingPress = 1 << (mask === RELEASE_SKILL ? releasedSkill : CMD.HEAVY);
      if (last && last.mask === matchingPress) {
        last.mask |= mask;
        return true;
      }
      // S may have cancelled the press before the sim ever saw it.
      if (!(this.heldReleases & mask) && !this.pending.some(a => a.mask === matchingPress)) return true;
    }
    this.pending.push({ mask, cast, press: cast && cursor ? cursor.capture() : null, yaw });
    return true;
  }

  take(): Action | undefined {
    const action = this.pending.shift();
    if (!action) return;
    if (action.mask & SKILL_MASK) this.heldReleases |= RELEASE_SKILL;
    if (action.mask & (1 << CMD.HEAVY)) this.heldReleases |= RELEASE_W;
    this.heldReleases &= ~action.mask;
    return action;
  }

  /** Cancel unsampled actions, but never strand a charge already sent to the sim. */
  clear(releaseHeld = true): void {
    const releases = releaseHeld
      ? this.heldReleases
      : this.pending.reduce((bits, action) => bits | action.mask, 0) & this.heldReleases;
    this.pending.length = 0;
    if (releases) this.pending.push({ mask: releases, cast: false, press: null, yaw: 0 });
  }
}
