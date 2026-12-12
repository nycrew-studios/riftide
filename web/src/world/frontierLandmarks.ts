import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';

type Point = [x: number, y: number, z: number];
type Corner = [x: number, y: number];
type Course = [height: number, radius: number, paintBelow: number];

// Matte pigments. The bright faces are worn metal or broken stone edges.
const ink = 0x262537, shale = 0x50556b, slate = 0x737b92, ash = 0x989cac;
const iron = 0x414454, steel = 0x6f8190, edge = 0xa7b3b7;
const umber = 0x70402f, copper = 0xa65c36, bronze = 0xd18b4c, brass = 0xe5b77a;

/** SPEC-0021 AC-56. Model once in units of the collision radius and height.
 * The arch opening faces the raid camera (+Z) in all four chapels. */
export function createLandmarkGeometry(
  pillars: CompiledVisualManifest['pillars'],
  variant: 'bell' | 'iron',
): THREE.BufferGeometry {
  const points: Point[] = [];
  const paint: number[] = [];
  const tint = new THREE.Color();
  function triangle(a: Point, b: Point, c: Point, color: number, value = 1) {
    points.push(a, b, c);
    tint.setHex(color).multiplyScalar(value);
    for (let i = 0; i < 3; ++i) paint.push(tint.r, tint.g, tint.b);
  }
  function face(a: Point, b: Point, c: Point, d: Point, color: number, value = 1) {
    triangle(a, b, c, color, value);
    triangle(a, c, d, color, value);
  }

  // Closed profile with hand-picked facet values, including a cool shadow
  // on the right and a narrow highlight to the left of the centre line.
  function turn(courses: Course[], sides = 8) {
    const rings = courses.map(([y, radius]) => Array.from({ length: sides }, (_, i): Point => {
      const angle = (i + 0.5) * 2 * Math.PI / sides;
      return [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
    }));
    const last = rings.length - 1;
    for (let i = 0; i < sides; ++i) {
      const j = (i + 1) % sides;
      const value = [0.70, 0.96, 1.12, 0.85, 0.93, 0.74, 0.90, 0.80, 1.0, 0.89][i];
      triangle([0, courses[0][0], 0], rings[0][i], rings[0][j], ink);
      for (let k = 1; k <= last; ++k) {
        const lo = rings[k - 1], hi = rings[k];
        face(lo[i], hi[i], hi[j], lo[j], courses[k][2], value);
      }
      triangle([0, courses[last][0], 0], rings[last][j], rings[last][i], courses[last][2], value);
    }
  }

  // An extruded quadrilateral. Keep the reveal darker than the carved face.
  function block(path: Corner[], back: number, front: number, color: number, side: number) {
    const [a, b, c] = path;
    if ((b[0] - a[0]) * (c[1] - a[1]) < (b[1] - a[1]) * (c[0] - a[0])) path.reverse();
    const at = (z: number) => path.map(([x, y]): Point => [x, y, z]);
    const f = at(front), r = at(back);
    face(f[0], f[1], f[2], f[3], color);
    face(r[3], r[2], r[1], r[0], color);
    for (let i = 0; i < 4; ++i) {
      const j = (i + 1) % 4;
      const top = f[i][0] > f[j][0];
      face(f[i], r[i], r[j], f[j], top ? color : side, top ? 1.16 : 0.87);
    }
  }

  // Splayed foot with a narrow dark recessed course and a bevelled lip.
  turn([[0, 0.99, ink], [0.065, 0.99, shale], [0.11, 0.86, slate],
    [0.14, 0.86, ink], [0.155, 0.96, iron], [0.18, 0.91, ash]]);

  if (variant === 'bell') {
    for (const s of [-1, 1]) {
      const pier = (y: number, h: number, inner: number, outer: number, depth: number, color: number) =>
        block([[s * inner, y], [s * outer, y], [s * outer, h], [s * inner, h]],
          -depth, depth, color, shale);
      pier(0.16, 0.25, 0.52, 0.91, 0.32, shale);
      pier(0.25, 0.60, 0.61, 0.84, 0.21, slate);
      pier(0.25, 0.60, 0.66, 0.75, 0.235, shale);
      pier(0.60, 0.65, 0.54, 0.90, 0.31, ash);
    }

    // Seven individually cut voussoirs, with a deep dropped keystone.
    for (let i = 0; i < 7; ++i) {
      const key = i === 3;
      const start = Math.PI * i / 7 + 0.008, end = Math.PI * (i + 1) / 7 - 0.008;
      const arc = (a: number, outer: boolean): Corner => [
        Math.cos(a) * (outer ? 0.88 : 0.59),
        0.645 + Math.sin(a) * (outer ? (key ? 0.355 : 0.31) : (key ? 0.16 : 0.20)),
      ];
      const depth = key ? 0.31 : 0.235;
      block([arc(start, false), arc(start, true), arc(end, true), arc(end, false)],
        -depth, depth, key ? ash : i % 2 ? slate : 0x636980, shale);
    }

    // A single continuous bronze casting, from the hanging clapper through
    // the hollow underside, flared skirt and shoulder to its suspension pin.
    turn([[0.225, 0.055, ink], [0.26, 0.118, copper], [0.30, 0.068, brass],
      [0.40, 0.055, umber], [0.336, 0.46, ink], [0.336, 0.555, copper],
      [0.365, 0.56, brass], [0.401, 0.47, bronze], [0.49, 0.38, copper],
      [0.62, 0.33, bronze], [0.64, 0.35, umber], [0.658, 0.33, brass],
      [0.718, 0.16, bronze], [0.83, 0.115, iron]], 10);
  } else {
    // Blackened shaft with two heavy forged hoops and a stepped top boss.
    turn([[0.165, 0.72, ink], [0.235, 0.72, steel], [0.265, 0.61, edge],
      [0.70, 0.61, iron], [0.735, 0.73, ink], [0.775, 0.73, steel],
      [0.79, 0.62, edge], [0.855, 0.62, ink], [0.88, 0.84, shale],
      [0.93, 0.84, steel], [0.96, 0.76, edge], [0.96, 0.43, iron],
      [0.98, 0.43, ink], [1, 0.34, bronze]]);
    for (const s of [-1, 1]) {
      for (const z of [-1, 1]) {
        const back = z > 0 ? 0.17 : -0.47;
        block([[s * 0.39, 0.18], [s * 0.86, 0.18], [s * 0.57, 0.86], [s * 0.39, 0.86]],
          back, back + 0.30, steel, iron);
        block([[s * 0.72, 0.18], [s * 0.84, 0.18], [s * 0.55, 0.86], [s * 0.50, 0.86]],
          back - 0.025, back + 0.325, edge, steel);
      }
    }
    // Offset straps slightly where they cross. The raised rivets catch light
    // even when the front of the column faces away from the key light.
    for (const z of [-1, 1]) {
      for (const s of [-1, 1]) {
        const depth = z * (0.63 + s * 0.025);
        block([[-s * 0.45, 0.30], [-s * 0.32, 0.255], [s * 0.45, 0.665], [s * 0.32, 0.71]],
          Math.min(z * 0.52, depth), Math.max(z * 0.52, depth), s > 0 ? slate : steel, ink);
      }
      for (const [x, y] of [[0, 0.482], [-0.36, 0.30], [0.36, 0.30], [-0.36, 0.665], [0.36, 0.665]]) {
        const size = x === 0 ? 0.133 : 0.079;
        const ring = Array.from({ length: 6 }, (_, i): Point => [
          x + size * Math.cos(i * Math.PI / 3), y + size * 0.31 * Math.sin(i * Math.PI / 3), z * 0.59,
        ]);
        for (let i = 0; i < ring.length; ++i) {
          triangle(ring[i], ring[(i + 6 + z) % 6], [x, y, z * 0.78], bronze, i % 2 ? 0.8 : 1.16);
        }
      }
    }
  }

  // Bake each placement into a single, flat-shaded draw for this kit.
  const positions = new Float32Array(pillars.length * points.length * 3);
  const colors = new Float32Array(positions.length);
  let offset = 0;
  for (const p of pillars) {
    colors.set(paint, offset);
    for (const [x, y, z] of points) {
      positions[offset++] = p.x + x * p.radius;
      positions[offset++] = y * p.height;
      positions[offset++] = p.z + z * p.radius;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
