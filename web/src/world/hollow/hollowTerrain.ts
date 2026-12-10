import type { CompiledVisualManifest } from '../mapTypes';
import type { GeoBuilder } from './hollowGeo';
import {
  collectRimCorners,
  collectRimEdges,
  type HollowGrid,
  type WallRun,
} from './hollowGrid';
import { HOLLOW, mixRgb, pick, rand, rgb, shade, type RGB, type Rng } from './hollowPalette';
import type { DistanceMask } from './hollowShore';

/** Half the sim's wall thickness: every wall drawn here stays inside this footprint. */
const WALL_HALF = 0.4;
/** How far below the floor the cliff is built; the water sits well above this. */
const CLIFF_FOOT = -4.4;

const C = {
  wallSide: rgb(HOLLOW.wallSide),
  wallTop: rgb(HOLLOW.wallTop),
  wallDark: rgb(HOLLOW.wallDark),
  rimTop: rgb(HOLLOW.rimTop),
  cliff: rgb(HOLLOW.cliff),
  cliffDeep: rgb(HOLLOW.cliffDeep),
  moss: rgb(HOLLOW.moss),
  mossBright: rgb(HOLLOW.mossBright),
  wood: rgb(HOLLOW.wood),
  woodLight: rgb(HOLLOW.woodLight),
  woodDark: rgb(HOLLOW.woodDark),
  iron: rgb(HOLLOW.iron),
  lantern: shade(rgb(HOLLOW.lantern), 2.6),
};

export interface TerrainBuilders {
  floor: GeoBuilder;
  solid: GeoBuilder;
  glow: GeoBuilder;
}

/** Stone floor: one quad per tile, tinted by what the room is for. Bridges get planks instead. */
export function buildFloor(manifest: CompiledVisualManifest, out: TerrainBuilders, rng: Rng): void {
  const half = manifest.tileSize / 2;
  const tints = new Map<number, RGB>();
  for (const r of manifest.rooms) tints.set(r.id, rgb(HOLLOW.floor[r.tag ?? 'yard']));
  const tags = new Map(manifest.rooms.map((r) => [r.id, r.tag ?? 'yard']));
  for (const t of manifest.floorTiles) {
    if (tags.get(t.roomId) === 'bridge') continue;
    const base = tints.get(t.roomId) ?? C.rimTop;
    out.floor.floorQuad(t.x - half, t.z - half, t.x + half, t.z + half, 0, shade(base, 0.975 + rng() * 0.05));
  }
}

/**
 * The plateau's edge: a kerb flush with the floor, then a lower shelf, then cliff down
 * into the water. Blocks vary in depth and height so the shore reads as stacked masonry.
 */
export function buildRim(grid: HollowGrid, out: TerrainBuilders, rng: Rng, shore?: DistanceMask): void {
  const kerbTop = (): RGB => {
    const r = rng();
    if (r < 0.2) return shade(C.moss, 0.95 + rng() * 0.1);
    if (r < 0.28) return shade(C.mossBright, 0.95 + rng() * 0.1);
    return shade(C.rimTop, 0.95 + rng() * 0.08);
  };
  const shelfTop = (): RGB => (rng() < 0.45 ? shade(C.moss, 0.8 + rng() * 0.15) : shade(C.cliff, 1.12 + rng() * 0.1));

  const block = (cx: number, cz: number, sx: number, sz: number): void => {
    const h1 = rand(rng, 0.8, 1.5);
    out.solid.box(cx, -h1, cz, sx, h1, sz, shade(C.cliff, 1.08 + rng() * 0.12), kerbTop());
  };
  const shelf = (cx: number, cz: number, sx: number, sz: number): void => {
    const top = -rand(rng, 0.75, 1.55);
    out.solid.box(cx, CLIFF_FOOT, cz, sx, top - CLIFF_FOOT, sz, shade(C.cliffDeep, 0.95 + rng() * 0.2), shelfTop());
    // The shelf breaks the surface, so the waterline runs round it.
    shore?.stampRect(cx - sx / 2, cz - sz / 2, cx + sx / 2, cz + sz / 2);
  };

  for (const e of collectRimEdges(grid)) {
    if (e.tag === 'bridge') continue;
    const alongX = e.nz !== 0;
    const len = grid.tile;
    const pieces = rng() < 0.45 ? [len] : [len * 0.5, len * 0.5];
    let at = 0;
    for (const piece of pieces) {
      const mid = at + piece / 2;
      at += piece;
      const d1 = rand(rng, 0.5, 0.95);
      const d2 = d1 + rand(rng, 0.35, 1.05);
      if (alongX) {
        const cx = e.x0 + mid;
        block(cx, e.z0 + (e.nz * d1) / 2, piece, d1);
        shelf(cx, e.z0 + (e.nz * d2) / 2, piece, d2);
      } else {
        const cz = e.z0 + mid;
        block(e.x0 + (e.nx * d1) / 2, cz, d1, piece);
        shelf(e.x0 + (e.nx * d2) / 2, cz, d2, piece);
      }
    }
  }

  for (const c of collectRimCorners(grid)) {
    if (c.tag === 'bridge') continue;
    const d1 = rand(rng, 0.7, 0.95);
    const d2 = d1 + rand(rng, 0.4, 0.9);
    block(c.x + (c.nx * d1) / 2, c.z + (c.nz * d1) / 2, d1, d1);
    shelf(c.x + (c.nx * d2) / 2, c.z + (c.nz * d2) / 2, d2, d2);
  }
}

/** A box laid along a wall run: `along` metres from the run's start, `len` long, `thick` across. */
function alongBox(
  geo: GeoBuilder, run: WallRun, along: number, len: number,
  y0: number, h: number, thick: number, side: RGB, top: RGB
): void {
  const mid = along + len / 2;
  if (run.horizontal) geo.box(run.ax + mid, y0, run.az, len, h, thick, side, top);
  else geo.box(run.ax, y0, run.az + mid, thick, h, len, side, top);
}

function runLength(run: WallRun): number {
  return run.horizontal ? run.bx - run.ax : run.bz - run.az;
}

function buildTallWall(run: WallRun, out: TerrainBuilders, rng: Rng): void {
  const L = runLength(run);
  // Walk in 2 m blocks; the first and last reach half a wall-thickness past the run to square off corners.
  for (let s = 0; s < L - 1e-6; s += 2) {
    const start = s === 0 ? -WALL_HALF : s;
    const end = s + 2 >= L - 1e-6 ? L + WALL_HALF : s + 2;
    const len = end - start;
    const ruined = rng() < 0.1;
    const h = ruined ? rand(rng, 1.3, 2.1) : rand(rng, 2.75, 3.25);
    const tint = 0.94 + rng() * 0.12;
    alongBox(out.solid, run, start, len, 0, 0.42, 2 * WALL_HALF + 0.08, shade(C.wallDark, tint), shade(C.wallDark, tint));
    alongBox(out.solid, run, start, len, 0.42, h - 0.42, 2 * WALL_HALF, shade(C.wallSide, tint), shade(C.wallTop, tint));
    if (ruined) continue;
    // Two merlons per block.
    const merlon = 0.62;
    for (const frac of [0.25, 0.75]) {
      const mAt = start + len * frac - merlon / 2;
      alongBox(out.solid, run, mAt, merlon, h, rand(rng, 0.42, 0.56), 2 * WALL_HALF, shade(C.wallSide, tint * 1.03), shade(C.wallTop, tint * 1.04));
    }
  }
}

function buildParapet(run: WallRun, out: TerrainBuilders, rng: Rng): void {
  const L = runLength(run);
  for (let s = 0; s < L - 1e-6; s += 2) {
    const start = s === 0 ? -WALL_HALF : s;
    const end = s + 2 >= L - 1e-6 ? L + WALL_HALF : s + 2;
    const len = end - start;
    const h = rand(rng, 0.92, 1.08);
    const tint = 0.95 + rng() * 0.1;
    alongBox(out.solid, run, start, len, 0, h, 2 * WALL_HALF - 0.1, shade(C.wallSide, tint), shade(C.wallSide, tint));
    alongBox(out.solid, run, start + 0.03, len - 0.06, h, 0.13, 2 * WALL_HALF + 0.04, shade(C.wallTop, tint), rng() < 0.18 ? shade(C.moss, 1.0) : shade(C.wallTop, tint * 1.05));
  }
}

function buildFence(run: WallRun, out: TerrainBuilders, rng: Rng): void {
  const L = runLength(run);
  const kerbH = 0.32;
  alongBox(out.solid, run, -WALL_HALF, L + 2 * WALL_HALF, 0, kerbH, 2 * WALL_HALF, C.wallSide, C.wallTop);
  // Stone posts every 4 m, iron between them.
  for (let s = 0; s <= L + 1e-6; s += 4) {
    const tint = 0.95 + rng() * 0.1;
    alongBox(out.solid, run, s - 0.28, 0.56, kerbH, 1.05, 0.56, shade(C.wallSide, tint), shade(C.wallTop, tint));
    alongBox(out.solid, run, s - 0.34, 0.68, kerbH + 1.05, 0.12, 0.68, shade(C.wallTop, tint), shade(C.wallTop, tint * 1.05));
  }
  alongBox(out.solid, run, 0, L, kerbH + 0.16, 0.06, 0.06, C.iron, C.iron);
  alongBox(out.solid, run, 0, L, kerbH + 0.82, 0.06, 0.06, C.iron, C.iron);
  for (let s = 0.4; s < L - 0.2; s += 0.4) {
    if (Math.abs(s % 4) < 0.3 || Math.abs((s % 4) - 4) < 0.3) continue; // a post stands here
    const px = run.horizontal ? run.ax + s : run.ax;
    const pz = run.horizontal ? run.az : run.az + s;
    out.solid.box(px, kerbH, pz, 0.06, 0.98, 0.06, C.iron, C.iron);
    out.solid.prism(px, kerbH + 0.98, pz, 0.07, 0, 0.2, 4, C.iron, C.iron, Math.PI / 4);
  }
}

function buildRail(run: WallRun, out: TerrainBuilders, rng: Rng): void {
  const L = runLength(run);
  for (let s = 0; s <= L + 1e-6; s += 2) {
    const px = run.horizontal ? run.ax + s : run.ax;
    const pz = run.horizontal ? run.az : run.az + s;
    const tone = pick(rng, [C.wood, C.woodDark, C.woodLight]);
    out.solid.box(px, -0.2, pz, 0.2, 1.3 + rng() * 0.12, 0.2, tone, C.woodLight);
  }
  alongBox(out.solid, run, -0.15, L + 0.3, 0.5, 0.09, 0.1, C.woodDark, C.wood);
  alongBox(out.solid, run, -0.15, L + 0.3, 0.95, 0.1, 0.12, C.wood, C.woodLight);
}

/** A doorway jamb: a stout post at a free wall end, most of them carrying a lantern. */
function buildGatePost(x: number, z: number, style: WallRun['style'], out: TerrainBuilders, rng: Rng): void {
  if (style === 'rail') {
    out.solid.box(x, -0.2, z, 0.3, 2.3, 0.3, C.woodDark, C.wood);
    out.solid.box(x, 2.0, z, 0.5, 0.08, 0.5, C.woodDark, C.woodDark);
    out.glow.box(x, 1.62, z, 0.26, 0.32, 0.26, C.lantern, C.lantern, { bottom: true });
    return;
  }
  const tall = style === 'tall';
  const w = tall ? 1.1 : 0.96;
  const h = tall ? rand(rng, 3.5, 3.9) : rand(rng, 1.7, 2.0);
  const tint = 0.96 + rng() * 0.08;
  out.solid.box(x, 0, z, w + 0.12, 0.4, w + 0.12, shade(C.wallDark, tint), shade(C.wallDark, tint));
  out.solid.box(x, 0.4, z, w, h - 0.4, w, shade(C.wallSide, tint), shade(C.wallTop, tint));
  out.solid.box(x, h, z, w + 0.16, 0.16, w + 0.16, shade(C.wallTop, tint), shade(C.wallTop, tint * 1.05));
  if (rng() < 0.7) {
    // Lantern: iron cage round a warm pane, under a little roof.
    out.glow.box(x, h + 0.22, z, 0.3, 0.36, 0.3, C.lantern, C.lantern);
    out.solid.box(x, h + 0.16, z, 0.4, 0.07, 0.4, C.iron, C.iron);
    out.solid.prism(x, h + 0.58, z, 0.34, 0, 0.26, 4, C.iron, C.iron, Math.PI / 4);
  } else {
    out.solid.prism(x, h + 0.16, z, w * 0.6, 0, 0.5, 4, shade(C.wallTop, tint), shade(C.wallTop, tint), Math.PI / 4);
  }
}

export function buildWalls(runs: readonly WallRun[], out: TerrainBuilders, rng: Rng): void {
  for (const run of runs) {
    if (run.style === 'tall') buildTallWall(run, out, rng);
    else if (run.style === 'parapet') buildParapet(run, out, rng);
    else if (run.style === 'fence') buildFence(run, out, rng);
    else buildRail(run, out, rng);
    if (run.postA) buildGatePost(run.ax, run.az, run.style, out, rng);
    if (run.postB) buildGatePost(run.bx, run.bz, run.style, out, rng);
  }
}

/** Timber bridges: a plank deck on two stringers, carried by piles driven into the lake bed. */
export function buildBridges(manifest: CompiledVisualManifest, out: TerrainBuilders, rng: Rng): void {
  for (const r of manifest.rooms) {
    if (r.tag !== 'bridge') continue;
    const sx = r.maxX - r.minX;
    const sz = r.maxZ - r.minZ;
    const alongX = sx >= sz;
    const length = alongX ? sx : sz;
    const width = alongX ? sz : sx;
    const cross = (alongX ? r.minZ + r.maxZ : r.minX + r.maxX) / 2;
    const start = alongX ? r.minX : r.minZ;

    // Stone abutments under each end, so the lake does not run in beneath the floor.
    for (const end of [start + 0.3, start + length - 0.3]) {
      const h = -0.14 - CLIFF_FOOT;
      if (alongX) out.solid.box(end, CLIFF_FOOT, cross, 0.6, h, width + 0.9, C.cliff, C.cliff);
      else out.solid.box(cross, CLIFF_FOOT, end, width + 0.9, h, 0.6, C.cliff, C.cliff);
    }

    const pitch = 0.62;
    const n = Math.round(length / pitch);
    const step = length / n;
    for (let i = 0; i < n; i++) {
      const at = start + (i + 0.5) * step;
      const tone = shade(mixRgb(C.wood, pick(rng, [C.woodLight, C.woodDark, C.wood]), 0.55), 0.94 + rng() * 0.12);
      const w = width + 0.46 + (rng() - 0.5) * 0.12;
      const yaw = (rng() - 0.5) * 0.03;
      // The deck's top is the walking surface: exactly y = 0.
      if (alongX) out.solid.box(at, -0.14, cross, step - 0.05, 0.14, w, shade(tone, 0.8), tone, { yaw });
      else out.solid.box(cross, -0.14, at, w, 0.14, step - 0.05, shade(tone, 0.8), tone, { yaw });
    }
    for (const side of [-1, 1]) {
      const off = cross + side * (width / 2 - 0.25);
      if (alongX) out.solid.box(start + length / 2, -0.46, off, length + 0.3, 0.32, 0.3, C.woodDark, C.woodDark);
      else out.solid.box(off, -0.46, start + length / 2, 0.3, 0.32, length + 0.3, C.woodDark, C.woodDark);
      for (let s = 1; s < length; s += 4) {
        const px = alongX ? start + s : off;
        const pz = alongX ? off : start + s;
        out.solid.prism(px, CLIFF_FOOT, pz, 0.24, 0.2, -0.46 - CLIFF_FOOT, 6, C.woodDark, C.woodDark, rng() * 3);
      }
    }
  }
}

/** Where a map light stands in this kit: drawn in to the foot of the nearest wall. */
export function shrineSpot(manifest: CompiledVisualManifest, x: number, z: number): { x: number; z: number } {
  let best = Infinity;
  let spot = { x, z };
  for (const w of manifest.wallSegments) {
    const dx = w.bx - w.ax, dz = w.bz - w.az;
    const len2 = dx * dx + dz * dz;
    const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - w.ax) * dx + (z - w.az) * dz) / len2));
    const nx = w.ax + t * dx, nz = w.az + t * dz;
    const d = Math.hypot(x - nx, z - nz);
    if (d >= best || d < 1e-3) continue;
    best = d;
    const reach = w.radius + 0.34;
    spot = { x: nx + ((x - nx) / d) * reach, z: nz + ((z - nz) / d) * reach };
  }
  return spot;
}

/**
 * Wall lanterns: a squat stone shrine with a lit window. The map's lights have no collider,
 * so each shrine is set against the nearest wall, where only someone pressed to the wall meets it.
 */
export function buildShrineLanterns(manifest: CompiledVisualManifest, out: TerrainBuilders, rng: Rng): void {
  for (const b of manifest.braziers) {
    const { x, z } = shrineSpot(manifest, b.x, b.z);
    const tint = 0.96 + rng() * 0.08;
    out.solid.box(x, 0, z, 0.62, 0.7, 0.62, shade(C.wallSide, tint), shade(C.wallTop, tint));
    out.glow.box(x, 0.7, z, 0.36, 0.36, 0.36, C.lantern, C.lantern);
    out.solid.box(x, 1.06, z, 0.7, 0.1, 0.7, shade(C.wallTop, tint), shade(C.wallTop, tint));
    out.solid.prism(x, 1.16, z, 0.42, 0, 0.36, 4, shade(C.wallSide, tint), shade(C.wallSide, tint), Math.PI / 4);
  }
}
