import { Vector3, type Ray } from 'three';
import type { ActorSnapshot, PlayerClassId } from './types';

export type ControlScheme = 'moba' | 'wasd';

export type MobaOrderKind = 'none' | 'move' | 'attack_target' | 'attack_move';

// Cursor preference is local to the click, not a reason to ignore a nearby
// threat while marching to a distant point.
const ATTACK_MOVE_FOCUS_METRES = 2;

export interface MobaWorldContext {
  hero: ActorSnapshot;
  actors: readonly ActorSnapshot[];
  heroTeam: number;
  heroClass: PlayerClassId;
  isVisible?: (actor: ActorSnapshot) => boolean;
  /** Optional deterministic LOS check (used by ranged classes to step around pillars). */
  lineClear?: (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r: number
  ) => boolean;
}

export interface MobaClickPulse {
  kind: 'move' | 'attack' | 'attack_move';
  x: number;
  z: number;
  targetId?: number;
  seq: number;
}

export interface MobaSteeringResult {
  moveX: number;
  moveZ: number;
  aimYaw: number;
  /** Range preview only. A locked target is an attack request even during chase. */
  autoAttack: boolean;
  lockedTargetId: number | null;
}

/** Class-specific auto-attack reach matching combat_core melee/projectile ranges. */
export function getAutoAttackRange(classId: PlayerClassId): number {
  switch (classId) {
    case 'z_archer':
      return 11.0;
    case 'wizard':
      return 10.0;
    case 'player':
    default:
      return 2.25;
  }
}

export function isRangedClass(classId: PlayerClassId): boolean {
  return classId === 'z_archer' || classId === 'wizard';
}

/** Presentation dimensions from poses/actors.json. Only combat_core decides actual hits. */
function bodyScale(kind: string): number {
  switch (kind) {
    case 'bellwarden': return 1.7;
    case 'remnant_bulwark': return 1.45;
    case 'grunt_elite': return 1.3;
    default: return 1;
  }
}

export function getActorTargetPadding(actor: ActorSnapshot): number {
  if (actor.hurtRadius) return actor.hurtRadius;
  return actor.kind === 'wretch' ? 0.5 : 0.45 * bodyScale(actor.kind);
}

export function getActorPickRadius(actor: ActorSnapshot): number {
  return getActorTargetPadding(actor) + 0.08;
}

/** Matches Riftide's aimYaw convention from input.ts (`atan2(-dx, -dz)`). */
export function yawToward(dx: number, dz: number, fallback: number): number {
  if (dx * dx + dz * dz < 1e-6) return fallback;
  return Math.atan2(-dx, -dz);
}

/**
 * An enemy that can still be hit: standing, or downed (health 0 but not KO'd: its bleed pool is what a hit drains,
 * and emptying it finishes the player, so it must stay clickable).
 */
function isLiveHostile(actor: ActorSnapshot, ctx: MobaWorldContext): boolean {
  return actor.id !== ctx.hero.id && actor.active && !actor.ko && actor.team !== ctx.heroTeam;
}

/** Downed (crawling, bleeding out): hittable, but an automatic pick prefers anyone still standing. */
function isDownedActor(actor: ActorSnapshot): boolean {
  return !actor.ko && actor.hp <= 0;
}

/**
 * Pure League of Legends point-and-click order controller.
 * Translates right-click move/attack, hold-RMB steer, A-click / Shift+RMB attack-move,
 * and S-stop into input intent. Navigation and attack timing belong to combat_core.
 */
export class MobaController {
  private orderKind: MobaOrderKind = 'none';
  private readonly destination = { x: 0, z: 0 };
  private attackMovePick: number | null = null;
  private targetActorId: number | null = null;
  private hoveredHostileId: number | null = null;
  private attackMoveArmed = false;
  private readonly feet = new Vector3();
  private readonly head = new Vector3();
  private readonly closest = new Vector3();

  // Stuck detection so clicking behind a solid wall stops gracefully instead of grinding forever
  private lastHeroX = Number.NaN;
  private lastHeroZ = Number.NaN;
  private stuckSec = 0;

  private pulseSeq = 0;
  private lastPulse: MobaClickPulse | null = null;

  getOrderKind(): MobaOrderKind {
    return this.orderKind;
  }

  getDestination(): { x: number; z: number } | null {
    if (this.orderKind === 'move' || this.orderKind === 'attack_move') {
      return { ...this.destination };
    }
    return null;
  }

  getLockedTargetId(): number | null {
    return this.targetActorId;
  }

  getHoveredHostileId(): number | null {
    return this.hoveredHostileId;
  }

  isAttackMoveArmed(): boolean {
    return this.attackMoveArmed;
  }

  setAttackMoveArmed(armed: boolean): void {
    this.attackMoveArmed = armed;
  }

  getLastPulse(): MobaClickPulse | null {
    return this.lastPulse;
  }

  reset(): void {
    this.stop();
    this.hoveredHostileId = null;
  }

  /** League `S` key: immediately stop moving and cancel active attack/chase orders. */
  stop(): void {
    this.orderKind = 'none';
    this.targetActorId = null;
    this.attackMovePick = null;
    this.attackMoveArmed = false;
    this.lastPulse = null;
    this.stuckSec = 0;
    this.lastHeroX = Number.NaN;
    this.lastHeroZ = Number.NaN;
  }

  /** A quickcast temporarily owns the aim point, not the persistent order. */
  onSkillOrDodge(): void {
    this.stuckSec = 0;
    this.attackMoveArmed = false;
  }

  /** Hit-test the projected body, including the feet, without enlarging its ground footprint. */
  pickHostileAt(
    worldX: number,
    worldZ: number,
    ctx: MobaWorldContext,
    ray?: Ray
  ): ActorSnapshot | null {
    let best: ActorSnapshot | null = null;
    let bestScore = Infinity;
    for (const a of ctx.actors) {
      if (!isLiveHostile(a, ctx)) continue;
      const r = getActorPickRadius(a);
      let score: number;
      if (ray) {
        const height = a.hurtHeight ?? (a.kind === 'wretch' ? 1.3 : 1.8 * bodyScale(a.kind));
        this.feet.set(a.x, a.y, a.z);
        this.head.set(a.x, a.y + height - r * 0.65, a.z);
        const d2 = ray.distanceSqToSegment(this.feet, this.head, this.closest);
        if (d2 > r * r) continue;
        // Overlapping silhouettes: choose the frontmost body.
        score = ray.origin.distanceToSquared(this.closest);
      } else {
        score = (a.x - worldX) ** 2 + (a.z - worldZ) ** 2;
        if (score > r * r) continue;
      }
      if (score < bestScore && ctx.isVisible?.(a) !== false) {
        best = a;
        bestScore = score;
      }
    }
    return best;
  }

  updateHover(worldX: number, worldZ: number, ctx: MobaWorldContext, ray?: Ray): number | null {
    this.hoveredHostileId = this.pickHostileAt(worldX, worldZ, ctx, ray)?.id ?? null;
    return this.hoveredHostileId;
  }

  clearHover(): void {
    this.hoveredHostileId = null;
  }

  private emitPulse(
    kind: MobaClickPulse['kind'],
    x: number,
    z: number,
    targetId?: number
  ): MobaClickPulse {
    this.pulseSeq += 1;
    this.lastPulse = { kind, x, z, targetId, seq: this.pulseSeq };
    return this.lastPulse;
  }

  /**
   * League Right-Click (strictly Move / Auto-Attack — never opens chests or loot; use dedicated F key!):
   * - RMB on Enemy -> Lock target & chase into auto-attack range
   * - Shift + RMB -> March and engage nearby hostiles, then resume
   * - RMB on Ground -> Walk to clicked ground point
   */
  issueRightClick(
    worldX: number,
    worldZ: number,
    ctx: MobaWorldContext,
    attackMoveModifier = false,
    ray?: Ray
  ): MobaClickPulse {
    if (attackMoveModifier) return this.issueAttackMove(worldX, worldZ, ctx, ray);
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    const hostile = this.pickHostileAt(worldX, worldZ, ctx, ray);
    if (hostile) {
      this.orderKind = 'attack_target';
      this.targetActorId = hostile.id;
      return this.emitPulse('attack', hostile.x, hostile.z, hostile.id);
    }

    this.orderKind = 'move';
    this.targetActorId = null;
    this.destination.x = worldX;
    this.destination.z = worldZ;
    return this.emitPulse('move', worldX, worldZ);
  }

  /** Continuous steering while holding RMB on ground (classic League right-drag move). */
  issueMoveDrag(worldX: number, worldZ: number): void {
    if (this.orderKind !== 'move' && this.orderKind !== 'none') return;
    this.orderKind = 'move';
    this.destination.x = worldX;
    this.destination.z = worldZ;
    this.stuckSec = 0;
  }

  /**
   * League `A` key (Quick Attack Nearest):
   * With a cursor, march and acquire only nearby targets. Without one, preserve
   * quick-nearest (prefer in-range enemies, then chase the nearest visible one).
   */
  issueAttackNearest(
    ctx: MobaWorldContext,
    cursor?: { x: number; z: number; ray?: Ray }
  ): MobaClickPulse | null {
    if (cursor) return this.issueAttackMove(cursor.x, cursor.z, ctx, cursor.ray);
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    // 1. Prefer nearest hostile already in auto-attack range with clear LOS (instant kite shot!)
    const inRange = this.findNearestHostileInRange(ctx);
    if (inRange && !isDownedActor(inRange)) {
      this.orderKind = 'attack_target';
      this.targetActorId = inRange.id;
      return this.emitPulse('attack', inRange.x, inRange.z, inRange.id);
    }

    // 2. Chase a standing enemy before automatically finishing a downed one.
    let nearest = inRange;
    let bestDist = inRange ? 0 : Infinity;
    for (const a of ctx.actors) {
      if (!isLiveHostile(a, ctx)) continue;
      const d = Math.hypot(a.x - ctx.hero.x, a.z - ctx.hero.z);
      const better = nearest && isDownedActor(nearest) !== isDownedActor(a)
        ? !isDownedActor(a)
        : d < bestDist;
      if (better && ctx.isVisible?.(a) !== false) {
        nearest = a;
        bestDist = d;
      }
    }
    if (nearest) {
      this.orderKind = 'attack_target';
      this.targetActorId = nearest.id;
      return this.emitPulse('attack', nearest.x, nearest.z, nearest.id);
    }

    return null;
  }

  /**
   * Attack on cursor (plain LMB or A + LMB):
   * - an enemy under the cursor -> lock it and attack;
   * - else, of the enemies already in auto-attack range (with a clear shot), the one closest to the cursor, so a
   *   click picks the target you meant rather than whatever stands nearest the hero;
   * - else march toward the cursor in attack-move stance, attacking the first enemy that comes in range.
   */
  issueAttackOnCursor(worldX: number, worldZ: number, ctx: MobaWorldContext, ray?: Ray): MobaClickPulse {
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    const target =
      this.pickHostileAt(worldX, worldZ, ctx, ray) ??
      this.findNearestHostileInRange(ctx, null, { x: worldX, z: worldZ }, Infinity);
    if (target) {
      this.orderKind = 'attack_target';
      this.targetActorId = target.id;
      return this.emitPulse('attack', target.x, target.z, target.id);
    }

    return this.issueAttackMove(worldX, worldZ, ctx);
  }

  /** Confirmed Attack-Move command toward a world point. */
  issueAttackMove(worldX: number, worldZ: number, ctx: MobaWorldContext, ray?: Ray): MobaClickPulse {
    this.stuckSec = 0;
    this.orderKind = 'attack_move';
    this.targetActorId = null;
    // A projected torso may be several metres from the ground under the cursor.
    // Prefer it on acquisition only, subject to the same range/visibility checks.
    this.attackMovePick = ray ? this.pickHostileAt(worldX, worldZ, ctx, ray)?.id ?? null : null;
    this.destination.x = worldX;
    this.destination.z = worldZ;
    return this.emitPulse('attack_move', worldX, worldZ);
  }

  private hasClearShot(ctx: MobaWorldContext, target: ActorSnapshot): boolean {
    if (!isRangedClass(ctx.heroClass) || !ctx.lineClear) return true;
    return ctx.lineClear(
      ctx.hero.x,
      ctx.hero.y + 1.05,
      ctx.hero.z,
      target.x,
      target.y + 1.05,
      target.z,
      0.18
    );
  }

  findNearestHostileInRange(
    ctx: MobaWorldContext,
    preferId?: number | null,
    focus?: { x: number; z: number },
    focusLimit = ATTACK_MOVE_FOCUS_METRES
  ): ActorSnapshot | null {
    const baseRange = ctx.hero.basicReach ?? getAutoAttackRange(ctx.heroClass);
    let best: ActorSnapshot | null = null;
    let bestDist = Infinity;
    let bestFocus = Infinity;
    for (const a of ctx.actors) {
      if (!isLiveHostile(a, ctx)) continue;
      const dist = Math.hypot(a.x - ctx.hero.x, a.z - ctx.hero.z);
      const effectiveRange = baseRange + getActorTargetPadding(a);
      if (dist > effectiveRange) continue;
      const cursorDist = focus ? Math.hypot(a.x - focus.x, a.z - focus.z) : Infinity;
      const focusDist = cursorDist <= focusLimit ? cursorDist : Infinity;
      const downed = isDownedActor(a);
      if (best && downed && !isDownedActor(best)) continue;
      const better = !best || (!downed && isDownedActor(best)) ||
        focusDist < bestFocus || (focusDist === bestFocus && dist < bestDist);
      if (!better && a.id !== preferId) continue;
      if (ctx.isVisible?.(a) === false || !this.hasClearShot(ctx, a)) continue;
      if (a.id === preferId && !downed) return a;
      best = a;
      bestFocus = focusDist;
      bestDist = dist;
    }
    return best;
  }

  private trackStuck(hero: ActorSnapshot, dtSec: number, tryingToMove: boolean): boolean {
    if (!tryingToMove) {
      this.stuckSec = 0;
      this.lastHeroX = hero.x;
      this.lastHeroZ = hero.z;
      return false;
    }
    if (Number.isFinite(this.lastHeroX) && Number.isFinite(this.lastHeroZ)) {
      const moved = Math.hypot(hero.x - this.lastHeroX, hero.z - this.lastHeroZ);
      // Only accumulate stuck time if hero is idle/locomotion (not mid-attack animation/stagger)
      const isBusy = hero.moveId > 0 || hero.reactPhase > 0;
      // A normal crawl advances less than the walking tolerance every tick.
      if (!isBusy && moved < (isDownedActor(hero) ? 1e-4 : 0.015)) {
        this.stuckSec += dtSec;
      } else {
        this.stuckSec = 0;
      }
    }
    this.lastHeroX = hero.x;
    this.lastHeroZ = hero.z;
    return this.stuckSec >= 0.45;
  }

  /** Computes deterministic FrameInput steering for one 60Hz tick. */
  computeSteering(
    ctx: MobaWorldContext,
    fallbackAimYaw: number,
    dtSec = 1 / 60
  ): MobaSteeringResult {
    const hero = ctx.hero;
    // Downed raiders can still crawl to a ground destination, but cannot attack.
    if (!hero.active || hero.ko || (isDownedActor(hero) && this.orderKind !== 'move')) {
      this.reset();
    }

    if (this.orderKind === 'attack_target' || this.orderKind === 'attack_move') {
      const marching = this.orderKind === 'attack_move';
      const target = marching
        ? this.findNearestHostileInRange(ctx, this.targetActorId ?? this.attackMovePick, this.destination)
        : ctx.actors.find((a) => a.id === this.targetActorId && isLiveHostile(a, ctx) &&
            ctx.isVisible?.(a) !== false);
      this.attackMovePick = null;
      this.targetActorId = target?.id ?? null;
      if (target) {
        this.trackStuck(hero, dtSec, false);
        const dx = target.x - hero.x;
        const dz = target.z - hero.z;
        const dist = Math.hypot(dx, dz);
        const range = (hero.basicReach ?? getAutoAttackRange(ctx.heroClass)) + getActorTargetPadding(target);
        const ready = marching || (dist <= range && this.hasClearShot(ctx, target));
        const inv = ready || dist < 1e-4 ? 0 : 1 / dist;
        return {
          moveX: ready ? 0 : dx * inv,
          moveZ: ready ? 0 : dz * inv,
          aimYaw: yawToward(dx, dz, fallbackAimYaw),
          autoAttack: ready,
          lockedTargetId: target.id,
        };
      }
      if (!marching) this.stop();
    }

    if (this.orderKind === 'move' || this.orderKind === 'attack_move') {
      const dx = this.destination.x - hero.x;
      const dz = this.destination.z - hero.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.1 && !this.trackStuck(hero, dtSec, true)) {
        return {
          moveX: dx / dist,
          moveZ: dz / dist,
          aimYaw: yawToward(dx, dz, fallbackAimYaw),
          autoAttack: false,
          lockedTargetId: null,
        };
      }
      this.orderKind = 'none';
    }

    this.trackStuck(hero, dtSec, false);
    return {
      moveX: 0,
      moveZ: 0,
      aimYaw: fallbackAimYaw,
      autoAttack: false,
      lockedTargetId: null,
    };
  }
}
