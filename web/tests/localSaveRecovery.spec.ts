import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend } from '../src/meta/localBackend';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import type { OnlineClient, OnlineLobbyState } from '../src/sim/onlineClient';

const catalog = parseMetaCatalog(fs.readFileSync(path.resolve(__dirname, '../public/poses-bundle.json'), 'utf8'));
const key = 'riftide_meta_save_v1';

function memory(raw?: string) {
  const data = new Map<string, string>();
  if (raw !== undefined) data.set(key, raw);
  return {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: vi.fn((name: string, value: string) => { data.set(name, value); }),
  };
}

describe('#23 · local raid item identity', () => {
  const firstRaidUid = 0x80000001;
  const gear = { id: 'arming_sword', count: 1, uid: firstRaidUid, extracted: true,
    rarity: 5, perks: [3, 7, 1], mythicPassiveId: 2, livesRemaining: 2, maxLives: 4 };
  const raid = {
    outcome: 'extracted', mapId: 'citadel_grounds', classId: 'player', elapsedSec: 300, kills: 0,
    playerKills: 0, damageDealt: 0, seamsTorn: 0, haulValue: 0,
  } as const;

  it('assigns a permanent ID to worn loot and keeps it across a second extraction', () => {
    const storage = memory();
    const backend = new LocalMetaBackend(catalog, storage);
    const report = backend.settleRaid({ ...raid, bagAfter: [], wornAfter: { weapon: gear } });
    const weapon = backend.getSnapshot().save.worn.weapon!;
    expect(weapon.uid).toBeGreaterThan(0);
    expect(weapon.uid).toBeLessThan(0x80000000);
    expect(weapon).toMatchObject({ ...gear, uid: weapon.uid, dur: [2, 4] });
    expect(report.keptItems.find(item => item.id === gear.id)?.uid).toBe(weapon.uid);
    expect(gear.uid).toBe(firstRaidUid);
    const again = new LocalMetaBackend(catalog, storage);
    again.settleRaid({ ...raid, bagAfter: [], wornAfter: { weapon } });
    const save = new LocalMetaBackend(catalog, storage).getSnapshot().save;
    expect(save.worn.weapon).toEqual(weapon);
    expect(save.classes.sword.worn.weapon).toEqual(weapon);
  });

  it('wraps the local counter below the raid range and skips occupied starter IDs', () => {
    const save = new LocalMetaBackend(catalog, memory()).getSnapshot().save;
    const storage = memory(JSON.stringify({ save, nextUid: 0x7fffffff }));
    const backend = new LocalMetaBackend(catalog, storage);
    backend.settleRaid({ ...raid, bagAfter: [], wornAfter: {
      weapon: gear, head: { id: 'iron_barbute', count: 1, uid: firstRaidUid + 1 },
    } });
    const { worn } = backend.getSnapshot().save;
    const ids = [worn.weapon!.uid!, worn.head!.uid!];
    expect(ids.every(uid => uid > 0 && uid < 0x80000000)).toBe(true);
    expect(new Set(ids).size).toBe(2);
    for (const item of [...Object.values(save.worn), ...save.stash]) {
      if (item) expect(ids).not.toContain(item.uid);
    }
  });

  it('repairs old raid IDs without reusing a Vault or inactive class ID', () => {
    const save = new LocalMetaBackend(catalog, memory()).getSnapshot().save;
    save.worn.weapon = gear;
    save.classes.sword.worn.weapon = gear;
    save.stash[0] = { id: 'pot_helm', count: 1, uid: 1001 };
    save.classes.archer.worn.weapon = { id: 'delvers_shortbow', count: 1, uid: 1002 };
    save.classes.wizard.worn.weapon = { id: 'lampwood_staff', count: 1, uid: firstRaidUid };
    const storage = memory(JSON.stringify({ save, nextUid: 1000 }));
    const backend = new LocalMetaBackend(catalog, storage);
    backend.setActiveMap('sunken_vault');
    const fixed = new LocalMetaBackend(catalog, storage).getSnapshot().save;
    const ids = [fixed.worn.weapon!.uid!, fixed.classes.wizard.worn.weapon!.uid!];
    expect(ids.every(uid => uid > 0 && uid < 0x80000000)).toBe(true);
    expect(new Set([...ids, 1001, 1002]).size).toBe(4);
    expect(fixed.classes.sword.worn.weapon).toEqual(fixed.worn.weapon);
    expect(fixed.stash[0]).toEqual(save.stash[0]);
    expect(fixed.classes.archer.worn.weapon).toEqual(save.classes.archer.worn.weapon);
  });
});

describe('SPEC-0021 AC-52 · local save recovery', () => {
  it('starts a temporary profile when the browser blocks access to the storage property', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('Access blocked'); },
    });
    try {
      const backend = new LocalMetaBackend(catalog);
      backend.setActiveMap('sunken_vault');
      expect(backend.saveStatus).toBe('unavailable');
      expect(backend.getSnapshot().activeMap).toBe('sunken_vault');
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it.each(['riftide_callsign', key])('never writes after a failed read of %s', blocked => {
    const storage = memory();
    storage.getItem = name => {
      if (name === blocked) throw new Error('Read failed');
      return null;
    };
    const backend = new LocalMetaBackend(catalog, storage);
    backend.setActiveMap('sunken_vault');
    backend.setCallsign('temporary');
    expect(backend.saveStatus).toBe('unavailable');
    expect(backend.getSnapshot().save.callsign).toBe('temporary');
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it.each([
    '', '{', 'null', '{}', '{"save":{"gold":"0"}}', '{"save":{"gold":0,"bag":{}}}',
    '{"save":{"gold":123,"stash":[null,{}]}}', '{"save":{"gold":123},"contractState":null}',
    '{"save":{"gold":1,"xp":"oops"}}', '{"save":{"gold":1},"settings":{"keybinds":{"interact":42}}}',
  ])('keeps unreadable data byte for byte after startup and later changes (%s)', raw => {
    const storage = memory(raw);
    const backend = new LocalMetaBackend(catalog, storage);
    backend.setActiveMap('sunken_vault');
    backend.updateSettings({ controlScheme: 'wasd' });
    expect(backend.saveStatus).toBe('unreadable');
    expect(backend.getSnapshot().settings.controlScheme).toBe('wasd');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem(key)).toBe(raw);
  });

  it('keeps the prior save after a quota failure and retries on the next change', () => {
    const legacy = '{"save":{"gold":0,"callsign":"saved"}}';
    const storage = memory(legacy);
    const backend = new LocalMetaBackend(catalog, storage);
    storage.setItem.mockImplementationOnce(() => { throw new Error('Quota exceeded'); });
    backend.setActiveMap('sunken_vault');
    expect(backend.saveStatus).toBe('write-failed');
    expect(storage.getItem(key)).toBe(legacy);
    backend.setCallsign('recovered');
    expect(backend.saveStatus).toBe('available');
    expect(new LocalMetaBackend(catalog, storage).getSnapshot()).toMatchObject({
      activeMap: 'sunken_vault', save: { gold: 0, callsign: 'recovered' },
    });
  });

  it('shows the online profile without copying it into the damaged local save', () => {
    const storage = memory('{');
    const local = new LocalMetaBackend(catalog, storage);
    const state: OnlineLobbyState = {
      status: 'connected', serverUrl: '', you: 'raider', squad: [], fill: false, invites: [], online: [], friends: [],
      friendRequestsIn: [], friendRequestsOut: [], queueSquads: 0, queueSecondsLeft: 0, lastError: '', lastResultSummary: '',
      saveRev: 1, saveJson: { gold: 12345, class: 'archer' }, skillsJson: null, marketJson: null,
      raidPort: 0, raidTicket: '', raidFloor: '', rejoining: false,
    };
    const hybrid = new HybridMetaBackend(local, { getState: () => state } as unknown as OnlineClient);
    hybrid.onOnlineLobbyUpdate(state);
    expect(hybrid.getSnapshot()).toMatchObject({ mode: 'online', save: { gold: 12345 } });
    expect(local.getSnapshot().save.gold).not.toBe(12345);
    expect(local.saveStatus).toBe('unreadable');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem(key)).toBe('{');
  });
});
