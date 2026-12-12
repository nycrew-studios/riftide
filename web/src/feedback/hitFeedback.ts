import * as THREE from 'three';
import type { ActorSnapshot, DebugShape, HazardSnapshot, ProjectileSnapshot, SimEvent } from '../sim/types';
import { ComfyVfxLayer } from './comfyVfxLayer';
import { StylizedSkillVfx } from './stylizedSkillVfx';
import { feelTrace, traceEmit } from '../trace/feelTrace';
import { isShotWindup, releaseAccent, spinSweep } from './skillReleases';
import meteor from '../../../poses/moves/wz_meteor.json';
import {
  impactStarGeometry, projectileGeometry, stripGeometry, writeStrip,
  type Arc, type GroundHeight, type Strip,
} from './feedbackGeometry';

export type ImpactTier = 'light' | 'heavy' | 'break' | 'blocked';
const impacts = {
  light: { scale: 0.46, color: '#ffdf78', count: 5, speed: 5.4 },
  heavy: { scale: 0.71, color: '#ffd452', count: 8, speed: 7.5 },
  break: { scale: 0.85, color: '#ff7a45', count: 11, speed: 8.4 },
  blocked: { scale: 0.52, color: '#8ed0ff', count: 6, speed: 5.8 },
};
const danger = '#ea665d';
const flat: GroundHeight = () => 0;
const circle: Arc = { x: 0, y: 0, z: 0, yaw: 0, from: 0, to: 360, inner: 0, outer: 0 };
const white = new THREE.Color(0xffffff);

function instances(name: string, geometry: THREE.BufferGeometry, count: number, order: number) {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0.92, vertexColors: !!geometry.attributes.color, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending,
  }), count);
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.frustumCulled = mesh.visible = false;
  mesh.count = 0;
  mesh.setColorAt(0, white);
  return mesh;
}

function flushInstances(mesh: THREE.InstancedMesh, count: number) {
  mesh.count = count;
  mesh.visible = count > 0;
  if (mesh.visible) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}

function batch(name: string, strip: Strip, order: number, opacity: number, additive = false) {
  const mesh = new THREE.Mesh(strip.geometry, new THREE.MeshBasicMaterial({
    transparent: true, vertexColors: true, opacity, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  }));
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.frustumCulled = mesh.visible = false;
  return { strip, mesh };
}

function flushBatch({ mesh, strip }: ReturnType<typeof batch>, count: number) {
  mesh.visible = count > 0;
  strip.geometry.setDrawRange(0, count * strip.segments * (strip.rails - 1) * 6);
  if (!mesh.visible) return;
  for (const attr of [strip.position, strip.color]) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * (strip.segments + 1) * strip.rails * 3);
    attr.needsUpdate = true;
  }
}

function arcOf(shape: DebugShape, yaw: number): Arc {
  return {
    x: shape.ax, y: (shape.ay + shape.by) * 0.5, z: shape.az, yaw,
    inner: shape.inner, outer: shape.radius, from: shape.angleFrom, to: shape.angleTo,
  };
}

function particle() {
  return {
    position: new THREE.Vector3(), velocity: new THREE.Vector3(), color: new THREE.Color(),
    scale: 0, yaw: 0, age: 0, life: 0,
  };
}

interface Ribbon {
  arc: Arc;
  color: THREE.Color;
  age: number;
  life: number;
  move: number;
  frame: number;
  attached: boolean;
}

/** Six batched layers, plus short-lived local shader accents. No combat decisions live here. */
export class HitFeedbackSystem {
  readonly group = new THREE.Group();
  private readonly blades = batch('Slash ribbons', stripGeometry(32, 3, 24), 6, 0.85, true);
  private readonly warnings = batch('Enemy windups', stripGeometry(28, 2, 48), 4, 0.55);
  private readonly circles = batch('Ground rings', stripGeometry(48, 2, 68), 5, 0.83, true);
  private readonly sparks = instances('Sparks', new THREE.OctahedronGeometry(0.1), 160, 7);
  private readonly stars = instances('Contact flashes', impactStarGeometry(), 24, 9);
  private readonly bolts = instances('Projectiles', projectileGeometry(), 64, 8);
  private readonly layers = [this.blades.mesh, this.warnings.mesh, this.circles.mesh, this.sparks, this.stars, this.bolts];
  private readonly comfyVfx = new ComfyVfxLayer(this.group);
  readonly stylizedVfx = new StylizedSkillVfx(this.group);

  private readonly ribbons: Ribbon[] = [];
  private readonly swings = new Map<number, Ribbon>();
  private readonly released = new Map<number, { move: number; frame: number }>();
  private readonly actors = new Map<number, ActorSnapshot>();
  private readonly seen = new Set<number>();
  private readonly sparkPool = Array.from({ length: this.sparks.instanceMatrix.count }, particle);
  private readonly starPool = Array.from({ length: this.stars.instanceMatrix.count }, particle);
  private readonly rings = Array.from({ length: 36 }, () => ({
    arc: { ...circle }, start: 0, end: 0, age: 0, life: 0, color: new THREE.Color(),
  }));
  private sparkCursor = 0;
  private starCursor = 0;
  private ringCursor = 0;
  private hazardCount = 0;
  private team = 1;
  private ground: GroundHeight = flat;

  private readonly kick = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly forward = new THREE.Vector3(0, 0, 1);

  constructor(parent?: THREE.Object3D) {
    this.group.name = 'HitFeedbackSystem';
    this.group.add(...this.layers);
    parent?.add(this.group);
  }

  // Called every sim tick. A repeated active frame (hitstop) is the same beat.
  // No timers to outlive a cancelled windup, and no backfill on a late snapshot.
  syncClassReleases(actors: readonly ActorSnapshot[], team: number): void {
    this.team = team;
    this.seen.clear();
    for (const a of actors) {
      if (a.team !== team || (a.kind !== 'player' && a.kind !== 'z_archer' && a.kind !== 'wizard')) continue;
      if (!a.active || a.ko || a.reactPhase || a.moveId < 0 || a.moveFrame < a.moveActiveStart) continue;
      this.seen.add(a.id);
      const previous = this.released.get(a.id);
      if (previous?.move === a.moveId && a.moveFrame <= previous.frame) continue;
      const beat = releaseAccent(a);
      if (!beat) continue;
      this.released.set(a.id, { move: a.moveId, frame: a.moveFrame });
      this.triggerClassSkillVfx(a, a.moveName, beat);
    }
    for (const id of this.released.keys()) if (!this.seen.has(id)) this.released.delete(id);
  }

  triggerClassSkillVfx(a: ActorSnapshot, move: string, beat = releaseAccent(a)): void {
    if (feelTrace.on && (beat || move === 'wz_meteor')) traceEmit('vfx', `class_skill:${move}`, a.id);
    if (move === 'wz_meteor') {
      // Event coordinates, not the caster or the current cursor.
      this.spawnHazardBurst({ x: a.x, z: a.z, detail: meteor.hazards[0].radius * 1000 }, move, a.y, a.team === this.team);
      return;
    }
    if (!beat) return;
    const { x, y, z, faceX: fx, faceZ: fz } = a;
    if (beat.shot) {
      const mage = a.kind === 'wizard';
      const finisher = move === 'zz_bow_heavy' || (move === 'zz_bow_barrage' && beat.last);
      const pulse = move === 'staff_heavy';
      const { from_forward_m: forward, from_height_m: height } = beat.shot;
      // A brief launch glint at the release point. Only the sim bolt travels.
      this.stylizedVfx.spawnPiercingCone({
        x: x + fx * forward, y: y + height, z: z + fz * forward, dirX: fx, dirZ: fz,
        speed: 0, startLen: 0.42, endLen: finisher ? 1.24 : pulse ? 1.1 : 0.82,
        radius: finisher || pulse ? 0.31 : mage ? 0.23 : 0.18, life: finisher ? 0.115 : 0.08,
        midColor: mage ? '#94dcff' : finisher ? '#dcff86' : '#76ffc4',
        edgeColor: mage ? '#7551ea' : '#189962', intensity: 1.12,
      });
      return;
    }
    if (move === 'zz_bow_leap' || move === 'zzz_wz_step') {
      // The delayed Echo Step blast is located by the actual hazard event.
      const vault = move === 'zz_bow_leap';
      this.stylizedVfx.spawnPiercingCone({
        x, y: y + 0.58, z, dirX: -fx, dirZ: -fz, startLen: 0.4, endLen: 1.3,
        speed: 0, radius: 0.35, life: 0.14, intensity: 0.95,
        midColor: vault ? '#82ffcb' : '#96eeff', edgeColor: vault ? '#168564' : '#7850ef',
      });
    } else if (move === 'wz_nova') {
      this.scatter(x, y + 1.1, z, '#83ffd6', 7, 3.2);
    } else {
      // The actual sword silhouette comes exclusively from the live arc.
      const strong = move === 'heavy' || move === 'zzz_sw_judgement' || (move === 'spinning_attack' && beat.last);
      this.spawnHitSparks(x + fx * 0.66, y + 1.05, z + fz * 0.66, fx, fz,
        strong ? '#ffbb53' : '#ffe194', strong ? 5 : 3, strong ? 6 : 4);
    }
  }

  spawnHazardBurst(event: Pick<SimEvent, 'x' | 'z' | 'detail'>, move: string, y: number, friendly: boolean): void {
    const { x, z, detail } = event;
    const radius = detail / 1000; // EV_HAZARD_BURST.detail is the actual radius in millimetres.
    if (radius <= 0) return;
    const tint = !friendly ? danger : move === 'wz_nova' ? '#68ffc2'
      : move === 'zzz_sw_judgement' ? '#ffc260' : '#a899ff';
    this.spawnShockwaveRing(x, z, radius, tint, 0.2, radius * 0.76, y + 0.08);
    if (move === 'wz_meteor') {
      this.stylizedVfx.spawnAoeRuneCircle({
        x, y: y + 0.1, z, startRadius: radius * 0.36, endRadius: radius * 0.72, life: 0.26,
        style: 'arcane', coreColor: '#fff7d9', midColor: tint, edgeColor: friendly ? '#6742dc' : danger, intensity: 1.12,
      });
      this.scatter(x, y + 0.26, z, '#ffdb91', 10, 6);
    }
  }

  spawnSlashRibbon(shape: DebugShape, tint = '#ffdf88', life = 0.13, faceX = 0, faceZ = -1): void {
    if (shape.kind !== 2) return;
    if (this.ribbons.length === this.blades.strip.capacity) {
      const retired = this.ribbons.findIndex(r => !r.attached);
      this.ribbons.splice(Math.max(0, retired), 1);
    }
    this.ribbons.push({
      arc: arcOf(shape, Math.atan2(faceX, faceZ)), color: new THREE.Color(tint),
      age: 0, life, move: -1, frame: 0, attached: false,
    });
  }

  private trackBlade(a: ActorSnapshot, s: DebugShape, enemy: boolean): void {
    let r = this.swings.get(a.id);
    // The bridge exports inactive shapes too. Only contiguous active samples
    // share a ribbon; the next Riptide cut gets its own edge.
    const spin = a.moveName === 'spinning_attack';
    if (!r || r.move !== a.moveId || a.moveFrame < r.frame || (spin && a.moveFrame > r.frame && releaseAccent(a))) {
      if (r) r.attached = false;
      const strong = /heavy|spin|light_3|judgement|bell_/.test(a.moveName);
      this.spawnSlashRibbon(s, enemy ? danger : strong ? '#ffb641' : '#ffdd84',
        strong ? 0.11 : 0.08, a.faceX, a.faceZ);
      r = this.ribbons[this.ribbons.length - 1];
      r.move = a.moveId;
      r.attached = true;
      this.swings.set(a.id, r);
    }
    r.frame = a.moveFrame;
    const arc = r.arc = arcOf(s, Math.atan2(a.faceX, a.faceZ));
    arc.inner = Math.max(arc.inner, arc.outer * 0.76);
    if (spin || (!enemy && a.moveName !== 'light_2')) [arc.from, arc.to] = [arc.to, arc.from];
    if (spin) arc.yaw += spinSweep(a);
    if (!enemy && /^(light_[12]|heavy)$/.test(a.moveName)) {
      const progress = (a.moveFrame - a.moveActiveStart) / Math.max(1, a.moveActiveEnd - a.moveActiveStart);
      arc.to = THREE.MathUtils.lerp(arc.from, arc.to, Math.min(1, 0.48 + 0.75 * progress));
    }
  }

  syncCombatShapes(shapes: readonly DebugShape[], actors: readonly ActorSnapshot[], team = this.team, visible?: ReadonlyMap<number, boolean>): void {
    this.team = team;
    this.actors.clear();
    this.seen.clear();
    for (const a of actors) {
      if (visible?.get(a.id) !== false && a.active && !a.ko && !a.reactPhase && a.moveId >= 0) this.actors.set(a.id, a);
    }
    let count = 0;
    const { strip } = this.warnings;
    for (const s of shapes) {
      if (s.kind !== 2 || s.isHurtbox || this.seen.has(s.actorId)) continue;
      const a = this.actors.get(s.actorId);
      if (!a) continue;
      const enemy = a.team !== this.team;
      if (s.active) {
        this.seen.add(a.id);
        this.trackBlade(a, s, enemy);
      } else if (enemy && a.moveFrame < a.moveActiveStart && count + 2 <= strip.capacity) {
        this.seen.add(a.id);
        const arc = arcOf(s, Math.atan2(a.faceX, a.faceZ));
        arc.y = 0.06;
        writeStrip(strip, count++, arc, this.color.set(danger), 0.8, this.ground);
        arc.outer = THREE.MathUtils.lerp(arc.inner, arc.outer, a.moveFrame / a.moveActiveStart);
        writeStrip(strip, count++, arc, this.color.set('#ff7244'), 1, this.ground);
      }
    }
    for (const [id, ribbon] of this.swings) {
      const a = this.actors.get(id);
      if (this.seen.has(id) && a && a.moveFrame >= a.moveActiveStart && a.moveId === ribbon.move) continue;
      ribbon.attached = false;
      this.swings.delete(id);
    }
    // No invented melee wedge for a ranged cast. A narrow red glint near
    // the muzzle signals windup; the actual projectile supplies the lane.
    for (const a of this.actors.values()) {
      if (count >= strip.capacity) break;
      if (a.team === this.team || a.moveFrame >= a.moveActiveStart || !isShotWindup(a.moveName)) continue;
      const progress = a.moveFrame / a.moveActiveStart;
      writeStrip(strip, count++, {
        x: a.x, y: 0.08, z: a.z, yaw: Math.atan2(a.faceX, a.faceZ),
        from: -5, to: 5, inner: 0.6, outer: 0.85 + 0.8 * progress,
      }, this.color.set(danger), 1, this.ground);
    }
    flushBatch(this.warnings, count);
  }

  syncProjectiles(projectiles: readonly ProjectileSnapshot[], team = this.team): void {
    let count = 0;
    for (const p of projectiles) {
      if (count >= this.bolts.instanceMatrix.count) break;
      const magic = p.kind === 1;
      const width = magic ? Math.min(2.4, 1 + 1.8 * p.radius) : 1;
      const length = THREE.MathUtils.clamp(Math.hypot(p.vx, p.vz) * 0.04, 0.65, 2.25);
      this.position.set(p.x, p.y, p.z);
      this.scale.set(width, width, length);
      this.rotation.setFromAxisAngle(this.up, Math.atan2(p.vx, p.vz));
      this.bolts.setMatrixAt(count, this.matrix.compose(this.position, this.rotation, this.scale));
      this.bolts.setColorAt(count++, this.color.set(p.team !== team ? '#ff5035' : magic ? '#a2caff' : '#80ffb8'));
    }
    flushInstances(this.bolts, count);
  }

  syncHazards(hazards: readonly HazardSnapshot[], ground: GroundHeight, team: number): void {
    this.ground = ground;
    this.team = team;
    this.hazardCount = 0;
    // Reserve slots for persistent warnings before cosmetic rings, even on a packed team fight.
    const { strip } = this.circles;
    for (const h of hazards) {
      if (!h.active || this.hazardCount + 2 > strip.capacity) continue;
      const ally = h.team === team;
      const arc = { ...circle, x: h.x, z: h.z, y: 0.075, inner: h.radius * 0.94, outer: h.radius };
      writeStrip(strip, this.hazardCount++, arc, this.color.set(ally ? '#9276ff' : '#ff3924'), 1, ground);
      arc.outer = h.radius * Math.max(0.06, 1 - h.progress) * 0.91;
      arc.inner = Math.max(0, arc.outer - 0.08);
      writeStrip(strip, this.hazardCount++, arc, this.color.set(ally ? '#a8ecff' : '#ff7549'), 0.72, ground);
    }
  }

  triggerCameraKick(dirX: number, dirZ: number, strength = 0.22): void {
    if (feelTrace.on) traceEmit('vfx', 'camera_kick', undefined, { strength });
    const dir = this.position.set(dirX, 0, dirZ).normalize();
    this.velocity.addScaledVector(dir, THREE.MathUtils.clamp(strength, 0, 0.35) * 12).clampLength(0, 4.5);
  }

  getCameraKickOffset(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.kick);
  }

  spawnImpactBurst(x: number, y: number, z: number, dirX = 0, dirZ = 1,
    tier: ImpactTier = 'light', colorHex?: string): void {
    if (feelTrace.on) traceEmit('vfx', `impact_burst:${tier}`, undefined, { x, z });
    const cfg = impacts[tier], color = colorHex ?? cfg.color;
    const star = this.starPool[this.starCursor++ % this.starPool.length];
    star.position.set(x, y, z);
    star.yaw = Math.atan2(dirX, dirZ);
    star.age = 0;
    star.life = 0.08;
    star.scale = cfg.scale;
    star.color.set(color);
    // Contact is a flash, not another ground hazard under every victim.
    this.spawnHitSparks(x, y, z, dirX, dirZ, color, cfg.count, cfg.speed);
  }

  spawnHitSparks(x: number, y: number, z: number, dirX = 0, dirZ = 1,
    color = '#ffcf55', count = 6, speed = 5.2): void {
    const yaw = Math.atan2(dirX, dirZ);
    for (let i = 0; i < count; i++) {
      const p = this.sparkPool[this.sparkCursor++ % this.sparkPool.length];
      const angle = yaw + (Math.random() - 0.5) * 1.15;
      const v = speed * (0.55 + Math.random() * 0.6);
      p.position.set(x, y, z);
      p.velocity.set(Math.sin(angle) * v, 0.9 + Math.random() * 2.4, Math.cos(angle) * v);
      p.age = 0;
      p.life = 0.09 + Math.random() * 0.08;
      p.scale = 0.55 + Math.random() * 0.42;
      p.color.set(color);
    }
  }

  private scatter(x: number, y: number, z: number, color: string, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const angle = i * Math.PI * 2 / count;
      this.spawnHitSparks(x, y, z, Math.sin(angle), Math.cos(angle), color, 1, speed);
    }
  }

  spawnGearSwapBurst(x: number, y: number, z: number, color = '#64f2ff'): void {
    if (feelTrace.on) traceEmit('vfx', 'gear_swap_burst', undefined, { x, z });
    this.scatter(x, y, z, color, 16, 3.6);
    this.spawnShockwaveRing(x, z, 1.4, color, 0.34);
  }

  spawnTexturedVfx(...args: Parameters<ComfyVfxLayer['spawn']>): void {
    if (feelTrace.on) traceEmit('vfx', `textured:${args[0]}`, undefined, { x: args[1], z: args[3] });
    this.comfyVfx.spawn(...args);
  }

  spawnSoundRipple(x: number, z: number, color = '#e63946'): void {
    this.spawnShockwaveRing(x, z, 2.15, color, 0.55, 0.22);
  }

  spawnShockwaveRing(x: number, z: number, end = 1.6, color = '#ffba49', life = 0.28,
    start = 0.25, y = this.ground(x, z) + 0.065): void {
    if (feelTrace.on) traceEmit('vfx', 'shockwave_ring', undefined, { x, z, maxRadius: end, colorHex: color });
    const ring = this.rings[this.ringCursor++ % this.rings.length];
    ring.arc.x = x;
    ring.arc.z = z;
    ring.arc.y = y - this.ground(x, z);
    ring.start = start;
    ring.end = end;
    ring.age = 0;
    ring.life = life;
    ring.color.set(color);
  }

  update(dt: number): void {
    dt = THREE.MathUtils.clamp(dt, 0, 0.05);
    // Closed-form damped spring keeps the kick direction stable at low frame rates.
    const decay = Math.exp(-17 * dt);
    this.position.copy(this.velocity).addScaledVector(this.kick, 17);
    this.kick.addScaledVector(this.position, dt).multiplyScalar(decay);
    this.velocity.addScaledVector(this.position, -17 * dt).multiplyScalar(decay);

    let count = 0;
    for (const r of this.ribbons) {
      // During hitstop the held edge follows the paused attack, not a render timer.
      if (!r.attached) r.age += dt;
      if (r.age >= r.life) continue;
      this.ribbons[count] = r;
      const u = r.age / r.life;
      const arc = r.arc;
      if (u > 0) arc.from = THREE.MathUtils.lerp(arc.from, arc.to, dt / (r.life - r.age + dt));
      writeStrip(this.blades.strip, count++, arc, r.color, (1 - u) ** 1.5);
    }
    this.ribbons.length = count;
    flushBatch(this.blades, count);

    count = this.hazardCount;
    for (const r of this.rings) {
      if (r.age >= r.life || (r.age += dt) >= r.life || count >= this.circles.strip.capacity) continue;
      const u = r.age / r.life;
      r.arc.outer = THREE.MathUtils.lerp(r.start, r.end, 1 - (1 - u) ** 3);
      r.arc.inner = r.arc.outer * 0.91;
      writeStrip(this.circles.strip, count++, r.arc, r.color, (1 - u) ** 1.25, this.ground);
    }
    flushBatch(this.circles, count);

    count = 0;
    for (const p of this.sparkPool) {
      if (p.age >= p.life || (p.age += dt) >= p.life) continue;
      p.velocity.y -= 13.5 * dt;
      p.position.addScaledVector(p.velocity, dt);
      const size = p.scale * (1 - p.age / p.life);
      this.rotation.setFromUnitVectors(this.forward, this.position.copy(p.velocity).normalize());
      this.scale.set(size * 0.48, size * 0.48, size * Math.min(3.5, 1.4 + p.velocity.length() * 0.22));
      this.sparks.setMatrixAt(count, this.matrix.compose(p.position, this.rotation, this.scale));
      this.sparks.setColorAt(count++, p.color);
    }
    flushInstances(this.sparks, count);

    count = 0;
    for (const star of this.starPool) {
      if (star.age >= star.life || (star.age += dt) >= star.life) continue;
      const u = star.age / star.life;
      this.rotation.setFromAxisAngle(this.up, star.yaw);
      this.scale.setScalar(star.scale * (u < 0.25 ? 0.7 + 2.8 * u : 1.4 * (1 - u) / 0.75));
      this.stars.setMatrixAt(count, this.matrix.compose(star.position, this.rotation, this.scale));
      this.stars.setColorAt(count++, this.color.copy(white).lerp(star.color, Math.min(1, u * 2)));
    }
    flushInstances(this.stars, count);
    this.comfyVfx.update(dt);
    this.stylizedVfx.update(dt);
  }

  clear(): void {
    this.ribbons.length = this.hazardCount = 0;
    this.swings.clear();
    this.released.clear();
    this.actors.clear();
    this.seen.clear();
    this.velocity.setScalar(0);
    this.kick.setScalar(0);
    for (const pool of [this.rings, this.sparkPool, this.starPool]) for (const p of pool) p.life = 0;
    for (const mesh of this.layers) mesh.visible = false;
    this.comfyVfx.clear();
    this.stylizedVfx.clear();
  }

  getDrawCallCount(): number {
    let count = this.comfyVfx.getActiveCount() + this.stylizedVfx.getActiveCount();
    for (const mesh of this.layers) if (mesh.visible) count++;
    return count;
  }

  dispose(): void {
    this.comfyVfx.dispose();
    this.stylizedVfx.dispose();
    for (const mesh of this.layers) {
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.group.removeFromParent();
  }
}
