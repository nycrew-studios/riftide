// SPEC-0016 AC-6: the Store model never prices a mastery / prestige skin and never uses gold for a price.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { COSMETIC_SKINS, getSkinsForClass } from '../src/meta/skinsCatalog';
import { chitModel, verbPrompt } from '../src/ui/riftcut/listLedgerModel';
import { buildStoreModel, EMPTY_SHELF_TEXT, NO_P2W_LINE, runStoreAction } from '../src/ui/meta/models/storeModel';

const WEB_ROOT = path.resolve(__dirname, '..');
const catalog = parseMetaCatalog(fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));

function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}
const newBackend = (): LocalMetaBackend => new LocalMetaBackend(catalog, memoryStorage());

describe('SPEC-0016 AC-6: Store model from the catalog', () => {
  it('lists the 12 hero skins grouped by class, with starters shown as owned', () => {
    const snap = newBackend().getSnapshot();
    const model = buildStoreModel(snap, catalog);
    expect(model.rows).toHaveLength(COSMETIC_SKINS.length);
    expect(model.rows.map((r) => r.group?.id)).toEqual([
      ...Array(4).fill('sword'),
      ...Array(4).fill('archer'),
      ...Array(4).fill('wizard'),
    ]);
    expect(model.rows[0].group?.remit).toBe('2 of 4 owned');
    const starter = model.rows.find((r) => r.id === 'sword:default')!;
    expect(starter.state).toBe('maxed');
    expect(starter.aside?.label).toBe('Owned · equip in Class');
    // buyable skins come first inside a class, owned after them
    expect(model.rows.slice(0, 4).map((r) => r.state)).toEqual(['ok', 'ok', 'maxed', 'maxed']);
  });

  it('a store skin that is not owned is teal with the price TBD chit and a Buy verb; the chit is a tag, never gold', () => {
    const model = buildStoreModel(newBackend().getSnapshot(), catalog);
    const buyable = model.rows.filter((r) => r.state === 'ok');
    expect(buyable).toHaveLength(6);
    for (const r of buyable) {
      expect(r.aside?.label).toBe('— · price TBD');
      expect(r.aside?.tone).toBeUndefined(); // never gold
      expect(r.verb).toMatchObject({ label: 'Buy', action: { kind: 'buy', skinId: r.id } });
      expect(verbPrompt(r)).toMatchObject({ tone: 'teal', enabled: true });
      const chits = r.chits!.map(chitModel);
      expect(chits).toEqual([{ id: 'price', name: 'Price', icon: 'tag', art: undefined, need: '—', have: 'price TBD', short: false }]);
    }
    expect(model.note).toBe(NO_P2W_LINE);
  });

  it('no row anywhere uses a gold chit, a gold aside or "g" prices', () => {
    const snap = newBackend().getSnapshot();
    for (const tab of ['hero', 'extra'] as const) {
      const model = buildStoreModel(snap, catalog, tab);
      for (const r of model.rows) {
        for (const c of r.chits ?? []) {
          expect(c.icon).not.toBe('coin');
          expect(c.id).not.toBe('gold');
        }
        // The whole row, ledger facts included: no "120 g" amount, no gold coin glyph or chit.
        const json = JSON.stringify(r);
        expect(json, r.id).not.toMatch(/\d\s?g\b/);
        expect(json, r.id).not.toMatch(/"icon":"coin"|"id":"gold"|\bcoin\b/i);
        expect(r.aside?.tone, r.id).not.toBe('gold');
      }
      expect(model.purse).toBeUndefined();
    }
  });

  it('a mastery or prestige skin is locked: "Earn in game", no price, no chit, no Buy verb', () => {
    const target = getSkinsForClass('wizard').find((s) => s.source === 'store')!;
    for (const source of ['mastery', 'prestige'] as const) {
      target.source = source;
      try {
        const model = buildStoreModel(newBackend().getSnapshot(), catalog);
        const r = model.rows.find((x) => x.id === target.id)!;
        expect(r.state, source).toBe('locked');
        expect(r.aside).toEqual({ label: 'Earn in game', tone: 'muted' });
        expect(r.chits).toEqual([]);
        expect(r.verb?.action).toBeUndefined();
        expect(verbPrompt(r)).toMatchObject({ enabled: false, tone: 'none' });
        expect(r.ledger.facts.find(([k]) => k === 'Get it')?.[1]).toMatch(/Earn only, never sold/);
        const json = JSON.stringify(r);
        expect(json).not.toMatch(/TBD|"buy"/);
        expect(r.verb?.label).not.toMatch(/buy/i);
        expect(json).not.toMatch(/\d\s?g\b|"icon":"coin"|"id":"gold"/);
        expect(r.aside?.tone).toBe('muted');
      } finally {
        target.source = 'store';
      }
    }
  });

  it('an owned skin is brass: "Owned · equip in Class", and Enter opens Class on that hero and skin', () => {
    const backend = newBackend();
    const gold = backend.getSnapshot().save.gold;
    expect(runStoreAction(backend, { kind: 'buy', skinId: 'sword:gilded_warden' }).ok).toBe(true);
    expect(backend.getSnapshot().save.gold).toBe(gold);

    const model = buildStoreModel(backend.getSnapshot(), catalog);
    const r = model.rows.find((x) => x.id === 'sword:gilded_warden')!;
    expect(r.state).toBe('maxed');
    expect(r.aside?.label).toBe('Owned · equip in Class');
    expect(r.chits).toEqual([]);
    expect(verbPrompt(r)).toMatchObject({ enabled: true, navigate: true });
    expect(runStoreAction(backend, r.verb?.action)).toEqual({
      ok: true,
      navigate: { screen: 'class', heroClass: 'sword', skinId: 'sword:gilded_warden' },
    });
    // bought, not equipped: equipping is a separate step in Class
    expect(backend.getSnapshot().save.equippedSkins.sword).toBe('sword:default');
    // a second Buy is refused by the backend
    expect(runStoreAction(backend, { kind: 'buy', skinId: 'sword:gilded_warden' }).ok).toBe(false);
  });

  it('Weapon skins & VFX is an empty ledger: "Nothing on the shelf yet."', () => {
    const model = buildStoreModel(newBackend().getSnapshot(), catalog, 'extra');
    expect(model.rows).toEqual([]);
    expect(model.empty).toEqual({ title: 'Weapon skins & VFX', text: EMPTY_SHELF_TEXT });
    expect(EMPTY_SHELF_TEXT).toBe('Nothing on the shelf yet.');
    expect(model.activeTab).toBe('extra');
    expect(model.tabs?.map((t) => [t.id, t.count])).toEqual([['hero', 12], ['extra', 0]]);
  });

  it('selects the deep-linked skin id and shows the preview and the no-stats fact in its ledger', () => {
    const model = buildStoreModel(newBackend().getSnapshot(), catalog, 'hero', 'archer:nightshade');
    expect(model.selectId).toBe('archer:nightshade');
    const r = model.rows.find((x) => x.id === 'archer:nightshade')!;
    expect(r.ledger.preview).toMatchObject({ splash: 'archer', tint: '#9c92d8' });
    expect(r.ledger.facts).toContainEqual(['Stats', 'None. Looks only: same hitboxes, sounds and silhouette.']);
    expect(r.ledger.kicker).toBe('Hero skin · Ranger · Relic');
  });
});
