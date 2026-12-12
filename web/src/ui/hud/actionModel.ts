// SPEC-0017 §3.1 action model: the pure part of the action bar. It reads sim state (the drink move, the raid status, the
// seams, the hero's open container) and returns the bars to show; it never times an action itself. The only clocks here are
// the hold of an interrupted or done bar (`INTERRUPT_HOLD_MS`, `DONE_HOLD_MS`), which are presentation. `actionBar.ts` draws it.
import { DRINK_MOVE, drinkCommitFrame, drinkProgress } from '../../feedback/drinkFeedback';
import {
  SEAM_STATE,
  type ActorSnapshot,
  type BodyContainerInfo,
  type ChestContainerInfo,
  type PlayerRosterEntry,
  type ReliquaryInfo,
  type RaidStatusInfo,
  type SeamInfo,
} from '../../sim/types';
import { promptSeam } from './feed';
import { TICKS_PER_SECOND } from './kitModel';

/** Client tunables (SPEC-0017 §4). */
export const MAX_STACK = 2; // bounds 1-3
export const INTERRUPT_HOLD_MS = 1200; // bounds 600-2500
export const DONE_HOLD_MS = 600; // bounds 300-2000
export const SEARCH_DONE_HOLD_MS = 1400; // bounds 300-2000
/** How long a T4 / T5 reveal pulses the search bar (`is-sting`). */
export const STING_MS = 900;

export type ActionId = 'revived' | 'downed' | 'reviving' | 'extract' | 'search' | 'drink' | 'charge' | 'reliquary';
/** The kit's `.rc-action--{tone}` colour. */
export type ActionTone = 'drink' | 'revive' | 'search' | 'extract' | 'downed';
export type ActionState = 'running' | 'interrupted' | 'done';

/** Highest first: downed / being revived > reviving > extracting > search > drink > tear charging (§3.1). */
export const ACTION_PRIORITY: Record<ActionId, number> = { revived: 7, downed: 6, reviving: 5, extract: 4, reliquary: 4, search: 3, drink: 2, charge: 1 };

const TONE: Record<ActionId, ActionTone> = { revived: 'revive', downed: 'downed', reviving: 'revive', extract: 'extract', reliquary: 'search', search: 'search', drink: 'drink', charge: 'extract' };
const SEP = ' · ';

export interface ActionBarSpec {
  id: ActionId;
  tone: ActionTone;
  state: ActionState;
  /** "Drinking", "Interrupted"; the bar reads `label · what`. */
  label: string;
  what: string;
  /** 0..1, drawn as `transform: scaleX`. */
  fill: number;
  /** Seconds left, `n/N`, ✓ or ✕. */
  time: string;
  /** The hint row under the track; null for none. */
  hint: string | null;
  /** The downed bar's hint row holds the Give up hold button instead of text. */
  giveUp: boolean;
  /** Downed while being revived: the bleed is paused, the fill dims. */
  paused: boolean;
  /** A T4 / T5 reveal pulses the search bar. */
  sting: boolean;
}

/** `label · what`, the text the bar reads. */
export function barTitle(b: Pick<ActionBarSpec, 'label' | 'what'>): string {
  return b.what ? `${b.label}${SEP}${b.what}` : b.label;
}

export interface ActionTuning {
  /** `down.revive_ticks` (balance.json). */
  reviveTicks: number;
  /** `seam.channel_ticks` (balance.json). */
  seamChannelTicks: number;
  /** `seam.reach_m` (raid.json). This is smaller than the group extraction circle. */
  seamReachM: number;
}

/** One document of the poses bundle: the bundle stores each file as JSON text or as an object. */
export function bundleDoc(bundleJson: string, name: string): Record<string, unknown> {
  const raw = (JSON.parse(bundleJson) as Record<string, unknown>)[name];
  const doc = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined;
  if (!doc || typeof doc !== 'object') throw new Error(`poses bundle: ${name} is missing`);
  return doc;
}

/** Read channel lengths and interaction reach from the same bundle as the simulation. */
export function parseActionTuning(bundleJson: string): ActionTuning {
  const raid = bundleDoc(bundleJson, 'balance').raid as Record<string, unknown> | undefined ?? {};
  const pick = (key: string): number => {
    const v = raid[key];
    if (typeof v !== 'number' || !(v > 0)) throw new Error(`poses bundle: balance.raid.${key} must be a positive number`);
    return v;
  };
  const reviveTicks = pick('down.revive_ticks');
  const seamChannelTicks = pick('seam.channel_ticks');
  const seam = bundleDoc(bundleJson, 'raid').seam as Record<string, unknown> | undefined;
  const seamReachM = seam?.reach_m;
  if (typeof seamReachM !== 'number' || !(seamReachM > 0)) {
    throw new Error('poses bundle: raid.seam.reach_m must be a positive number');
  }
  return { reviveTicks, seamChannelTicks, seamReachM };
}

export interface SearchInput {
  /** "Vault chest", the body's owner. */
  place: string;
  scanning: boolean;
  /** 0..1 of the slot being scanned. */
  progress: number;
  revealed: number;
  total: number;
  /** Every slot is revealed and the place is still open: the search is over (done). */
  allRevealed: boolean;
  /** The highest tier revealed so far (0 when none): a rise to T4 / T5 is a sting. */
  topTier?: number;
}

/** The hero's open chest or body as the search source; null when none is open. */
export function searchInput(place: string, c: ChestContainerInfo | BodyContainerInfo | null): SearchInput | null {
  if (!c) return null;
  const total = c.slots.length;
  const shown = c.slots.filter((s) => s.revealed);
  const revealed = shown.length;
  const topTier = shown.reduce((t, s) => Math.max(t, s.tier ?? 0), 0);
  return { place, scanning: c.scanning, progress: c.scanProgress ?? 0, revealed, total, allRevealed: total > 0 && revealed >= total && !c.scanning, topTier };
}

export interface ActionInputs {
  reviveControl?: string;
  reliquary?: ReliquaryInfo | null;
  heroId: number;
  hero: ActorSnapshot | null;
  /** The potion's name on the belt ("Healing Potion"). */
  drinkItem: string | null;
  raid: RaidStatusInfo | null;
  roster: readonly PlayerRosterEntry[];
  seams: readonly SeamInfo[];
  search: SearchInput | null;
  /** Who is reviving the hero ("Sera"), from EV_REVIVE. */
  reviverName: string | null;
  tuning: ActionTuning;
  heroTeam: number;
}

const clamp01 = (n: number) => (n > 0 ? (n < 1 ? n : 1) : 0);
const secText = (ticks: number) => `${Math.max(0, Math.ceil(ticks / TICKS_PER_SECOND))} s`;

function bar(id: ActionId, label: string, what: string, fill: number, time: string, hint: string | null, extra: Partial<ActionBarSpec> = {}): ActionBarSpec {
  return { id, tone: TONE[id], state: 'running', label, what, fill: clamp01(fill), time, hint, giveUp: false, paused: false, sting: false, ...extra };
}

/** Squadmates (and the hero) inside a seam's extract circle, for "squad n/N in the circle" (display only, SPEC-0017 §8). */
export function squadInCircle(
  seam: SeamInfo,
  hero: Pick<ActorSnapshot, 'x' | 'z'> | null,
  roster: readonly PlayerRosterEntry[],
  heroTeam: number,
  heroId: number,
): { inside: number; total: number } | null {
  const r = seam.extractRadiusM;
  if (!hero || !(r && r > 0)) return null;
  const mates = roster.filter((p) => p.team === heroTeam && p.actorId !== heroId && p.alive && !p.extracted);
  const near = (p: { x: number; z: number }) => Math.hypot(p.x - seam.x, p.z - seam.z) <= r;
  return { inside: (near(hero) ? 1 : 0) + mates.filter(near).length, total: 1 + mates.length };
}

/** Every action running now, unsorted and uncapped: one entry per source in the §3.1 table. */
export function deriveActions(i: ActionInputs): ActionBarSpec[] {
  const out: ActionBarSpec[] = [];
  const rs = i.raid;
  const nameOf = (slot: number) => i.roster.find((p) => p.playerSlot === slot)?.name ?? 'Squadmate';

  const drink = drinkProgress(i.hero);
  if (drink !== null && i.hero) {
    const left = (drinkCommitFrame(i.hero) - i.hero.moveFrame) / TICKS_PER_SECOND;
    out.push(bar('drink', 'Drinking', i.drinkItem ?? 'Potion', drink, `${Math.max(0, left).toFixed(1)} s`, 'Walking at 50 %' + SEP + 'a hit, attack or dodge cancels it'));
  }

  const cache = i.reliquary;
  if (cache && !cache.done && i.heroId >= 0 && cache.channeller === i.heroId) {
    const paused = cache.pauseTicks > 0;
    out.push(bar('reliquary', paused ? 'Paused' : 'Unlocking', 'Bell Cache',
      cache.progressTicks / cache.durationTicks, secText(cache.durationTicks - cache.progressTicks),
      paused ? 'Hit · Progress saved' : 'Stand still · Moving saves progress', { paused }));
  }

  if (i.search?.scanning) {
    const s = i.search;
    const fill = s.total > 0 ? (s.revealed + s.progress) / s.total : s.progress;
    out.push(bar('search', 'Searching', s.place, fill, `${s.revealed}/${s.total}`, 'Moving or a hit cancels it'));
  }

  if (rs && rs.heroRevivingSlot >= 0) {
    const left = (1 - clamp01(rs.heroRevivingProgress)) * (rs.heroReviveTicksTotal || i.tuning.reviveTicks);
    out.push(bar('reviving', 'Reviving', nameOf(rs.heroRevivingSlot), rs.heroRevivingProgress, secText(left),
      'Hold ' + (i.reviveControl ?? 'F') + SEP + 'moving or a hit cancels it'));
  }

  const beingRevived = Boolean(rs?.heroDowned) && (rs?.heroBeingRevivedProgress ?? 0) > 0;
  if (rs && beingRevived) {
    const left = (1 - clamp01(rs.heroBeingRevivedProgress)) * (rs.heroBeingRevivedTicksTotal || i.tuning.reviveTicks);
    out.push(bar('revived', 'Being revived', i.reviverName ? `by ${i.reviverName}` : '', rs.heroBeingRevivedProgress, secText(left), null));
  }
  if (rs?.heroDowned) {
    out.push(bar('downed', 'Downed', beingRevived ? 'bleed-out paused' : 'bleeding out', rs.heroBleedRatio, `${Math.ceil(rs.heroBleedSeconds)} s`, null, { giveUp: true, paused: beingRevived }));
  }

  // The tear charge of the seam the interact prompt picks, only while the hero is at it (not any seam charging on the map).
  const near = promptSeam(i.hero, i.seams, i.tuning.seamReachM);
  const charging = near && near.state === SEAM_STATE.CHARGING ? near : null;
  if (charging && (charging.chargeTicksTotal ?? 0) > 0) {
    const left = charging.chargeTicksLeft ?? 0;
    out.push(bar('charge', 'Rift tear charging', 'loud', 1 - left / (charging.chargeTicksTotal ?? 1), secText(left), null));
  }

  const channel = i.seams.find((s) => s.state === SEAM_STATE.CHANNELING && s.channeler === i.heroId);
  if (channel) {
    const left = (1 - clamp01(channel.channelProgress)) * i.tuning.seamChannelTicks;
    const squad = channel.twoStage ? squadInCircle(channel, i.hero, i.roster, i.heroTeam, i.heroId) : null;
    const what = squad ? `squad ${squad.inside}/${squad.total} in the circle` : 'stay still';
    out.push(bar('extract', channel.twoStage ? 'Extracting' : 'Tearing the rift', what, channel.channelProgress, secText(left), 'Moving or a hit cancels it'));
  }
  return out;
}

/** How an action ended, from a sim end event or the drink watcher. */
export type ActionEnd =
  | { kind: 'interrupted'; label: string; what: string }
  | { kind: 'done'; label?: string; what?: string }
  /** Gone with no message (released, switched, KO). */
  | { kind: 'clear' };

interface Held {
  spec: ActionBarSpec;
  until: number;
}

/**
 * The stack: running bars plus the interrupted / done bars still on hold. Notes arrive from the event router in the same frame
 * as the sim event; `update` is called once a frame with the clock in ms.
 */
export class ActionTracker {
  private readonly last = new Map<ActionId, ActionBarSpec>();
  private readonly since = new Map<ActionId, number>();
  private readonly held = new Map<ActionId, Held>();
  private readonly pending = new Map<ActionId, ActionEnd>();
  private prevRunning = new Set<ActionId>();
  private prevTopTier = 0;
  private stingUntil = 0;
  /** Who is reviving the hero, set from EV_REVIVE. */
  reviverName: string | null = null;

  /** A source ended: an interrupted or done bar built from the last bar the source showed, or a silent clear. */
  noteEnd(id: ActionId, end: ActionEnd): void {
    this.pending.set(id, end);
  }

  update(inputs: ActionInputs, now: number): ActionBarSpec[] {
    const running = deriveActions({ ...inputs, reviverName: inputs.reviverName ?? this.reviverName });
    const runningIds = new Set(running.map((b) => b.id));

    for (const [id, end] of this.pending) {
      this.pending.delete(id);
      this.held.delete(id);
      const base = this.last.get(id);
      if (end.kind === 'clear' || !base) continue;
      const doneMs = id === 'search' ? SEARCH_DONE_HOLD_MS : DONE_HOLD_MS;
      this.held.set(id, {
        until: now + (end.kind === 'interrupted' ? INTERRUPT_HOLD_MS : doneMs),
        spec: end.kind === 'interrupted'
          ? { ...base, state: 'interrupted', label: end.label, what: end.what, time: '✕', hint: null, giveUp: false, paused: false, fill: base.fill }
          : { ...base, state: 'done', label: end.label ?? base.label, what: end.what ?? base.what, time: '✓', hint: null, giveUp: false, paused: false, fill: 1 },
      });
    }
    // A search whose last slot is revealed leaves its place open: that is "Searched". Any other vanish is silent.
    if (this.prevRunning.has('search') && !runningIds.has('search') && inputs.search?.allRevealed && !this.held.has('search')) {
      const base = this.last.get('search');
      if (base) this.held.set('search', { until: now + SEARCH_DONE_HOLD_MS, spec: { ...base, state: 'done', label: 'Searched', what: '', time: '✓', hint: null, fill: 1 } });
    }

    // A drink that ended while the hero is still in the drink move reached its commit: "done". One cut short was noted by the watcher.
    if (this.prevRunning.has('drink') && !runningIds.has('drink') && !this.held.has('drink') && drinkCommitted(inputs.hero)) {
      const base = this.last.get('drink');
      if (base) this.held.set('drink', { until: now + DONE_HOLD_MS, spec: { ...base, state: 'done', time: '✓', hint: null, fill: 1 } });
    }

    // A reveal of T4 / T5 during the search pulses its bar for `STING_MS`.
    const topTier = inputs.search?.topTier ?? 0;
    if (runningIds.has('search') && topTier >= 4 && topTier > this.prevTopTier) this.stingUntil = now + STING_MS;
    this.prevTopTier = inputs.search ? topTier : 0;
    const search = running.find((b) => b.id === 'search');
    if (search) search.sting = now < this.stingUntil;

    for (const b of running) {
      if (!this.prevRunning.has(b.id)) this.held.delete(b.id); // a retry replaces the held bar; a held bar wins while its source lingers
      this.last.set(b.id, b);
      if (!this.since.has(b.id)) this.since.set(b.id, now);
    }
    for (const [id, h] of this.held) {
      if (h.until <= now) this.held.delete(id);
      else if (!this.since.has(id)) this.since.set(id, now);
    }
    for (const id of [...this.since.keys()]) if (!runningIds.has(id) && !this.held.has(id)) this.since.delete(id);
    for (const id of [...this.last.keys()]) if (!runningIds.has(id) && !this.held.has(id) && !this.prevRunning.has(id)) this.last.delete(id);
    this.prevRunning = runningIds;

    const all = [...running.filter((b) => !this.held.has(b.id)), ...[...this.held.values()].map((h) => h.spec)];
    return stackBars(all, (id) => this.since.get(id) ?? now);
  }
}

/** The top `MAX_STACK` bars by priority, newest on top ("Being revived" is newer than "Downed", so it stacks above it). */
export function stackBars(bars: ActionBarSpec[], since: (id: ActionId) => number = () => 0): ActionBarSpec[] {
  return [...bars]
    .sort((a, b) => ACTION_PRIORITY[b.id] - ACTION_PRIORITY[a.id])
    .slice(0, MAX_STACK)
    .sort((a, b) => since(b.id) - since(a.id) || ACTION_PRIORITY[b.id] - ACTION_PRIORITY[a.id]);
}

/** True while the hero is still in the drink after its commit frame: a drink that ended by itself, not one cut short. */
export function drinkCommitted(hero: Pick<ActorSnapshot, 'moveName'> | null): boolean {
  return Boolean(hero && hero.moveName === DRINK_MOVE);
}

/** EV_REVIVE_END detail → the cause on the reviver's own bar. HIT 2, MOVED 3, COMMAND 4, REACH 5; RELEASED, DOWN (the hero) and GONE clear. */
export function reviveCause(detail: number): string | null {
  return ({ 2: 'Hit', 3: 'Moved', 4: 'Cancelled', 5: 'Out of reach' } as Record<number, string>)[detail] ?? null;
}

/** The downed side names the reviver: "Hit · Sera took a hit". `what` is null when the end clears silently. */
export function reviveCauseDowned(detail: number, reviver: string): { what: string } | null {
  switch (detail) {
    case 2: return { what: `Hit${SEP}${reviver} took a hit` };
    case 3: return { what: `Moved${SEP}${reviver} stepped away` };
    case 4: return { what: `Cancelled${SEP}${reviver} did something else` };
    case 5: return { what: `Out of reach${SEP}you crawled too far` };
    case 6: return { what: `${reviver} went down` };
    default: return null;
  }
}

/** EV_SEARCH_CLOSE detail (SearchEnd): HIT 1, COMMAND 2, REACH 3 stop the search with a cause; the rest clear silently. */
export function searchCause(detail: number): string | null {
  return ({ 1: 'Hit', 2: 'Cancelled', 3: 'Out of reach' } as Record<number, string>)[detail] ?? null;
}

/** EV_SEAM_CHANNEL_END detail (ChannelEnd): HIT 1, MOVED 2, COMMAND 3, REACH 4 reset the channel; DONE and KO clear. */
export function channelCause(detail: number): string | null {
  return ({ 1: 'Hit', 2: 'Moved', 3: 'Cancelled', 4: 'Stepped out' } as Record<number, string>)[detail] ?? null;
}
