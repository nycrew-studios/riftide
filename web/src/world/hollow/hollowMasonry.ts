import type { GeoBuilder } from './hollowGeo';
import type { WallRun } from './hollowGrid';
import { HOLLOW, makeRng, mixRgb, rgb, shade, type RGB } from './hollowPalette';

const slate = mixRgb(rgb(HOLLOW.wallDark), rgb(HOLLOW.cliff), 0.6);
const stone = rgb(HOLLOW.wallSide);
const dry = rgb(HOLLOW.wallTop);
const moss = rgb(HOLLOW.moss);
const lichen = rgb(HOLLOW.mossBright);
const joint = shade(rgb(HOLLOW.cliffDeep), 0.74);

/** A shallow bevel gives the coping a bright rim and keeps a darker lip underneath. */
export function coping(
  geo: GeoBuilder, x: number, z: number, sx: number, sz: number,
  y: number, height: number, side: RGB, top: RGB
): void {
  const bevel = Math.min(height * 0.55, 0.075);
  const rect = (level: number, inset: number) => {
    const dx = sx * 0.5 - inset, dz = sz * 0.5 - inset;
    return [[x - dx, level, z - dz], [x + dx, level, z - dz],
      [x + dx, level, z + dz], [x - dx, level, z + dz]];
  };
  const foot = rect(y, 0);
  const rim = rect(y + height - bevel, 0);
  const crown = rect(y + height, bevel);
  const highlight = shade(mixRgb(top, dry, 0.32), 1.2);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    geo.quad(foot[i], foot[j], rim[j], rim[i], side, x, y, z);
    geo.quad(rim[i], rim[j], crown[j], crown[i], highlight, x, y, z);
  }
  geo.quad(crown[0], crown[1], crown[2], crown[3], top, x, y, z);
}

/** Project courses from a recessed solid core. The outermost stones stay inside the wall's 0.4 m half-width. */
export function masonry(
  geo: GeoBuilder, run: WallRun, start: number, length: number, height: number, tint: number, ruined: boolean
): void {
  // Decoration has its own sequence. The existing heights, ruins and lanterns keep their map seed.
  const rng = makeRng(`ashlar:${run.ax}:${run.az}:${start}:${run.horizontal}`);
  const horizontal = run.horizontal;
  const x = run.ax + (horizontal ? start + length / 2 : 0);
  const z = run.az + (horizontal ? 0 : start + length / 2);
  const low = run.style === 'parapet';
  const base = low ? 0 : 0.42;
  const top = low ? height : height - 0.17;
  const rows = low ? 1 : ruined ? 2 : 3;
  const runBox = (at: number, len: number, y: number, h: number, depth: number, side: RGB, lid: RGB) => {
    if (horizontal) geo.box(run.ax + at + len / 2, y, z, len, h, depth, side, lid);
    else geo.box(x, y, run.az + at + len / 2, depth, h, len, side, lid);
  };
  runBox(start, length, base, top - base, 0.60, shade(joint, tint), joint);
  const pier = !low && !ruined && Math.round(start / 2) % 3 === 0;
  if (pier) {
    runBox(start + 0.02, 0.36, base, top - base, 0.78, shade(slate, 1.24 * tint), slate);
    runBox(start + 0.01, 0.40, top - 0.30, 0.14, 0.8, shade(dry, 0.65 * tint), dry);
  }
  const from = start + (pier ? 0.38 : 0);
  const end = start + length;
  for (let row = 0; row < rows; row++) {
    const y0 = base + row * (top - base) / rows;
    const y1 = base + (row + 1) * (top - base) / rows;
    const split = row % 2 === 1 || (low && rng() < 0.55);
    const seam = from + (end - from) * (0.38 + rng() * 0.24);
    const n = split ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const a = (i === 0 ? from : seam) + 0.024;
      const b = (i === n - 1 ? end : seam) - 0.024;
      const depth = 0.35 + rng() * 0.035;
      const colour = shade(mixRgb(slate, stone, rng() * 0.45),
        tint * (0.78 + rng() * 0.32) * (row === 0 ? 0.83 : 1));
      const edge = mixRgb(colour, dry, 0.37);
      const weathered = rng() < (row === 0 ? 0.28 : 0.12);
      // The camera always looks north. The solid core closes the unseen north faces.
      for (let sign = horizontal ? 1 : -1; sign <= 1; sign += 2) {
        const pt = (at: number, y: number, offset = depth) => horizontal
          ? [run.ax + at, y, z + sign * offset]
          : [x + sign * offset, y, run.az + at];
        const upper = y1 - 0.085;
        geo.quad(pt(a, y0 + 0.014), pt(b, y0 + 0.014), pt(b, upper), pt(a, upper), colour, x, y0, z);
        geo.quad(pt(a, upper), pt(b, upper), pt(b, y1 - 0.02, 0.30), pt(a, y1 - 0.02, 0.30), edge, x, y0, z);
        // A tapered diagonal patch of worn stone or moss across the face.
        const d = depth + 0.006;
        const w = b - a, h = upper - y0;
        const reverse = rng() < 0.34;
        const at = a + w * rng() * 0.32;
        const paint = weathered ? mixRgb(colour, moss, 0.64) : shade(colour, 1.16);
        const p = pt(at, y0 + (reverse ? 0.87 : 0.13) * h, d);
        const q = pt(at + w * 0.57, y0 + (reverse ? 0.22 : 0.78) * h, d);
        const r = pt(at + w * 0.22, y0 + (reverse ? 0.42 : 0.58) * h, d);
        geo.tri(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], paint, x, y0, z);
      }
    }
  }
  if (low) return;
  const patina = rng() < (ruined ? 0.65 : 0.12) ? mixRgb(moss, lichen, 0.3) : shade(dry, 0.91 * tint);
  runBox(start + 0.012, length - 0.024, top, height - top, 0.8, shade(slate, 1.4), patina);
}
