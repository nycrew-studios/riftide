import {
  computeMarketFee,
  computeRepairCost,
  computeVendorLoyalty,
  currentUtcDay,
  quoteVendorItem,
  stashCapacityFor,
} from './rules';
import type { PersistedMetaBlob } from './localSettlement';
import type {
  ContractStateEntry,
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
  const inst = ctx.makeItem(itemId, 1, false);
  if (!ctx.addItemToStash(inst)) return ctx.fail('Stash is full.');
  ctx.state.save.gold -= q.buy;
  ctx.state.save.spent[vendorId] = (ctx.state.save.spent[vendorId] ?? 0) + q.buy;
  const name = ctx.catalog.items.get(itemId)?.name ?? itemId;
  return ctx.ok(`Bought ${name} for ${q.buy}g.`);
}

export function localSellToMerchant(ctx: LocalEconomyOpsContext, vendorId: string, fromLoc: string): MetaActionResult {
  if (!fromLoc.startsWith('stash:') && !fromLoc.startsWith('bag:')) {
    return ctx.fail('Unequip an item before selling it.');
  }
  const inst = ctx.getSlot(fromLoc);
  if (!inst) return ctx.fail('Empty slot.');
  const q = quoteVendorItem(ctx.catalog, ctx.state.save, vendorId, inst.id);
  if (!q.canSell) return ctx.fail('This merchant does not buy that item.');
  const payout = q.sell * inst.count;
  ctx.setSlot(fromLoc, null);
  ctx.state.save.gold += payout;
  const name = ctx.catalog.items.get(inst.id)?.name ?? inst.id;
  return ctx.ok(`Sold ${name}${inst.count > 1 ? ` ×${inst.count}` : ''} for ${payout}g.`);
}

export function localBarterWithMerchant(ctx: LocalEconomyOpsContext, vendorId: string, barterIndex: number): MetaActionResult {
  const vendor = ctx.catalog.merchantById.get(vendorId);
  const barter = vendor?.barter[barterIndex];
  if (!vendor || !barter) return ctx.fail('Barter offer not found.');
  const loyalty = computeVendorLoyalty(ctx.catalog, ctx.state.save, vendorId);
  if (loyalty.level < barter.loyalty) {
    return ctx.fail(`Requires Loyalty ${barter.loyalty} with ${vendor.name}.`);
  }
  const cap = stashCapacityFor(ctx.catalog, ctx.state.save.stashUpgrades);
  for (const req of barter.takes) {
    let have = 0;
    for (let i = 0; i < cap; i++) {
      const it = ctx.state.save.stash[i];
      if (it && it.id === req.id) have += it.count;
    }
    if (have < req.count) {
      const name = ctx.catalog.items.get(req.id)?.name ?? req.id;
      return ctx.fail(`Need ${req.count}× ${name} in Stash (have ${have}).`);
    }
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
  const reward = ctx.makeItem(barter.gives, 1, false);
  if (!ctx.addItemToStash(reward)) return ctx.fail('Stash is full.');
  const name = ctx.catalog.items.get(barter.gives)?.name ?? barter.gives;
  return ctx.ok(`Bartered for ${name}!`);
}

export function localRepairWithMerchant(ctx: LocalEconomyOpsContext, vendorId: string, loc: string): MetaActionResult {
  const vendor = ctx.catalog.merchantById.get(vendorId);
  const inst = ctx.getSlot(loc);
  if (!vendor || !inst) return ctx.fail('Item not found.');
  if (!vendor.deals.includes(inst.id) && !vendor.stock.includes(inst.id)) {
    return ctx.fail(`${vendor.name} cannot repair that gear.`);
  }
  const rep = computeRepairCost(ctx.catalog, inst);
  if (!rep.canRepair) return ctx.fail('Item does not need repair.');
  if (ctx.state.save.gold < rep.cost) return ctx.fail(`Need ${rep.cost}g to repair.`);
  ctx.state.save.gold -= rep.cost;
  inst.dur = [rep.nextMax, rep.nextMax];
  const name = ctx.catalog.items.get(inst.id)?.name ?? inst.id;
  return ctx.ok(`Repaired ${name} (${rep.nextMax}/${rep.nextMax}) for ${rep.cost}g.`);
}

export function localRerollDailyContract(ctx: LocalEconomyOpsContext, slotIndex: number): MetaActionResult {
  const today = currentUtcDay();
  if (ctx.state.rerollUsedDay === today) return ctx.fail('Daily reroll already used today.');
  const entries = ctx.buildContractEntries().filter((e) => e.def.cadence === 'daily');
  const target = entries[slotIndex];
  if (!target) return ctx.fail('Contract slot not found.');
  if (target.completed || target.claimed) return ctx.fail('Cannot reroll a completed contract.');
  if (ctx.state.save.gold < ctx.catalog.dailyRerollGold) {
    return ctx.fail(`Need ${ctx.catalog.dailyRerollGold}g to reroll.`);
  }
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
  const allTasks = Object.values(ctx.buildTaskEntries()).flat();
  const entry = allTasks.find((t) => t.def.id === taskId);
  if (!entry) return ctx.fail('Task not found.');
  if (!entry.completed) return ctx.fail('Task objective not complete.');
  if (entry.claimed) return ctx.fail('Task already claimed.');
  const reward = ctx.makeItem(entry.def.item, 1, false);
  if (!ctx.addItemToStash(reward)) return ctx.fail('Stash is full — clear a slot to claim reward.');
  ctx.state.taskState[taskId] = { accepted: true, progress: entry.progress, claimed: true };
  ctx.state.save.rep[entry.def.vendor] = (ctx.state.save.rep[entry.def.vendor] ?? 0) + entry.def.rep;
  const itemName = ctx.catalog.items.get(entry.def.item)?.name ?? entry.def.item;
  return ctx.ok(`Claimed ${itemName} & +${entry.def.rep} Rep!`);
}

function checkMarketAccess(ctx: LocalEconomyOpsContext): string | null {
  if (ctx.state.save.level < ctx.catalog.market.minLevel && !ctx.state.marketSandboxUnlocked) {
    return `Market unlocks at Level ${ctx.catalog.market.minLevel}.`;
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
      dur: listing.dur ? [...listing.dur] : undefined,
      uid: ctx.allocUid(),
    },
    note: `Purchased from ${listing.seller} (${total}g)`,
    createdAtMs: Date.now(),
  });
  const name = ctx.catalog.items.get(listing.itemId)?.name ?? listing.itemId;
  return ctx.ok(`Bought ${name} ×${qty} — delivered to Mailbox.`);
}

export function localListStashItem(
  ctx: LocalEconomyOpsContext,
  fromLoc: string,
  unitPrice: number,
  count: number
): MetaActionResult {
  const lock = checkMarketAccess(ctx);
  if (lock) return ctx.fail(lock);
  if (!fromLoc.startsWith('stash:')) return ctx.fail('Only Stash items can be listed.');
  const inst = ctx.getSlot(fromLoc);
  if (!inst) return ctx.fail('Empty stash slot.');
  const def = ctx.catalog.items.get(inst.id);
  if (!def || !def.marketable || def.value <= 0) return ctx.fail('This item cannot be listed on the Market.');
  const myActive = ctx.state.marketListings.filter((l) => l.isMine).length;
  if (myActive >= ctx.catalog.market.listingSlots) {
    return ctx.fail(`Listing limit reached (${ctx.catalog.market.listingSlots}).`);
  }
  const price = Math.floor(unitPrice);
  if (price < ctx.catalog.market.minPrice || price > ctx.catalog.market.maxPrice) {
    return ctx.fail(`Price must be between ${ctx.catalog.market.minPrice}g and ${ctx.catalog.market.maxPrice}g.`);
  }
  const qty = Math.max(1, Math.min(inst.count, Math.floor(count)));
  const fee = computeMarketFee(ctx.catalog, inst.id, price, qty);
  if (ctx.state.save.gold < fee) return ctx.fail(`Need ${fee}g listing fee.`);

  ctx.state.save.gold -= fee;
  inst.count -= qty;
  if (inst.count <= 0) ctx.setSlot(fromLoc, null);

  const now = Date.now();
  ctx.state.marketListings.push({
    id: ctx.state.marketNextId++,
    seller: ctx.state.save.callsign,
    itemId: inst.id,
    count: qty,
    unitPrice: price,
    dur: inst.dur ? [...inst.dur] : undefined,
    createdAtMs: now,
    expiresAtMs: now + ctx.catalog.market.listingHours * 3600_000,
    isMine: true,
  });
  return ctx.ok(`Listed ${def.name} ×${qty} at ${price}g each (fee ${fee}g).`);
}

export function localCancelMarketListing(ctx: LocalEconomyOpsContext, listingId: number): MetaActionResult {
  const idx = ctx.state.marketListings.findIndex((l) => l.id === listingId && l.isMine);
  if (idx < 0) return ctx.fail('Listing not found.');
  const [removed] = ctx.state.marketListings.splice(idx, 1);
  ctx.state.marketMailbox.push({
    id: ctx.state.marketNextId++,
    kind: 'item',
    item: { id: removed.itemId, count: removed.count, dur: removed.dur, uid: ctx.allocUid() },
    note: 'Cancelled market listing returned',
    createdAtMs: Date.now(),
  });
  return ctx.ok('Listing cancelled — item returned to Mailbox.');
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
    return ctx.ok(`Claimed ${goldClaimed}g & ${itemsClaimed} item(s). Stash full for ${remaining.length} remaining.`);
  }
  return ctx.ok(
    `Claimed ${goldClaimed > 0 ? `${goldClaimed}g` : ''}${goldClaimed > 0 && itemsClaimed > 0 ? ' & ' : ''}${itemsClaimed > 0 ? `${itemsClaimed} item(s)` : ''}!`
  );
}
