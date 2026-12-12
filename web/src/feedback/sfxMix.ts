import { isTacticalCue, type TacticalCue } from './tacticalSounds';
import { resolveFeedbackCueId, type SfxCueId } from './sfxManifest';

export const CHANNEL_CUES = ['revive_stone', 'revive_stranger', 'revive_start', 'revive_success', 'revive_pulse', 'revive_cancel',
  'exit_start', 'exit_pulse', 'exit_cancel'] as const;
export type RescueCue = typeof CHANNEL_CUES[number];
export function isChannelCue(key: string): key is RescueCue {
  return (CHANNEL_CUES as readonly string[]).includes(key);
}
export type GadgetCue = 'gadget_flare' | 'gadget_smoke';
export function isGadgetCue(key: string): key is GadgetCue {
  return key === 'gadget_flare' || key === 'gadget_smoke';
}
export type MixedCue = SfxCueId | RescueCue | GadgetCue | TacticalCue;

export function resolveMixedCue(key: string): MixedCue {
  return isTacticalCue(key) || isChannelCue(key) || isGadgetCue(key) ? key : resolveFeedbackCueId(key);
}

export function priorityCue(key: string): boolean {
  // A regular cast can use the same file as the exit channel. Only the exit gets priority.
  if (isTacticalCue(key) || key === 'tear_channel' || key === 'tear_open' || key === 'extract_success') return true;
  const cue = resolveMixedCue(key);
  return cue === 'boss_roar' || cue === 'player_hurt' || cue === 'guard_break' ||
    isChannelCue(cue);
}

/**
 * Runtime mix data for the SFX engine: per-cue trims, pitch-jitter defaults,
 * distance falloff and limiter settings. Pure data + pure functions (no Web
 * Audio objects) so the mix can be unit tested in node.
 *
 * Asset loudness (measured on the decoded .ogg, see tools/generate_combat_sfx.py):
 *   light swings / shots / casts  ~ -24 dBFS RMS, peaks <= -9 dBFS
 *   heavies / dashes              ~ -22 dBFS RMS, peaks <= -7 dBFS
 *   class skills                  ~ -20 dBFS RMS, peaks <= -6 dBFS
 *   hits / impacts                ~ -21 dBFS RMS, peaks <= -5 dBFS
 * Those cues therefore need no trim. The older UI / loot / extraction / boss
 * assets are still mastered hot (-12..-15 dBFS RMS, peaks near 0 dBFS), so
 * their trims below pull them down to sit with the new palette.
 */

export type SfxCategory =
  | 'swing'
  | 'shot'
  | 'cast'
  | 'dash'
  | 'skill'
  | 'impact'
  | 'foley'
  | 'ui'
  | 'world';

export interface CueMix {
  category: SfxCategory;
  /** Linear gain applied on top of the caller's volume. */
  gain: number;
  /** Default random +/- playback-rate jitter (fraction). */
  jitter: number;
  /** Extra gain when the sound belongs to someone other than the local hero. */
  otherGain: number;
}

/** Master offset for the whole game, in dB. One knob to make everything louder / quieter. */
export const MASTER_TRIM_DB = 0;

/** Volume used when a call site passes none (was 0.85). */
export const DEFAULT_PLAY_VOLUME = 0.8;

/** The same cue cannot start twice within this window (seconds). */
export const DISTANT_REPEAT_S = 0.2;
export const RETRIGGER_WINDOW_S = 0.045;
/** A retrigger inside the window still wins if it is this much louder than the playing one. */
export const RETRIGGER_OVERRIDE_RATIO = 1.3;

/** Only rapid repeats of the same cue need a louder replacement at equal priority. */
export function canReplaceVoice(
  current: { isPriority: boolean; level: number },
  priority: boolean,
  retriggerLevel?: number
): boolean {
  if (priority !== current.isPriority) return priority;
  return retriggerLevel === undefined || retriggerLevel > current.level * RETRIGGER_OVERRIDE_RATIO;
}

export const MAX_VOICES = 12;
export const MAX_IMPACT_VOICES = 3;

export const MAX_HEAR_DIST_M = 28;
/** Distance at which a world sound is at half gain. */
export const HALF_GAIN_DIST_M = 9;

/** Master peak limiter: sits above any single voice, so it only acts on stacked peaks. */
export const LIMITER = { thresholdDb: -5, kneeDb: 4, ratio: 12, attackS: 0.003, releaseS: 0.09 } as const;
/** Gentle master high-shelf cut. */
export const MASTER_SHELF = { frequencyHz: 7000, gainDb: -3 } as const;

/** Priority cues (boss roar, hero hurt, guard break) dip the combat bus to this gain. */
export const DUCK_GAIN = 0.72;

/** Tonal cues keep their pitch (so combos stay in key); airy / percussive ones vary more. */
const JITTER_TONAL = 0.012;
const JITTER_AIR = 0.05;
const JITTER_IMPACT = 0.06;

const CATEGORY_OTHER_GAIN: Record<SfxCategory, number> = {
  swing: 0.55,
  shot: 0.55,
  cast: 0.55,
  dash: 0.5,
  skill: 0.6,
  impact: 0.7,
  foley: 1,
  ui: 1,
  world: 1,
};

interface CueMixSpec {
  category: SfxCategory;
  trimDb?: number;
  jitter?: number;
}

const air = (category: SfxCategory, trimDb = 0): CueMixSpec => ({ category, trimDb, jitter: JITTER_AIR });
const tonal = (category: SfxCategory, trimDb = 0): CueMixSpec => ({ category, trimDb, jitter: JITTER_TONAL });
const hit = (trimDb = 0, jitter = JITTER_IMPACT): CueMixSpec => ({ category: 'impact', trimDb, jitter });

/** Every cue in SFX_MANIFEST must be listed (enforced by the Record type). */
const CUE_MIX_SPEC: Record<Exclude<MixedCue, TacticalCue>, CueMixSpec> = {
  revive_stone: { category: 'world', jitter: 0 },
  revive_stranger: { category: 'world', jitter: 0 },
  revive_start: { category: 'world', jitter: 0 },
  revive_success: { category: 'world', jitter: 0 },
  revive_pulse: { category: 'ui', jitter: 0 },
  revive_cancel: { category: 'ui', jitter: 0 },
  exit_start: { category: 'ui', jitter: 0 },
  exit_pulse: { category: 'ui', jitter: 0 },
  exit_cancel: { category: 'ui', jitter: 0 },
  gadget_flare: { category: 'world', jitter: 0 },
  gadget_smoke: { category: 'world', jitter: 0 },
  // Knight
  sword_swing_1: air('swing'),
  sword_swing_2: air('swing'),
  sword_swing_3: air('swing'),
  sword_heavy: air('swing'),
  knight_dash: air('dash'),
  knight_heavy_cleave: air('skill'),
  knight_leap_slam: air('skill'),
  knight_judgement: tonal('skill'),
  knight_whirlwind: air('skill'),
  // Ranger
  bow_shot_1: tonal('shot'),
  bow_shot_2: tonal('shot'),
  bow_shot_3: tonal('shot'),
  bow_power_shot: tonal('shot'),
  ranger_dash: air('dash'),
  ranger_pierce_shot: tonal('skill'),
  ranger_wind_leap: tonal('skill'),
  ranger_barrage: tonal('skill'),
  // Mage
  cast_1: tonal('cast'),
  cast_2: tonal('cast'),
  cast_3: tonal('cast'),
  mage_dash: tonal('dash'),
  mage_arcane_lance: tonal('skill'),
  mage_starfall: tonal('skill'),
  mage_astral_step: tonal('skill'),
  mage_sanctuary_nova: tonal('skill'),
  // Enemies + generic swings / casts
  enemy_swing_light: air('swing'),
  enemy_swing_heavy: air('swing'),
  slash_light: air('swing'),
  slash_heavy: air('swing'),
  dodge_whoosh: air('dash'),
  bow_twang: { category: 'shot', jitter: 0.03 },
  firebolt_cast: { category: 'cast', jitter: 0.03 },
  // Hits
  impact_flesh: hit(),
  impact_heavy: hit(),
  impact_armor: hit(0, 0.03),
  arrow_hit: hit(0, 0.04),
  firebolt_boom: hit(),
  block_clang: hit(0, 0.03),
  guard_break: hit(),
  player_hurt: hit(0, 0.04),
  enemy_ko: hit(0, JITTER_TONAL),
  spell_nova: hit(0, 0.03),
  footstep_stone: { category: 'foley', jitter: 0.08 },
  // Older hot-mastered assets, trimmed to sit with the new palette
  boss_roar: { category: 'world', trimDb: -5, jitter: 0.03 }, // -14.0 dBFS RMS asset
  chest_open: { category: 'world', trimDb: -10, jitter: 0.03 }, // -12.1
  loot_equip: { category: 'ui', trimDb: -10, jitter: 0.02 }, // -12.6
  potion_drink: { category: 'world', trimDb: -8, jitter: 0.02 }, // -15.2
  // SPEC-0002: the drink's commit chime, an interrupted drink's clink, the regen's quiet self-only pulse
  potion_glow: tonal('world', -6),
  potion_clink: { category: 'world', trimDb: -6, jitter: 0.03 },
  regen_shimmer: { category: 'ui', trimDb: -12, jitter: 0 },
  tear_channel: { category: 'world', trimDb: -8, jitter: 0.02 }, // -13.7
  tear_open: { category: 'world', trimDb: -6.5, jitter: 0.02 }, // -13.5
  extract_success: { category: 'ui', trimDb: -6, jitter: 0 }, // -13.1
  ui_click: { category: 'ui', trimDb: -8, jitter: 0.03 }, // -22.4, peak -3.4
};

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function cueMix(cue: MixedCue): CueMix {
  if (isTacticalCue(cue)) return { category: 'world', gain: 1, jitter: 0, otherGain: 1 };
  const spec = CUE_MIX_SPEC[cue];
  return {
    category: spec.category,
    gain: dbToGain((spec.trimDb ?? 0) + MASTER_TRIM_DB),
    jitter: spec.jitter ?? JITTER_AIR,
    otherGain: CATEGORY_OTHER_GAIN[spec.category],
  };
}

/**
 * Smooth distance falloff: 1 at the listener, half gain at HALF_GAIN_DIST_M,
 * easing to exactly 0 at maxDist (no audible floor, no hard step at the edge).
 */
/**
 * Straight-line falloff for long-range cues (extraction portals): full gain at the source, silence at
 * `maxDist`, and an equal loss per metre in between. No floor, so a far portal really is faint.
 */
export function linearFalloff(dist: number, maxDist: number): number {
  if (!(maxDist > 0) || dist >= maxDist) return 0;
  if (!(dist > 0)) return 1;
  return 1 - dist / maxDist;
}

export function distanceGain(dist: number, maxDist = MAX_HEAR_DIST_M): number {
  if (!(dist > 0)) return 1;
  if (dist >= maxDist) return 0;
  const r = dist / HALF_GAIN_DIST_M;
  const base = 1 / (1 + r * r);
  const fadeStart = 0.7 * maxDist;
  if (dist <= fadeStart) return base;
  const u = (dist - fadeStart) / (maxDist - fadeStart);
  return base * (1 - u * u * (3 - 2 * u));
}

/**
 * DynamicsCompressorNode adds automatic make-up gain: (1 / curve(0 dBFS)) ^ 0.6.
 * This reproduces the WebKit / Blink static curve so the engine can cancel that
 * boost and leave signals below the threshold at unity gain.
 */
export function compressorMakeupGain(thresholdDb: number, kneeDb: number, ratio: number): number {
  const toLinear = (db: number): number => Math.pow(10, db / 20);
  const toDb = (x: number): number => 20 * Math.log10(Math.max(x, 1e-9));
  const linearThreshold = toLinear(thresholdDb);
  const kneeCurve = (x: number, k: number): number =>
    x < linearThreshold ? x : linearThreshold + (1 - Math.exp(-k * (x - linearThreshold))) / k;
  const slopeAt = (x: number, k: number): number => {
    if (x < linearThreshold) return 1;
    const x2 = x * 1.001;
    return (toDb(kneeCurve(x2, k)) - toDb(kneeCurve(x, k))) / (toDb(x2) - toDb(x));
  };

  const kneeEndDb = thresholdDb + kneeDb;
  const kneeEnd = toLinear(kneeEndDb);
  const desiredSlope = 1 / Math.max(1, ratio);
  let minK = 0.1;
  let maxK = 10000;
  let k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(kneeEnd, k) < desiredSlope) maxK = k;
    else minK = k;
    k = Math.sqrt(minK * maxK);
  }
  const fullRange =
    1 < kneeEnd ? kneeCurve(1, k) : toLinear(toDb(kneeCurve(kneeEnd, k)) + desiredSlope * (0 - kneeEndDb));
  return Math.pow(1 / Math.max(fullRange, 1e-6), 0.6);
}
