// Client-side poses the sim does not put on ActorSnapshot: a downed player's fall, lying, crawl and being revived; a
// reviver's kneel into the channel and kneel-out after it; a revived player's get-up. The view keeps the state and
// the tick each began (actorView); gltfActors asks presentationClip() before its move-based choice.
// Clip names are the ones poses/*.json and asset_pipeline/cascadeur author into the shipped GLBs (see
// asset_pipeline/cascadeur/README.md). Each clip's length comes from the GLB itself, so the timing is the asset's.

/** The sim's tick rate (60 Hz, combat_core). */
export const SIM_TICKS_PER_SECOND = 60;

export const DOWN_FALL = 'Down_Fall';
export const DOWN_IDLE = 'Down_Idle';
export const DOWN_CRAWL = 'Down_Crawl';
export const DOWN_BEING_REVIVED = 'Down_Being_Revived';
export const REVIVE_KNEEL_IN = 'Revive_Kneel_In';
export const REVIVE_LOOP = 'Revive_Loop';
export const REVIVE_KNEEL_OUT = 'Revive_Kneel_Out';
export const GET_UP = 'Get_Up';
/** The tonic drink (SPEC-0002), a one-shot locked to the move's frames. */
export const DRINK_CLIP = 'Drink';

/** The state a player is in, and how many ticks ago each began (null when not in it). */
export interface PresentationPose {
  /** Lying on the ground (downed, not KO). */
  downed: boolean;
  /** Ticks since the down began (EV.DOWN); the fall plays from here. */
  ticksDowned: number;
  /** Downed and moving: the crawl. */
  crawling: boolean;
  /** Being revived right now (the target of a live channel). */
  beingRevived: boolean;
  /** Kneeling into a channel on someone. */
  reviving: boolean;
  /** Ticks since that channel started. */
  ticksReviving: number;
  /** Ticks since this player's revive ended (completed or cut), or null. */
  ticksKneelingOut: number | null;
  /** Ticks since this player stood up after a revive (EV.REVIVED), or null. */
  ticksGetUp: number | null;
}

export interface PresentationClip {
  name: string;
  tickLocked: boolean;
  loop: boolean;
}

/** A clip's length in sim ticks, or null when the rig has no such clip. */
export type ClipTicks = (name: string) => number | null;

/**
 * The clip a presentation pose asks for, or null to keep the move-based choice. Lying wins over everything but a KO
 * (the caller checks that). Each one-shot plays from its start for its length, then the state it leads into takes
 * over; a clip the rig lacks is skipped rather than played as a stand-in.
 */
export function presentationClip(pose: PresentationPose, clipTicks: ClipTicks): PresentationClip | null {
  const oneShot = (name: string): PresentationClip => ({ name, tickLocked: false, loop: false });
  const loop = (name: string): PresentationClip => ({ name, tickLocked: false, loop: true });

  if (pose.downed) {
    if (pose.beingRevived && clipTicks(DOWN_BEING_REVIVED) !== null) return loop(DOWN_BEING_REVIVED);
    const fall = clipTicks(DOWN_FALL);
    if (fall !== null && pose.ticksDowned < fall) return oneShot(DOWN_FALL);
    if (pose.crawling && clipTicks(DOWN_CRAWL) !== null) return loop(DOWN_CRAWL);
    if (clipTicks(DOWN_IDLE) !== null) return loop(DOWN_IDLE);
    return null;
  }
  if (pose.reviving) {
    const kneelIn = clipTicks(REVIVE_KNEEL_IN);
    if (kneelIn !== null && pose.ticksReviving < kneelIn) return oneShot(REVIVE_KNEEL_IN);
    if (clipTicks(REVIVE_LOOP) !== null) return loop(REVIVE_LOOP);
  }
  if (pose.ticksKneelingOut !== null) {
    const out = clipTicks(REVIVE_KNEEL_OUT);
    if (out !== null && pose.ticksKneelingOut < out) return oneShot(REVIVE_KNEEL_OUT);
  }
  if (pose.ticksGetUp !== null) {
    const up = clipTicks(GET_UP);
    if (up !== null && pose.ticksGetUp < up) return oneShot(GET_UP);
  }
  return null;
}
