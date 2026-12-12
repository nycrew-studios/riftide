/**
 * Merchant rules the UI and the local backend share (GDD §8.1). Pure: no DOM, no state.
 * The Merchants screen shows these numbers and never computes one itself (AGENTS.md principle 1).
 */
import { quoteVendorItem, stashCapacityFor } from './rules';
import type { MetaCatalog, MetaItemInstance, MetaSaveState } from './types';

/** What a vendor pays for a whole stack: the per-unit quote times the count. */
export function quoteSellStack(
  catalog: MetaCatalog,
  save: MetaSaveState,
  vendorId: string,
  inst: Pick<MetaItemInstance, 'id' | 'count'>
): { canSell: boolean; unit: number; payout: number } {
  const q = quoteVendorItem(catalog, save, vendorId, inst.id);
  return { canSell: q.canSell, unit: q.sell, payout: q.sell * inst.count };
}

/** How many of `itemId` sit in the open Vault slots. Slots past the Vault capacity do not count (barter takes only from open slots). */
export function stashCountOf(catalog: MetaCatalog, save: MetaSaveState, itemId: string): number {
  const cap = stashCapacityFor(catalog, save.stashUpgrades, save.hideoutStations?.vault ?? 1);
  let n = 0;
  for (let i = 0; i < cap; i++) {
    const it = save.stash[i];
    if (it && it.id === itemId) n += it.count;
  }
  return n;
}
