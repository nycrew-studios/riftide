/**
 * Item row helpers shared by the Merchants, Market and Contracts models (SPEC-0016). Pure: no DOM.
 * Every number comes from the catalog or the meta rules; nothing is priced here.
 */
import { classifyItemEquippability } from '../../../meta/rules';
import type { ItemDef, MetaCatalog, MetaItemInstance, ServerClassId } from '../../../meta/types';
import { itemArtKey } from '../../art';
import type { LedgerSpec, TileSpec } from '../../riftcut/listLedgerModel';

const TIER_NAME = ['', 'Common', 'Uncommon', 'Magic', 'Rare', 'Mythic'];
export const tierName = (def: Pick<ItemDef, 'tier'>): string => TIER_NAME[Math.max(1, Math.min(5, def.tier || 1))];

/** The plate tile of an item row: the host draws it with the SPEC-0012 item slot. */
export function itemTile(def: ItemDef, inst?: Pick<MetaItemInstance, 'count' | 'fir' | 'extracted' | 'dur'>): TileSpec {
  return {
    itemId: def.id,
    art: itemArtKey(def),
    tier: Math.max(1, Math.min(5, def.tier || 1)),
    count: inst?.count,
    fir: inst?.extracted ?? inst?.fir,
    dur: inst?.dur,
    badge: null,
  };
}

/** "Fits the Ranger" / "Not for the Ranger": the rules helper's wording, as a short line. */
export function fitText(def: ItemDef, classId: ServerClassId): string {
  return classifyItemEquippability({ kind: def.kind, slot: def.slot, ownerClass: def.ownerClass, armorClass: def.armorClass }, classId).detailText;
}

export function itemKicker(def: ItemDef, where: string): string {
  return `${where} · T${def.tier || 1} ${tierName(def)} · ${def.kind}`;
}

/** The paper ledger of an item: art stamp, the catalog text, then the facts the caller adds. */
export function itemLedger(
  catalog: MetaCatalog,
  itemId: string,
  classId: ServerClassId,
  where: string,
  facts: Array<[string, string]>,
  body?: string
): LedgerSpec {
  const def = catalog.items.get(itemId);
  if (!def) return { stamp: {}, kicker: where, title: itemId, body, facts };
  return {
    stamp: { art: itemArtKey(def) },
    kicker: itemKicker(def, where),
    title: def.name,
    body: body ?? (def.text || undefined),
    facts: [['Fit', fitText(def, classId)], ...facts],
  };
}

export const roman = (n: number): string => ['0', 'I', 'II', 'III', 'IV'][Math.max(0, Math.min(4, n))];
