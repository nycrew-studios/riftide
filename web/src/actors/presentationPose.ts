// Client-side poses the sim does not put on ActorSnapshot: a downed player lying on the ground, a reviver kneeling
// in the channel, and a revived player getting up. The view keeps them (downed from the player roster each tick, the
// revive from REVIVE, the get-up from REVIVED) and gltfActors asks presentationClip() before its move-based choice.
// Only clips the KayKit rigs really contain are used (asset_pipeline/assets/char_*_01/runtime/lod0.glb).

export interface PresentationPose {
  downed: boolean;
  reviving: boolean;
  /** The get-up after a revive (the sim's RP_GETUP): the player stands up, and is not a flinch. */
  getUp: boolean;
}

export interface PresentationClip {
  name: string;
  tickLocked: boolean;
  loop: boolean;
}

/** ReactPhase RP_GETUP (combat_core/include/combat/state.h). */
export const REACT_PHASE_GETUP = 5;

// The rigs have no fall, crawl, stand-up, kneel or drink clip. Each name below is the closest real clip; authoring
// the real poses (SPEC-0001 §7) would replace them.
/** Lying on the ground while downed, crawling or not: Death_A, which the KO pose already uses. It is one-shot, so it
 *  is held and never re-entered (a re-entry would replay the whole fall). No crawl clip exists, so a crawling
 *  player lies still rather than walking upright. */
export const DOWNED_CLIP = 'Death_A';
/** No kneel clip: a long cast reads as the reviver kneeling into the channel. */
export const REVIVE_CHANNEL_CLIP = 'Spellcast_Long';
/** No stand-up clip: the get-up plays as Idle. */
export const GET_UP_CLIP = 'Idle';
/** No drink clip: a short raised-hand cast, locked to the move's frames so the heal lands on its own frame. */
export const DRINK_CLIP = 'Spellcast_Shoot';

/**
 * The clip a presentation pose asks for, or null to keep the move-based choice. Downed wins over everything but a
 * KO (the caller checks that); a reviver kneels; a revived player stands up in Idle.
 */
export function presentationClip(pose: PresentationPose, has: (name: string) => boolean): PresentationClip | null {
  if (pose.downed) return { name: DOWNED_CLIP, tickLocked: false, loop: false };
  if (pose.reviving && has(REVIVE_CHANNEL_CLIP)) return { name: REVIVE_CHANNEL_CLIP, tickLocked: false, loop: true };
  if (pose.getUp && has(GET_UP_CLIP)) return { name: GET_UP_CLIP, tickLocked: false, loop: true };
  return null;
}
