// Mirrors of combat_core/include/combat/events.h's refusal enums (SPEC-0017 §4). The sim decides every refusal; the
// client only maps these codes to text (web/src/ui/hud/refusalReasons.ts, the UI slice). Names are events.h's without
// the REFUSE_ / DROP_ prefix, in enum order, so a name's index is its code. Append only, as events.h does.

/** EV.ITEM_REFUSED's detail (events.h ItemRefusal). */
export const ITEM_REFUSAL_NAMES = [
  'REACH',
  'FULL',
  'EMPTY',
  'WRONG_SLOT',
  'DEAD',
  'OVER',
  'EARLY',
  'BUSY',
  'SHUT',
  'DOWNED',
  'NOT_DOWN',
  'UNREVEALED',
  'LOCKED',
  'KEY',
  'OPEN',
  'ONE_SIGIL',
  'STACK',
  'WRONG_CLASS',
  'SAFE_SLOT',
  'SQUADMATE', // SPEC-0001 AC-7: execute on a squadmate
  'FULL_HEALTH', // SPEC-0017: a utility-slot potion at full health (was BUSY)
  'NO_REVIVE_ITEM', // SPEC-0003: a stranger revive without a healing stone carried
] as const;

export type ItemRefusalName = (typeof ITEM_REFUSAL_NAMES)[number];

/** Name -> code, e.g. ITEM_REFUSAL.FULL_HEALTH === 20. */
export const ITEM_REFUSAL = Object.fromEntries(ITEM_REFUSAL_NAMES.map((n, i) => [n, i])) as {
  readonly [K in ItemRefusalName]: number;
};

/** EV.COMMAND_DROPPED's detail (events.h DropDetail). */
export const DROP_DETAIL_NAMES = [
  'EXPIRED',
  'SUPERSEDED',
  'EMPTY',
  'FULL',
  'DOWNED',
  'FULL_HEALTH',
  'BUSY', // SPEC-0017: a belt heal pressed while the drink runs
] as const;

export type DropDetailName = (typeof DROP_DETAIL_NAMES)[number];

/** Name -> code, e.g. DROP_DETAIL.BUSY === 6. */
export const DROP_DETAIL = Object.fromEntries(DROP_DETAIL_NAMES.map((n, i) => [n, i])) as {
  readonly [K in DropDetailName]: number;
};

/** The DropDetail values the client presents (SPEC-0017 §4 item 3); the others stay silent. */
export const PRESENTED_DROP_DETAILS: readonly DropDetailName[] = ['EMPTY', 'FULL_HEALTH', 'DOWNED', 'BUSY'];
