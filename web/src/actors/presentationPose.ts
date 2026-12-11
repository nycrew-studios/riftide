// Client-side poses the sim does not put on ActorSnapshot: a downed hero lying on the ground, and a reviver
// kneeling in the channel. The view keeps them (downed from the player roster every tick, reviving from the
// REVIVE / REVIVE_END events) and gltfActors asks presentationClip() before its move-based clip choice.

export interface PresentationPose {
  downed: boolean;
  /** Moving while downed: measured from the render position, since the sim's walkSpeed is not the crawl speed. */
  crawling: boolean;
  reviving: boolean;
}

export interface PresentationClip {
  name: string;
  tickLocked: boolean;
  loop: boolean;
}

// Only clips the KayKit rigs really contain (asset_pipeline/assets/char_*_01/runtime/lod0.glb; the spec checks
// it against those files). The rigs have no crawl, stand-up, kneel or drink clip, so each one below is the
// closest existing clip. Authoring real poses would replace them.
/** Lying on the ground: Death_A, which the KO pose already uses. Non-looping, so it holds on its last frame. */
export const DOWNED_CLIP = 'Death_A';
/** No crawl clip: the walk cycle plays while a downed hero moves (its crawl speed is below the walk threshold). */
export const DOWNED_CRAWL_CLIP = 'Walking_A';
/** No kneel clip: a long cast reads as the reviver kneeling into the channel. */
export const REVIVE_CHANNEL_CLIP = 'Spellcast_Long';
/** No drink clip: a short raised-hand cast, locked to the move's frames so the heal lands on its own frame. */
export const DRINK_CLIP = 'Spellcast_Shoot';

/** ReactPhase RP_GETUP (combat_core/include/combat/state.h): the sim's get-up after a revive, uncommitted and unhittable. */
export const REACT_PHASE_GETUP = 5;

/** Speed (m/s) above which a downed actor counts as crawling. The crawl is 0.45 m/s (down.crawl_speed_mps). */
export const CRAWL_MIN_SPEED = 0.2;

/**
 * The clip a presentation pose asks for, or null to keep the move-based choice. A downed hero lies (Death_A) and
 * crawls with the walk cycle while moving. Once revived the pose is gone, so the normal Idle/walk choice takes
 * over: there is no stand-up clip, so the get-up is that return to Idle.
 */
export function presentationClip(
  pose: PresentationPose,
  has: (name: string) => boolean
): PresentationClip | null {
  if (pose.downed) {
    if (pose.crawling && has(DOWNED_CRAWL_CLIP)) {
      return { name: DOWNED_CRAWL_CLIP, tickLocked: false, loop: true };
    }
    return { name: DOWNED_CLIP, tickLocked: false, loop: false };
  }
  if (pose.reviving && has(REVIVE_CHANNEL_CLIP)) {
    return { name: REVIVE_CHANNEL_CLIP, tickLocked: false, loop: true };
  }
  return null;
}
