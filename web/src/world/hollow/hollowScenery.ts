import type { CompiledVisualManifest } from '../mapTypes';
import { addBelfry } from './hollowBelfry';
import { addRowboat } from './hollowBoat';
import { addIslet } from './hollowIslet';
import type { GeoBuilder } from './hollowGeo';
import type { HollowGrid } from './hollowGrid';
import { HOLLOW, pick, rand, rgb, shade, type RGB, type Rng } from './hollowPalette';
import { addGrass, addTree, type PropBuilders } from './hollowProps';
import type { DistanceMask } from './hollowShore';
import { WATER_Y } from './hollowWater';

const C = {
  stone: rgb(HOLLOW.wallSide),
  stoneTop: rgb(HOLLOW.wallTop),
  stoneDark: rgb(HOLLOW.wallDark),
  cliff: rgb(HOLLOW.cliff),
  moss: rgb(HOLLOW.moss),
  lily: rgb(HOLLOW.lily),
  vein: rgb(HOLLOW.mossBright),
  cream: rgb(HOLLOW.cloth),
  pink: rgb(HOLLOW.foliagePink),
  green: rgb(HOLLOW.foliageGreen),
  deep: rgb(HOLLOW.foliageDeep),
  grass: rgb(HOLLOW.grass),
  wood: rgb(HOLLOW.wood),
  woodDark: rgb(HOLLOW.woodDark),
  bronze: rgb(HOLLOW.bronze),
  iron: rgb(HOLLOW.iron),
};

/** True when no floor lies within `r` metres of (x, z). */
function openWater(grid: HollowGrid, x: number, z: number, r: number): boolean {
  const t = grid.tile;
  const gx0 = Math.floor((x - r) / t), gx1 = Math.floor((x + r) / t);
  const gz0 = Math.floor((z - r) / t), gz1 = Math.floor((z + r) / t);
  for (let gz = gz0; gz <= gz1; gz++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      if (grid.room(gx, gz) < 0) continue;
      // Nearest point of this cell to (x, z).
      const nx = Math.max(gx * t, Math.min(x, (gx + 1) * t));
      const nz = Math.max(gz * t, Math.min(z, (gz + 1) * t));
      if (Math.hypot(nx - x, nz - z) < r) return false;
    }
  }
  return true;
}

/** A cupped, notched leaf. Stagger the rim height so nearby leaves can overlap. */
function addLily(geo: GeoBuilder, x: number, y: number, z: number, r: number, col: RGB, yaw: number): void {
  const base = y + r * 0.09;
  const rim = (i: number): [number, number, number] => {
    const a = yaw + i * Math.PI * 0.23;
    return [x + r * Math.cos(a), base + r * (0.12 + 0.055 * Math.sin(a * 2)), z + r * Math.sin(a)];
  };
  for (let i = 0; i < 8; i++) {
    const tint = i === 3 ? C.vein : shade(col, 0.9 + 0.32 * Math.sin(i + yaw));
    geo.tri(x, base, z, ...rim(i), ...rim(i + 1), tint, x, y - 1, z);
  }
}

/** Fold each petal along a pale central ridge around the pink bud. */
function addLotus(geo: GeoBuilder, x: number, y: number, z: number, yaw: number): void {
  for (let i = 0; i < 6; i++) {
    const a = yaw + i * Math.PI / 3, dx = Math.cos(a), dz = Math.sin(a);
    const tip = (i % 2) ? 0.22 : 0.29;
    for (const k of [-1, 1]) {
      geo.tri(x, y + 0.1, z, x + dx * 0.16 + dz * k * 0.103, y + 0.065, z + dz * 0.16 - dx * k * 0.103,
        x + dx * tip, y + 0.2, z + dz * tip, k < 0 ? C.pink : C.cream, x, y - 1, z);
    }
  }
}

interface Placed {
  x: number;
  z: number;
  r: number;
}

function crowded(placed: readonly Placed[], x: number, z: number, r: number): boolean {
  for (const p of placed) {
    if (Math.hypot(p.x - x, p.z - z) < p.r + r) return true;
  }
  return false;
}

/** Stone stacks standing in the lake, some carrying a tree or the stump of something older. */
function buildIslets(
  manifest: CompiledVisualManifest, grid: HollowGrid, shore: DistanceMask, out: PropBuilders, rng: Rng, placed: Placed[]
): void {
  const b = manifest.bounds;
  const reach = 24;
  let made = 0;
  for (let tries = 0; tries < 900 && made < 34; tries++) {
    const x = rand(rng, b.minX - reach, b.maxX + reach);
    const z = rand(rng, b.minZ - reach, b.maxZ + reach);
    const size = rand(rng, 1.6, 3.6);
    if (!openWater(grid, x, z, size + 4.5)) continue;
    if (crowded(placed, x, z, size + 7)) continue;
    placed.push({ x, z, r: size });
    made++;

    const top = rand(rng, -1.1, 0.15);
    const yaw = rng() * 0.5;
    const mossy = rng() < 0.6;
    const side = shade(C.cliff, 1.0 + rng() * 0.15);
    const cap = mossy ? shade(C.moss, 0.9 + rng() * 0.2) : shade(C.stoneTop, 0.9);
    addIslet(out, shore, x, top, z, size, yaw, side, cap, mossy, rng() * Math.PI * 2);

    const roll = rng();
    if (roll < 0.42) {
      addTree(out, rng, x, top, z, rand(rng, 3.6, 5.2), false);
      addGrass(out, rng, x + 0.8, top, z + 0.5, 1.4);
    } else if (roll < 0.62) {
      // What is left of a column.
      const h = rand(rng, 1.2, 3.4);
      out.solid.prism(x, top, z, 0.62, 0.62, 0.3, 8, C.stoneDark, C.stoneDark);
      out.solid.prism(x, top + 0.3, z, 0.5, 0.46, h, 8, C.stone, rng() < 0.5 ? C.moss : C.stoneTop);
      addGrass(out, rng, x - 0.9, top, z + 0.3, 1.3);
    } else if (roll < 0.85) {
      for (let i = 0; i < 3; i++) {
        const r = 0.4 + rng() * 0.35;
        out.foliage.blob(x + (rng() - 0.5) * size, top + r * 0.6, z + (rng() - 0.5) * size, r * 1.2, r * 0.85, r, pick(rng, [C.green, C.deep, C.pink]), rng, 0.22);
      }
      addGrass(out, rng, x, top, z, 1.5);
    }
  }
}

/** Boulders breaking the surface near the shore. */
function buildRocks(
  manifest: CompiledVisualManifest, grid: HollowGrid, shore: DistanceMask, out: PropBuilders, rng: Rng, placed: Placed[]
): void {
  const b = manifest.bounds;
  let made = 0;
  for (let tries = 0; tries < 2400 && made < 90; tries++) {
    const x = rand(rng, b.minX - 8, b.maxX + 8);
    const z = rand(rng, b.minZ - 8, b.maxZ + 8);
    if (!openWater(grid, x, z, 3.2) || openWater(grid, x, z, 7.5)) continue;
    const r = rand(rng, 0.35, 0.95);
    if (crowded(placed, x, z, r + 1.2)) continue;
    placed.push({ x, z, r });
    made++;
    out.solid.blob(x, WATER_Y + r * 0.1, z, r * 1.2, r * 0.75, r, shade(C.cliff, 1.05 + rng() * 0.2), rng, 0.24);
    shore.stampDisc(x, z, r * 0.85);
  }
}

/** Lily pads and reeds: the only green that is allowed to float. */
function buildWaterPlants(
  manifest: CompiledVisualManifest, grid: HollowGrid, out: PropBuilders, rng: Rng, placed: readonly Placed[]
): void {
  const b = manifest.bounds;
  const y = WATER_Y + 0.03;
  let clusters = 0;
  for (let tries = 0; tries < 3000 && clusters < 150; tries++) {
    const x = rand(rng, b.minX - 10, b.maxX + 10);
    const z = rand(rng, b.minZ - 10, b.maxZ + 10);
    if (!openWater(grid, x, z, 3.4) || openWater(grid, x, z, 11) || crowded(placed, x, z, 1.4)) continue;
    clusters++;
    const n = 3 + Math.floor(rng() * 6);
    for (let i = 0; i < n; i++) {
      const px = x + (rng() - 0.5) * 3.4, pz = z + (rng() - 0.5) * 3.4;
      if (!openWater(grid, px, pz, 2.8)) continue;
      const r = 0.24 + rng() * 0.29;
      const col = shade(C.lily, 0.94 + rng() * 0.3), yaw = rng() * 6.28;
      addLily(out.foliage, px, y, pz, r, col, yaw);
      if (rng() < 0.16) {
        out.foliage.blob(px, y + 0.15, pz, 0.11, 0.105, 0.11, C.pink, rng, 0.15);
        addLotus(out.foliage, px, y, pz, yaw);
      }
    }
  }

  let stands = 0;
  for (let tries = 0; tries < 2400 && stands < 110; tries++) {
    const x = rand(rng, b.minX - 4, b.maxX + 4);
    const z = rand(rng, b.minZ - 4, b.maxZ + 4);
    if (!openWater(grid, x, z, 2.5) || openWater(grid, x, z, 3.6) || crowded(placed, x, z, 0.8)) continue;
    stands++;
    const n = 4 + Math.floor(rng() * 5);
    for (let i = 0; i < n; i++) {
      const rx = x + (rng() - 0.5) * 1.1, rz = z + (rng() - 0.5) * 1.1;
      const h = 0.9 + rng() * 1.0;
      const tone = shade(rng() < 0.5 ? C.grass : C.green, 0.85 + rng() * 0.25);
      const lean = (rng() - 0.5) * 0.3;
      out.foliage.tri(rx - 0.05, WATER_Y, rz, rx + 0.05, WATER_Y, rz, rx + lean, WATER_Y + h, rz + lean * 0.5, tone, rx, WATER_Y, rz + 1);
      for (const side of [-1, 1]) {
        const dx = side * (0.21 + (i % 3) * 0.09);
        out.foliage.tri(rx, WATER_Y, rz, rx + dx * 0.55, WATER_Y + h * 0.27, rz + 0.06,
          rx + dx, WATER_Y + h * 0.62, rz + lean, shade(tone, side < 0 ? 0.69 : 1.15), rx, WATER_Y, rz + 1);
      }
      if (rng() < 0.3) out.solid.box(rx + lean, WATER_Y + h - 0.1, rz + lean * 0.5, 0.08, 0.26, 0.08, C.woodDark, C.woodDark);
    }
  }
}

/** Fold the cloth and its stitched diamond over the same central ridge. */
function addBanner(geo: GeoBuilder, cx: number, top: number, cz: number, cloth: RGB): void {
  const point = (u: number, v: number, lift = 0): [number, number, number] =>
    [cx + u, top - v, cz + 0.25 - Math.abs(u) * 0.18 + v * 0.08 + lift];
  const linen = rgb(HOLLOW.cloth);
  for (const side of [-1, 1]) {
    const x = side * 0.56;
    const light = side === 1 ? 0.78 : 1;
    const panel = (a: number, b: number, c: number, d: number, tint: RGB) =>
      geo.quad(point(0, a), point(x, b), point(x, c), point(0, d), shade(tint, light), cx, top, cz - 1);
    panel(0, 0, 0.16, 0.16, C.iron);
    panel(0.16, 0.16, 2.13, 1.64, cloth);
    panel(1.64, 2.13, 2.21, 1.72, linen);
    panel(1.72, 2.21, 2.4, 1.91, C.iron);
    geo.tri(...point(0, 0.37, 0.018), ...point(side * 0.37, 0.99, 0.018), ...point(0, 1.61, 0.018),
      C.iron, cx, top, cz - 1);
    geo.tri(...point(0, 0.62, 0.036), ...point(side * 0.2, 0.99, 0.036), ...point(0, 1.36, 0.036),
      shade(linen, light), cx, top, cz - 1);
  }
}

/** A rowboat moored off each landing, and the squad's colours flying over it. */
function buildLandings(manifest: CompiledVisualManifest, grid: HollowGrid, shore: DistanceMask, out: PropBuilders, rng: Rng, placed: Placed[]): void {
  for (const squad of manifest.squadLandings ?? []) {
    const room = manifest.rooms.find((r) => r.id === squad.roomId);
    if (!room) continue;
    const cloth = rgb(squad.color);

    // Banners on the two corners furthest from the middle of the map.
    const corners = [
      [room.minX, room.minZ], [room.maxX, room.minZ], [room.minX, room.maxZ], [room.maxX, room.maxZ],
    ].sort((p, q) => Math.hypot(q[0], q[1]) - Math.hypot(p[0], p[1]));
    for (const [cx, cz] of corners.slice(0, 2)) {
      const h = 6.2;
      out.solid.box(cx, 0, cz, 0.18, h, 0.18, C.woodDark, C.woodDark);
      out.solid.box(cx, h - 0.5, cz + 0.14, 1.46, 0.1, 0.3, C.woodDark, C.bronze);
      out.solid.prism(cx, h, cz, 0.14, 0, 0.3, 4, C.bronze, C.bronze);
      addBanner(out.foliage, cx, h - 0.5, cz, cloth);
    }

    // The boat: off whichever side has open water.
    const mx = (room.minX + room.maxX) / 2, mz = (room.minZ + room.maxZ) / 2;
    const sides: Array<[number, number, number]> = [
      [mx, room.maxZ + 4.2, Math.PI / 2], [room.maxX + 4.2, mz, 0], [room.minX - 4.2, mz, 0], [mx, room.minZ - 4.2, Math.PI / 2],
    ];
    for (const [bx, bz, yaw] of sides) {
      if (!openWater(grid, bx, bz, 3.4) || crowded(placed, bx, bz, 2.4)) continue;
      const jx = bx + (rng() - 0.5) * 3, jz = bz + (rng() - 0.5) * 0.6;
      placed.push({ x: jx, z: jz, r: 2.2 });
      const angle = yaw + (rng() - 0.5) * 0.5;
      addRowboat(out, jx, jz, angle);
      for (const d of [-1.2, -0.6, 0, 0.6, 1.2]) {
        shore.stampDisc(jx + d * Math.sin(angle), jz + d * Math.cos(angle), 0.57 - 0.12 * Math.abs(d));
      }
      // Mooring post.
      out.solid.prism(jx + 1.5, -4.4, jz + 1.6, 0.13, 0.11, 4.4 + WATER_Y + 1.0, 6, C.woodDark, C.wood);
      break;
    }
  }
}

/** The parish's bell tower, standing in the lake behind the apse. */
function buildBellTower(manifest: CompiledVisualManifest, grid: HollowGrid, shore: DistanceMask, out: PropBuilders, placed: Placed[]): void {
  const courts = manifest.rooms.filter((r) => r.tag === 'court');
  if (courts.length === 0) return;
  const apse = courts.reduce((a, r) => (r.minZ < a.minZ ? r : a));
  const x = (apse.minX + apse.maxX) / 2;
  const z = apse.minZ - 4.4;
  if (!openWater(grid, x, z, 3.2)) return;
  placed.push({ x, z, r: 5 });
  const w = 4.6;
  shore.stampRect(x - w / 2 - 0.4, z - w / 2 - 0.4, x + w / 2 + 0.4, z + w / 2 + 0.4);
  addBelfry(out, x, z);
}

/** Everything beyond the walls. None of it can be reached, so none of it needs a collider. */
export function buildScenery(
  manifest: CompiledVisualManifest, grid: HollowGrid, shore: DistanceMask, out: PropBuilders, rng: Rng
): void {
  const placed: Placed[] = [];
  buildBellTower(manifest, grid, shore, out, placed);
  buildLandings(manifest, grid, shore, out, rng, placed);
  buildIslets(manifest, grid, shore, out, rng, placed);
  buildRocks(manifest, grid, shore, out, rng, placed);
  buildWaterPlants(manifest, grid, out, rng, placed);
}
