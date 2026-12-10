import * as THREE from 'three';
import type { ActorSnapshot } from '../sim/types';
import type { AnimBlendFrame, ClipChoice } from './animBlend';

/**
 * Legacy hard-cut clip playback, kept verbatim behind `?animblend=0` as the A/B baseline for the
 * blended playback in animBlend.ts: tick-locked clips pop in at full weight, clip time is the
 * plain linear moveFrame / moveDuration ratio, everything else uses a fixed 0.12 s crossFadeTo.
 */
export function syncLegacyClipPlayback(
  mixer: THREE.AnimationMixer,
  actions: Map<string, THREE.AnimationAction>,
  activeClipName: string,
  chosen: ClipChoice,
  actor: ActorSnapshot,
  dt: number,
  hitstopActive: boolean
): AnimBlendFrame {
  const nextAct = actions.get(chosen.name);
  let clipName = activeClipName;

  if (nextAct && chosen.name !== activeClipName) {
    const prevAct = actions.get(activeClipName);
    nextAct.reset();
    nextAct.setLoop(chosen.loop ? THREE.LoopRepeat : THREE.LoopOnce, chosen.loop ? Infinity : 1);
    nextAct.clampWhenFinished = !chosen.loop;
    nextAct.enabled = true;
    nextAct.setEffectiveTimeScale(1.0);
    nextAct.setEffectiveWeight(1.0);
    nextAct.play();
    if (prevAct && prevAct !== nextAct) {
      if (chosen.tickLocked) {
        // Tick-locked combat clips advance with mixer.update(0), so crossFadeTo would freeze at weight=0!
        // Stop previous clip immediately so combat frames play at 100% weight on the exact sim tick.
        prevAct.stop();
      } else {
        prevAct.paused = false;
        prevAct.crossFadeTo(nextAct, 0.12, false);
      }
    }
    clipName = chosen.name;
  }

  let tickLocked = false;
  let moveProgress = 0;
  if (nextAct) {
    if (chosen.tickLocked && actor.moveDuration > 0) {
      const norm = Math.max(0, Math.min(0.995, actor.moveFrame / Math.max(1, actor.moveDuration)));
      nextAct.paused = true;
      nextAct.time = norm * nextAct.getClip().duration;
      mixer.update(0);
      tickLocked = true;
      moveProgress = norm;
    } else {
      nextAct.paused = hitstopActive;
      const speedScale =
        chosen.name === 'Running_A' || chosen.name === 'Walking_A'
          ? Math.max(0.75, Math.min(1.65, actor.walkSpeed / 3.8))
          : 1.0;
      nextAct.timeScale = speedScale;
      mixer.update(hitstopActive ? 0 : dt);
    }
  }

  return { clipName, tickLocked, moveProgress, pastActiveStart: moveProgress >= 0.62 };
}
