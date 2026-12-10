import * as THREE from 'three';
import { type RGB, type Rng, shade } from './hollowPalette';

export interface BoxOpts {
  /** Rotation about the vertical axis through the box centre, radians. */
  yaw?: number;
  /** Scale of the top face relative to the bottom (1 = straight sides). */
  taper?: number;
  /** Lean of the top face along local X / Z, metres. */
  leanX?: number;
  leanZ?: number;
  /** Emit the underside (default false: almost nothing is seen from below). */
  bottom?: boolean;
}

/**
 * Accumulates flat-shaded, vertex-coloured triangles for one merged mesh.
 * Every shape is convex, so faces are wound outward by testing against the shape's centre.
 */
export class GeoBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];

  get triangleCount(): number {
    return this.pos.length / 9;
  }

  /** One triangle, wound so its normal points away from (ox, oy, oz). */
  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    c: RGB,
    ox: number, oy: number, oz: number
  ): void {
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    nx /= len; ny /= len; nz /= len;
    const mx = (ax + bx + cx) / 3 - ox;
    const my = (ay + by + cy) / 3 - oy;
    const mz = (az + bz + cz) / 3 - oz;
    if (nx * mx + ny * my + nz * mz < 0) {
      this.pos.push(ax, ay, az, cx, cy, cz, bx, by, bz);
      nx = -nx; ny = -ny; nz = -nz;
    } else {
      this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    }
    for (let i = 0; i < 3; i++) {
      this.nor.push(nx, ny, nz);
      this.col.push(c[0], c[1], c[2]);
    }
  }

  /** A planar quad a-b-c-d (in order round the face), facing away from (ox, oy, oz). */
  quad(a: number[], b: number[], c: number[], d: number[], col: RGB, ox: number, oy: number, oz: number): void {
    this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col, ox, oy, oz);
    this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col, ox, oy, oz);
  }

  /** A horizontal quad facing up, for floors and water-level discs. */
  floorQuad(x0: number, z0: number, x1: number, z1: number, y: number, col: RGB): void {
    this.quad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], col, (x0 + x1) / 2, y - 1, (z0 + z1) / 2);
  }

  /**
   * A box standing on y0: sx wide (local X), sy tall, sz deep (local Z), centred on (cx, cz).
   * `top` colours the upward face, `side` the four walls.
   */
  box(
    cx: number, y0: number, cz: number,
    sx: number, sy: number, sz: number,
    side: RGB, top: RGB = side,
    opts: BoxOpts = {}
  ): void {
    const yaw = opts.yaw ?? 0;
    const taper = opts.taper ?? 1;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const hx = sx / 2, hz = sz / 2;
    const y1 = y0 + sy;
    const lx = opts.leanX ?? 0, lz = opts.leanZ ?? 0;
    const corner = (lxv: number, lzv: number, y: number): number[] => [
      cx + lxv * cs + lzv * sn,
      y,
      cz - lxv * sn + lzv * cs,
    ];
    const b = [corner(-hx, -hz, y0), corner(hx, -hz, y0), corner(hx, hz, y0), corner(-hx, hz, y0)];
    const t = [
      corner(-hx * taper + lx, -hz * taper + lz, y1),
      corner(hx * taper + lx, -hz * taper + lz, y1),
      corner(hx * taper + lx, hz * taper + lz, y1),
      corner(-hx * taper + lx, hz * taper + lz, y1),
    ];
    const oy = y0 + sy / 2;
    this.quad(t[0], t[1], t[2], t[3], top, cx, oy, cz);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(b[i], b[j], t[j], t[i], side, cx, oy, cz);
    }
    if (opts.bottom) this.quad(b[0], b[1], b[2], b[3], side, cx, oy, cz);
  }

  /**
   * An n-sided prism / frustum standing on y0: radius r0 at the foot, r1 at the head.
   * r1 = 0 makes a cone.
   */
  prism(
    cx: number, y0: number, cz: number,
    r0: number, r1: number, h: number, segs: number,
    side: RGB, top: RGB = side,
    yaw = 0
  ): void {
    const y1 = y0 + h;
    const oy = y0 + h / 2;
    for (let i = 0; i < segs; i++) {
      const a0 = yaw + (i / segs) * Math.PI * 2;
      const a1 = yaw + ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const b0 = [cx + c0 * r0, y0, cz + s0 * r0];
      const b1 = [cx + c1 * r0, y0, cz + s1 * r0];
      if (r1 <= 1e-4) {
        this.tri(b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], cx, y1, cz, side, cx, oy, cz);
        continue;
      }
      const t0 = [cx + c0 * r1, y1, cz + s0 * r1];
      const t1 = [cx + c1 * r1, y1, cz + s1 * r1];
      this.quad(b0, b1, t1, t0, side, cx, oy, cz);
      this.tri(t0[0], t0[1], t0[2], t1[0], t1[1], t1[2], cx, y1, cz, top, cx, y0, cz);
    }
  }

  /**
   * A faceted lump (canopy, bush, rock): an icosahedron squashed to (rx, ry, rz) with its
   * corners nudged about. Upward faces are lit a little brighter, as if painted.
   */
  blob(
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    col: RGB, rng: Rng,
    jitter = 0.2
  ): void {
    const verts = ICO_VERTS.map(([x, y, z]) => {
      const k = 1 + (rng() - 0.5) * 2 * jitter;
      return [cx + x * rx * k, cy + y * ry * k, cz + z * rz * k];
    });
    for (const [i, j, k] of ICO_FACES) {
      const a = verts[i], b = verts[j], c = verts[k];
      const upness = ((a[1] + b[1] + c[1]) / 3 - cy) / Math.max(1e-4, ry);
      const tone = shade(col, 0.84 + 0.2 * Math.max(-0.6, Math.min(1, upness)) + (rng() - 0.5) * 0.07);
      this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], tone, cx, cy, cz);
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

// Unit icosahedron (12 corners, 20 faces).
const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_NORM = Math.hypot(1, PHI);
const ICO_VERTS: ReadonlyArray<readonly [number, number, number]> = (
  [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
    [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
    [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
  ] as const
).map(([x, y, z]) => [x / ICO_NORM, y / ICO_NORM, z / ICO_NORM] as const);
const ICO_FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];
