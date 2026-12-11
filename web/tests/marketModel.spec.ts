// SPEC-0016 §3.2: the Market model (Browse · Sell · My listings · Mailbox). Tax and slots come from the Trade Post rules.
// Pure: Vitest runs in node (reads web/public/poses-bundle.json, the meta catalog).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { isItemExtracted, tradePostRulesForTier, tradePostTaxGold } from '../src/meta/rules';
import type { MetaSnapshot } from '../src/meta/types';
import { chitModel, ledgerKeyAction, verbPrompt } from '../src/ui/riftcut/listLedgerModel';
import { suggestedPrice } from '../src/meta/marketRules';
import { buildMarketModel, marketUnlocked, runMarketAction } from '../src/ui/meta/models/marketModel';

const WEB_ROOT = path.resolve(__dirname, '..');
const catalog = parseMetaCatalog(fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));

function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}
function openBackend(): LocalMetaBackend {
  const b = new LocalMetaBackend(catalog, memoryStorage());
  b.unlockOfflineMarketSandbox();
  return b;
}
const withGold = (snap: MetaSnapshot, gold: number): MetaSnapshot => ({ ...snap, save: { ...snap.save, gold } });

describe('Market model: lock and tabs', () => {
  it('needs a Verified Raider or the offline sandbox', () => {
    const b = new LocalMetaBackend(catalog, memoryStorage());
    expect(marketUnlocked(b.getSnapshot(), catalog)).toBe(false);
    b.unlockOfflineMarketSandbox();
    expect(marketUnlocked(b.getSnapshot(), catalog)).toBe(true);
  });

  it('has Browse · Sell · My listings · Mailbox with counts, and the Trade Post tier in the banner', () => {
    const snap = openBackend().getSnapshot();
    const model = buildMarketModel(snap, catalog);
    expect(model.tabs?.map((t) => t.label)).toEqual(['Browse', 'Sell', 'My listings', 'Mailbox']);
    expect(model.tabs?.[0].count).toBe(snap.market.listings.length);
    const tp = tradePostRulesForTier(catalog, snap.save.hideoutStations?.trade_post ?? 1);
    expect(model.banner.sub).toContain(`${tp.listingSlots} slots`);
    expect(model.banner.sub).toContain(`${Math.round(tp.taxBps / 100)}% tax`);
  });
});

describe('Market model: Browse', () => {
  it('sorts by unit price, marks a listing short when gold is below the total, and totals by quantity', () => {
    const snap = openBackend().getSnapshot();
    const model = buildMarketModel(withGold(snap, 0), catalog, 'browse');
    const prices = model.rows.map((r) => snap.market.listings.find((l) => `listing-${l.id}` === r.id)!.unitPrice);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    for (const r of model.rows) {
      expect(r.state).toBe('short');
      expect(chitModel(r.chits![0]).short).toBe(true);
    }
    const stack = snap.market.listings.find((l) => l.count > 1)!;
    const rich = buildMarketModel(withGold(snap, 100000), catalog, 'browse', { [`listing-${stack.id}`]: { qty: 3 } });
    const stackRow = rich.rows.find((r) => r.id === `listing-${stack.id}`)!;
    expect(stackRow.inputs).toEqual([{ id: 'qty', label: 'Quantity', value: 3, min: 1, max: stack.count }]);
    expect(chitModel(stackRow.chits![0]).need).toBe((3 * stack.unitPrice).toLocaleString('en-US'));
    expect(stackRow.verb?.action).toEqual({ kind: 'buy', listingId: stack.id, count: 3 });
  });

  it('the field value and the action are the clamped quantity (above the stack, or below one); the view keeps the typed text while focused', () => {
    const snap = withGold(openBackend().getSnapshot(), 100000);
    const stack = snap.market.listings.find((l) => l.count > 1)!;
    const id = `listing-${stack.id}`;
    const over = buildMarketModel(snap, catalog, 'browse', { [id]: { qty: 999 } }).rows.find((r) => r.id === id)!;
    expect(over.inputs![0].value).toBe(stack.count);
    expect(over.verb?.action).toEqual({ kind: 'buy', listingId: stack.id, count: stack.count });
    const under = buildMarketModel(snap, catalog, 'browse', { [id]: { qty: 0 } }).rows.find((r) => r.id === id)!;
    expect(under.verb?.action).toEqual({ kind: 'buy', listingId: stack.id, count: 1 });
  });

  it('Buy calls the backend: the bought item arrives in the Mailbox and gold drops by the total', () => {
    const backend = openBackend();
    const snap = backend.getSnapshot();
    const row = buildMarketModel(snap, catalog, 'browse').rows.find((r) => r.state === 'ok')!;
    const listing = snap.market.listings.find((l) => `listing-${l.id}` === row.id)!;
    expect(runMarketAction(backend, row.verb!.action).ok).toBe(true);
    const after = backend.getSnapshot();
    expect(after.save.gold).toBe(snap.save.gold - listing.unitPrice);
    expect(buildMarketModel(after, catalog, 'mail').rows.length).toBeGreaterThan(0);
  });
});

describe('Market model: Browse search', () => {
  it('filters listings by item name, case-insensitively, and says so when nothing matches', () => {
    const snap = openBackend().getSnapshot();
    const all = buildMarketModel(snap, catalog, 'browse').rows;
    expect(all.length).toBeGreaterThan(1);
    const name = catalog.items.get(snap.market.listings.find((l) => `listing-${l.id}` === all[0].id)!.itemId)!.name;
    const hit = buildMarketModel(snap, catalog, 'browse', {}, name.toUpperCase());
    expect(hit.rows.length).toBeGreaterThan(0);
    expect(hit.rows.length).toBeLessThanOrEqual(all.length);
    expect(hit.search).toEqual({ value: name.toUpperCase(), placeholder: 'Search listings…', label: 'Search listings by item name' });
    const none = buildMarketModel(snap, catalog, 'browse', {}, 'zzzz');
    expect(none.rows).toEqual([]);
    expect(none.empty?.title).toBe('No matches');
    expect(buildMarketModel(snap, catalog, 'sell', {}, 'zzzz').search).toBeUndefined();
  });
});

describe('Market model: Sell', () => {
  it('lists only Extracted, marketable Vault items; the net is the gross minus the Trade Post tax', () => {
    const snap = openBackend().getSnapshot();
    const model = buildMarketModel(snap, catalog, 'sell');
    expect(model.rows.length).toBeGreaterThan(0);
    const tier = snap.save.hideoutStations?.trade_post ?? 1;
    for (const r of model.rows) {
      const inst = snap.save.stash[Number(r.id.slice('stash:'.length))]!;
      expect(isItemExtracted(inst)).toBe(true);
      const action = r.verb!.action as { kind: 'list'; unitPrice: number; count: number };
      const gross = action.unitPrice * action.count;
      const net = gross - tradePostTaxGold(catalog, gross, tier);
      expect(chitModel(r.chits!.find((c) => c.id === 'net')!).need).toBe(net.toLocaleString('en-US'));
    }
  });

  it('the price and quantity are inputs, clamped to the catalog price bounds, and typing is not a hub key', () => {
    const snap = openBackend().getSnapshot();
    const first = buildMarketModel(snap, catalog, 'sell').rows[0];
    const price = first.inputs!.find((i) => i.id === 'price')!;
    expect(price.min).toBe(catalog.market.minPrice);
    expect(price.max).toBe(catalog.market.maxPrice);
    // The model carries the clamped price. A half-typed "1" on the way to "120" stays in the focused field because
    // the view does not rewrite a focused field (listLedgerView.spec.ts); the action already uses the clamp.
    const typed = buildMarketModel(snap, catalog, 'sell', { [first.id]: { price: 1 } }).rows[0];
    expect(typed.inputs!.find((i) => i.id === 'price')!.value).toBe(catalog.market.minPrice);
    expect(typed.verb?.action).toMatchObject({ kind: 'list', unitPrice: catalog.market.minPrice });
    const huge = buildMarketModel(snap, catalog, 'sell', { [first.id]: { price: 99999999 } }).rows[0];
    expect(huge.verb?.action).toMatchObject({ kind: 'list', unitPrice: catalog.market.maxPrice });
    expect(ledgerKeyAction({ key: 'e', target: { tagName: 'INPUT' } })).toBeNull();
    expect(ledgerKeyAction({ key: 'Enter', target: { tagName: 'INPUT' } })).toBeNull();
    expect(suggestedPrice(100, catalog.market.minPrice)).toBe(115);
  });

  it('listing goes through the backend and shows under My listings; a full set of slots turns the row short', () => {
    const backend = openBackend();
    const row = buildMarketModel(backend.getSnapshot(), catalog, 'sell').rows[0];
    expect(verbPrompt(row).tone).toBe('teal');
    expect(runMarketAction(backend, row.verb!.action).ok).toBe(true);
    const snap = backend.getSnapshot();
    expect(buildMarketModel(snap, catalog, 'listings').rows).toHaveLength(1);
    const next = buildMarketModel(snap, catalog, 'sell').rows[0];
    const tp = tradePostRulesForTier(catalog, snap.save.hideoutStations?.trade_post ?? 1);
    if (tp.listingSlots === 1) expect(next.state).toBe('short');
    expect(next.chits!.find((c) => c.id === 'slots')!.need).toBe(`1/${tp.listingSlots}`);
  });
});

describe('Market model: My listings and Mailbox', () => {
  it('cancel is the backend call, and an empty mailbox shows the empty text', () => {
    const backend = openBackend();
    const listing = buildMarketModel(backend.getSnapshot(), catalog, 'sell').rows[0];
    runMarketAction(backend, listing.verb!.action);
    const mine = buildMarketModel(backend.getSnapshot(), catalog, 'listings').rows[0];
    expect(mine.verb?.label).toBe('Cancel listing');
    expect(runMarketAction(backend, mine.verb!.action).ok).toBe(true);
    expect(buildMarketModel(backend.getSnapshot(), catalog, 'listings').rows).toEqual([]);
    const empty = buildMarketModel(new LocalMetaBackend(catalog, memoryStorage()).getSnapshot(), catalog, 'mail');
    expect(empty.rows).toEqual([]);
    expect(empty.empty?.title).toBe('Mailbox is empty');
  });
});
