// SPEC-0017 §4: the one table that turns the sim's refusal codes into the text pinned above a control. The sim decides every
// refusal; this only words it. `Record<Name, ...>` makes a new `ItemRefusal` value fail to compile until it has an entry, and
// web/tests/refusalReasons.spec.ts fails at run time on a code with none. `SILENT` is a decision, not a gap: no toast.
import { DROP_DETAIL, type DropDetailName, type ItemRefusalName, PRESENTED_DROP_DETAILS, ITEM_REFUSAL_NAMES } from '../../sim/refusalCodes';
import { TICKS_PER_SECOND } from './kitModel';

/** "No toast" for a refusal the player cannot act on (the raid is over, the actor is out). */
export const SILENT = 'silent' as const;
export type ReasonText = string | typeof SILENT;

/** `EV.ITEM_REFUSED` detail → text. Client-class wording takes `{Class}` from the caller. */
export const ITEM_REFUSAL_TEXT: Record<ItemRefusalName, ReasonText> = {
  REACH: 'Out of reach',
  FULL: 'Satchel full',
  EMPTY: 'Nothing in that slot',
  WRONG_SLOT: "That doesn't go there",
  DEAD: SILENT,
  OVER: SILENT,
  EARLY: "The rift can't be torn yet",
  BUSY: 'Someone is already tearing it',
  SHUT: 'This tear has healed shut',
  DOWNED: "Can't do that while downed",
  NOT_DOWN: SILENT,
  UNREVEALED: 'Still searching',
  LOCKED: 'Locked',
  KEY: 'You need a Bell sigil',
  OPEN: 'Already open',
  ONE_SIGIL: 'You can carry one Bell sigil',
  STACK: "Doesn't stack there",
  WRONG_CLASS: "{Class} can't use this",
  SAFE_SLOT: "Weapons and armour can't go in the Safe Pocket",
  SQUADMATE: SILENT, // SPEC-0001 AC-7: the client only aims execute at a rival (executeTarget.ts)
  FULL_HEALTH: 'Already at full health',
  NO_REVIVE_ITEM: 'A healing stone is needed to revive a stranger', // SPEC-0003 §5
};

/** `EV.COMMAND_DROPPED` detail → text, for the four presented details (`PRESENTED_DROP_DETAILS`). */
export const DROP_TEXT: Record<'EMPTY' | 'FULL_HEALTH' | 'DOWNED' | 'BUSY', ReasonText> = {
  EMPTY: 'Empty slot · fill it from your satchel (I)',
  FULL_HEALTH: 'Already at full health',
  DOWNED: "Can't act while downed",
  BUSY: 'Already drinking',
};

export const MANA_TEXT = 'Not enough mana';
export const STAMINA_TEXT = 'Not enough stamina';
/** On the belt a non-consumable (or any wrong slot) reads this instead of the generic wrong-slot text. */
export const BELT_WRONG_SLOT_TEXT = 'Only consumables go on the belt';

/** On the belt a busy utility with no cooldown in the snapshot (SPEC-0017 §4). */
export const BELT_NOT_READY_TEXT = 'Not ready yet';

export interface ItemRefusalContext {
  /** The hero's class title ("Swordmaster") for `{Class}`. */
  className?: string;
  /** The refused action came from a belt slot (`RAID_OP.USE_UTILITY`). */
  belt?: boolean;
  /** On the belt: the item in the slot used, for "{Item} ready in N.N s". */
  item?: string | null;
  /** On the belt: the utility cooldown left in frames (the snapshot's `utility`); 0 or absent when unknown. */
  cooldownFrames?: number;
}

/** The toast text for an `EV.ITEM_REFUSED` detail; null when it is silent or unknown. */
export function itemRefusalText(detail: number, ctx: ItemRefusalContext = {}): string | null {
  const name = ITEM_REFUSAL_NAMES[detail];
  if (!name) return null;
  if (ctx.belt && name === 'WRONG_SLOT') return BELT_WRONG_SLOT_TEXT;
  if (ctx.belt && name === 'EMPTY') return DROP_TEXT.EMPTY;
  if (ctx.belt && name === 'BUSY') {
    // The sim refuses a belt use on the utility cooldown as BUSY; on a belt tile that is a wait, not a seam someone tears.
    const frames = ctx.cooldownFrames ?? 0;
    return frames > 0 && ctx.item ? cooldownReasonText(ctx.item, frames) : BELT_NOT_READY_TEXT;
  }
  const text = ITEM_REFUSAL_TEXT[name];
  if (text === SILENT) return null;
  return text.replace('{Class}', ctx.className ?? 'This class');
}

/** The toast text for an `EV.COMMAND_DROPPED` detail; null for details the client does not present (EXPIRED, SUPERSEDED, FULL). */
export function dropText(detail: number): string | null {
  const name = (Object.keys(DROP_DETAIL) as DropDetailName[]).find((n) => DROP_DETAIL[n] === detail);
  if (!name || !(PRESENTED_DROP_DETAILS as readonly string[]).includes(name)) return null;
  const text = DROP_TEXT[name as keyof typeof DROP_TEXT];
  return text === SILENT ? null : text;
}

/** "Whirling Blade ready in 4.2 s"; `frames` is `EV.COOLDOWN_BLOCKED`'s value (frames left). */
export function cooldownReasonText(skill: string, frames: number): string {
  return `${skill} ready in ${(Math.max(0, frames) / TICKS_PER_SECOND).toFixed(1)} s`;
}
