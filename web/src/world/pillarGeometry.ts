import * as THREE from 'three';
import type { CompiledPillar } from './mapTypes';
import { mergeSimpleGeometries } from './mergeGeometry';

/** Unit octagonal plinth, shaft and capital. The biome loader replaces these with sculpted stone. */
export function createUnitPillarGeometry(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(1.04, 1.12, 0.14, 8);
  base.translate(0, 0.07, 0);

  const shaft = new THREE.CylinderGeometry(0.95, 1.0, 0.74, 8);
  shaft.translate(0, 0.51, 0);

  const cap = new THREE.CylinderGeometry(1.10, 0.98, 0.12, 8);
  cap.translate(0, 0.94, 0);

  const merged = mergeSimpleGeometries([base, shaft, cap]);
  base.dispose();
  shaft.dispose();
  cap.dispose();
  return merged;
}

// Interior patches of the painted 512 px obsidian atlas. Leave the paving joints on the ground.
const slate = { u: 202, v: 207, size: 38 };
const cracked = { u: 204, v: 314, size: 41 };
const basalt = { u: 317, v: 256, size: 42 };
const vein = { u: 379, v: 382, size: 44 };

/** One static batch. Shape each stone in a unit cylinder and then apply its authored dimensions. */
export function createBoulderGeometry(pillars: readonly CompiledPillar[]): THREE.BufferGeometry {
  const positions: number[] = [], colours: number[] = [], uvs: number[] = [];
  for (const p of pillars) {
    // Seed by world position so adding another pillar cannot change the existing outcrops.
    let seed = (Math.imul(Math.round(p.x * 100), 73856093) ^ Math.imul(Math.round(p.z * 100), 19349663)) >>> 0;
    const roll = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const yaw = roll() * Math.PI * 2;
    const tint = 0.94 + roll() * 0.18;
    const crownPaint = roll() < 0.5 ? cracked : vein;
    const slope = 0.10 + roll() * 0.16;
    const drift = 0.10 + roll() * 0.17;
    const breadth = 0.35 + roll() * 0.21;
    const shoulder = 0.31 + roll() * 0.16;
    const count = 12;
    const foot: THREE.Vector3[] = [], ledge: THREE.Vector3[] = [], head: THREE.Vector3[] = [];
    const paint = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3,
      patch: typeof slate, value: number, top = false, moss = false) => {
      const dx = a.x + b.x + c.x, dz = a.z + b.z + c.z;
      const distance = Math.max(0.001, Math.hypot(dx, dz));
      for (const v of [a, b, c]) {
        positions.push(p.x + v.x * p.radius, v.y * p.height, p.z + v.z * p.radius);
        const u = top ? v.x : (v.z * dx - v.x * dz) / distance;
        const vertical = top ? v.z : 1 - v.y * 2;
        uvs.push((patch.u + patch.size * u) / 512, 1 - (patch.v + patch.size * vertical) / 512);
        const k = tint * value * (0.70 + 0.30 * v.y);
        if (moss) colours.push(k * 0.85, k * 1.09, k * 0.64);
        else colours.push(k, k * 0.94, k * 1.04);
      }
    };

    // A broad polygonal foot meets the floor at the authored radius. Offset the broken crown
    // towards the high side and tilt the whole upper plane, keeping its highest vertex at y=1.
    for (let i = 0; i < count; i++) {
      const angle = i * 2 * Math.PI / count;
      const x = Math.cos(angle), z = Math.sin(angle);
      foot.push(new THREE.Vector3(x, 0, z));
      const r = 0.80 + roll() * 0.18;
      const y = shoulder + 0.14 * Math.cos(angle - yaw) + roll() * 0.16;
      ledge.push(new THREE.Vector3(x * r, y, z * r));
      const topR = Math.min(breadth + roll() * 0.13, r - drift - 0.04);
      head.push(new THREE.Vector3(x * topR + drift * Math.cos(yaw), 0, z * topR + drift * Math.sin(yaw)));
    }
    const gradient = (v: THREE.Vector3) => v.x * Math.cos(yaw) + v.z * Math.sin(yaw);
    const high = Math.max(...head.map(gradient));
    const hub = new THREE.Vector3(0, 1 - slope * high, 0);
    for (const v of head) v.y = 1 - slope * (high - gradient(v));
    // A chipped shoulder breaks up the transition from the steep faces to the painted crown.
    const rim = head.map((v, i) => {
      const bevel = v.clone().lerp(ledge[i], 0.12 + roll() * 0.15);
      bevel.y = v.y - 0.018 - roll() * 0.036;
      return bevel;
    });

    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const value = 0.88 + roll() * 0.24;
      const basePaint = roll() < 0.5 ? basalt : slate;
      const sidePaint = roll() < 0.5 ? slate : cracked;
      paint(foot[i], ledge[i], ledge[j], basePaint, value * 0.90);
      paint(foot[i], ledge[j], foot[j], basePaint, value * 0.78);
      paint(ledge[i], rim[i], rim[j], sidePaint, value * 1.16);
      paint(ledge[i], rim[j], ledge[j], sidePaint, value * 0.96, false, roll() < 0.13);
      paint(rim[i], head[i], head[j], slate, value * 1.58, true);
      paint(rim[i], head[j], rim[j], slate, value * 1.38, true);
      paint(hub, head[j], head[i], crownPaint, 1.34, true);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}
