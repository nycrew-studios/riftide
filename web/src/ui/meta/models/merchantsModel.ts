/**
 * Merchants screen model (SPEC-0016 §3.2). Pure: snapshot + catalog in, `ListLedgerModel` out.
 * Vendors are the tabs; Buy · Sell · Barter · Repair · Tasks are the sub-tabs. Prices, payouts and scrap values come from the
 * meta rules (`quoteVendorItem`, `computeScrapGold`, `computeVendorLoyalty`); the UI never computes one.
 * Daily and weekly contracts live in Dive (SPEC-0015); vendor task chains stay here.
 */
import {
  armoryBenchScrapBps,
  computeScrapGold,
  computeVendorLoyalty,
  quoteVendorItem,
} from '../../../meta/rules';
import type {
  ItemDef,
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
  | { kind: 'repair'; vendorId: string; loc: string }
  | { kind: 'acceptTask'; taskId: string }
  | { kind: 'claimTask'; taskId: string };

const g = (n: number): string => `${n.toLocaleString('en-US')} g`;
const goldState = (gold: number, cost: number): RowState => (gold < cost ? 'short' : 'ok');

function stashCount(snap: MetaSnapshot, itemId: string): number {
  let n = 0;
  for (const it of snap.save.stash) if (it && it.id === itemId) n += it.count;
  return n;
}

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

function sellSources(snap: MetaSnapshot): Array<{ loc: string; inst: MetaItemInstance }> {
  const out: Array<{ loc: string; inst: MetaItemInstance }> = [];
  snap.save.stash.forEach((inst, i) => inst && out.push({ loc: `stash:${i}`, inst }));
  snap.save.bag.forEach((inst, i) => inst && out.push({ loc: `bag:${i}`, inst }));
  return out;
}

function sellRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const loyalty = computeVendorLoyalty(catalog, snap.save, vendor.id);
  const armory = snap.save.hideoutStations?.armory_bench ?? 1;
  const rows: ListRowSpec<MerchantAction>[] = [];
  for (const { loc, inst } of sellSources(snap)) {
    const def = catalog.items.get(inst.id);
    if (!def) continue;
    const q = quoteVendorItem(catalog, snap.save, vendor.id, inst.id);
    const payout = q.sell * inst.count;
    const scrap = computeScrapGold(catalog, snap.save, inst);
    const where = loc.startsWith('bag:') ? 'Pack' : 'Vault';
    rows.push({
      id: loc,
      state: q.canSell ? 'ok' : 'locked',
      title: inst.count > 1 ? `${def.name} ×${inst.count}` : def.name,
      meta: `${where} · ${q.canSell ? `${vendor.name} pays ${g(payout)}` : `${vendor.name} does not buy this`}`,
      tile: itemTile(def, inst),
      aside: q.canSell ? { text: g(payout), tone: 'gold', label: 'you get' } : { label: 'not bought', tone: 'muted' },
      verb: { label: q.canSell ? 'Sell' : 'Not bought', action: { kind: 'sell', vendorId: vendor.id, loc } },
      chits: q.canSell ? [{ id: 'payout', name: 'You get', icon: 'coin', need: payout, note: 'gold', short: false }] : [],
      ledger: itemLedger(catalog, inst.id, snap.save.classId, where, [
        ['Sell to', q.canSell ? `${vendor.name}: ${g(payout)} at loyalty Lv ${loyalty.level}` : `${vendor.name} does not buy this`],
        ['Scrap', scrap.canScrap ? `${g(scrap.gold)} (Armory Bench tier ${armory}, ${Math.round(armoryBenchScrapBps(armory) / 100)}%)` : 'No scrap value'],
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
      return { id: t.id, name: tDef?.name ?? t.id, icon: 'item' as const, art: tDef ? itemArtKey(tDef) : undefined, need: t.count, have: stashCount(snap, t.id) };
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

/* ───────── Repair ───────── */

function repairRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const rows: ListRowSpec<MerchantAction>[] = [];
  const add = (loc: string, inst: MetaItemInstance, where: string): void => {
    const def = catalog.items.get(inst.id) as ItemDef | undefined;
    if (!def || (def.kind !== 'weapon' && def.kind !== 'armour')) return;
    const scrap = computeScrapGold(catalog, snap.save, inst);
    if (scrap.maxLives <= 0 || scrap.livesRemaining >= scrap.maxLives) return;
    rows.push({
      id: loc,
      state: 'short',
      title: def.name,
      meta: `${where} · lives ${scrap.livesRemaining} of ${scrap.maxLives}`,
      tile: itemTile(def, inst),
      aside: { label: `${scrap.livesRemaining}/${scrap.maxLives} lives`, tone: 'short' },
      verb: { label: 'Repair', action: { kind: 'repair', vendorId: vendor.id, loc } },
      chits: [],
      ledger: itemLedger(catalog, inst.id, snap.save.classId, where, [
        ['Lives', `${scrap.livesRemaining} of ${scrap.maxLives}`],
        ['Rule', 'Gear loses a life only when you fall. The meta backend decides if a repair is offered.'],
      ]),
    });
  };
  snap.save.stash.forEach((inst, i) => inst && add(`stash:${i}`, inst, 'Vault'));
  snap.save.bag.forEach((inst, i) => inst && add(`bag:${i}`, inst, 'Pack'));
  return rows;
}

/* ───────── Tasks ───────── */

function taskRow(t: VendorTaskStateEntry, chainLength: number, catalog: MetaCatalog): ListRowSpec<MerchantAction> {
  const reward = catalog.items.get(t.def.item);
  const pct = `${Math.min(t.def.n, t.progress)} / ${t.def.n}`;
  let state: RowState;
  let verb: ListRowSpec<MerchantAction>['verb'];
  if (t.claimed) {
    state = 'maxed';
    verb = { label: 'Done' };
  } else if (t.completed) {
    state = 'ok';
    verb = { label: 'Claim', action: { kind: 'claimTask', taskId: t.def.id } };
  } else if (!t.unlocked) {
    state = 'locked';
    verb = { label: 'Locked' };
  } else if (!t.accepted) {
    state = 'ok';
    verb = { label: 'Accept', action: { kind: 'acceptTask', taskId: t.def.id } };
  } else {
    state = 'locked';
    verb = { label: 'In progress' };
  }
  const word = t.claimed ? 'Claimed' : t.completed ? 'Ready to claim' : !t.unlocked ? 'Finish the step before' : t.accepted ? 'In progress' : 'Not accepted';
  return {
    id: t.def.id,
    state,
    title: t.def.title,
    meta: `Step ${t.def.index + 1} of ${chainLength} · ${word}`,
    tile: { art: 'relic', badge: t.claimed ? { kind: 'up', glyph: '✓' } : undefined },
    aside: { text: pct, tone: t.completed ? 'ok' : 'muted', label: `+${t.def.rep} rep` },
    verb,
    chits: [],
    ledger: {
      stamp: { art: 'relic' },
      kicker: `Vendor task · step ${t.def.index + 1} of ${chainLength}`,
      title: t.def.title,
      body: 'Progress advances when a raid settles.',
      bar: { label: 'Progress', now: Math.min(t.def.n, t.progress), max: t.def.n, caption: pct },
      facts: [
        ['Reward', `${reward?.name ?? t.def.item} · +${t.def.rep} reputation`],
        ['State', word],
      ],
    },
  };
}

function taskRows(snap: MetaSnapshot, catalog: MetaCatalog, vendor: MerchantDef): ListRowSpec<MerchantAction>[] {
  const chain = snap.tasks[vendor.id] ?? [];
  return chain.map((t) => taskRow(t, chain.length, catalog));
}

/* ───────── Model ───────── */

const EMPTY: Record<MerchantMode, { title: string; text: string }> = {
  buy: { title: 'Nothing for sale', text: 'This merchant has no stock for you yet.' },
  sell: { title: 'Nothing to sell', text: 'No items in your Vault or Pack.' },
  barter: { title: 'No barters', text: 'This merchant offers no barters.' },
  repair: { title: 'No damaged gear', text: 'No gear is missing lives. Gear loses a life only when you fall.' },
  tasks: { title: 'No tasks', text: 'This merchant has no task chain.' },
};

export function buildMerchantsModel(
  snap: MetaSnapshot,
  catalog: MetaCatalog,
  vendorId?: string,
  mode: MerchantMode = 'buy'
): ListLedgerModel<MerchantAction> {
  const vendor = catalog.merchantById.get(vendorId ?? '') ?? catalog.merchants[0];
  const loyalty = computeVendorLoyalty(catalog, snap.save, vendor.id);
  const build: Record<MerchantMode, () => ListRowSpec<MerchantAction>[]> = {
    buy: () => buyRows(snap, catalog, vendor),
    sell: () => sellRows(snap, catalog, vendor),
    barter: () => barterRows(snap, catalog, vendor),
    repair: () => repairRows(snap, catalog, vendor),
    tasks: () => taskRows(snap, catalog, vendor),
  };
  const rows = build[mode]();
  const ready = (snap.tasks[vendor.id] ?? []).filter((t) => t.completed && !t.claimed).length;
  return {
    screen: 'merchants',
    banner: { title: 'Merchants', sub: `${vendor.name} · ${vendor.title} · loyalty Lv ${loyalty.level}` },
    tabs: catalog.merchants.map((m) => ({ id: m.id, label: m.name })),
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
    empty: EMPTY[mode],
    costsLabel: mode === 'sell' ? 'Payout' : mode === 'barter' ? 'You give' : 'Price',
    note: mode === 'sell' ? 'Scrap pays gold at the Armory Bench rate.' : vendor.line,
    extraPrompts: mode === 'sell' ? [{ key: 'S', label: 'Scrap', id: 'scrap' }] : undefined,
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
    case 'repair':
      return backend.repairWithMerchant(action.vendorId, action.loc);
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
