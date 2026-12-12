// @vitest-environment happy-dom
// SPEC-0017 (action bar and pinned refusals), the client part: AC-1, AC-2, AC-7, AC-9 and the DOM of the bar and the toast layer.
// The model is pure (ui/hud/actionModel.ts); the bar draws it (actionBar.ts); toasts and the event router are exercised with
// a stand-in HUD. Nothing here runs the sim.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drinkCommitFrame } from '../src/feedback/drinkFeedback';
import { CMD, EV, SEAM_STATE, type ActorSnapshot, type PlayerRosterEntry, type RaidStatusInfo, type SeamInfo, type SimEvent } from '../src/sim/types';
import { ActionBarView } from '../src/ui/hud/actionBar';
import { ReviveOffer } from '../src/ui/hud/reviveOffer';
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
import { HudFeed, derivePrompt } from '../src/ui/hud/feed';
import { RaidFeedback, type FeedbackHud } from '../src/ui/hud/raidFeedback';
import { DROP_DETAIL } from '../src/sim/refusalCodes';
import { REFUSAL_FADE_MS, REFUSAL_MS, RefusalToasts } from '../src/ui/hud/refusalToast';

const TUNING = { reviveTicks: 300, seamChannelTicks: 300 };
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
    expect(b).toMatchObject({ id: 'extract', fill: 0.6, time: '2 s', hint: 'Stepping out resets it' });
    expect(barTitle(b)).toBe('Extracting · squad 2/3 in the circle'); // the hero and Sera inside, Odile 40 m away
    expect(deriveActions(inputs({ seams: [{ ...seam, channeler: 7 }] }))).toEqual([]);
    expect(squadInCircle(seam, hero(), ROSTER, 1, 1)).toEqual({ inside: 2, total: 3 });
    const plain = deriveActions(inputs({ seams: [{ ...seam, twoStage: false }] }))[0];
    expect(barTitle(plain)).toBe('Tearing the rift · stay still');
  });

  it('reads the channel lengths from the poses bundle and throws on a missing key', () => {
    const bundle = JSON.stringify({ balance: JSON.stringify({ raid: { 'down.revive_ticks': 300, 'seam.channel_ticks': 300 } }) });
    expect(parseActionTuning(bundle)).toEqual(TUNING);
    expect(() => parseActionTuning(JSON.stringify({ balance: { raid: { 'down.revive_ticks': 300 } } }))).toThrow(/seam\.channel_ticks/);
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
    const open = derivePrompt(null, raid(), [{ ...channel, state: SEAM_STATE.OPEN, openTicksLeft: 900 }], players);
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
  it('draws bars newest on top, fills with scaleX, and holds Give up on the downed bar (≥ one hold button)', () => {
    const host = document.createElement('div');
    const onHold = vi.fn();
    const view = new ActionBarView(host, { touch: true, onGiveUpHold: onHold });
    const t = new ActionTracker();
    t.update(inputs({ raid: raid({ heroDowned: true }) }), 0);
    view.render(t.update(inputs({ raid: raid({ heroDowned: true, heroBeingRevivedProgress: 0.3 }), reviverName: 'Sera' }), 50), 0.5);
    expect([...host.children].map((c) => (c as HTMLElement).dataset.action)).toEqual(['revived', 'downed']);
    expect(host.querySelector<HTMLElement>('[data-action="revived"] .rc-action__fill')!.style.transform).toBe('scaleX(0.3)');
    expect(host.querySelector('[data-action="downed"]')!.classList.contains('is-paused')).toBe(true);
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

describe('SPEC-0003 AC-17: the stranger-revive prompt and the touch Revive button', () => {
  const offer = { name: 'Vex', text: '[Hold V] Revive Vex (stranger)' };
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
  });
  afterEach(() => host.remove());

  const rig = (touch: boolean) => {
    const log: boolean[] = [];
    let held = false;
    const input = {
      setReviveStrangerHeld: (h: boolean) => {
        if (h !== held) log.push((held = h));
      },
      isReviveStrangerHeld: () => held,
    };
    return { log, input, view: new ReviveOffer(host, input, touch) };
  };
  const pointer = (el: EventTarget, type: string, pointerId: number) =>
    el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId }));

  it('AC-17 (SPEC-0003): desktop shows the V prompt only with an offer, and holding it holds V', () => {
    const { view, log } = rig(false);
    expect(view.render(null, false)).toBeNull(); // nothing for the action bar on desktop
    const pill = host.querySelector<HTMLElement>('.stranger-prompt')!;
    expect(pill.classList.contains('hidden')).toBe(true);
    view.render(offer, false);
    expect(pill.classList.contains('hidden')).toBe(false);
    expect(pill.textContent).toBe(offer.text);
    pointer(pill, 'pointerdown', 4);
    view.render(null, false); // the channel started: the pill hides, the release must still arrive
    pointer(window, 'pointerup', 4);
    expect(log).toEqual([true, false]);
  });

  it('AC-17 (SPEC-0003): touch puts a Revive button in the action bar while the prompt shows or it is held', () => {
    const { view, log } = rig(true);
    const bar = new ActionBarView(host, { touch: true, onGiveUpHold() {} });
    const draw = (o: typeof offer | null, blocked = false) => bar.render([], 0, view.render(o, blocked));
    draw(null);
    expect(host.querySelector('.hud-revive-btn')).toBeNull();
    draw(offer);
    const btn = host.querySelector<HTMLElement>('.hud-revive-btn')!;
    expect(btn.textContent).toBe('Revive Vex');
    pointer(btn, 'pointerdown', 7);
    draw(null); // the channel runs: the button stays under the thumb
    expect(host.querySelector('.hud-revive-btn')).toBe(btn);
    pointer(btn, 'pointerup', 7);
    draw(null);
    expect(host.querySelector('.hud-revive-btn')).toBeNull();
    expect(log).toEqual([true, false]);

    draw(offer);
    pointer(host.querySelector('.hud-revive-btn')!, 'pointerdown', 8);
    draw(offer, true); // the hero went down: the hold ends and the button leaves
    expect(log).toEqual([true, false, true, false]);
    expect(host.querySelector('.hud-revive-btn')).toBeNull();
  });
});
