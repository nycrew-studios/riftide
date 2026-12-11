// SPEC-0002 feel matrix (docs/specs/0002-heal-over-time-consumables.md §5): the client side of the drink and its heal
// over time. The sim owns the rules (combat_core regen.cpp); this module only reads the actor snapshot's regen fields
// (regenHp, regenTicks: wasm/combat_wasm.cpp actor stride slots 26 and 27) and EV.HEAL / EV.REGEN_TICK, and decides
// what the HUD and the overhead bars draw. Pure helpers plus one small watcher, so main.ts, hud.ts and actorView.ts
// only call in.
import type { ActorSnapshot } from '../sim/types';

export const DRINK_MOVE = 'drink_tonic';
/** The regen's colour: the HP bar's ghost segment, the motes, the once-a-second ring. */
export const REGEN_GREEN = '#7dffb2';
/** How long the belt slot flashes "Interrupted (potion kept)". */
export const DRINK_INTERRUPT_FLASH_S = 1.1;

/** The drink's commit frame: its last startup frame (the sim's heal frame; its active window opens the frame after). */
export function drinkCommitFrame(a: Pick<ActorSnapshot, 'moveActiveStart'>): number {
  return Math.max(1, a.moveActiveStart - 1);
}

/** 0..1 progress to the commit while `a` drinks and has not committed yet; null otherwise (the belt slot's radial fill). */
export function drinkProgress(a: ActorSnapshot | null | undefined): number | null {
  if (!a || a.ko || a.moveName !== DRINK_MOVE) return null;
  const commit = drinkCommitFrame(a);
  if (a.moveFrame > commit) return null;
  return Math.max(0, Math.min(1, a.moveFrame / commit));
}

/** The HP bar as two ratios of max: the real fill and the ghost segment's end (fill + health still to come, capped). */
export function regenGhost(hp: number, maxHp: number, regenHp: number): { fill: number; ghost: number } {
  if (maxHp <= 0) return { fill: 0, ghost: 0 };
  const fill = Math.max(0, Math.min(1, hp / maxHp));
  const ghost = Math.max(fill, Math.min(1, (hp + Math.max(0, regenHp)) / maxHp));
  return { fill, ghost };
}

/**
 * The HUD's shown health: a rise eases toward the sim's value at no more than `riseHpPerSec` (the regen arrives in
 * per-tick integer steps and online snapshots land in bursts, so the bar fills instead of stepping); a fall snaps.
 */
export function smoothHpDisplay(shown: number, target: number, dt: number, easing = true, riseHpPerSec = 240): number {
  if (!easing || !Number.isFinite(shown) || target <= shown) return target;
  return Math.min(target, shown + Math.max(0, riseHpPerSec) * Math.max(0, dt));
}

/** The regen icon's countdown, "4.2s"; empty when none runs. */
export function regenCountdownText(regenTicks: number, ticksPerSecond = 60): string {
  return regenTicks > 0 ? `${(regenTicks / ticksPerSecond).toFixed(1)}s` : '';
}

/**
 * EV.HEAL's presentation: a regen drink's commit (value 0, value2 the dose) floats the dose it committed and gets the
 * commit cues; an instant heal floats what it gave.
 */
export function healPresentation(ev: { value: number; value2: number }): { amount: number; regen: boolean } {
  const regen = ev.value <= 0 && ev.value2 > 0;
  return { amount: Math.round(regen ? ev.value2 : ev.value), regen };
}

/**
 * Watches the hero's drink frame by frame: a drink that leaves drink_tonic before its commit frame without a commit
 * (EV.HEAL, noteCommit) was interrupted (a reaction, or an attack, skill or dodge cancelled it), so the potion was kept.
 */
export class DrinkWatcher {
  private preCommit = false;
  private committed = false;

  noteCommit(): void {
    this.committed = true;
  }

  /** Feed it the hero once a frame; returns 'interrupted' on the frame a drink was lost. */
  update(hero: ActorSnapshot | null | undefined): 'interrupted' | null {
    if (!hero || hero.ko || hero.hp <= 0) {
      this.preCommit = false; // KO'd or down mid-drink: that reads as the KO, not as a kept potion
      return null;
    }
    const inDrink = hero.moveName === DRINK_MOVE;
    const before = inDrink && hero.moveFrame < drinkCommitFrame(hero);
    let out: 'interrupted' | null = null;
    if (before && !this.preCommit) this.committed = false; // a new drink
    if (this.preCommit && !inDrink && !this.committed) out = 'interrupted';
    this.preCommit = before;
    return out;
  }
}

/** The commit's light rumble on touch devices (feel matrix: Commit · haptics). */
export function drinkRumble(isTouch: boolean): void {
  if (isTouch && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(25);
}
