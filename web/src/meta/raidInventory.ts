import type { HeroInventoryInfo, ItemSlotInfo } from '../sim/types';
import { WORN_SLOT_ORDER, type MetaItemInstance, type RaidSettlementInput } from './types';

type InventoryResult = Pick<RaidSettlementInput, 'wornAfter' | 'bagAfter' | 'localLoss' | 'haulValue'>;

function accountItem(slot: ItemSlotInfo): MetaItemInstance {
  const { count, livesRemaining, maxLives, rarity, perks, mythicPassiveId, uid } = slot;
  const extracted = slot.extracted ?? slot.foundInRaid;
  return {
    id: slot.name, count, fir: extracted, extracted, livesRemaining, maxLives, rarity, perks, mythicPassiveId,
    ...(uid ? { uid } : {}),
    dur: livesRemaining !== undefined && maxLives !== undefined ? [livesRemaining, maxLives] : undefined,
  };
}

/** SPEC-0021 AC-76/77. The home list never includes the body's contents. Keep the receipt separate. */
export function settlementInventory(
  inv: HeroInventoryInfo | null,
  outcome: RaidSettlementInput['outcome'],
  online: boolean
): InventoryResult {
  const wornAfter: InventoryResult['wornAfter'] = {};
  if (inv?.wornItems) {
    for (const slot of WORN_SLOT_ORDER) {
      const item = inv.wornItems[slot];
      if (item) wornAfter[slot] = accountItem(item);
      else if (outcome === 'extracted') wornAfter[slot] = null;
    }
  }
  const bagAfter: InventoryResult['bagAfter'] = Array.from({ length: inv?.bagSlots ?? 50 }, () => null);
  for (const item of inv?.bag ?? []) {
    if (item.slot >= 0 && item.slot < bagAfter.length) bagAfter[item.slot] = accountItem(item);
  }
  const result: InventoryResult = { wornAfter, bagAfter, haulValue: inv?.haulValue ?? 0 };
  if (!online && outcome === 'fallen' && inv?.localLoss) {
    result.localLoss = {
      dropped: inv.localLoss.dropped.map(accountItem),
      shattered: inv.localLoss.shattered,
      scrapGold: inv.scrapGold ?? 0,
    };
  }
  return result;
}
