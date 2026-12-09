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
  dst.wakeState = src.wakeState;
  dst.walkSpeed = src.walkSpeed;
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
