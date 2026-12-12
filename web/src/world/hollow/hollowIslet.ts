import { HOLLOW, makeRng, mixRgb, rand, rgb, shade, type RGB, type Rng } from './hollowPalette';
import { addGrass, type PropBuilders } from './hollowProps';
import type { DistanceMask } from './hollowShore';
import { WATER_Y } from './hollowWater';

type Point = [number, number, number];
const dark = rgb(HOLLOW.cliffDeep);
const limestone = rgb(HOLLOW.rimTop);
const lichen = rgb(HOLLOW.mossBright);
const moss = rgb(HOLLOW.moss);
const ink = rgb(HOLLOW.iron);

/** SPEC-0021 AC-79. The water cuts back the lower course. The upper lip has a broken bevel. */
function ledge(
  out: PropBuilders, shore: DistanceMask, rng: Rng,
  x: number, top: number, z: number, size: number, yaw: number,
  side: RGB, cap: RGB, mossy: boolean, main: boolean,
): void {
  const geo = out.solid;
  const n = (main ? 9 : 6) + Math.floor(rng() * 3);
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const rise = top - WATER_Y;
  const inset = Math.min(0.16, size * 0.08, rise * 0.22);
  const rim = Array.from({ length: n }, (_, i) => {
    const angle = (i + rand(rng, -0.19, 0.19)) * 2 * Math.PI / n;
    const radius = size * rand(rng, 0.86, 1.1);
    const dx = Math.cos(angle) * radius, dz = Math.sin(angle) * radius * 0.87;
    const point = (k: number, y: number): Point => [x + (dx * cs + dz * sn) * k, y, z + (dz * cs - dx * sn) * k];
    const seam = top - rise * rand(rng, 0.43, 0.67);
    return {
      foot: point(1.14, WATER_Y - 0.58),
      wet: point(1.07, WATER_Y + rise * rand(rng, 0.11, 0.21)),
      base: point(0.94, seam - rise * 0.055),
      lip: point(1, seam),
      edge: point(1.02, top - inset * rand(rng, 0.8, 1.4)),
      crest: point(rand(rng, 0.85, 0.96), top),
    };
  });

  shore.stampDisc(x, z, size * 0.76);
  const wash = rng() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const a = rim[i], b = rim[(i + 1) % n];
    const tone = rand(rng, 0.8, 1.12);
    const face = (p: Point, q: Point, r: Point, s: Point, color: RGB) =>
      geo.quad(p, q, r, s, shade(color, tone), x, top - rise * 0.5, z);
    face(a.foot, b.foot, b.wet, a.wet, shade(dark, 0.66));
    face(a.wet, b.wet, b.base, a.base, dark);
    face(a.base, b.base, b.lip, a.lip, ink);
    face(a.lip, b.lip, b.edge, a.edge, side);
    face(a.edge, b.edge, b.crest, a.crest, mixRgb(side, limestone, 0.52));
    const stain = Math.cos(wash + i * 2 * Math.PI / n);
    const cover = mossy ? mixRgb(cap, lichen, 0.2 + stain * 0.14) : mixRgb(cap, side, 0.33 + stain * 0.21);
    geo.tri(...a.crest, ...b.crest, x, top, z, shade(cover, rand(rng, 0.94, 1.04)), x, top - 1, z);
    // Fit the foam to each facet, including the smaller shelf.
    const mx = (a.wet[0] + b.wet[0]) * 0.5, mz = (a.wet[2] + b.wet[2]) * 0.5;
    shore.stampDisc(x + (mx - x) * 0.7, z + (mz - z) * 0.7, size * 0.33);
    if (!main) continue;

    // A pair of tapering brush marks on the crown, following the break in the rock.
    const stroke = (t: number, k: number, h: number): Point => [
      x + ((1 - t) * a.crest[0] + t * b.crest[0] - x) * k, top + h,
      z + ((1 - t) * a.crest[2] + t * b.crest[2] - z) * k,
    ];
    if (i % 3 === 0) {
      geo.tri(...stroke(0.17, 0.99, 0.013), ...stroke(0.24, 1, 0.013), ...stroke(0.56, 0.47, 0.013),
        shade(side, 0.58), x, top - 1, z);
    }
    const tint = mossy || stain < -0.5 ? moss : limestone;
    geo.quad(stroke(0.4, 0.87, 0.018), stroke(0.68, 0.97, 0.018), stroke(0.91, 0.91, 0.018),
      stroke(0.81, rand(rng, 0.48, 0.76), 0.018), mixRgb(cover, tint, 0.62), x, top - 1, z);
    if (mossy && i % 2 === 0) {
      const [gx, gy, gz] = stroke(0.55, 0.71, 0);
      addGrass(out, rng, gx, gy, gz, rand(rng, 0.82, 1.4));
      // Carry the green across the bevel, with short overlapping trails down the face.
      const drape = (t: number, depth: number): Point => [
        x + ((1 - t) * a.edge[0] + t * b.edge[0] - x) * 1.025, top - depth,
        z + ((1 - t) * a.edge[2] + t * b.edge[2] - z) * 1.025,
      ];
      const tint = mixRgb(moss, lichen, rng() * 0.46);
      geo.quad(stroke(0.14, 0.84, 0.032), stroke(0.68, 0.93, 0.032), drape(0.75, inset * 0.36),
        drape(0.09, inset * 0.36), tint, x, top - 1, z);
      for (let j = 0; j < 3; j++) {
        const t = 0.09 + j * 0.22;
        const length = Math.min(rise * 0.63, size * rand(rng, 0.14, 0.4));
        geo.quad(drape(t, inset * 0.36), drape(t + 0.22, inset * 0.36), drape(t + 0.17, length),
          drape(t + 0.04, length * 0.81), shade(tint, 0.62 + j * 0.15), x, top - rise * 0.5, z);
      }
    }
  }
}

/** Keep the detail generator independent of tree, column, boat and lily placement. */
export function addIslet(
  out: PropBuilders, shore: DistanceMask, x: number, top: number, z: number,
  size: number, yaw: number, side: RGB, cap: RGB, mossy: boolean, stepAngle: number,
): void {
  const rng = makeRng(`ledge:${x}:${z}`);
  ledge(out, shore, rng, x, top, z, size, yaw, side, cap, mossy, true);
  const dx = Math.cos(stepAngle), dz = Math.sin(stepAngle);
  const sx = x + dx * size * 0.9, sz = z + dz * size * 0.8;
  ledge(out, shore, rng, sx, top - 0.5, sz, size * 0.57, yaw + 0.3, dark, side, false, false);
  // A broken fan of smaller rocks on one flank. Keep the opposite edge sheer.
  const count = 2 + Math.floor(rng() * 4);
  for (let i = 0; i < count; i++) {
    const a = stepAngle + 0.84 + i * 0.44;
    const d = size * rand(rng, 0.92, 1.22);
    const bx = x + d * Math.cos(a), bz = z + d * Math.sin(a);
    const r = size * rand(rng, 0.13, 0.27);
    out.solid.blob(bx, WATER_Y, bz, r, r * 1.32, r * 0.94, side, rng, 0.18);
    shore.stampDisc(bx, bz, r * 0.88);
  }
}
