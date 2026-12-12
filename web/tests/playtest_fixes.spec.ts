import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseMetaCatalog } from '../src/meta/catalog';
import { LocalMetaBackend, type SimpleStorage } from '../src/meta/localBackend';
import { HybridMetaBackend } from '../src/meta/onlineBackend';
import { DEFAULT_KEYBINDS, KEYBIND_LABELS, createDefaultSettings, mergeSettings } from '../src/meta/settingsStore';
import { ReviveControls, type ReviveControlDeps } from '../src/feedback/reviveTargets';
import { UnifiedInput } from '../src/sim/input';
import { AudioEngine } from '../src/feedback/audio';
import type { OnlineClient, OnlineLobbyState } from '../src/sim/onlineClient';
import { CMD, EV, RAID_OP, RAID_PLACE, SEAM_STATE, WORN_SLOT, type HeroInventoryInfo, type PlayerRosterEntry, type RaidStatusInfo, type SeamInfo, type SimEvent } from '../src/sim/types';
import { DROP_DETAIL, ITEM_REFUSAL } from '../src/sim/refusalCodes';
import { resetBeltUse, useBeltSlot } from '../src/sim/consumables';
import { OP_MEMO_MS, RaidFeedback, type FeedbackHud } from '../src/ui/hud/raidFeedback';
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
  const bagSlot = { bag: 4 } as unknown as HTMLElement;
  const pin = vi.fn();
  const showBanner = vi.fn(); // main.ts's centre banner: no refusal path may reach it
  const hud = {
    kitBar: { element: other, plateEl: () => other, cellEl: () => other, skillName: () => 'Skill' },
    tacticalBelt: { element: other, cellEl: (i: number) => cells[i], tileEl: (i: number) => tiles[i] },
    promptEl: other,
    refusals: { pin },
    actionStack: { noteEnd() {}, reviverName: null },
  } as unknown as FeedbackHud;
  let now = 0;
  const root = { querySelector: (sel: string) => (sel === '[data-loc="bag:4"]' ? bagSlot : null) } as unknown as ParentNode;
  const feedback = new RaidFeedback({
    hud, root, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => [] as PlayerRosterEntry[],
    className: () => 'Swordmaster', touch: false, now: () => now,
  });
  const sent: number[][] = [];
  // main.ts `dispatchRaidAction`: notes the op for the refusal router, then sends it.
  const send = (op: number, place: number, index: number, slot: number) => {
    feedback.noteRaidOp(op, place, index, slot);
    sent.push([op, place, index, slot]);
  };
  const refused = (op: number, detail: number): SimEvent => ({ tick: 5, type: EV.ITEM_REFUSED, actor: 1, other: -1, move: -1, value: op, value2: -1, detail } as SimEvent);
  const dropped = (detail: number, cmd: number): SimEvent => ({ tick: 5, type: EV.COMMAND_DROPPED, actor: 1, other: -1, move: -1, value: cmd, value2: 0, detail } as SimEvent);

  it('full HP, belt key 1: useBeltSlot sends USE_UTILITY; ITEM_REFUSED FULL_HEALTH reads "Already at full health" above belt tile 0', () => {
    pin.mockClear();
    sent.length = 0;
    resetBeltUse();
    expect(useBeltSlot(0, null, send)).toBe(true); // key 1
    expect(sent).toEqual([[RAID_OP.USE_UTILITY, RAID_PLACE.WORN, WORN_SLOT.UTILITY_1, -1]]);
    feedback.itemRefused(refused(RAID_OP.USE_UTILITY, ITEM_REFUSAL.FULL_HEALTH));
    expect(pin).toHaveBeenCalledTimes(1);
    const [control, text, opts] = pin.mock.calls[0];
    expect(control).toBe(cells[0]);
    expect(text).toBe('Already at full health');
    expect(opts.flash).toBe(tiles[0]);
    expect(showBanner).not.toHaveBeenCalled();
  });

  it('belt slot 3 refused: pinned on tile index 2 even after another op is sent in between', () => {
    pin.mockClear();
    now = 1000;
    useBeltSlot(2, null, send); // key 3
    send(RAID_OP.EQUIP, 2, 4, -1); // a satchel equip goes out before the belt refusal comes back
    now = 1100;
    feedback.itemRefused(refused(RAID_OP.USE_UTILITY, ITEM_REFUSAL.EMPTY));
    expect(pin.mock.calls[0][0]).toBe(cells[2]);
    expect(pin.mock.calls[0][1]).toBe('Empty slot · fill it from your satchel (I)');
    // The equip's own refusal still finds its satchel slot (matched by op, not by "last op sent").
    feedback.itemRefused(refused(RAID_OP.EQUIP, ITEM_REFUSAL.WRONG_CLASS));
    expect(pin.mock.calls[1][0]).toBe(bagSlot);
    expect(showBanner).not.toHaveBeenCalled();
  });

  it('an op memo expires after OP_MEMO_MS: a late refusal falls back to the kit bar', () => {
    pin.mockClear();
    now = 5000;
    send(RAID_OP.EQUIP, 2, 4, -1);
    now = 5000 + OP_MEMO_MS + 1;
    feedback.itemRefused(refused(RAID_OP.EQUIP, ITEM_REFUSAL.WRONG_CLASS));
    expect(pin.mock.calls[0][0]).toBe(other);
  });

  it('a utility on cooldown (BUSY) on a belt tile reads a belt text, not the seam text', () => {
    pin.mockClear();
    useBeltSlot(1, null, send);
    feedback.itemRefused(refused(RAID_OP.USE_UTILITY, ITEM_REFUSAL.BUSY));
    expect(pin.mock.calls[0][0]).toBe(cells[1]);
    expect(pin.mock.calls[0][1]).toBe('Not ready yet');
  });

  it('a dropped TONIC (DROP_BUSY) pins to the belt press memo', () => {
    pin.mockClear();
    useBeltSlot(3, null, send);
    feedback.commandDropped(dropped(DROP_DETAIL.BUSY, CMD.TONIC));
    expect(pin.mock.calls[0][0]).toBe(cells[3]);
    expect(pin.mock.calls[0][1]).toBe('Already drinking');
    resetBeltUse();
  });

  it('drops the client does not present (expired, superseded, a held or released input) pin nothing', () => {
    pin.mockClear();
    feedback.commandDropped(dropped(DROP_DETAIL.EXPIRED, CMD.LIGHT));
    feedback.commandDropped(dropped(DROP_DETAIL.SUPERSEDED, CMD.LIGHT));
    feedback.commandDropped(dropped(DROP_DETAIL.DOWNED, CMD.LIGHT_HOLD));
    feedback.commandDropped(dropped(DROP_DETAIL.DOWNED, CMD.LIGHT_RELEASE));
    feedback.commandDropped(dropped(DROP_DETAIL.DOWNED, CMD.HEAVY_RELEASE));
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

describe('SPEC-0003 AC-17 / AC-11: F and V on a downed player', () => {
  const downed = (actorId: number, team: number, x: number, over: Partial<PlayerRosterEntry> = {}) =>
    ({ actorId, playerSlot: actorId, name: `P${actorId}`, team, downed: true, alive: true, x, z: 0, ...over }) as PlayerRosterEntry;
  const MATE = downed(2, 1, 1);
  const RIVAL = downed(3, 2, 1);
  const stoneBag = { bag: [{ name: 'healing_stone', count: 1 }] } as unknown as HeroInventoryInfo;

  const rig = (players: PlayerRosterEntry[], inventory: HeroInventoryInfo | null) => {
    const sent: number[][] = [];
    const held = { interact: false, stranger: false };
    const state = { raid: null as RaidStatusInfo | null, hero: { x: 0, z: 0 } as { x: number; z: number } | null };
    const deps: ReviveControlDeps = {
      hero: () => state.hero,
      heroId: () => 1,
      heroTeam: () => 1,
      players: () => players,
      inventory: () => inventory,
      raid: () => state.raid,
      reachM: 2,
      strangerItem: 'healing_stone',
      send: (op, id) => void sent.push([op, id]),
      banner: () => {},
      keyHeld: (k) => held[k],
      strangerKeyLabel: () => 'V',
    };
    const controls = new ReviveControls(deps);
    const down = (k: 'interact' | 'stranger') => {
      held[k] = true;
      if (k === 'interact') controls.pressInteract();
      else controls.pressStranger();
    };
    const up = (k: 'interact' | 'stranger') => {
      held[k] = false;
      controls.release(k);
    };
    return { controls, sent, state, down, up };
  };

  it('AC-17 (SPEC-0003): F on a stranger sends execute, with and without a stone, and never revives', () => {
    for (const inventory of [null, stoneBag]) {
      const r = rig([RIVAL], inventory);
      r.down('interact');
      expect(r.sent).toEqual([[RAID_OP.EXECUTE, 3]]);
      expect(r.controls.prompts().interact).toBe('[HOLD F] Finish P3');
    }
  });

  it('AC-17 (SPEC-0003): V revives a stranger only with a stone; without one it prompts and sends nothing', () => {
    const without = rig([RIVAL], null);
    expect(without.controls.prompts().stranger).toBeNull();
    without.down('stranger');
    without.up('stranger');
    expect(without.sent).toEqual([]);

    const withStone = rig([RIVAL], stoneBag);
    expect(withStone.controls.prompts().stranger).toEqual({ name: 'P3', text: '[Hold V] Revive P3 (stranger)' });
    withStone.down('stranger');
    withStone.up('stranger');
    expect(withStone.sent).toEqual([[RAID_OP.REVIVE, 3], [RAID_OP.REVIVE_STOP, -1]]);
  });

  it('AC-17 (SPEC-0003): F on a squadmate sends revive, stone or not, and V leaves a squadmate alone', () => {
    for (const inventory of [null, stoneBag]) {
      const r = rig([MATE], inventory);
      expect(r.controls.prompts()).toEqual({ interact: '[HOLD F] Revive P2', stranger: null });
      r.down('stranger');
      r.up('stranger');
      expect(r.sent).toEqual([]);
      r.down('interact');
      r.up('interact');
      expect(r.sent).toEqual([[RAID_OP.REVIVE, 2], [RAID_OP.REVIVE_STOP, -1]]);
    }
  });

  it("AC-17 (SPEC-0003): each key stops only its own channel; the other key's press sends nothing meanwhile", () => {
    const r = rig([RIVAL], stoneBag);
    r.down('stranger');
    r.down('interact'); // busy: the sim would refuse a finisher under the hero's own revive
    r.up('interact');
    expect(r.sent).toEqual([[RAID_OP.REVIVE, 3]]);
    r.up('stranger');
    expect(r.sent.at(-1)).toEqual([RAID_OP.REVIVE_STOP, -1]);

    r.sent.length = 0;
    r.down('interact');
    r.down('stranger');
    r.up('stranger');
    expect(r.sent).toEqual([[RAID_OP.EXECUTE, 3]]);
    r.up('interact');
    expect(r.sent.at(-1)).toEqual([RAID_OP.REVIVE_STOP, -1]);
  });

  it('AC-17 (SPEC-0003): a release with no press of its own stops only the channel the sim reports for that key', () => {
    const r = rig([downed(3, 2, 1, { reviveProgress: 0.5 })], stoneBag);
    r.state.raid = { heroRevivingSlot: 3 } as RaidStatusInfo; // a stranger revive: V's
    r.up('interact');
    expect(r.sent).toEqual([]);
    r.up('stranger');
    expect(r.sent).toEqual([[RAID_OP.REVIVE_STOP, -1]]);
  });

  it('AC-11 (SPEC-0003): no prompt under a running revive, out of reach, or while the hero cannot channel', () => {
    const r = rig([downed(3, 2, 1, { reviveProgress: 0.2 }), downed(2, 1, 2.5)], stoneBag);
    expect(r.controls.prompts()).toEqual({ interact: null, stranger: null });
    r.down('stranger');
    r.down('interact');
    expect(r.sent).toEqual([]);
    const gone = rig([RIVAL], stoneBag);
    gone.state.hero = null; // downed, spectating or not in a raid
    expect(gone.controls.prompts()).toEqual({ interact: null, stranger: null });
    gone.down('stranger');
    expect(gone.sent).toEqual([]);
  });

  it('AC-17 (SPEC-0003): V is a rebindable key in both schemes, held and released as F is', () => {
    expect(DEFAULT_KEYBINDS.reviveStranger).toBe('KeyV');
    expect(KEYBIND_LABELS.map((l) => l.key)).toContain('reviveStranger');
    for (const scheme of ['wasd', 'moba'] as const) {
      const on: Record<string, (e: unknown) => void> = {};
      vi.stubGlobal('window', {
        location: { search: `?controls=${scheme}` },
        matchMedia: () => ({ matches: false }),
        addEventListener: (type: string, fn: (e: unknown) => void) => void (on[type] = fn),
      });
      vi.stubGlobal('document', { activeElement: null });
      vi.stubGlobal('HTMLElement', class {});
      try {
        const log: string[] = [];
        const input = new UnifiedInput({ addEventListener() {}, style: {} } as unknown as HTMLCanvasElement, {
          onInteract: () => log.push('F down'),
          onInteractRelease: () => log.push('F up'),
          onReviveStranger: () => log.push('V down'),
          onReviveStrangerRelease: () => log.push('V up'),
        });
        input.setEnabled(true);
        const key = (type: 'keydown' | 'keyup', code: string, repeat = false) => on[type]({ code, repeat, target: null, preventDefault() {} });
        key('keydown', 'KeyV');
        key('keydown', 'KeyV', true); // auto-repeat
        expect(input.isReviveStrangerHeld()).toBe(true);
        key('keyup', 'KeyV');
        key('keydown', 'KeyF');
        key('keyup', 'KeyF');
        key('keydown', 'KeyV');
        on.blur({}); // focus lost: the hold ends
        input.setKeybinds({ ...DEFAULT_KEYBINDS, reviveStranger: 'KeyG' });
        key('keydown', 'KeyG');
        key('keyup', 'KeyG');
        expect(log, scheme).toEqual(['V down', 'V up', 'F down', 'F up', 'V down', 'V up', 'V down', 'V up']);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it('AC-17 (SPEC-0003): a saved set that already uses V keeps it, and the stranger revive takes a free key', () => {
    const { reviveStranger: _new, ...old } = { ...DEFAULT_KEYBINDS, tonic: 'KeyV' };
    const merged = mergeSettings(createDefaultSettings(), { keybinds: old as typeof DEFAULT_KEYBINDS });
    expect(merged.keybinds.tonic).toBe('KeyV');
    expect(merged.keybinds.reviveStranger).toBe('KeyG');
    const fresh = mergeSettings(createDefaultSettings(), { keybinds: (({ reviveStranger: _r, ...rest }) => rest)(DEFAULT_KEYBINDS) as typeof DEFAULT_KEYBINDS });
    expect(fresh.keybinds.reviveStranger).toBe('KeyV');
  });
});
