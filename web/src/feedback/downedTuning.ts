// Downed and revive numbers the client presents, read from the poses bundle the sim also reads: balance.json `down`
// (revive_ticks, execute_ticks) and raid.json `down` (revive_reach_m, crawl_speed_mps, stranger_revive_item). Nothing
// here copies a gameplay value, and a missing key throws rather than falling back to a number.

export interface DownedTuning {
  /** The normal revive channel in ticks (balance.json down.revive_ticks). A channel's own length is EV_REVIVE's value
   *  (SPEC-0003: a healing stone shortens a squadmate's). */
  reviveChannelTicks: number;
  /** How close a standing player must be to revive a downed one, in metres (raid.json down.revive_reach_m). */
  reviveReachM: number;
  /** The crawl speed the Down_Crawl cadence is matched to, in metres a second (raid.json down.crawl_speed_mps). */
  crawlSpeedMps: number;
  /** The execute finisher's channel in ticks (SPEC-0001 AC-7; balance.json down.execute_ticks). */
  executeChannelTicks: number;
  /** SPEC-0003: the item id a stranger revive needs carried (raid.json down.stranger_revive_item); null = no gate. */
  strangerReviveItem: string | null;
}

function parseBundleDoc(raw: unknown, name: string): Record<string, unknown> {
  const doc = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined;
  if (!doc || typeof doc !== 'object') throw new Error(`poses bundle: ${name} is missing`);
  return doc;
}

function itemOrNull(block: Record<string, unknown>, where: string, key: string): string | null {
  const v = block[key];
  if (v !== null && (typeof v !== 'string' || v === '')) {
    throw new Error(`poses bundle: ${where}.${key} must be an item id or null`);
  }
  return v;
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
  // raid.json nests the downed block: { "down": { "revive_reach_m", "crawl_speed_mps", "stranger_revive_item" } }.
  const raidDown = parseBundleDoc(parseBundleDoc(bundle.raid, 'raid').down, 'raid.down');
  return {
    reviveChannelTicks: positive(balanceRaid, 'balance.raid', 'down.revive_ticks'),
    reviveReachM: positive(raidDown, 'raid.down', 'revive_reach_m'),
    crawlSpeedMps: positive(raidDown, 'raid.down', 'crawl_speed_mps'),
    executeChannelTicks: positive(balanceRaid, 'balance.raid', 'down.execute_ticks'),
    strangerReviveItem: itemOrNull(raidDown, 'raid.down', 'stranger_revive_item'),
  };
}
