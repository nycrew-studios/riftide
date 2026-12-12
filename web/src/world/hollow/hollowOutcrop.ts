import type { GeoBuilder } from './hollowGeo';
import { HOLLOW, makeRng, mixRgb, rgb, shade, type RGB } from './hollowPalette';
import { WATER_Y } from './hollowWater';

type Point = [x: number, y: number, z: number];
const lichen = rgb(HOLLOW.mossBright);
const salt = rgb(HOLLOW.rimTop);
const algae = rgb(HOLLOW.waterDeep);

/**
 * SPEC-0021 AC-79. The lower shelf stays inside its original rectangle. Its
 * landward edge stays square, with two chipped shoulders facing the water.
 * 26 triangles including the submerged skirt, up from 10 for a plain box.
 */
export function buildOutcrop(
  geo: GeoBuilder, cx: number, cz: number, sx: number, sz: number,
  nx: number, nz: number, foot: number, top: number, side: RGB, cap: RGB,
): void {
  const rng = makeRng(`ledge:${cx}:${cz}`);
  const alongX = nz !== 0;
  const width = alongX ? sx : sz;
  const depth = alongX ? sz : sx;
  const point = (u: number, v: number, y: number): Point => alongX
    ? [cx + u - width / 2, y, cz + nz * (v - depth / 2)]
    : [cx + nx * (v - depth / 2), y, cz + u - width / 2];
  const inside = top - 0.34;
  const triangle = (a: Point, b: Point, c: Point, tint: RGB) =>
    geo.tri(...a, ...b, ...c, tint, cx, inside, cz);
  const face = (a: Point, b: Point, c: Point, d: Point, tint: RGB) =>
    geo.quad(a, b, c, d, tint, cx, inside, cz);

  // Fracture planes vary independently of the placement sequence. Keep one
  // point on the original waterline so the shore foam follows the ledge.
  const left = rng() < 0.5;
  const cut = depth * (0.94 + 0.05 * rng());
  const profile = [
    [0, depth * (0.76 + 0.09 * rng())],
    [width * (0.10 + 0.16 * rng()), left ? depth : cut],
    [width * (0.74 + 0.16 * rng()), left ? cut : depth],
    [width, depth * (0.76 + 0.09 * rng())],
  ];
  const tilt = (rng() - 0.5) * 0.12;
  const crown = (u: number) => top + tilt * (u / width - 0.5);
  const bevel = 0.055 + 0.025 * rng();
  const lip = profile.map(([u, v], i) => point(u, i === 1 || i === 2 ? v - bevel : v, crown(u)));
  const edge = profile.map(([u, v], i) => point(u, v, crown(u) - (i === 1 || i === 2 ? bevel : 0)));
  const tide = profile.map(([u, v]) => point(u, v, WATER_Y + 0.11 + 0.14 * rng()));
  const base = profile.map(([u, v]) => point(u, v, foot));
  const backL = point(0, 0, crown(0)), backR = point(width, 0, crown(width));
  const heelL = point(0, 0, foot), heelR = point(width, 0, foot);

  // Broad painted facets on the crown, with moss growing over the worn rim.
  const mossy = cap[1] > cap[2];
  const vein = mossy ? mixRgb(cap, lichen, 0.38) : mixRgb(cap, salt, 0.32);
  face(backL, backR, lip[2], lip[1], cap);
  triangle(backL, lip[1], lip[0], left ? vein : shade(cap, 0.76));
  triangle(backR, lip[3], lip[2], left ? shade(cap, 0.76) : vein);
  triangle(lip[0], lip[1], edge[1], shade(vein, 0.82));
  face(lip[1], lip[2], edge[2], edge[1], vein);
  triangle(lip[2], lip[3], edge[2], shade(vein, 0.92));

  // Exposed strata and an uneven, darker stain just above the lake.
  const stone = mixRgb(side, cap, mossy ? 0.35 : 0.48);
  const wet = shade(mixRgb(side, algae, 0.35), 0.72);
  for (let i = 0; i < 3; i++) {
    const j = i + 1;
    face(edge[i], edge[j], tide[j], tide[i], shade(stone, i === 1 ? 1.05 : 0.76 + rng() * 0.2));
    face(tide[i], tide[j], base[j], base[i], wet);
  }
  face(backL, lip[0], base[0], heelL, side);
  face(backR, lip[3], base[3], heelR, side);
  face(backL, backR, heelR, heelL, side);
}
