// Client feedback trace (docs/testing/feel-harness.md): a dev/test-only recorder of what the client presented and
// why. Every presentation site (a clip change, a sound, a VFX spawn, a banner, a HUD/prompt change, a float text)
// calls it behind `if (feelTrace.on)`, so with the trace off (always, unless the page was opened with ?trace=1)
// the cost is one boolean read and no allocation. Each entry carries the sim tick and the sim event that caused it:
// the event being processed when it was recorded, or for per-frame state (clips, HUD) the latest event on that
// actor within CAUSE_WINDOW_TICKS. Tests read it through window.__riftideTrace.
import { EV, type SimEvent } from '../sim/types';

export type TraceKind = 'anim' | 'sound' | 'vfx' | 'banner' | 'hud' | 'prompt' | 'float';

export interface TraceCause {
  /** #71. Only HIT carries a collision source and the simulation's move index. */
  hitSource?: SimEvent['hitSource'];
  move?: number;
  tick: number;
  ev: number;
  /** The EV key ('DOWN', 'REVIVE_END', ...). */
  type: string;
  actor: number;
  other: number;
  detail: number;
  value: number;
}

export interface TraceEntry {
  seq: number;
  /** The sim tick when it was presented. */
  tick: number;
  kind: TraceKind;
  /** The clip, cue, VFX, banner text, HUD key or float text. */
  id: string;
  actor?: number;
  cause: TraceCause | null;
  data?: Record<string, unknown>;
}

export interface FeelTraceApi {
  entries(): TraceEntry[];
  /** Every sim event the client processed (offline: the bridge's; online: the raid session's), in order. */
  events(): TraceCause[];
  since(seq: number): TraceEntry[];
  clear(): void;
  tick(): number;
}

/** The hot-path guard: read it before building any trace data. */
export const feelTrace = { on: false };

const CAUSE_WINDOW_TICKS = 2;
const MAX_ENTRIES = 20000;
const EV_NAME: Record<number, string> = Object.fromEntries(Object.entries(EV).map(([k, v]) => [v, k]));

let entries: TraceEntry[] = [];
let simEvents: TraceCause[] = [];
let seq = 0;
let simTick = 0;
let cause: TraceCause | null = null;
const lastCauseByActor = new Map<number, TraceCause>();
const animByActor = new Map<number, string>();
const hudByKey = new Map<string, string>();

export function evName(ev: number): string {
  return EV_NAME[ev] ?? `EV_${ev}`;
}

/** Turns the recorder on and exposes window.__riftideTrace (call once, from the ?trace=1 boot path). */
export function enableFeelTrace(target: { __riftideTrace?: FeelTraceApi } | null = null): FeelTraceApi {
  feelTrace.on = true;
  const api: FeelTraceApi = {
    entries: () => entries.slice(),
    events: () => simEvents.slice(),
    since: (n) => entries.filter((e) => e.seq > n),
    clear: () => {
      entries = [];
      simEvents = [];
      lastCauseByActor.clear();
      animByActor.clear();
      hudByKey.clear();
    },
    tick: () => simTick,
  };
  if (target) target.__riftideTrace = api;
  return api;
}

export function setTraceTick(tick: number): void {
  if (!feelTrace.on) return;
  simTick = tick;
}

/** The sim event the client is presenting now (processEvents' loop), null after it. */
export function setTraceCause(ev: SimEvent | null): void {
  if (!feelTrace.on) return;
  if (!ev) {
    cause = null;
    return;
  }
  cause = describeCause(ev);
  if (simEvents.length >= MAX_ENTRIES) simEvents.shift();
  simEvents.push(cause);
  // SPEC-0022 AC-2. Keep the mark in the timeline without replacing the hit that caused the reaction clip.
  if (ev.type === EV.MARK || ev.type === EV.MARK_END) return;
  if (ev.actor >= 0) lastCauseByActor.set(ev.actor, cause);
  if (ev.other >= 0) lastCauseByActor.set(ev.other, cause);
}

function describeCause(ev: SimEvent): TraceCause {
  return {
    ...(ev.type === EV.HIT ? { hitSource: ev.hitSource, move: ev.move } : {}),
    tick: ev.tick,
    ev: ev.type,
    type: evName(ev.type),
    actor: ev.actor,
    other: ev.other,
    detail: ev.detail,
    value: ev.value,
  };
}

/** A visual can wait for release or the next fog pass. Do not record its event twice. */
export function presentWithCause(ev: SimEvent, draw: () => void): void {
  if (!feelTrace.on) return draw();
  const previous = cause;
  cause = describeCause(ev);
  try {
    draw();
  } finally {
    cause = previous;
  }
}

function causeFor(actor: number | undefined): TraceCause | null {
  if (cause) return cause;
  if (actor === undefined) return null;
  const c = lastCauseByActor.get(actor);
  return c && simTick - c.tick <= CAUSE_WINDOW_TICKS ? c : null;
}

export function traceEmit(kind: TraceKind, id: string, actor?: number, data?: Record<string, unknown>): void {
  if (!feelTrace.on) return;
  if (entries.length >= MAX_ENTRIES) entries.shift();
  entries.push({ seq: ++seq, tick: simTick, kind, id, actor, cause: causeFor(actor), data });
}

/** A clip started or changed on `actor` (deduplicated per actor). */
export function traceAnim(actor: number, clip: string, data?: Record<string, unknown>): void {
  if (!feelTrace.on || animByActor.get(actor) === clip) return;
  const from = animByActor.get(actor) ?? null;
  animByActor.set(actor, clip);
  traceEmit('anim', clip, actor, { from, ...data });
}

/** A HUD element's state (deduplicated per key); kind 'prompt' for the interact prompt. */
export function traceHud(key: string, value: string | null, kind: 'hud' | 'prompt' = 'hud', actor?: number): void {
  if (!feelTrace.on) return;
  const v = value ?? '';
  if (hudByKey.get(key) === v) return;
  hudByKey.set(key, v);
  traceEmit(kind, key, actor, { value });
}
