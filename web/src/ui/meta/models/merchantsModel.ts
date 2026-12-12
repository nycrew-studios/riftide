/**
 * Merchants screen model (SPEC-0016 §3.2). Pure: snapshot + catalog in, `ListLedgerModel` out.
 * Vendors are the tabs; Buy · Sell · Barter · Repair · Tasks are the sub-tabs. Prices, payouts and scrap values come from the
 * meta rules (`quoteVendorItem`, `quoteSellStack`, `computeScrapGold`, `computeVendorLoyalty`); the UI never computes one.
 * Repair is an empty ledger: gear has Death-Only Lives and never wears out (GDD §4.3).
 * Daily and weekly contracts live in Dive (SPEC-0015); vendor task chains stay here.
 */
import { quoteSellStack, stashCountOf } from '../../../meta/merchantRules';
import {
  armoryBenchScrapBps,
  computeScrapGold,
  computeVendorLoyalty,
  quoteVendorItem,
} from '../../../meta/rules';
import type {
  MerchantDef,
  MetaBackend,
  MetaCatalog,
  MetaItemInstance,
  MetaSnapshot,
  VendorTaskStateEntry,
} from '../../../meta/types';
import { itemArtKey } from '../../art';
import {
  goldChit,
  type ActionOutcome,
  type ChitSpec,
  type ListLedgerModel,
  type ListRowSpec,
  type RowState,
} from '../../riftcut/listLedgerModel';
import { fitText, itemLedger, itemTile } from './itemRows';

export type MerchantMode = 'buy' | 'sell' | 'barter' | 'repair' | 'tasks';
export const MERCHANT_MODES: ReadonlyArray<{ id: MerchantMode; label: string }> = [
  { id: 'buy', label: 'Buy' },
  { id: 'sell', label: 'Sell' },
  { id: 'barter', label: 'Barter' },
  { id: 'repair', label: 'Repair' },
  { id: 'tasks', label: 'Tasks' },
];

export type MerchantAction =
  | { kind: 'buy'; vendorId: string; itemId: string }
  | { kind: 'sell'; vendorId: string; loc: string }
  | { kind: 'barter'; vendorId: string; index: number }
  | { kind: 'acceptTask'; taskId: string }
  | { kind: 'claimTask'; taskId: string };

const g = (n: number): string => `${n.toLocaleString('en-US')} g`;
const goldState = (gold: number, cost: number): RowState => (gold < cost ? 'short' : 'ok');

/* ───────── Buy ───────── */

function buyRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const ids = Array.from(new Set([...vendor.stock, ...(vendor.requisitions?.map((r) => r.itemId) ?? [])]));
  const rows: ListRowSpec<MerchantAction>[] = [];
  for (const itemId of ids) {
    const def = catalog.items.get(itemId);
    if (!def) continue;
    const req = vendor.requisitions?.find((r) => r.itemId === itemId);
    const q = quoteVendorItem(catalog, snap.save, vendor.id, itemId);
    const state: RowState = q.canBuy ? goldState(snap.save.gold, q.buy) : 'locked';
    const reqTag = req ? ` · needs Class Lv ${req.minClassLevel}` : '';
    rows.push({
      id: itemId,
      state,
      title: def.name,
      meta: `${fitText(def, snap.save.classId)}${reqTag}`,
      tile: itemTile(def),
      aside: q.canBuy ? { text: g(q.buy), tone: state === 'short' ? 'short' : 'gold', label: 'each' } : { label: 'locked', tone: 'muted' },
      verb: { label: q.canBuy ? 'Buy' : 'Locked', action: { kind: 'buy', vendorId: vendor.id, itemId } },
      chits: q.canBuy ? [goldChit(q.buy, snap.save.gold)] : [],
      ledger: itemLedger(catalog, itemId, snap.save.classId, req ? 'Requisition' : vendor.title, [
        ['Price', q.canBuy ? g(q.buy) : (q.reason ?? 'Not for sale')],
        ['Goes to', 'Your Shared Vault'],
      ]),
    });
  }
  return rows;
}

/* ───────── Sell (and Scrap) ───────── */

/** Where a Sell row comes from. Worn gear can only be scrapped: the backend refuses to sell it ("Unequip an item before selling it"). */
type SellSource = { loc: string; inst: MetaItemInstance; where: 'Vault' | 'Pack' | 'Worn' };

function sellSources(snap: MetaSnapshot): SellSource[] {
  const out: SellSource[] = [];
  snap.save.stash.forEach((inst, i) => inst && out.push({ loc: `stash:${i}`, inst, where: 'Vault' }));
  snap.save.bag.forEach((inst, i) => inst && out.push({ loc: `bag:${i}`, inst, where: 'Pack' }));
  for (const [slot, inst] of Object.entries(snap.save.worn)) if (inst) out.push({ loc: `worn:${slot}`, inst, where: 'Worn' });
  return out;
}

function sellRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const loyalty = computeVendorLoyalty(catalog, snap.save, vendor.id);
  const armory = snap.save.hideoutStations?.armory_bench ?? 1;
  const rows: ListRowSpec<MerchantAction>[] = [];
  for (const { loc, inst, where } of sellSources(snap)) {
    const def = catalog.items.get(inst.id);
    if (!def) continue;
    const scrap = computeScrapGold(catalog, snap.save, inst);
    const scrapFact: [string, string] = ['Scrap', scrap.canScrap ? `${g(scrap.gold)} (Armory Bench tier ${armory}, ${Math.round(armoryBenchScrapBps(armory) / 100)}%)` : 'No scrap value'];
    const title = inst.count > 1 ? `${def.name} ×${inst.count}` : def.name;
    if (where === 'Worn') {
      if (!scrap.canScrap) continue;
      rows.push({
        id: loc,
        state: 'locked',
        title,
        meta: 'Worn · scrap only. Unequip it to sell.',
        tile: itemTile(def, inst),
        aside: { text: g(scrap.gold), tone: 'muted', label: 'scrap' },
        verb: { label: 'Worn: scrap only' },
        chits: [{ id: 'scrap', name: 'Scrap pays', icon: 'coin', need: scrap.gold, note: 'gold', short: false }],
        ledger: itemLedger(catalog, inst.id, snap.save.classId, 'Worn', [['Sell to', 'Unequip it first. Worn gear can only be scrapped.'], scrapFact]),
      });
      continue;
    }
    const quote = quoteSellStack(catalog, snap.save, vendor.id, inst);
    rows.push({
      id: loc,
      state: quote.canSell ? 'ok' : 'locked',
      title,
      meta: `${where} · ${quote.canSell ? `${vendor.name} pays ${g(quote.payout)}` : `${vendor.name} does not buy this`}`,
      tile: itemTile(def, inst),
      aside: quote.canSell ? { text: g(quote.payout), tone: 'gold', label: 'you get' } : { label: 'not bought', tone: 'muted' },
      verb: { label: quote.canSell ? 'Sell' : 'Not bought', action: { kind: 'sell', vendorId: vendor.id, loc } },
      chits: quote.canSell ? [{ id: 'payout', name: 'You get', icon: 'coin', need: quote.payout, note: 'gold', short: false }] : [],
      ledger: itemLedger(catalog, inst.id, snap.save.classId, where, [
        ['Sell to', quote.canSell ? `${vendor.name}: ${g(quote.payout)} at loyalty Lv ${loyalty.level}` : `${vendor.name} does not buy this`],
        scrapFact,
      ]),
    });
  }
  return rows;
}

/* ───────── Barter ───────── */

function barterRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const loyalty = computeVendorLoyalty(catalog, snap.save, vendor.id);
  return vendor.barter.map((b, index) => {
    const def = catalog.items.get(b.gives);
    const chits: ChitSpec[] = b.takes.map((t) => {
      const tDef = catalog.items.get(t.id);
      return { id: t.id, name: tDef?.name ?? t.id, icon: 'item' as const, art: tDef ? itemArtKey(tDef) : undefined, need: t.count, have: stashCountOf(catalog, snap.save, t.id) };
    });
    const haveAll = chits.every((c) => (c.have ?? 0) >= (c.need as number));
    const loyal = loyalty.level >= b.loyalty;
    const state: RowState = !loyal ? 'locked' : haveAll ? 'ok' : 'short';
    const name = def?.name ?? b.gives;
    return {
      id: `barter-${index}`,
      state,
      title: name,
      meta: loyal ? `Barter · ${b.takes.map((t) => `${t.count}× ${catalog.items.get(t.id)?.name ?? t.id}`).join(', ')}` : `Needs loyalty Lv ${b.loyalty} (you have Lv ${loyalty.level})`,
      tile: def ? itemTile(def) : { art: 'crate' },
      aside: loyal ? { label: haveAll ? 'ready' : 'short', tone: haveAll ? 'ok' : 'short' } : { label: 'locked', tone: 'muted' },
      verb: { label: loyal ? 'Trade' : 'Locked', action: { kind: 'barter', vendorId: vendor.id, index } },
      chits: loyal ? chits : [],
      ledger: def
        ? itemLedger(catalog, def.id, snap.save.classId, 'Barter', [
            ['Needs', `Loyalty Lv ${b.loyalty} (you have Lv ${loyalty.level})`],
            ['You give', b.takes.map((t) => `${t.count}× ${catalog.items.get(t.id)?.name ?? t.id}`).join(', ')],
            ['Source', 'Your Vault. Found in raid or not.'],
          ])
        : { stamp: {}, kicker: 'Barter', title: name, facts: [] },
    };
  });
}

/* ───────── Tasks ───────── */

function taskRow(t: VendorTaskStateEntry, chainLength: number, catalog: MetaCatalog, online: boolean): ListRowSpec<MerchantAction> {
  const reward = catalog.items.get(t.def.item);
  const art = itemArtKey(reward);
  const pending = online && !t.claimed && (t.completed || t.progress >= t.def.n);
  const pct = `${Math.min(t.def.n, t.progress)} / ${t.def.n}`;
  let state: RowState;
  let verb: ListRowSpec<MerchantAction>['verb'];
  let word: string;
  if (online) {
    // SPEC-0021 AC-28. Full progress can precede the server's payment.
    word = t.claimed ? 'Paid' : pending ? 'Pending' : t.unlocked ? 'Active' : 'Locked';
    state = t.claimed ? 'maxed' : 'locked';
    verb = { label: word };
  } else if (t.claimed) {
    word = 'Claimed';
    state = 'maxed';
    verb = { label: 'Done' };
  } else if (t.completed) {
    word = 'Ready to claim';
    state = 'ok';
    verb = { label: 'Claim', action: { kind: 'claimTask', taskId: t.def.id } };
  } else if (!t.unlocked) {
    word = 'Finish the step before';
    state = 'locked';
    verb = { label: 'Locked' };
  } else if (!t.accepted) {
    word = 'Not accepted';
    state = 'ok';
    verb = { label: 'Accept', action: { kind: 'acceptTask', taskId: t.def.id } };
  } else {
    word = 'In progress';
    state = 'locked';
    verb = { label: 'In progress' };
  }
  return {
    id: t.def.id,
    state,
    title: t.def.title,
    meta: `Step ${t.def.index + 1} of ${chainLength} · ${word}`,
    tile: { art, badge: t.claimed ? { kind: 'up', glyph: '✓' } : online && (t.unlocked || pending) ? null : undefined },
    aside: { text: pct, tone: t.completed ? 'ok' : 'muted', label: `+${t.def.rep} rep` },
    verb,
    chits: [],
    ledger: {
      stamp: { art },
      kicker: `Vendor task · step ${t.def.index + 1} of ${chainLength}`,
      title: t.def.title,
      body: `${reward?.name ?? t.def.item} → Shared Vault · +${t.def.rep} reputation`,
      bar: { label: online ? word : 'Progress', now: Math.min(t.def.n, t.progress), max: t.def.n, caption: pct },
      facts: [
        ['State', word],
        online ? ['Payment', pending ? 'Leave room in your Vault. The server pays after a raid.' : 'The server pays completed tasks after each raid.']
          : ['Progress', 'Updates after each raid.'],
      ],
    },
  };
}

function taskRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const chain = snap.tasks[vendor.id] ?? [];
  return chain.map((t) => taskRow(t, chain.length, catalog, snap.mode === 'online'));
}

/* ───────── Model ───────── */

const EMPTY: Record<MerchantMode, { title: string; text: string }> = {
  buy: { title: 'Nothing for sale', text: 'This merchant has no stock for you yet.' },
  sell: { title: 'Nothing to sell', text: 'No items in your Vault or Pack.' },
  barter: { title: 'No barters', text: 'This merchant offers no barters.' },
  repair: { title: 'Gear does not wear out', text: "Gear doesn't wear out. Lives only drop when you fall (GDD §4.3)." },
  tasks: { title: 'No tasks', text: 'This merchant has no task chain.' },
};

export function buildMerchantsModel(
  snap: MetaSnapshot,
  catalog: MetaCatalog,
  vendorId?: string,
  mode: MerchantMode = 'buy',
  /** Scrap is a two-press action: the first S arms it, the second S scraps (see `MerchantsTabView`). */
  scrapArmed = false
): ListLedgerModel<MerchantAction> {
  const vendor = catalog.merchantById.get(vendorId ?? '') ?? catalog.merchants[0];
  const loyalty = computeVendorLoyalty(catalog, snap.save, vendor.id);
  const build: Record<MerchantMode, () => ListRowSpec<MerchantAction>[]> = {
    buy: () => buyRows(snap, catalog, vendor),
    sell: () => sellRows(snap, catalog, vendor),
    barter: () => barterRows(snap, catalog, vendor),
    repair: () => [],
    tasks: () => taskRows(snap, catalog, vendor),
  };
  const rows = build[mode]();
  const tabs = catalog.merchants.map(m => {
    const ready = snap.mode === 'online' ? 0 : (snap.tasks[m.id] ?? []).filter(t => t.completed && !t.claimed).length;
    return { id: m.id, label: m.name, count: ready || undefined };
  });
  const ready = tabs.find(t => t.id === vendor.id)?.count;
  return {
    screen: 'merchants',
    banner: { title: 'Merchants', sub: `${vendor.name} · ${vendor.title} · loyalty Lv ${loyalty.level}` },
    tabs,
    activeTab: vendor.id,
    subTabs: MERCHANT_MODES.map((m) => ({
      id: m.id,
      label: m.label,
      count: m.id === 'barter' ? vendor.barter.length : m.id === 'tasks' ? ready : undefined,
    })),
    activeSubTab: mode,
    purse: { label: 'Gold', value: snap.save.gold },
    listLabel: `${vendor.name}: ${mode}`,
    rows,
    empty: mode === 'tasks' && snap.mode === 'online' ? { title: 'No tasks', text: 'No tasks from the server for this merchant.' } : EMPTY[mode],
    costsLabel: mode === 'sell' ? 'Payout' : mode === 'barter' ? 'You give' : 'Price',
    note: mode === 'sell' ? 'Scrap pays gold at the Armory Bench rate.' : vendor.line,
    extraPrompts: mode === 'sell' ? [scrapArmed ? { key: 'S', label: 'Confirm scrap', id: 'scrap', tone: 'coral' as const } : { key: 'S', label: 'Scrap', id: 'scrap' }] : undefined,
    backLabel: 'Back to Dive',
  };
}

/** Enter on a Merchants row. Every call is a backend call; the backend refuses what the rules do not allow. */
export function runMerchantAction(backend: MetaBackend, action: MerchantAction | undefined): ActionOutcome {
  if (!action) return { ok: false, error: 'Nothing to do here.' };
  switch (action.kind) {
    case 'buy':
      return backend.buyFromMerchant(action.vendorId, action.itemId);
    case 'sell':
      return backend.sellToMerchant(action.vendorId, action.loc);
    case 'barter':
      return backend.barterWithMerchant(action.vendorId, action.index);
    case 'acceptTask':
      return backend.acceptVendorTask(action.taskId);
    case 'claimTask':
      return backend.claimVendorTask(action.taskId);
  }
}

/** `S` on the Sell tab: scrap the selected item. The row id is its location. */
export function runScrap(backend: MetaBackend, loc: string): ActionOutcome {
  return backend.scrapItem(loc);
}
