import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { buildInitialLocalBlob } from '../src/meta/localInventory';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import type { OnlineClient, OnlineLobbyState } from '../src/sim/onlineClient';

// #79 measures the current rules. These prices and capacities are not a new balance target.
const catalog = parseMetaCatalog(fs.readFileSync(path.resolve(__dirname, '../public/poses-bundle.json'), 'utf8'));
const rows = [
  { gold: 2000, item: 'marrow_shard', count: 3, slots: 300 },
  { gold: 6000, item: 'silver_chalice', count: 4, slots: 360 },
  { gold: 15000, item: 'gilded_seal', count: 3, slots: 480 },
];
const marker = { id: 'healing_potion', count: 1, uid: 101, fir: true, extracted: true };

function account(gold: number, tier = 1, upgrades = 0, materials = true) {
  const initial = buildInitialLocalBlob(catalog, 'kael');
  const { save } = initial;
  save.gold = gold;
  save.hideoutStations.vault = tier;
  save.stashUpgrades = upgrades;
  save.stash.fill(null);
  save.stash[0] = marker;
  let slot = 1;
  for (const row of rows.slice(upgrades)) {
    for (let i = 0; i < row.count; i++) {
      if (!materials && i === 0) continue;
      save.stash[slot] = { id: row.item, count: 1, uid: 101 + slot };
      slot++;
    }
  }
  const data = new Map([['riftide_meta_save_v1', JSON.stringify(initial)]]);
  const storage: SimpleStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
  return () => new LocalMetaBackend(catalog, storage);
}

describe('VaultParity — #79', () => {
  it('charges the local station prices without adding rows and refuses tier 4', () => {
    const reload = account(2400);
    for (const [tier, gold] of [[1, 2400], [2, 1800], [3, 0]]) {
      const local = reload();
      expect(local.getSnapshot()).toMatchObject({
        stashCapacity: 240, save: { gold, stashUpgrades: 0, hideoutStations: { vault: tier } },
      });
      if (tier < 3) expect(local.upgradeHideoutStation('vault').ok).toBe(true);
    }
    const rich = account(50000, 3);
    const before = rich().getSnapshot().save;
    expect(rich().upgradeHideoutStation('vault').ok).toBe(false);
    expect(rich().getSnapshot().save).toEqual(before);
  });

  it.each([[1, 599], [2, 1799]])('refuses a station purchase at tier %i with %i gold', (tier, gold) => {
    const reload = account(gold, tier);
    const local = reload();
    const before = structuredClone(local.getSnapshot().save);
    expect(local.upgradeHideoutStation('vault').ok).toBe(false);
    expect(local.getSnapshot().save).toEqual(before);
    expect(reload().getSnapshot().save).toEqual(before);
  });

  it.each([1, 2, 3])('TiersRowsAndReload at Vault tier %i', tier => {
    const reload = account(50000, tier);
    let last = 239;
    expect(reload().moveSlot('stash:0', 'stash:239').ok).toBe(true);
    for (const [index, row] of rows.entries()) {
      const local = reload();
      expect(local.moveSlot(`stash:${last}`, `stash:${last + 1}`).ok).toBe(false);
      const before = local.getSnapshot().save;
      expect(before.stash.filter(it => it?.id === row.item)).toHaveLength(row.count);
      expect(local.upgradeStash().ok).toBe(true);
      const expanded = reload();
      const { save, stashCapacity } = expanded.getSnapshot();
      expect(stashCapacity).toBe(row.slots);
      expect(save.stashUpgrades).toBe(index + 1);
      expect(save.gold).toBe(before.gold - row.gold);
      expect(save.stash.filter(it => it?.id === row.item)).toHaveLength(0);
      expect(expanded.moveSlot(`stash:${last}`, `stash:${row.slots - 1}`).ok).toBe(true);
      last = row.slots - 1;
    }
    const full = reload();
    expect(full.getSnapshot().save.stash[479]).toEqual(marker);
    expect(full.moveSlot('stash:479', 'stash:480').ok).toBe(false);
    expect(full.upgradeStash().ok).toBe(false);
    expect(reload().getSnapshot().save.stash.filter(Boolean)).toEqual([marker]);
  });

  it.each(rows.map((row, index) => ({ ...row, index })))('refuses incomplete payment for $slots slots', row => {
    for (const enoughGold of [true, false]) {
      const reload = account(enoughGold ? row.gold : row.gold - 1, 1, row.index, !enoughGold);
      const local = reload();
      const before = structuredClone(local.getSnapshot().save);
      expect(local.upgradeStash().ok).toBe(false);
      expect(local.getSnapshot().save).toEqual(before);
      expect(reload().getSnapshot().save).toEqual(before);
    }
  });

  it.each(['flat', 'nested'])('LegacySavesKeepItems in the online client with %s station fields', format => {
    const local = account(1000)();
    const before = structuredClone(local.getSnapshot().save);
    const state: OnlineLobbyState = {
      status: 'connected', serverUrl: '', you: 'kael', squad: [], fill: false, invites: [], online: [], friends: [],
      friendRequestsIn: [], friendRequestsOut: [], queueSquads: 0, queueSecondsLeft: 0, lastError: '', lastResultSummary: '',
      saveRev: 1, saveJson: null, skillsJson: null, marketJson: null, raidPort: 0, raidTicket: '', raidFloor: '', rejoining: false,
    };
    const sendAccountOp = vi.fn(() => true);
    const client = new HybridMetaBackend(local, { getState: () => state, sendAccountOp } as unknown as OnlineClient);
    for (const tier of [1, 2, 3]) {
      const station = format === 'flat' ? { hideout_vault: tier } : { hideout_stations: { vault: tier } };
      for (const [stash_upgrades, slots] of [240, 300, 360, 480].entries()) {
        const stash = Array.from({ length: slots }, (_, i) => ({ ...marker, uid: 1000 + i }));
        client.onOnlineLobbyUpdate({ ...state, saveRev: ++state.saveRev, saveJson: { ...station, stash_upgrades, stash } });
        const snap = client.getSnapshot();
        expect(snap.mode).toBe('online');
        expect(snap.save.hideoutStations.vault).toBe(tier);
        expect(snap.stashCapacity).toBe(slots);
        expect(snap.save.stash.map(it => it?.uid)).toEqual(stash.map(it => it.uid));
      }
    }
    client.upgradeHideoutStation('vault');
    client.upgradeStash();
    expect(sendAccountOp.mock.calls).toEqual([['upgrade_station', { station: 'vault' }], ['stash_upgrade', {}]]);
    expect(local.getSnapshot().save).toEqual(before);
  });
});
