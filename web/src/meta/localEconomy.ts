import { canListItemOnMarket } from '../shared/phase1Contract';
import {
  computeScrapGold,
  computeVendorLoyalty,
  currentUtcDay,
  HIDEOUT_MAX_TIER,
  hideoutStationUpgradeCost,
  isItemExtracted,
  itemLivesOf,
  quoteVendorItem,
  scoutMissionRewards,
  stashCapacityFor,
  tradePostRulesForTier,
  tradePostTaxGold,
  wardShrineSafePocketSlots,
} from './rules';
import { quoteSellStack, stashCountOf } from './merchantRules';
import type { PersistedMetaBlob } from './localSettlement';
import type {
  ContractStateEntry,
  HideoutStationId,
  MarketMailboxEntry,
  MetaActionResult,
  MetaCatalog,
  MetaItemInstance,
  VendorTaskStateEntry,
} from './types';

export interface LocalEconomyOpsContext {
  catalog: MetaCatalog;
  state: PersistedMetaBlob;
  allocUid: () => number;
  makeItem: (id: string, count?: number, fir?: boolean) => MetaItemInstance;
  getSlot: (loc: string) => MetaItemInstance | null | undefined;
  setSlot: (loc: string, val: MetaItemInstance | null) => void;
  addItemToStash: (item: MetaItemInstance) => boolean;
  buildContractEntries: () => ContractStateEntry[];
  buildTaskEntries: () => Record<string, VendorTaskStateEntry[]>;
  ok: (msg?: string) => MetaActionResult;
  fail: (err: string) => MetaActionResult;
}

export function localBuyFromMerchant(ctx: LocalEconomyOpsContext, vendorId: string, itemId: string): MetaActionResult {
  const q = quoteVendorItem(ctx.catalog, ctx.state.save, vendorId, itemId);
  if (!q.canBuy) return ctx.fail(q.reason ?? 'Cannot buy this item.');
  if (ctx.state.save.gold < q.buy) return ctx.fail(`Not enough gold (need ${q.buy}g).`);
  const inst: MetaItemInstance = { ...ctx.makeItem(itemId, 1, false), extracted: false, origin: 'merchant' };
  if (!ctx.addItemToStash(inst)) return ctx.fail('Stash is full.');
  ctx.state.save.gold -= q.buy;
  ctx.state.save.spent[vendorId] = (ctx.state.save.spent[vendorId] ?? 0) + q.buy;
  const name = ctx.catalog.items.get(itemId)?.name ?? itemId;
  return ctx.ok(`Bought ${name} for ${q.buy}g (Merchant gear is non-Extracted).`);
}

export function localSellToMerchant(ctx: LocalEconomyOpsContext, vendorId: string, fromLoc: string): MetaActionResult {
  if (!fromLoc.startsWith('stash:') && !fromLoc.startsWith('bag:')) {
    return ctx.fail('Unequip an item before selling it.');
  }
  const inst = ctx.getSlot(fromLoc);
  if (!inst) return ctx.fail('Empty slot.');
  const { canSell, payout } = quoteSellStack(ctx.catalog, ctx.state.save, vendorId, inst);
  if (!canSell) return ctx.fail('This merchant does not buy that item.');
  ctx.setSlot(fromLoc, null);
  ctx.state.save.gold += payout;
  const name = ctx.catalog.items.get(inst.id)?.name ?? inst.id;
  return ctx.ok(`Sold ${name}${inst.count > 1 ? ` ×${inst.count}` : ''} for ${payout}g.`);
}

export function localScrapItem(ctx: LocalEconomyOpsContext, fromLoc: string): MetaActionResult {
  const inst = ctx.getSlot(fromLoc);
  if (!inst) return ctx.fail('Nothing there to scrap.');
  const res = computeScrapGold(ctx.catalog, ctx.state.save, inst);
  if (!res.canScrap) return ctx.fail('Starter and worthless items yield no Gold scrap.');
  ctx.setSlot(fromLoc, null);
  ctx.state.save.gold += res.gold;
  const name = ctx.catalog.items.get(inst.id)?.name ?? inst.id;
  return ctx.ok(`Scrapped ${name} directly into +${res.gold}g!`);
}

export function localBarterWithMerchant(ctx: LocalEconomyOpsContext, vendorId: string, barterIndex: number): MetaActionResult {
  const vendor = ctx.catalog.merchantById.get(vendorId);
  const barter = vendor?.barter[barterIndex];
  if (!vendor || !barter) return ctx.fail('Barter offer not found.');
  const loyalty = computeVendorLoyalty(ctx.catalog, ctx.state.save, vendorId);
  if (loyalty.level < barter.loyalty) return ctx.fail(`Requires Loyalty ${barter.loyalty} with ${vendor.name}.`);
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades, ctx.state.save.hideoutStations?.vault ?? 1);
  for (const req of barter.takes) {
    const have = stashCountOf(ctx.catalog, ctx.state.save, req.id);
    if (have < req.count) return ctx.fail(`Need ${req.count}× ${ctx.catalog.items.get(req.id)?.name ?? req.id} in Stash (have ${have}).`);
  }
  for (const req of barter.takes) {
    let need = req.count;
    for (let i = 0; i < cap && need > 0; i++) {
      const it = ctx.state.save.stash[i];
      if (it && it.id === req.id) {
        const take = Math.min(need, it.count);
        it.count -= take;
        need -= take;
        if (it.count <= 0) ctx.state.save.stash[i] = null;
      }
    }
  }
  const reward: MetaItemInstance = { ...ctx.makeItem(barter.gives, 1, false), extracted: false, origin: 'merchant' };
  if (!ctx.addItemToStash(reward)) return ctx.fail('Stash is full.');
  return ctx.ok(`Bartered for ${ctx.catalog.items.get(barter.gives)?.name ?? barter.gives}!`);
}

export function localRepairWithMerchant(_ctx: LocalEconomyOpsContext, _vendorId: string, _loc: string): MetaActionResult {
  return _ctx.fail('Gear uses Death-Only Lives — scrap unwanted gear directly for Gold.');
}

export function localUpgradeHideoutStation(ctx: LocalEconomyOpsContext, stationId: HideoutStationId): MetaActionResult {
  const stations = ctx.state.save.hideoutStations;
  const curTier = stations[stationId] ?? 1;
  if (curTier >= HIDEOUT_MAX_TIER) return ctx.fail(`Station already at Tier ${HIDEOUT_MAX_TIER}.`);
  const nextTier = curTier + 1;
  const cost = hideoutStationUpgradeCost(stationId, nextTier);
  if (ctx.state.save.gold < cost) return ctx.fail(`Need ${cost}g to upgrade ${stationId.replace(/_/g, ' ')}.`);
  ctx.state.save.gold -= cost;
  stations[stationId] = nextTier;
  if (stationId === 'ward_shrine') {
    ctx.state.save.safePocketSlots = wardShrineSafePocketSlots(nextTier);
  }
  return ctx.ok(`Upgraded ${stationId.replace(/_/g, ' ')} to Tier ${nextTier}!`);
}

export function localDispatchScoutMission(ctx: LocalEconomyOpsContext, durationHours: 2 | 8): MetaActionResult {
  const cur = ctx.state.save.scoutDispatch;
  if (cur?.active) return ctx.fail('Scout Roost team is already deployed.');
  ctx.state.save.scoutDispatch = {
    active: true,
    durationHours,
    completesAtMs: Date.now() + durationHours * 3600_000,
  };
  return ctx.ok(`Dispatched Scouts for ${durationHours}h (non-Market supplies on return).`);
}

export function localClaimScoutMission(ctx: LocalEconomyOpsContext): MetaActionResult {
  const cur = ctx.state.save.scoutDispatch;
  if (!cur?.active) return ctx.fail('No Scout mission in progress.');
  if (Date.now() < cur.completesAtMs) return ctx.fail('Scout team has not returned yet.');
  const tier = ctx.state.save.hideoutStations?.scout_roost ?? 1;
  // A haul can merge into existing stacks before another reward runs out of space.
  // Stage the whole claim on copies so a refusal also leaves earlier snapshots intact.
  const { save, nextUid } = ctx.state;
  const stash = save.stash;
  save.stash = stash.map(item => item && { ...item });
  for (const reward of scoutMissionRewards(cur.durationHours, tier)) {
    if (!ctx.addItemToStash(ctx.makeItem(reward.itemId, reward.count, false))) {
      save.stash = stash;
      ctx.state.nextUid = nextUid;
      return ctx.fail('Vault full — make room to claim Scout Roost haul.');
    }
  }
  ctx.state.save.scoutDispatch = { active: false, durationHours: 2, completesAtMs: 0 };
  return ctx.ok('Claimed Scout Roost non-Market supplies!');
}

export function localRerollDailyContract(ctx: LocalEconomyOpsContext, slotIndex: number): MetaActionResult {
  const today = currentUtcDay();
  if (ctx.state.rerollUsedDay === today) return ctx.fail('Daily reroll already used today.');
  const entries = ctx.buildContractEntries().filter((e) => e.def.cadence === 'daily');
  const target = entries[slotIndex];
  if (!target) return ctx.fail('Contract slot not found.');
  if (target.completed || target.claimed) return ctx.fail('Cannot reroll a completed contract.');
  if (ctx.state.save.gold < ctx.catalog.dailyRerollGold) return ctx.fail(`Need ${ctx.catalog.dailyRerollGold}g to reroll.`);
  const activeIds = new Set(entries.map((e) => e.def.id));
  const replacement = ctx.catalog.dailyContracts.find((c) => !activeIds.has(c.id));
  if (!replacement) return ctx.fail('No alternative daily contract available.');
  ctx.state.save.gold -= ctx.catalog.dailyRerollGold;
  ctx.state.rerollUsedDay = today;
  ctx.state.dailyOverrideIds[slotIndex] = replacement.id;
  delete ctx.state.contractState[target.def.id];
  return ctx.ok(`Rerolled daily contract -> "${replacement.title}".`);
}

export function localClaimContract(ctx: LocalEconomyOpsContext, contractId: string): MetaActionResult {
  const entry = ctx.buildContractEntries().find((e) => e.def.id === contractId);
  if (!entry) return ctx.fail('Contract not found.');
  if (!entry.completed) return ctx.fail('Contract objective not yet complete.');
  if (entry.claimed) return ctx.fail('Already claimed.');
  ctx.state.contractState[contractId] = { accepted: true, progress: entry.progress, claimed: true };
  ctx.state.save.gold += entry.def.gold;
  ctx.state.save.rep[entry.def.vendor] = (ctx.state.save.rep[entry.def.vendor] ?? 0) + entry.def.rep;
  return ctx.ok(`Claimed +${entry.def.gold}g & +${entry.def.rep} Rep!`);
}

export function localClaimVendorTask(ctx: LocalEconomyOpsContext, taskId: string): MetaActionResult {
  const entry = Object.values(ctx.buildTaskEntries()).flat().find((t) => t.def.id === taskId);
  if (!entry) return ctx.fail('Task not found.');
  if (!entry.completed) return ctx.fail('Task objective not complete.');
  if (entry.claimed) return ctx.fail('Task already claimed.');
  const reward = ctx.makeItem(entry.def.item, 1, false);
  if (!ctx.addItemToStash(reward)) return ctx.fail('Stash is full — clear a slot to claim reward.');
  ctx.state.taskState[taskId] = { accepted: true, progress: entry.progress, claimed: true };
  ctx.state.save.rep[entry.def.vendor] = (ctx.state.save.rep[entry.def.vendor] ?? 0) + entry.def.rep;
  return ctx.ok(`Claimed ${ctx.catalog.items.get(entry.def.item)?.name ?? entry.def.item} & +${entry.def.rep} Rep!`);
}

function isMarketVerified(ctx: LocalEconomyOpsContext): boolean {
  return Boolean(ctx.state.save.verifiedRaider || ctx.state.marketSandboxUnlocked);
}

function checkMarketAccess(ctx: LocalEconomyOpsContext): string | null {
  if (ctx.catalog.market.requireVerifiedRaider !== false && !isMarketVerified(ctx)) {
    return 'Verified Raider status required to use the Player Market.';
  }
  return null;
}

export function localBuyMarketListing(ctx: LocalEconomyOpsContext, listingId: number, count: number): MetaActionResult {
  const lock = checkMarketAccess(ctx);
  if (lock) return ctx.fail(lock);
  const idx = ctx.state.marketListings.findIndex((l) => l.id === listingId);
  if (idx < 0) return ctx.fail('Listing no longer available.');
  const listing = ctx.state.marketListings[idx];
  if (listing.isMine) return ctx.fail('Cannot buy your own listing.');
  const qty = Math.max(1, Math.min(listing.count, Math.floor(count)));
  const total = listing.unitPrice * qty;
  if (ctx.state.save.gold < total) return ctx.fail(`Need ${total}g.`);

  ctx.state.save.gold -= total;
  listing.count -= qty;
  if (listing.count <= 0) ctx.state.marketListings.splice(idx, 1);

  ctx.state.marketMailbox.push({
    id: ctx.state.marketNextId++,
    kind: 'item',
    item: {
      id: listing.itemId,
      count: qty,
      fir: false,
      extracted: false,
      origin: 'market',
      livesRemaining: listing.livesRemaining,
      maxLives: listing.maxLives,
      dur: listing.dur ? [...listing.dur] : undefined,
      rarity: listing.rarity,
      perks: listing.perks,
      mythicPassiveId: listing.mythicPassiveId,
      uid: ctx.allocUid(),
    },
    note: `Purchased from ${listing.seller} (${total}g — bound/non-Extracted)`,
    createdAtMs: Date.now(),
  });
  return ctx.ok(`Bought ${ctx.catalog.items.get(listing.itemId)?.name ?? listing.itemId} ×${qty} — delivered to Mailbox.`);
}

export function localListStashItem(
  ctx: LocalEconomyOpsContext,
  fromLoc: string,
  unitPrice: number,
  count: number
): MetaActionResult {
  const lock = checkMarketAccess(ctx);
  if (lock) return ctx.fail(lock);
  if (!fromLoc.startsWith('stash:')) return ctx.fail('Only Shared Vault items can be listed.');
  const inst = ctx.getSlot(fromLoc);
  if (!inst) return ctx.fail('Empty stash slot.');
  const def = ctx.catalog.items.get(inst.id);
  const contractChk = canListItemOnMarket({
    extracted: isItemExtracted(inst),
    verifiedRaider: isMarketVerified(ctx),
    marketable: Boolean(def && def.marketable && def.value > 0),
    location: 'stash',
  });
  if (!contractChk.ok) return ctx.fail(contractChk.reason ?? 'Item cannot be listed.');

  const { livesRemaining, maxLives } = itemLivesOf(inst, def);
  if (def && (def.kind === 'weapon' || def.kind === 'armour') && livesRemaining <= 0) {
    return ctx.fail('Shattered gear cannot be listed on Player Market.');
  }

  const tpTier = ctx.state.save.hideoutStations?.trade_post ?? 1;
  const tp = tradePostRulesForTier(ctx.catalog, tpTier);
  const myActive = ctx.state.marketListings.filter((l) => l.isMine).length;
  if (myActive >= tp.listingSlots) {
    return ctx.fail(`Trade Post T${tp.tier} limit reached (${tp.listingSlots} slots).`);
  }
  const price = Math.floor(unitPrice);
  if (price < ctx.catalog.market.minPrice || price > ctx.catalog.market.maxPrice) {
    return ctx.fail(`Price must be between ${ctx.catalog.market.minPrice}g and ${ctx.catalog.market.maxPrice}g.`);
  }
  const qty = Math.max(1, Math.min(inst.count, Math.floor(count)));
  inst.count -= qty;
  if (inst.count <= 0) ctx.setSlot(fromLoc, null);

  const now = Date.now();
  const estTax = tradePostTaxGold(ctx.catalog, price * qty, tpTier);
  ctx.state.marketListings.push({
    id: ctx.state.marketNextId++,
    seller: ctx.state.save.callsign,
    itemId: inst.id,
    count: qty,
    unitPrice: price,
    livesRemaining,
    maxLives,
    dur: def && (def.kind === 'weapon' || def.kind === 'armour') ? [livesRemaining, maxLives] : undefined,
    extracted: true,
    rarity: inst.rarity ?? def?.tier ?? 1,
    perks: inst.perks,
    mythicPassiveId: inst.mythicPassiveId,
    taxBps: tp.taxBps,
    createdAtMs: now,
    expiresAtMs: now + ctx.catalog.market.listingHours * 3600_000,
    isMine: true,
  });
  return ctx.ok(`Listed ${def!.name} ×${qty} at ${price}g (${Math.round(tp.taxBps / 100)}% Trade Post T${tp.tier} sale tax = ${estTax}g).`);
}

export function localCancelMarketListing(ctx: LocalEconomyOpsContext, listingId: number): MetaActionResult {
  const idx = ctx.state.marketListings.findIndex((l) => l.id === listingId && l.isMine);
  if (idx < 0) return ctx.fail('Listing not found.');
  const [removed] = ctx.state.marketListings.splice(idx, 1);
  ctx.state.marketMailbox.push({
    id: ctx.state.marketNextId++,
    kind: 'item',
    item: {
      id: removed.itemId,
      count: removed.count,
      fir: true,
      extracted: true,
      livesRemaining: removed.livesRemaining,
      maxLives: removed.maxLives,
      dur: removed.dur,
      rarity: removed.rarity,
      perks: removed.perks,
      mythicPassiveId: removed.mythicPassiveId,
      uid: ctx.allocUid(),
    },
    note: 'Cancelled market listing returned (Extracted preserved)',
    createdAtMs: Date.now(),
  });
  return ctx.ok('Listing cancelled — Extracted item returned to Mailbox.');
}

export function localClaimMarketMailbox(ctx: LocalEconomyOpsContext): MetaActionResult {
  if (ctx.state.marketMailbox.length === 0) return ctx.fail('Mailbox is empty.');
  let goldClaimed = 0;
  let itemsClaimed = 0;
  const remaining: MarketMailboxEntry[] = [];
  for (const entry of ctx.state.marketMailbox) {
    if (entry.kind === 'gold' && entry.gold) {
      ctx.state.save.gold += entry.gold;
      goldClaimed += entry.gold;
    } else if (entry.kind === 'item' && entry.item) {
      if (ctx.addItemToStash(entry.item)) itemsClaimed += 1;
      else remaining.push(entry);
    }
  }
  ctx.state.marketMailbox = remaining;
  if (remaining.length > 0) {
    return ctx.ok(`Claimed ${goldClaimed}g & ${itemsClaimed} item(s). Vault full for ${remaining.length} remaining.`);
  }
  return ctx.ok(
    `Claimed ${goldClaimed > 0 ? `${goldClaimed}g` : ''}${goldClaimed > 0 && itemsClaimed > 0 ? ' & ' : ''}${itemsClaimed > 0 ? `${itemsClaimed} item(s)` : ''}!`
  );
}
