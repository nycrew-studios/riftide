import { levelFromXp } from './rules';
import { parseServerItem } from './onlineBackend';
import { WORN_SLOT_ORDER, type MetaCatalog, type MetaItemInstance, type RaidSettlementReport } from './types';

type ReturnedItems = Pick<RaidSettlementReport,
  'outcome' | 'itemValues' | 'goldValueKept' | 'keptItems' | 'safePocketItems'> &
  Partial<Pick<RaidSettlementReport, 'serverResult' | 'xpBefore' | 'xpAfter' | 'xpEarned' |
    'levelBefore' | 'levelAfter' | 'skillPointsGained'>>;

/** Global markers go to unresolved players. Personal results always have a separate outcome. */
export function isRaidEnd(result: Record<string, unknown>): boolean {
  return !('actor' in result || 'outcome' in result) &&
    (Number.isInteger(result.crashed) || (Number.isInteger(result.ticks) && 'recording' in result));
}

/** A saved login summary has account destinations, not the actor and slots of a live result. */
export function recoveredAfterDisconnect(result: Record<string, unknown>, inRaid: boolean): boolean {
  return !inRaid && !('actor' in result) && Number.isInteger(result.raid_id) &&
    Array.isArray(result.items) && Array.isArray(result.home) &&
    (result.outcome === 'extracted' || result.outcome === 'died' || result.outcome === 'timed_out');
}

/** Only the lobby adds these four fields after a successful account write. */
function confirmedXp(raw: unknown, catalog: MetaCatalog) {
  if (!raw || typeof raw !== 'object') return {};
  const { gained, total, level_before: before, level } = raw as Record<string, unknown>;
  const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (!whole(gained) || !whole(total) || !whole(before) || !whole(level) ||
      total < gained || before !== levelFromXp(total - gained, catalog.progression) ||
      level !== levelFromXp(total, catalog.progression)) return {};
  return {
    serverResult: 'confirmed' as const, xpBefore: total - gained, xpAfter: total, xpEarned: gained,
    levelBefore: before, levelAfter: level,
    skillPointsGained: (level - before) * catalog.progression.pointsPerLevel,
  };
}

/**
 * #76. The lobby forwards the raid home list even if the account save fails.
 * It can arrive on either side of the last simulation snapshot. Read the list
 * as one unit. A login summary uses destination strings instead of raid slots.
 */
export function readRaidReturns(
  result: Record<string, unknown>, heroId: number, catalog: MetaCatalog
): ReturnedItems | null {
  const extracted = result.outcome === 'extracted';
  if (!extracted && result.outcome !== 'died' && result.outcome !== 'timed_out') return null;
  if (heroId < 0 || result.actor !== heroId || !Array.isArray(result.home)) return null;

  const equippedSlots = WORN_SLOT_ORDER.length;
  const slots = new Set<number>();
  const values = { pack: 0, equipped: 0, found: 0 };
  const returned: MetaItemInstance[] = [];
  for (const row of result.home) {
    if (!row || typeof row !== 'object') return null;
    const { slot, item, count = 1 } = row;
    if (!Number.isInteger(slot) || slot < 0 || slot >= equippedSlots + catalog.bagSlots || slots.has(slot)) return null;
    if (!Number.isSafeInteger(count) || count < 1 || typeof item !== 'string') return null;
    const def = catalog.items.get(item);
    if (!def) return null;
    slots.add(slot);
    // The wire omits false extraction flags. A find and a resale mark are distinct.
    const instance = parseServerItem({
      ...row, id: item, fir: row.found_in_raid === true, extracted: row.extracted === true,
    });
    if (!instance) return null;
    const value = def.value * instance.count;
    if (slot < equippedSlots) values.equipped += value;
    else values.pack += value;
    if (row.found_in_raid === true) values.found += value;
    returned.push(instance);
  }
  return {
    serverResult: 'unconfirmed',
    ...confirmedXp(result.xp, catalog),
    outcome: extracted ? 'extracted' : 'fallen',
    keptItems: extracted ? returned : [],
    safePocketItems: extracted ? [] : returned,
    goldValueKept: values.pack,
    itemValues: values,
  };
}

/** Replace presentation fields only. Never replay rewards or write the account on a late message. */
export function withRaidReturns(report: RaidSettlementReport, items: ReturnedItems | null): RaidSettlementReport {
  return items?.outcome === report.outcome ? { ...report, ...items } : report;
}
