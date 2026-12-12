import * as THREE from 'three';
import type { ProjectileSnapshot } from '../sim/types';

// SPEC-0021 AC-64. Slots are reused by the sim. Only grow a tail over a visible flight.
const capacity = 48;
const palette = (ink: number, edge: number, lit: number, core: number) =>
  [ink, edge, lit, core].map(n => new THREE.Color(n));
const amber = palette(0x341d2e, 0xdd6227, 0xffbc4f, 0xfff0ba);
const emerald = palette(0x11293b, 0x109477, 0x56ecb3, 0xeaffcb);
const arcane = palette(0x271541, 0x8744ec, 0x61dfff, 0xf2ffff);
const hostile = palette(0x361829, 0xba252d, 0xff563a, 0xffe8a2);

interface Flight {
  owner: number;
  kind: number;
  x: number;
  z: number;
  distance: number;
  seen: number;
}

export class ProjectileTrails {
  // Up to 16 triangles per projectile. Draw the painted edge, facets and hot core together.
  private readonly vertices = new THREE.BufferAttribute(new Float32Array(capacity * 48 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly colors = new THREE.BufferAttribute(new Float32Array(capacity * 48 * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly flights = new Map<number, Flight>();
  private revision = 0;
  private cursor = 0;
  readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, toneMapped: false,
  }));

  constructor() {
    this.mesh.name = 'projectile_trails';
    this.mesh.geometry.setAttribute('position', this.vertices);
    this.mesh.geometry.setAttribute('color', this.colors);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 7;
  }

  clear(): void {
    this.flights.clear();
    this.mesh.visible = false;
    this.mesh.geometry.setDrawRange(0, 0);
  }

  private distance(p: ProjectileSnapshot): number {
    const old = this.flights.get(p.id);
    if (!old || old.kind !== p.kind || old.owner !== p.owner) {
      this.flights.set(p.id, { owner: p.owner, kind: p.kind, x: p.x, z: p.z, distance: 0, seen: this.revision });
      return 0;
    }
    const dx = p.x - old.x, dz = p.z - old.z;
    const step = Math.hypot(dx, dz);
    // A correction or a new shot in the same slot must not bridge a gap.
    old.distance = dx * p.vx + dz * p.vz < 0 || step > 3 ? 0 : Math.min(old.distance + step, 2.1);
    old.seen = this.revision;
    old.x = p.x;
    old.z = p.z;
    return old.distance;
  }

  sync(projectiles: ProjectileSnapshot[], team: number): void {
    this.revision++;
    this.cursor = 0;
    for (let i = 0; i < Math.min(capacity, projectiles.length); i++) {
      const p = projectiles[i];
      const speed = Math.hypot(p.vx, p.vz);
      const fx = speed ? p.vx / speed : 0, fz = speed ? p.vz / speed : 1;
      const flight = this.distance(p);
      const length = Math.min(flight, 0.64 + speed * 0.047);
      const bolt = p.kind === 1;
      const [ink, edge, lit, core] = p.team !== team ? hostile : bolt ? arcane : p.kind === 0 ? emerald : amber;
      const size = THREE.MathUtils.clamp(p.radius * 1.18, 0.145, 0.29);
      const width = bolt ? size * 1.46 : size;
      const v = (forward: number, side: number, height: number, color: THREE.Color, alpha = 1) => {
        const x = p.x + fx * forward - fz * side * width;
        const z = p.z + fz * forward + fx * side * width;
        this.vertices.setXYZ(this.cursor, x, p.y + height * width, z);
        this.colors.setXYZW(this.cursor++, color.r, color.g, color.b, alpha);
      };

      // Split the stroke into two unequal ribbons. Keep the tail behind the leading face.
      if (length > 0.01) {
        for (const sign of [-1, 1]) {
          v(-length, sign * 0.10, 0, edge, 0); v(0, sign * 0.88, 0, edge, 0.68); v(0, 0, 0, lit);
          v(-length * 0.88, 0, 0, lit, 0.12); v(0, sign * 0.35, 0, lit); v(0, 0, 0.1, core);
          v(-length * 0.87, sign * 0.76, 0, lit, 0); v(-length * 0.27, sign, 0, edge, 0.75); v(-length * 0.16, sign * 0.64, 0, lit);
        }
      }
      const tip = size * (bolt ? 1.25 : 1.65);
      for (const side of [-1, 1]) {
        // Foreshortened shots keep their profile from both the raid and overview cameras.
        const back = bolt ? -size * 0.27 : -size * 1.38;
        v(tip * 1.16, 0, 0, ink); v(back, side * 1.22, 0, ink); v(-size * 0.9, 0, 0, ink);
        v(tip, 0, 0, core); v(back, side, 0, edge); v(-size * 0.7, 0, 0, lit);
        v(tip, 0, 0, core); v(back, side, 0, lit); v(0, 0, 0.82, side < 0 ? core : edge);
        if (bolt) {
          v(back, side, 0, lit); v(-size * 1.6, 0, 0, edge); v(0, 0, 0.82, core);
        }
      }
      v(tip * 0.86, 0, 0.18, core); v(0, 0, 0.88, core); v(-size * 1.2, 0, 0.16, lit);
    }
    for (const [slot, flight] of this.flights) if (flight.seen !== this.revision) this.flights.delete(slot);
    this.mesh.visible = this.cursor > 0;
    this.mesh.geometry.setDrawRange(0, this.cursor);
    if (this.cursor > 0) {
      for (const attribute of [this.vertices, this.colors]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, this.cursor * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  }
}
