import * as THREE from 'three';
import type {
  ActorSnapshot,
  DebugShape,
  HazardSnapshot,
  ProjectileSnapshot,
} from '../sim/types';

const MAX_RIBBONS = 8;
const RIBBON_SEGS = 14;
const RIBBON_VERTS_PER = RIBBON_SEGS * 12; // 2 radial bands (body + hot outer rim) * 6 verts

const MAX_TELEGRAPHS = 8;
const TELEGRAPH_SEGS = 14;
const TELEGRAPH_VERTS_PER = TELEGRAPH_SEGS * 12; // base wedge (6) + growing fill wedge (6)

const MAX_SPARKS = 160;
const MAX_PROJS = 48;
const MAX_RINGS = 36;
const MAX_IMPACT_STARS = 16;

export type ImpactTier = 'light' | 'heavy' | 'break' | 'blocked';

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
  rimColor: THREE.Color;
}

interface ImpactStar {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  age: number;
  life: number;
  baseScale: number;
  tailColor: THREE.Color;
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
  y: number;
  z: number;
  r0: number;
  r1: number;
  age: number;
  life: number;
  color: THREE.Color;
}

function buildImpactStarGeo(): THREE.BufferGeometry {
  // 2 crossed diamond-star planes (XZ horizontal + 45deg camera-tilted) for sharp 4-point Hades flash
  const verts: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    verts.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };
  const pushDiamond = (halfW: number, halfL: number, tiltRad: number) => {
    const cs = Math.cos(tiltRad);
    const sn = Math.sin(tiltRad);
    const rotY = (y: number, z: number): [number, number] => [y * cs - z * sn, y * sn + z * cs];
    const [p0y, p0z] = rotY(0, halfL);
    const [p2y, p2z] = rotY(0, -halfL);
    // 2 triangles forming a razor diamond in XZ tilted around X
    pushTri(0, p0y, p0z, halfW, 0, 0, 0, p2y, p2z);
    pushTri(0, p0y, p0z, 0, p2y, p2z, -halfW, 0, 0);
  };
  const pushCrossDiamond = (halfW: number, halfL: number, tiltRad: number) => {
    const cs = Math.cos(tiltRad);
    const sn = Math.sin(tiltRad);
    const rotY = (y: number, z: number): [number, number] => [y * cs - z * sn, y * sn + z * cs];
    const [p1y, p1z] = rotY(0, halfW);
    const [p3y, p3z] = rotY(0, -halfW);
    pushTri(halfL, 0, 0, 0, p1y, p1z, -halfL, 0, 0);
    pushTri(halfL, 0, 0, -halfL, 0, 0, 0, p3y, p3z);
  };

  // Horizontal flash cross (aligned with strike +Z)
  pushDiamond(0.14, 0.92, 0);
  pushCrossDiamond(0.11, 0.56, 0);
  // Camera-tilted flash cross so it punches cleanly toward top-down isometric view
  pushDiamond(0.13, 0.86, 0.82);
  pushCrossDiamond(0.11, 0.54, 0.82);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geo;
}

function buildProjectileBoltGeo(): THREE.BufferGeometry {
  // Sleek glowing comet/arrow streak along +Z (nose at +0.48, tapered luminous tail to -1.15)
  const pos: number[] = [];
  const col: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number, ac: number,
    bx: number, by: number, bz: number, bc: number,
    cx: number, cy: number, cz: number, cc: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    col.push(ac, ac, ac, bc, bc, bc, cc, cc, cc);
  };

  const noseZ = 0.52;
  const midZ = 0.08;
  const tailZ = -1.18;
  const hw = 0.14;
  const hh = 0.10;

  // Horizontal luminous ribbon (top-down silhouette)
  pushTri(0, 0, noseZ, 1.0, hw, 0, midZ, 0.92, 0, 0, tailZ, 0.06);
  pushTri(0, 0, noseZ, 1.0, 0, 0, tailZ, 0.06, -hw, 0, midZ, 0.92);

  // Vertical luminous fin (adds volumetric depth from oblique angle)
  pushTri(0, 0, noseZ, 1.0, 0, hh, midZ, 0.92, 0, 0, tailZ, 0.06);
  pushTri(0, 0, noseZ, 1.0, 0, 0, tailZ, 0.06, 0, -hh, midZ, 0.92);

  // Inner bright core diamond near nose
  pushTri(0, 0.02, noseZ * 0.96, 1.0, hw * 0.5, 0.02, midZ, 1.0, 0, 0.02, -0.35, 0.45);
  pushTri(0, 0.02, noseZ * 0.96, 1.0, 0, 0.02, -0.35, 0.45, -hw * 0.5, 0.02, midZ, 1.0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

function normalizeXZ(x: number, z: number, fallbackX = 0, fallbackZ = 1): [number, number] {
  const len = Math.hypot(x, z);
  if (len > 1e-4) return [x / len, z / len];
  const flen = Math.hypot(fallbackX, fallbackZ);
  return flen > 1e-4 ? [fallbackX / flen, fallbackZ / flen] : [0, 1];
}

/**
 * 7-layer Hades-grade hit feedback & combat VFX system (<= 6 draw calls total at peak combat):
 * 1) High-contrast 3D Slash Ribbons from combat_core DebugShape Arcs (1 DC)
 * 2) Enemy Windup Ground Telegraphs (1 DC)
 * 3) Directional Micro Camera Kick along strike vector (0 DC)
 * 4) Pooled Velocity-Aligned Hit Sparks & Gear-Swap Bursts (1 DC)
 * 5) Pooled Glowing Projectile Streaks (arrows, firebolts, arcane orbs) (1 DC)
 * 6) Pooled Ground AoE Hazard Rings, Contact Rings & Occluded Sound Ripples (1 DC)
 * 7) Pooled 2-Frame Diamond Impact Flash Stars (1 DC only during 65ms impact flash)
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

  // 6. Ground Rings / Hazards / Contact Rings / Sound Ripples (1 InstancedMesh = 1 DC)
  private readonly rings: GroundRing[] = [];
  private readonly ringMesh: THREE.InstancedMesh;
  private ringCursor = 0;
  private activeHazardRings: Array<{ x: number; z: number; r: number; col: THREE.Color }> = [];

  // 7. 2-Frame Diamond Impact Flash Stars (1 InstancedMesh = 1 DC when active, 0 DC at rest)
  private readonly stars: ImpactStar[] = [];
  private readonly starMesh: THREE.InstancedMesh;
  private starCursor = 0;

  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScl = new THREE.Vector3();
  private readonly tmpCol = new THREE.Color();
  private readonly tmpColInner = new THREE.Color();
  private readonly tmpColOuter = new THREE.Color();
  private readonly tmpColRim = new THREE.Color();
  private readonly whiteCol = new THREE.Color(0xffffff);
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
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
        rimColor: new THREE.Color('#fff9e0'),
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

    // 5. Projectiles InstancedMesh (glowing streak bolt along +Z)
    const projGeo = buildProjectileBoltGeo();
    const projMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.projMesh = new THREE.InstancedMesh(projGeo, projMat, MAX_PROJS);
    this.projMesh.frustumCulled = false;
    this.projMesh.count = 0;
    this.projMesh.visible = false;
    this.projMesh.renderOrder = 7;
    for (let i = 0; i < MAX_PROJS; i++) {
      this.projMesh.setColorAt(i, this.tmpCol.set('#ffaa44'));
    }
    this.group.add(this.projMesh);

    // 6. Ground Rings / Hazards / Contact Rings / Sound Ripples InstancedMesh
    for (let i = 0; i < MAX_RINGS; i++) {
      this.rings.push({
        active: false,
        x: 0, y: 0.05, z: 0,
        r0: 0.3, r1: 1.5,
        age: 0, life: 0.4,
        color: new THREE.Color('#e63946'),
      });
    }
    const ringGeo = new THREE.RingGeometry(0.74, 1.0, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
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

    // 7. 2-Frame Diamond Impact Flash Stars InstancedMesh (1 DC when active, 0 DC at rest)
    for (let i = 0; i < MAX_IMPACT_STARS; i++) {
      this.stars.push({
        active: false,
        x: 0, y: 1.1, z: 0,
        yaw: 0,
        age: 0, life: 0.065,
        baseScale: 1.0,
        tailColor: new THREE.Color('#ffe082'),
      });
    }
    const starGeo = buildImpactStarGeo();
    const starMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: false,
    });
    this.starMesh = new THREE.InstancedMesh(starGeo, starMat, MAX_IMPACT_STARS);
    this.starMesh.frustumCulled = false;
    this.starMesh.count = 0;
    this.starMesh.visible = false;
    this.starMesh.renderOrder = 9;
    for (let i = 0; i < MAX_IMPACT_STARS; i++) {
      this.starMesh.setColorAt(i, this.tmpCol.set('#ffffff'));
    }
    this.group.add(this.starMesh);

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
    // Hot white-tinted outer leading edge rim for crisp Hades blade contrast
    slot.rimColor.copy(slot.color).lerp(this.whiteCol, 0.76);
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
            actor.moveName.includes('overhead') ||
            actor.moveName.includes('bell_');
          let col = '#ff4b36';
          if (isPlayer) {
            if (isHeavy) {
              col = '#ffd24c';
            } else if (actor.kind === 'z_archer') {
              col = '#72ffcf';
            } else if (actor.kind === 'wizard') {
              col = '#cba6ff';
            } else {
              col = '#ffe082';
            }
          }
          const life = isPlayer ? (isHeavy ? 0.19 : 0.14) : 0.15;
          this.spawnSlashRibbon(s, col, life, actor.faceX, actor.faceZ);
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
   * Standardized Hades-grade impact feedback burst for every melee, arrow, or spell hit:
   * a) Crisp 2-frame bright white/gold diamond impact flash star (0.4 -> 1.5 -> 0 in 65ms)
   * b) Snappy directional contact shockwave ring (reuses GroundRing pool = 0 extra DC)
   * c) High-velocity directional hit sparks spraying tightly along (dirX, dirZ)
   */
  public spawnImpactBurst(
    x: number,
    y: number,
    z: number,
    dirX = 0,
    dirZ = 1,
    tier: ImpactTier = 'light',
    colorHex?: string
  ): void {
    const [nx, nz] = normalizeXZ(dirX, dirZ, 0, 1);
    const yaw = Math.atan2(nx, nz);

    // Tier presets (light, heavy, break, blocked)
    const cfg =
      tier === 'break'
        ? {
            starScale: 1.75,
            starColor: colorHex ?? '#ff7a45',
            ringRadius: 2.25,
            ringLife: 0.24,
            ringColor: colorHex ?? '#ff5e47',
            sparkCount: 24,
            sparkSpeed: 13.5,
            sparkSpread: 1.55,
            sparkColor: colorHex ?? '#ffd452',
            coreSparkColor: '#ffffff',
          }
        : tier === 'heavy'
        ? {
            starScale: 1.42,
            starColor: colorHex ?? '#ffd64d',
            ringRadius: 1.55,
            ringLife: 0.19,
            ringColor: colorHex ?? '#ffd24c',
            sparkCount: 16,
            sparkSpeed: 11.4,
            sparkSpread: 1.02,
            sparkColor: colorHex ?? '#ffd857',
            coreSparkColor: '#fffbe6',
          }
        : tier === 'blocked'
        ? {
            starScale: 1.05,
            starColor: colorHex ?? '#8ed0ff',
            ringRadius: 1.12,
            ringLife: 0.15,
            ringColor: colorHex ?? '#82c8ff',
            sparkCount: 12,
            sparkSpeed: 9.2,
            sparkSpread: 1.18,
            sparkColor: colorHex ?? '#8ccbff',
            coreSparkColor: '#e8f6ff',
          }
        : {
            starScale: 0.98,
            starColor: colorHex ?? '#ffea99',
            ringRadius: 0.98,
            ringLife: 0.14,
            ringColor: colorHex ?? '#ffe48c',
            sparkCount: 10,
            sparkSpeed: 8.6,
            sparkSpread: 0.86,
            sparkColor: colorHex ?? '#ffdf78',
            coreSparkColor: '#ffffff',
          };

    // a) 2-frame diamond impact flash star right at contact point
    const star = this.stars[this.starCursor];
    this.starCursor = (this.starCursor + 1) % MAX_IMPACT_STARS;
    star.active = true;
    star.x = x;
    star.y = Math.max(0.75, y);
    star.z = z;
    star.yaw = yaw + (Math.random() - 0.5) * 0.28;
    star.age = 0;
    star.life = 0.065;
    star.baseScale = cfg.starScale;
    star.tailColor.set(cfg.starColor);

    // b) Snappy contact ring (reuses GroundRing pool = 0 extra DC)
    this.spawnShockwaveRing(x, z, cfg.ringRadius, cfg.ringColor, cfg.ringLife, 0.16, 0.08);

    // c) High-velocity directional hit sparks spraying tightly along (dirX, dirZ)
    for (let i = 0; i < cfg.sparkCount; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

      const spread = (Math.random() - 0.5) * cfg.sparkSpread;
      const cs = Math.cos(spread);
      const sn = Math.sin(spread);
      const vxDir = nx * cs - nz * sn;
      const vzDir = nx * sn + nz * cs;
      const spd = cfg.sparkSpeed * (0.55 + Math.random() * 0.75);

      p.active = true;
      p.x = x + vxDir * 0.08;
      p.y = Math.max(0.55, y) + (Math.random() - 0.5) * 0.22;
      p.z = z + vzDir * 0.08;
      p.vx = vxDir * spd;
      p.vy = 1.4 + Math.random() * 3.1;
      p.vz = vzDir * spd;
      p.age = 0;
      p.life = 0.11 + Math.random() * 0.13;
      p.scale = (tier === 'heavy' || tier === 'break' ? 0.85 : 0.68) + Math.random() * 0.65;
      p.color.set(i % 3 === 0 ? cfg.coreSparkColor : cfg.sparkColor);
    }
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
    const effSpeed = Math.max(speed, 7.2);
    for (let i = 0; i < count; i++) {
      const p = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

      const spread = (Math.random() - 0.5) * 1.15;
      const cs = Math.cos(spread);
      const sn = Math.sin(spread);
      const vxDir = nx * cs - nz * sn;
      const vzDir = nx * sn + nz * cs;
      const spd = effSpeed * (0.55 + Math.random() * 0.75);

      p.active = true;
      p.x = x;
      p.y = y + (Math.random() - 0.5) * 0.24;
      p.z = z;
      p.vx = vxDir * spd;
      p.vy = 1.4 + Math.random() * 3.1;
      p.vz = vzDir * spd;
      p.age = 0;
      p.life = 0.13 + Math.random() * 0.15;
      p.scale = 0.65 + Math.random() * 0.75;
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
   * Stretches glowing comet/arrow streaks along velocity vector (vx, vz) for crisp top-down readability.
   */
  public syncProjectiles(projectiles: ProjectileSnapshot[]): void {
    let count = 0;
    for (const p of projectiles) {
      if (count >= MAX_PROJS) break;
      const speed = Math.hypot(p.vx, p.vz);
      const yaw = speed > 1e-4 ? Math.atan2(p.vx, p.vz) : 0;
      this.tmpPos.set(p.x, Math.max(0.75, p.y), p.z);
      this.tmpEuler.set(0, yaw, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);

      const isFire = p.kind === 1 || p.radius > 0.22;
      const isEnemy = p.team !== 1;
      const velStretch = Math.min(2.5, Math.max(1.15, speed * 0.11));

      if (isEnemy) {
        this.tmpScl.set(1.15, 1.0, velStretch * 1.25);
        this.tmpCol.set('#ff4530');
      } else if (isFire) {
        // Fiery orange-gold comet bolt for mage firebolts
        this.tmpScl.set(1.55, 1.3, velStretch * 1.45);
        this.tmpCol.set('#ffa638');
      } else {
        // Emerald-gold sleek arrow streak for ranger arrows
        this.tmpScl.set(0.95, 0.9, velStretch * 1.55);
        this.tmpCol.set('#80ffb8');
      }

      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScl);
      this.projMesh.setMatrixAt(count, this.tmpMat);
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
    startRadius = 0.25,
    y = 0.05
  ): void {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % MAX_RINGS;
    r.active = true;
    r.x = x;
    r.y = y;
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
    cOuter: THREE.Color,
    cRim?: THREE.Color
  ): number {
    // combat_core convention: right = (-fz, fx), angle positive from forward toward right
    const rx = -fz;
    const rz = fx;
    const a0 = (angleFromDeg * Math.PI) / 180;
    const a1 = (angleToDeg * Math.PI) / 180;
    const span = outer - inner;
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

      if (cRim) {
        // Hades-style crescent blade ribbon: tapered tail, fat glowing mid-arc, razor-bright leading rim
        const w0 = 0.14 + 0.86 * Math.sin(Math.pow(t0, 0.72) * Math.PI);
        const w1 = 0.14 + 0.86 * Math.sin(Math.pow(t1, 0.72) * Math.PI);
        const in0 = outer - span * w0;
        const in1 = outer - span * w1;
        const mid0 = in0 + (outer - in0) * 0.74;
        const mid1 = in1 + (outer - in1) * 0.74;

        // Leading-edge brightness ramp (dim tail -> scorching leading edge -> crisp tip)
        const fade0 = 0.22 + 0.92 * Math.pow(t0, 0.55) * Math.pow(Math.sin(t0 * Math.PI) + 0.06, 0.32);
        const fade1 = 0.22 + 0.92 * Math.pow(t1, 0.55) * Math.pow(Math.sin(t1 * Math.PI) + 0.06, 0.32);

        const i0x = cx + d0x * in0;
        const i0z = cz + d0z * in0;
        const m0x = cx + d0x * mid0;
        const m0z = cz + d0z * mid0;
        const o0x = cx + d0x * outer;
        const o0z = cz + d0z * outer;

        const i1x = cx + d1x * in1;
        const i1z = cz + d1z * in1;
        const m1x = cx + d1x * mid1;
        const m1z = cz + d1z * mid1;
        const o1x = cx + d1x * outer;
        const o1z = cz + d1z * outer;

        // Band 1: translucent trailing blade body (inner -> mid)
        this.putVert(posArr, colArr, v++, i0x, y, i0z, cInner.r * fade0, cInner.g * fade0, cInner.b * fade0);
        this.putVert(posArr, colArr, v++, m0x, y, m0z, cOuter.r * fade0, cOuter.g * fade0, cOuter.b * fade0);
        this.putVert(posArr, colArr, v++, m1x, y, m1z, cOuter.r * fade1, cOuter.g * fade1, cOuter.b * fade1);

        this.putVert(posArr, colArr, v++, i0x, y, i0z, cInner.r * fade0, cInner.g * fade0, cInner.b * fade0);
        this.putVert(posArr, colArr, v++, m1x, y, m1z, cOuter.r * fade1, cOuter.g * fade1, cOuter.b * fade1);
        this.putVert(posArr, colArr, v++, i1x, y, i1z, cInner.r * fade1, cInner.g * fade1, cInner.b * fade1);

        // Band 2: scorching hot outer blade rim (mid -> outer)
        this.putVert(posArr, colArr, v++, m0x, y, m0z, cOuter.r * fade0, cOuter.g * fade0, cOuter.b * fade0);
        this.putVert(posArr, colArr, v++, o0x, y, o0z, cRim.r * fade0, cRim.g * fade0, cRim.b * fade0);
        this.putVert(posArr, colArr, v++, o1x, y, o1z, cRim.r * fade1, cRim.g * fade1, cRim.b * fade1);

        this.putVert(posArr, colArr, v++, m0x, y, m0z, cOuter.r * fade0, cOuter.g * fade0, cOuter.b * fade0);
        this.putVert(posArr, colArr, v++, o1x, y, o1z, cRim.r * fade1, cRim.g * fade1, cRim.b * fade1);
        this.putVert(posArr, colArr, v++, m1x, y, m1z, cOuter.r * fade1, cOuter.g * fade1, cOuter.b * fade1);
        continue;
      }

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

    // 1. Update Slash Ribbons (snappy Hades crescent taper + glowing white-hot rim)
    let slashVerts = 0;
    for (const r of this.ribbons) {
      if (!r.active) continue;
      r.age += clampedDt;
      if (r.age >= r.life) {
        r.active = false;
        continue;
      }
      const u = r.age / r.life;
      const alpha = Math.pow(1 - u, 1.45);
      // Tail catches up slightly toward leading edge over the snappy 0.13s-0.19s life
      const tailShift = (r.angleToDeg - r.angleFromDeg) * u * 0.28;
      this.tmpColInner.copy(r.color).multiplyScalar(alpha * 0.12);
      this.tmpColOuter.copy(r.color).multiplyScalar(alpha * 1.12);
      this.tmpColRim.copy(r.rimColor).multiplyScalar(alpha * 1.55);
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
        r.angleFromDeg + tailShift,
        r.angleToDeg,
        RIBBON_SEGS,
        this.tmpColInner,
        this.tmpColOuter,
        this.tmpColRim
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

    // 4. Update Velocity-Aligned Hit Sparks
    let sparkCount = 0;
    for (const p of this.sparks) {
      if (!p.active) continue;
      p.age += clampedDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      p.vy -= 13.5 * clampedDt;
      p.x += p.vx * clampedDt;
      p.y = Math.max(0.04, p.y + p.vy * clampedDt);
      p.z += p.vz * clampedDt;

      const u = p.age / p.life;
      const s = p.scale * (1 - u);
      const spd = Math.hypot(p.vx, p.vy, p.vz);
      const streak = Math.min(4.0, 1.5 + spd * 0.24);
      this.tmpPos.set(p.x, p.y, p.z);
      if (spd > 1e-3) {
        this.tmpDir.set(p.vx / spd, p.vy / spd, p.vz / spd);
        this.tmpQuat.setFromUnitVectors(this.zAxis, this.tmpDir);
      } else {
        this.tmpQuat.identity();
      }
      this.tmpScl.set(s * 0.55, s * 0.55, s * streak);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScl);
      this.sparkMesh.setMatrixAt(sparkCount, this.tmpMat);
      this.tmpCol.copy(p.color).multiplyScalar(1 - u * 0.35);
      this.sparkMesh.setColorAt(sparkCount, this.tmpCol);
      sparkCount++;
    }
    this.sparkMesh.count = sparkCount;
    this.sparkMesh.visible = sparkCount > 0;
    if (sparkCount > 0) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 6. Update Ground Rings (transient contact rings, shockwaves & sound ripples + persistent hazards)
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
      const ease = 1 - Math.pow(1 - u, 3);
      const rad = r.r0 + (r.r1 - r.r0) * ease;
      const fade = Math.pow(1 - u, 1.25);

      this.tmpPos.set(r.x, r.y, r.z);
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

    // 7. Update 2-Frame Diamond Impact Flash Stars (0.4 -> 1.5 -> 0 in 65ms)
    let starCount = 0;
    for (const st of this.stars) {
      if (!st.active) continue;
      st.age += clampedDt;
      if (st.age >= st.life) {
        st.active = false;
        continue;
      }
      const u = st.age / st.life;
      let sNorm: number;
      if (u < 0.32) {
        const k = u / 0.32;
        sNorm = 0.4 + 1.1 * (1 - (1 - k) * (1 - k));
      } else {
        const k = (u - 0.32) / 0.68;
        sNorm = 1.5 * Math.max(0, 1 - Math.pow(k, 1.5));
      }
      const sc = Math.max(0.01, st.baseScale * sNorm);

      this.tmpPos.set(st.x, st.y, st.z);
      this.tmpEuler.set(0, st.yaw, 0);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScl.set(sc, sc, sc);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScl);
      this.starMesh.setMatrixAt(starCount, this.tmpMat);

      // Blazing pure white peak in first ~2 frames, snapping into hot tier tint as it collapses
      if (u < 0.34) {
        this.tmpCol.copy(this.whiteCol);
      } else {
        const tintT = Math.min(1, (u - 0.34) / 0.45);
        this.tmpCol.copy(this.whiteCol).lerp(st.tailColor, tintT).multiplyScalar(1 - (u - 0.34) * 0.85);
      }
      this.starMesh.setColorAt(starCount, this.tmpCol);
      starCount++;
    }
    this.starMesh.count = starCount;
    this.starMesh.visible = starCount > 0;
    if (starCount > 0) {
      this.starMesh.instanceMatrix.needsUpdate = true;
      if (this.starMesh.instanceColor) this.starMesh.instanceColor.needsUpdate = true;
    }
  }

  public getDrawCallCount(): number {
    let dc = 0;
    if (this.slashMesh.visible) dc++;
    if (this.teleMesh.visible) dc++;
    if (this.sparkMesh.visible) dc++;
    if (this.projMesh.visible) dc++;
    if (this.ringMesh.visible) dc++;
    if (this.starMesh.visible) dc++;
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
    this.starMesh.geometry.dispose();
    (this.starMesh.material as THREE.Material).dispose();
  }
}
