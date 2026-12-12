import { HOLLOW, mixRgb, rgb, shade } from './hollowPalette';
import type { PropBuilders } from './hollowProps';
import { WATER_Y } from './hollowWater';

type Point = [number, number, number];
type Station = readonly [along: number, halfWidth: number, railHeight: number];

// The blunt transom faces -Z. The raised bow faces the landing's mooring post.
const stations: Station[] = [
  [-1.76, 0.38, 0.49], [-1.33, 0.57, 0.44], [-0.65, 0.7, 0.4],
  [0.12, 0.73, 0.39], [0.85, 0.64, 0.43], [1.4, 0.4, 0.52], [1.84, 0.06, 0.61],
];
const wood = rgb(HOLLOW.wood), dark = rgb(HOLLOW.woodDark), light = rgb(HOLLOW.woodLight);
const iron = rgb(HOLLOW.iron), bronze = rgb(HOLLOW.bronze);
const worn = mixRgb(light, rgb(HOLLOW.cloth), 0.19);
const hemp = mixRgb(light, rgb(HOLLOW.cloth), 0.48);
const planks = [dark, rgb(HOLLOW.potDark), wood, iron, light, worn, wood, shade(dark, 0.72)];
const boards = [0.65, 0.94, 0.8, 1.05, 0.65].map((k) => shade(dark, k));

/** Lay a slack rope between two bindings. The post stays fixed in world space. */
function moor(geo: PropBuilders['solid'], bow: Point, post: Point): void {
  const dx = post[0] - bow[0], dz = post[2] - bow[2];
  const k = 0.038 / Math.hypot(dx, dz);
  const centre = (t: number): Point => [
    bow[0] + t * dx, bow[1] + (post[1] - bow[1]) * t - 0.56 * t * (1 - t), bow[2] + t * dz,
  ];
  const ring = ([x, y, z]: Point) => [
    [x, y + 0.038, z], [x - dz * k, y, z + dx * k],
    [x, y - 0.038, z], [x + dz * k, y, z - dx * k],
  ];
  let a = ring(bow);
  for (let i = 1; i <= 5; i++) {
    const b = ring(centre(i / 5));
    for (let j = 0; j < 4; j++) {
      const next = (j + 1) % 4;
      geo.quad(a[j], a[next], b[next], b[j], j === 0 || j === 3 ? hemp : light, ...centre((i - 0.5) / 5));
    }
    a = b;
  }
  geo.prism(bow[0], bow[1] - 0.04, bow[2], 0.092, 0.092, 0.08, 6, hemp, light);
  geo.prism(post[0], post[1] - 0.06, post[2], 0.145, 0.14, 0.12, 6, hemp, light);
}

/** SPEC-0021 AC-79. All parts use the Parish's shared opaque vertex colours. */
export function addRowboat(out: PropBuilders, x: number, z: number, yaw: number): void {
  const geo = out.solid;
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const point = (u: number, y: number, v: number): Point =>
    [x + u * cs + v * sn, WATER_Y + y, z - u * sn + v * cs];

  // Sweep from the waterline up over the bevel, then down to the floorboards.
  const profile = ([v, w, h]: Station, side: number) => {
    const at = (width: number, y: number) => point(side * width, y, v);
    const lip = Math.min(w * 0.45, 0.09);
    return [
      at(w * 0.65, -0.08), at(w * 0.83, 0.13), at(w * 0.94, h - 0.13),
      at(w, h - 0.07), at(w + 0.02, h - 0.026), at(w, h),
      at(w - lip, h), at(w - lip, h - 0.085), at(w * 0.72, 0.07),
    ];
  };
  const floor = ([v, w]: Station, edge: number) => point(w * 0.72 * (edge / boards.length * 2 - 1), 0.07, v);
  for (let i = 1; i < stations.length; i++) {
    const start = stations[i - 1], end = stations[i];
    const mid = (start[0] + end[0]) / 2;
    for (const side of [-1, 1]) {
      const a = profile(start, side), b = profile(end, side);
      const outer = point(0, 0.15, mid), inner = point(side * 1.1, 0.15, mid);
      planks.forEach((colour, j) => {
        geo.quad(a[j], b[j], b[j + 1], a[j + 1], colour, ...(j < 6 ? outer : inner));
      });
    }
    boards.forEach((colour, j) => {
      geo.quad(floor(start, j), floor(start, j + 1), floor(end, j + 1), floor(end, j), colour, x, WATER_Y, z);
    });
  }
  geo.box(...point(0, -0.08, -1.72), 0.76, 0.51, 0.11, dark, wood, { yaw });
  geo.box(...point(0, 0.43, -1.72), 0.8, 0.067, 0.13, wood, worn, { yaw });
  geo.box(...point(0, -0.08, 1.81), 0.13, 0.7, 0.1, dark, bronze, { yaw });
  geo.quad(point(-0.36, 0.5, 1.4), point(0.36, 0.5, 1.4), point(0.04, 0.59, 1.84),
    point(-0.04, 0.59, 1.84), wood, x, WATER_Y, z);
  geo.quad(point(-0.36, 0.5, 1.4), point(0.36, 0.5, 1.4), point(0.3, 0.4, 1.4),
    point(-0.3, 0.4, 1.4), dark, ...point(0, 0.45, 1.6));
  geo.prism(...point(0, 0.51, 1.58), 0.075, 0.078, 0.27, 6, dark, bronze);
  moor(geo, point(0, 0.68, 1.58), [x + 1.5, WATER_Y + 0.76, z + 1.6]);

  // Stow the oars head to tail on the two benches. Each blade has a raised spine.
  for (const side of [-1, 1]) {
    geo.box(...point(0, 0.246, side * 0.56), 1.27, 0.074, 0.27, wood, light, { yaw });
    const angle = -0.09;
    const oar = (u: number, y: number, v: number) => point(
      side * (0.225 + u * Math.cos(angle) + v * Math.sin(angle)), 0.32 + y,
      side * (v * Math.cos(angle) - u * Math.sin(angle)),
    );
    geo.box(...oar(0, 0, -0.17), 0.065, 0.06, 2.08, wood, worn, { yaw: yaw + angle });
    geo.box(...oar(0, -0.01, -1.15), 0.086, 0.08, 0.17, dark, iron, { yaw: yaw + angle });
    const blade = [[0.8, 0.032], [0.98, 0.115], [1.2, 0.115], [1.31, 0.075]];
    for (let i = 1; i < blade.length; i++) {
      const [v0, w0] = blade[i - 1], [v1, w1] = blade[i];
      for (const edge of [-1, 1]) {
        const tone = i === 3 ? iron : edge < 0 ? rgb(HOLLOW.pot) : light;
        geo.quad(oar(0, 0.068, v0), oar(w0 * edge, 0.027, v0), oar(w1 * edge, 0.027, v1),
          oar(0, 0.068, v1), tone, ...oar(0, -0.1, v0));
      }
      geo.quad(oar(-w0, 0.027, v0), oar(w0, 0.027, v0), oar(w1, 0.027, v1),
        oar(-w1, 0.027, v1), dark, ...oar(0, 0.1, v0));
    }
    geo.tri(...oar(-0.075, 0.027, 1.31), ...oar(0, 0.068, 1.31), ...oar(0.075, 0.027, 1.31),
      iron, ...oar(0, 0.04, 1.2));
  }
}
