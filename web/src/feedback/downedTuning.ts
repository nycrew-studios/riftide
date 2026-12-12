// Downed and revive numbers the client presents, read from the poses bundle the sim also reads: balance.json `down`
// (revive_ticks, execute_ticks) and raid.json `down` (revive_reach_m, crawl_speed_mps). Nothing here copies a gameplay value, and a
// missing key throws rather than falling back to a number.

export interface DownedTuning {
  /** The revive channel in ticks (balance.json down.revive_ticks). */
  reviveChannelTicks: number;
  /** How close a standing player must be to revive a downed one, in metres (raid.json down.revive_reach_m). */
  reviveReachM: number;
  /** The crawl speed the Down_Crawl cadence is matched to, in metres a second (raid.json down.crawl_speed_mps). */
  crawlSpeedMps: number;
  /** The execute finisher's channel in ticks (SPEC-0001 AC-7; balance.json down.execute_ticks). */
  executeChannelTicks: number;
}

/**
 * The item a stranger must carry before they can revive a downed player (SPEC-0001 §3.2). None is named yet, so
 * strangers cannot be revived from the client. The sim still accepts a stranger's revive action; gating that is a
 * sim rule change, not presentation.
 */
export const STRANGER_REVIVE_ITEM: string | null = null;

function parseBundleDoc(raw: unknown, name: string): Record<string, unknown> {
  const doc = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined;
  if (!doc || typeof doc !== 'object') throw new Error(`poses bundle: ${name} is missing`);
  return doc;
}

function positive(block: Record<string, unknown>, where: string, key: string): number {
  const v = block[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    throw new Error(`poses bundle: ${where}.${key} must be a positive number`);
  }
  return v;
}

/** Parses the downed tuning out of the poses bundle JSON (the same text sim.init receives). */
export function parseDownedTuning(bundleJson: string): DownedTuning {
  const bundle = JSON.parse(bundleJson) as Record<string, unknown>;
  // balance.json keeps its raid keys flat (the sim's schema): "down.revive_ticks" sits in the raid section.
  const balanceRaid = parseBundleDoc(parseBundleDoc(bundle.balance, 'balance').raid, 'balance.raid');
  // raid.json nests the downed block: { "down": { "revive_reach_m", "crawl_speed_mps" } }.
  const raidDown = parseBundleDoc(parseBundleDoc(bundle.raid, 'raid').down, 'raid.down');
  return {
    reviveChannelTicks: positive(balanceRaid, 'balance.raid', 'down.revive_ticks'),
    reviveReachM: positive(raidDown, 'raid.down', 'revive_reach_m'),
    crawlSpeedMps: positive(raidDown, 'raid.down', 'crawl_speed_mps'),
    executeChannelTicks: positive(balanceRaid, 'balance.raid', 'down.execute_ticks'),
  };
}

/** Whether a stranger can be revived by a player carrying these items. */
export function strangerReviveAllowed(carriedItemNames: ReadonlyArray<string>): boolean {
  return STRANGER_REVIVE_ITEM !== null && carriedItemNames.includes(STRANGER_REVIVE_ITEM);
}
