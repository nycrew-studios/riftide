import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';

const tau = 2 * Math.PI;
const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
type Point = THREE.Vector3;
const ink = 0x292333, bark = 0x795044, wood = 0xb77b55, heart = 0xe1aa70;
const slate = 0x635969, shale = 0x82778a, moss = 0x839052;
// Underside, folded edge, leaf plane and sunlit tips. Keep the brightest accents on the centre tree.
const foliage = [
  [0x233537, 0x375448, 0x58815e, 0x91af74, 0xc6d88d],
  [0x282d3b, 0x344948, 0x527769, 0x80a691, 0xbad0a2],
  [0x323039, 0x485439, 0x6d8949, 0xa3b75e, 0xdbd887],
];

/** A single batch of rooted trees. Work in the unit cylinder of each authored cover site. */
export function createGroveGeometry(pillars: CompiledVisualManifest['pillars'], leafSites: CompiledVisualManifest['pillars'] = []): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [];
  const color = new THREE.Color();
  for (const site of pillars) {
    let seed = Math.imul(Math.round(site.x * 100), 73856093) ^ Math.imul(Math.round(site.z * 100), 19349663);
    const roll = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const elder = site.radius > 1.5;
    // Leave an opening towards the camera to show the low tree's fork above the roots.
    const yaw = (roll() - 0.5) * (elder ? 0.76 : 2.7);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const bend = roll() < 0.5 ? 1 : -1;
    const light = elder ? 1.08 : 0.77 + roll() * 0.23;
    const face = (a: Point, b: Point, c: Point, paint: number, value = 1) => {
      color.setHex(paint).multiplyScalar(value * light);
      for (const v of [a, b, c]) {
        positions.push(site.x + (v.x * cos - v.z * sin) * site.radius, v.y * site.height,
          site.z + (v.z * cos + v.x * sin) * site.radius);
        colors.push(color.r, color.g, color.b);
      }
    };
    // Split the face into a tapered brush mark and its field. No overlapping decals.
    const stroke = (a: Point, b: Point, c: Point, paint: number, mark: number, width: number) => {
      const d = b.clone().lerp(c, width);
      face(a, b, d, mark);
      face(a, d, c, paint);
    };
    const radial = (angle: number, r: number, y: number, side = 0) =>
      point(r * Math.cos(angle) - side * Math.sin(angle), y, r * Math.sin(angle) + side * Math.cos(angle));

    // Faceted stone lodged between the roots, with broken upper edges and small moss shelves.
    const rootCount = elder ? 8 : 6;
    const phase = roll() * tau;
    for (let i = 0; i < rootCount; i++) {
      const angle = phase + tau * i / rootCount;
      const knee = 0.54 + roll() * 0.17;
      const height = (elder ? 0.23 : 0.14) * (0.8 + roll() * 0.4);
      const twist = (roll() - 0.5) * 0.17;
      const tip = radial(angle, 1, 0);
      const joint = radial(angle, 0.16, height * 1.85);
      const ridge = radial(angle, knee, height * 0.68, twist);
      const shoulder = radial(angle, knee, height * 0.56, twist + 0.07);
      const near = radial(angle, 0.31, 0, 0.19);
      const far = radial(angle, 0.31, 0, -0.19);
      const left = radial(angle, knee, 0, twist + 0.14);
      const right = radial(angle, knee, 0, twist - 0.14);
      face(joint, near, left, bark);
      face(joint, left, shoulder, wood, 0.74);
      face(joint, shoulder, ridge, i % 3 ? wood : moss);
      stroke(joint, ridge, right, bark, ink, 0.18);
      face(joint, right, far, ink);
      face(shoulder, left, tip, bark);
      face(ridge, shoulder, tip, wood);
      face(right, ridge, tip, bark, 0.62);

      const center = radial(angle + Math.PI / rootCount, 0.60 + roll() * 0.07, 0);
      const size = 0.18 + roll() * 0.14;
      const top = center.clone().setY(height * (0.65 + roll() * 0.6));
      const base: Point[] = [], edge: Point[] = [];
      for (let j = 0; j < 5; j++) {
        const dir = angle + j * tau / 5;
        base.push(radial(dir, size, 0).add(center));
        edge.push(radial(dir, size * (0.56 + roll() * 0.32), top.y * (0.65 + roll() * 0.3)).add(center));
      }
      for (let j = 0; j < 5; j++) {
        const k = (j + 1) % 5;
        face(base[j], edge[j], edge[k], j % 2 ? slate : shale);
        face(base[j], edge[k], base[k], slate, 0.66);
        face(top, edge[k], edge[j], j < 3 && i % 3 ? moss : shale, 0.8 + roll() * 0.38);
      }
    }

    // Bent, tapering limbs. Pitch the rings of the branches to keep them thick across the fork.
    const limb = (path: Point[], radii: number[], sides: number, pitch = 0) => {
      let previous: Point[] = [];
      for (let j = 0; j < path.length; j++) {
        const ring = Array.from({ length: sides }, (_, i) => {
          const offset = radial(tau * i / sides + phase + 0.22 * j, radii[j] * (0.85 + roll() * 0.15), 0);
          offset.y -= offset.x * pitch;
          return offset.add(path[j]);
        });
        if (j) {
          for (let i = 0; i < sides; i++) {
            const k = (i + 1) % sides;
            const grain = i % 3 === 0 ? wood : bark;
            stroke(previous[i], ring[i], ring[k], grain, i % 3 === 0 ? heart : ink, 0.09 + roll() * 0.13);
            face(previous[i], ring[k], previous[k], grain, 0.68);
          }
        }
        previous = ring;
      }
    };
    const fork = elder ? 0.36 : 0.44 + roll() * 0.09;
    const lean = bend * (0.09 + roll() * 0.09);
    const back = elder ? -0.37 : -0.19;
    limb([point(0, 0, 0), point(-lean * 0.6, fork * 0.42, 0.06), point(lean, fork, -0.04),
      point(-lean, 0.72, back)], [0.51, 0.34, 0.22, 0.14], 9);

    // Layered masses of folded leaves, with a dark, irregular skirt and angled sage highlights.
    const crown = (x: number, z: number, y: number, radius: number, depth: number, palette: number, sides: number) => {
      const [shadow, fold, mid, lit, tip] = foliage[palette];
      const bud = point(x + radius * 0.13 * bend, y, z - radius * 0.11);
      const low = point(x, y - depth, z);
      const skirt: Point[] = [], rim: Point[] = [], ridge: Point[] = [];
      const offset = roll() * tau;
      for (let i = 0; i < sides; i++) {
        const a = offset + i * tau / sides;
        const width = radius * (0.75 + roll() * 0.25);
        const h = y - depth * (0.41 + roll() * 0.22);
        const leaf = (angle: number, r: number, level: number) =>
          point(x + r * Math.cos(angle), level, z + r * Math.sin(angle) * 0.84);
        skirt.push(leaf(a, width * 0.86, h - depth * 0.21));
        rim.push(leaf(a, width, h));
        ridge.push(leaf(a + 0.17, width * (0.48 + roll() * 0.2), y - depth * (0.11 + roll() * 0.12)));
      }
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        face(low, skirt[i], skirt[j], shadow);
        face(skirt[i], rim[i], rim[j], fold);
        face(skirt[i], rim[j], skirt[j], shadow);
        stroke(rim[i], ridge[i], ridge[j], mid, i % 3 ? fold : lit, 0.22);
        face(rim[i], ridge[j], rim[j], i % 2 ? mid : fold);
        stroke(bud, ridge[j], ridge[i], i % 3 ? lit : mid, i % 3 ? tip : fold, i % 2 ? 0.29 : 0.11);
      }
    };
    const hue = elder ? 0 : Math.floor(roll() * 3);
    for (const side of [-1, 1]) {
      const high = side === bend;
      const level = (elder ? 0.75 : 0.79) + (high ? 0.09 : -0.04) + roll() * 0.05;
      const x = side * (0.50 + roll() * 0.06), z = elder ? -0.05 : 0.08;
      const depth = elder ? 0.42 : 0.40;
      limb([point(lean, fork - 0.08, -0.04), point(x * 0.78, level - depth * 0.67, z + 0.12),
        point(x, level - depth * 0.35, z)], [0.16, 0.115, 0.07], 5, side * 0.5);
      crown(x, z, level, 0.43, depth, (hue + (high ? 1 : 2)) % 3, 7);
    }
    if (!elder) {
      crown(0.15 * bend, 0.50, 0.73, 0.42, 0.29, hue, 7);
      crown(-0.30 * bend, -0.47, 0.85, 0.40, 0.35, (hue + 1) % 3, 7);
    }
    if (elder) {
      crown(-0.46 * bend, -0.47, 0.88, 0.32, 0.39, 0, 6);
      crown(0.44 * bend, -0.5, 0.78, 0.30, 0.32, 1, 6);
    }
    crown(-lean, back, 1, elder ? 0.54 : 0.66, elder ? 0.50 : 0.4, hue, 9);
  }
  // Low folded leaves break the contact line. They share the tree batch.
  for (const p of leafSites) {
    const phase = Math.sin(12.71 * p.x + 3.19 * p.z) * 57;
    for (let cluster = 0; cluster < 5; cluster++) {
      const theta = phase + cluster * 1.53;
      const reach = p.radius * (0.84 + 0.11 * Math.sin(theta));
      const x = p.x + reach * Math.cos(theta), z = p.z + reach * Math.sin(theta);
      for (let n = 0; n < 7; n++) {
        const a = n * 2.4 + theta;
        const h = 0.12 + 0.105 * (1 + Math.cos(n * 14 + phase));
        const dx = -0.086 * Math.sin(a), dz = 0.086 * Math.cos(a);
        const length = h * 1.25;
        const tx = x + length * Math.cos(a), tz = z + length * Math.sin(a);
        const mx = (x + tx) * 0.5, mz = (z + tz) * 0.5;
        const leaf = (v: number, y: number, w: number, pigment: number) => {
          positions.push(v, y, w);
          color.setHex(pigment);
          colors.push(color.r, color.g, color.b);
        };
        leaf(x, 0.01, z, 0x172834);
        leaf(mx + dx, h * 0.58, mz + dz, 0x435431);
        leaf(tx, h, tz, 0x91a44d);
        leaf(x, 0.01, z, 0x2f422f);
        leaf(tx, h, tz, n % 3 ? 0xc7cc71 : 0x9bbd81);
        leaf(mx - dx, h * 0.72, mz - dz, 0x798948);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}
