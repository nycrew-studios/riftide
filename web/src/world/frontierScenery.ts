import { paint, lantern } from './frontierCraft';
import { beacon } from './frontierFrost';
import { silo } from './frontierFoundry';
import type { CompiledVisualManifest, CompiledPillar } from './mapTypes';
import { GeoBuilder } from './hollow/hollowGeo';
import { makeRng, shade } from './hollow/hollowPalette';

const steel = paint.frame,
  brass = paint.gilt,
  chalk = paint.chalk;
const timber = paint.timber,
  ice = paint.glacier,
  cyan = paint.torch;

/** These landmarks use the same markers and radii as the simulation. */
export function landmark(
  solid: GeoBuilder,
  lit: GeoBuilder,
  map: CompiledVisualManifest,
  p: CompiledPillar
): boolean {
  const { x, z, radius: r, height: h } = p;
  const kit = map.visualKit;
  const room = map.rooms[p.roomId];
  if (p.kind === 'grave') {
    const iron = kit === 'iron';
    const w = 1.45 * r,
      d = 1.32 * r;
    if (iron && room.tag === 'pocket') {
      // The office and locker rooms use the same cover footprints as the loading bays.
      solid.box(x, 0, z, w, 0.96, d, paint.oak, paint.planks);
      solid.box(x, 0.96, z, w + 0.12, 0.16, d + 0.12, paint.brass, paint.planks);
      solid.box(x, 1.12, z - d * 0.36, w, 0.86, d * 0.25, paint.basalt, paint.oak);
      for (const side of [-1, 1]) {
        const u = x + side * w * 0.25;
        solid.box(u, 0.14, z + d * 0.49, w * 0.45, 0.65, 0.13, paint.steel);
        solid.box(u, 0.51, z + d * 0.52, 0.32, 0.08, 0.1, paint.gold);
        solid.box(u, 1.12, z + 0.26, w * 0.3, 0.05, 0.54, paint.canvas, paint.paint, { yaw: side * 0.34 });
        for (let i = 0; i < 3; i++) solid.box(u, 1.18, z + 0.11 + i * 0.1, w * 0.15, 0.012, 0.02, paint.oak);
      }
      lantern(solid, lit, x - w * 0.27, 2.28, z - d * 0.36, 0.48);
      return true;
    }
    const frame = iron ? steel : timber;
    const face = iron ? (z > 0 ? paint.blueEnamel : paint.redEnamel) : paint.crate;
    solid.box(x, 0, z, w, h, d, face);
    for (const sign of [-1, 1]) {
      solid.box(x, h * 0.04, z + (sign * d) / 2, w, h * 0.91, 0.07, frame);
      for (let i = -3; i <= 3; i++) {
        solid.box(x + (w * i) / 8, h * 0.1, z + (sign * d) / 2, w * 0.114, h * 0.8, 0.12, face);
      }
      solid.box(x + sign * w * 0.4, 0, z, 0.13, h + 0.1, d, frame);
      solid.box(x, h, z + sign * d * 0.42, w, 0.08, 0.14, frame);
      if (!iron) {
        solid.box(x, h, z, 0.14, 0.09, r * 1.6, timber, timber, { yaw: sign * 0.85 });
      }
    }
    if (!iron) {
      // Cloth bands and copper corners distinguish merchant stock from loot chests.
      const fabric = x > 0 ? paint.wine : paint.sea;
      solid.box(x - w * 0.19, h + 0.105, z, w * 0.26, 0.045, d, fabric);
      solid.box(x - w * 0.19, h * 0.52, z + d * 0.5 + 0.074, w * 0.26, h * 0.5, 0.06, fabric);
      for (const sign of [-1, 1]) {
        solid.box(x - w * (0.19 + sign * 0.106), h + 0.131, z, 0.044, 0.012, d, paint.gold);
        for (const s of [-1, 1])
          solid.box(
            x + sign * w * 0.4,
            h - 0.26,
            z + s * d * 0.445,
            0.39,
            0.42,
            0.4,
            paint.brass,
            paint.gold
          );
      }
    }
    if (iron) {
      for (let i = -4; i <= 4; i++) {
        solid.box(x + (i * w) / 12, h, z, w * 0.042, 0.05, d * 0.75, shade(face, 0.65));
      }
      solid.box(x - w * 0.2, h + 0.07, z, w * 0.24, 0.025, 0.45, chalk);
    }
    return true;
  }
  if (p.kind !== 'fountain') return false;
  if (kit === 'iron') silo(solid, lit, p);
  else beacon(solid, lit, p);
  return true;
}

/** Generate the skyline only in empty space beyond the playable rooms. */
export function surroundings(map: CompiledVisualManifest, solid: GeoBuilder, lit: GeoBuilder) {
  const rand = makeRng(map.name + '_scenery');
  const snow = map.visualKit === 'frost',
    iron = map.visualKit === 'iron';
  const { minX, maxX, minZ, maxZ } = map.bounds;
  const clear = (x: number, z: number, radius: number) =>
    !map.rooms.some(
      (r) => x + radius > r.minX && x - radius < r.maxX && z + radius > r.minZ && z - radius < r.maxZ
    );
  for (let x = minX - 15; x < maxX + 18; x += 10) {
    for (let z = minZ - 15; z < maxZ + 18; z += 10) {
      if (!clear(x, z, 5) || clear(x, z, 19)) continue;
      if (snow) {
        if (rand() < 0.53) continue;
        const y = rand() * 4 - 4.2;
        const c = paint.deepIce;
        for (let i = 0; i < 4; i++) {
          const px = x + rand() * 4 - 2,
            pz = z + rand() * 4 - 2;
          const top = y + rand() * 2,
            rim = shade(ice, 0.2 + rand() * 0.45);
          solid.prism(px, -6, pz, 2.9, 1.5, top + 6, 5, c, c, i);
          solid.prism(px, top, pz, 1.5, 0, rand() * 2 + 1, 5, rim, ice, i);
        }
      } else if (iron) {
        const h = 2 + rand() * 4;
        solid.box(x, -6, z, 9.95, h, 9.95, steel, paint.pit);
        for (let i = -1; i <= 1; i++) {
          solid.box(x + i, h - 6, z, 0.87, 0.65, 10, steel, i ? paint.service : paint.conduit);
        }
        if (rand() < 0.25) solid.prism(x + 2.5, h - 6, z, 2, 1.6, 3.5, 12, steel, paint.oxide);
      } else {
        const h = 1 + rand() * 4.5;
        const plaster = shade(paint.adobe, 0.45 + rand() * 0.4);
        solid.box(x, -6, z, 9.94, 6 + h, 9.94, plaster, shade(plaster, 0.82));
        for (const s of [-1, 1]) {
          solid.box(x + s * 4.7, h, z, 0.46, 0.45, 9.94, plaster);
          solid.box(x, h, z + s * 4.7, 9, 0.45, 0.46, plaster);
          // These recessed windows never expose a side face.
          const u = x + s * 4.98,
            v = z + s * 4.98;
          for (const t of [-2, 2]) {
            solid.quad(
              [u, h - 2.4, z + t - 0.48],
              [u, h - 1, z + t - 0.48],
              [u, h - 1, z + t + 0.48],
              [u, h - 2.4, z + t + 0.48],
              timber,
              x,
              h,
              z
            );
            solid.quad(
              [x + t - 0.48, h - 2.4, v],
              [x + t - 0.48, h - 1, v],
              [x + t + 0.48, h - 1, v],
              [x + t + 0.48, h - 2.4, v],
              timber,
              x,
              h,
              z
            );
          }
        }
        if (rand() < 0.16) {
          const dome = paint.dome;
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
    const dx = w.bx - w.ax,
      dz = w.bz - w.az,
      length = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    if (iron) {
      // Service conduits on top of the walls leave every doorway unobstructed.
      for (const s of [-1, 1]) {
        solid.box(
          (w.ax + w.bx) / 2 + (s * 0.2 * dz) / length,
          w.height,
          (w.az + w.bz) / 2 - (s * 0.2 * dx) / length,
          length,
          0.24,
          0.29,
          steel,
          s > 0 ? brass : steel,
          { yaw }
        );
      }
    }
    for (let i = 3; i < length - 1; i += 7) {
      const x = w.ax + (dx * i) / length,
        z = w.az + (dz * i) / length;
      if (snow) {
        solid.box(x, -6, z, 1.65, 8, 1.38, steel, ice, { yaw, taper: 0.8 });
        solid.prism(x, 2, z, 0.7, 0.42, 0.75, 6, brass, ice);
        lit.prism(x, 2.75, z, 0.29, 0, 0.8, 5, cyan);
      } else if (iron) {
        lit.box(x, w.height - 0.75, z, 2, 0.19, 0.94, paint.lamp, chalk, { yaw });
      } else {
        const shutter = rand() < 0.5 ? paint.shutter : paint.mahogany;
        solid.box(x, 1, z, 2.1, 1.47, 0.88, shutter, shutter, { yaw });
        solid.box(x, 0.89, z, 2.4, 0.12, 1.1, timber, chalk, { yaw });
        solid.box(x, 2.47, z, 2.6, 0.19, 1.45, timber, chalk, { yaw });
        solid.box(x, 1, z, 0.12, 1.47, 0.95, timber, timber, { yaw });
      }
    }
  }

  // The doors stand open against the walls of each passage. Their edges frame the turn.
  for (const r of map.rooms) {
    const { minX, maxX, minZ, maxZ } = r;
    const x = (minX + maxX) / 2,
      z = (minZ + maxZ) / 2;
    if (map.visualKit === 'bazaar' && (r.tag === 'bridge' || r.tag === 'causeway')) {
      const eastWest = maxX - minX > maxZ - minZ;
      const yaw = eastWest ? 0 : Math.PI / 2;
      const span = eastWest ? maxZ - minZ : maxX - minX;
      const length = eastWest ? maxX - minX : maxZ - minZ;
      const gate = r.tag === 'causeway';
      if (span > 20) continue;
      for (const s of [-1, 1]) {
        const wall = s * (span / 2 - 0.32);
        const panel = (
          along: number,
          up: number,
          outward: number,
          w: number,
          h: number,
          d: number,
          col: typeof brass
        ) =>
          solid.box(
            x + (eastWest ? along : wall + outward * s),
            up,
            z + (eastWest ? wall + outward * s : along),
            w,
            h,
            d,
            col,
            col,
            { yaw }
          );
        if (gate) {
          const offset = -length / 2 + 5;
          for (let j = -4; j <= 4; j++) {
            panel(
              offset + j * 0.58,
              0,
              0,
              0.56,
              4.7 - 0.055 * j * j,
              0.28,
              j % 2 ? timber : shade(timber, 1.6)
            );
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
      const width = maxX - minX,
        depth = maxZ - minZ;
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
