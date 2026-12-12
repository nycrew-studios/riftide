/**
 * Take all (SPEC-0018 §3.1): the pure planner, the interact-key rule, the over-limit guard and the "left in the coffer" text.
 * The sim accepts or refuses every take. This only chooses which slots to send and when to ask first: over the carry
 * limit the sim slows the hero, it does not refuse, so the guard is a courtesy and never a rule.
 */
import type { ItemSlotInfo } from '../../sim/types';
import { el, fmtKg } from './lootTiles';

/** Grams a slot weighs: the stack's count times one item's mass (`weight.h`). */
export function itemMassG(s: ItemSlotInfo): number {
  return (s.massG ?? 500) * Math.max(1, s.count);
}

export interface TakePlan {
  /** Every revealed slot, in slot order. */
  all: number[];
  /** The revealed slots that fit under the carry limit, in slot order ("Take what fits"). */
  fit: number[];
  totalMassG: number;
  totalValue: number;
  /** Taking everything would cross the carry limit. */
  overLimit: boolean;
  /** The satchel's weight after taking everything. */
  afterG: number;
}

const DEFAULT_LIMIT_G = 30000;

/** Plans a take all over the revealed slots. `limitG` is the inventory snapshot's `weightLimitGrams`. */
export function planTakeAll(slots: readonly ItemSlotInfo[], carriedG: number, limitG: number = DEFAULT_LIMIT_G): TakePlan {
  const revealed = slots.filter((s) => s.revealed).sort((a, b) => a.slot - b.slot);
  let totalMassG = 0;
  let totalValue = 0;
  for (const s of revealed) {
    totalMassG += itemMassG(s);
    totalValue += s.value * Math.max(1, s.count);
  }
  const fit: number[] = [];
  let running = carriedG;
  for (const s of revealed) {
    const m = itemMassG(s);
    if (running + m > limitG) continue; // too heavy: skip it, a lighter slot after it may still fit
    running += m;
    fit.push(s.slot);
  }
  return {
    all: revealed.map((s) => s.slot),
    fit,
    totalMassG,
    totalValue,
    overLimit: carriedG + totalMassG > limitG,
    afterG: carriedG + totalMassG,
  };
}

/** A key press inside a text field never triggers a shortcut. */
export function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type !== 'button' && t.type !== 'checkbox' && t.type !== 'range');
}

/**
 * The interact binding (`settings.keybinds.interact`, `KeyF` by default) with no modifier and focus outside a text field,
 * matched by `ev.code` only: with interact rebound, F is free for its other action. `E` is an ability, never Take all.
 */
export function isTakeAllKey(
  ev: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat' | 'target'>,
  interactCode = 'KeyF',
): boolean {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return false;
  if (isTextTarget(ev.target)) return false;
  return ev.code === interactCode;
}

/** The toast on Take all when only part of the coffer fit ("Satchel full · 3 left in the coffer"). */
export function leftInCofferText(left: number): string {
  return `Satchel full · ${left} left in the coffer`;
}

export interface GuardHandlers {
  takeFit: () => void;
  takeAnyway: () => void;
  cancel: () => void;
}

/** The coral guard above Take all: Take what fits · Take all anyway · Cancel. */
export function buildGuard(plan: TakePlan, limitG: number, h: GuardHandlers): HTMLElement {
  const guard = el('div', 'rc-panel rc-panel--danger loot-guard');
  guard.setAttribute('role', 'alertdialog');
  guard.setAttribute('aria-labelledby', 'loot-guard-t');
  guard.setAttribute('aria-describedby', 'loot-guard-d');
  const title = el('p', 'loot-guard__t', `This puts you over ${(limitG / 1000).toFixed(0)} kg`);
  title.id = 'loot-guard-t';
  const body = el('p', 'loot-guard__d');
  body.id = 'loot-guard-d';
  body.append('Taking everything brings you to ', Object.assign(el('b', 'rc-num'), { textContent: fmtKg(plan.afterG) }), '. Overweight slows you down.');
  const acts = el('div', 'loot-guard__acts');
  const mk = (cls: string, label: string, fn: () => void, act: string) => {
    const b = el('button', `rc-btn ${cls} rc-btn--sm`, label);
    b.type = 'button';
    b.dataset.act = act;
    b.addEventListener('click', fn);
    return b;
  };
  acts.append(
    mk('rc-btn--teal', 'Take what fits', h.takeFit, 'take-fit'),
    mk('rc-btn--danger', 'Take all anyway', h.takeAnyway, 'take-anyway'),
    mk('', 'Cancel', h.cancel, 'guard-cancel'),
  );
  guard.append(title, body, acts);
  return guard;
}
