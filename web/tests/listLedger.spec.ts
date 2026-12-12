// SPEC-0016 AC-1..AC-4 and AC-8: the ListLedger model, the key filter, and the Sanctuary and Class models.
// Pure: Vitest runs in node, so the DOM view is not mounted here (Gate 11 in visual.spec.ts covers it in P3).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { getSkinsForClass } from '../src/meta/skinsCatalog';
import { HIDEOUT_MAX_TIER, hideoutStationUpgradeCost } from '../src/meta/rules';
import { HIDEOUT_STATION_ORDER, type MetaSnapshot } from '../src/meta/types';
import {
  chitModel,
  goldChit,
  ledgerKeyAction,
  PRICE_TBD_CHIT,
  resolveSelection,
  stepIndex,
  verbPrompt,
  type ListRowSpec,
  type RowState,
} from '../src/ui/riftcut/listLedgerModel';
import { buildClassModel, runClassAction, unlockTrack } from '../src/ui/meta/models/classModel';
import { buildSanctuaryModel, runSanctuaryAction } from '../src/ui/meta/models/sanctuaryModel';

const WEB_ROOT = path.resolve(__dirname, '..');
const catalog = parseMetaCatalog(fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8'));

function memoryStorage(): SimpleStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}
const newBackend = (): LocalMetaBackend => new LocalMetaBackend(catalog, memoryStorage());

/** A snapshot with chosen gold and station tiers. The backend is not touched. */
function snapWith(base: MetaSnapshot, gold: number, tiers: Partial<Record<(typeof HIDEOUT_STATION_ORDER)[number], number>> = {}): MetaSnapshot {
  return { ...base, save: { ...base.save, gold, hideoutStations: { ...base.save.hideoutStations, ...tiers } } };
}

const row = (state: RowState, verb = true, navigate = false): Pick<ListRowSpec<string>, 'state' | 'verb'> => ({
  state,
  verb: verb ? { label: 'Do it', action: 'x', navigate } : undefined,
});

describe('SPEC-0016 AC-1: selection wraps', () => {
  it('next at the last of 5 rows gives 0, prev at 0 gives 4', () => {
    expect(stepIndex(5, 4, 1)).toBe(0);
    expect(stepIndex(5, 0, -1)).toBe(4);
    expect(stepIndex(5, 2, 1)).toBe(3);
    expect(stepIndex(5, 2, -1)).toBe(1);
  });

  it('handles an empty list and a single row', () => {
    expect(stepIndex(0, 0, 1)).toBe(0);
    expect(stepIndex(1, 0, 1)).toBe(0);
    expect(stepIndex(1, 0, -1)).toBe(0);
  });

  it('keeps the selected row id across a refresh, else the wanted id, else the clamped position', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(resolveSelection(rows, 'b', 0)).toBe(1);
    expect(resolveSelection(rows, 'gone', 2, 'a')).toBe(0);
    expect(resolveSelection(rows, 'gone', 7)).toBe(2);
    expect(resolveSelection([], 'a', 3)).toBe(0);
  });
});

describe('SPEC-0016 AC-2: row state sets the verb tone and the chits', () => {
  it('ok is teal and enabled; short is coral, enabled and will be refused', () => {
    expect(verbPrompt(row('ok'))).toMatchObject({ tone: 'teal', enabled: true, willRefuse: false });
    expect(verbPrompt(row('short'))).toMatchObject({ tone: 'coral', enabled: true, willRefuse: true });
  });

  it('maxed and locked rows have no enabled verb, unless a maxed row only navigates', () => {
    expect(verbPrompt(row('maxed')).enabled).toBe(false);
    expect(verbPrompt(row('locked')).enabled).toBe(false);
    expect(verbPrompt(row('maxed', true, true))).toMatchObject({ enabled: true, navigate: true, willRefuse: false });
    expect(verbPrompt(row('ok', false)).enabled).toBe(false);
    expect(verbPrompt(undefined).enabled).toBe(false);
  });

  it('marks a chit short when the player has less than the amount needed', () => {
    expect(chitModel(goldChit(500, 499))).toMatchObject({ short: true, need: '500', have: 'have 499 · short 1' });
    expect(chitModel(goldChit(500, 500)).short).toBe(false);
    expect(chitModel(goldChit(1800, 2450))).toMatchObject({ short: false, need: '1,800', have: 'have 2,450' });
    expect(chitModel(PRICE_TBD_CHIT)).toMatchObject({ short: false, icon: 'tag', need: '—', have: 'price TBD' });
  });
});

describe('SPEC-0016 AC-3: keys are ignored in a text field or a rebind capture', () => {
  const asInput = { tagName: 'INPUT' };
  it.each(['q', 'e', 'Enter', 'ArrowUp', 'ArrowDown', 'Escape'])('ignores %s while focus is in a text field', (key) => {
    expect(ledgerKeyAction({ key, target: asInput })).toBeNull();
    expect(ledgerKeyAction({ key, target: { tagName: 'textarea' } })).toBeNull();
    expect(ledgerKeyAction({ key, target: { tagName: 'SELECT' } })).toBeNull();
    expect(ledgerKeyAction({ key, target: { tagName: 'DIV', isContentEditable: true } })).toBeNull();
    expect(ledgerKeyAction({ key }, { rebindCapturing: true })).toBeNull();
  });

  it('maps Q / E / arrows / Enter / Esc and the screen keys when focus is on a button or the page', () => {
    const btn = { tagName: 'BUTTON' };
    expect(ledgerKeyAction({ key: 'q', target: btn })).toBe('prev');
    expect(ledgerKeyAction({ key: 'Q' })).toBe('prev');
    expect(ledgerKeyAction({ key: 'ArrowUp' })).toBe('prev');
    expect(ledgerKeyAction({ key: 'e' })).toBe('next');
    expect(ledgerKeyAction({ key: 'ArrowDown', target: btn })).toBe('next');
    expect(ledgerKeyAction({ key: 'Enter', target: btn })).toBe('confirm');
    expect(ledgerKeyAction({ key: 'Escape' })).toBe('back');
    expect(ledgerKeyAction({ key: 'R' }, { extraKeys: { r: 'reroll' } })).toBe('extra:reroll');
    expect(ledgerKeyAction({ key: 'r' })).toBeNull();
    expect(ledgerKeyAction({ key: 'x' })).toBeNull();
  });

  it('leaves Ctrl, Alt and Meta shortcuts alone', () => {
    expect(ledgerKeyAction({ key: 'e', ctrlKey: true })).toBeNull();
    expect(ledgerKeyAction({ key: 'q', metaKey: true })).toBeNull();
    expect(ledgerKeyAction({ key: 'Enter', altKey: true })).toBeNull();
  });
});

describe('SPEC-0016 AC-4: the Sanctuary model matches hideoutStationUpgradeCost() and the max tier', () => {
  const base = newBackend().getSnapshot();

  it('lists the 6 stations in GDD order with tier pips', () => {
    const model = buildSanctuaryModel(base, catalog);
    expect(model.rows.map((r) => r.id)).toEqual([...HIDEOUT_STATION_ORDER]);
    expect(model.rows).toHaveLength(6);
    expect(model.tabs?.map((t) => t.id)).toEqual(['stations', 'scavengers']);
    for (const r of model.rows) expect(r.aside?.pips).toEqual({ total: HIDEOUT_MAX_TIER, filled: 1 });
  });

  for (const tier of [1, 2, 3]) {
    it(`tier ${tier}: state and gold chit follow the cost and the player's gold`, () => {
      for (const id of HIDEOUT_STATION_ORDER) {
        const cost = tier < HIDEOUT_MAX_TIER ? hideoutStationUpgradeCost(id, tier + 1) : 0;
        for (const gold of [0, Math.max(0, cost - 1), cost, cost + 1000]) {
          const r = buildSanctuaryModel(snapWith(base, gold, { [id]: tier }), catalog).rows.find((x) => x.id === id)!;
          if (tier >= HIDEOUT_MAX_TIER) {
            expect(r.state, `${id} max`).toBe('maxed');
            expect(r.chits).toEqual([]);
            expect(verbPrompt(r).enabled).toBe(false);
            continue;
          }
          const expected: RowState = gold >= cost ? 'ok' : 'short';
          expect(r.state, `${id} t${tier} gold ${gold}`).toBe(expected);
          expect(r.chits).toHaveLength(1);
          const chit = chitModel(r.chits![0]);
          expect(chit).toMatchObject({ icon: 'coin', need: cost.toLocaleString('en-US'), short: gold < cost });
          expect(r.verb?.action).toEqual({ kind: 'upgrade', stationId: id });
          expect(verbPrompt(r).tone).toBe(expected === 'ok' ? 'teal' : 'coral');
        }
      }
    });
  }

  it('Enter on an affordable row upgrades through the backend; on a short row the backend refuses and gold stays', () => {
    const backend = newBackend();
    const cost = hideoutStationUpgradeCost('vault', 2);
    const model = (): ReturnType<typeof buildSanctuaryModel> => buildSanctuaryModel(backend.getSnapshot(), catalog);
    const vault = (): ListRowSpec<never> => model().rows.find((r) => r.id === 'vault') as never;

    const setGold = (g: number): void => void ((backend as unknown as { state: { save: { gold: number } } }).state.save.gold = g);
    setGold(cost + 50);
    const done = runSanctuaryAction(backend, vault().verb?.action as never);
    expect(done.ok).toBe(true);
    expect(backend.getSnapshot().save.hideoutStations.vault).toBe(2);
    expect(backend.getSnapshot().save.gold).toBe(50);
    expect(vault().state).toBe('short'); // next tier costs more than 50 g
    // Drain gold, then the same verb is refused by the backend and the row is short
    setGold(0);
    const r = model().rows.find((x) => x.id === 'armory_bench')!;
    expect(r.state).toBe('short');
    const refused = runSanctuaryAction(backend, r.verb?.action as never);
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/Need \d+g/);
    expect(backend.getSnapshot().save.gold).toBe(0);
  });

  it('shows Scavengers rows: two dispatch runs when idle, the running mission with its time left otherwise', () => {
    const idle = buildSanctuaryModel(base, catalog, 'scavengers', 0);
    expect(idle.rows.map((r) => r.verb?.action)).toEqual([
      { kind: 'dispatch', hours: 2 },
      { kind: 'dispatch', hours: 8 },
    ]);
    expect(idle.rows.every((r) => r.state === 'ok')).toBe(true);

    const running = (completesAtMs: number): MetaSnapshot => ({
      ...base,
      save: { ...base.save, scoutDispatch: { active: true, durationHours: 8, completesAtMs } },
    });
    const now = 1_000_000;
    const waiting = buildSanctuaryModel(running(now + 90 * 60_000), catalog, 'scavengers', now);
    expect(waiting.rows).toHaveLength(1);
    expect(waiting.rows[0]).toMatchObject({ state: 'short', meta: 'Returns in 1 h 30 min' });
    expect(waiting.rows[0].verb?.action).toEqual({ kind: 'claim' });
    expect(waiting.tabs?.find((t) => t.id === 'scavengers')?.count).toBe(1);
    const ready = buildSanctuaryModel(running(now - 1), catalog, 'scavengers', now);
    expect(ready.rows[0].state).toBe('ok');
  });

  it('dispatches and refuses a second run through the backend', () => {
    const backend = newBackend();
    expect(runSanctuaryAction(backend, { kind: 'dispatch', hours: 2 }).ok).toBe(true);
    expect(runSanctuaryAction(backend, { kind: 'dispatch', hours: 8 }).ok).toBe(false);
    const running = buildSanctuaryModel(backend.getSnapshot(), catalog, 'scavengers');
    expect(running.rows).toHaveLength(1);
    expect(runSanctuaryAction(backend, { kind: 'claim' }).ok).toBe(false); // not back yet
  });
});

describe('SPEC-0016 AC-8: the Class model has the unlock track and no passive or skill-tree text', () => {
  const backend = newBackend();
  const snap = backend.getSnapshot();

  it('has 3 class rows with mastery n / 20, XP to next, the equipped skin and a star on the active hero', () => {
    const model = buildClassModel(snap, catalog);
    expect(model.rows.map((r) => r.id)).toEqual(['sword', 'archer', 'wizard']);
    const active = model.rows.find((r) => r.id === snap.save.classId)!;
    expect(active.tile.badge).toEqual({ kind: 'new', glyph: '★' });
    expect(active.state).toBe('maxed');
    expect(active.meta).toContain('active hero');
    expect(verbPrompt(active).enabled).toBe(false);
    expect(active.aside?.text).toMatch(/^\d+ \/ 20$/);
    const other = model.rows.find((r) => r.id !== snap.save.classId)!;
    expect(other.state).toBe('ok');
    expect(other.verb?.action).toEqual({ kind: 'switchHero', classId: other.id });
    for (const r of model.rows) {
      expect(r.meta).toMatch(/\d+ \/ \d+ XP|MAX/);
      expect(r.ledger.bar?.caption).toMatch(/XP|MAX/);
    }
    expect(model.selectId).toBe(snap.save.classId);
  });

  it('builds the unlock track from the catalog: Lv 5 / 10 / 15 requisitions and a Lv 20 mastery skin (coming)', () => {
    const track = unlockTrack(catalog, 'sword', 10);
    expect(track.map((t) => t.level)).toEqual(['Lv 5', 'Lv 10', 'Lv 15', 'Lv 20']);
    expect(track.map((t) => t.done)).toEqual([true, true, false, false]);
    expect(track[0].text).toMatch(/Uncommon weapon requisition at the Armory/);
    expect(track[1].text).toMatch(/Magic/);
    expect(track[2].text).toMatch(/Rare/);
    expect(track[3].text).toBe('Mastery skin (coming)');
    for (const cls of ['archer', 'wizard'] as const) expect(unlockTrack(catalog, cls, 1)).toHaveLength(4);
  });

  it('lists the hero skins: owned equips, locked says how to get it, and nothing mentions a passive or skill tree', () => {
    const model = buildClassModel(snap, catalog);
    const sword = model.rows.find((r) => r.id === 'sword')!;
    const cells = sword.aux!.cells;
    expect(cells).toHaveLength(4);
    const byId = Object.fromEntries(cells.map((c) => [c.id, c]));
    expect(byId['sword:default']).toMatchObject({ owned: true, equipped: true, how: 'Equipped' });
    expect(byId['sword:crimson_oath']).toMatchObject({ owned: true, equipped: false, how: 'Owned' });
    expect(byId['sword:crimson_oath'].action).toEqual({ kind: 'equipSkin', skinId: 'sword:crimson_oath' });
    expect(byId['sword:gilded_warden']).toMatchObject({ owned: false, how: 'In the Store' });
    expect(byId['sword:gilded_warden'].action).toEqual({ kind: 'openStore', skinId: 'sword:gilded_warden' });
    expect(sword.aux!.rule).toBe('Looks only · zero stats');
    expect(sword.aux!.summary).toBe('Equipped: Charter Vanguard');

    expect(JSON.stringify(model)).not.toMatch(/passive|skill tree/i);
    expect(JSON.stringify(unlockTrack(catalog, 'wizard', 20))).not.toMatch(/passive|skill tree/i);
  });

  it('equips an owned skin and switches hero through the backend, with zero stat change', () => {
    const b = newBackend();
    const statsBefore = { ...b.getSnapshot().stats };
    const eq = runClassAction(b, { kind: 'equipSkin', skinId: 'sword:crimson_oath' });
    expect(eq.ok).toBe(true);
    expect(eq.message).toBe('Equipped Crimson Oathbreaker · looks only, zero stats.');
    expect(b.getSnapshot().save.equippedSkins.sword).toBe('sword:crimson_oath');
    expect(b.getSnapshot().stats).toEqual(statsBefore);
    const model = buildClassModel(b.getSnapshot(), catalog);
    expect(model.rows.find((r) => r.id === 'sword')!.aux!.cells.find((c) => c.equipped)!.id).toBe('sword:crimson_oath');

    const refused = runClassAction(b, { kind: 'equipSkin', skinId: 'sword:gilded_warden' });
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/Store/);
    expect(b.getSnapshot().save.equippedSkins.sword).toBe('sword:crimson_oath');

    expect(runClassAction(b, { kind: 'switchHero', classId: 'archer' }).ok).toBe(true);
    expect(b.getSnapshot().save.classId).toBe('archer');
  });

  it('SPEC-0021 AC-75 keeps an inactive hero’s purchase and equipped skin through switches and reloads', () => {
    const storage = memoryStorage();
    const backend = new LocalMetaBackend(catalog, storage);
    const { gold } = backend.getSnapshot().save;
    const skinId = 'archer:frostpine';
    expect(backend.purchaseCosmetic(skinId).ok).toBe(true);
    expect(backend.getSnapshot().save.equippedSkins.archer).toBe('archer:default');
    expect(runClassAction(backend, { kind: 'equipSkin', skinId }).ok).toBe(true);
    expect(backend.getSnapshot().save.classId).toBe('sword');
    expect(backend.getSnapshot().save.classes.archer.skinId).toBe(skinId);
    for (const classId of ['archer', 'sword', 'archer'] as const) {
      expect(runClassAction(backend, { kind: 'switchHero', classId }).ok).toBe(true);
    }
    const snap = new LocalMetaBackend(catalog, storage).getSnapshot();
    expect(snap.save).toMatchObject({ gold, classId: 'archer', activeClassId: 'archer' });
    expect(snap.save.equippedSkins.archer).toBe(skinId);
    expect(snap.save.classes.archer.skinId).toBe(skinId);
    expect(buildClassModel(snap, catalog).rows.find(r => r.id === 'archer')!.aux!.cells)
      .toContainEqual(expect.objectContaining({ id: skinId, owned: true, equipped: true }));
  });

  it('SPEC-0021 AC-75 restores owned legacy choices and rejects unowned or cross-class selections', () => {
    const storage = memoryStorage();
    const save = newBackend().getSnapshot().save;
    save.equippedSkins.sword = 'sword:gilded_warden';
    save.equippedSkins.wizard = 'sword:crimson_oath';
    save.classes.archer.skinId = 'archer:autumn_stalker';
    const { sword, wizard } = save.equippedSkins;
    storage.setItem('riftide_meta_save_v1', JSON.stringify({ save: { ...save, equippedSkins: { sword, wizard } } }));
    const restored = new LocalMetaBackend(catalog, storage).getSnapshot().save;
    expect(restored.equippedSkins).toEqual({ sword: 'sword:default', archer: 'archer:autumn_stalker', wizard: 'wizard:default' });
    expect(restored.unlockedSkins).not.toContain('sword:gilded_warden');
    for (const id of ['sword', 'archer', 'wizard'] as const) {
      expect(restored.classes[id].skinId).toBe(restored.equippedSkins[id]);
    }
  });

  it('opens the Store for a Store skin and toasts (never links) for earn-only skins', () => {
    const b = newBackend();
    expect(runClassAction(b, { kind: 'openStore', skinId: 'archer:nightshade' })).toEqual({
      ok: true,
      navigate: { screen: 'store', skinId: 'archer:nightshade' },
    });

    // Build the picker from a catalog with one mastery and one prestige skin (re-sourced Store skins, restored after).
    const [mastery, prestige] = getSkinsForClass('wizard').filter((x) => x.source === 'store');
    mastery.source = 'mastery';
    prestige.source = 'prestige';
    try {
      const cells = buildClassModel(b.getSnapshot(), catalog).rows.find((r) => r.id === 'wizard')!.aux!.cells;
      for (const skin of [mastery, prestige]) {
        const cell = cells.find((c) => c.id === skin.id)!;
        expect(cell.owned, skin.id).toBe(false);
        expect(cell.howKind, skin.id).toBe(skin.source);
        expect(cell.action.kind, skin.id).toBe('earnOnly');
        expect(JSON.stringify(cell), skin.id).not.toMatch(/openStore|"store"/);
        const toast = runClassAction(b, cell.action);
        expect(toast, skin.id).toMatchObject({ ok: true, title: 'Earn only' });
        expect(toast.message, skin.id).toMatch(/earn only/);
        expect(toast.navigate, skin.id).toBeUndefined();
      }
      // a plain Store skin in another class's picker still links to the Store
      const archer = buildClassModel(b.getSnapshot(), catalog).rows.find((r) => r.id === 'archer')!.aux!.cells;
      expect(archer.find((c) => c.id === 'archer:nightshade')!.action).toEqual({ kind: 'openStore', skinId: 'archer:nightshade' });
    } finally {
      mastery.source = 'store';
      prestige.source = 'store';
    }
  });
});
