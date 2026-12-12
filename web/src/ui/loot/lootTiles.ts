/**
 * Shared pieces of the raid loot panels (SPEC-0018): DOM helpers, the slot-name table, the sim item → tile mapping,
 * the Safe Pocket drag *preview*, and the container summary. Presentation only: no rule here decides a move.
 */
import { isSafePocketAllowedKind, RARITY_TIERS, type CanonicalRarityId } from '../../shared/phase1Contract';
import type { ItemLedgerHost } from '../itemTooltip';
import type { MetaCatalog, ServerClassId, WornSlotName } from '../../meta/types';
import { WORN_SLOT, type HeroInventoryInfo, type ItemSlotInfo } from '../../sim/types';
import { resolveCanonicalRarityId, type GridTileData } from '../itemSlot';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function fmtKg(grams: number): string {
  return `${(grams / 1000).toFixed(1)} kg`;
}

export const fmtGold = (n: number): string => `${Math.round(n).toLocaleString('en-US')} g`;

export const WORN_SLOT_BY_NAME: Record<string, number> = {
  weapon: WORN_SLOT.WEAPON,
  head: WORN_SLOT.HEAD,
  body: WORN_SLOT.BODY,
  shield: WORN_SLOT.SHIELD,
  legs: WORN_SLOT.LEGS,
  hands: WORN_SLOT.HANDS,
  feet: WORN_SLOT.FEET,
  back: WORN_SLOT.BACK,
  necklace: 8,
  ring: 9,
  ring_2: 10,
  utility_1: WORN_SLOT.UTILITY_1,
  utility_2: WORN_SLOT.UTILITY_2,
  utility_3: WORN_SLOT.UTILITY_3,
  utility_4: WORN_SLOT.UTILITY_4,
};

/** What the panels read from the HUD: one object, so the coffer and the satchel build tiles the same way. */
export interface TileCtx {
  catalog: MetaCatalog | null;
  classId: ServerClassId;
  inv: HeroInventoryInfo | null;
  selectedLoc: string | null;
}

export interface TileOpts {
  safePocket?: boolean;
  scanning?: boolean;
  hint?: string;
}

export function itemSlotToTile(ctx: TileCtx, loc: string, item: ItemSlotInfo, opts: TileOpts = {}): GridTileData {
  const def = ctx.catalog?.items.get(item.name);
  const wornSlotName = item.wornSlot as WornSlotName;
  const wornId = wornSlotName && ctx.inv?.worn[wornSlotName];
  const compareDef = wornId && wornId !== item.name ? ctx.catalog?.items.get(wornId) : undefined;
  return {
    loc,
    empty: false,
    itemId: item.name,
    name: item.name === 'bell_sigil_castle' ? 'Castle sigil · Grand Hall' : item.displayName,
    kind: def?.kind ?? item.kind,
    slot: def?.slot ?? item.wornSlot,
    rarity: def?.rarity ?? (item.tier >= 3 ? 'rare' : 'common'),
    tier: item.tier,
    value: item.value,
    count: item.count,
    maxStack: item.maxStack ?? def?.stack ?? 1,
    massG: item.massG ?? def?.massG ?? 500,
    // GDD §5.2: the Extracted seal only after extracting alive. A found item reads "Found in raid".
    fir: item.extracted,
    foundInRaid: item.foundInRaid && !item.extracted,
    dur: item.maxLives ? [item.livesRemaining ?? item.maxLives, item.maxLives] : undefined,
    perks: item.perks,
    mythicPassiveId: item.mythicPassiveId,
    def,
    compareDef,
    revealed: item.revealed,
    scanning: opts.scanning,
    safePocket: opts.safePocket,
    selected: ctx.selectedLoc === loc,
    hint: opts.hint,
    activeClassId: ctx.classId,
  };
}

/** The ledger host the panels need: hover / focus show, a click pins, a touch long-press opens the sheet. */
export interface LootLedger extends ItemLedgerHost {
  /** Keep the ledger on screen after the pointer leaves (a click on an item). */
  pin(): void;
  unpin(): void;
}

/** Everything the satchel and the coffer call back into the facade for. */
export interface PanelHandlers {
  tooltip: LootLedger;
  selected: () => string | null;
  /** Select (or clear, `null`) a slot. The panels update the outline in place: no rebuild, so a pinned ledger stays. */
  select: (loc: string | null) => void;
  drop: (fromLoc: string, toLoc: string) => void;
  /** Drag preview only. The client never blocks the move (SPEC-0018 AC-4). */
  canDrop: (fromLoc: string, toLoc: string) => boolean;
  split: (bagSlot: number, targetSlot: number, count: number) => void;
  equipBag: (bagSlot: number) => void;
  unequipWorn: (wornName: string) => void;
  dropBag: (bagSlot: number) => void;
  sortBag: () => void;
  close: () => void;
  /** Where the stack-split dialog is mounted. */
  modalHost: HTMLElement;
}

export interface SafePocketCheckResult {
  allowed: boolean;
}

/** Drag preview of the Safe Pocket rule, from the shared contract. The sim still decides; this only colours the target. */
export function checkSafePocketItem(item: { kind?: string; displayName?: string } | null | undefined): SafePocketCheckResult {
  if (!item) return { allowed: true };
  return { allowed: isSafePocketAllowedKind(item.kind ?? '') };
}

export interface ContainerScanSummary {
  totalGold: number;
  revealedCount: number;
  highestRarity: CanonicalRarityId;
  highestLabel: string;
}

export function summarizeContainerForQuickScan(slots: ItemSlotInfo[]): ContainerScanSummary {
  let totalGold = 0;
  let revealedCount = 0;
  let highestRarity: CanonicalRarityId = 1;
  for (const s of slots) {
    if (!s.revealed) continue;
    revealedCount++;
    totalGold += s.value * s.count;
    const rid = resolveCanonicalRarityId(undefined, s.tier);
    if (rid > highestRarity) highestRarity = rid;
  }
  return { totalGold, revealedCount, highestRarity, highestLabel: RARITY_TIERS[highestRarity].label };
}

/** Marks the selected slot in place (no rebuild: a pinned ledger and a running drag survive). */
export function applySelection(root: ParentNode, loc: string | null): void {
  for (const n of root.querySelectorAll<HTMLElement>('button.rc-tile[data-loc]')) {
    const on = loc !== null && n.dataset.loc === loc;
    n.classList.toggle('is-selected', on);
    if (on) n.setAttribute('aria-pressed', 'true');
    else n.removeAttribute('aria-pressed');
  }
}
