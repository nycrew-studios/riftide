import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import { DEFAULT_KEYBINDS } from '../src/meta/settingsStore';
import { AudioEngine } from '../src/feedback/audio';
import type { OnlineClient, OnlineLobbyState } from '../src/sim/onlineClient';
import { CMD, EV, SEAM_STATE, type PlayerRosterEntry, type SeamInfo, type SimEvent } from '../src/sim/types';
import { DROP_DETAIL } from '../src/sim/refusalCodes';
import { RaidFeedback, type FeedbackHud } from '../src/ui/hud/raidFeedback';
import { resolveSeamPhase } from '../src/ui/extractionCompass';
import { computeDangerIntensity } from '../src/ui/killFeed';
import { getMapTitle, normalizeMapId } from '../src/world/mapSwitcher';

const POSES_BUNDLE_PATH = path.resolve(__dirname, '../public/poses-bundle.json');

function createMemoryStorage(initial?: Record<string, string>): SimpleStorage {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

function loadCatalog() {
  return parseMetaCatalog(fs.readFileSync(POSES_BUNDLE_PATH, 'utf8'));
}

describe('Playtest fixes regression suite', () => {
  it('keeps the quick tonic on H, moves a saved mute off M (the full map) and keeps explicit rebinds', () => {
    // MOBA controls: H is the quick tonic and the belt's slot 1 drinks it too, so 1 needs no tonic bind of its own.
    expect(DEFAULT_KEYBINDS.tonic).toBe('KeyH');
    expect(DEFAULT_KEYBINDS.map).toBe('KeyM');
    expect(DEFAULT_KEYBINDS.mute).toBe('KeyN');

    const cat = loadCatalog();
    const legacySave = {
      version: 1,
      mode: 'offline',
      save: {
        callsign: 'raider',
        classId: 'sword',
        xp: 0,
        level: 1,
        skillPoints: 0,
        gold: 0,
        skills: [],
        skillBar: ['', '', ''],
        worn: {},
        bag: [],
        stash: [],
        stashUpgrades: 0,
        hideoutStations: {
          vault: 1,
          ward_shrine: 1,
          armory_bench: 1,
          trade_post: 1,
          apothecary: 1,
          scout_roost: 1,
        },
        safePocketSlots: 1,
        verifiedRaider: false,
        unlockedSkins: [],
        equippedSkins: {},
        rev: 1,
      },
      settings: {
        // A save from before the full map: mute on M and no map key at all.
        keybinds: (({ map: _map, ...rest }) => ({ ...rest, mute: 'KeyM' }))(DEFAULT_KEYBINDS),
      },
    };
    const storage = createMemoryStorage({
      riftide_meta_save_v1: JSON.stringify(legacySave),
    });
    const migrated = new LocalMetaBackend(cat, storage);
    expect(migrated.getSnapshot().settings.keybinds.tonic).toBe('KeyH');
    expect(migrated.getSnapshot().settings.keybinds.map).toBe('KeyM');
    expect(migrated.getSnapshot().settings.keybinds.mute).toBe('KeyN');

    // An explicit rebind persists across reload
    migrated.updateSettings({
      keybinds: {
        ...migrated.getSnapshot().settings.keybinds,
        tonic: 'KeyT',
      },
    });
    const reloaded = new LocalMetaBackend(cat, storage);
    expect(reloaded.getSnapshot().settings.keybinds.tonic).toBe('KeyT');
    expect(reloaded.getSnapshot().settings.keybinds.mute).toBe('KeyN');
  });

  it('resolves compass phase and countdown for 2-stage SEAM_STATE.CHARGING', () => {
    const chargingSeam: SeamInfo = {
      index: 0,
      x: 10,
      z: 10,
      state: SEAM_STATE.CHARGING,
      channelProgress: 0,
      openTicksLeft: 0,
      channeler: -1,
      chargeTicksLeft: 1850,
      chargeTicksTotal: 3600,
      extractRadiusM: 3.0,
      twoStage: true,
    };
    expect(resolveSeamPhase(chargingSeam)).toEqual({
      phase: 'charging',
      countdownSec: 31,
    });
  });

  it('normalizes and titles all 8 canonical maps plus _solos/_trios presets', () => {
    const expected: Array<[string, string, string]> = [
      ['summoners_rift', 'summoners_rift', "SUMMONER'S RIFT"],
      ['citadel_grounds_solos', 'citadel_grounds', 'CITADEL GROUNDS'],
      ['citadel_grounds_2_trios', 'citadel_grounds_2', 'THE DROWNED PARISH'],
      ['sunken_vault_trios', 'sunken_vault', 'THE SUNKEN VAULT'],
      ['rupture_camp_solos', 'rupture_camp', 'THE RUPTURE CAMP'],
      ['rupture_valley_trios', 'rupture_valley', 'RUPTURE VALLEY'],
      ['rupture_reaches_solos', 'rupture_reaches', 'RUPTURE REACHES'],
      ['obsidian_citadel_trios', 'obsidian_citadel', 'OBSIDIAN CITADEL'],
    ];
    for (const [raw, canonical, title] of expected) {
      expect(normalizeMapId(raw)).toBe(canonical);
      expect(getMapTitle(canonical)).toBe(title);
    }
  });

  it('enforces party-leader-only map selection, syncs squadPreset, and propagates teammate classId', () => {
    const cat = loadCatalog();
    const local = new LocalMetaBackend(cat, createMemoryStorage());
    const presetCalls: string[] = [];

    const baseState: OnlineLobbyState = {
      status: 'connected',
      serverUrl: 'wss://play.riftide.gg/ws/lobby',
      you: 'bob',
      squad: [
        { name: 'ann', ready: false, leader: true, classId: 'wizard' },
        { name: 'bob', ready: false, leader: false, classId: 'archer' },
      ],
      squadPreset: 'sunken_vault_trios',
      fill: true,
      invites: [],
      online: ['ann', 'bob'],
      friends: [],
      friendRequestsIn: [],
      friendRequestsOut: [],
      queueSquads: 0,
      queueSecondsLeft: 0,
      lastError: '',
      lastResultSummary: '',
      saveRev: 1,
      saveJson: { gold: 500, level: 2, xp: 100, class: 'archer', kit: { worn: {}, bag: [] }, stash: [] },
      skillsJson: null,
      marketJson: null,
      raidPort: 0,
      raidTicket: '',
      raidFloor: '',
      rejoining: false,
    };

    let currentLobby: OnlineLobbyState = baseState;
    const mockOnline = {
      getState: () => currentLobby,
      setLobbyPreset: (preset: string) => {
        presetCalls.push(preset);
        return true;
      },
    } as unknown as OnlineClient;

    const hybrid = new HybridMetaBackend(local, mockOnline);
    hybrid.onOnlineLobbyUpdate(currentLobby);

    // Non-leader inherits squadPreset -> activeMap and sees teammate classId
    let snap = hybrid.getSnapshot();
    expect(snap.activeMap).toBe('sunken_vault');
    expect(snap.squad.find((m) => m.name === 'ann')?.classId).toBe('wizard');
    expect(snap.squad.find((m) => m.name === 'bob')?.classId).toBe('archer');

    // Non-leader cannot change activeMap or send preset
    hybrid.setActiveMap('obsidian_citadel');
    expect(hybrid.getSnapshot().activeMap).toBe('sunken_vault');
    expect(presetCalls).toEqual([]);

    // Promoting bob to leader allows setting activeMap & notifies server preset
    currentLobby = {
      ...currentLobby,
      squad: [
        { name: 'ann', ready: false, leader: false, classId: 'wizard' },
        { name: 'bob', ready: false, leader: true, classId: 'archer' },
      ],
    };
    hybrid.onOnlineLobbyUpdate(currentLobby);
    hybrid.setActiveMap('obsidian_citadel');
    snap = hybrid.getSnapshot();
    expect(snap.activeMap).toBe('obsidian_citadel');
    expect(presetCalls).toEqual(['obsidian_citadel']);
  });

  it('clears red danger vignette immediately when spectating', () => {
    expect(computeDangerIntensity({ hp: 0, maxHp: 100, downed: true, bleedRatio: 0.4 })).toBeGreaterThan(0.65);
    expect(computeDangerIntensity({ hp: 0, maxHp: 100, downed: false, bleedRatio: 1 })).toBeGreaterThan(0.65);
    expect(computeDangerIntensity({ hp: 1, maxHp: 1, downed: false, bleedRatio: 1 })).toBe(0);
  });

  it('synthesizes spatial portal beacon audio cues across the map and respects mute and range', () => {
    interface RecordedOsc {
      type: OscillatorType;
      freqStart: number;
      startedAt: number;
    }
    const oscs: RecordedOsc[] = [];
    const makeParam = (initial = 0) => ({
      value: initial,
      setValueAtTime(v: number) {
        this.value = v;
      },
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime(v: number) {
        this.value = v;
      },
    });
    class MockAudioContext {
      currentTime = 1.0;
      state: AudioContextState = 'running';
      destination = {};
      resume = async () => {};
      createGain() {
        return { gain: makeParam(1), connect() {}, disconnect() {} };
      }
      createBiquadFilter() {
        return { type: 'lowpass', frequency: makeParam(1000), Q: makeParam(1), gain: makeParam(0), connect() {}, disconnect() {} };
      }
      createDynamicsCompressor() {
        return { threshold: makeParam(-24), knee: makeParam(30), ratio: makeParam(12), attack: makeParam(0.003), release: makeParam(0.25), connect() {}, disconnect() {} };
      }
      createStereoPanner() {
        return { pan: makeParam(0), connect() {}, disconnect() {} };
      }
      createOscillator() {
        const rec: RecordedOsc = { type: 'sine', freqStart: 0, startedAt: -1 };
        const freq = makeParam(440);
        freq.setValueAtTime = (v: number) => {
          freq.value = v;
          rec.freqStart = v;
        };
        const node = {
          get type() {
            return rec.type;
          },
          set type(t: OscillatorType) {
            rec.type = t;
          },
          frequency: freq,
          onended: null as (() => void) | null,
          connect() {},
          disconnect() {},
          start(when = 0) {
            rec.startedAt = when;
            oscs.push(rec);
          },
          stop() {},
        };
        return node;
      }
    }

    const g = globalThis as unknown as { window?: { AudioContext?: unknown } };
    const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window');
    const prevWindow = g.window;
    g.window = { AudioContext: MockAudioContext };
    try {
      const audio = new AudioEngine('/');
      audio.setListenerPos(0, 1.1, 0);

      expect(audio.playPortalBeacon(40, 0, { mode: 'activate', maxDistM: 180 })).toBe(true);
      expect(oscs.length).toBe(3);

      oscs.length = 0;
      expect(audio.playPortalBeacon(40, 0, { mode: 'pulse', progress: 0.1, maxDistM: 180 })).toBe(true);
      expect(oscs.length).toBe(2);
      const lowFreq = oscs[0].freqStart;

      oscs.length = 0;
      expect(audio.playPortalBeacon(40, 0, { mode: 'pulse', progress: 0.9, maxDistM: 180 })).toBe(true);
      expect(oscs.length).toBe(2);
      expect(oscs[0].freqStart).toBeGreaterThan(lowFreq);

      oscs.length = 0;
      expect(audio.playPortalBeacon(40, 0, { mode: 'stabilized', maxDistM: 180 })).toBe(true);
      expect(oscs.length).toBe(3);

      oscs.length = 0;
      expect(audio.playPortalBeacon(200, 0, { mode: 'pulse', maxDistM: 180 })).toBe(false);
      expect(oscs.length).toBe(0);

      audio.setMuted(true);
      expect(audio.playPortalBeacon(10, 0, { mode: 'activate' })).toBe(false);
      expect(oscs.length).toBe(0);
    } finally {
      if (hadWindow) {
        g.window = prevWindow;
      } else {
        delete g.window;
      }
    }
  });
});

describe('SPEC-0017 AC-3 / SPEC-0013 AC-3: a belt refusal pins a toast above the slot, with no centre banner', () => {
  const cells = [0, 1, 2, 3].map((i) => ({ slot: i }) as unknown as HTMLElement);
  const tiles = [0, 1, 2, 3].map((i) => ({ tile: i }) as unknown as HTMLElement);
  const other = {} as HTMLElement;
  const pin = vi.fn();
  const hud = {
    kitBar: { element: other, plateEl: () => other, cellEl: () => other, skillName: () => 'Skill' },
    tacticalBelt: { element: other, cellEl: (i: number) => cells[i], tileEl: (i: number) => tiles[i] },
    promptEl: other,
    refusals: { pin },
    actionStack: { noteEnd() {}, reviverName: null },
  } as unknown as FeedbackHud;
  const feedback = new RaidFeedback({
    hud, root: {} as ParentNode, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => [] as PlayerRosterEntry[],
    className: () => 'Swordmaster', touch: false,
  });
  const dropped = (detail: number, cmd: number): SimEvent => ({ tick: 5, type: EV.COMMAND_DROPPED, actor: 1, other: -1, move: -1, value: cmd, value2: 0, detail } as SimEvent);

  it('full HP, belt key 1: "Already at full health" above belt slot 0 (its tile shakes)', () => {
    pin.mockClear();
    feedback.noteBeltPress(0); // useConsumableSlot(0): the client sends CMD.TONIC and remembers the slot
    feedback.commandDropped(dropped(DROP_DETAIL.FULL_HEALTH, CMD.TONIC));
    expect(pin).toHaveBeenCalledTimes(1);
    const [control, text, opts] = pin.mock.calls[0];
    expect(control).toBe(cells[0]);
    expect(text).toBe('Already at full health');
    expect(opts.flash).toBe(tiles[0]);
  });

  it('the same refusal for slot 3, and a press with no remembered slot falls back to slot 0', () => {
    pin.mockClear();
    feedback.noteBeltPress(3);
    feedback.commandDropped(dropped(DROP_DETAIL.BUSY, CMD.TONIC));
    expect(pin.mock.calls[0][0]).toBe(cells[3]);
    expect(pin.mock.calls[0][1]).toBe('Already drinking');
    feedback.commandDropped(dropped(DROP_DETAIL.EMPTY, CMD.TONIC));
    expect(pin.mock.calls[1][0]).toBe(cells[0]);
  });

  it('drops the client does not present (expired, superseded) pin nothing', () => {
    pin.mockClear();
    feedback.commandDropped(dropped(DROP_DETAIL.EXPIRED, CMD.LIGHT));
    feedback.commandDropped(dropped(DROP_DETAIL.SUPERSEDED, CMD.LIGHT));
    expect(pin).not.toHaveBeenCalled();
  });

  it('no refusal case in processEvents calls showBanner (the banner stays for raid moments)', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../src/main.ts'), 'utf8');
    for (const k of ['COMMAND_DROPPED', 'ITEM_REFUSED', 'COOLDOWN_BLOCKED', 'MANA_BLOCKED', 'DODGE_FAILED', 'SEARCH_CLOSE', 'SEAM_CHANNEL_END', 'REVIVE_END']) {
      const at = main.indexOf(`case EV.${k}:`);
      expect(at, k).toBeGreaterThan(0);
      const body = main.slice(at, main.indexOf('break;', at));
      expect(body, `EV.${k}`).not.toMatch(/showBanner\(/);
    }
  });
});
