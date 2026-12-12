/**
 * Sanctuary screen model (SPEC-0016 §3.2, AC-4). Pure: snapshot in, `ListLedgerModel` out.
 * Row state and chits come from `hideoutStationUpgradeCost()` and `HIDEOUT_MAX_TIER`; the verb maps to the backend.
 */
import {
  apothecaryDiscountBps,
  armoryBenchDiscountBps,
  armoryBenchScrapBps,
  HIDEOUT_MAX_TIER,
  hideoutStationUpgradeCost,
  scoutMissionRewards,
  stashCapacityFor,
  tradePostRulesForTier,
  wardShrineDeathXpPermille,
  wardShrineSafePocketSlots,
} from '../../../meta/rules';
import {
  HIDEOUT_STATION_ORDER,
  type HideoutStationId,
  type MetaBackend,
  type MetaCatalog,
  type MetaSnapshot,
} from '../../../meta/types';
import {
  goldChit,
  type ActionOutcome,
  type ChitSpec,
  type ListLedgerModel,
  type ListRowSpec,
  type RowState,
} from '../../riftcut/listLedgerModel';

export type SanctuaryTabId = 'stations' | 'scavengers';

export type SanctuaryAction =
  | { kind: 'upgrade'; stationId: HideoutStationId }
  | { kind: 'dispatch'; hours: 2 | 8 }
  | { kind: 'claim' };

const STATION_META: Record<HideoutStationId, { name: string; art: string; flavour: string }> = {
  vault: { name: 'The Vault', art: 'crate', flavour: 'The Charter Warden counts every shelf twice and trusts neither count.' },
  ward_shrine: { name: 'Ward Shrine', art: 'seal', flavour: 'What the shrine keeps, the Market will not buy.' },
  armory_bench: { name: 'Armory Bench', art: 'shield', flavour: 'The Foundry Smith pays in coin for what the Rift left in pieces.' },
  trade_post: { name: 'Trade Post', art: 'necklace', flavour: 'The Broker keeps two ledgers. You will only ever see the first.' },
  apothecary: { name: 'Apothecary', art: 'potion', flavour: 'The Rift Scholar labels every vial. Most labels are true.' },
  scout_roost: { name: 'Scout Roost', art: 'quiver', flavour: 'Somebody has to walk the rim while you sleep.' },
};

const ROMAN = ['0', 'I', 'II', 'III', 'IV'];
const roman = (n: number): string => ROMAN[Math.max(0, Math.min(ROMAN.length - 1, n))];

export function stationTier(snap: MetaSnapshot, id: HideoutStationId): number {
  return Math.max(1, Math.min(HIDEOUT_MAX_TIER, snap.save.hideoutStations?.[id] ?? 1));
}

/** What a station gives at a tier (GDD §6.2). Numbers come from the meta rules, never from the UI. */
export function stationBenefit(id: HideoutStationId, tier: number, catalog: MetaCatalog, stashUpgrades: number): string {
  switch (id) {
    case 'vault':
      return `Shared Vault holds ${stashCapacityFor(catalog, stashUpgrades, tier)} slots, shared by every hero.`;
    case 'ward_shrine':
      return `Safe Pocket · ${wardShrineSafePocketSlots(tier)} of 3 slots open in the hub. Only slot 1 protects items in raids. You keep ${wardShrineDeathXpPermille(catalog.progression, tier) / 10}% of earned XP on death.`;
    case 'armory_bench':
      return `Scrap returns ${Math.round(armoryBenchScrapBps(tier) / 100)}% gold. Weapon requisitions cost ${Math.round(armoryBenchDiscountBps(tier) / 100)}% less.`;
    case 'trade_post': {
      const tp = tradePostRulesForTier(catalog, tier);
      return `${tp.listingSlots} Market listings at once. Sale tax ${Math.round(tp.taxBps / 100)}%.`;
    }
    case 'apothecary':
      return `Potions, Vision Flares and Smoke Vials cost ${Math.round(apothecaryDiscountBps(tier) / 100)}% less.`;
    case 'scout_roost':
      return `2 h · ${scoutReturns(2, tier, catalog)}. 8 h · ${scoutReturns(8, tier, catalog)}.`;
  }
}

export function stationRowState(tier: number, gold: number, cost: number): RowState {
  if (tier >= HIDEOUT_MAX_TIER) return 'maxed';
  return gold < cost ? 'short' : 'ok';
}

/** The next-tier line. Vault: say so when the tier floor does not change the size (the stash starts above it today). */
function nextTierText(id: HideoutStationId, tier: number, catalog: MetaCatalog, stashUpgrades: number): string {
  const next = Math.min(HIDEOUT_MAX_TIER, tier + 1);
  const text = stationBenefit(id, next, catalog, stashUpgrades);
  if (id !== 'vault' || stashCapacityFor(catalog, stashUpgrades, next) !== stashCapacityFor(catalog, stashUpgrades, tier)) return text;
  const floor = catalog.stash.vaultTiers?.find((v) => v.tier === next)?.slots;
  return `No extra slots. The Vault keeps ${stashCapacityFor(catalog, stashUpgrades, tier)} slots.`
    + (floor === undefined ? '' : ` The tier minimum is ${floor}.`);
}

function stationRow(id: HideoutStationId, i: number, snap: MetaSnapshot, catalog: MetaCatalog): ListRowSpec<SanctuaryAction> {
  const m = STATION_META[id];
  const tier = stationTier(snap, id);
  const gold = snap.save.gold;
  const maxed = tier >= HIDEOUT_MAX_TIER;
  const cost = maxed ? 0 : hideoutStationUpgradeCost(id, tier + 1);
  const state = stationRowState(tier, gold, cost);
  const chits: ChitSpec[] = maxed ? [] : [goldChit(cost, gold)];
  const current = stationBenefit(id, tier, catalog, snap.save.stashUpgrades);
  const word = state === 'ok' ? 'ready to upgrade' : state === 'short' ? 'missing gold' : 'complete';
  return {
    id,
    state,
    title: m.name,
    meta: `Tier ${roman(tier)} of ${roman(HIDEOUT_MAX_TIER)} · ${word}`,
    tile: { art: m.art },
    aside: maxed
      ? { pips: { total: HIDEOUT_MAX_TIER, filled: tier }, label: 'Max tier' }
      : { pips: { total: HIDEOUT_MAX_TIER, filled: tier }, text: `${cost.toLocaleString('en-US')} g`, tone: state === 'short' ? 'short' : 'gold' },
    verb: maxed ? { label: 'Max tier' } : { label: `Upgrade to ${roman(tier + 1)}`, action: { kind: 'upgrade', stationId: id } },
    chits,
    ledger: {
      stamp: { art: m.art },
      kicker: `Station ${i + 1} of ${HIDEOUT_STATION_ORDER.length} · ${maxed ? `tier ${roman(tier)} (max)` : `tier ${roman(tier)} → ${roman(tier + 1)}`}`,
      title: m.name,
      // SPEC-0021 AC-23. Put the effect of the purchase before any scrollable facts.
      body: maxed ? current : `Tier ${roman(tier + 1)} · ${nextTierText(id, tier, catalog, snap.save.stashUpgrades)}`,
      facts: [
        ['Now', maxed ? 'This station is at its top tier.' : `Tier ${roman(tier)} · ${current}`],
        ['Cost', maxed ? 'None' : `${cost.toLocaleString('en-US')} gold`],
        ['Kept', 'Station tiers stay through every Rift Cycle.'],
      ],
      flavour: m.flavour,
    },
  };
}

/** What a Scout Roost run returns, from the same `scoutMissionRewards` the claim uses. */
function scoutReturns(hours: 2 | 8, tier: number, catalog: MetaCatalog): string {
  return scoutMissionRewards(hours, tier)
    .map((r) => `${r.count}× ${catalog.items.get(r.itemId)?.name ?? r.itemId}`)
    .join(', ');
}

export function formatTimeLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 60_000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

function scavengerRows(snap: MetaSnapshot, catalog: MetaCatalog, now: number): ListRowSpec<SanctuaryAction>[] {
  const tier = stationTier(snap, 'scout_roost');
  const art = STATION_META.scout_roost.art;
  const run = snap.save.scoutDispatch;
  if (run?.active) {
    const left = run.completesAtMs - now;
    const ready = left <= 0;
    return [
      {
        id: 'mission',
        state: ready ? 'ok' : 'short',
        title: `Scouts out · ${run.durationHours} h`,
        meta: ready ? 'Back at the Roost · ready to claim' : `Returns in ${formatTimeLeft(left)}`,
        tile: { art },
        aside: { label: ready ? 'Ready' : formatTimeLeft(left), tone: ready ? 'ok' : 'muted' },
        verb: { label: 'Claim', action: { kind: 'claim' } },
        chits: [{ id: 'time', name: 'Time left', icon: 'time', need: ready ? 'Now' : formatTimeLeft(left), short: !ready, note: ready ? 'ready' : 'not back yet' }],
        ledger: {
          stamp: { art },
          kicker: 'Scout Roost · mission running',
          title: `${run.durationHours} h run`,
          body: 'The scavengers are out on the rim. Claim the haul when they return.',
          facts: [['Returns', scoutReturns(run.durationHours, tier, catalog)], ['Market', 'These items are not Market-listable.']],
          flavour: STATION_META.scout_roost.flavour,
        },
      },
    ];
  }
  return ([2, 8] as const).map((hours) => ({
    id: `dispatch-${hours}`,
    state: 'ok' as const,
    title: `Dispatch · ${hours} h run`,
    meta: hours === 2 ? 'Short run · smoke vials' : 'Long run · potions and flares',
    tile: { art },
    aside: { label: `${hours} h`, tone: 'ok' as const },
    verb: { label: 'Dispatch', action: { kind: 'dispatch' as const, hours } },
    chits: [],
    ledger: {
      stamp: { art },
      kicker: `Scout Roost · tier ${roman(tier)}`,
      title: `${hours} h run`,
      body: 'Send the scavengers out in real time. They come back on their own, and you claim the haul here.',
      facts: [['Returns', scoutReturns(hours, tier, catalog)], ['Cost', 'None'], ['Market', 'These items are not Market-listable.']],
      flavour: STATION_META.scout_roost.flavour,
    },
  }));
}

export function buildSanctuaryModel(
  snap: MetaSnapshot,
  catalog: MetaCatalog,
  tab: SanctuaryTabId = 'stations',
  now: number = Date.now()
): ListLedgerModel<SanctuaryAction> {
  const scavengers = tab === 'scavengers';
  return {
    screen: 'sanctuary',
    banner: { title: 'Sanctuary', sub: 'Six stations · kept through every Rift Cycle' },
    tabs: [
      { id: 'stations', label: 'Stations', count: HIDEOUT_STATION_ORDER.length },
      { id: 'scavengers', label: 'Scavengers', count: snap.save.scoutDispatch?.active ? 1 : 0 },
    ],
    activeTab: tab,
    purse: { label: 'Gold', value: snap.save.gold },
    listLabel: scavengers ? 'Scout Roost runs' : 'Sanctuary stations',
    rows: scavengers
      ? scavengerRows(snap, catalog, now)
      : HIDEOUT_STATION_ORDER.map((id, i) => stationRow(id, i, snap, catalog)),
    costsLabel: scavengers ? 'Time' : 'Upgrade cost',
    backLabel: 'Back to Dive',
  };
}

/** Enter on a Sanctuary row: the backend decides. */
export function runSanctuaryAction(backend: MetaBackend, action: SanctuaryAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  switch (action.kind) {
    case 'upgrade':
      return backend.upgradeHideoutStation(action.stationId);
    case 'dispatch':
      return backend.dispatchScoutMission(action.hours);
    case 'claim':
      return backend.claimScoutMission();
  }
}
