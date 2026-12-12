// Pure timing and state for the deploy veil and the corner brief card (SPEC-0014). No DOM, no clock: callers pass `nowMs`.
// Presentation only. The sim is never told anything; a local raid is merely held by the caller while `held` is true.

/** Minimum veil time on an account's first raid, ms (bounds 0-8000). Drop now or any key skips it. */
export const FIRST_RAID_MIN_MS = 4000;
/** First-raid local count, seconds (bounds 0-10). The banner and the Drop now chip show this number. Later local raids have no count. */
export const LOCAL_DROP_S = 5;
/** Veil fade-out, ms (bounds 200-1000). Input is accepted from the first tick of the fade. */
export const WIPE_MS = 320;
/** The open brief card folds itself after this many ms, desktop only (bounds 4000-20000). */
export const BRIEF_FOLD_MS = 9000;

export type DeployMode = 'local' | 'online';
export type DeployPhase = 'veil' | 'wipe' | 'done';

export interface DeployStart {
  mode: DeployMode;
  firstRaid: boolean;
  startMs: number;
  /** Online only: the server's start time (same clock as `nowMs`). Today's server sends none, so this stays null. */
  startAtMs?: number | null;
}

export interface DeployFrame {
  phase: DeployPhase;
  /** Whole seconds to the drop. Null while "Finding raid…" (online, no start time yet). One number for banner and chip. */
  countS: number | null;
  /** Online and no start time: the sub-line reads "Finding raid… m:ss" and the chip is hidden. */
  finding: boolean;
  /** Elapsed ms since the veil began, for the "Finding raid… m:ss" read-out. */
  elapsedMs: number;
  /** Drop now is enabled. */
  canDrop: boolean;
  /** The hero may act. True from the first tick of the wipe. */
  inputEnabled: boolean;
  /** The sim should be held (local raid, veil still up). */
  held: boolean;
  /** The veil element can be hidden. True `WIPE_MS` after the wipe began. */
  veilGone: boolean;
  /** 0..1 fade progress, for tests and the CSS variable. */
  wipeT: number;
}

/** `m:ss` for an elapsed time in ms. */
export function formatFinding(elapsedMs: number): string {
  const s = Math.max(0, Math.floor(elapsedMs / 1000));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export class DeployModel {
  private readonly mode: DeployMode;
  private readonly startMs: number;
  private startAtMs: number | null;
  /** Local: when the veil releases. Online: when Drop now was pressed (or the start time). Null: not yet known. */
  private releaseAtMs: number | null;
  private wipeStartMs: number | null = null;
  private skipped = false;

  constructor(opts: DeployStart) {
    this.mode = opts.mode;
    this.startMs = opts.startMs;
    this.startAtMs = opts.startAtMs ?? null;
    if (opts.mode === 'local') {
      // SPEC-0014 §3: a local raid has no load time. Only a first raid holds; later raids hand over at once.
      const holdMs = opts.firstRaid ? Math.max(LOCAL_DROP_S * 1000, FIRST_RAID_MIN_MS) : 0;
      this.releaseAtMs = opts.startMs + holdMs;
    } else {
      this.releaseAtMs = this.startAtMs;
    }
  }

  /** The online server gave a start time. Until it does, the count is "Finding raid…" and Drop now is disabled. */
  setStartAt(startAtMs: number | null): void {
    this.startAtMs = startAtMs;
    if (!this.skipped && this.mode === 'online') this.releaseAtMs = startAtMs;
  }

  /** Drop now (Space, any key, a tap). Returns false when it is disabled (online, no start time) or already done. */
  skip(nowMs: number): boolean {
    if (this.wipeStartMs !== null || !this.canDropNow()) return false;
    this.skipped = true;
    this.releaseAtMs = nowMs;
    return true;
  }

  private canDropNow(): boolean {
    return this.mode === 'local' || this.startAtMs !== null;
  }

  /**
   * One step. `controllable`: the hero can act in the sim (local: always true; online: the raid snapshot arrived).
   * The wipe starts on the first call where the hero is controllable and the release time has passed.
   */
  update(nowMs: number, controllable: boolean): DeployFrame {
    const elapsedMs = Math.max(0, nowMs - this.startMs);
    if (this.wipeStartMs === null && controllable) {
      const releaseOk = this.mode === 'online' ? this.releaseAtMs === null || nowMs >= this.releaseAtMs : nowMs >= (this.releaseAtMs ?? 0);
      if (releaseOk) this.wipeStartMs = nowMs;
    }
    const wiping = this.wipeStartMs !== null;
    const sinceWipe = wiping ? nowMs - (this.wipeStartMs as number) : 0;
    const veilGone = wiping && sinceWipe >= WIPE_MS;
    const finding = this.mode === 'online' && this.startAtMs === null && !wiping;
    let countS: number | null = null;
    if (wiping) countS = 0;
    else if (!finding && this.releaseAtMs !== null) countS = Math.max(0, Math.ceil((this.releaseAtMs - nowMs) / 1000));
    return {
      phase: veilGone ? 'done' : wiping ? 'wipe' : 'veil',
      countS,
      finding,
      elapsedMs,
      canDrop: !wiping && this.canDropNow(),
      inputEnabled: wiping,
      held: this.mode === 'local' && !wiping,
      veilGone,
      wipeT: wiping ? Math.min(1, sinceWipe / WIPE_MS) : 0,
    };
  }
}

export type BriefState = 'open' | 'closed' | 'hidden';

/** The corner brief card: open or folded, auto-fold, F1 toggle, fold on move/attack input. Pure. */
export class BriefModel {
  state: BriefState = 'hidden';
  private openedAtMs = 0;

  /** The veil handed over. `dismissed` is the persisted "Don't show the brief". `touch`: starts folded. */
  land(nowMs: number, opts: { dismissed: boolean; touch: boolean }): void {
    if (opts.dismissed) {
      this.state = 'hidden';
      return;
    }
    this.state = opts.touch ? 'closed' : 'open';
    this.openedAtMs = nowMs;
  }

  hide(): void {
    this.state = 'hidden';
  }

  /** F1 or a tap on the card title. Does nothing while hidden. */
  toggle(nowMs: number): void {
    if (this.state === 'hidden') return;
    this.state = this.state === 'open' ? 'closed' : 'open';
    if (this.state === 'open') this.openedAtMs = nowMs;
  }

  /** Any move or attack input folds an open card. */
  onMoveOrAttack(): void {
    if (this.state === 'open') this.state = 'closed';
  }

  /** Auto-fold, desktop only (touch cards start folded and only open on request, and stay open until input). */
  tick(nowMs: number, touch: boolean): void {
    if (!touch && this.state === 'open' && nowMs - this.openedAtMs >= BRIEF_FOLD_MS) this.state = 'closed';
  }
}
