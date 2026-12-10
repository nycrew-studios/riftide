import type { CompiledVisualManifest } from '../mapTypes';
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
  cliffDeep: rgb(HOLLOW.cliffDeep),
  moss: rgb(HOLLOW.moss),
  mossBright: rgb(HOLLOW.mossBright),
  lily: rgb(HOLLOW.lily),
  pink: rgb(HOLLOW.foliagePink),
  green: rgb(HOLLOW.foliageGreen),
  deep: rgb(HOLLOW.foliageDeep),
  grass: rgb(HOLLOW.grass),
  wood: rgb(HOLLOW.wood),
  woodLight: rgb(HOLLOW.woodLight),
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

function disc(geo: GeoBuilder, x: number, y: number, z: number, r: number, segs: number, col: RGB, yaw: number, gap = 0): void {
  // `gap` leaves out wedges, for the notch in a lily pad.
  for (let i = gap; i < segs; i++) {
    const a0 = yaw + (i / segs) * Math.PI * 2;
    const a1 = yaw + ((i + 1) / segs) * Math.PI * 2;
    geo.tri(x, y, z, x + Math.cos(a0) * r, y, z + Math.sin(a0) * r, x + Math.cos(a1) * r, y, z + Math.sin(a1) * r, col, x, y - 1, z);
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
    out.solid.box(x, -4.6, z, size * 2, top + 4.6, size * 1.7, shade(C.cliff, 1.0 + rng() * 0.15), mossy ? shade(C.moss, 0.9 + rng() * 0.2) : shade(C.stoneTop, 0.9), { yaw });
    shore.stampDisc(x, z, size * 0.92);
    // A lower step on one side.
    const sa = rng() * Math.PI * 2;
    const sx = x + Math.cos(sa) * size * 0.9, sz = z + Math.sin(sa) * size * 0.8;
    out.solid.box(sx, -4.6, sz, size * 1.1, top - 0.5 + 4.6, size, shade(C.cliffDeep, 1.1), shade(C.cliff, 1.2), { yaw: yaw + 0.3 });
    shore.stampDisc(sx, sz, size * 0.5);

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
      const r = 0.2 + rng() * 0.26;
      disc(out.foliage, px, y, pz, r, 7, shade(C.lily, 0.88 + rng() * 0.26), rng() * 6.28, 1);
      if (rng() < 0.16) out.foliage.blob(px, y + 0.09, pz, 0.11, 0.09, 0.11, C.pink, rng, 0.15);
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
      if (rng() < 0.3) out.solid.box(rx + lean, WATER_Y + h - 0.1, rz + lean * 0.5, 0.08, 0.26, 0.08, C.woodDark, C.woodDark);
    }
  }
}

/** An open boat: dark boards inside, a pale gunwale round them, two thwarts. `yaw` turns its length off the Z axis. */
function addRowboat(out: PropBuilders, x: number, z: number, yaw: number): void {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  // (across, along) in the boat's own frame to world.
  const at = (across: number, along: number): [number, number] => [x + across * cs + along * sn, z - across * sn + along * cs];
  const y = WATER_Y - 0.08;
  out.solid.box(x, y, z, 1.1, 0.14, 3.0, C.woodDark, shade(C.woodDark, 0.75), { yaw });
  for (const side of [-1, 1]) {
    const [bx, bz] = at(side * 0.6, 0);
    out.solid.box(bx, y, bz, 0.12, 0.56, 3.1, C.wood, C.woodLight, { yaw, leanX: side * 0.1 });
  }
  // Bow and stern: the boards close in to a blunt point.
  for (const end of [-1, 1]) {
    const [ex, ez] = at(0, end * 1.62);
    out.solid.box(ex, y, ez, 1.24, 0.56, 0.3, C.wood, C.woodLight, { yaw, taper: 0.6, leanZ: end * 0.16 });
  }
  for (const along of [-0.6, 0.55]) {
    const [tx, tz] = at(0, along);
    out.solid.box(tx, y + 0.32, tz, 1.16, 0.06, 0.26, C.woodLight, C.woodLight, { yaw });
  }
  // An oar shipped across the thwarts.
  const [ox, oz] = at(0.2, 0);
  out.solid.box(ox, y + 0.4, oz, 0.07, 0.05, 2.5, C.woodLight, C.woodLight, { yaw: yaw + 0.12 });
}

/** A rowboat moored off each landing, and the squad's colours flying over it. */
function buildLandings(manifest: CompiledVisualManifest, grid: HollowGrid, out: PropBuilders, rng: Rng, placed: Placed[]): void {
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
      out.solid.box(cx, h - 0.5, cz, 1.3, 0.1, 0.1, C.woodDark, C.woodDark);
      out.solid.prism(cx, h, cz, 0.14, 0, 0.3, 4, C.bronze, C.bronze);
      // The cloth hangs from the yard, cut to a swallowtail.
      const x0 = cx - 0.55, x1 = cx + 0.55, top = h - 0.5, foot = h - 2.9;
      const zc = cz + 0.07;
      out.foliage.quad([x0, top, zc], [x1, top, zc], [x1, foot + 0.4, zc], [x0, foot + 0.4, zc], cloth, cx, top, zc - 1);
      out.foliage.tri(x0, foot + 0.4, zc, cx, foot + 0.4, zc, x0, foot, zc, shade(cloth, 0.9), cx, top, zc - 1);
      out.foliage.tri(x1, foot + 0.4, zc, cx, foot + 0.4, zc, x1, foot, zc, shade(cloth, 0.9), cx, top, zc - 1);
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
      addRowboat(out, jx, jz, yaw + (rng() - 0.5) * 0.5);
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
  out.solid.box(x, -4.6, z, w + 0.8, 4.6 - 0.9, w + 0.8, C.cliff, C.moss);
  out.solid.box(x, -0.9, z, w, 6.1, w, C.stone, C.stoneTop, { taper: 0.94 });
  out.solid.box(x, 5.2, z, w + 0.2, 0.3, w + 0.2, C.stoneTop, C.stoneTop);
  // Belfry: four piers, the bell between them.
  const pier = w * 0.47 - 0.45;
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    out.solid.box(x + dx * pier, 5.5, z + dz * pier, 0.8, 1.9, 0.8, C.stone, C.stoneTop);
  }
  out.solid.prism(x, 6.0, z, 0.85, 0.42, 0.9, 8, C.bronze, shade(C.bronze, 0.8));
  out.solid.box(x, 6.9, z, 0.12, 0.5, 0.12, C.iron, C.iron);
  out.solid.box(x, 7.4, z, w + 0.3, 0.26, w + 0.3, C.stoneTop, C.stoneTop);
  out.solid.prism(x, 7.66, z, (w + 0.7) * 0.72, 0, 2.5, 4, shade(C.stoneDark, 0.82), C.stoneDark, Math.PI / 4);
  out.solid.box(x, 10.1, z, 0.1, 0.8, 0.1, C.iron, C.iron);
}

/** Everything beyond the walls. None of it can be reached, so none of it needs a collider. */
export function buildScenery(
  manifest: CompiledVisualManifest, grid: HollowGrid, shore: DistanceMask, out: PropBuilders, rng: Rng
): void {
  const placed: Placed[] = [];
  buildBellTower(manifest, grid, shore, out, placed);
  buildLandings(manifest, grid, out, rng, placed);
  buildIslets(manifest, grid, shore, out, rng, placed);
  buildRocks(manifest, grid, shore, out, rng, placed);
  buildWaterPlants(manifest, grid, out, rng, placed);
}
