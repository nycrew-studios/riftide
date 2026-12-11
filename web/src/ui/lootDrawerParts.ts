import { isSafePocketAllowedKind, RARITY_TIERS, type CanonicalRarityId } from '../shared/phase1Contract';
import type { ItemSlotInfo } from '../sim/types';
import { resolveCanonicalRarityId } from './itemSlot';

export interface SafePocketCheckResult {
  allowed: boolean;
  reason?: string;
}

export function checkSafePocketItem(
  item: { kind?: string; name?: string; displayName?: string } | null | undefined
): SafePocketCheckResult {
  if (!item) return { allowed: true };
  const kind = item.kind ?? '';
  if (!isSafePocketAllowedKind(kind)) {
    const label = item.displayName || item.name || 'Item';
    return {
      allowed: false,
      reason: `SAFE POCKET REJECTED: ${label} (${kind.toUpperCase()}) — Weapons & Armor cannot be pocketed.`,
    };
  }
  return { allowed: true };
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
  return {
    totalGold,
    revealedCount,
    highestRarity,
    highestLabel: RARITY_TIERS[highestRarity].label,
  };
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function fmtKg(grams: number): string {
  return `${(grams / 1000).toFixed(1)}kg`;
}

/** The "Searching…" bar of a container pane. Built once per rebuild, then updated in place (no rebuild per tick). */
export function buildScanBar(progress: number): HTMLElement {
  const bar = el('div', 'scan-progress-wrap');
  bar.innerHTML = `
    <div class="scan-progress-lbl"><span>Searching…</span><span class="scan-progress-pct"></span></div>
    <div class="scan-progress-track"><div class="scan-progress-fill"></div></div>
  `;
  updateScanBar(bar, progress);
  return bar;
}

/** Sets width and text only: the tiles, the hovered ledger and the reveal pulses stay untouched. */
export function updateScanBar(root: ParentNode, progress: number): void {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  const fill = root.querySelector<HTMLElement>('.scan-progress-fill');
  const label = root.querySelector<HTMLElement>('.scan-progress-pct');
  if (fill) fill.style.width = `${pct}%`;
  if (label) label.textContent = `${pct}%`;
}
