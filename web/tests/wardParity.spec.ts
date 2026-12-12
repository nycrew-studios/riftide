import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import type { RaidSettlementInput } from '../src/meta/types';

const catalog = parseMetaCatalog(fs.readFileSync(path.resolve(__dirname, '../public/poses-bundle.json'), 'utf8'));
const raid: RaidSettlementInput = {
  outcome: 'extracted', mapId: 'citadel_grounds', classId: 'player', elapsedSec: 240,
  kills: 0, playerKills: 0, damageDealt: 0, seamsTorn: 0, wornAfter: {}, bagAfter: [], haulValue: 0,
};

// #79. Use actual purchases so the Ward tier and Safe Pocket size change together.
function purchaseWard(tier: number) {
  const save = { gold: 2000, stash: Array(catalog.stash.maxSlots).fill(null) };
  const data = new Map([['riftide_meta_save_v1', JSON.stringify({ save })]]);
  const storage: SimpleStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
  const backend = new LocalMetaBackend(catalog, storage);
  for (let level = 2; level <= tier; level++) {
    expect(backend.upgradeHideoutStation('ward_shrine').ok).toBe(true);
  }
  const reload = () => new LocalMetaBackend(catalog, storage);
  return { backend: reload(), reload };
}

describe('WardParity.DeathAndExtract', () => {
  it.each([
    { tier: 1, gold: 2000, deathXp: 40 },
    { tier: 2, gold: 1500, deathXp: 48 },
    { tier: 3, gold: 0, deathXp: 55 },
  ])('settles 100 raw XP and protects the purchased slots at tier $tier', ({ tier, gold, deathXp }) => {
    const { backend, reload } = purchaseWard(tier);
    expect(backend.getSnapshot().save).toMatchObject({
      gold, hideoutStations: { ward_shrine: tier }, safePocketSlots: tier,
    });
    // Two player kills at 50 XP each. Keep loot out of the XP comparison.
    const kills = { ...raid, kills: 2, playerKills: 2 };
    const death = backend.settleRaid({ ...kills, outcome: 'fallen' });
    expect(death.xpEarned).toBe(deathXp);
    expect(reload().getSnapshot().save.xp).toBe(death.xpBefore + deathXp);
    const extract = backend.settleRaid(kills);
    expect(extract.xpEarned).toBe(180);
    expect(reload().getSnapshot().save.xp).toBe(death.xpAfter + 180);

    const ids = ['marrow_shard', 'bell_sigil_castle', 'healing_potion', 'bell_relic'];
    const loss = backend.settleRaid({
      ...raid, outcome: 'fallen',
      bagAfter: ids.map(id => ({ id, count: 1, fir: true, extracted: true })),
    });
    const kept = ids.slice(0, tier).map(id => ({ id, count: 1, fir: false, extracted: false }));
    expect(loss.safePocketItems).toMatchObject(kept);
    expect(reload().getSnapshot().save.stash.filter(Boolean)).toMatchObject(kept);
    expect(loss.lostItems.map(item => item.id)).toEqual(ids.slice(tier));
  });
});

describe('SPEC-0021 AC-77 local death records', () => {
  it('reports only post-wear drops, retains the home stack and credits the exact scrap once', () => {
    const { backend, reload } = purchaseWard(1);
    backend.settleRaid({ ...raid, wornAfter: {
      weapon: { id: 'foundry_blade', count: 1, livesRemaining: 1, maxLives: 4 },
      utility_1: { id: 'healing_potion', count: 5 },
    } });
    const before = backend.getSnapshot().save.gold;
    const dropped = [
      { id: 'iron_barbute', count: 1, uid: 48, livesRemaining: 2, maxLives: 3 },
      { id: 'healing_potion', count: 2, uid: 49 },
      { id: 'silver_chalice', count: 3, uid: 50 },
    ];
    const home = { id: 'marrow_shard', count: 1, fir: true, extracted: true };
    const result = backend.settleRaid({
      ...raid, outcome: 'fallen', bagAfter: [home],
      localLoss: { dropped, shattered: ['foundry_blade'], scrapGold: 37 },
    });
    expect(result.lossRecorded).toBe(true);
    expect(result.lostItems).toEqual(dropped);
    expect(result.shatteredItems).toEqual([catalog.items.get('foundry_blade')!.name]);
    expect(result.shatterGold).toBe(37);
    expect(result.safePocketItems).toMatchObject([{ ...home, fir: false, extracted: false }]);
    const legacy = purchaseWard(1).backend.settleRaid({ ...raid, outcome: 'fallen', bagAfter: [home] });
    expect(result.xpEarned).toBe(legacy.xpEarned);
    expect(legacy.lossRecorded).toBeUndefined();
    expect(backend.getSnapshot().save.gold).toBe(before + 37);
    const saved = reload().getSnapshot().save;
    expect(saved.gold).toBe(before + 37);
    expect(saved.stash.filter(Boolean)).toMatchObject([{ id: home.id, count: 1, extracted: false }]);
    expect(saved.bag.filter(Boolean)).toEqual([]);
    expect(Object.values(saved.worn).filter(Boolean)).toEqual([]);
    expect(saved.classes.sword.worn).toEqual(saved.worn);
  });

  it('treats an empty record as final even when a stale loadout would shatter', () => {
    const { backend, reload } = purchaseWard(1);
    const stale = { weapon: { id: 'foundry_blade', count: 1, livesRemaining: 1, maxLives: 4 } };
    backend.settleRaid({ ...raid, wornAfter: stale });
    const before = backend.getSnapshot().save.gold;
    const result = backend.settleRaid({
      ...raid, outcome: 'fallen', localLoss: { dropped: [], shattered: [], scrapGold: 0 },
    });
    expect(result).toMatchObject({ lossRecorded: true, lostItems: [], shatterGold: 0 });
    expect(result.shatteredItems).toBeUndefined();
    const saved = reload().getSnapshot().save;
    expect(saved.gold).toBe(before);
    expect(saved.worn.weapon).toBeNull();
    expect(saved.classes.sword.worn.weapon).toBeNull();
  });
});

// #79. Local XP uses only the final inventory. Replace these observations
// when the client accepts the simulation's first-pickup ledger.
describe('LootParity.LocalFinalBag', () => {
  it.each([1, 2, 3])('counts carried items and stack units at Ward tier %i', tier => {
    const { backend } = purchaseWard(tier);
    const potion = { id: 'healing_potion', count: 1 };
    expect(backend.settleRaid(raid).xpEarned).toBe(30);
    expect(backend.settleRaid({ ...raid, bagAfter: [{ ...potion, origin: 'vault' }] }).xpEarned).toBe(33);
    expect(backend.settleRaid({ ...raid, bagAfter: [{ ...potion, origin: 'raid', count: 3 }] }).xpEarned).toBe(39);
    expect(backend.settleRaid({ ...raid, wornAfter: { utility_1: { ...potion, origin: 'raid' } } }).xpEarned).toBe(30);
  });
});
