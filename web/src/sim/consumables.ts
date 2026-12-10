import type { HeroInventoryInfo } from './types';

export const CONSUMABLE_BELT_SIZE = 5;

export interface ConsumableSlot {
  /** 0-based index (hotkey 1..5). */
  slotIndex: number;
  hotkey: string;
  itemName: string;
  label: string;
  shortLabel: string;
  count: number;
  kind: 'tonic' | 'consumable' | 'empty';
}

function isConsumableItem(kind: string, name: string): boolean {
  const k = kind.toLowerCase();
  const n = name.toLowerCase();
  return (
    k === 'potion' ||
    k === 'consumable' ||
    n.includes('potion') ||
    n.includes('tonic') ||
    n.includes('elixir') ||
    n.includes('bandage') ||
    n.includes('salve') ||
    n.includes('flask')
  );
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
 * Builds the 5-slot consumable belt (hotkeys 1–5) from combat_core HeroInventoryInfo.
 * Slot 1 always prioritizes Healing Potions / Tonics so pressing `1` heals immediately,
 * while Slots 2–5 populate with any additional unique consumables carried in the pack.
 */
export function buildConsumableBelt(inv: HeroInventoryInfo | null): ConsumableSlot[] {
  const grouped = new Map<
    string,
    { itemName: string; label: string; count: number; isTonic: boolean }
  >();

  if (inv) {
    const carried = [...Object.values(inv.wornItems ?? {}), ...inv.bag];
    for (const item of carried) {
      if (!item || item.count <= 0) continue;
      if (!isConsumableItem(item.kind, item.name)) continue;
      const isTonic =
        item.kind.toLowerCase() === 'potion' ||
        item.name.toLowerCase().includes('healing') ||
        item.name.toLowerCase().includes('tonic');
      const existing = grouped.get(item.name);
      if (existing) {
        existing.count += item.count;
      } else {
        grouped.set(item.name, {
          itemName: item.name,
          label: item.displayName || item.name,
          count: item.count,
          isTonic,
        });
      }
    }

    // Ensure starter / tracked potions always match inv.potions (covers worn belt + bag)
    const potionCount = Math.max(0, inv.potions ?? 0);
    const tonicEntry = [...grouped.values()].find((g) => g.isTonic);
    if (potionCount > 0) {
      if (tonicEntry) {
        tonicEntry.count = Math.max(tonicEntry.count, potionCount);
      } else {
        grouped.set('healing_potion', {
          itemName: 'healing_potion',
          label: 'Healing Potion',
          count: potionCount,
          isTonic: true,
        });
      }
    }
  }

  const ordered = [...grouped.values()].sort((a, b) => {
    if (a.isTonic !== b.isTonic) return a.isTonic ? -1 : 1;
    return b.count - a.count;
  });

  const slots: ConsumableSlot[] = [];
  for (let i = 0; i < CONSUMABLE_BELT_SIZE; i++) {
    const entry = ordered[i];
    if (entry && entry.count > 0) {
      slots.push({
        slotIndex: i,
        hotkey: String(i + 1),
        itemName: entry.itemName,
        label: entry.label,
        shortLabel: toShortLabel(entry.label),
        count: entry.count,
        kind: entry.isTonic ? 'tonic' : 'consumable',
      });
    } else {
      slots.push({
        slotIndex: i,
        hotkey: String(i + 1),
        itemName: '',
        label: i === 0 ? 'Potion (Empty)' : 'Empty Slot',
        shortLabel: '—',
        count: 0,
        kind: 'empty',
      });
    }
  }
  return slots;
}
