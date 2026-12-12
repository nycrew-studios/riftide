import * as THREE from 'three';
import type { ActorSnapshot } from '../sim/types';
import {
  capAttackFadeSeconds,
  CrossFader,
  advanceSubTick,
  expSmooth,
  hasActiveWindow,
  LEAN,
  pickFadeSeconds,
  stepYawSpring,
  warpMoveToClipNorm,
  type AnimKind,
  type ClipMarkers,
  type YawSpringState,
} from './animBlendMath';
import { resolveClipMarkers } from './animClipMarkers';
import { rakeCut, roarLift } from './enemyMotion';
import { crawlTimeScale, DOWN_CRAWL } from './presentationPose';
import type { HeroMotion } from './heroMotion';

/** Smoothing rate of the measured ground speed that drives the crawl's playback rate (1/s, ~80 ms). */
const GROUND_SPEED_SMOOTHING = 12;

export interface ClipChoice {
  name: string;
  tickLocked: boolean;
  loop: boolean;
}

/**
 * Permanent A/B toggle: `?animblend=0` restores the legacy hard-cut playback (no weight
 * cross-fades, linear frame -> clip time, raw facing) so the two can be compared side by side.
 */
export const ANIM_BLEND_ENABLED: boolean = (() => {
  if (typeof window === 'undefined' || !window.location) return true;
  const raw = (new URLSearchParams(window.location.search).get('animblend') ?? '').toLowerCase();
  return !(raw === '0' || raw === 'off' || raw === 'false');
})();

const LOCO_CLIPS = new Set(['Running_A', 'Walking_A']);
/** A move counts as restarted when its frame jumps back by more than this (rollback jitter is smaller). */
const RESTART_FRAME_SLACK = 3;
/** Render-space jump (m) treated as a teleport: facing snaps instead of sweeping. */
const TELEPORT_DIST_SQ = 2.5 * 2.5;

function classifyClip(choice: ClipChoice, actor: ActorSnapshot): AnimKind {
  if (actor.ko) return 'death';
  if (actor.reactPhase > 0) return 'hit';
  if (choice.tickLocked) return 'attack';
  if (LOCO_CLIPS.has(choice.name)) return 'loco';
  if (choice.name === 'Idle') return 'idle';
  return 'guard';
}

interface ActiveSlot {
  action: THREE.AnimationAction;
  clipName: string;
  tickLocked: boolean;
  loop: boolean;
  kind: AnimKind;
  markers: ClipMarkers | null;
}

export interface AnimBlendFrame {
  /** Clip currently fading in / at full weight. */
  clipName: string;
  /** True while the current clip's time is driven by the sim's move frame. */
  tickLocked: boolean;
  /** Linear move progress (smoothed frame / duration), only meaningful when tickLocked. */
  moveProgress: number;
  /** True once the (smoothed) move frame has reached the sim's first active frame. */
  pastActiveStart: boolean;
}

const BOW_SHOOT_CLIPS = new Set([
  '2H_Ranged_Shoot',
  'Base_Ranger_Shot1',
  'Base_Ranger_Shot2',
  'Base_Ranger_PowerShot',
  'Base_Ranger_PiercingShot',
  'Base_Ranger_NatureBarrage',
]);

/** The nocked arrow shows ONLY while drawing: it hides once the sim has loosed the shot. */
export function isNockedArrowVisible(clipName: string, frame: AnimBlendFrame): boolean {
  if (!frame.tickLocked) return clipName === '2H_Ranged_Aiming';
  const isBowAim = clipName === '2H_Ranged_Aiming' || clipName === 'Base_Ranger_WindLeap';
  return isBowAim || (BOW_SHOOT_CLIPS.has(clipName) && !frame.pastActiveStart);
}

/**
 * Presentation-only animation driver for one rigged GLB actor:
 *  - weight-driven smoothstep cross-fades that also work for paused, tick-locked actions,
 *  - phase-aware warp of the sim move frame onto clip time (strike pose on the first active frame),
 *  - sub-tick smoothing of that frame for high refresh displays,
 *  - critically damped visual facing and a subtle acceleration / turn lean.
 */
export class ActorAnimBlender {
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions: Map<string, THREE.AnimationAction>;
  private readonly archetype: string;
  private readonly twins = new Map<string, THREE.AnimationAction>();
  private readonly slots = new Map<THREE.AnimationAction, ActiveSlot>();
  private readonly fader: CrossFader<THREE.AnimationAction>;
  private current: ActiveSlot;

  private subFrame = 0;
  private subFrameFresh = false;
  private lastMoveFrame = 0;
  private lastMoveId = -1;
  private lastReactFrame = 0;

  private readonly yawState: YawSpringState = { yaw: 0, vel: 0 };
  private poseInit = false;
  private lastX = 0;
  private lastZ = 0;
  private lastSpeed = 0;
  /** The body's measured ground speed (m/s, smoothed) from the rendered position: a downed crawl has walkSpeed 0. */
  private groundSpeed = 0;
  private leanPitch = 0;
  private leanRoll = 0;

  constructor(
    mixer: THREE.AnimationMixer,
    actions: Map<string, THREE.AnimationAction>,
    archetype: string,
    activeClipName: string
  ) {
    this.mixer = mixer;
    this.actions = actions;
    this.archetype = archetype;
    const first = actions.get(activeClipName) ?? actions.values().next().value;
    if (!first) throw new Error('ActorAnimBlender needs at least one animation action');
    first.enabled = true;
    first.setEffectiveWeight(1);
    if (!first.isRunning()) first.play();
    this.current = {
      action: first,
      clipName: first.getClip().name,
      tickLocked: false,
      loop: true,
      kind: 'idle',
      markers: null,
    };
    this.slots.set(first, this.current);
    this.fader = new CrossFader(first);
  }

  public getActiveClipName(): string {
    return this.current.clipName;
  }

  /** Sum of the effective weights of every action still being blended (QA / tests: must be 1). */
  public getWeightSum(): number {
    let sum = 0;
    for (const e of this.fader.getEntries()) sum += e.weight;
    return sum;
  }

  public getBlendedActionCount(): number {
    return this.fader.getEntries().length;
  }

  /** Forget smoothed facing / lean so the next frame snaps (actor was hidden, culled or respawned). */
  public resetSmoothing(): void {
    this.poseInit = false;
  }

  private getTwin(name: string): THREE.AnimationAction | null {
    let twin = this.twins.get(name);
    if (twin) return twin;
    const primary = this.actions.get(name);
    if (!primary) return null;
    const src = primary.getClip();
    // Same tracks, new clip identity -> a second action that can cross-fade with the first.
    twin = this.mixer.clipAction(new THREE.AnimationClip(src.name, src.duration, src.tracks));
    this.twins.set(name, twin);
    return twin;
  }

  /** Looping clips reuse their action (keeps phase); one-shots need an action that is not mid-fade. */
  private acquireAction(name: string, loop: boolean): { action: THREE.AnimationAction; fresh: boolean } | null {
    const primary = this.actions.get(name);
    if (!primary) return null;
    if (!this.fader.has(primary)) return { action: primary, fresh: true };
    if (loop) return { action: primary, fresh: false };
    const twin = this.getTwin(name);
    if (twin && !this.fader.has(twin)) return { action: twin, fresh: true };
    return null;
  }

  private beginTransition(choice: ClipChoice, kind: AnimKind, actor: ActorSnapshot): void {
    const got = this.acquireAction(choice.name, choice.loop);
    const prev = this.current;
    let action: THREE.AnimationAction;
    if (got) {
      action = got.action;
      if (got.fresh) {
        action.reset();
        action.setLoop(choice.loop ? THREE.LoopRepeat : THREE.LoopOnce, choice.loop ? Infinity : 1);
        action.clampWhenFinished = !choice.loop;
        action.enabled = true;
        action.setEffectiveTimeScale(1);
        action.setEffectiveWeight(0);
        action.play();
        if (LOCO_CLIPS.has(choice.name) && LOCO_CLIPS.has(prev.clipName)) {
          // Walk <-> run: keep the stride phase so the feet do not double-step during the blend.
          const prevDur = Math.max(1e-4, prev.action.getClip().duration);
          action.time = (prev.action.time / prevDur) * action.getClip().duration;
        }
      }
      let seconds = pickFadeSeconds(prev.kind, kind);
      if (kind === 'attack') {
        const marked = resolveClipMarkers(this.archetype, choice.name) !== null;
        seconds = capAttackFadeSeconds(seconds, actor.moveActiveStart, actor.moveDuration, marked);
      }
      this.fader.fadeTo(action, seconds);
    } else {
      // Both the action and its twin are still fading (3 restarts inside one fade): hard restart.
      action = this.actions.get(choice.name)!;
      for (const dropped of this.fader.snapTo(action)) {
        dropped.stop();
        this.slots.delete(dropped);
      }
      action.reset();
      action.setLoop(choice.loop ? THREE.LoopRepeat : THREE.LoopOnce, choice.loop ? Infinity : 1);
      action.clampWhenFinished = !choice.loop;
      action.setEffectiveWeight(1);
      action.play();
    }
    this.current = {
      action,
      clipName: choice.name,
      tickLocked: choice.tickLocked,
      loop: choice.loop,
      kind,
      markers: choice.tickLocked ? resolveClipMarkers(this.archetype, choice.name) : null,
    };
    this.slots.set(action, this.current);
    this.subFrame = actor.moveFrame;
    this.subFrameFresh = true;
  }

  /** Advance clip selection, cross-fade weights, tick-locked clip time and the mixer for one rendered frame. */
  public update(choice: ClipChoice, actor: ActorSnapshot, dt: number, hitstopActive: boolean, hero?: HeroMotion | null): AnimBlendFrame {
    const kind = classifyClip(choice, actor);
    const cur = this.current;
    if (this.actions.has(choice.name)) {
      let change = choice.name !== cur.clipName;
      if (!change && choice.tickLocked && cur.tickLocked) {
        // Same clip, new move (combo step that reuses a clip, or the same move fired again).
        change =
          actor.moveId !== this.lastMoveId || actor.moveFrame + RESTART_FRAME_SLACK < this.lastMoveFrame;
      } else if (!change && kind === 'hit' && !choice.loop) {
        // Hit again while the flinch is still playing: restart it instead of ignoring the new hit.
        change = actor.reactFrame + RESTART_FRAME_SLACK < this.lastReactFrame;
      }
      if (change) this.beginTransition(choice, kind, actor);
    }
    this.lastMoveId = actor.moveId;
    this.lastMoveFrame = actor.moveFrame;
    this.lastReactFrame = actor.reactFrame;

    // Weight ramps run on real time even through hitstop so a hit reaction still blends in.
    // A newly visible actor or a dropped render frame can enter mid-strike.
    // Do not spend the contact window fading in from an unrelated pose.
    const atImpact = hero && choice.tickLocked && actor.moveFrame >= actor.moveActiveStart;
    const stopped = atImpact && this.fader.isFading()
      ? this.fader.snapTo(this.current.action)
      : this.fader.update(dt);
    for (const done of stopped) {
      done.stop();
      this.slots.delete(done);
    }
    for (const e of this.fader.getEntries()) e.key.setEffectiveWeight(e.weight);

    const now = this.current;
    const act = now.action;
    let moveProgress = 0;
    let pastActiveStart = false;
    const locked = now.tickLocked && actor.moveDuration > 0;
    if (locked) {
      if (hero) {
        this.subFrame = hero.frame;
      } else if (this.subFrameFresh) {
        this.subFrame = actor.moveFrame; // first frame of a move shows exactly the sim frame
      } else {
        const contact = rakeCut(actor.moveName, actor.moveFrame);
        const strike = contact ? contact.strike :
          now.markers && hasActiveWindow(actor.moveDuration, actor.moveActiveStart, actor.moveActiveEnd) && actor.moveFrame <= actor.moveActiveEnd ? actor.moveActiveStart : 0;
        this.subFrame = advanceSubTick(this.subFrame, actor.moveFrame, dt, hitstopActive, strike);
      }
      // SPEC-0021 AC-67. Each rake contact has a full swing. Keep overall progress on the sim clock.
      const cut = rakeCut(actor.moveName, this.subFrame);
      let norm: number;
      if (actor.moveName === 'bell_roar') {
        // The Greatbell Warden's raised hand peaks at 37% of the shipped two-handed chop.
        norm = roarLift(this.subFrame) * 0.37;
      } else if (cut) {
        norm = warpMoveToClipNorm(this.subFrame - cut.start, cut.end - cut.start,
          cut.strike - cut.start, cut.follow - cut.start, now.markers);
      } else {
        norm = warpMoveToClipNorm(this.subFrame, actor.moveDuration, actor.moveActiveStart, actor.moveActiveEnd, now.markers);
      }
      act.paused = true;
      act.time = norm * act.getClip().duration;
      moveProgress = Math.max(0, Math.min(1, this.subFrame / actor.moveDuration));
      pastActiveStart = hasActiveWindow(actor.moveDuration, actor.moveActiveStart, actor.moveActiveEnd)
        ? this.subFrame >= actor.moveActiveStart
        : moveProgress >= 0.62;
    } else if (!hero && LOCO_CLIPS.has(now.clipName)) {
      act.timeScale = Math.max(0.75, Math.min(1.65, actor.walkSpeed / 3.8));
    } else if (now.clipName === DOWN_CRAWL) {
      // SPEC-0001 AC-3: the crawl cycle at the body's speed over the clip's own (updateFacing measures it).
      act.timeScale = crawlTimeScale(this.groundSpeed, act.getClip().duration);
    }
    if (hero) {
      for (const { key } of this.fader.getEntries()) {
        if (!LOCO_CLIPS.has(key.getClip().name)) continue;
        key.paused = true;
        key.time = hero.cycle * key.getClip().duration;
      }
    }
    this.subFrameFresh = false;

    // Free-running actions (locomotion, flinch, death and anything still fading out) advance;
    // paused tick-locked ones hold the explicit time set above. Hitstop freezes everything.
    this.mixer.update(hitstopActive ? 0 : dt);

    return { clipName: now.clipName, tickLocked: locked, moveProgress, pastActiveStart };
  }

  /**
   * Smooths the visual facing toward the sim yaw (shortest arc, critically damped) and derives a
   * subtle lean from acceleration / turn rate. Writes the result into `outEuler` (order YXZ).
   */
  public updateFacing(
    targetYaw: number,
    x: number,
    z: number,
    actor: ActorSnapshot,
    dt: number,
    outEuler: THREE.Euler,
    hero?: HeroMotion | null
  ): void {
    const dx = x - this.lastX;
    const dz = z - this.lastZ;
    const speed = actor.ko ? 0 : Math.max(0, actor.walkSpeed);
    if (hero || !this.poseInit || dx * dx + dz * dz > TELEPORT_DIST_SQ || !(dt > 0)) {
      // Both hero renderers share the same facing spring. Lean belongs on
      // the torso, not the whole model (which tips planted feet off the floor).
      this.yawState.yaw = hero?.facing ?? targetYaw;
      this.yawState.vel = 0;
      this.groundSpeed = 0;
      if (hero || !this.poseInit) {
        this.leanPitch = 0;
        this.leanRoll = 0;
      }
      this.poseInit = true;
    } else {
      stepYawSpring(this.yawState, targetYaw, dt);
      this.groundSpeed = expSmooth(this.groundSpeed, Math.sqrt(dx * dx + dz * dz) / dt, GROUND_SPEED_SMOOTHING, dt);
      // Lean only while locomoting: combat silhouettes and hit timing stay exactly as authored.
      const leanOn = !this.current.tickLocked && actor.reactPhase <= 0 && !actor.ko;
      const accel = (speed - this.lastSpeed) / dt;
      const pitchTarget = leanOn
        ? Math.max(-LEAN.maxPitch, Math.min(LEAN.maxPitch, accel * LEAN.pitchPerAccel))
        : 0;
      const rollTarget = leanOn
        ? Math.max(-LEAN.maxRoll, Math.min(LEAN.maxRoll, -this.yawState.vel * LEAN.rollPerYawRate))
        : 0;
      this.leanPitch = expSmooth(this.leanPitch, pitchTarget, LEAN.smoothing, dt);
      this.leanRoll = expSmooth(this.leanRoll, rollTarget, LEAN.smoothing, dt);
    }
    this.lastX = x;
    this.lastZ = z;
    this.lastSpeed = speed;
    outEuler.set(this.leanPitch, this.yawState.yaw, this.leanRoll, 'YXZ');
  }
}
