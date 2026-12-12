import * as THREE from 'three';
import type { KayKitArchetype } from './gltfActors';
import type { ActorPalette } from './rig';

export type ElfRole = 'skirmisher' | 'warden' | 'acolyte' | 'keeper';

export function elfRoleFor(archetype: KayKitArchetype | null): ElfRole | null {
  switch (archetype) {
    case 'skeleton_minion': return 'skirmisher';
    case 'skeleton_warrior': return 'warden';
    case 'skeleton_mage': return 'acolyte';
    case 'barbarian': return 'keeper';
    default: return null;
  }
}

const skin = '#9ed5fa', shadow = '#638fc9', ear = '#7186bf';
const snow = '#f4fcff', pearl = '#c7e8ff', silver = '#80b2e1';
const ink = '#121736', indigo = '#353d86', velvet = '#252659';
const lagoon = '#098b9e', turquoise = '#22e4da', crystal = '#82fff3', gold = '#f7c776';

export const elfPalette: ActorPalette = {
  armor: indigo, cloth: velvet, belt: turquoise, cape: lagoon,
  head: skin, pauldron: silver, eye: ink, hasCape: true, hasPauldrons: true,
};

// A-pose coordinates normalized to a 2 m character, +Z forward. The GLBs share
// the same chest/head landmarks. Read the height and joint indices from each mesh.
type Point = [x: number, y: number, z: number];
type Ring = [y: number, width: number, depth: number, z: number, color: string];

class Costume {
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private joints: number[] = [];
  private weights: number[] = [];
  private color = new THREE.Color();
  private scale = 1;
  joint = 0;

  // Keep the original animated legs, arms, fingers and folds. Replace everything
  // above the collar, including the old hoods, masks and horns (also in the ink pass).
  body(src: THREE.BufferGeometry, role: ElfRole): void {
    const { position, skinIndex, skinWeight } = src.attributes;
    if (!src.boundingBox) src.computeBoundingBox();
    this.scale = src.boundingBox!.max.y / 2;
    const mantle = role === 'acolyte' ? lagoon : role === 'keeper' ? indigo : velvet;
    const remap = new Int32Array(position.count).fill(-1);
    const vertex = (i: number): number => {
      if (remap[i] !== -1) return remap[i];
      const id = remap[i] = this.positions.length / 3;
      const x = Math.abs(position.getX(i)) / this.scale;
      const y = position.getY(i) / this.scale;
      const z = position.getZ(i) / this.scale;
      if (y >= 1.54) {
        // Close the cut edge inside the collar and pin it to the chest. The
        // original shoulder tops extend beyond the collar when the arms rise.
        this.positions.push(position.getX(i) * 0.45, 1.51 * this.scale, position.getZ(i) * 0.45);
        this.color.set(indigo).toArray(this.colors, id * 3);
        this.joints.push(this.joint, 0, 0, 0);
        this.weights.push(1, 0, 0, 0);
        return id;
      }
      let dye = indigo;
      if (z < -0.14 && y < 1.36) dye = y < 0.36 ? turquoise : mantle;
      else if (x > 0.37) dye = y < 1.05 ? ink : y < 1.15 ? silver : lagoon;
      else if (y < 0.45) dye = ink;
      else if (y < 0.51) dye = silver;
      else if (y < 0.95) dye = x < 0.11 ? lagoon : velvet;
      else if (y < 1.04) dye = role === 'keeper' ? gold : turquoise;
      else if (y < 1.19) dye = ink;
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      this.color.set(dye).toArray(this.colors, id * 3);
      this.joints.push(skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i));
      this.weights.push(skinWeight.getX(i), skinWeight.getY(i), skinWeight.getZ(i), skinWeight.getW(i));
      return id;
    };
    const index = src.index;
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      if (Math.min(position.getY(a), position.getY(b), position.getY(c)) < 1.54 * this.scale) {
        this.indices.push(vertex(a), vertex(b), vertex(c));
      }
    }
  }

  private triangle(a: Point, b: Point, c: Point, dye: string): void {
    this.color.set(dye);
    for (const [x, y, z] of [a, b, c]) {
      this.indices.push(this.positions.length / 3);
      this.positions.push(x * this.scale, y * this.scale, z * this.scale);
      this.colors.push(this.color.r, this.color.g, this.color.b);
      this.joints.push(this.joint, 0, 0, 0);
      this.weights.push(1, 0, 0, 0);
    }
  }

  /** Stack elliptical sections; the upper ring specifies the dye of each band. */
  loft(rings: Ring[], sides = 10): void {
    const points = rings.map(([y, w, d, z]) => Array.from({ length: sides }, (_, i): Point => {
      const angle = i * Math.PI * 2 / sides;
      return [w * Math.sin(angle), y, z + d * Math.cos(angle)];
    }));
    const last = points.length - 1;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      for (let k = 1; k <= last; k++) {
        const lower = points[k - 1], upper = points[k];
        this.triangle(lower[i], lower[j], upper[j], rings[k][4]);
        this.triangle(lower[i], upper[j], upper[i], rings[k][4]);
      }
      this.triangle([0, rings[0][0], rings[0][3]], points[0][j], points[0][i], rings[0][4]);
      this.triangle([0, rings[last][0], rings[last][3]], points[last][i], points[last][j], rings[last][4]);
    }
  }

  /** A ridged, swept leaf with an off-centre widest point. */
  leaf(base: Point, tip: Point, width: number, depth: number, dye: string, waist = 0.32): void {
    const origin = new THREE.Vector3(...base);
    const end = new THREE.Vector3(...tip);
    const axis = end.clone().sub(origin).normalize();
    const side = new THREE.Vector3().crossVectors(axis, Math.abs(axis.z) > 0.94
      ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)).normalize();
    const front = side.clone().cross(axis);
    const center = origin.lerp(end, waist);
    const rim = [base, center.clone().addScaledVector(side, width).toArray(), tip,
      center.clone().addScaledVector(side, -width).toArray()];
    const high = center.clone().addScaledVector(front, depth).toArray();
    const low = center.clone().addScaledVector(front, -depth).toArray();
    for (let i = 0; i < 4; i++) {
      const a = rim[i], b = rim[(i + 1) % 4];
      this.triangle(a, b, high, dye);
      this.triangle(b, a, low, dye);
    }
  }

  finish(skinned: boolean): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.indices);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    if (skinned) {
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.joints, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weights, 4));
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

function sculptHead(g: Costume, role: ElfRole): void {
  // Narrow chin, slanted dark eye sockets with a bright seam and a sharp nose.
  g.loft([
    [1.585, 0.045, 0.055, 0.086, shadow], [1.65, 0.13, 0.135, 0.056, skin],
    [1.754, 0.197, 0.182, 0.025, skin], [1.89, 0.185, 0.167, 0.015, skin],
    [1.948, 0.116, 0.095, 0, skin],
  ], 12);
  g.leaf([0, 1.705, 0.213], [0, 1.806, 0.198], 0.026, 0.025, skin);
  g.leaf([-0.048, 1.673, 0.192], [0.048, 1.673, 0.192], 0.008, 0.008, shadow, 0.5);
  for (const s of [-1, 1]) {
    g.leaf([s * 0.014, 1.753, 0.207], [s * 0.163, 1.807, 0.14], 0.032, 0.02, ink, 0.45);
    g.leaf([s * 0.033, 1.752, 0.219], [s * 0.13, 1.781, 0.18], 0.011, 0.01, crystal, 0.44);
    // Broad lobes and a recessed indigo fold emphasize the sweep from above.
    g.leaf([s * 0.115, 1.694, 0.026], [s * 0.55, 1.996, -0.22], 0.086, 0.068, skin, 0.25);
    g.leaf([s * 0.181, 1.725, 0.066], [s * 0.455, 1.93, -0.144], 0.044, 0.029, ear);
    g.leaf([s * 0.217, 1.748, 0.05], [s * 0.24, 1.642, 0.054], 0.024, 0.024,
      role === 'keeper' ? gold : turquoise);
  }

  // White crest swept away from the forehead. Keep the silhouette open at ear level.
  g.loft([
    [1.793, 0.17, 0.13, -0.068, silver], [1.858, 0.214, 0.229, -0.021, pearl],
    [1.958, 0.202, 0.224, -0.065, snow], [2.028, 0.12, 0.148, -0.109, snow],
  ]);
  g.leaf([-0.12, 1.814, 0.194], [0.116, 2.075, -0.39], 0.132, 0.106, snow, 0.48);
  for (const s of [-1, 1]) {
    g.leaf([s * 0.106, 1.88, 0.104], [s * 0.212, 1.687, 0.083], 0.056, 0.063, pearl);
    g.leaf([s * 0.136, 1.84, 0.103], [s * 0.157, 1.96, -0.42], 0.092, 0.098, snow, 0.42);
    const long = role === 'acolyte' || role === 'keeper';
    g.leaf([s * 0.099, 1.968, -0.126], [s * 0.15, long ? 1.23 : 1.65, -0.342],
      0.109, 0.106, pearl);
  }
  if (role === 'skirmisher') {
    g.leaf([0, 1.93, -0.17], [-0.08, 1.814, -0.638], 0.112, 0.115, pearl, 0.43);
    g.leaf([0, 1.838, -0.238], [0, 2.038, -0.268], 0.113, 0.09, lagoon, 0.5);
    return;
  }
  const royal = role === 'keeper';
  g.loft([[1.842, 0.218, 0.24, -0.021, ink], [1.904, 0.229, 0.25, -0.025, royal ? gold : indigo]]);
  g.leaf([0, 1.797, 0.222], [0, 1.971, 0.222], 0.048, 0.035, turquoise, 0.5);
  if (royal) {
    // Five glacial spires set into a gold diadem, tallest at the centre.
    for (const n of [-2, -1, 0, 1, 2]) {
      const z = 0.2 - 0.045 * n * n;
      const y = 2.43 - 0.087 * Math.abs(n);
      g.leaf([0.08 * n, 1.85, z], [0.177 * n, y, z - 0.116], 0.086, 0.074, indigo);
      g.leaf([0.084 * n, 1.917, z + 0.05], [0.177 * n, y, z - 0.086], 0.054, 0.046, crystal);
    }
  }
}

function sculptRegalia(g: Costume, role: ElfRole): void {
  const heavy = role === 'warden' || role === 'keeper';
  const royal = role === 'keeper';
  const trim = royal ? gold : silver;
  const w = heavy ? 0.41 : 0.313;
  g.loft([
    [1.292, w * 0.68, 0.174, 0, velvet], [1.463, w, 0.262, 0, indigo],
    [1.516, w, 0.265, 0, trim], [1.568, w * 0.76, 0.216, 0, lagoon],
    [1.607, 0.125, 0.123, 0, turquoise],
  ]);
  g.leaf([0, 1.159, 0.235], [0, 1.579, 0.228], 0.127, 0.063, velvet, 0.66);
  g.leaf([0, 1.294, 0.278], [0, 1.565, 0.268], 0.079, 0.052, turquoise, 0.55);
  g.leaf([0, 1.373, 0.32], [0, 1.536, 0.299], 0.039, 0.028, crystal, 0.55);
  for (const s of [-1, 1]) {
    g.leaf([0, 1.33, 0.25], [s * w, 1.55, 0.106], 0.041, 0.035, trim, 0.6);
    if (heavy) {
      // Deep overlapping pauldrons and outward-pointing ice fins.
      g.leaf([s * 0.21, 1.473, 0], [s * 0.607, 1.32, -0.046], 0.161, 0.224, indigo, 0.53);
      g.leaf([s * 0.22, 1.539, 0], [s * 0.645, 1.481, -0.052], 0.115, 0.237, trim, 0.54);
      g.leaf([s * 0.217, 1.52, 0], [s * 0.724, 1.68, -0.164], 0.121, 0.21, lagoon, 0.42);
      g.leaf([s * 0.336, 1.544, 0.112], [s * 0.724, 1.68, -0.164], 0.067, 0.11, crystal);
      if (royal) {
        g.leaf([s * 0.23, 1.316, -0.166], [s * 0.81, 1.87, -0.372], 0.121, 0.119, silver);
        g.leaf([s * 0.23, 1.465, -0.166], [s * 0.638, 1.98, -0.375], 0.093, 0.12, turquoise);
      }
    } else if (role === 'acolyte') {
      // High fluted crescent collar with trailing temple stoles.
      g.leaf([0, 1.32, -0.201], [s * 0.362, 1.918, -0.397], 0.196, 0.112, indigo, 0.47);
      g.leaf([s * 0.21, 1.469, 0], [s * 0.395, 1.85, -0.414], 0.095, 0.082, turquoise);
      g.leaf([s * 0.261, 1.55, 0.136], [s * 0.155, 0.8, 0.275], 0.072, 0.037, lagoon, 0.22);
    }
  }
  if (role === 'skirmisher') {
    g.leaf([-0.14, 1.554, -0.146], [-0.534, 1.21, -0.682], 0.109, 0.049, turquoise);
    g.leaf([-0.109, 1.521, -0.149], [-0.25, 1.062, -0.547], 0.091, 0.036, lagoon);
  }
}

/** Fallback for an unavailable GLB: the same head in instanced head-socket space. */
export function elfHeadGear(role: ElfRole): THREE.BufferGeometry {
  const g = new Costume();
  sculptHead(g, role);
  return g.finish(false).translate(0, -1.746, 0).scale(1.1, 1.1, 1.1);
}

/** One cached replacement per enemy GLB, sharing the original skeleton and draw call. */
export class FrostveilCostumes {
  private readonly cache = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();

  fit(mesh: THREE.SkinnedMesh, role: ElfRole): boolean {
    const src = mesh.geometry;
    let geo = this.cache.get(src);
    if (!geo) {
      const bones = mesh.skeleton.bones;
      const head = bones.findIndex(b => b.name === 'head');
      const chest = bones.findIndex(b => b.name === 'chest');
      if (head < 0 || chest < 0 || !src.attributes.skinIndex || !src.attributes.skinWeight) return false;
      const g = new Costume();
      g.joint = chest;
      g.body(src, role);
      sculptRegalia(g, role);
      g.joint = head;
      sculptHead(g, role);
      geo = g.finish(true);
      geo.name = `frostveil_${role}`;
      this.cache.set(src, geo);
    }
    mesh.geometry = geo;
    return true;
  }

  dispose(): void {
    for (const geo of this.cache.values()) geo.dispose();
    this.cache.clear();
  }
}
