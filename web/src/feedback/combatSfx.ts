import type { SfxCueId } from './sfxManifest';

/**
 * Pure move-name -> SFX cue selection for combat events.
 *
 * Presentation only: nothing here feeds back into combat_core. The sim reports
 * which move started / which move landed a hit; these functions choose the
 * sound. Move names come from poses/actors.json command tables and
 * poses/moves/*.json (see tests/combatSfx.spec.ts, which checks every move the
 * three hero classes can start).
 */

/** Seconds in the decoded recording, before pitch and jitter. */
export interface SampleRange {
  sampleStartS?: number;
  sampleEndS?: number;
}

export interface CombatCue extends SampleRange {
  cue: SfxCueId;
  /** Relative volume (1 = the cue's mastered level; per-cue trims live in sfxMix.ts). */
  volume: number;
  /** Playback-rate multiplier. Used to move a tonal cue to another note of the scale. */
  pitch?: number;
  /** Overrides the cue's default random pitch jitter. */
  pitchJitter?: number;
  priority?: boolean;
}

// SPEC-0026 AC-2. Only the confirmed finisher gets priority when a routine attack uses the same recording.
export const FINISHER_CUE: CombatCue = { cue: 'slash_heavy', volume: 0.85, priority: true };

export type HeroClass = 'knight' | 'ranger' | 'mage';

const HERO_CLASS_BY_KIND: Record<string, HeroClass> = {
  player: 'knight',
  z_archer: 'ranger',
  wizard: 'mage',
};

/** Equal-tempered intervals used to re-pitch tonal cues inside D minor pentatonic. */
const MAJOR_THIRD = 2 ** (4 / 12);
const FOURTH = 2 ** (5 / 12);
const FIFTH = 2 ** (7 / 12);
const MINOR_THIRD_DOWN = 2 ** (-3 / 12);

export function heroClassOf(actorKind: string): HeroClass | null {
  return HERO_CLASS_BY_KIND[(actorKind || '').toLowerCase()] ?? null;
}

function has(m: string, ...needles: string[]): boolean {
  for (const n of needles) if (m.includes(n)) return true;
  return false;
}

function cue(id: SfxCueId, pitch?: number, volume = 1): CombatCue {
  return pitch === undefined ? { cue: id, volume } : { cue: id, volume, pitch };
}

/** First integer after `marker` in the move name (light_3 -> 3, zz_bow_5 -> 5), or `fallback`. */
function stepAfter(m: string, marker: RegExp, fallback: number): number {
  const match = marker.exec(m);
  const n = match ? Number.parseInt(match[1], 10) : Number.NaN;
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

function isEvade(m: string): boolean {
  return has(m, 'dodge', 'roll', 'dash', 'evade');
}

const SWORD_SWINGS: readonly SfxCueId[] = ['sword_swing_1', 'sword_swing_2', 'sword_swing_3'];

/** Swordmaster (`player`): light_1..3, heavy, gap_closer (Q), zzz_sw_judgement (E), spinning_attack (R). */
function pickKnightCue(m: string): CombatCue {
  if (has(m, 'phantom')) return cue('knight_leap_slam', 1.12);
  if (has(m, 'gap_closer', 'leap', 'vault')) return cue('knight_leap_slam');
  if (has(m, 'judgement', 'slam', 'quake')) return cue('knight_judgement');
  if (has(m, 'spin', 'whirl', 'flurry')) return cue('knight_whirlwind');
  if (has(m, 'cleave', 'guard_break', 'finisher', 'launcher', 'wave', 'plunge')) return cue('knight_heavy_cleave');
  if (has(m, 'heavy')) return cue('sword_heavy');
  if (has(m, 'backstep')) return cue('sword_swing_2');
  if (isEvade(m)) return cue('knight_dash');
  // light_1..4, zzy_sw_l5/l6, air_slash(_2.._4), recovery_slash: three cuts, cycled.
  const step = stepAfter(m, /(?:light_|slash_|_l)(\d+)/, 1);
  return cue(SWORD_SWINGS[(step - 1) % 3]);
}

/** zz_bow_1..5 climb D-F-G-A-C: three recorded notes, steps 4 and 5 re-pitched in key. */
const BOW_CHAIN: readonly CombatCue[] = [
  cue('bow_shot_1'),
  cue('bow_shot_2'),
  cue('bow_shot_3'),
  cue('bow_shot_2', MAJOR_THIRD),
  cue('bow_shot_3', FOURTH),
];

/** Ranger (`z_archer`): zz_bow_1..5, zz_bow_heavy, zz_bow_pierce (Q), zz_bow_leap (E), zz_bow_barrage (R). */
function pickRangerCue(m: string): CombatCue {
  if (has(m, 'scatter')) return cue('ranger_barrage', FOURTH);
  if (has(m, 'barrage', 'volley', 'cyclone')) return cue('ranger_barrage');
  if (has(m, 'pierc', 'hawk')) return cue('ranger_pierce_shot');
  if (has(m, 'leap', 'vault', 'gale', 'wind')) return cue('ranger_wind_leap');
  if (has(m, 'camo')) return cue('ranger_dash', 0.75, 0.8);
  if (has(m, 'heavy', 'power', 'snare')) return cue('bow_power_shot');
  if (isEvade(m)) return cue('ranger_dash');
  const step = stepAfter(m, /bow_(\d+)/, 1);
  return BOW_CHAIN[(step - 1) % BOW_CHAIN.length];
}

/** staff_1..3, z_staff_4..6 climb A-C-D-F-G-A: three recorded notes, later steps re-pitched in key. */
const STAFF_CHAIN: readonly CombatCue[] = [
  cue('cast_1'),
  cue('cast_2'),
  cue('cast_3'),
  cue('cast_2', FOURTH),
  cue('cast_3', FOURTH),
  cue('cast_3', FIFTH),
];

/** Mage (`wizard`): staff_1..z_staff_6, staff_heavy, wz_meteor (Q), zzz_wz_step (E), wz_nova (R). */
function pickMageCue(m: string): CombatCue {
  if (has(m, 'singularity')) return cue('mage_sanctuary_nova', MINOR_THIRD_DOWN);
  if (has(m, 'nova', 'sanctuary')) return cue('mage_sanctuary_nova');
  if (has(m, 'meteor', 'starfall', 'pillar', 'tempest')) return cue('mage_starfall');
  if (has(m, 'step', 'blink', 'astral')) return cue('mage_astral_step');
  if (has(m, 'heavy', 'lance', 'beam', 'shatter')) return cue('mage_arcane_lance');
  if (isEvade(m)) return cue('mage_dash');
  if (has(m, 'ember', 'bolt', 'searing', 'flare', 'fire')) return cue('firebolt_cast');
  if (has(m, 'fan')) return cue('cast_3');
  const step = stepAfter(m, /staff_(\d+)/, 1);
  return STAFF_CHAIN[(step - 1) % STAFF_CHAIN.length];
}

/**
 * SPEC-0021 AC-60. Only split recordings that include a draw before the shot.
 * The offsets are the pluck/chime times in tools/combat_sfx_cues.py. The
 * encoder's 2 ms lead pad leaves room to fade in before the transient.
 */
export function pickProjectileCue(
  actorKind: string,
  moveName: string,
  phase: 'draw' | 'release',
): CombatCue | null {
  const move = moveName.trim().toLowerCase();
  let sound: CombatCue;
  let split: number;
  switch (heroClassOf(actorKind)) {
    case 'ranger':
      if (move === 'zz_bow_barrage' || /^zz_bow_[1-5]$/.test(move)) return phase === 'release' ? pickRangerCue(move) : null;
      if (move !== 'zz_bow_pierce' && move !== 'zz_bow_heavy') return null;
      split = move === 'zz_bow_pierce' ? 0.100 : 0.215;
      sound = pickRangerCue(move);
      break;
    case 'mage':
      if (/^(staff_[1-3]|z_staff_[4-6])$/.test(move)) return phase === 'release' ? pickMageCue(move) : null;
      if (move !== 'staff_heavy') return null;
      split = 0.150;
      sound = pickMageCue(move);
      break;
    default:
      return null;
  }
  return phase === 'draw' ? { ...sound, sampleEndS: split } : { ...sound, sampleStartS: split };
}

const HEAVY_WORDS = [
  'heavy', 'break', 'slam', 'overhead', 'cleave', 'sweep', 'charge', 'pounce', 'lunge',
  'toll', 'fall', 'plunge', 'quake', 'dive', 'execute', 'reap', 'finisher', 'whirl',
];

/** Everything that is not one of the three hero classes: dungeon monsters and parked classes. */
function pickOtherCue(team: number, m: string): CombatCue {
  if (has(m, 'dodge', 'roll', 'dash', 'evade', 'step', 'vanish', 'vault')) return cue('dodge_whoosh');
  // Note: no 'arrow' test here - the Bellwarden's `marrow_fall` would match it.
  if (has(m, 'bow_')) return cue('bow_twang');
  if (has(m, 'staff', 'wz_', 'bolt', 'flare', '_cast')) return cue('firebolt_cast');
  const heavy = has(m, ...HEAVY_WORDS);
  // Team 0 is the dungeon: duller, darker swings so they read as "not a raider".
  if (team === 0) return cue(heavy ? 'enemy_swing_heavy' : 'enemy_swing_light');
  return cue(heavy ? 'slash_heavy' : 'slash_light');
}

/**
 * Chooses the sound for a MOVE_START event.
 *
 * @param actorKind  combat_core actor kind (`player`, `z_archer`, `wizard`, `grunt`, ...)
 * @param team       0 = dungeon monsters, 1 = hero squad, 2+ = rival raiders
 * @param moveName   combat_core move name
 * @param _isHeroPack whether the `base` hero model pack is active. Deliberately ignored:
 *                   class cues are chosen by actor kind, so every model pack gets them.
 * @returns the cue to play, or null when the move has no start sound (block, jump).
 */
export function pickMoveStartCue(
  actorKind: string,
  team: number,
  moveName: string,
  _isHeroPack = false
): CombatCue | null {
  const m = (moveName || '').trim().toLowerCase();
  if (!m) return null;

  if (m.includes('roar')) return { cue: 'boss_roar', volume: 1, priority: true };
  if (m.includes('tonic')) return cue('potion_drink', undefined, 0.9);
  if (has(m, 'block', 'jump', 'parry') || m.endsWith('_guard')) return null;

  switch (heroClassOf(actorKind)) {
    case 'knight':
      return pickKnightCue(m);
    case 'ranger':
      return pickRangerCue(m);
    case 'mage':
      return pickMageCue(m);
    default:
      return pickOtherCue(team, m);
  }
}

/** Kinds whose bodies are plate / iron: light physical hits ring instead of thud. */
function isArmoredKind(kind: string): boolean {
  return has((kind || '').toLowerCase(), 'bulwark', 'bellwarden');
}

/**
 * Chooses the sound for a HIT event.
 *
 * @param moveName          the attacking move
 * @param heavy             heavy hit (big damage or a stagger-class reaction)
 * @param targetIsLocalHero the local player took the hit
 * @param targetKind        actor kind of the body that was hit
 */
export function pickHitCue(
  moveName: string,
  heavy: boolean,
  targetIsLocalHero: boolean,
  targetKind = ''
): CombatCue {
  const m = (moveName || '').toLowerCase();
  const volume = heavy ? 1 : 0.85;
  if (targetIsLocalHero) return { cue: 'player_hurt', volume, priority: true };
  if (m.includes('bow')) return { cue: 'arrow_hit', volume };
  if (has(m, 'staff', 'wz_', 'bolt', 'flare')) return { cue: 'firebolt_boom', volume };
  if (heavy) return { cue: 'impact_heavy', volume };
  return { cue: isArmoredKind(targetKind) ? 'impact_armor' : 'impact_flesh', volume };
}
