import type { ActorSnapshot } from './types';

interface PrevTransform {
  x: number;
  y: number;
  z: number;
  faceX: number;
  faceZ: number;
}

const SNAP_DIST_SQ = 6.25; // 2.5m^2 teleport snap threshold

function copyActorSnapshot(dst: ActorSnapshot, src: ActorSnapshot): void {
  dst.id = src.id;
  dst.kindId = src.kindId;
  dst.kind = src.kind;
  dst.active = src.active;
  dst.team = src.team;
  dst.hp = src.hp;
  dst.maxHp = src.maxHp;
  dst.ko = src.ko;
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.faceX = src.faceX;
  dst.faceZ = src.faceZ;
  dst.moveId = src.moveId;
  dst.moveName = src.moveName;
  dst.moveFrame = src.moveFrame;
  dst.moveDuration = src.moveDuration;
  dst.moveActiveStart = src.moveActiveStart;
  dst.moveActiveEnd = src.moveActiveEnd;
  dst.heldMask = src.heldMask;
  dst.stamina = src.stamina;
  dst.mana = src.mana;
  dst.reactPhase = src.reactPhase;
  dst.reactFrame = src.reactFrame;
  dst.reactionTicksLeft = src.reactionTicksLeft;
  dst.wakeState = src.wakeState;
  dst.walkSpeed = src.walkSpeed;
  dst.weaponRarity = src.weaponRarity;
  dst.gearRarityMax = src.gearRarityMax;
  dst.regenHp = src.regenHp;
  dst.regenTicks = src.regenTicks;
  dst.hurtRadius = src.hurtRadius;
  dst.hurtHeight = src.hurtHeight;
  dst.basicReach = src.basicReach;
  dst.basicRecovery = src.basicRecovery;
  dst.basicInterval = src.basicInterval;
  dst.basicWindupLeft = src.basicWindupLeft;
}

/**
 * Zero-allocation actor snapshot pool for smooth 60 Hz sim -> 120/144 Hz display interpolation.
 */
export class ActorInterpolator {
  private readonly prevPos = new Map<number, PrevTransform>();
  private readonly pool: ActorSnapshot[] = [];
  private readonly output: ActorSnapshot[] = [];

  capture(actors: readonly ActorSnapshot[]): void {
    this.prevPos.clear();
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      this.prevPos.set(a.id, { x: a.x, y: a.y, z: a.z, faceX: a.faceX, faceZ: a.faceZ });
    }
  }

  /**
   * A rollback correction c = old(T) - new(T) is drawn by the actor view as an offset on top of the interpolated
   * position. The stored previous transform is old(T), so without this the first frame lands at 2*old - new: the
   * whole error again, in the wrong direction (desync review C7). Moving the previous transform to new(T) makes
   * frame 0 draw exactly old(T), then both the lerp and the offset carry it to new(T+1).
   */
  shiftPrevious(
    corrections: ReadonlyArray<{ actor: number; dx: number; dy: number; dz: number; dyaw: number }>
  ): void {
    for (const c of corrections) {
      const prev = this.prevPos.get(c.actor);
      if (!prev) continue;
      prev.x -= c.dx;
      prev.y -= c.dy;
      prev.z -= c.dz;
      if (c.dyaw !== 0) {
        const yaw = Math.atan2(prev.faceX, prev.faceZ) - c.dyaw;
        prev.faceX = Math.sin(yaw);
        prev.faceZ = Math.cos(yaw);
      }
    }
  }

  interpolate(actors: readonly ActorSnapshot[], interpAlpha: number): ActorSnapshot[] {
    const aClamp = Math.max(0, Math.min(1, interpAlpha));
    this.output.length = actors.length;

    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      let slot = this.pool[i];
      if (!slot) {
        slot = { ...a };
        this.pool[i] = slot;
      } else {
        copyActorSnapshot(slot, a);
      }

      if (aClamp < 0.999) {
        const prev = this.prevPos.get(a.id);
        if (prev) {
          const dx = a.x - prev.x;
          const dz = a.z - prev.z;
          if (dx * dx + dz * dz <= SNAP_DIST_SQ) {
            const fx = prev.faceX + (a.faceX - prev.faceX) * aClamp;
            const fz = prev.faceZ + (a.faceZ - prev.faceZ) * aClamp;
            const flen = Math.hypot(fx, fz);
            slot.x = prev.x + dx * aClamp;
            slot.y = prev.y + (a.y - prev.y) * aClamp;
            slot.z = prev.z + dz * aClamp;
            slot.faceX = flen > 1e-4 ? fx / flen : a.faceX;
            slot.faceZ = flen > 1e-4 ? fz / flen : a.faceZ;
          }
        }
      }
      this.output[i] = slot;
    }

    return this.output;
  }
}
