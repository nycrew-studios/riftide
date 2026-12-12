import type { CompiledPillar, CompiledVisualManifest } from './mapTypes';
import type { GeoBuilder } from './hollow/hollowGeo';
import { makeRng, shade } from './hollow/hollowPalette';
import { paint as c, rim, spar, tau } from './frontierCraft';

/** Twin stone hands hold a crystal beacon over the tower's open bronze collar. */
export function beacon(g: GeoBuilder, glow: GeoBuilder, p: CompiledPillar) {
  const { x, z, radius: r, height: h } = p;
  const tint = z > 0 ? c.coolant : c.glass;
  const heraldry = z > 0 ? c.banner : c.garnet;
  const course = (
    rise: number,
    bottom: number,
    top: number,
    height: number,
    col: typeof c.stone,
    cap = col
  ) => g.prism(x, h * rise, z, r * bottom, r * top, height * h, 10, col, cap);
  course(0, 1, 0.97, 0.09, c.basalt, c.snow);
  course(0.09, 0.91, 0.78, 0.12, c.indigo, c.gold);
  course(0.21, 0.73, 0.55, 0.35, c.basalt, c.stone);
  course(0.55, 0.61, 0.83, 0.08, c.brass, c.gold);
  course(0.63, 0.83, 0.77, 0.08, heraldry, c.snow);
  rim(g, x, h * 0.71, z, r * 0.65, 0.2, 0.29, c.gold, 10);
  for (let i = 0; i < 10; i++) {
    const yaw = (tau * (i + 0.5)) / 10,
      dx = Math.sin(yaw),
      dz = Math.cos(yaw);
    const side = i % 2 === 0;
    g.box(x + dx * r * 0.79, h * 0.09, z + dz * r * 0.79, 0.72, h * 0.48, 0.66, c.stone, c.snow, {
      yaw,
      taper: 0.58,
      leanX: -dx * 0.46,
      leanZ: -dz * 0.46,
    });
    const u = x + dx * r * 0.73,
      v = z + dz * r * 0.73;
    g.box(u, h * 0.53, v, 0.62, 0.63, 0.6, heraldry, c.gold, { yaw, taper: 1.23 });
    if (side)
      glow.box(u + dx * 0.24, h * 0.33, v + dz * 0.24, 0.14, 0.82, 0.12, tint, tint, { yaw, taper: 0.35 });
  }
  for (const s of [-1, 1]) {
    const foot: [number, number, number] = [x + s * r * 0.65, h * 0.65, z];
    const knuckle: [number, number, number] = [x + s * r * 0.88, h * 0.95, z];
    spar(g, foot, knuckle, r * 0.25, c.stone, r * 0.21);
    spar(g, knuckle, [x + s * r * 0.62, h * 1.17, z], r * 0.21, c.snow, 0.025);
    g.prism(knuckle[0], knuckle[1] - 0.2, z, r * 0.252, r * 0.25, 0.2, 8, c.gold);
  }
  course(0.71, 0.47, 0.24, 0.045, c.recess);
  glow.prism(x, h * 0.77, z, 0.13, r * 0.39, h * 0.21, 6, tint);
  glow.prism(x, h * 0.98, z, r * 0.39, 0.015, h * 0.25, 6, shade(tint, 0.65));
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6;
    spar(
      g,
      [x, h * 0.77, z],
      [x + Math.cos(a) * r * 0.4, h * 0.98, z + Math.sin(a) * r * 0.4],
      0.075,
      c.gold,
      0.032,
      4
    );
  }
}

type Point = [number, number, number];

/** Broken bronze crowns face the crossing. Their lower courses fade into the mist. */
function winterCrown(g: GeoBuilder, glow: GeoBuilder, x: number, z: number, side: number) {
  const color = z > 0 ? c.banner : c.garnet;
  const shard = z > 0 ? c.coolant : c.glass;
  const ancient = Math.abs(z) < 1;
  const scale = ancient ? 1.12 : 0.94;
  // Turn the aperture toward both the bridge and the player's high camera.
  const point = (u: number, y: number, depth = 0): Point => [
    x + scale * (u * 0.86 - side * depth * 0.51),
    2.1 + scale * (y + depth * 0.48),
    z + scale * (side * u * 0.51 + depth * 0.86 - y * 0.36),
  ];
  const arc = (a: number, radius: number, depth = 0) =>
    point(Math.sin(a) * radius, -Math.cos(a) * radius, depth);
  g.prism(x, -6.1, z, 3.4, 2.28, 5.6, 8, c.basalt);
  g.prism(x, -0.5, z, 2.34, 2.76, 0.53, 8, c.indigo, c.snow);
  g.prism(x, 0.03, z, 1.87, 1.44, 0.56, 8, c.brass, c.stone);
  for (const sign of [-1, 1]) {
    const steps = ancient || sign === side ? 9 : 6;
    for (let i = 0; i < steps; i++) {
      const a = sign * i * 0.31;
      const b = a + sign * 0.31;
      const thickness = 0.57 - i * 0.034;
      spar(g, arc(a, 2.6), arc(b, 2.6), thickness, c.stone, thickness - 0.018);
      spar(g, arc(a, 2.6, thickness), arc(b, 2.6, thickness - 0.03), 0.104, c.gold, 0.104, 4);
      if (i === 3 || i === 6) {
        spar(g, arc(a - 0.045, 2.6), arc(a + 0.045, 2.6), thickness + 0.1, c.brass);
        spar(g, arc(a, 2.8), arc(a, 4.2), 0.42, c.snow, 0.01, 5);
      }
    }
    const tip = steps * sign * 0.31;
    spar(g, arc(tip, 2.6), arc(tip + sign * 0.12, 3.15), 0.32, c.snow, 0.01, 5);
    // Gold sling supporting a suspended shard.
    spar(g, arc(sign * 1.63, 2.54), point(0, 1.14), 0.055, c.gold, 0.055, 4);
    for (let i = 0; i < 3; i++) {
      const u = x + sign * (1.9 + i * 0.68);
      const h = 8 - i * 1.47;
      g.box(u, -6, z - 1.7, 1.24, h, 1.66, c.deepIce, c.ice, { taper: 0.57 });
      g.prism(u, h - 6, z - 1.7, 0.55, 0, 1.35, 4, c.glacier);
    }
  }
  const gem = ancient ? c.ice : shard;
  glow.prism(x, 0.86, z, 0.02, 0.61, 1.36, 5, shade(gem, 0.49));
  glow.prism(x, 2.22, z, 0.61, 0, 1.07, 5, gem);
  if (!ancient) {
    for (let i = -1; i <= 1; i++) {
      g.box(x + i, -4.9 + Math.abs(i), z + 2.46, 0.91, 4.8 - Math.abs(i), 0.14, color, c.gold);
      g.box(x + i, -3.57 + Math.abs(i), z + 2.56, 0.91, 0.21, 0.07, c.gold);
    }
  }
}

/** Each gate flies its own colours on split standards above the outer chain. */
function standard(g: GeoBuilder, x: number, z: number, side: number) {
  const color = z > 0 ? c.banner : c.garnet;
  const tip = x + 3.7 * side;
  spar(g, [x, 2.53, z], [tip, 2.53, z], 0.11, c.brass);
  spar(g, [x, 1.33, z], [x + 1.46 * side, 2.52, z], 0.16, c.stone);
  g.prism(tip, 2.21, z, 0.21, 0.02, 0.82, 5, c.gold);
  const cloth = (u: number, t: number) => [
    x + side * (0.98 + u * 2.4 + t * 0.59),
    2.53 - 4.34 * t + t * t * (Math.abs(0.5 - u) * 1.87),
    z + t * (2.48 + 0.84 * Math.sin(t * 4)) + t * Math.sin(u * 9) * 0.19,
  ];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 8; j++) {
      const u = i / 6,
        t = j / 8;
      const border = i === 0 || i === 5;
      const col = j === 6 || (border && j === 0) ? c.gold : shade(color, border ? 0.62 : 1.24);
      g.quad(
        cloth(u, t),
        cloth(u + 1 / 6, t),
        cloth(u + 1 / 6, t + 1 / 8),
        cloth(u, t + 1 / 8),
        col,
        x,
        -6,
        z - 3
      );
    }
  }
  const crest = (u: number, t: number): Point => {
    const [a, b, d] = cloth(u, t);
    return [a, b + 0.08, d + 0.13];
  };
  for (const sign of [-1, 1]) {
    const corner = crest(0.5 + sign * 0.25, 0.39);
    spar(g, crest(0.5, 0.15), corner, 0.085, c.gold, 0.085, 4);
    spar(g, corner, crest(0.5, 0.63), 0.085, c.gold, 0.085, 4);
  }
}

/** Hanging ironwork and icicles are on the outside of the span, below foot level. */
export function frostSpan(map: CompiledVisualManifest, g: GeoBuilder, glow: GeoBuilder) {
  const rand = makeRng(map.name + '_icicles');
  for (const room of map.rooms) {
    if (room.tag !== 'bridge' && room.tag !== 'node' && room.tag !== 'court') continue;
    const span = room.maxZ - room.minZ;
    if (room.maxX - room.minX > 34) continue;
    for (const side of [-1, 1]) {
      const lip = side === 1 ? room.maxX : room.minX;
      const x = lip + side * 1.16;
      const center = room.minZ + span / 2;
      if (room.tag !== 'bridge' || span > 22) {
        winterCrown(g, glow, lip + side * 6.8, center, side);
      }
      const tint = room.minZ >= 0 ? c.banner : c.garnet;
      const count = Math.ceil(span / 14);
      for (let i = 0; i <= count; i++) {
        const z = room.minZ + (i * span) / count;
        if (i === count && room.tag === 'bridge') continue;
        g.box(x, -5.95, z, 2.4, 8.2, 2.2, c.basalt, c.snow, { taper: 0.65 });
        g.box(x, 1.72, z, 1.78, 0.36, 1.74, c.brass, c.gold);
        g.prism(x, 2.24, z, 0.86, 0.68, 0.86, 6, c.stone, c.snow);
        g.prism(x, 3.1, z, 0.64, 0.05, 1.36, 6, c.ice, c.snow);
        g.box(x + side * 0.96, -1.58, z, 0.16, 3.32, 1.46, tint, c.gold);
        g.box(x + side * 1.06, -1.34, z, 0.09, 0.12, 1.46, c.gold);
        if (room.tag !== 'node' && i === (span > 22 ? 0 : 1)) standard(g, x, z, side);
        glow.prism(x, 2.53, z, 0.83, 0.83, 0.115, 6, c.coolant);
      }
      for (let j = 0; j < count; j++) {
        const point = (t: number): [number, number, number] => [
          x + side * (0.84 + Math.sin(t * Math.PI) * 1.32),
          1.24 - 3.75 * Math.sin(t * Math.PI),
          room.minZ + ((j + t) * span) / count,
        ];
        for (let k = 0; k < 16; k++) {
          const a = point(k / 16),
            b = point((k + 1) / 16);
          spar(g, a, b, 0.16, c.basalt, 0.16, 5);
          const [u, y, v] = a;
          g.box(u, y - 0.24, v, 0.49, 0.48, 0.55, k % 4 === 0 ? c.brass : c.stone, c.snow, { yaw: k * 0.34 });
        }
      }
      for (let z = room.minZ + 1; z < room.maxZ; z += 0.38 + rand() * 0.66) {
        const len = 0.6 + rand() * 2.7;
        const px = lip + side * 0.48;
        g.prism(px, -len, z, 0.025, rand() * 0.22 + 0.17, len, 5, c.ice, c.snow);
        g.blob(px, 0.02, z, 0.45, 0.29, 0.68, c.snow, rand);
      }
    }
  }
}
