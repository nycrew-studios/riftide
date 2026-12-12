import * as THREE from 'three';

// Two crossed pairs of diamonds, one flat and one tilted toward the camera.
export function impactStarGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const tilt of [0, 0.82]) {
    for (const [x, z] of [[0.14, 0.92], [0.56, 0.11]]) {
      const y = -z * Math.sin(tilt), depth = z * Math.cos(tilt);
      positions.push(0, y, depth, x, 0, 0, 0, -y, -depth,
        0, y, depth, 0, -y, -depth, -x, 0, 0);
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
}

// The nose is the current simulation position. Stretch only the trailing edge:
// a fast shot must not appear to have reached a target or crossed a wall early.
export function projectileGeometry(): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [];
  for (const [x, y] of [[0.13, 0], [0, 0.10]]) {
    positions.push(0, 0, 0, x, y, -0.21, 0, 0, -1,
      0, 0, 0, 0, 0, -1, -x, -y, -0.21);
    for (const v of [1, 0.92, 0.02, 1, 0.02, 0.92]) colors.push(v, v, v);
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}

export type GroundHeight = (x: number, z: number) => number;

export interface Arc {
  x: number;
  y: number; // world height for blades, clearance above sampled terrain for decals
  z: number;
  yaw: number;
  from: number;
  to: number;
  inner: number;
  outer: number;
}

/** Indexed strips: two rails for ground markers, three for a tapered blade with a luminous edge. */
export function stripGeometry(segments: number, rails: number, capacity: number) {
  const count = (segments + 1) * rails * capacity;
  const indices: number[] = [];
  for (let i = 0; i < count; i += rails) {
    if ((i / rails) % (segments + 1) === segments) continue;
    for (let j = i; j < i + rails - 1; j++) {
      indices.push(j, j + 1, j + rails, j + 1, j + rails + 1, j + rails);
    }
  }
  const attribute = () => new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const position = attribute(), color = attribute();
  const geometry = new THREE.BufferGeometry().setAttribute('position', position).setAttribute('color', color);
  geometry.setIndex(indices);
  geometry.setDrawRange(0, 0);
  return { geometry, position, color, segments, rails, capacity };
}

export type Strip = ReturnType<typeof stripGeometry>;

export function writeStrip(
  strip: Strip, index: number, arc: Arc, tint: THREE.Color, intensity: number, ground?: GroundHeight,
) {
  const { segments, rails, position, color } = strip;
  let vertex = index * (segments + 1) * rails;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    // Sim angles are positive toward (-faceZ, faceX), opposite Three's yaw.
    const angle = arc.yaw - (arc.from + (arc.to - arc.from) * t) * Math.PI / 180;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const width = (arc.outer - arc.inner) * (ground ? 1 : 0.04 + 0.96 * Math.sin(Math.PI * t));
    for (let rail = 0; rail < rails; rail++) {
      const rim = rail === rails - 1;
      const radius = rim ? arc.outer : arc.outer - width * (rail === 0 ? 1 : 0.22);
      const x = arc.x + dx * radius, z = arc.z + dz * radius;
      position.setXYZ(vertex, x, arc.y + (ground ? ground(x, z) : 0), z);
      const gain = intensity * (ground ? (rim ? 1 : 0.58) : (0.22 + 0.78 * t) * (rail ? 1 : 0.04));
      const hot = rim && !ground ? 0.52 : 0;
      color.setXYZ(vertex++, (tint.r * (1 - hot) + hot) * gain,
        (tint.g * (1 - hot) + hot) * gain, (tint.b * (1 - hot) + hot) * gain);
    }
  }
}
