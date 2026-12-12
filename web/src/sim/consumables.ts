import { RAID_OP, RAID_PLACE, WORN_SLOT, type HeroInventoryInfo } from './types';

/** The Tactical Belt has 4 slots, as `combat_core` `kBeltSlots` (defs.h) and GDD §4.1; SPEC-0013 AC-1 pins them equal. */
export const CONSUMABLE_BELT_SIZE = 4;

export interface ConsumableSlot {
  /** 0-based index (hotkey 1..4). */
  slotIndex: number;
  hotkey: string;
  itemName: string;
  label: string;
  shortLabel: string;
  count: number;
  kind: 'tonic' | 'consumable' | 'empty';
  /** Rarity tier of the carried item (1-5) for the tile's band; absent on an empty slot. */
  tier?: number;
}

function toShortLabel(displayName: string): string {
  const lower = displayName.toLowerCase();
  if (lower.includes('healing') || lower.includes('tonic') || lower.includes('health')) {
    return 'HP Pot';
  }
  if (lower.includes('mana')) return 'MP Pot';
  if (lower.includes('bandage')) return 'Bandage';
  if (lower.includes('elixir') || lower.includes('flask')) return 'Elixir';
  const trimmed = displayName.trim();
  return trimmed.length > 8 ? `${trimmed.slice(0, 7)}…` : trimmed;
}

/**
 * The Tactical Belt, 1:1 with the sim's worn `utility_1..4` (SPEC-0013 AC-1): tile `i` shows `wornItems['utility_{i+1}']`
 * and pressing key `i + 1` uses that slot. No grouping and no reordering; bag items and `inv.potions` never show here.
 */
export function buildConsumableBelt(inv: HeroInventoryInfo | null): ConsumableSlot[] {
  const slots: ConsumableSlot[] = [];
  for (let i = 0; i < CONSUMABLE_BELT_SIZE; i++) {
    const item = inv?.wornItems?.[`utility_${i + 1}`];
    const base = { slotIndex: i, hotkey: String(i + 1) };
    if (item && item.count > 0) {
      const name = item.name.toLowerCase();
      const isTonic = item.kind.toLowerCase() === 'potion' || name.includes('healing') || name.includes('tonic');
      const label = item.displayName || item.name;
      slots.push({
        ...base,
        itemName: item.name,
        label,
        shortLabel: toShortLabel(label),
        count: item.count,
        kind: isTonic ? 'tonic' : 'consumable',
        tier: item.tier,
      });
    } else {
      slots.push({ ...base, itemName: '', label: 'Empty Slot', shortLabel: '—', count: 0, kind: 'empty' });
    }
  }
  return slots;
}

/** The raid action sender (`main.ts` `dispatchRaidAction`, local or online). */
export type RaidActionSender = (op: number, place: number, index: number, slot: number, seam: number, count?: number) => void;

let lastUsedBeltIndex = -1;

/** The belt index of the last use sent, or -1: a refusal (`EV.ITEM_REFUSED`) is pinned to that tile. */
export function lastBeltUseIndex(): number {
  return lastUsedBeltIndex;
}

/** Forgets the last use (a new raid). */
export function resetBeltUse(): void {
  lastUsedBeltIndex = -1;
}

/**
 * Uses belt slot `index` (key `index + 1` or a click): one `USE_UTILITY` on worn `utility_{index+1}`. The sim decides
 * what it does (a potion starts the drink, a gadget fires) and refuses at full HP, on cooldown, or on an empty slot
 * (`REFUSE_EMPTY`, SPEC-0017 §4): the refusal is pinned on this tile, so an empty slot is sent too.
 */
export function useBeltSlot(index: number, _inv: HeroInventoryInfo | null, send: RaidActionSender): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= CONSUMABLE_BELT_SIZE) return false;
  lastUsedBeltIndex = index;
  send(RAID_OP.USE_UTILITY, RAID_PLACE.WORN, WORN_SLOT.UTILITY_1 + index, -1, -1, 700);
  return true;
}
