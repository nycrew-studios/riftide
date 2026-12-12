// @vitest-environment happy-dom
// SPEC-0017 (action bar and pinned refusals), the client part: AC-1, AC-2, AC-7, AC-9 and the DOM of the bar and the toast layer.
// The model is pure (ui/hud/actionModel.ts); the bar draws it (actionBar.ts); toasts and the event router are exercised with
// a stand-in HUD. Nothing here runs the sim.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drinkCommitFrame } from '../src/feedback/drinkFeedback';
import { FloatTextPool } from '../src/feedback/floatText';
import { OrthographicCamera } from 'three';
import { crowded, damageOffset, shortCallsign } from '../src/ui/raidLabels';
import { CacheCues, cachePrompt } from '../src/feedback/reliquary';
import type { ReliquaryInfo } from '../src/sim/types';
import { CMD, EV, SEAM_STATE, type ActorSnapshot, type PlayerRosterEntry, type RaidStatusInfo, type SeamInfo, type SimEvent } from '../src/sim/types';
import { ActionBarView } from '../src/ui/hud/actionBar';
import { GiveUpHold } from '../src/ui/hud/giveUpHold';
import { helpShortcutAvailable, SquadPingSender } from '../src/ui/squadSignals';
import {
  ActionTracker,
  deriveActions,
  DONE_HOLD_MS,
  INTERRUPT_HOLD_MS,
  MAX_STACK,
  SEARCH_DONE_HOLD_MS,
  STING_MS,
  barTitle,
  parseActionTuning,
  squadInCircle,
  stackBars,
  type ActionInputs,
} from '../src/ui/hud/actionModel';
import { HudFeed, derivePrompt, promptSeam, seamPrompt } from '../src/ui/hud/feed';
import { RaidFeedback, type FeedbackHud } from '../src/ui/hud/raidFeedback';
import { DROP_DETAIL } from '../src/sim/refusalCodes';
import { REFUSAL_FADE_MS, REFUSAL_MS, RefusalToasts } from '../src/ui/hud/refusalToast';

const TUNING = { reviveTicks: 300, seamChannelTicks: 300, seamReachM: 2.5 };
const ACTIVE_START = 31; // the drink's commit frame is 30

function hero(over: Partial<ActorSnapshot> = {}): ActorSnapshot {
  return { id: 1, ko: false, hp: 500, moveName: 'idle', moveFrame: 0, moveActiveStart: ACTIVE_START, x: 0, z: 0, ...over } as unknown as ActorSnapshot;
}

function raid(over: Partial<RaidStatusInfo> = {}): RaidStatusInfo {
  return {
    heroDowned: false, heroBleedRatio: 1, heroBleedSeconds: 60, heroBeingRevivedProgress: 0, heroRevivingSlot: -1, heroRevivingProgress: 0,
    ...over,
  } as RaidStatusInfo;
}

const ROSTER = [
  { actorId: 2, playerSlot: 1, name: 'Sera', team: 1, alive: true, extracted: false, x: 1, z: 0 },
  { actorId: 3, playerSlot: 2, name: 'Odile', team: 1, alive: true, extracted: false, x: 40, z: 0 },
] as unknown as PlayerRosterEntry[];

function inputs(over: Partial<ActionInputs> = {}): ActionInputs {
  return {
    heroId: 1, hero: hero(), drinkItem: 'Healing Potion', raid: raid(), roster: ROSTER, seams: [], search: null, reviverName: null,
    tuning: TUNING, heroTeam: 1, ...over,
  };
}

const chestSearch = (over: object = {}) => ({ place: 'Vault chest', scanning: true, progress: 0.5, revealed: 1, total: 4, allRevealed: false, ...over });

describe('SPEC-0021 AC-47 · Give up requires a fresh press while downed', () => {
  const down = raid({ heroDowned: true, giveUpHoldTicks: 3 });

  it('ignores an earlier hold and restarts the full timer after an interrupted attempt', () => {
    const hold = new GiveUpHold();
    hold.press('interact', false);
    for (let i = 0; i < down.giveUpHoldTicks; i++) expect(hold.tick(down)).toBe(false);
    expect(hold.progress).toBe(0);
    hold.release('interact');
    hold.press('interact', true);
    expect(hold.tick(down)).toBe(false);
    expect(hold.progress).toBeCloseTo(1 / 3);
    hold.release('interact');
    expect(hold.progress).toBe(0);
    hold.press('interact', true);
    expect([hold.tick(down), hold.tick(down), hold.tick(down)]).toEqual([false, false, true]);
    expect(hold.tick(down)).toBe(false);
    expect(hold.progress).toBe(0);
  });

  it('cancels on recovery and keeps the dedicated button independent from Interact release', () => {
    const hold = new GiveUpHold();
    hold.press('button', true);
    hold.tick(down);
    expect(hold.tick(raid())).toBe(false);
    expect(hold.progress).toBe(0);
    expect(hold.tick(down)).toBe(false);
    expect(hold.progress).toBe(0);
    hold.press('button', true);
    expect(hold.tick(down)).toBe(false);
    hold.release('interact');
    expect(hold.tick(down)).toBe(false);
    expect(hold.tick(down)).toBe(true);
  });
});

describe('SPEC-0034 AC-3, AC-6 and AC-8 · Bell Cache presentation', () => {
  const cache: ReliquaryInfo = {
    chest: 9, place: 0, x: 0, z: 0, bossDefeated: 1, hasKey: 1, done: 0, channeller: 1,
    progressTicks: 300, durationTicks: 900, pauseTicks: 0, markerTicks: 300, tollTick: 100, reach: 2,
  };

  it('shows both missing requirements and honors the simulation reach', () => {
    const idle = { ...cache, channeller: -1, hasKey: 0, bossDefeated: 0 };
    expect(cachePrompt(idle, 1, 0, 0)).toMatch(/Bellwarden.*sigil/);
    expect(cachePrompt({ ...idle, reach: 1 }, 1, 1.2, 0)).toContain('Move closer');
    expect(cachePrompt({ ...cache, channeller: -1 }, 1, 0, 0)).toContain('Resume');
  });

  it('SPEC-0021 AC-41 shows the touch or remapped control when the cache is ready', () => {
    const ready = { ...cache, channeller: -1 };
    expect(cachePrompt(ready, 1, 0, 0, 'USE')).toBe('[USE] Resume unlocking Bell Cache');
    expect(cachePrompt({ ...ready, progressTicks: 0 }, 1, 0, 0, 'G')).toBe('[G] Unlock Bell Cache');
    expect(cachePrompt(cache, 1, 0, 0, 'USE')).toBeNull();
  });

  it('shows active time to the carrier, even when paused, and clears the bar on completion', () => {
    const bars = (r: ReliquaryInfo) => deriveActions(inputs({ reliquary: r }));
    expect(bars(cache)[0]).toMatchObject({ id: 'reliquary', fill: 1 / 3, time: '10 s', label: 'Unlocking' });
    expect(bars({ ...cache, pauseTicks: 30 })[0]).toMatchObject({ paused: true, time: '10 s', label: 'Paused' });
    expect(bars({ ...cache, channeller: 2 })).toEqual([]);
    expect(bars({ ...cache, done: 1 })).toEqual([]);
  });

  it('rings once per visible toll and suppresses stale audio on reconnect', () => {
    const cues = new CacheCues();
    const audio = { playCacheBell: vi.fn(), play: vi.fn() };
    const banner = vi.fn();
    const frame = (r: ReliquaryInfo) => cues.update(r, 2, audio, banner);
    frame({ ...cache, tollTick: 0, markerTicks: 0 });
    frame(cache);
    frame(cache);
    const opened = { ...cache, done: 1, tollTick: 999 };
    frame(opened);
    cues.reset();
    frame(opened);
    expect(audio.playCacheBell.mock.calls).toEqual([[false], [true]]);
    expect(audio.play).not.toHaveBeenCalled();
    expect(banner).toHaveBeenCalledTimes(2);
  });
});

describe('SPEC-0017 AC-1: the action model returns one bar per running source', () => {
  it('drink: fill = drinkProgress, "Drinking · Healing Potion", seconds left to the commit', () => {
    const bars = deriveActions(inputs({ hero: hero({ moveName: 'drink_tonic', moveFrame: 12 }) }));
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({ id: 'drink', tone: 'drink', fill: 12 / drinkCommitFrame({ moveActiveStart: ACTIVE_START }) });
    expect(bars[0].fill).toBeCloseTo(0.4);
    expect(barTitle(bars[0])).toBe('Drinking · Healing Potion');
    expect(bars[0].time).toBe('0.3 s');
    expect(bars[0].hint).toContain('Walking at 50 %');
  });

  it('shows no drink bar after the commit frame or for another move', () => {
    expect(deriveActions(inputs({ hero: hero({ moveName: 'drink_tonic', moveFrame: 31 }) }))).toEqual([]);
    expect(deriveActions(inputs({ hero: hero({ moveName: 'light_1', moveFrame: 5 }) }))).toEqual([]);
  });

  it('search: (revealed + progress) / slots, "n/N" time, the place name', () => {
    const [b] = deriveActions(inputs({ search: chestSearch() }));
    expect(b).toMatchObject({ id: 'search', tone: 'search', time: '1/4' });
    expect(b.fill).toBeCloseTo(1.5 / 4);
    expect(barTitle(b)).toBe('Searching · Vault chest');
    expect(deriveActions(inputs({ search: chestSearch({ scanning: false }) }))).toEqual([]);
  });

  it('reviving: fill = heroRevivingProgress, named from the roster, seconds left from down.revive_ticks', () => {
    const [b] = deriveActions(inputs({ raid: raid({ heroRevivingSlot: 1, heroRevivingProgress: 0.4 }) }));
    expect(b).toMatchObject({ id: 'reviving', tone: 'revive', fill: 0.4, time: '3 s' });
    expect(barTitle(b)).toBe('Reviving · Sera');
    expect(b.hint).toContain('Hold F');
  });

  it('downed: fill = bleed ratio, seconds of bleed left, the Give up hint row', () => {
    const [b] = deriveActions(inputs({ raid: raid({ heroDowned: true, heroBleedRatio: 0.5, heroBleedSeconds: 29.2 }) }));
    expect(b).toMatchObject({ id: 'downed', tone: 'downed', fill: 0.5, time: '30 s', giveUp: true, paused: false });
    expect(barTitle(b)).toBe('Downed · bleeding out');
  });

  it('rift tear charging: 1 - left / total, seconds left', () => {
    const seam = { index: 0, state: SEAM_STATE.CHARGING, chargeTicksLeft: 2700, chargeTicksTotal: 3600, channelProgress: 0, channeler: -1, x: 0, z: 0, openTicksLeft: 0 } as SeamInfo;
    const [b] = deriveActions(inputs({ seams: [seam] }));
    expect(b).toMatchObject({ id: 'charge', tone: 'extract', fill: 0.25, time: '45 s' });
    expect(barTitle(b)).toBe('Rift tear charging · loud');
  });

  it('rift tear charging: only the seam the interact prompt picks, while the hero is at it (review finding 2)', () => {
    const seam = { index: 0, state: SEAM_STATE.CHARGING, chargeTicksLeft: 2700, chargeTicksTotal: 3600, channelProgress: 0, channeler: -1, x: 30, z: 0, openTicksLeft: 0 } as SeamInfo;
    expect(deriveActions(inputs({ seams: [seam] })), 'a seam charging 30 m away shows no bar').toEqual([]);
    const near = { ...seam, index: 1, state: SEAM_STATE.DORMANT, x: 1, z: 0 } as SeamInfo;
    expect(deriveActions(inputs({ seams: [seam, near] })), 'the prompt picks the near dormant seam: no bar').toEqual([]);
  });

  it('extracting: only the seam whose channeler is the hero; squad count from roster positions', () => {
    const seam = { index: 0, state: SEAM_STATE.CHANNELING, channelProgress: 0.6, channeler: 1, twoStage: true, extractRadiusM: 3, x: 0, z: 0, openTicksLeft: 0 } as SeamInfo;
    const [b] = deriveActions(inputs({ seams: [seam] }));
    expect(b).toMatchObject({ id: 'extract', fill: 0.6, time: '2 s', hint: 'Moving or a hit cancels it' });
    expect(barTitle(b)).toBe('Extracting · squad 2/3 in the circle'); // the hero and Sera inside, Odile 40 m away
    expect(deriveActions(inputs({ seams: [{ ...seam, channeler: 7 }] }))).toEqual([]);
    expect(squadInCircle(seam, hero(), ROSTER, 1, 1)).toEqual({ inside: 2, total: 3 });
    const plain = deriveActions(inputs({ seams: [{ ...seam, twoStage: false }] }))[0];
    expect(barTitle(plain)).toBe('Tearing the rift · stay still');
  });

  it('reads channel lengths and rift reach from the poses bundle and rejects missing tuning', () => {
    const balance = JSON.stringify({ raid: { 'down.revive_ticks': 300, 'seam.channel_ticks': 300 } });
    const bundle = JSON.stringify({ balance, raid: JSON.stringify({ seam: { reach_m: 2.5 } }) });
    expect(parseActionTuning(bundle)).toEqual(TUNING);
    expect(parseActionTuning(JSON.stringify({ balance, raid: { seam: { reach_m: 1.75 } } })).seamReachM).toBe(1.75);
    expect(() => parseActionTuning(JSON.stringify({ balance, raid: { seam: {} } }))).toThrow(/raid\.seam\.reach_m/);
    expect(() => parseActionTuning(JSON.stringify({ balance: { raid: { 'down.revive_ticks': 300 } } }))).toThrow(/seam\.channel_ticks/);
  });
});

describe('SPEC-0021 AC-16 · rift interaction', () => {
  const open = { index: 0, x: 2.5, z: 0, state: SEAM_STATE.OPEN, twoStage: true, extractRadiusM: 3, channeler: -1 } as SeamInfo;

  it('uses the configured interaction reach, including its edge, rather than the larger group circle', () => {
    expect(promptSeam(hero(), [open], TUNING.seamReachM)).toBe(open);
    expect(promptSeam(hero(), [open], 2.49)).toBeNull();
    const outside = { ...open, x: 2.51 };
    expect(promptSeam(hero(), [outside], TUNING.seamReachM)).toBeNull();
    expect(derivePrompt(null, raid(), [outside], ROSTER, 1)).toBeNull();
    expect(derivePrompt('[F] Loot Floor Pile', raid(), [outside], ROSTER, 1)).toBe('[F] Loot Floor Pile');
    const charging = { ...outside, state: SEAM_STATE.CHARGING, chargeTicksLeft: 600, chargeTicksTotal: 3600 };
    expect(deriveActions(inputs({ seams: [charging] }))).toEqual([]);
    expect(deriveActions(inputs({ seams: [charging], tuning: { ...TUNING, seamReachM: 2.6 } }))[0].id).toBe('charge');
  });

  it('uses one tap to activate or extract, including when a hold would give up', () => {
    const down = raid({ heroDowned: true, tick: 7200, firstTearTick: 7200 });
    const dormant = { ...open, state: SEAM_STATE.DORMANT };
    expect(seamPrompt(dormant, { ...down, tick: 7199 }, 'K')).toBe('Rift locked');
    expect(seamPrompt(dormant, down, 'K')).toBe('[TAP K] Activate rift');
    expect(seamPrompt(open, down, 'K')).toBe('[TAP K] Extract');
    expect(seamPrompt(open, down, 'USE')).toBe('[TAP USE] Extract');
    expect(seamPrompt({ ...open, twoStage: false }, down, 'USE')).toBe('STEP INSIDE THE RIFT');
    expect(seamPrompt(null, down, 'USE')).toBeNull();
    for (const state of [SEAM_STATE.CHARGING, SEAM_STATE.CHANNELING, SEAM_STATE.SHUT]) {
      expect(seamPrompt({ ...open, state }, down, 'K')).toBeNull();
    }
  });
});

describe('SPEC-0017 AC-2: stacking', () => {
  const downedRevived = () => raid({ heroDowned: true, heroBeingRevivedProgress: 0.3, heroBleedSeconds: 41 });

  it('downed + being revived: "Being revived" above "Downed", the downed bar paused with "bleed-out paused"', () => {
    const t = new ActionTracker();
    t.update(inputs({ raid: raid({ heroDowned: true }) }), 0);
    const stack = t.update(inputs({ raid: downedRevived(), reviverName: 'Sera' }), 100);
    expect(stack.map((b) => b.id)).toEqual(['revived', 'downed']);
    expect(barTitle(stack[0])).toBe('Being revived · by Sera');
    expect(stack[0].fill).toBeCloseTo(0.3);
    expect(stack[1].paused).toBe(true);
    expect(barTitle(stack[1])).toBe('Downed · bleed-out paused');
  });

  it('three candidates: the two highest priorities stay (MAX_STACK 2)', () => {
    expect(MAX_STACK).toBe(2);
    const drinking = hero({ moveName: 'drink_tonic', moveFrame: 6 });
    const bars = deriveActions(inputs({ hero: drinking, raid: downedRevived(), search: chestSearch() }));
    expect(bars.map((b) => b.id).sort()).toEqual(['downed', 'drink', 'revived', 'search']);
    expect(stackBars(bars).map((b) => b.id).sort()).toEqual(['downed', 'revived']);
    const lower = deriveActions(inputs({ hero: drinking, search: chestSearch(), raid: raid({ heroRevivingSlot: 1, heroRevivingProgress: 0.1 }) }));
    expect(stackBars(lower).map((b) => b.id).sort()).toEqual(['reviving', 'search']);
  });
});

describe('SPEC-0017 AC-7: an interrupted revive holds, names the cause and leaves', () => {
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
  });
  afterEach(() => host.remove());

  const reviveEnd = (detail: number, actor = 2, other = 1): SimEvent => ({ tick: 10, type: EV.REVIVE_END, actor, other, detail } as SimEvent);

  function makeFeedback(tracker: ActionTracker) {
    const noop = document.createElement('div');
    const hud = {
      kitBar: { element: noop, plateEl: () => noop, cellEl: () => noop, skillName: () => 'Skill' },
      tacticalBelt: { element: noop, cellEl: () => noop, tileEl: () => noop },
      promptEl: noop,
      refusals: { pin: vi.fn() },
      actionStack: Object.assign(tracker, {}),
    } as unknown as FeedbackHud;
    return new RaidFeedback({ hud, root: host, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => ROSTER, className: () => 'Swordmaster', touch: false });
  }

  it('REVIVE_HIT while being revived: is-interrupted "Interrupted · Hit · Sera took a hit" within a frame, gone after INTERRUPT_HOLD_MS', () => {
    const tracker = new ActionTracker();
    const view = new ActionBarView(host, { touch: false, onGiveUpHold() {} });
    const fb = makeFeedback(tracker);
    const frame = (now: number, r: RaidStatusInfo) => view.render(tracker.update(inputs({ raid: r }), now), 0);

    fb.reviveStart({ tick: 1, type: EV.REVIVE, actor: 2, other: 1 } as SimEvent);
    frame(0, raid({ heroDowned: true, heroBeingRevivedProgress: 0.3 }));
    expect(view.cardEl('revived')!.textContent).toContain('Being revived · by Sera');
    expect(view.cardEl('revived')!.classList.contains('is-interrupted')).toBe(false);

    fb.reviveEnd(reviveEnd(2)); // the sim's event; the revive channel is over in the same snapshot
    frame(16, raid({ heroDowned: true, heroBeingRevivedProgress: 0 }));
    const card = view.cardEl('revived')!;
    expect(card.classList.contains('is-interrupted')).toBe(true);
    expect(card.querySelector('.rc-action__label')!.textContent).toBe('Interrupted · Hit · Sera took a hit');
    expect(card.querySelector('.rc-action__time')!.textContent).toBe('✕');
    expect(card.querySelector<HTMLElement>('.rc-action__hint')!.hidden).toBe(true); // the cause replaces the hint
    expect(view.cardEl('downed')).not.toBeNull(); // the downed bar stays under it

    frame(16 + INTERRUPT_HOLD_MS - 1, raid({ heroDowned: true }));
    expect(view.cardEl('revived')).not.toBeNull();
    frame(16 + INTERRUPT_HOLD_MS, raid({ heroDowned: true }));
    expect(view.cardEl('revived')).toBeNull();
    expect(host.querySelectorAll('.rc-action')).toHaveLength(1);
  });

  it('a retry within the hold replaces the interrupted bar with the running one', () => {
    const tracker = new ActionTracker();
    const fb = makeFeedback(tracker);
    tracker.update(inputs({ raid: raid({ heroDowned: true, heroBeingRevivedProgress: 0.3 }) }), 0);
    fb.reviveEnd(reviveEnd(3));
    expect(tracker.update(inputs({ raid: raid({ heroDowned: true }) }), 16).find((b) => b.id === 'revived')?.state).toBe('interrupted');
    const retry = tracker.update(inputs({ raid: raid({ heroDowned: true, heroBeingRevivedProgress: 0.05 }) }), 400);
    expect(retry.find((b) => b.id === 'revived')).toMatchObject({ state: 'running' });
  });

  it('the reviver side: a hit reads "Interrupted · Hit"; RELEASED clears with no hold', () => {
    const tracker = new ActionTracker();
    const fb = makeFeedback(tracker);
    const running = raid({ heroRevivingSlot: 1, heroRevivingProgress: 0.5 });
    tracker.update(inputs({ raid: running }), 0);
    fb.reviveEnd(reviveEnd(2, 1, 2));
    const [b] = tracker.update(inputs({ raid: raid() }), 16);
    expect(barTitle(b)).toBe('Interrupted · Hit');

    const t2 = new ActionTracker();
    const fb2 = makeFeedback(t2);
    t2.update(inputs({ raid: running }), 0);
    fb2.reviveEnd(reviveEnd(1, 1, 2));
    expect(t2.update(inputs({ raid: raid() }), 16)).toEqual([]);
  });

  it('search and tear ends: a cause holds, a silent end clears, an open place with every slot revealed reads "Searched"', () => {
    const tracker = new ActionTracker();
    const fb = makeFeedback(tracker);
    const ev = (type: number, detail: number) => ({ tick: 3, type, actor: 1, other: -1, detail } as SimEvent);
    tracker.update(inputs({ search: chestSearch() }), 0);
    fb.searchClose(ev(EV.SEARCH_CLOSE, 1), 1);
    expect(barTitle(tracker.update(inputs(), 16)[0])).toBe('Search stopped · Hit');

    const t2 = new ActionTracker();
    t2.update(inputs({ search: chestSearch({ revealed: 3, progress: 0.9 }) }), 0);
    const done = t2.update(inputs({ search: chestSearch({ scanning: false, revealed: 4, allRevealed: true }) }), 16);
    expect(done[0]).toMatchObject({ id: 'search', state: 'done', label: 'Searched', time: '✓' });
    expect(t2.update(inputs({ search: chestSearch({ scanning: false, revealed: 4, allRevealed: true }) }), 16 + SEARCH_DONE_HOLD_MS)).toEqual([]);

    const t3 = new ActionTracker();
    const fb3 = makeFeedback(t3);
    const seam = { index: 0, state: SEAM_STATE.CHANNELING, channelProgress: 0.5, channeler: 1, twoStage: true, x: 0, z: 0, openTicksLeft: 0 } as SeamInfo;
    t3.update(inputs({ seams: [seam] }), 0);
    fb3.seamChannelEnd(ev(EV.SEAM_CHANNEL_END, 2), 1);
    expect(barTitle(t3.update(inputs(), 16)[0])).toBe('Extraction reset · Moved');

    // CHANNEL_DONE (detail 0): the tear finished reads done (✓), not a silent clear.
    const t4 = new ActionTracker();
    t4.update(inputs({ seams: [seam] }), 0);
    makeFeedback(t4).seamChannelEnd(ev(EV.SEAM_CHANNEL_END, 0), 1);
    expect(t4.update(inputs(), 16)[0]).toMatchObject({ id: 'extract', state: 'done', time: '✓', fill: 1 });
  });

  it('a T4 / T5 reveal during the search pulses its bar (is-sting) for STING_MS', () => {
    const t = new ActionTracker();
    expect(t.update(inputs({ search: chestSearch({ topTier: 2 }) }), 0)[0].sting).toBe(false);
    expect(t.update(inputs({ search: chestSearch({ revealed: 2, topTier: 4 }) }), 16)[0].sting).toBe(true);
    expect(t.update(inputs({ search: chestSearch({ revealed: 2, topTier: 4 }) }), 16 + STING_MS)[0].sting).toBe(false);
  });

  it('drink: cut short keeps the potion ("Drink cancelled · potion kept"); reaching the commit reads done', () => {
    const t = new ActionTracker();
    t.update(inputs({ hero: hero({ moveName: 'drink_tonic', moveFrame: 10 }) }), 0);
    t.noteEnd('drink', { kind: 'interrupted', label: 'Drink cancelled', what: 'potion kept' });
    expect(barTitle(t.update(inputs({ hero: hero({ moveName: 'light_1' }) }), 16)[0])).toBe('Drink cancelled · potion kept');

    const d = new ActionTracker();
    d.update(inputs({ hero: hero({ moveName: 'drink_tonic', moveFrame: 30 }) }), 0);
    const [done] = d.update(inputs({ hero: hero({ moveName: 'drink_tonic', moveFrame: 31 }) }), 16);
    expect(done).toMatchObject({ id: 'drink', state: 'done', time: '✓', fill: 1 });
    expect(d.update(inputs({ hero: hero({ moveName: 'drink_tonic', moveFrame: 40 }) }), 16 + DONE_HOLD_MS)).toEqual([]);
  });
});

describe('SPEC-0017 AC-9: the interact prompt keeps only the verb', () => {
  const players = [{ playerSlot: 1, name: 'Sera', alive: true, downed: true }] as PlayerRosterEntry[];
  const channel = { index: 0, state: SEAM_STATE.CHANNELING, channelProgress: 0.6, twoStage: true, channeler: 1 } as SeamInfo;

  // "No progress digits": no `%` and no seconds ("3 s", "2.5 s"); a name with a digit is not progress.
  const PROGRESS = /%|\d+(\.\d+)?\s*s\b/;

  it('a revive channel and a seam channel carry no progress digits (no %, no seconds)', () => {
    const revive = derivePrompt('[HOLD F] Revive Sera', raid({ heroRevivingSlot: 1, heroRevivingProgress: 0.43 }), [], players);
    expect(revive).toBe('HOLD F · REVIVE SERA');
    expect(revive).not.toMatch(PROGRESS);
    const tear = derivePrompt(null, raid(), [channel], players, 1);
    expect(tear === null || !PROGRESS.test(tear)).toBe(true);
    const ready = { ...channel, state: SEAM_STATE.OPEN, openTicksLeft: 900 };
    const open = derivePrompt(seamPrompt(ready, raid(), 'F'), raid(), [ready], players);
    expect(open).not.toMatch(PROGRESS);
  });

  it("only the hero's own channel hides the prompt; another player's channel leaves it up (review finding 3)", () => {
    expect(derivePrompt('[F] Search Vault chest', raid(), [channel], players, 1), 'the hero channels').toBeNull();
    expect(derivePrompt('[F] Search Vault chest', raid(), [{ ...channel, channeler: 7 }], players, 1)).toBe('[F] Search Vault chest');
  });

  it('the rendered prompt element holds the verb only', () => {
    const feed = new HudFeed({ onInteract() {} });
    feed.renderPrompt(derivePrompt('[F] Search Vault chest', raid(), [], players), false);
    expect(feed.promptEl.textContent).toBe('[F] Search Vault chest');
    feed.renderPrompt(derivePrompt(null, raid({ heroRevivingSlot: 1, heroRevivingProgress: 0.43 }), [], players), false);
    expect(feed.promptEl.textContent).not.toMatch(PROGRESS);
  });

  it('#downed-panel is gone from the feed', () => {
    const feed = new HudFeed({ onInteract() {} });
    expect(feed.elements().some((e) => e.id === 'downed-panel')).toBe(false);
  });
});

describe('SPEC-0017 action bar DOM', () => {
  it('SPEC-0027 AC-1 reserves remapped keys and keeps the Help button independent', () => {
    const host = document.createElement('div');
    const onGiveUpHold = vi.fn(), onHelp = vi.fn();
    const view = new ActionBarView(host, { touch: false, onGiveUpHold, onHelp });
    view.syncKeybinds({ interact: 'KeyG' });
    view.render(new ActionTracker().update(inputs({ raid: raid({ heroDowned: true }) }), 0), 0, true);
    const help = host.querySelector<HTMLButtonElement>('#squad-help-btn')!;
    const key = help.querySelector<HTMLElement>('.rc-key')!;
    expect(helpShortcutAvailable({ interact: 'KeyG' })).toBe(false);
    expect(helpShortcutAvailable({ map: 'KeyG' })).toBe(false);
    expect(key.style.display).toBe('none');
    expect(host.querySelector('#give-up-btn .rc-key')!.textContent).toBe('G');
    help.click();
    expect(onHelp).toHaveBeenCalledOnce();
    expect(onGiveUpHold).not.toHaveBeenCalled();
    view.syncKeybinds({ interact: 'KeyF' });
    expect(key.style.display).toBe('');
    expect(host.querySelector('#give-up-btn .rc-key')!.textContent).toBe('F');
  });

  it.each([' ', 'Enter'])('SPEC-0027 AC-1 releasing G preserves a Give up hold on %j', (key) => {
    const host = document.createElement('div');
    const onGiveUpHold = vi.fn();
    const view = new ActionBarView(host, { touch: false, onGiveUpHold, onHelp: vi.fn() });
    view.render(new ActionTracker().update(inputs({ raid: raid({ heroDowned: true }) }), 0), 0, true);
    const give = host.querySelector<HTMLButtonElement>('#give-up-btn')!;
    give.dispatchEvent(new KeyboardEvent('keydown', { key }));
    give.dispatchEvent(new KeyboardEvent('keyup', { key: 'g', code: 'KeyG' }));
    expect(onGiveUpHold.mock.calls).toEqual([[true]]);
    give.dispatchEvent(new KeyboardEvent('keyup', { key }));
    expect(onGiveUpHold.mock.calls).toEqual([[true], [false]]);
  });

  it('SPEC-0027 AC-1 rejects early Help after a map ping and allows a retry at 250 ms', () => {
    const send = vi.fn(() => true);
    const sender = new SquadPingSender(send);
    expect(sender.submit(1, 2, 0)).toBe('sent');
    expect(sender.submitHelp(3, 4, true, 249)).toBe('early');
    expect(sender.submitHelp(3, 4, true, 250)).toBe('sent');
    expect(send.mock.calls).toEqual([[1, 2], [3, 4]]);
    send.mockReturnValueOnce(false);
    expect(sender.submit(3, 4, 500)).toBe('offline');
    expect(sender.submit(3, 4, 501)).toBe('sent');
  });

  it('draws bars newest on top, fills with scaleX, and holds Give up on the downed bar (≥ one hold button)', () => {
    const host = document.createElement('div');
    const onHold = vi.fn();
    const onHelp = vi.fn();
    const view = new ActionBarView(host, { touch: true, onGiveUpHold: onHold, onHelp });
    const t = new ActionTracker();
    t.update(inputs({ raid: raid({ heroDowned: true }) }), 0);
    const bars = t.update(inputs({ raid: raid({ heroDowned: true, heroBeingRevivedProgress: 0.3 }), reviverName: 'Sera' }), 50);
    view.render(bars, 0.5);
    const help = host.querySelector<HTMLButtonElement>('#squad-help-btn')!;
    expect(help.disabled).toBe(true);
    view.render(bars, 0.5, true);
    help.click();
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(onHold).not.toHaveBeenCalled();
    expect([...host.children].map((c) => (c as HTMLElement).dataset.action)).toEqual(['revived', 'downed']);
    expect(host.querySelector<HTMLElement>('[data-action="revived"] .rc-action__fill')!.style.transform).toBe('scaleX(0.3)');
    expect(host.querySelector('[data-action="downed"]')!.classList.contains('is-paused')).toBe(true);
    expect(host.querySelector('[data-action="downed"] .rc-action__label')!.textContent).toBe('Bleed paused');
    const give = host.querySelector<HTMLElement>('#give-up-btn')!;
    expect(give.textContent).toContain('Give up');
    expect(give.style.getPropertyValue('--hold')).toBe('0.5');
    give.dispatchEvent(new Event('pointerdown'));
    give.dispatchEvent(new Event('pointerup'));
    expect(onHold.mock.calls).toEqual([[true], [false]]);
    expect(host.firstElementChild!.classList.contains('rc-action--sm')).toBe(true);
    view.render([], 0);
    expect(host.childElementCount).toBe(0);
  });
});

describe('SPEC-0017 pinned refusal toasts', () => {
  let layerRoot: HTMLElement;
  let mount: HTMLElement;
  let nope: ReturnType<typeof vi.fn>;
  let toasts: RefusalToasts;
  const rect = (left: number, top: number, w: number, h: number) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h, x: left, y: top }) as DOMRect;

  beforeEach(() => {
    vi.useFakeTimers();
    layerRoot = document.createElement('div');
    mount = document.createElement('div');
    document.body.append(layerRoot, mount);
    nope = vi.fn();
    toasts = new RefusalToasts(layerRoot, mount, nope);
  });
  afterEach(() => {
    vi.useRealTimers();
    layerRoot.remove();
    mount.remove();
  });

  function control(left: number, top: number): HTMLElement {
    const cell = document.createElement('span');
    cell.className = 'hud-cell';
    const btn = document.createElement('button');
    cell.append(btn);
    document.body.append(cell);
    cell.getBoundingClientRect = () => rect(left, top, 50, 50);
    btn.getBoundingClientRect = cell.getBoundingClientRect;
    return cell;
  }

  it('pins the reason above the control, shakes it, plays the cue and hides the tooltip while it shows', () => {
    const cell = control(100, 500);
    const btn = cell.firstElementChild as HTMLElement;
    const el = toasts.pin(cell, 'Already at full health', { flash: btn });
    expect(el.textContent).toBe('Already at full health');
    expect(el.querySelector('.rc-toast--refusal')).not.toBeNull();
    expect(el.style.left).toBe('125px');
    expect(el.style.top).toBe('486px'); // 14 px above the control's top (the toast is 0 px tall in the test DOM)
    expect(btn.classList.contains('is-refused')).toBe(true);
    expect(cell.classList.contains('has-refusal')).toBe(true);
    expect(nope).toHaveBeenCalledTimes(1);
  });

  it('lifts above the action bar when one shows over it', () => {
    const cell = control(100, 500);
    mount.getBoundingClientRect = () => rect(60, 380, 390, 80);
    mount.append(document.createElement('div'));
    const el = toasts.pin(cell, 'Already at full health');
    expect(el.style.top).toBe('366px'); // 14 px above the bar's top (380)
  });

  it('one toast per control: a repeat replaces it; two controls keep two; it fades after REFUSAL_MS and is removed after the fade', () => {
    const a = control(100, 500);
    const b = control(300, 500);
    toasts.pin(a, 'Already at full health');
    toasts.pin(a, 'Already at full health');
    toasts.pin(b, 'Not enough mana');
    expect(layerRoot.querySelectorAll('.hud-refusal')).toHaveLength(2);
    expect(toasts.toastFor(a)).not.toBeNull();
    vi.advanceTimersByTime(REFUSAL_MS);
    expect(toasts.toastFor(a)!.classList.contains('is-leaving')).toBe(true);
    vi.advanceTimersByTime(REFUSAL_FADE_MS);
    expect(layerRoot.querySelectorAll('.hud-refusal')).toHaveLength(0);
    expect(a.classList.contains('has-refusal')).toBe(false);
  });

  it('downed with LMB held 30 ticks: at most one toast and one cue (review finding 1)', () => {
    const kitCell = control(100, 500);
    const hud = {
      kitBar: { element: kitCell, plateEl: () => kitCell, cellEl: () => kitCell, skillName: () => 'Skill' },
      tacticalBelt: { element: kitCell, cellEl: () => kitCell, tileEl: () => kitCell },
      promptEl: kitCell,
      refusals: toasts,
      actionStack: { noteEnd() {}, reviverName: null },
    } as unknown as FeedbackHud;
    const fb = new RaidFeedback({ hud, root: layerRoot, heroId: () => 1, moveRoles: () => new Map(), moveName: () => '', roster: () => [], className: () => 'Swordmaster', touch: false });
    const drop = (tick: number, cmd: number): SimEvent => ({ tick, type: EV.COMMAND_DROPPED, actor: 1, other: -1, move: -1, value: cmd, detail: DROP_DETAIL.DOWNED } as SimEvent);
    for (let tick = 0; tick < 30; tick++) {
      if (tick === 0) fb.commandDropped(drop(tick, CMD.LIGHT)); // the press edge
      fb.commandDropped(drop(tick, CMD.LIGHT_HOLD)); // the hold, every tick
      vi.advanceTimersByTime(16);
    }
    expect(layerRoot.querySelectorAll('.hud-refusal').length).toBeLessThanOrEqual(1);
    expect(nope).toHaveBeenCalledTimes(1);
    // Pressed again every tick (MOBA auto-attack): the same text on the same control is one toast, one cue, one shake.
    for (let tick = 30; tick < 60; tick++) fb.commandDropped(drop(tick, CMD.LIGHT));
    expect(layerRoot.querySelectorAll('.hud-refusal')).toHaveLength(1);
    expect(nope).toHaveBeenCalledTimes(1);
  });

  it('REFUSAL_MS is 1800 ms with a 200 ms fade (SPEC-0017 §4)', () => {
    expect(REFUSAL_MS).toBe(1800);
    expect(REFUSAL_FADE_MS).toBe(200);
  });
});

describe('#65: no stale or invalid instruction (revive target, downed, eliminated, spectating)', () => {
  const sera = (over: Partial<PlayerRosterEntry> = {}) =>
    ({ playerSlot: 1, actorId: 2, name: 'Sera', team: 1, alive: true, downed: true, ...over }) as PlayerRosterEntry;

  it('a revive instruction ends when its target dies (the roster says Fallen)', () => {
    const dead = sera({ alive: false, downed: false });
    expect(derivePrompt(null, raid({ heroRevivingSlot: 1, heroRevivingProgress: 0.43 }), [], [dead])).toBeNull();
  });

  it('a revive instruction ends when its target recovers', () => {
    expect(derivePrompt(null, raid({ heroRevivingSlot: 1 }), [], [sera({ alive: true, downed: false })])).toBeNull();
  });

  it('a revive instruction ends when its target has left the roster', () => {
    expect(derivePrompt(null, raid({ heroRevivingSlot: 1 }), [], [])).toBeNull();
  });

  it('a living, still downed target keeps the revive instruction', () => {
    expect(derivePrompt(null, raid({ heroRevivingSlot: 1 }), [], [sera()])).toBe('HOLD F · REVIVE SERA');
  });

  it('names no action while the hero is downed, eliminated or spectating', () => {
    const roster = [sera()];
    expect(derivePrompt('[F] Search Orin', raid(), [], roster, 9, false), 'loot while out').toBeNull();
    expect(derivePrompt('[F] Loot Floor Pile', raid(), [], roster, 9, false), 'pile while out').toBeNull();
    expect(derivePrompt(null, raid({ heroRevivingSlot: 1 }), [], roster, 9, false), 'revive while out').toBeNull();
    expect(derivePrompt('[F] Extract', raid(), [], roster, 9, false), 'extract while out').toBeNull();
  });

  it('keeps the action instruction for a living hero that can act', () => {
    expect(derivePrompt('[F] Search Orin', raid(), [], [])).toBe('[F] Search Orin');
  });
});
describe('SPEC-0026 AC-3: floating damage in a crowded fight', () => {
  it('keeps player names intact and shortens bot callsigns only near another anchor', () => {
    const point = { x: 400, y: 200 };
    expect(crowded(point, [point])).toBe(false);
    expect(crowded(point, [point, { x: 540, y: 215 }])).toBe(true);
    expect(crowded(point, [point, { x: 450, y: 260 }])).toBe(false);
    expect(shortCallsign('[BOT] Lyra', true)).toBe('Lyra');
    expect(shortCallsign('[BOT] Lyra', false)).toBe('[BOT] Lyra');
    expect(shortCallsign('[BOT] ', true)).toBe('[BOT] ');
  });

  it('lifts a hit clear of a fighter and a second hit without clipping the top', () => {
    const hit = { left: 50, right: 80, top: 100, bottom: 124 };
    const body = { ...hit, top: 112, bottom: 162 };
    const other = { ...hit, top: 80, bottom: 99 };
    expect(damageOffset(hit, [other, body], 200)).toEqual({ dx: 0, lift: 47 });
    expect(damageOffset(hit, [body, other], 200)).toEqual({ dx: 0, lift: 47 });
    expect(damageOffset(hit, [{ ...body, left: 105, right: 165 }], 200)).toEqual({ dx: 0, lift: 0 });
    expect(damageOffset(hit, [{ ...body, top: 10 }], 200)).toEqual({ dx: 0, lift: 0 });
  });

  it('SPEC-0026 AC-3 uses the nearest higher gap without clipping the number or hiding a warning', () => {
    const hit = { left: 30, right: 70, top: 100, bottom: 124 };
    const body = { ...hit, top: 112, bottom: 162 };
    const warning = { left: 48, right: 54, top: 4, bottom: 99 };
    expect(damageOffset(hit, [body, warning], 110)).toEqual({ dx: -25, lift: 15 });
    expect(damageOffset(hit, [warning, body], 110)).toEqual({ dx: -25, lift: 15 });
    const edge = { left: 0, right: 10, top: 4, bottom: 99 };
    expect(damageOffset(hit, [body, warning, edge], 110)).toEqual({ dx: 27, lift: 15 });
    expect(damageOffset(hit, [body, warning, edge], 100)).toEqual({ dx: 0, lift: 0 });
  });
  function scene() {
    const root = document.createElement('div');
    const pool = new FloatTextPool(root);
    const labels = () => Array.from(root.children)
      .filter(el => (el as HTMLElement).style.display !== 'none')
      .map(el => el.textContent);
    return { pool, labels, root };
  }

  it('SPEC-0026 AC-7: hidden hits give new and merged numbers no horizontal motion', () => {
    const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 30);
    camera.position.set(0, 10, 0);
    camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    for (const first of [0, 1]) {
      const { pool, labels, root } = scene();
      const hit = { actor: 3, other: 1, tick: 10 };
      pool.spawn(8, 0, 1, 0, 'normal', first, 0, hit);
      if (first) pool.spawn(5, 0, 1, 0, 'normal', 0, 0, { ...hit, tick: 11 });
      const label = root.querySelector<HTMLElement>('.raid-float')!;
      // Labels have a random initial offset. Compare their position over time, independent of pop scale.
      const position = (dt: number) => {
        pool.update(dt, camera, 800, 600);
        return label.style.transform.split(')')[0];
      };
      const initial = position(0);
      expect(initial).toMatch(/^translate3d\(/);
      expect(position(0.05)).toBe(initial);
      expect(labels()).toEqual([first ? '13' : '8']);
    }
  });

  it('keeps a 12-tick window anchored to the first hit, even across repeated hits', () => {
    const { pool, labels } = scene();
    for (const tick of [100, 100, 111, 112, 113]) {
      pool.spawn(10, 0, 1, 0, 'normal', 1, 0, { actor: 0, other: 1, tick });
    }
    expect(labels()).toEqual(['30', '20']);
    pool.clear();
    pool.spawn(8, 0, 1, 0, 'normal', 1, 0, { actor: 0, other: 1, tick: 113 });
    expect(labels()).toEqual(['8']);
  });

  it('separates sources, targets, critical hits and hits without a visible target', () => {
    const { pool, labels } = scene();
    const hit = { actor: 0, other: 1, tick: 6 };
    pool.spawn(6, 0, 1, 0, 'normal', 1, 0, hit);
    pool.spawn(7, 0, 1, 0, 'normal', 1, 0, { ...hit, actor: 2 });
    pool.spawn(8, 0, 1, 0, 'normal', 1, 0, { ...hit, other: 2 });
    pool.spawn(75, 0, 1, 0, 'crit', 1, 0, hit);
    pool.spawn(85, 0, 1, 0, 'crit', 1, 0, hit);
    pool.spawn(9, 0, 1, 0, 'normal');
    pool.spawn(10, 0, 1, 0, 'normal');
    pool.spawn(11, 0, 1, 0, 'normal', 1, 0, hit);
    expect(labels()).toEqual(['17', '7', '8', '160!', '9', '10']);
  });

  it('keeps incoming heavy hits separate from light hits, healing, guard breaks and knockout text', () => {
    const { pool, labels } = scene();
    const hit = { actor: 1, other: 0, tick: 6 };
    pool.spawn(12, 0, 1, 0, 'stagger', 1, 0, hit, false);
    pool.spawn(80, 0, 1, 0, 'stagger', 1, 0, hit, true);
    pool.spawn('+25', 0, 1, 0, 'heal');
    pool.spawn('GUARD BREAK!', 0, 1, 0, 'guard_break');
    pool.spawn('SLAIN', 0, 1, 0, 'stagger');
    pool.spawn(8, 0, 1, 0, 'stagger', 1, 0, hit, false);
    expect(labels()).toEqual(['20', '80', '+25', 'GUARD BREAK!', 'SLAIN']);
  });
});
