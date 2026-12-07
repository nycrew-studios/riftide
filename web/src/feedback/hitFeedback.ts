import * as THREE from 'three';
import type {
  ActorSnapshot,
  DebugShape,
  HazardSnapshot,
  ProjectileSnapshot,
} from '../sim/types';

const MAX_RIBBONS = 8;
const RIBBON_SEGS = 12;
const RIBBON_VERTS_PER = RIBBON_SEGS * 6; // 2 tris per quad

const MAX_TELEGRAPHS = 8;
const TELEGRAPH_SEGS = 14;
const TELEGRAPH_VERTS_PER = TELEGRAPH_SEGS * 12; // base wedge (6) + growing fill wedge (6)

const MAX_SPARKS = 160;
const MAX_PROJS = 48;
const MAX_RINGS = 36;

interface SlashRibbon {
  active: boolean;
  cx: number;
  y: number;
  cz: number;
  fx: number;
  fz: number;
  inner: number;
  outer: number;
  angleFromDeg: number;
  angleToDeg: number;
  age: number;
  life: number;
  color: THREE.Color;
}

interface TelegraphWedge {
  cx: number;
  cz: number;
  fx: number;
  fz: number;
  inner: number;
  outer: number;
  angleFromDeg: number;
  angleToDeg: number;
  progress: number; // 0..1 windup fill
}

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
  color: THREE.Color;
}

interface GroundRing {
  active: boolean;
  x: number;
  z: number;
  r0: number;
  r1: number;
  age: number;
  life: number;
  color: THREE.Color;
}

function normalizeXZ(x: number, z: number, fallbackX = 0, fallbackZ = 1): [number, number] {
  const len = Math.hypot(x, z);
  if (len > 1e-4) return [x / len, z / len];
  const flen = Math.hypot(fallbackX, fallbackZ);
  return flen > 1e-4 ? [fallbackX / flen, fallbackZ / flen] : [0, 1];
}

/**
 * 6-layer hit feedback & combat VFX system (<= 5 draw calls total at peak combat):
 * 1) Hitbox-exact 3D Slash Ribbons from combat_core DebugShape Arcs (1 DC)
 * 2) Enemy Windup Ground Telegraphs (1 DC)
 * 3) Directional Micro Camera Kick along strike vector (0 DC)
 * 4) Pooled Hit Sparks & Gear-Swap Bursts (1 DC)
 * 5) Pooled Projectiles (arrows, firebolts, arcane orbs) (1 DC)
 * 6) Pooled Ground AoE Hazard Rings, Shockwaves & Occluded Sound Ripples (1 DC)
 */
export class HitFeedbackSystem {
  public readonly group = new THREE.Group();

  // 1. Slash Ribbons (batched dynamic geometry = 1 DC)
  private readonly ribbons: SlashRibbon[] = [];
  private readonly slashPositions = new Float32Array(MAX_RIBBONS * RIBBON_VERTS_PER * 3);
  private readonly slashColors = new Float32Array(MAX_RIBBONS * RIBBON_VERTS_PER * 3);
  private readonly slashGeo = new THREE.BufferGeometry();
  private readonly slashMesh: THREE.Mesh;
  private readonly seenSwingKey = new Map<number, string>();

  // 2. Enemy Windup Telegraphs (batched dynamic geometry = 1 DC)
  private readonly telegraphs: TelegraphWedge[] = [];
  private readonly telePositions = new Float32Array(MAX_TELEGRAPHS * TELEGRAPH_VERTS_PER * 3);
  private readonly teleColors = new Float32Array(MAX_TELEGRAPHS * TELEGRAPH_VERTS_PER * 3);
  private readonly teleGeo = new THREE.BufferGeometry();
  private readonly teleMesh: THREE.Mesh;

  // 3. Directional Micro Camera Kick (critically damped along strike vector)
  private kickX = 0;
  private kickZ = 0;
  private kickVx = 0;
  private kickVz = 0;

  // 4. Sparks (1 InstancedMesh = 1 DC)
  private readonly sparks: SparkParticle[] = [];
  private readonly sparkMesh: THREE.InstancedMesh;
  private sparkCursor = 0;

  // 5. Projectiles (1 InstancedMesh = 1 DC)
  private readonly projMesh: THREE.InstancedMesh;

  // 6. Ground Rings / Hazards / Sound Ripples (1 InstancedMesh = 1 DC)
  private readonly rings: GroundRing[] = [];
  private readonly ringMesh: THREE.InstancedMesh;
  private ringCursor = 0;
  private activeHazardRings: Array<{ x: number; z: number; r: number; col: THREE.Color }> = [];

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScl = new THREE.Vector3();
  private readonly tmpCol = new THREE.Color();
  private readonly flatQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI * 0.5, 0, 0));

  constructor(parent?: THREE.Object3D) {
    this.group.name = 'HitFeedbackSystem';

    // 1. Slash Ribbons mesh
    for (let i = 0; i < MAX_RIBBONS; i++) {
      this.ribbons.push({
        active: false,
        cx: 0, y: 1.1, cz: 0,
        fx: 0, fz: 1,
        inner: 0.3, outer: 2.2,
        angleFromDeg: -60, angleToDeg: 60,
        age: 0, life: 0.16,
        color: new THREE.Color('#ffd470'),
      });
    }
    const sPosAttr = new THREE.BufferAttribute(this.slashPositions, 3);
    sPosAttr.setUsage(THREE.DynamicDrawUsage);
    const sColAttr = new THREE.BufferAttribute(this.slashColors, 3);
    sColAttr.setUsage(THREE.DynamicDrawUsage);
    this.slashGeo.setAttribute('position', sPosAttr);
    this.slashGeo.setAttribute('color', sColAttr);
    this.slashGeo.setDrawRange(0, 0);

    const slashMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.slashMesh = new THREE.Mesh(this.slashGeo, slashMat);
    this.slashMesh.frustumCulled = false;
    this.slashMesh.visible = false;
    this.slashMesh.renderOrder = 6;
    this.group.add(this.slashMesh);

    // 2. Enemy Windup Telegraphs mesh
    const tPosAttr = new THREE.BufferAttribute(this.telePositions, 3);
    tPosAttr.setUsage(THREE.DynamicDrawUsage);
    const tColAttr = new THREE.BufferAttribute(this.teleColors, 3);
    tColAttr.setUsage(THREE.DynamicDrawUsage);
    this.teleGeo.setAttribute('position', tPosAttr);
    this.teleGeo.setAttribute('color', tColAttr);
    this.teleGeo.setDrawRange(0, 0);

    const teleMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.teleMesh = new THREE.Mesh(this.teleGeo, teleMat);
    this.teleMesh.frustumCulled = false;
    this.teleMesh.visible = false;
    this.teleMesh.renderOrder = 3;
    this.group.add(this.teleMesh);

    // 4. Sparks InstancedMesh
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks.push({
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        age: 0, life: 0.25,
        scale: 0.14,
        color: new THREE.Color('#ffcf55'),
      });
    }
    const sparkGeo = new THREE.OctahedronGeometry(0.11, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;
    this.sparkMesh.visible = false;
    this.sparkMesh.renderOrder = 7;
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setColorAt(i, this.tmpCol.set('#ffffff'));
    }
    this.group.add(this.sparkMesh);

    // 5. Projectiles InstancedMesh (elongated bolt pointing along +Z)
    const projGeo = new THREE.ConeGeometry(0.11, 0.78, 5);
    projGeo.rotateX(Math.PI * 0.5);
    const projMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });
    this.projMesh = new THREE.InstancedMesh(projGeo, projMat, MAX_PROJS);
    this.projMesh.frustumCulled = false;
    this.projMesh.count = 0;
    this.projMesh.visible = false;
    this.projMesh.renderOrder = 6;
    for (let i = 0; i < MAX_PROJS; i++) {
      this.projMesh.setColorAt(i, this.tmpCol.set('#ffaa44'));
    }
    this.group.add(this.projMesh);

    // 6. Ground Rings / Hazards / Sound Ripples InstancedMesh
    for (let i = 0; i < MAX_RINGS; i++) {
      this.rings.push({
        active: false,
        x: 0, z: 0,
        r0: 0.3, r1: 1.5,
        age: 0, life: 0.4,
        color: new THREE.Color('#e63946'),
      });
    }
    const ringGeo = new THREE.RingGeometry(0.76, 1.0, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, MAX_RINGS);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.count = 0;
    this.ringMesh.visible = false;
    this.ringMesh.renderOrder = 4;
    for (let i = 0; i < MAX_RINGS; i++) {
      this.ringMesh.setColorAt(i, this.tmpCol.set('#ff4a4a'));
    }
    this.group.add(this.ringMesh);

    if (parent) {
      parent.add(this.group);
    }
  }

  /**
   * Layer 1: Spawn a hitbox-exact 3D slash ribbon directly from a combat_core Arc DebugShape.
   */
  public spawnSlashRibbon(
    shape: DebugShape,
    colorHex = '#ffdf88',
    life = 0.17,
    faceX?: number,
    faceZ?: number
  ): void {
    if (shape.kind !== 2) return;

    let slot = this.ribbons.find((r) => !r.active);
    if (!slot) {
      // Recycle oldest ribbon
      slot = this.ribbons.reduce((a, b) => (a.age > b.age ? a : b));
    }

    const [fx, fz] = normalizeXZ(faceX ?? 0, faceZ ?? -1, 0, -1);
    const midY = shape.by > shape.ay ? (shape.ay + shape.by) * 0.5 : Math.max(0.85, shape.ay + 0.55);

    slot.active = true;
    slot.cx = shape.ax;
    slot.y = midY;
    slot.cz = shape.az;
    slot.fx = fx;
    slot.fz = fz;
    slot.inner = Math.max(0.18, shape.inner);
    slot.outer = Math.max(slot.inner + 0.35, shape.radius);
    slot.angleFromDeg = shape.angleFrom;
    slot.angleToDeg = shape.angleTo;
    slot.age = 0;
    slot.life = life;
    slot.color.set(colorHex);
  }

  /**
   * Automatically spawns hitbox-exact slash ribbons for active melee Arc shapes
   * and populates enemy windup telegraphs from actors & shapes.
   */
  public syncCombatShapes(shapes: DebugShape[], actors: ActorSnapshot[]): void {
    const actorMap = new Map<number, ActorSnapshot>();
    for (const a of actors) {
      if (a.active) actorMap.set(a.id, a);
    }

    // Track enemy telegraphs for this frame
    this.telegraphs.length = 0;
    const telegraphedActors = new Set<number>();

    for (const s of shapes) {
      if (s.isHurtbox || s.kind !== 2) continue;
      const actor = actorMap.get(s.actorId);
      if (!actor || actor.ko) continue;

      if (s.active) {
        // Deduplicate so each move swing spawns a crisp ribbon on first active tick
        const swingKey = `${actor.moveId}:${Math.floor(actor.moveFrame / 8)}`;
        if (this.seenSwingKey.get(actor.id) !== swingKey) {
          this.seenSwingKey.set(actor.id, swingKey);
          const isPlayer = actor.team === 1;
          const isHeavy =
            actor.moveName.includes('light_3') ||
            actor.moveName.includes('guard_break') ||
            actor.moveName.includes('spin') ||
            actor.moveName.includes('heavy') ||
            actor.moveName.includes('bell_');
          const col = isPlayer
            ? isHeavy
              ? '#ffd257'
              : '#c9a6ff'
            : '#ff5238';
          this.spawnSlashRibbon(s, col, isHeavy ? 0.22 : 0.16, actor.faceX, actor.faceZ);
        }
      } else if (actor.team !== 1 && actor.moveActiveStart > 0 && actor.moveFrame < actor.moveActiveStart) {
        // Enemy windup ground telegraph from exact combat_core arc!
        if (this.telegraphs.length < MAX_TELEGRAPHS) {
          const [fx, fz] = normalizeXZ(actor.faceX, actor.faceZ, 0, -1);
          this.telegraphs.push({
            cx: s.ax,
            cz: s.az,
            fx,
            fz,
            inner: Math.max(0.05, s.inner),
            outer: Math.max(0.6, s.radius),
            angleFromDeg: s.angleFrom,
            angleToDeg: s.angleTo,
            progress: Math.max(0, Math.min(1, actor.moveFrame / Math.max(1, actor.moveActiveStart))),
          });
          telegraphedActors.add(actor.id);
        }
      }
    }

    // Fallback enemy windup telegraph if shapes didn't include inactive windup arcs
    for (const a of actors) {
      if (!a.active || a.ko || a.team === 1) continue;
      if (telegraphedActors.has(a.id)) continue;
      if (a.moveName && a.moveActiveStart > 4 && a.moveFrame < a.moveActiveStart) {
        if (this.telegraphs.length >= MAX_TELEGRAPHS) break;
        const m = a.moveName.toLowerCase();
        const isBoss = m.includes('bell_') || a.kind.toLowerCase().includes('bellwarden');
        const isSweep = m.includes('sweep') || m.includes('cleave');
        const outer = isBoss ? 3.2 : m.includes('bulwark') ? 2.5 : 2.0;
        const halfDeg = isSweep ? 85 : isBoss ? 48 : 38;
        const [fx, fz] = normalizeXZ(a.faceX, a.faceZ, 0, 1);
        this.telegraphs.push({
          cx: a.x,
          cz: a.z,
          fx,
          fz,
          inner: 0.15,
          outer,
          angleFromDeg: -halfDeg,
          angleToDeg: halfDeg,
          progress: Math.max(0, Math.min(1, a.moveFrame / Math.max(1, a.moveActiveStart))),
        });
      }
      if (!a.moveName) {
        this.seenSwingKey.delete(a.id);
      }
    }
  }

  /**
   * Layer 3: Directional micro camera kick along the strike vector (no random noisy shake!).
   */
  public triggerCameraKick(dirX: number, dirZ: number, strength = 0.22): void {
    const [nx, nz] = normalizeXZ(dirX, dirZ, 0, -1);
    const impulse = Math.min(0.45, Math.max(0.04, strength));
    this.kickVx += nx * impulse * 18;
    this.kickVz += nz * impulse * 18;
  }

  public getCameraKickOffset(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.kickX, 0, this.kickZ);
  }

  /**
   * Layer 4: Hit sparks along strike normal/contact point.
   */
  public spawnHitSparks(
    x: number,
    y: number,
    z: number,
    dirX = 0,
    dirZ = 1,
    colorHex = '#ffcf55',
    count = 12,
    speed = 5.2
  ): void {
    const [nx, nz] = normalizeXZ(dirX, dirZ, 0, 1);
    for (let i = 0; i < count; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

      const spread = (Math.random() - 0.5) * 1.9;
      const cs = Math.cos(spread);
      const sn = Math.sin(spread);
      const vxDir = nx * cs - nz * sn;
      const vzDir = nx * sn + nz * cs;
      const spd = speed * (0.45 + Math.random() * 0.85);

      p.active = true;
      p.x = x;
      p.y = y + (Math.random() - 0.5) * 0.25;
      p.z = z;
      p.vx = vxDir * spd;
      p.vy = 1.6 + Math.random() * 3.4;
      p.vz = vzDir * spd;
      p.age = 0;
      p.life = 0.16 + Math.random() * 0.18;
      p.scale = 0.65 + Math.random() * 0.85;
      p.color.set(colorHex);
    }
  }

  public spawnGearSwapBurst(x: number, y: number, z: number, colorHex = '#64f2ff'): void {
    for (let i = 0; i < 16; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const a = (i / 16) * Math.PI * 2;
      const spd = 2.4 + Math.random() * 1.6;
      p.active = true;
      p.x = x + Math.cos(a) * 0.35;
      p.y = y;
      p.z = z + Math.sin(a) * 0.35;
      p.vx = Math.cos(a) * spd;
      p.vy = 2.6 + Math.random() * 1.8;
      p.vz = Math.sin(a) * spd;
      p.age = 0;
      p.life = 0.38 + Math.random() * 0.16;
      p.scale = 0.9 + Math.random() * 0.5;
      p.color.set(colorHex);
    }
    this.spawnShockwaveRing(x, z, 1.4, colorHex, 0.34);
  }

  /**
   * Layer 5: Sync active projectiles (arrows, firebolts, magic bolts) from sim snapshot.
   */
  public syncProjectiles(projectiles: ProjectileSnapshot[]): void {
    let count = 0;
    for (const p of projectiles) {
      if (count >= MAX_PROJS) break;
      const yaw = Math.atan2(p.vx, p.vz);
      this.tmpPos.set(p.x, Math.max(0.65, p.y), p.z);
      this.tmpEuler.set(0, yaw, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);

      const isFire = p.kind === 1 || p.radius > 0.22;
      const isEnemy = p.team !== 1;
      const s = isFire ? 1.55 : 1.05;
      this.tmpScl.set(s * 0.85, s * 0.85, isFire ? 1.35 : 1.45);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScl);
      this.projMesh.setMatrixAt(count, this.tmpMat);

      if (isEnemy) {
        this.tmpCol.set('#ff4d36');
      } else if (isFire) {
        this.tmpCol.set('#ff9933');
      } else {
        this.tmpCol.set('#6bffb8');
      }
      this.projMesh.setColorAt(count, this.tmpCol);
      count++;
    }

    this.projMesh.count = count;
    this.projMesh.visible = count > 0;
    if (count > 0) {
      this.projMesh.instanceMatrix.needsUpdate = true;
      if (this.projMesh.instanceColor) this.projMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Layer 6a: Sync ground AoE hazard rings (e.g. wz_meteor, wz_nova, flame_pillar, bell_slam).
   */
  public syncHazards(hazards: HazardSnapshot[]): void {
    this.activeHazardRings.length = 0;
    for (const h of hazards) {
      if (!h.active) continue;
      const isPlayer = h.team === 1;
      const col = new THREE.Color(isPlayer ? '#ffaa38' : '#ff3d24');
      // Outer boundary ring
      this.activeHazardRings.push({ x: h.x, z: h.z, r: Math.max(0.4, h.radius), col });
      // Shrinking / expanding fuse ring inside
      const fuseR = Math.max(0.18, h.radius * Math.max(0.12, 1 - h.progress));
      const innerCol = new THREE.Color(isPlayer ? '#ffe28a' : '#ff7b47');
      this.activeHazardRings.push({ x: h.x, z: h.z, r: fuseR, col: innerCol });
    }
  }

  /**
   * Layer 6b: Expanding crimson floor ring for occluded enemies moving/attacking behind walls!
   */
  public spawnSoundRipple(x: number, z: number, colorHex = '#e63946'): void {
    this.spawnShockwaveRing(x, z, 2.15, colorHex, 0.55, 0.22);
  }

  public spawnShockwaveRing(
    x: number,
    z: number,
    maxRadius = 1.6,
    colorHex = '#ffba49',
    life = 0.28,
    startRadius = 0.25
  ): void {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % MAX_RINGS;
    r.active = true;
    r.x = x;
    r.z = z;
    r.r0 = startRadius;
    r.r1 = maxRadius;
    r.age = 0;
    r.life = life;
    r.color.set(colorHex);
  }

  private writeArcSector(
    posArr: Float32Array,
    colArr: Float32Array,
    vertOffset: number,
    cx: number,
    y: number,
    cz: number,
    fx: number,
    fz: number,
    inner: number,
    outer: number,
    angleFromDeg: number,
    angleToDeg: number,
    segs: number,
    cInner: THREE.Color,
    cOuter: THREE.Color
  ): number {
    // combat_core convention: right = (-fz, fx), angle positive from forward toward right
    const rx = -fz;
    const rz = fx;
    const a0 = (angleFromDeg * Math.PI) / 180;
    const a1 = (angleToDeg * Math.PI) / 180;
    let v = vertOffset;

    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const ang0 = a0 + (a1 - a0) * t0;
      const ang1 = a0 + (a1 - a0) * t1;

      const d0x = fx * Math.cos(ang0) + rx * Math.sin(ang0);
      const d0z = fz * Math.cos(ang0) + rz * Math.sin(ang0);
      const d1x = fx * Math.cos(ang1) + rx * Math.sin(ang1);
      const d1z = fz * Math.cos(ang1) + rz * Math.sin(ang1);

      const i0x = cx + d0x * inner;
      const i0z = cz + d0z * inner;
      const o0x = cx + d0x * outer;
      const o0z = cz + d0z * outer;
      const i1x = cx + d1x * inner;
      const i1z = cz + d1z * inner;
      const o1x = cx + d1x * outer;
      const o1z = cz + d1z * outer;

      // Tail-to-head intensity taper along the sweep
      const fade0 = 0.35 + 0.65 * Math.sin(t0 * Math.PI);
      const fade1 = 0.35 + 0.65 * Math.sin(t1 * Math.PI);

      // Tri 1: i0, o0, o1
      this.putVert(posArr, colArr, v++, i0x, y, i0z, cInner.r * fade0, cInner.g * fade0, cInner.b * fade0);
      this.putVert(posArr, colArr, v++, o0x, y, o0z, cOuter.r * fade0, cOuter.g * fade0, cOuter.b * fade0);
      this.putVert(posArr, colArr, v++, o1x, y, o1z, cOuter.r * fade1, cOuter.g * fade1, cOuter.b * fade1);

      // Tri 2: i0, o1, i1
      this.putVert(posArr, colArr, v++, i0x, y, i0z, cInner.r * fade0, cInner.g * fade0, cInner.b * fade0);
      this.putVert(posArr, colArr, v++, o1x, y, o1z, cOuter.r * fade1, cOuter.g * fade1, cOuter.b * fade1);
      this.putVert(posArr, colArr, v++, i1x, y, i1z, cInner.r * fade1, cInner.g * fade1, cInner.b * fade1);
    }

    return v;
  }

  private putVert(
    posArr: Float32Array,
    colArr: Float32Array,
    idx: number,
    x: number,
    y: number,
    z: number,
    r: number,
    g: number,
    b: number
  ): void {
    const o = idx * 3;
    posArr[o] = x;
    posArr[o + 1] = y;
    posArr[o + 2] = z;
    colArr[o] = r;
    colArr[o + 1] = g;
    colArr[o + 2] = b;
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, Math.max(0, dt));

    // Update directional micro camera kick spring (critically damped, stiff return)
    const stiffness = 210;
    const damping = 26;
    const ax = -stiffness * this.kickX - damping * this.kickVx;
    const az = -stiffness * this.kickZ - damping * this.kickVz;
    this.kickVx += ax * clampedDt;
    this.kickVz += az * clampedDt;
    this.kickX += this.kickVx * clampedDt;
    this.kickZ += this.kickVz * clampedDt;
    if (Math.hypot(this.kickX, this.kickZ) < 0.0005 && Math.hypot(this.kickVx, this.kickVz) < 0.002) {
      this.kickX = 0;
      this.kickZ = 0;
      this.kickVx = 0;
      this.kickVz = 0;
    }

    // 1. Update Slash Ribbons
    let slashVerts = 0;
    const cInner = new THREE.Color();
    const cOuter = new THREE.Color();
    for (const r of this.ribbons) {
      if (!r.active) continue;
      r.age += clampedDt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }
      const alpha = Math.pow(1 - r.age / r.life, 1.3);
      cInner.copy(r.color).multiplyScalar(alpha * 0.28);
      cOuter.copy(r.color).multiplyScalar(alpha * 1.15);
      slashVerts = this.writeArcSector(
        this.slashPositions,
        this.slashColors,
        slashVerts,
        r.cx,
        r.y,
        r.cz,
        r.fx,
        r.fz,
        r.inner,
        r.outer,
        r.angleFromDeg,
        r.angleToDeg,
        RIBBON_SEGS,
        cInner,
        cOuter
      );
    }
    this.slashGeo.setDrawRange(0, slashVerts);
    this.slashMesh.visible = slashVerts > 0;
    if (slashVerts > 0) {
      (this.slashGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.slashGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }

    // 2. Update Enemy Windup Telegraphs
    let teleVerts = 0;
    const teleBaseCol = new THREE.Color('#8f1a10');
    const teleEdgeCol = new THREE.Color('#e63a19');
    const teleFillCol = new THREE.Color('#ff5424');
    for (const t of this.telegraphs) {
      // Base outer area
      teleVerts = this.writeArcSector(
        this.telePositions,
        this.teleColors,
        teleVerts,
        t.cx,
        0.04,
        t.cz,
        t.fx,
        t.fz,
        t.inner,
        t.outer,
        t.angleFromDeg,
        t.angleToDeg,
        TELEGRAPH_SEGS,
        teleBaseCol,
        teleEdgeCol
      );
      // Growing windup fill area
      const fillOuter = t.inner + (t.outer - t.inner) * Math.max(0.08, t.progress);
      teleVerts = this.writeArcSector(
        this.telePositions,
        this.teleColors,
        teleVerts,
        t.cx,
        0.055,
        t.cz,
        t.fx,
        t.fz,
        t.inner,
        fillOuter,
        t.angleFromDeg,
        t.angleToDeg,
        TELEGRAPH_SEGS,
        teleEdgeCol,
        teleFillCol
      );
    }
    this.teleGeo.setDrawRange(0, teleVerts);
    this.teleMesh.visible = teleVerts > 0;
    if (teleVerts > 0) {
      (this.teleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.teleGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }

    // 4. Update Sparks
    let sparkCount = 0;
    for (const p of this.sparks) {
      if (!p.active) continue;
      p.age += clampedDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      p.vy -= 12.5 * clampedDt;
      p.x += p.vx * clampedDt;
      p.y = Math.max(0.04, p.y + p.vy * clampedDt);
      p.z += p.vz * clampedDt;

      const s = p.scale * (1 - p.age / p.life);
      this.tmpPos.set(p.x, p.y, p.z);
      this.tmpScl.set(s, s, s * 1.6);
      this.tmpEuler.set(p.age * 9, p.age * 11, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScl);
      this.sparkMesh.setMatrixAt(sparkCount, this.tmpMat);
      this.sparkMesh.setColorAt(sparkCount, p.color);
      sparkCount++;
    }
    this.sparkMesh.count = sparkCount;
    this.sparkMesh.visible = sparkCount > 0;
    if (sparkCount > 0) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 6. Update Ground Rings (transient shockwaves & sound ripples + persistent hazards)
    let ringCount = 0;
    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += clampedDt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }
      if (ringCount >= MAX_RINGS) continue;
      const u = r.age / r.life;
      const ease = 1 - (1 - u) * (1 - u);
      const rad = r.r0 + (r.r1 - r.r0) * ease;
      const fade = 1 - u;

      this.tmpPos.set(r.x, 0.05, r.z);
      this.tmpScl.set(rad, rad, 1);
      this.tmpMat.compose(this.tmpPos, this.flatQuat, this.tmpScl);
      this.ringMesh.setMatrixAt(ringCount, this.tmpMat);
      this.tmpCol.copy(r.color).multiplyScalar(fade);
      this.ringMesh.setColorAt(ringCount, this.tmpCol);
      ringCount++;
    }

    for (const h of this.activeHazardRings) {
      if (ringCount >= MAX_RINGS) break;
      this.tmpPos.set(h.x, 0.055, h.z);
      this.tmpScl.set(h.r, h.r, 1);
      this.tmpMat.compose(this.tmpPos, this.flatQuat, this.tmpScl);
      this.ringMesh.setMatrixAt(ringCount, this.tmpMat);
      this.ringMesh.setColorAt(ringCount, h.col);
      ringCount++;
    }

    this.ringMesh.count = ringCount;
    this.ringMesh.visible = ringCount > 0;
    if (ringCount > 0) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    }
  }

  public getDrawCallCount(): number {
    let dc = 0;
    if (this.slashMesh.visible) dc++;
    if (this.teleMesh.visible) dc++;
    if (this.sparkMesh.visible) dc++;
    if (this.projMesh.visible) dc++;
    if (this.ringMesh.visible) dc++;
    return dc;
  }

  public dispose(): void {
    this.slashGeo.dispose();
    (this.slashMesh.material as THREE.Material).dispose();
    this.teleGeo.dispose();
    (this.teleMesh.material as THREE.Material).dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.projMesh.geometry.dispose();
    (this.projMesh.material as THREE.Material).dispose();
    this.ringMesh.geometry.dispose();
    (this.ringMesh.material as THREE.Material).dispose();
  }
}
