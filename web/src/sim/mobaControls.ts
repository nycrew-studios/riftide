import type { ActorSnapshot, PlayerClassId } from './types';

export type ControlScheme = 'moba' | 'wasd';

export type MobaOrderKind = 'none' | 'move' | 'attack_target' | 'attack_move';

export interface MobaWorldContext {
  hero: ActorSnapshot;
  actors: readonly ActorSnapshot[];
  heroTeam: number;
  heroClass: PlayerClassId;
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
      return 2.35;
  }
}

export function isRangedClass(classId: PlayerClassId): boolean {
  return classId === 'z_archer' || classId === 'wizard';
}

/** Generous hurtbox padding so clicking large enemies attacks cleanly from their edge. */
export function getActorTargetPadding(actor: ActorSnapshot): number {
  if (actor.kind === 'bellwarden') return 0.78;
  if (actor.kind === 'remnant_bulwark') return 0.55;
  return 0.28;
}

/** Forgiving League-style cursor pick radius around enemy world position. */
export function getActorPickRadius(actor: ActorSnapshot): number {
  if (actor.kind === 'bellwarden') return 1.85;
  if (actor.kind === 'remnant_bulwark') return 1.45;
  return 1.2;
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
function isLiveHostile(actor: ActorSnapshot, heroId: number, heroTeam: number): boolean {
  return actor.id !== heroId && actor.active && !actor.ko && actor.team !== heroTeam;
}

/** Downed (crawling, bleeding out): hittable, but an automatic pick prefers anyone still standing. */
function isDownedActor(actor: ActorSnapshot): boolean {
  return !actor.ko && actor.hp <= 0;
}

/**
 * Pure League of Legends point-and-click order controller.
 * Translates right-click move/attack, hold-RMB steer, A-click / Shift+RMB attack-move,
 * S-stop, and interact walk-to orders into deterministic FrameInput steering vectors.
 */
export class MobaController {
  private orderKind: MobaOrderKind = 'none';
  private destX = 0;
  private destZ = 0;
  private targetActorId: number | null = null;
  private hoveredHostileId: number | null = null;
  private attackMoveArmed = false;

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
      return { x: this.destX, z: this.destZ };
    }
    return null;
  }

  getLockedTargetId(): number | null {
    return this.orderKind === 'attack_target' ? this.targetActorId : null;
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
    this.orderKind = 'none';
    this.targetActorId = null;
    this.hoveredHostileId = null;
    this.attackMoveArmed = false;
    this.stuckSec = 0;
    this.lastHeroX = Number.NaN;
    this.lastHeroZ = Number.NaN;
  }

  /** League `S` key: immediately stop moving and cancel active attack/chase orders. */
  stop(): void {
    this.orderKind = 'none';
    this.targetActorId = null;
    this.attackMoveArmed = false;
    this.stuckSec = 0;
  }

  /** Called when player casts a Q/W/E/R skill or dodges so old ground clicks don't drag them away. */
  onSkillOrDodge(): void {
    if (this.orderKind === 'move') {
      this.orderKind = 'none';
      this.stuckSec = 0;
    }
    this.attackMoveArmed = false;
  }

  pickHostileAt(
    worldX: number,
    worldZ: number,
    actors: readonly ActorSnapshot[],
    heroId: number,
    heroTeam: number
  ): ActorSnapshot | null {
    let best: ActorSnapshot | null = null;
    let bestD2 = Infinity;
    for (const a of actors) {
      if (!isLiveHostile(a, heroId, heroTeam)) continue;
      const dx = a.x - worldX;
      const dz = a.z - worldZ;
      const d2 = dx * dx + dz * dz;
      const r = getActorPickRadius(a);
      if (d2 <= r * r && d2 < bestD2) {
        best = a;
        bestD2 = d2;
      }
    }
    return best;
  }

  updateHover(worldX: number, worldZ: number, ctx: MobaWorldContext): number | null {
    const hostile = this.pickHostileAt(worldX, worldZ, ctx.actors, ctx.hero.id, ctx.heroTeam);
    this.hoveredHostileId = hostile ? hostile.id : null;
    return this.hoveredHostileId;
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
   * - Shift + RMB on Ground -> Attack-Move on Cursor (issueAttackOnCursor), as LMB
   * - RMB on Ground -> Walk to clicked ground point
   */
  issueRightClick(
    worldX: number,
    worldZ: number,
    ctx: MobaWorldContext,
    attackMoveModifier = false
  ): MobaClickPulse {
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    const hostile = this.pickHostileAt(worldX, worldZ, ctx.actors, ctx.hero.id, ctx.heroTeam);
    if (hostile) {
      this.orderKind = 'attack_target';
      this.targetActorId = hostile.id;
      return this.emitPulse('attack', hostile.x, hostile.z, hostile.id);
    }

    if (attackMoveModifier) {
      return this.issueAttackOnCursor(worldX, worldZ, ctx);
    }

    this.orderKind = 'move';
    this.targetActorId = null;
    this.destX = worldX;
    this.destZ = worldZ;
    return this.emitPulse('move', worldX, worldZ);
  }

  /** Continuous steering while holding RMB on ground (classic League right-drag move). */
  issueMoveDrag(worldX: number, worldZ: number): void {
    if (this.orderKind !== 'move' && this.orderKind !== 'none') return;
    this.orderKind = 'move';
    this.targetActorId = null;
    this.destX = worldX;
    this.destZ = worldZ;
    this.stuckSec = 0;
  }

  /**
   * League `A` key (Quick Attack Nearest):
   * Immediately locks onto and auto-attacks the nearest live hostile (preferring enemies
   * already in attack range with clear LOS, otherwise chasing the closest hostile).
   * If no hostile is alive, falls back to Attack-Move toward cursor if available.
   */
  issueAttackNearest(
    ctx: MobaWorldContext,
    fallbackCursor?: { x: number; z: number }
  ): MobaClickPulse | null {
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    // 1. Prefer nearest hostile already in auto-attack range with clear LOS (instant kite shot!)
    const inRange = this.findNearestHostileInRange(ctx);
    if (inRange) {
      this.orderKind = 'attack_target';
      this.targetActorId = inRange.id;
      return this.emitPulse('attack', inRange.x, inRange.z, inRange.id);
    }

    // 2. Otherwise lock onto the closest live hostile to the hero and chase into attack range
    let nearest: ActorSnapshot | null = null;
    let bestDist = Infinity;
    for (const a of ctx.actors) {
      if (!isLiveHostile(a, ctx.hero.id, ctx.heroTeam)) continue;
      const d = Math.hypot(a.x - ctx.hero.x, a.z - ctx.hero.z) + (isDownedActor(a) ? 1e6 : 0);
      if (d < bestDist) {
        nearest = a;
        bestDist = d;
      }
    }
    if (nearest) {
      this.orderKind = 'attack_target';
      this.targetActorId = nearest.id;
      return this.emitPulse('attack', nearest.x, nearest.z, nearest.id);
    }

    // 3. No live enemies: march in attack-move stance toward cursor if provided
    if (fallbackCursor) {
      this.orderKind = 'attack_move';
      this.targetActorId = null;
      this.destX = fallbackCursor.x;
      this.destZ = fallbackCursor.z;
      return this.emitPulse('attack_move', fallbackCursor.x, fallbackCursor.z);
    }
    return null;
  }

  /**
   * League Attack-Move on Cursor (plain LMB, A + LMB, and the A key at the cursor):
   * - an enemy under the cursor -> lock it and attack;
   * - else, of the enemies already in auto-attack range (with a clear shot), the one closest to the cursor, so a
   *   click picks the target you meant rather than whatever stands nearest the hero;
   * - else march toward the cursor in attack-move stance, attacking the first enemy that comes in range.
   */
  issueAttackOnCursor(worldX: number, worldZ: number, ctx: MobaWorldContext): MobaClickPulse {
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    const target =
      this.pickHostileAt(worldX, worldZ, ctx.actors, ctx.hero.id, ctx.heroTeam) ??
      this.findHostileInRangeNearest(ctx, worldX, worldZ);
    if (target) {
      this.orderKind = 'attack_target';
      this.targetActorId = target.id;
      return this.emitPulse('attack', target.x, target.z, target.id);
    }

    this.orderKind = 'attack_move';
    this.targetActorId = null;
    this.destX = worldX;
    this.destZ = worldZ;
    return this.emitPulse('attack_move', worldX, worldZ);
  }

  /** Confirmed Attack-Move command toward a world point. */
  issueAttackMove(worldX: number, worldZ: number, ctx: MobaWorldContext): MobaClickPulse {
    this.attackMoveArmed = false;
    this.stuckSec = 0;

    const hostile = this.pickHostileAt(worldX, worldZ, ctx.actors, ctx.hero.id, ctx.heroTeam);
    if (hostile) {
      this.orderKind = 'attack_target';
      this.targetActorId = hostile.id;
      return this.emitPulse('attack', hostile.x, hostile.z, hostile.id);
    }

    this.orderKind = 'attack_move';
    this.targetActorId = null;
    this.destX = worldX;
    this.destZ = worldZ;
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

  private findNearestHostileInRange(ctx: MobaWorldContext): ActorSnapshot | null {
    return this.findHostileInRangeNearest(ctx, ctx.hero.x, ctx.hero.z);
  }

  /** Of the live hostiles in auto-attack range with a clear shot, the one nearest (x, z). */
  private findHostileInRangeNearest(ctx: MobaWorldContext, x: number, z: number): ActorSnapshot | null {
    const baseRange = getAutoAttackRange(ctx.heroClass);
    let best: ActorSnapshot | null = null;
    let bestDist = Infinity;
    for (const a of ctx.actors) {
      if (!isLiveHostile(a, ctx.hero.id, ctx.heroTeam)) continue;
      const fromHero = Math.hypot(a.x - ctx.hero.x, a.z - ctx.hero.z);
      if (fromHero > baseRange + getActorTargetPadding(a)) continue;
      // a downed enemy only when nobody standing is in range (clicking it still picks it, via pickHostileAt)
      const dist = Math.hypot(a.x - x, a.z - z) + (isDownedActor(a) ? 1e6 : 0);
      if (dist < bestDist && this.hasClearShot(ctx, a)) {
        best = a;
        bestDist = dist;
      }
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
      if (!isBusy && moved < 0.015) {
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
    if (!hero.active || hero.ko) {
      this.stop();
      return {
        moveX: 0,
        moveZ: 0,
        aimYaw: fallbackAimYaw,
        autoAttack: false,
        lockedTargetId: null,
      };
    }

    if (this.orderKind === 'attack_target' && this.targetActorId != null) {
      const target = ctx.actors.find(
        (a) => a.id === this.targetActorId && isLiveHostile(a, hero.id, ctx.heroTeam)
      );
      if (!target) {
        this.orderKind = 'none';
        this.targetActorId = null;
        this.stuckSec = 0;
        return {
          moveX: 0,
          moveZ: 0,
          aimYaw: fallbackAimYaw,
          autoAttack: false,
          lockedTargetId: null,
        };
      }

      const dx = target.x - hero.x;
      const dz = target.z - hero.z;
      const dist = Math.hypot(dx, dz);
      const effectiveRange = getAutoAttackRange(ctx.heroClass) + getActorTargetPadding(target);
      const aimYaw = yawToward(dx, dz, fallbackAimYaw);

      if (dist <= effectiveRange && this.hasClearShot(ctx, target)) {
        this.trackStuck(hero, dtSec, false);
        return {
          moveX: 0,
          moveZ: 0,
          aimYaw,
          autoAttack: true,
          lockedTargetId: target.id,
        };
      }

      const inv = dist > 1e-4 ? 1 / dist : 0;
      this.trackStuck(hero, dtSec, true);
      return {
        moveX: dx * inv,
        moveZ: dz * inv,
        aimYaw,
        autoAttack: false,
        lockedTargetId: target.id,
      };
    }

    if (this.orderKind === 'attack_move') {
      const inRange = this.findNearestHostileInRange(ctx);
      if (inRange) {
        this.trackStuck(hero, dtSec, false);
        const dx = inRange.x - hero.x;
        const dz = inRange.z - hero.z;
        return {
          moveX: 0,
          moveZ: 0,
          aimYaw: yawToward(dx, dz, fallbackAimYaw),
          autoAttack: true,
          lockedTargetId: inRange.id,
        };
      }

      const dx = this.destX - hero.x;
      const dz = this.destZ - hero.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.35 || this.trackStuck(hero, dtSec, true)) {
        this.orderKind = 'none';
        this.stuckSec = 0;
        return {
          moveX: 0,
          moveZ: 0,
          aimYaw: fallbackAimYaw,
          autoAttack: false,
          lockedTargetId: null,
        };
      }
      const inv = 1 / dist;
      return {
        moveX: dx * inv,
        moveZ: dz * inv,
        aimYaw: yawToward(dx, dz, fallbackAimYaw),
        autoAttack: false,
        lockedTargetId: null,
      };
    }

    if (this.orderKind === 'move') {
      const dx = this.destX - hero.x;
      const dz = this.destZ - hero.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.35 || this.trackStuck(hero, dtSec, true)) {
        this.orderKind = 'none';
        this.stuckSec = 0;
        return {
          moveX: 0,
          moveZ: 0,
          aimYaw: fallbackAimYaw,
          autoAttack: false,
          lockedTargetId: null,
        };
      }
      const inv = 1 / dist;
      return {
        moveX: dx * inv,
        moveZ: dz * inv,
        aimYaw: yawToward(dx, dz, fallbackAimYaw),
        autoAttack: false,
        lockedTargetId: null,
      };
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
