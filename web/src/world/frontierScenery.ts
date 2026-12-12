import type { CompiledVisualManifest, CompiledPillar } from './mapTypes';
import { GeoBuilder } from './hollow/hollowGeo';
import { makeRng, rgb, shade } from './hollow/hollowPalette';

const steel = rgb('#283344'), brass = rgb('#d99946'), chalk = rgb('#f3dfbf');
const timber = rgb('#593934'), ice = rgb('#b9edff'), cyan = rgb('#3ee4ff');

/** These landmarks use the same markers and radii as the simulation. */
export function landmark(
  solid: GeoBuilder, lit: GeoBuilder, kit: CompiledVisualManifest['visualKit'], p: CompiledPillar
): boolean {
  const { x, z, radius: r, height: h } = p;
  if (p.kind === 'grave') {
    const iron = kit === 'iron';
    const w = 1.45 * r, d = 1.32 * r;
    const frame = iron ? steel : timber;
    const face = iron ? (z > 0 ? rgb('#447486') : rgb('#b65b38')) : rgb('#b88a50');
    solid.box(x, 0, z, w, h, d, face);
    for (const sign of [-1, 1]) {
      solid.box(x, h * 0.04, z + sign * d / 2, w, h * 0.91, 0.07, frame);
      for (let i = -3; i <= 3; i++) {
        solid.box(x + w * i / 8, h * 0.1, z + sign * d / 2, w * 0.114, h * 0.8, 0.12, face);
      }
      solid.box(x + sign * w * 0.4, 0, z, 0.13, h + 0.1, d, frame);
      solid.box(x, h, z + sign * d * 0.42, w, 0.08, 0.14, frame);
      if (!iron) {
        solid.box(x, h, z, 0.14, 0.09, r * 1.6, timber, timber, { yaw: sign * 0.85 });
      }
    }
    if (iron) {
      for (let i = -4; i <= 4; i++) {
        solid.box(x + i * w / 12, h, z, w * 0.042, 0.05, d * 0.75, shade(face, 0.65));
      }
      solid.box(x - w * 0.2, h + 0.07, z, w * 0.24, 0.025, 0.45, chalk);
    }
    return true;
  }
  if (p.kind === 'tree') {
    solid.prism(x, 0, z, r, 0.86 * r, 0.85, 8, chalk, timber);
    solid.prism(x, 0.85, z, r * 0.21, r * 0.13, h - 1, 8, timber);
    for (let i = 0; i < 11; i++) {
      const yaw = i * 2.4, dx = Math.sin(yaw), dz = Math.cos(yaw);
      const green = rgb(i % 2 ? '#658446' : '#427853');
      const reach = r * (i % 2 ? 0.95 : 1.23);
      solid.box(x + dx * reach * 0.52, h - 0.55, z + dz * reach * 0.52,
        0.62, 0.6 + i * 0.03, reach, green, green,
        { yaw, taper: 0.25, leanX: -dx * reach * 0.48, leanZ: -dz * reach * 0.48 });
    }
    return true;
  }
  if (p.kind !== 'fountain') return false;
  if (kit === 'iron') {
    const shell = rgb('#788182'), rust = rgb('#a4553a');
    solid.prism(x, 0, z, r, r, h * 0.86, 16, shell);
    solid.prism(x, h * 0.86, z, r, 0.62 * r, h * 0.14, 16, steel, shell);
    for (const y of [0.08, 0.56, 0.75]) {
      solid.prism(x, h * y, z, r * 1.01, r * 1.01, 0.24, 16, y > 0.5 ? rust : steel);
    }
    solid.prism(x, h, z, r * 0.32, r * 0.32, 0.25, 10, steel, rust);
    // Access ladder and handrails.
    for (const s of [-1, 1]) solid.box(x + s * 0.54, 0, z + r, 0.1, h + 0.45, 0.1, brass);
    for (let y = 0.3; y < h; y += 0.45) solid.box(x, y, z + r, 1.1, 0.07, 0.12, steel);
  } else {
    const glow = z > 0 ? cyan : rgb('#ff9954');
    solid.prism(x, 0, z, r, r * 0.74, h * 0.58, 8, steel, ice);
    solid.prism(x, h * 0.58, z, r * 0.74, r * 0.87, h * 0.1, 8, brass, steel);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3, dx = Math.cos(a) * r, dz = Math.sin(a) * r;
      solid.prism(x + dx * 0.68, h * 0.65, z + dz * 0.68, 0.5, 0.08, 1.8, 5, ice);
      lit.prism(x + dx * 0.84, h * 0.21, z + dz * 0.84, 0.15, 0.06, 1.9, 5, glow);
    }
    lit.prism(x, h * 0.66, z, r * 0.2, r * 0.43, h * 0.21, 6, glow);
    lit.prism(x, h * 0.87, z, r * 0.43, 0, h * 0.29, 6, glow, chalk);
  }
  return true;
}

/** Generate the skyline only in empty space beyond the playable rooms. */
export function surroundings(map: CompiledVisualManifest, solid: GeoBuilder, lit: GeoBuilder) {
  const rand = makeRng(map.name + '_scenery');
  const snow = map.visualKit === 'frost', iron = map.visualKit === 'iron';
  const { minX, maxX, minZ, maxZ } = map.bounds;
  const clear = (x: number, z: number, radius: number) => !map.rooms.some(r =>
    x + radius > r.minX && x - radius < r.maxX && z + radius > r.minZ && z - radius < r.maxZ);
  for (let x = minX - 15; x < maxX + 18; x += 10) {
    for (let z = minZ - 15; z < maxZ + 18; z += 10) {
      if (!clear(x, z, 5) || clear(x, z, 28)) continue;
      if (snow) {
        if (rand() < 0.3) continue;
        const y = rand() * 4 - 4.2;
        const c = rgb('#284470');
        for (let i = 0; i < 4; i++) {
          const px = x + rand() * 4 - 2, pz = z + rand() * 4 - 2;
          const top = y + rand() * 2, rim = shade(ice, 0.2 + rand() * 0.45);
          solid.prism(px, -6, pz, 2.9, 1.5, top + 6, 5, c, c, i);
          solid.prism(px, top, pz, 1.5, 0, rand() * 2 + 1, 5, rim, ice, i);
        }
      } else if (iron) {
        const h = 2 + rand() * 4;
        solid.box(x, -6, z, 9.95, h, 9.95, steel, rgb('#353742'));
        for (let i = -1; i <= 1; i++) {
          solid.box(x + i, h - 6, z, 0.87, 0.65, 10, steel, i ? rgb('#6c5350') : rgb('#536673'));
        }
        if (rand() < 0.25) solid.prism(x + 2.5, h - 6, z, 2, 1.6, 3.5, 12, steel, rgb('#774739'));
      } else {
        const h = 1 + rand() * 4.5;
        const plaster = shade(rgb('#c59573'), 0.45 + rand() * 0.4);
        solid.box(x, -6, z, 9.94, 6 + h, 9.94, plaster, shade(plaster, 0.82));
        for (const s of [-1, 1]) {
          solid.box(x + s * 4.7, h, z, 0.46, 0.45, 9.94, plaster);
          solid.box(x, h, z + s * 4.7, 9, 0.45, 0.46, plaster);
          for (const t of [-3, 0, 3]) {
            solid.box(x + s * 4.97, h - 2.4, z + t, 0.06, 1.35, 0.84, timber);
            solid.box(x + t, h - 2.4, z + s * 4.97, 0.84, 1.35, 0.06, timber);
          }
        }
        if (rand() < 0.16) {
          const dome = rgb('#307783');
          solid.prism(x, h, z, 3.4, 3.3, 0.7, 12, chalk);
          solid.prism(x, h + 0.7, z, 3.3, 2.6, 1.65, 12, dome);
          solid.prism(x, h + 2.35, z, 2.6, 0.2, 1.32, 12, dome);
          solid.prism(x, h + 3.67, z, 0.23, 0, 1.32, 6, brass);
        } else {
          solid.box(x + 2, h, z - 2, 3.5, 1.45, 3.5, plaster);
          solid.prism(x - 2, h, z - 2, 0.87, 0.87, 1.7, 8, timber, steel);
        }
      }
    }
  }

  for (const w of map.wallSegments) {
    const dx = w.bx - w.ax, dz = w.bz - w.az, length = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    if (iron) {
      // Service conduits on top of the walls leave every doorway unobstructed.
      for (const s of [-1, 1]) {
        solid.box((w.ax + w.bx) / 2 + s * 0.2 * dz / length, w.height,
          (w.az + w.bz) / 2 - s * 0.2 * dx / length, length, 0.24, 0.29, steel, s > 0 ? brass : steel, { yaw });
      }
    }
    for (let i = 3; i < length - 1; i += 7) {
      const x = w.ax + dx * i / length, z = w.az + dz * i / length;
      if (snow) {
        solid.box(x, -6, z, 1.65, 8, 1.38, steel, ice, { yaw, taper: 0.8 });
        solid.prism(x, 2, z, 0.7, 0.42, 0.75, 6, brass, ice);
        lit.prism(x, 2.75, z, 0.29, 0, 0.8, 5, cyan);
      } else if (iron) {
        lit.box(x, w.height - 0.75, z, 2, 0.19, 0.94, rgb('#ffdd94'), chalk, { yaw });
      } else {
        const shutter = rand() < 0.5 ? rgb('#387786') : rgb('#794133');
        solid.box(x, 1, z, 2.1, 1.47, 0.86, shutter, shutter, { yaw });
        solid.box(x, 0.89, z, 2.4, 0.12, 1.1, timber, chalk, { yaw });
        solid.box(x, 2.47, z, 2.6, 0.19, 1.45, timber, chalk, { yaw });
        for (const offset of [-0.8, 0, 0.8]) {
          solid.box(x + dx * offset / length, 1, z + dz * offset / length, 0.09, 1.47, 0.95, timber, timber, { yaw });
        }
      }
    }
  }

  // The doors stand open against the walls of each passage. Their edges frame the turn.
  for (const r of map.rooms) {
    const { minX, maxX, minZ, maxZ } = r;
    const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2;
    if (map.visualKit === 'bazaar' && (r.tag === 'bridge' || r.tag === 'causeway')) {
      const eastWest = maxX - minX > maxZ - minZ;
      const yaw = eastWest ? 0 : Math.PI / 2;
      const span = eastWest ? maxZ - minZ : maxX - minX;
      const length = eastWest ? maxX - minX : maxZ - minZ;
      const gate = r.tag === 'causeway';
      if (span > 20) continue;
      for (const s of [-1, 1]) {
        const wall = s * (span / 2 - 0.32);
        const panel = (along: number, up: number, outward: number, w: number, h: number, d: number, col: typeof brass) =>
          solid.box(x + (eastWest ? along : wall + outward * s), up, z + (eastWest ? wall + outward * s : along),
            w, h, d, col, col, { yaw });
        if (gate) {
          const offset = -length / 2 + 5;
          for (let j = -4; j <= 4; j++) {
            panel(offset + j * 0.58, 0, 0, 0.56, 4.7 - 0.055 * j * j, 0.28, j % 2 ? timber : shade(timber, 1.6));
          }
          for (const y of [0.5, 2.1, 3.6]) {
            panel(offset, y, -0.08, 5.3, 0.24, 0.24, steel);
            for (let j = -2; j <= 2; j++) panel(offset + j, y + 0.06, -0.2, 0.12, 0.12, 0.08, brass);
          }
        } else {
          for (let i = 1; i < length; i += 5) {
            panel(i - length / 2, 0, 0, 0.72, 3.5, 0.64, timber);
            panel(i - length / 2, 2.85, 0, 1.32, 0.65, 1.2, brass);
          }
        }
      }
    }
    if (iron && (r.tag === 'pocket' || r.tag === 'node')) {
      const width = maxX - minX, depth = maxZ - minZ;
      for (const s of [-1, 1]) {
        const pz = z + s * (depth / 2 - 2.8);
        solid.box(x, 0.02, pz, width - 7, 0.02, 0.96, steel);
        for (let px = minX + 4.3; px < maxX - 3.7; px += 1.35) {
          solid.box(px, 0.045, pz, 0.54, 0.01, 1.07, brass, brass, { yaw: 0.55 });
        }
      }
    }
  }
}
