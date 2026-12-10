import type { ClipMarkers } from './animBlendMath';
import baseClipMarkers from './baseClipMarkers.json';

/**
 * Per-clip strike / follow-through markers (normalized clip time) used by the phase-aware time
 * warp: the sim's first active frame is pinned to `tStrike`, its last active frame to `tFollow`.
 *
 * - `Base_*` clips: authored markers, emitted by web/tools/rebuild_base_hero_rigs_and_anims.py
 *   into baseClipMarkers.json (single source of truth: the key-pose times of the baked clips).
 *   Base dodges / leaps / blinks have no strike and intentionally stay on the linear map.
 * - KayKit and League single-strike clips: ESTIMATED offline with
 *   web/tools/qa_anim_estimate_markers.py (peak weapon-hand speed = strike, hand speed falling
 *   below 30% of that peak = end of follow-through). Multi-hit / channelled clips (`Spell*`,
 *   `Whirling`, `Passive`, `Spellcast_Long`) are deliberately absent and stay linear.
 */
const BASE_MARKERS: Readonly<Record<string, ClipMarkers>> = baseClipMarkers.clips;

/** Clips shared by every KayKit-rigged archetype (heroes on the base pack, skeletons, barbarian). */
const KAYKIT_ESTIMATED: Readonly<Record<string, ClipMarkers>> = {
  '1H_Melee_Attack_Chop': { tStrike: 0.54, tFollow: 0.621 },
  '1H_Melee_Attack_Slice_Diagonal': { tStrike: 0.392, tFollow: 0.475 },
  '1H_Melee_Attack_Slice_Horizontal': { tStrike: 0.234, tFollow: 0.315 },
  '1H_Melee_Attack_Stab': { tStrike: 0.247, tFollow: 0.307 },
  '2H_Melee_Attack_Chop': { tStrike: 0.434, tFollow: 0.546 },
  '2H_Melee_Attack_Slice': { tStrike: 0.362, tFollow: 0.438 },
  // 2H_Ranged_Shoot / Spellcast_Shoot / Spellcast_Long / Dodge_Forward: no single clear strike
  // peak in the estimate -> linear.
};

/** League pack clips reuse the same names across the three heroes, so they are keyed per archetype. */
const LEAGUE_ESTIMATED: Readonly<Record<string, Readonly<Record<string, ClipMarkers>>>> = {
  // sentinel_riven.glb (blade tip speed). Spell2 / Whirling / Spell3: multi-hit or dash -> linear.
  knight: {
    Attack1: { tStrike: 0.246, tFollow: 0.31 },
    Attack2: { tStrike: 0.289, tFollow: 0.349 },
    Attack3: { tStrike: 0.21, tFollow: 0.27 },
    Crit: { tStrike: 0.23, tFollow: 0.29 },
    Spell1C: { tStrike: 0.454, tFollow: 0.514 },
  },
  // caitlyn.glb (rifle barrel recoil). Spell1..4: long channelled casts -> linear.
  ranger: {
    Attack1: { tStrike: 0.317, tFollow: 0.452 },
    Attack2: { tStrike: 0.3, tFollow: 0.408 },
    Crit: { tStrike: 0.337, tFollow: 0.48 },
    Passive: { tStrike: 0.26, tFollow: 0.32 },
  },
  // final_boss_veigar.glb (staff head speed). Spell1..4: flourish peaks are ambiguous -> linear.
  mage: {
    Attack1: { tStrike: 0.253, tFollow: 0.313 },
    Attack2: { tStrike: 0.213, tFollow: 0.273 },
    Crit: { tStrike: 0.213, tFollow: 0.273 },
  },
};

export function resolveClipMarkers(archetype: string, clipName: string): ClipMarkers | null {
  return BASE_MARKERS[clipName] ?? LEAGUE_ESTIMATED[archetype]?.[clipName] ?? KAYKIT_ESTIMATED[clipName] ?? null;
}

export function listBaseClipMarkers(): Readonly<Record<string, ClipMarkers>> {
  return BASE_MARKERS;
}
