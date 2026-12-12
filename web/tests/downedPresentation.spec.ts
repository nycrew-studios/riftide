// Downed & revive presentation numbers and banner text (src/feedback/downedText.ts, downedTuning.ts): the revive
// ring's fill (AC-4), the tuning read from the poses bundle, and the truthful down-out and interrupt banners (AC-5).
// Pure: the tuning comes from poses/*.json, the same files the sim reads. SPEC-0003 (healing stone): the client's
// prompts and actions against the real sim (AC-11), the ring and the bar over the event's channel (AC-12), and the
// stone's look and toast (AC-13).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EV, type PlayerRosterEntry, type SimEvent } from '../src/sim/types';
import { downOutBanner, executeEndBanner, reviveEndBanner, reviveFill, reviveLive } from '../src/feedback/downedText';
import { ExecuteChannels, executePrompt, executingPrompt, findNearestDownedRival } from '../src/feedback/executeTarget';
import { ReviveRings, reviveLook, STONE_BLUE } from '../src/feedback/reviveRing';
import { parseDownedTuning } from '../src/feedback/downedTuning';
import { carriesItem, ReviveControls, strangerReviveAllowed } from '../src/feedback/reviveTargets';
import { RAID_OP, type HeroInventoryInfo } from '../src/sim/types';
import { ITEM_REFUSAL } from '../src/sim/refusalCodes';
import { enableFeelTrace, feelTrace } from '../src/trace/feelTrace';
import { ActionTracker, deriveActions, type ActionInputs } from '../src/ui/hud/actionModel';
import { RaidFeedback, STONE_USED_TEXT, type FeedbackHud } from '../src/ui/hud/raidFeedback';
import { Scenario } from './feel/scenario';

const poses = (name: string) => fs.readFileSync(path.resolve(__dirname, '../../poses', name), 'utf8');

/** A bundle shaped like the one main.ts fetches: balance and raid are JSON text under their keys. */
const bundleJson = (balance = poses('balance.json'), raid = poses('raid.json')) =>
  JSON.stringify({ balance, raid });

describe('downed tuning from the poses bundle', () => {
  it('reads the revive channel, reach and crawl speed from the same JSON the sim reads', () => {
    expect(parseDownedTuning(bundleJson())).toEqual({
      reviveChannelTicks: 300,
      reviveReachM: 2,
      crawlSpeedMps: 0.45,
      executeChannelTicks: 90,
      strangerReviveItem: 'healing_stone',
    });
  });

  it('AC-11 (SPEC-0003): the stranger-revive item is the bundle item id, or null when the gate is off', () => {
    const raid = JSON.parse(poses('raid.json')) as { down: Record<string, unknown> };
    raid.down.stranger_revive_item = null;
    expect(parseDownedTuning(bundleJson(undefined, JSON.stringify(raid))).strangerReviveItem).toBeNull();
    delete raid.down.stranger_revive_item;
    expect(() => parseDownedTuning(bundleJson(undefined, JSON.stringify(raid)))).toThrow(/stranger_revive_item/);
  });

  it('throws on a missing value rather than falling back to a copied number', () => {
    const balance = JSON.parse(poses('balance.json')) as { raid: Record<string, unknown> };
    delete balance.raid['down.revive_ticks'];
    expect(() => parseDownedTuning(bundleJson(JSON.stringify(balance)))).toThrow(/down\.revive_ticks/);
    const raid = JSON.parse(poses('raid.json')) as { down: Record<string, unknown> };
    delete raid.down.revive_reach_m;
    expect(() => parseDownedTuning(bundleJson(undefined, JSON.stringify(raid)))).toThrow(/revive_reach_m/);
  });
});

const STONE = 'healing_stone';

/** A hero inventory with `bag` items and `worn` slots, by item id. */
const inventoryOf = (bag: string[] = [], worn: Record<string, string> = {}) =>
  ({
    bag: bag.map((name, slot) => ({ slot, name, count: 1 })),
    wornItems: Object.fromEntries(Object.entries(worn).map(([slot, name]) => [slot, { name, count: 1 }])),
  }) as unknown as HeroInventoryInfo;

describe('SPEC-0003 carry rule', () => {
  it('AC-11 (SPEC-0003): the stone counts in the bag or in utility_1..4, not in a gear slot, by id not by name', () => {
    expect(carriesItem(inventoryOf([STONE]), STONE)).toBe(true);
    for (const slot of ['utility_1', 'utility_2', 'utility_3', 'utility_4']) {
      expect(carriesItem(inventoryOf([], { [slot]: STONE }), STONE), slot).toBe(true);
    }
    for (const slot of ['weapon', 'head', 'body', 'hands', 'feet']) {
      expect(carriesItem(inventoryOf([], { [slot]: STONE }), STONE), slot).toBe(false);
    }
    expect(carriesItem(inventoryOf(['Healing stone']), STONE)).toBe(false);
    expect(carriesItem(null, STONE)).toBe(false);
    expect(strangerReviveAllowed(inventoryOf(), STONE)).toBe(false);
    expect(strangerReviveAllowed(inventoryOf(), null)).toBe(true); // the gate off (SPEC-0001)
  });
});

describe('SPEC-0003 AC-11: the client and the sim agree on each row of the §3.1 table', () => {
  const rows = [
    { who: 'squadmate', stone: false, key: 'F', ticks: 300 },
    { who: 'squadmate', stone: true, key: 'F', ticks: 180 },
    { who: 'stranger', stone: true, key: 'V', ticks: 300 },
    { who: 'stranger', stone: false, key: null, ticks: null },
  ] as const;

  for (const row of rows) {
    it(`AC-11 (SPEC-0003): ${row.who}, ${row.stone ? 'with' : 'no'} stone: ${row.key ? `${row.key} prompts, the sim takes it (${row.ticks} ticks)` : 'no prompt, nothing sent'}`, async () => {
      const tuning = parseDownedTuning(bundleJson());
      const s = await Scenario.create();
      const target = s.hero;
      const h = s.actor(target);
      const reviver = s.spawn('player', { team: row.who === 'squadmate' ? 1 : 2, at: [h.x + 8, h.z] });
      const mate = s.spawn('player', { team: 1, at: [h.x + 8, h.z + 3] }); // a squadmate stands, so the hero goes down
      const rival = s.spawn('player', { team: 2, at: [h.x - 8, h.z] });
      s.knockDown(target, rival);
      const v = s.actor(target);
      s.place(rival, v.x - 20, v.z).place(mate, v.x + 20, v.z).place(reviver, v.x + 1.5, v.z);
      s.step(1);
      if (row.stone) s.giveItem(reviver, STONE);

      const sent: number[] = [];
      let keyDown = false;
      const controls = new ReviveControls({
        hero: () => s.actor(reviver),
        heroId: () => reviver,
        heroTeam: () => s.player(reviver)!.team,
        players: () => s.sim.getPlayers(),
        inventory: () => s.sim.getHeroInventory(reviver),
        raid: () => s.sim.getRaidStatus(reviver),
        reachM: tuning.reviveReachM,
        strangerItem: tuning.strangerReviveItem,
        send: (op, actorId) => {
          sent.push(op);
          s.act(reviver, op, { index: Math.max(0, actorId) });
        },
        banner: () => {},
        keyHeld: () => keyDown,
        strangerKeyLabel: () => 'V',
      });

      const prompts = controls.prompts();
      const name = s.player(target)!.name;
      if (row.key === 'F') expect(prompts).toEqual({ interact: `[HOLD F] Revive ${name}`, stranger: null });
      if (row.key === 'V') expect(prompts.stranger).toEqual({ name, text: `[Hold V] Revive ${name} (stranger)` });
      if (row.key !== 'V') expect(prompts.stranger).toBeNull();
      if (row.who === 'stranger') expect(prompts.interact).toBe(executePrompt(name)); // F stays the finisher

      keyDown = true;
      if (row.key === 'F') controls.pressInteract();
      else controls.pressStranger();
      expect(sent).toEqual(row.key ? [RAID_OP.REVIVE] : []);
      if (!row.key) return;
      s.step(1);
      const start = s.first('revive', { actor: reviver });
      expect(start).toMatchObject({ other: target, value: row.ticks });
      expect(s.first('item_refused', { actor: reviver })).toBeUndefined();
      // A second reviver gets no prompt while the channel runs: the sim would refuse it as busy.
      expect(s.player(target)!.reviveProgress).toBeGreaterThan(0);
      expect(controls.prompts().stranger).toBeNull();
      expect(s.waitFor('revived', { actor: target }, 400).tick).toBe(start!.tick + row.ticks! - 1);
    });
  }

  it("AC-11 (SPEC-0003): the sim's own utility slots count, as they do for the sim", async () => {
    const s = await Scenario.create();
    for (let belt = 0; belt < 4; belt++) {
      const h = s.actor(s.hero);
      const id = s.spawn('player', { team: 1, at: [h.x + 2 + belt, h.z], kit: false });
      expect(carriesItem(s.sim.getHeroInventory(id), STONE)).toBe(false);
      s.giveItem(id, STONE, 1, belt);
      expect(carriesItem(s.sim.getHeroInventory(id), STONE), `utility_${belt + 1}`).toBe(true);
    }
  });

  it('AC-11 (SPEC-0003): a refused stranger revive (a race) pins the reason, above the kit bar when no prompt is up', () => {
    const pins: Array<[unknown, string]> = [];
    let hidden = false;
    const promptEl = { classList: { contains: () => hidden } } as unknown as HTMLElement;
    const kitBar = { element: {} as HTMLElement };
    const hud = {
      kitBar,
      promptEl,
      refusals: { pin: (el: HTMLElement, text: string) => void pins.push([el, text]) },
      actionStack: new ActionTracker(),
    } as unknown as FeedbackHud;
    const fb = new RaidFeedback({ hud, root: {} as ParentNode, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => [], className: () => 'Swordmaster', touch: false });
    const refused = { tick: 1, type: EV.ITEM_REFUSED, actor: 1, other: -1, move: -1, value: RAID_OP.REVIVE, value2: -1, detail: ITEM_REFUSAL.NO_REVIVE_ITEM } as SimEvent;
    fb.itemRefused(refused);
    hidden = true;
    fb.itemRefused(refused);
    const text = 'A healing stone is needed to revive a stranger';
    expect(pins).toEqual([[promptEl, text], [kitBar.element, text]]);
  });
});

/** An `EV_REVIVE` / `EV_REVIVE_END` as the client receives it. */
const reviveEv = (type: number, over: Partial<SimEvent>): SimEvent =>
  ({ tick: 100, type, actor: 1, other: 7, move: -1, value: 180, value2: -1, detail: 0, ...over }) as SimEvent;

const ROSTER = [
  { actorId: 1, playerSlot: 0, name: 'Ada', team: 1 },
  { actorId: 7, playerSlot: 1, name: 'Bram', team: 1 },
  { actorId: 9, playerSlot: 2, name: 'Cole', team: 2 },
] as unknown as PlayerRosterEntry[];

describe('SPEC-0003 AC-12: the channel length comes from EV_REVIVE', () => {
  it('AC-12 (SPEC-0003): a 180-tick ring is half full after 90 ticks', () => {
    const look = reviveLook(reviveEv(EV.REVIVE, { value: 180, value2: 40 }), ROSTER, 300);
    expect(look.ticks).toBe(180);
    const rings = new ReviveRings(90);
    rings.startRevive(7, 0, 0, 100, look);
    rings.update(190);
    const fill = rings.group.children[0].children[1];
    expect(fill.scale.x).toBeCloseTo(0.5, 10);
    rings.update(100 + 180 + 61); // past its own channel and the margin, not 300's
    expect(rings.size()).toBe(0);
    rings.dispose();
  });

  it("AC-12 (SPEC-0003): the action bar counts the seconds over the channel's own length, on both sides", () => {
    const stack = new ActionTracker();
    const hud = { kitBar: {}, promptEl: {}, refusals: { pin() {} }, actionStack: stack } as unknown as FeedbackHud;
    const fb = new RaidFeedback({ hud, root: {} as ParentNode, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => ROSTER, className: () => 'Swordmaster', touch: false });
    const inputs = (raid: Record<string, unknown>) =>
      ({ heroId: 1, hero: null, drinkItem: null, raid, roster: ROSTER, seams: [], search: null, reviverName: null, heroTeam: 1, tuning: { reviveTicks: 300, seamChannelTicks: 300 } }) as unknown as ActionInputs;

    fb.reviveStart(reviveEv(EV.REVIVE, { actor: 1, other: 7, value: 180 }));
    const [own] = stack.update(inputs({ heroRevivingSlot: 1, heroRevivingProgress: 0 }), 0);
    expect(own).toMatchObject({ id: 'reviving', time: '3 s', hint: 'Hold F · moving or a hit cancels it' });

    fb.reviveStart(reviveEv(EV.REVIVE, { actor: 7, other: 1, value: 180 }));
    const bars = stack.update(inputs({ heroRevivingSlot: -1, heroDowned: true, heroBeingRevivedProgress: 0.5, heroBleedRatio: 1, heroBleedSeconds: 60 }), 10_000);
    expect(bars.find((b) => b.id === 'revived')).toMatchObject({ time: '2 s' }); // 90 of 180 ticks left

    // A stranger revive is held on V.
    const [stranger] = deriveActions({ ...inputs({ heroRevivingSlot: 2, heroRevivingProgress: 0 }), revivingTicks: 300 });
    expect(stranger).toMatchObject({ time: '5 s', hint: 'Hold V · moving or a hit cancels it' });
  });
});

describe('SPEC-0003 AC-13: the stone has its own ring and tells the reviver it was used', () => {
  it('AC-13 (SPEC-0003): a stone revive draws the stone-coloured ring and a different start cue pitch', () => {
    const plain = reviveLook(reviveEv(EV.REVIVE, { value: 300, value2: -1 }), ROSTER, 300);
    const squad = reviveLook(reviveEv(EV.REVIVE, { value: 180, value2: 40 }), ROSTER, 300);
    const stranger = reviveLook(reviveEv(EV.REVIVE, { other: 9, value: 300, value2: 40 }), ROSTER, 300);
    expect(plain).toMatchObject({ stone: false, hex: '#ffd166', pitch: 1 });
    expect(squad).toMatchObject({ stone: true, stranger: false, color: STONE_BLUE, hex: '#4cc9f0' });
    expect(stranger).toMatchObject({ stone: true, stranger: true, color: STONE_BLUE });
    expect(new Set([plain.pitch, squad.pitch, stranger.pitch]).size).toBe(3);

    const trace = enableFeelTrace(null);
    trace.clear();
    const rings = new ReviveRings(90);
    rings.startRevive(7, 0, 0, 100, squad);
    rings.startRevive(9, 0, 0, 100, stranger);
    expect(trace.entries().map((e) => e.data)).toMatchObject([
      { color: '#4cc9f0', stone: true, dim: false, channelTicks: 180 },
      { color: '#4cc9f0', stone: true, dim: true, channelTicks: 300 },
    ]);
    feelTrace.on = false;
    trace.clear();
    rings.dispose();
  });

  it('AC-13 (SPEC-0003): "Healing stone used" shows once a stone channel ends done; an interrupted one keeps it', () => {
    const toasts: string[] = [];
    const notes: Array<[string, unknown]> = [];
    const hud = {
      kitBar: { element: {} },
      promptEl: {},
      refusals: { pin: (_: unknown, text: string, o?: { notice?: boolean }) => void (o?.notice && toasts.push(text)) },
      actionStack: { noteEnd: (id: string, end: unknown) => void notes.push([id, end]), reviverName: null },
    } as unknown as FeedbackHud;
    const fb = new RaidFeedback({ hud, root: {} as ParentNode, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => ROSTER, className: () => 'Swordmaster', touch: false });

    fb.reviveStart(reviveEv(EV.REVIVE, { value2: -1 }));
    fb.reviveEnd(reviveEv(EV.REVIVE_END, {}));
    expect(toasts).toEqual([]); // no stone in that channel

    fb.reviveStart(reviveEv(EV.REVIVE, { value2: 40 }));
    fb.reviveEnd(reviveEv(EV.REVIVE_END, { detail: 2 }));
    expect(toasts).toEqual([]);
    expect(notes.at(-1)).toEqual(['reviving', { kind: 'interrupted', label: 'Interrupted', what: 'Hit · Stone kept' }]);

    fb.reviveStart(reviveEv(EV.REVIVE, { value2: 40 }));
    fb.reviveStart(reviveEv(EV.REVIVE, { actor: 7, other: 9, value2: -1 })); // another raider's revive changes nothing
    fb.reviveEnd(reviveEv(EV.REVIVE_END, {}));
    expect(toasts).toEqual([STONE_USED_TEXT]);
  });
});

describe('downed & revive presentation', () => {
  it('the revive ring fills with elapsed ticks over the channel (AC-4)', () => {
    expect(reviveFill(0, 300)).toBe(0);
    expect(reviveFill(75, 300)).toBeCloseTo(0.25, 10);
    expect(reviveFill(150, 300)).toBeCloseTo(0.5, 10);
    expect(reviveFill(300, 300)).toBe(1);
    expect(reviveFill(400, 300)).toBe(1); // clamped, never overfull
    expect(reviveFill(-5, 300)).toBe(0); // clamped, never negative
    expect(reviveFill(10, 0)).toBe(0); // no channel length: no fill, no division by zero
  });

  it('a revive stays live for its channel plus the stale margin, then is over', () => {
    expect(reviveLive(100, 100, 300)).toBe(true);
    expect(reviveLive(100, 100 + 300 + 60, 300)).toBe(true);
    expect(reviveLive(100, 100 + 300 + 61, 300)).toBe(false);
    expect(reviveLive(100, 99, 300)).toBe(false);
  });

  it('a completed revive has no interrupt banner', () => {
    expect(reviveEndBanner(0)).toBeNull();
  });

  it('an interrupted revive names its cause (REVIVE_END detail)', () => {
    expect(reviveEndBanner(3)).toBe('REVIVE INTERRUPTED · MOVED');
    expect(reviveEndBanner(2)).toBe('REVIVE INTERRUPTED · HIT');
    expect(reviveEndBanner(5)).toBe('REVIVE INTERRUPTED · OUT OF REACH');
    expect(reviveEndBanner(99)).toBe('REVIVE INTERRUPTED'); // unknown detail: still says it was cut
  });

  it('a finished down names the killer (AC-5)', () => {
    expect(downOutBanner(0, 'Rival Ash')).toBe('FINISHED BY RIVAL ASH');
    expect(downOutBanner(0, null)).toBe('FINISHED BY AN ENEMY');
  });

  it('the other down-out causes are told truthfully (AC-5)', () => {
    expect(downOutBanner(1, 'Ash')).toBe('BLED OUT · SAFE POCKET ITEMS SECURED');
    expect(downOutBanner(4, null)).toBe('GAVE UP · SAFE POCKET ITEMS SECURED');
    expect(downOutBanner(3, null)).toBe('RAID OVER · SAFE POCKET ITEMS SECURED');
  });
});

describe('execute finisher (SPEC-0001 AC-7)', () => {
  const player = (actorId: number, team: number, x: number, over: Partial<{ downed: boolean; alive: boolean }> = {}) => ({
    actorId,
    name: `P${actorId}`,
    team,
    downed: true,
    alive: true,
    x,
    z: 0,
    ...over,
  });

  it('targets the nearest downed, living rival within the revive reach, never a squadmate or the hero', () => {
    const hero = { x: 0, z: 0 };
    const players = [
      player(0, 1, 0), // the hero
      player(1, 1, 0.5), // a downed squadmate: revived, never executed
      player(2, 2, 1.8),
      player(3, 2, 1.2),
      player(4, 3, 0.4, { alive: false }),
      player(5, 3, 0.3, { downed: false }),
      player(6, 2, 2.1), // out of reach
    ];
    expect(findNearestDownedRival(players, hero, 0, 1, 2.0)?.actorId).toBe(3);
    expect(findNearestDownedRival(players.slice(0, 2), hero, 0, 1, 2.0)).toBeNull();
    expect(findNearestDownedRival([player(6, 2, 2.1)], hero, 0, 1, 2.0)).toBeNull();
    // A rival under a running revive is not offered: the sim refuses the finisher (busy).
    expect(findNearestDownedRival([{ ...player(3, 2, 1.2), reviveProgress: 0.4 }], hero, 0, 1, 2.0)).toBeNull();
  });

  it('prompts the finisher and its progress, and names an interrupted finisher', () => {
    expect(executePrompt('P2')).toBe('[HOLD F] Finish P2');
    expect(executingPrompt('p2', 0.5)).toBe('FINISHING P2… 50% (HOLD F)');
    expect(executingPrompt('p2', 1.4)).toBe('FINISHING P2… 100% (HOLD F)');
    expect(executeEndBanner(0)).toBeNull();
    expect(executeEndBanner(3)).toBe('FINISHER INTERRUPTED · MOVED');
    expect(executeEndBanner(2)).toBe('FINISHER INTERRUPTED · HIT');
    expect(executeEndBanner(5)).toBe('FINISHER INTERRUPTED · OUT OF REACH');
    expect(executeEndBanner(6)).toBe('FINISHER INTERRUPTED · YOU WENT DOWN');
  });

  it('the execute ring shares the revive ring, keyed apart, over its own channel', () => {
    const rings = new ReviveRings(90);
    const look = reviveLook({ actor: 1, other: 7, value: 300, value2: -1 }, [], 300);
    rings.startRevive(7, 0, 0, 100, look);
    rings.startExecute(7, 0, 0, 100);
    expect(rings.size()).toBe(2);
    // The execute ring runs out after its 90-tick channel plus the stale margin; the revive ring is still live.
    rings.update(100 + 90 + 61);
    expect(rings.size()).toBe(1);
    // retain keeps each kind by its own channelled set.
    rings.startExecute(7, 0, 0, 260);
    rings.retain(new Set([7]), new Set());
    expect(rings.size()).toBe(1);
    rings.startExecute(7, 0, 0, 260);
    rings.end(7, false, 'execute');
    expect(rings.size()).toBe(1);
    rings.dispose();
  });

  it('tracks execute channels from the events and drops stale or finished ones', () => {
    const ch = new ExecuteChannels(90, 60);
    ch.start(10, 7, 100);
    ch.start(11, 8, 100);
    expect([...ch.refresh(new Set([7, 8]), 120)].sort()).toEqual([7, 8]);
    ch.end(11);
    expect([...ch.refresh(new Set([7, 8]), 120)]).toEqual([7]);
    expect([...ch.refresh(new Set([]), 121)]).toEqual([]); // the target is no longer downed
    ch.start(10, 7, 100);
    expect([...ch.refresh(new Set([7]), 100 + 90 + 61)]).toEqual([]); // past its channel and the margin
  });
});
