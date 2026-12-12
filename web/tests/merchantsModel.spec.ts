// SPEC-0016 §3.2: the Merchants model shapes rows from the snapshot and the meta rules. It never computes a price.
// Pure: Vitest runs in node (reads web/public/poses-bundle.json, the meta catalog).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { quoteSellStack, stashCountOf } from '../src/meta/merchantRules';
import { computeScrapGold, quoteVendorItem, stashCapacityFor } from '../src/meta/rules';
import type { MetaSnapshot } from '../src/meta/types';
import { chitModel, verbPrompt } from '../src/ui/riftcut/listLedgerModel';
import { buildMerchantsModel, MERCHANT_MODES, runMerchantAction, runScrap } from '../src/ui/meta/models/merchantsModel';

const WEB_ROOT = path.resolve(__dirname, '..');
const catalog = parseMetaCatalog(fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));

function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}
const newBackend = (): LocalMetaBackend => new LocalMetaBackend(catalog, memoryStorage());
const withGold = (snap: MetaSnapshot, gold: number): MetaSnapshot => ({ ...snap, save: { ...snap.save, gold } });
const vendor = catalog.merchants[0];

describe('Merchants model: tabs', () => {
  it('has a tab per vendor and Buy · Sell · Barter · Repair · Tasks under it', () => {
    const model = buildMerchantsModel(newBackend().getSnapshot(), catalog, vendor.id, 'buy');
    expect(model.tabs?.map((t) => t.id)).toEqual(catalog.merchants.map((m) => m.id));
    expect(model.activeTab).toBe(vendor.id);
    expect(model.subTabs?.map((t) => t.label)).toEqual(['Buy', 'Sell', 'Barter', 'Repair', 'Tasks']);
    expect(MERCHANT_MODES.map((m) => m.id)).toEqual(['buy', 'sell', 'barter', 'repair', 'tasks']);
  });

  it('falls back to the first vendor for an unknown id', () => {
    expect(buildMerchantsModel(newBackend().getSnapshot(), catalog, 'nobody', 'buy').activeTab).toBe(vendor.id);
  });
});

describe('Merchants model: Buy', () => {
  it('prices every row with quoteVendorItem and marks it short when gold is below the price', () => {
    const snap = newBackend().getSnapshot();
    const model = buildMerchantsModel(withGold(snap, 0), catalog, vendor.id, 'buy');
    const buyable = model.rows.filter((r) => r.state !== 'locked');
    expect(buyable.length).toBeGreaterThan(0);
    for (const r of buyable) {
      const q = quoteVendorItem(catalog, snap.save, vendor.id, r.id);
      expect(r.state).toBe('short');
      expect(r.aside?.text).toBe(`${q.buy.toLocaleString('en-US')} g`);
      expect(chitModel(r.chits![0])).toMatchObject({ need: q.buy.toLocaleString('en-US'), short: true });
      expect(verbPrompt(r)).toMatchObject({ tone: 'coral', enabled: true, willRefuse: true });
    }
  });

  it('is teal when gold covers the price, and a locked row has no chit and a disabled verb', () => {
    const snap = withGold(newBackend().getSnapshot(), 1_000_000);
    const model = buildMerchantsModel(snap, catalog, vendor.id, 'buy');
    for (const r of model.rows) {
      if (r.state === 'locked') {
        expect(r.chits).toEqual([]);
        expect(verbPrompt(r).enabled).toBe(false);
      } else {
        expect(r.state).toBe('ok');
        expect(verbPrompt(r).tone).toBe('teal');
      }
    }
  });

  it('Enter buys through the backend, which takes the quoted gold', () => {
    const backend = newBackend();
    const snap = backend.getSnapshot();
    const row = buildMerchantsModel(snap, catalog, vendor.id, 'buy').rows.find((r) => r.state === 'ok')!;
    const q = quoteVendorItem(catalog, snap.save, vendor.id, row.id);
    const out = runMerchantAction(backend, row.verb!.action);
    expect(out.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(snap.save.gold - q.buy);
  });
});

describe('Merchants model: Sell and Scrap', () => {
  it('lists Vault and Pack items; the payout is the backend quote times the count; S is the scrap prompt', () => {
    const snap = newBackend().getSnapshot();
    const model = buildMerchantsModel(snap, catalog, vendor.id, 'sell');
    expect(model.extraPrompts).toEqual([{ key: 'S', label: 'Scrap', id: 'scrap' }]);
    const sellable = model.rows.filter((r) => r.state === 'ok');
    expect(sellable.length).toBeGreaterThan(0);
    for (const r of sellable) {
      const inst = r.id.startsWith('bag:') ? snap.save.bag[Number(r.id.slice(4))] : snap.save.stash[Number(r.id.slice(6))];
      const q = quoteSellStack(catalog, snap.save, vendor.id, inst!);
      expect(r.aside?.text).toBe(`${q.payout.toLocaleString('en-US')} g`);
    }
    for (const r of model.rows.filter((x) => x.state === 'locked')) expect(verbPrompt(r).enabled).toBe(false);
  });

  it('the S prompt is coral and reads "Confirm scrap" once Scrap is armed', () => {
    const snap = newBackend().getSnapshot();
    expect(buildMerchantsModel(snap, catalog, vendor.id, 'sell', true).extraPrompts).toEqual([{ key: 'S', label: 'Confirm scrap', id: 'scrap', tone: 'coral' }]);
    expect(buildMerchantsModel(snap, catalog, vendor.id, 'buy', true).extraPrompts).toBeUndefined();
  });

  it('lists worn gear as scrap-only rows: no sell verb, scrap value from computeScrapGold, and S scraps it', () => {
    const backend = newBackend();
    backend.ensureCharterStarterKit();
    const snap = backend.getSnapshot();
    const wornSlots = Object.entries(snap.save.worn).filter(([, i]) => i && computeScrapGold(catalog, snap.save, i).canScrap);
    expect(wornSlots.length).toBeGreaterThan(0);
    const model = buildMerchantsModel(snap, catalog, vendor.id, 'sell');
    for (const [slot, inst] of wornSlots) {
      const row = model.rows.find((r) => r.id === `worn:${slot}`)!;
      expect(row, `worn:${slot}`).toBeDefined();
      expect(row.verb?.action).toBeUndefined();
      expect(verbPrompt(row).enabled).toBe(false);
      expect(row.aside?.text).toBe(`${computeScrapGold(catalog, snap.save, inst!).gold.toLocaleString('en-US')} g`);
      expect(row.meta).toMatch(/scrap only/i);
    }
    // the backend agrees: worn gear is not for sale, but it can be scrapped
    const [slot] = wornSlots[0];
    expect(backend.sellToMerchant(vendor.id, `worn:${slot}`).ok).toBe(false);
    const gold = backend.getSnapshot().save.gold;
    const expected = computeScrapGold(catalog, snap.save, snap.save.worn[slot as keyof typeof snap.save.worn]!).gold;
    expect(runScrap(backend, `worn:${slot}`).ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(gold + expected);
  });

  it('Scrap calls scrapItem with the row location and pays computeScrapGold', () => {
    const backend = newBackend();
    const snap = backend.getSnapshot();
    const loc = snap.save.stash.findIndex((i) => i && computeScrapGold(catalog, snap.save, i).canScrap);
    expect(loc).toBeGreaterThanOrEqual(0);
    const expected = computeScrapGold(catalog, snap.save, snap.save.stash[loc]!).gold;
    const out = runScrap(backend, `stash:${loc}`);
    expect(out.ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(snap.save.gold + expected);
  });
});

describe('Merchants model: Barter, Repair, Tasks', () => {
  it('a barter row is short while materials are missing, with one chit per material and a have count from the Vault', () => {
    const snap = newBackend().getSnapshot();
    const hasBarter = catalog.merchants.find((m) => m.barter.length > 0)!;
    const model = buildMerchantsModel(snap, catalog, hasBarter.id, 'barter');
    expect(model.rows).toHaveLength(hasBarter.barter.length);
    for (const [i, r] of model.rows.entries()) {
      expect(['ok', 'short', 'locked']).toContain(r.state);
      if (r.state !== 'locked') expect(r.chits).toHaveLength(hasBarter.barter[i].takes.length);
      expect(r.verb?.action).toEqual({ kind: 'barter', vendorId: hasBarter.id, index: i });
    }
  });

  it('Repair is an empty ledger with the Death-Only Lives line and no repair verbs', () => {
    const backend = newBackend();
    const snap = backend.getSnapshot();
    const worn = { ...snap.save.stash[3]!, livesRemaining: 1, maxLives: 3, dur: [1, 3] as [number, number] };
    const damaged = { ...snap, save: { ...snap.save, stash: snap.save.stash.map((x, i) => (i === 3 ? worn : x)) } };
    for (const s of [snap, damaged]) {
      const model = buildMerchantsModel(s, catalog, vendor.id, 'repair');
      expect(model.rows).toEqual([]);
      expect(model.empty?.text).toBe("Gear doesn't wear out. Lives only drop when you fall (GDD §4.3).");
    }
  });

  it('a barter "have" counts only the open Vault slots, like the backend (stashCountOf)', () => {
    const snap = newBackend().getSnapshot();
    const itemId = 'test_material';
    const cap = stashCapacityFor(catalog, snap.save.stashUpgrades, snap.save.hideoutStations?.vault ?? 1);
    const stash = snap.save.stash.map(() => null) as typeof snap.save.stash;
    while (stash.length <= cap + 2) stash.push(null);
    const base = snap.save.stash.find(Boolean)!;
    stash[0] = { ...base, id: itemId, count: 2 };
    stash[cap + 1] = { ...base, id: itemId, count: 50 }; // past the capacity: the backend ignores it
    expect(stashCountOf(catalog, { ...snap.save, stash }, itemId)).toBe(2);
    expect(stashCountOf(catalog, snap.save, itemId)).toBe(0);
  });

  it('Tasks lists the vendor chain: in progress, locked, accept and claim map to the backend calls', () => {
    const backend = newBackend();
    const snap = backend.getSnapshot();
    const chain = snap.tasks[vendor.id];
    const model = buildMerchantsModel(snap, catalog, vendor.id, 'tasks');
    expect(model.rows).toHaveLength(chain.length);
    expect(model.rows[0].verb?.label).toBe('In progress');
    expect(verbPrompt(model.rows[0]).enabled).toBe(false);
    expect(model.rows[1].state).toBe('locked');

    const calls: string[] = [];
    const spy = { acceptVendorTask: (id: string) => (calls.push(`accept:${id}`), { ok: true }), claimVendorTask: (id: string) => (calls.push(`claim:${id}`), { ok: true }) };
    const patched: MetaSnapshot = {
      ...snap,
      tasks: { ...snap.tasks, [vendor.id]: [{ ...chain[0], accepted: false }, { ...chain[1], unlocked: true, accepted: true, completed: true }, ...chain.slice(2)] },
    };
    const rows = buildMerchantsModel(patched, catalog, vendor.id, 'tasks').rows;
    expect(rows[0].verb?.label).toBe('Accept');
    expect(rows[1].verb?.label).toBe('Claim');
    runMerchantAction(spy as never, rows[0].verb!.action);
    runMerchantAction(spy as never, rows[1].verb!.action);
    expect(calls).toEqual([`accept:${chain[0].def.id}`, `claim:${chain[1].def.id}`]);
  });

  it('shows no contracts: they live in Dive', () => {
    const model = buildMerchantsModel(newBackend().getSnapshot(), catalog, vendor.id, 'tasks');
    expect(JSON.stringify(model)).not.toMatch(/daily|weekly/i);
  });
});
