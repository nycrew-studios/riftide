import type { GeoBuilder } from './hollowGeo';
import { HOLLOW, mixRgb, rgb, shade, type RGB } from './hollowPalette';
import type { PropBuilders } from './hollowProps';

const stone = rgb(HOLLOW.wallSide);
const edge = rgb(HOLLOW.wallTop);
const dark = rgb(HOLLOW.wallDark);
const iron = rgb(HOLLOW.iron);
const slate = mixRgb(iron, rgb(HOLLOW.cliffDeep), 0.52);
const bronze = rgb(HOLLOW.bronze);
const gold = mixRgb(bronze, rgb(HOLLOW.lantern), 0.48);
const patina = mixRgb(iron, rgb(HOLLOW.waterShallow), 0.42);
const shadow = shade(iron, 0.39);

/** A pair of pointed lancets cut into each face of the lower tower. */
function lancets(g: GeoBuilder, x: number, z: number): void {
  for (let face = 0; face < 4; face++) {
    const yaw = face * Math.PI / 2;
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    for (const mid of [-0.57, 0.57]) {
      const at = (u: number, y: number, depth: number) =>
        [x + dx * depth + dz * (u + mid), y, z + dz * depth - dx * (u + mid)];
      const panel = (width: number, foot: number, tip: number, depth: number, tone: RGB) => {
        const a = at(-width, tip - 0.63, depth), b = at(width, tip - 0.63, depth);
        const c = at(0, tip, depth);
        g.quad(at(-width, foot, depth), at(width, foot, depth), b, a, tone, x, 1, z);
        g.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], tone, x, 1, z);
      };
      panel(0.5, 0.38, 3.79, 2.145, edge);
      panel(0.37, 0.46, 3.53, 2.16, shadow);
      panel(0.08, 0.48, 3.1, 2.17, patina);
      const sill = at(0, 0.27, 2.16);
      g.box(sill[0], sill[1], sill[2], 1.04, 0.2, 0.35, dark, edge, { yaw });
    }
  }
}

function bell(g: GeoBuilder, x: number, z: number): void {
  // The crown hangs from the oak beam. The waist curves out to a bright double lip.
  g.box(x, 7.14, z, 4.1, 0.31, 0.34, rgb(HOLLOW.woodDark), rgb(HOLLOW.woodLight));
  for (const side of [-1, 1]) {
    g.box(x + side * 0.33, 6.81, z, 0.14, 0.68, 0.4, iron, patina);
  }
  g.prism(x, 4.77, z, 0.12, 0.25, 0.18, 8, bronze);
  g.prism(x, 4.95, z, 0.25, 0.1, 0.18, 8, gold);
  g.prism(x, 5.13, z, 0.09, 0.09, 0.25, 8, iron);
  const ring = (y: number, r: number, top: number, next: number, color: RGB) =>
    g.prism(x, y, z, r, next, top - y, 12, color, color, Math.PI / 12);
  ring(5.35, 1.12, 5.44, 1.15, shade(bronze, 0.54));
  ring(5.44, 1.15, 5.57, 1.04, gold);
  ring(5.57, 1.04, 5.75, 0.88, bronze);
  ring(5.75, 0.88, 5.84, 0.86, gold);
  ring(5.84, 0.86, 6.33, 0.69, bronze);
  ring(6.33, 0.69, 6.53, 0.68, mixRgb(patina, bronze, 0.48));
  ring(6.53, 0.68, 6.61, 0.69, gold);
  ring(6.61, 0.69, 6.8, 0.52, bronze);
  ring(6.8, 0.52, 6.89, 0.27, gold);
  ring(6.89, 0.27, 7.15, 0.21, iron);
}

/** Sweep the four slate pitches back from the bell to keep it visible from the court. */
function spire(g: GeoBuilder, x: number, z: number): void {
  g.box(x, 7.35, z, 4.97, 0.26, 3.48, dark, edge);
  g.box(x, 7.61, z, 5.24, 0.13, 3.64, iron, bronze);
  const profile = [
    // Height, half-width, half-depth. The lowest course flares out above the cornice.
    [7.74, 2.6, 1.8], [8.16, 1.92, 1.34], [8.68, 1.37, 0.98],
    [9.32, 0.81, 0.59], [10.13, 0.22, 0.18],
  ];
  for (let face = 0; face < 4; face++) {
    const corner = (i: number, row: number[]) =>
      [x + (i % 4 === 0 || i % 4 === 3 ? -1 : 1) * row[1], row[0], z + (i % 4 < 2 ? 1 : -1) * row[2]];
    for (let k = 0; k < profile.length - 1; k++) {
      const a = corner(face, profile[k]), b = corner(face + 1, profile[k]);
      const c = corner(face, profile[k + 1]), d = corner(face + 1, profile[k + 1]);
      const at = (u: number, v: number) => a.map((p, i) =>
        (p + u * (b[i] - p)) * (1 - v) + (c[i] + u * (d[i] - c[i])) * v);
      const strip = (left: number, right: number, low: number, high: number, col: RGB) =>
        g.quad(at(left, low), at(right, low), at(right, high), at(left, high), col, x, 7, z);
      const seam = 0.038 / profile[k][1];
      const tone = shade(slate, [1.15, 0.94, 1.07, 0.91][k]);
      strip(0, seam, 0, 1, patina);
      strip(1 - seam, 1, 0, 1, bronze);
      strip(seam, 1 - seam, 0, 0.11, k === 0 ? bronze : iron);
      strip(seam, 1 - seam, 0.11, 1, tone);
      // A broken, tapered highlight follows the slope of each slate course.
      const start = 0.14 + ((face * 3 + k * 5) % 7) * 0.08;
      const p = at(start, 0.18), q = at(start + 0.2, 0.18), r = at(start + 0.26, 0.67);
      g.tri(p[0], p[1] + 0.012, p[2], q[0], q[1] + 0.012, q[2], r[0], r[1] + 0.012, r[2],
        shade(tone, 1.34), x, 7, z);
    }
  }
  g.prism(x, 10.1, z, 0.33, 0.21, 0.23, 8, bronze, gold);
  g.prism(x, 10.33, z, 0.13, 0.28, 0.24, 6, patina);
  g.prism(x, 10.57, z, 0.28, 0, 0.43, 6, gold);
}

/** SPEC-0021 AC-79. Keep the 5.4 m square shoreline stamp and the shared solid mesh. */
export function addBelfry(out: PropBuilders, x: number, z: number): void {
  const g = out.solid;
  g.box(x, -4.6, z, 5.4, 2.91, 5.4, rgb(HOLLOW.cliffDeep), rgb(HOLLOW.moss));
  g.box(x, -1.69, z, 5.16, 0.79, 5.16, rgb(HOLLOW.cliff), rgb(HOLLOW.moss), { taper: 0.94 });
  g.box(x, -0.9, z, 4.7, 1.02, 4.7, dark, edge, { taper: 0.96 });
  g.box(x, 0.12, z, 4.25, 3.83, 4.25, stone, dark);
  lancets(g, x, z);
  g.box(x, 3.95, z, 4.35, 0.29, 4.35, dark, stone, { taper: 1.12 });
  g.box(x, 4.24, z, 5.03, 0.26, 5.03, stone, edge);
  g.box(x, 4.5, z, 4.54, 0.08, 4.54, iron, slate);
  for (const dx of [-1, 1]) {
    for (const dz of [-1, 1]) {
      const bx = x + dx * 1.93, bz = z + dz * 1.93;
      g.box(bx, -0.9, bz, 1.27, 1.96, 1.27, dark, edge, { taper: 0.78 });
      g.box(bx, 1.06, bz, 0.88, 2.96, 0.88, stone, edge, { taper: 0.82 });
      const px = x + dx * 1.84, pz = z + dz * 1.54;
      g.box(px, 4.53, pz, 1, 0.43, 1, dark, edge, { taper: 0.84 });
      g.prism(px, 4.96, pz, 0.43, 0.36, 2, 8, stone, edge, Math.PI / 8);
      g.prism(px, 6.91, pz, 0.41, 0.45, 0.12, 8, bronze, gold, Math.PI / 8);
      g.box(px, 7.03, pz, 0.77, 0.41, 0.77, dark, edge, { taper: 1.26 });
      if (dz > 0) {
        g.box(px, 7.44, pz, 0.92, 0.17, 0.92, stone, edge);
        g.prism(px, 7.61, pz, 0.61, 0.12, 0.71, 4, slate, bronze, Math.PI / 4);
        g.prism(px, 8.32, pz, 0.15, 0, 0.25, 4, gold, gold, Math.PI / 4);
        g.box(px, 7.26, z + 0.88, 0.56, 0.29, 1.28, iron, patina);
      }
    }
  }
  bell(g, x, z + 1.53);
  spire(g, x, z - 0.84);
}
