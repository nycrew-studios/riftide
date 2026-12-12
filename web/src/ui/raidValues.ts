import type { HeroInventoryInfo, SimEvent } from '../sim/types';
import type { MetaItemInstance, ItemDef } from '../meta/types';
import { isItemExtracted, itemLivesOf } from '../meta/rules';

/** A shared exit can extract several heroes. Only the opener gets task credit. */
export function openedByHero(event: Pick<SimEvent, 'actor'>, hero: number): boolean {
  return hero >= 0 && event.actor === hero;
}

/** Item estimates, never a change to the wallet. Found items can be in either location. */
export function raidValues(inventory: HeroInventoryInfo | null) {
  let pack = 0, equipped = 0, found = 0;
  for (const item of inventory?.bag ?? []) {
    const value = item.value * item.count;
    pack += value;
    if (item.foundInRaid) found += value;
  }
  for (const item of Object.values(inventory?.wornItems ?? {})) {
    const value = item.value * item.count;
    equipped += value;
    if (item.foundInRaid) found += value;
  }
  return { pack, equipped, found };
}

/** Only describes the item. Listing still requires the correct account and storage location. */
export function returnLabel(item: MetaItemInstance, def?: ItemDef): string {
  if (!isItemExtracted(item)) return 'Kept';
  const durable = def?.kind === 'weapon' || def?.kind === 'armour';
  return def?.marketable && def.value > 0 && (!durable || itemLivesOf(item, def).livesRemaining > 0)
    ? 'Extracted · Market item'
    : 'Extracted · No resale';
}
