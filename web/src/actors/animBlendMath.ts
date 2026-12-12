/**
 * Pure (three.js-free) animation blending math shared by the GLB actor playback layer.
 *
 * Nothing in here decides gameplay: the sim's move frames stay the single source of truth and this
 * module only maps them onto clip time / blend weights for presentation.
 */

export const SIM_TICK_RATE = 60;

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function smoothstep01(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------------------------
// 1. Cross-fade durations
// ---------------------------------------------------------------------------------------------

export type AnimKind = 'idle' | 'loco' | 'attack' | 'guard' | 'hit' | 'death';

export const FADE_SECONDS = {
  /** idle / walk / run -> tick-locked combat move. */
  intoAttack: 0.07,
  /** combat move -> next combat move (combo step, cancel, same-clip restart). */
  attackToAttack: 0.08,
  /** combat move -> idle / walk / run. */
  attackToLoco: 0.18,
  /** idle <-> walk <-> run (and guard stance in / out). */
  locoToLoco: 0.16,
  /** anything -> hit reaction / stun. */
  intoHit: 0.05,
  /** hit reaction -> idle / walk / run. */
  hitToLoco: 0.14,
  /** anything -> death. */
  intoDeath: 0.08,
} as const;

/** Shortest allowed fade for combat moves with a very short startup. */
export const MIN_ATTACK_FADE_SECONDS = 0.03;
/** A combat move's fade-in may use at most this share of its startup, so the hit lands at full weight. */
export const ATTACK_FADE_STARTUP_SHARE = 0.75;

export function pickFadeSeconds(from: AnimKind, to: AnimKind): number {
  if (to === 'death') return FADE_SECONDS.intoDeath;
  if (to === 'hit') return FADE_SECONDS.intoHit;
  if (to === 'attack') return from === 'attack' ? FADE_SECONDS.attackToAttack : FADE_SECONDS.intoAttack;
  if (from === 'attack') return FADE_SECONDS.attackToLoco;
  if (from === 'hit' || from === 'death') return FADE_SECONDS.hitToLoco;
  return FADE_SECONDS.locoToLoco;
}

/**
 * Caps a combat move's fade-in so the blend has finished before the sim's first active frame
 * (moves without an active window keep the nominal duration).
 */
export function capAttackFadeSeconds(
  nominal: number,
  moveActiveStart: number,
  moveDuration: number,
  hasStrikeMarkers = true
): number {
  if (!(moveActiveStart > 0) || !(moveDuration > 0) || moveActiveStart > moveDuration) return nominal;
  // Dodges / blinks / channelled casts open their window (i-frames) on frame 2-4 but have no
  // strike pose to protect: they keep the full nominal fade so the roll does not hard-cut in.
  if (!hasStrikeMarkers) return nominal;
  const cap = (ATTACK_FADE_STARTUP_SHARE * moveActiveStart) / SIM_TICK_RATE;
  return Math.max(Math.min(nominal, MIN_ATTACK_FADE_SECONDS), Math.min(nominal, cap));
}

// ---------------------------------------------------------------------------------------------
// 2. Weight-driven cross-fader (works for paused, tick-locked actions: no mixer time needed)
// ---------------------------------------------------------------------------------------------

export interface FadeEntry<K> {
  key: K;
  /** Weight at the moment the current transition started. */
  startWeight: number;
  /** Current effective weight (always sums to 1 across all entries). */
  weight: number;
}

/**
 * Tracks one target entry fading in and any number of entries fading out. Starting a new
 * transition mid-fade folds the current blended state: every entry keeps its current weight as
 * the new start weight, so no weight ever jumps and the sum stays exactly 1.
 */
export class CrossFader<K> {
  private readonly entries: FadeEntry<K>[] = [];
  private target: K;
  private elapsed = 0;
  private duration = 0;

  constructor(initial: K) {
    this.target = initial;
    this.entries.push({ key: initial, startWeight: 1, weight: 1 });
  }

  public getTarget(): K {
    return this.target;
  }

  public getEntries(): ReadonlyArray<FadeEntry<K>> {
    return this.entries;
  }

  public isFading(): boolean {
    return this.entries.length > 1;
  }

  public has(key: K): boolean {
    return this.entries.some((e) => e.key === key);
  }

  public weightOf(key: K): number {
    return this.entries.find((e) => e.key === key)?.weight ?? 0;
  }

  /** Begin fading to `key` (which may already be fading out: it then ramps up from its current weight). */
  public fadeTo(key: K, seconds: number): void {
    if (key === this.target) return;
    for (const e of this.entries) e.startWeight = e.weight;
    if (!this.entries.some((e) => e.key === key)) {
      this.entries.push({ key, startWeight: 0, weight: 0 });
    }
    this.target = key;
    this.elapsed = 0;
    this.duration = Math.max(0, seconds);
    if (this.duration <= 1e-6) this.finish();
  }

  /** Jump straight to `key` at full weight; returns the keys that were dropped. */
  public snapTo(key: K): K[] {
    const dropped = this.entries.filter((e) => e.key !== key).map((e) => e.key);
    this.entries.length = 0;
    this.entries.push({ key, startWeight: 1, weight: 1 });
    this.target = key;
    this.elapsed = 0;
    this.duration = 0;
    return dropped;
  }

  /**
   * Advance the fade. Returns the keys whose weight reached 0 this step (already removed from the
   * entry list) so the caller can stop the matching actions.
   */
  public update(dt: number): K[] {
    if (this.entries.length <= 1) return [];
    this.elapsed += Math.max(0, dt);
    if (this.elapsed >= this.duration - 1e-9) return this.finish();
    const s = smoothstep01(this.elapsed / this.duration);
    for (const e of this.entries) {
      e.weight = e.key === this.target ? e.startWeight + (1 - e.startWeight) * s : e.startWeight * (1 - s);
    }
    return [];
  }

  private finish(): K[] {
    const done: K[] = [];
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (e.key === this.target) {
        e.weight = 1;
        e.startWeight = 1;
      } else {
        done.push(e.key);
        this.entries.splice(i, 1);
      }
    }
    return done;
  }
}

// ---------------------------------------------------------------------------------------------
// 3. Phase-aware move-frame -> clip-time warp
// ---------------------------------------------------------------------------------------------

/** Normalized clip times of the strike (contact) pose and of the end of the follow-through. */
export interface ClipMarkers {
  tStrike: number;
  tFollow: number;
}

/** Tick-locked clips never sample the very last instant of the clip (matches legacy 0.995 clamp). */
export const MAX_CLIP_NORM = 0.995;

export function hasActiveWindow(moveDuration: number, moveActiveStart: number, moveActiveEnd: number): boolean {
  return (
    moveDuration > 0 &&
    moveActiveStart > 0 &&
    moveActiveEnd >= moveActiveStart &&
    moveActiveStart < moveDuration &&
    moveActiveEnd <= moveDuration
  );
}

function markersUsable(m: ClipMarkers | null | undefined): m is ClipMarkers {
  return !!m && m.tStrike > 0 && m.tFollow > m.tStrike && m.tFollow < 1;
}

/** Monotone cubic (Fritsch-Carlson PCHIP) through strictly increasing knots; C1 and never overshoots. */
function pchipEval(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m: number[] = new Array<number>(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const h0 = xs[i] - xs[i - 1];
      const h1 = xs[i + 1] - xs[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  let k = 0;
  while (k < n - 2 && x > xs[k + 1]) k++;
  const h = xs[k + 1] - xs[k];
  const u = (x - xs[k]) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * ys[k] +
    (u3 - 2 * u2 + u) * h * m[k] +
    (-2 * u3 + 3 * u2) * ys[k + 1] +
    (u3 - u2) * h * m[k + 1]
  );
}

/**
 * Maps a (possibly fractional) sim move frame onto normalized clip time.
 *
 * With a valid active window and clip markers: startup [0, activeStart] -> clip [0, tStrike],
 * active window -> [tStrike, tFollow], recovery -> [tFollow, 1], joined by a monotone C1 cubic so
 * the playback rate changes smoothly instead of kinking at the phase boundaries. The clip's strike
 * pose therefore sits exactly on the sim's first active frame. Without a window or markers the
 * mapping is the plain linear frame / duration ratio.
 */
export function warpMoveToClipNorm(
  moveFrame: number,
  moveDuration: number,
  moveActiveStart: number,
  moveActiveEnd: number,
  markers: ClipMarkers | null | undefined
): number {
  if (!(moveDuration > 0)) return 0;
  const f = Math.max(0, Math.min(moveDuration, moveFrame));
  if (!markersUsable(markers) || !hasActiveWindow(moveDuration, moveActiveStart, moveActiveEnd)) {
    return Math.min(MAX_CLIP_NORM, f / moveDuration);
  }
  const xs = [0, moveActiveStart];
  const ys = [0, markers.tStrike];
  // A zero-length window still needs a little room for the follow-through knot.
  const followX = moveActiveEnd > moveActiveStart ? moveActiveEnd : moveActiveStart + 1;
  if (followX < moveDuration) {
    xs.push(followX);
    ys.push(markers.tFollow);
  }
  xs.push(moveDuration);
  ys.push(1);
  return Math.min(MAX_CLIP_NORM, clamp01(pchipEval(xs, ys, f)));
}

// ---------------------------------------------------------------------------------------------
// 4. Sub-tick smoothing of the sim move frame
// ---------------------------------------------------------------------------------------------

/** The smoothed frame never leads the sim's integer move frame by a full tick. */
export const SUBTICK_MAX_LEAD = 0.999;

/**
 * Advances the displayed (fractional) move frame at real time so tick-locked clips move on every
 * rendered frame instead of stepping at 60 Hz. The result always stays inside
 * [.., moveFrame + SUBTICK_MAX_LEAD]; when it falls behind the sim (hitstop release, dropped
 * frames) it catches up within a few frames instead of popping, so it cannot drift.
 */
export function advanceSubTick(prev: number, moveFrame: number, dt: number, frozen: boolean, strikeFrame = 0): number {
  const upper = moveFrame + SUBTICK_MAX_LEAD;
  if (frozen) {
    // SPEC-0021 AC-59. The hit event arrives before rendering. Hold the strike if this
    // frame crossed it, and never rewind a later contact back to the strike.
    if (strikeFrame > 0 && prev < strikeFrame && moveFrame >= strikeFrame) return strikeFrame;
    return Math.min(prev, upper);
  }
  const step = Math.max(0, dt) * SIM_TICK_RATE;
  let next = prev + step;
  const lag = moveFrame - next;
  if (lag > 0) next += Math.min(lag, Math.max(lag * 0.5, step * 2));
  return Math.min(next, upper);
}

// ---------------------------------------------------------------------------------------------
// 5. Smoothed facing
// ---------------------------------------------------------------------------------------------

/** Natural frequency of the critically damped facing spring (rad/s). ~90% of a turn in 0.1 s. */
export const YAW_SPRING_OMEGA = 38;

export function wrapAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** Signed shortest rotation from `from` to `to`, in (-pi, pi]. */
export function shortestAngleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

export interface YawSpringState {
  yaw: number;
  vel: number;
}

/** Exact critically damped spring step toward `target` along the shortest arc (stable for any dt). */
export function stepYawSpring(
  state: YawSpringState,
  target: number,
  dt: number,
  omega: number = YAW_SPRING_OMEGA
): YawSpringState {
  if (!(dt > 0)) return state;
  const x0 = -shortestAngleDelta(state.yaw, target); // offset from target
  const c = state.vel + omega * x0;
  const e = Math.exp(-omega * dt);
  const x = (x0 + c * dt) * e;
  state.vel = (state.vel - omega * c * dt) * e;
  state.yaw = wrapAngle(target + x);
  return state;
}

// ---------------------------------------------------------------------------------------------
// 6. Subtle body lean (presentation only)
// ---------------------------------------------------------------------------------------------

export const LEAN = {
  /** Forward / back pitch per m/s^2 of speed change (rad). */
  pitchPerAccel: 0.0045,
  maxPitch: 0.07,
  /** Bank into a turn per rad/s of visual yaw rate (rad). */
  rollPerYawRate: 0.006,
  maxRoll: 0.05,
  /** Exponential smoothing rate of both lean angles (1/s). */
  smoothing: 9,
} as const;

export function expSmooth(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * Math.max(0, dt)));
}
