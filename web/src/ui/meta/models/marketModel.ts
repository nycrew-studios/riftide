/**
 * Market screen model (SPEC-0016 §3.2). Pure: snapshot + catalog + the player's form values in, `ListLedgerModel` out.
 * Tabs: Browse · Sell · My listings · Mailbox. Tax and listing slots come from the Trade Post tier through the meta rules;
 * the net payout is `tradePostTaxGold()`, never computed here. Price and quantity are number inputs the host keeps; Browse has a
 * search by item name (the host keeps the text).
 */
import { suggestedPrice } from '../../../meta/marketRules';
import { isItemExtracted, tradePostRulesForTier, tradePostTaxGold } from '../../../meta/rules';
import type { MarketListing, MetaBackend, MetaCatalog, MetaItemInstance, MetaSnapshot } from '../../../meta/types';
import {
  goldChit,
  type ActionOutcome,
  type ChitSpec,
  type InputSpec,
  type ListLedgerModel,
  type ListRowSpec,
  type RowState,
} from '../../riftcut/listLedgerModel';
import { itemLedger, itemTile } from './itemRows';

export type MarketTabId = 'browse' | 'sell' | 'listings' | 'mail';

export type MarketAction =
  | { kind: 'buy'; listingId: number; count: number }
  | { kind: 'list'; loc: string; unitPrice: number; count: number }
  | { kind: 'cancel'; listingId: number }
  | { kind: 'claim' };

/** What the player typed, per row id. The host keeps it between snapshots. */
export type MarketForm = Record<string, { price?: number; qty?: number }>;

const g = (n: number): string => `${n.toLocaleString('en-US')} g`;
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.floor(Number.isFinite(n) ? n : lo)));

/** The Market needs a Verified Raider, or the offline sandbox (GDD §8.2). The host shows a sign-in card when this is false. */
export function marketUnlocked(snap: MetaSnapshot, catalog: MetaCatalog): boolean {
  return catalog.market.requireVerifiedRaider === false || snap.save.verifiedRaider || snap.market.sandboxUnlocked;
}

/* ───────── Browse ───────── */

function listingState(l: MarketListing, total: number, gold: number): RowState {
  if (l.isMine) return 'locked';
  return gold < total ? 'short' : 'ok';
}

function browseRows(snap: MetaSnapshot, catalog: MetaCatalog, form: MarketForm, search: string): ListRowSpec<MarketAction>[] {
  const needle = search.trim().toLowerCase();
  const rows: ListRowSpec<MarketAction>[] = [];
  const sorted = [...snap.market.listings].sort((a, b) => a.unitPrice - b.unitPrice || a.id - b.id);
  for (const l of sorted) {
    const def = catalog.items.get(l.itemId);
    if (!def || (needle && !def.name.toLowerCase().includes(needle))) continue;
    const id = `listing-${l.id}`;
    const qty = clamp(form[id]?.qty ?? 1, 1, l.count);
    const total = qty * l.unitPrice;
    const state = listingState(l, total, snap.save.gold);
    const lives = l.livesRemaining !== undefined && l.maxLives !== undefined ? `${l.livesRemaining} of ${l.maxLives} lives` : undefined;
    const inputs: InputSpec[] | undefined = l.count > 1 && !l.isMine ? [{ id: 'qty', label: 'Quantity', value: qty, min: 1, max: l.count }] : undefined;
    rows.push({
      id,
      state,
      title: l.count > 1 ? `${def.name} ×${l.count}` : def.name,
      meta: `${l.isMine ? 'Your listing' : `Seller ${l.seller}`}${lives ? ` · ${lives}` : ''}`,
      tile: itemTile(def, { count: l.count, extracted: l.extracted ?? true, dur: l.dur }),
      aside: { text: g(l.unitPrice), tone: state === 'short' ? 'short' : 'gold', label: l.count > 1 ? 'each' : 'price' },
      verb: { label: l.isMine ? 'Your listing' : `Buy ×${qty}`, action: { kind: 'buy', listingId: l.id, count: qty } },
      chits: l.isMine ? [] : [goldChit(total, snap.save.gold)],
      inputs,
      ledger: itemLedger(catalog, l.itemId, snap.save.classId, 'Listing', [
        ['Seller', `${l.seller}${l.isMine ? ' (you)' : ''}`],
        ['Price', `${g(l.unitPrice)} each · ${l.count} listed`],
        ['Tag', 'Extracted: found alive, so it can be traded'],
        ...(lives ? ([['Lives', lives]] as Array<[string, string]>) : []),
        ['Vendor value', g(def.value)],
        ['Delivery', 'Your Market Mailbox'],
      ]),
    });
  }
  return rows;
}

/* ───────── Sell (list an Extracted item) ───────── */

function sellRows(snap: MetaSnapshot, catalog: MetaCatalog, form: MarketForm): ListRowSpec<MarketAction>[] {
  const tier = snap.save.hideoutStations?.trade_post ?? 1;
  const tp = tradePostRulesForTier(catalog, tier);
  const used = snap.market.listings.filter((l) => l.isMine).length;
  const full = used >= tp.listingSlots;
  const { minPrice, maxPrice } = catalog.market;
  const rows: ListRowSpec<MarketAction>[] = [];
  snap.save.stash.forEach((inst: MetaItemInstance | null, i) => {
    if (!inst) return;
    const def = catalog.items.get(inst.id);
    if (!def || !def.marketable || def.value <= 0 || !isItemExtracted(inst)) return;
    const loc = `stash:${i}`;
    // The form keeps what the player typed. The action, the chits and the field values use the clamped numbers; the view leaves a
    // field with focus alone, so nothing is rewritten mid-typing (SPEC-0016 §3.1).
    const typed = form[loc] ?? {};
    const qty = clamp(typed.qty ?? inst.count, 1, inst.count);
    const price = clamp(typed.price ?? suggestedPrice(def.value, minPrice), minPrice, maxPrice);
    const gross = price * qty;
    const net = gross - tradePostTaxGold(catalog, gross, tier);
    const chits: ChitSpec[] = [
      { id: 'net', name: 'You get', icon: 'coin', need: net, note: `after ${Math.round(tp.taxBps / 100)}% tax`, short: false },
      { id: 'slots', name: 'Slots', icon: 'item', art: 'seal', need: `${used}/${tp.listingSlots}`, note: 'listings in use', short: full },
    ];
    rows.push({
      id: loc,
      state: full ? 'short' : 'ok',
      title: inst.count > 1 ? `${def.name} ×${inst.count}` : def.name,
      meta: `Vault · Extracted · vendor ${g(def.value)}`,
      tile: itemTile(def, inst),
      aside: { text: g(price), tone: 'gold', label: 'asking' },
      verb: { label: 'List', action: { kind: 'list', loc, unitPrice: price, count: qty } },
      chits,
      inputs: [
        { id: 'price', label: 'Unit price (gold)', value: price, min: minPrice, max: maxPrice },
        ...(inst.count > 1 ? [{ id: 'qty', label: 'Quantity', value: qty, min: 1, max: inst.count }] : []),
      ],
      ledger: itemLedger(catalog, inst.id, snap.save.classId, 'Your Vault', [
        ['Asking', `${g(price)} each · ${g(gross)} total`],
        ['Tax', `${Math.round(tp.taxBps / 100)}% at Trade Post tier ${tp.tier} · you get ${g(net)}`],
        ['Slots', `${used} of ${tp.listingSlots} in use`],
      ]),
    });
  });
  return rows;
}

/* ───────── My listings and Mailbox ───────── */

function myRows(snap: MetaSnapshot, catalog: MetaCatalog): ListRowSpec<MarketAction>[] {
  const rows: ListRowSpec<MarketAction>[] = [];
  for (const l of snap.market.listings.filter((x) => x.isMine)) {
    const def = catalog.items.get(l.itemId);
    if (!def) continue;
    rows.push({
      id: `mine-${l.id}`,
      state: 'ok',
      title: l.count > 1 ? `${def.name} ×${l.count}` : def.name,
      meta: `Listed · total ${g(l.unitPrice * l.count)}`,
      tile: itemTile(def, { count: l.count, extracted: true, dur: l.dur }),
      aside: { text: g(l.unitPrice), tone: 'gold', label: 'each' },
      verb: { label: 'Cancel listing', action: { kind: 'cancel', listingId: l.id } },
      chits: [],
      ledger: itemLedger(catalog, l.itemId, snap.save.classId, 'Your listing', [
        ['Price', `${g(l.unitPrice)} each · ${g(l.unitPrice * l.count)} total`],
        ['Cancel', 'The item returns to your Mailbox.'],
      ]),
    });
  }
  return rows;
}

function mailRows(snap: MetaSnapshot, catalog: MetaCatalog): ListRowSpec<MarketAction>[] {
  return snap.market.mailbox.map((m) => {
    const def = m.item ? catalog.items.get(m.item.id) : undefined;
    const isGold = m.kind === 'gold';
    const title = isGold ? `+${g(m.gold ?? 0)} earnings` : `${def?.name ?? m.item?.id ?? 'Item'}${m.item && m.item.count > 1 ? ` ×${m.item.count}` : ''}`;
    return {
      id: `mail-${m.id}`,
      state: 'ok' as const,
      title,
      meta: m.note,
      tile: def && m.item ? itemTile(def, m.item) : { art: 'chalice', badge: null },
      aside: isGold ? { text: g(m.gold ?? 0), tone: 'gold' as const } : { label: 'item', tone: 'ok' as const },
      verb: { label: 'Claim all', action: { kind: 'claim' as const } },
      chits: [],
      ledger:
        def && m.item
          ? itemLedger(catalog, def.id, snap.save.classId, 'Mailbox', [['Note', m.note]])
          : { stamp: { art: 'chalice' }, kicker: 'Mailbox', title, body: m.note, facts: [] },
    };
  });
}

/* ───────── Model ───────── */

const EMPTY: Record<MarketTabId, { title: string; text: string }> = {
  browse: { title: 'No listings', text: 'Nothing is for sale right now.' },
  sell: { title: 'Nothing to list', text: 'Only Extracted items can be listed: found in a raid and brought out alive.' },
  listings: { title: 'No active listings', text: 'You have no active listings.' },
  mail: { title: 'Mailbox is empty', text: 'Purchased items and gold earnings arrive here.' },
};

export function buildMarketModel(snap: MetaSnapshot, catalog: MetaCatalog, tab: MarketTabId = 'browse', form: MarketForm = {}, search = ''): ListLedgerModel<MarketAction> {
  const tier = snap.save.hideoutStations?.trade_post ?? 1;
  const tp = tradePostRulesForTier(catalog, tier);
  const mine = snap.market.listings.filter((l) => l.isMine).length;
  const rowsByTab: Record<MarketTabId, () => ListRowSpec<MarketAction>[]> = {
    browse: () => browseRows(snap, catalog, form, search),
    sell: () => sellRows(snap, catalog, form),
    listings: () => myRows(snap, catalog),
    mail: () => mailRows(snap, catalog),
  };
  const excluded = snap.save.stash.filter((i) => i && !isItemExtracted(i)).length;
  return {
    screen: 'market',
    banner: { title: 'Market', sub: `Trade Post tier ${tp.tier} · ${tp.listingSlots} slots · ${Math.round(tp.taxBps / 100)}% tax` },
    tabs: [
      { id: 'browse', label: 'Browse', count: snap.market.listings.length },
      { id: 'sell', label: 'Sell' },
      { id: 'listings', label: 'My listings', count: mine },
      { id: 'mail', label: 'Mailbox', count: snap.market.mailbox.length },
    ],
    activeTab: tab,
    purse: { label: 'Gold', value: snap.save.gold },
    listLabel: tab === 'browse' ? 'Listings' : tab === 'sell' ? 'Your Extracted items' : tab === 'listings' ? 'Your listings' : 'Mailbox',
    search: tab === 'browse' ? { value: search, placeholder: 'Search listings…', label: 'Search listings by item name' } : undefined,
    rows: rowsByTab[tab](),
    empty:
      tab === 'sell' && excluded > 0
        ? { title: EMPTY.sell.title, text: `${EMPTY.sell.text} ${excluded} item(s) in your Vault do not have the Extracted tag.` }
        : tab === 'browse' && search.trim() && snap.market.listings.length > 0
          ? { title: 'No matches', text: `No listing matches "${search.trim()}".` }
          : EMPTY[tab],
    costsLabel: tab === 'sell' ? 'Listing' : 'Price',
    note: 'Extracted items only. Bought items arrive in your Mailbox.',
    extraPrompts: tab === 'browse' ? [{ key: 'R', label: 'Refresh', id: 'refresh' }] : undefined,
    backLabel: 'Back to Dive',
  };
}

/** Enter on a Market row. Tax, slots and ownership checks are the backend's. */
export function runMarketAction(backend: MetaBackend, action: MarketAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  switch (action.kind) {
    case 'buy':
      return backend.buyMarketListing(action.listingId, action.count);
    case 'list':
      return backend.listStashItem(action.loc, action.unitPrice, action.count);
    case 'cancel':
      return backend.cancelMarketListing(action.listingId);
    case 'claim':
      return backend.claimMarketMailbox();
  }
}
