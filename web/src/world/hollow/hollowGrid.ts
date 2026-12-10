import type { CompiledVisualManifest, RoomTag } from '../mapTypes';

/** The map's floor as grid cells, so the kit can ask "what is next to this edge?". */
export interface HollowGrid {
  tile: number;
  minGx: number;
  minGz: number;
  cols: number;
  rows: number;
  /** Room id of a cell, or -1 for open water. */
  room(gx: number, gz: number): number;
  /** Tag of a cell's room, or null for open water. Untagged rooms read as 'yard'. */
  tag(gx: number, gz: number): RoomTag | null;
}

export function buildHollowGrid(manifest: CompiledVisualManifest): HollowGrid {
  const tile = manifest.tileSize;
  const minGx = Math.round(manifest.bounds.minX / tile);
  const minGz = Math.round(manifest.bounds.minZ / tile);
  const cols = Math.round((manifest.bounds.maxX - manifest.bounds.minX) / tile);
  const rows = Math.round((manifest.bounds.maxZ - manifest.bounds.minZ) / tile);
  const cells = new Int16Array(cols * rows).fill(-1);
  for (const t of manifest.floorTiles) {
    const gx = Math.round(t.x / tile - 0.5) - minGx;
    const gz = Math.round(t.z / tile - 0.5) - minGz;
    if (gx >= 0 && gx < cols && gz >= 0 && gz < rows) cells[gz * cols + gx] = t.roomId;
  }
  const tags: Array<RoomTag> = manifest.rooms.map((r) => r.tag ?? 'yard');
  const room = (gx: number, gz: number): number => {
    const ix = gx - minGx;
    const iz = gz - minGz;
    if (ix < 0 || ix >= cols || iz < 0 || iz >= rows) return -1;
    return cells[iz * cols + ix];
  };
  const tag = (gx: number, gz: number): RoomTag | null => {
    const r = room(gx, gz);
    return r < 0 ? null : tags[r] ?? 'yard';
  };
  return { tile, minGx, minGz, cols, rows, room, tag };
}

/**
 * How a stretch of wall is drawn. Collision is the same for all of them (the sim's capsule);
 * only the look differs. The camera looks north, so anything on a room's south side must be low.
 *  - tall:    crenellated wall on a room's north, west and east sides, where water lies beyond
 *  - parapet: waist-high stone, on the south side of a room, between rooms, and along causeways
 *  - fence:   iron spikes on a stone kerb, on the south side of yards
 *  - rail:    timber handrail along a bridge
 */
export type WallStyle = 'tall' | 'parapet' | 'fence' | 'rail';

export interface WallRun {
  /** World-space ends on the wall's centre line, a < b along the run's axis. */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  horizontal: boolean;
  style: WallStyle;
  /** True when that end of the run is a free wall end: the jamb of a doorway. */
  postA: boolean;
  postB: boolean;
  /** True when the room lies on the wall's south (or east) side; false when it lies north (or west). */
  roomOnPositiveSide: boolean;
}

function styleFor(a: RoomTag | null, b: RoomTag | null, horizontal: boolean): WallStyle {
  if (a && b) return 'parapet';
  const t = a ?? b;
  if (t === 'bridge') return 'rail';
  if (t === 'causeway') return 'parapet';
  // Side walls are seen end-on and hide nothing; of the walls that run east-west only the north one may be tall.
  if (!horizontal || !a) return 'tall';
  return t === 'yard' || t === 'node' ? 'fence' : 'parapet';
}

/** Splits every compiled wall segment into runs of one style and marks doorway jambs. */
export function classifyWallRuns(manifest: CompiledVisualManifest, grid: HollowGrid): WallRun[] {
  const tile = grid.tile;
  const key = (gx: number, gz: number): string => `${gx},${gz}`;

  // How many segments touch each grid corner: a segment end touched by nothing else is a jamb.
  const touch = new Map<string, number>();
  for (const w of manifest.wallSegments) {
    const horizontal = Math.abs(w.az - w.bz) < 1e-6;
    const fixed = Math.round((horizontal ? w.az : w.ax) / tile);
    const s = Math.round(Math.min(horizontal ? w.ax : w.az, horizontal ? w.bx : w.bz) / tile);
    const e = Math.round(Math.max(horizontal ? w.ax : w.az, horizontal ? w.bx : w.bz) / tile);
    for (let i = s; i <= e; i++) {
      const k = horizontal ? key(i, fixed) : key(fixed, i);
      touch.set(k, (touch.get(k) ?? 0) + 1);
    }
  }

  const runs: WallRun[] = [];
  for (const w of manifest.wallSegments) {
    const horizontal = Math.abs(w.az - w.bz) < 1e-6;
    const fixed = Math.round((horizontal ? w.az : w.ax) / tile);
    const s = Math.round(Math.min(horizontal ? w.ax : w.az, horizontal ? w.bx : w.bz) / tile);
    const e = Math.round(Math.max(horizontal ? w.ax : w.az, horizontal ? w.bx : w.bz) / tile);
    const freeStart = touch.get(horizontal ? key(s, fixed) : key(fixed, s)) === 1;
    const freeEnd = touch.get(horizontal ? key(e, fixed) : key(fixed, e)) === 1;

    let runStart = s;
    let runStyle: WallStyle | null = null;
    let runPositive = false;
    const flush = (end: number): void => {
      if (runStyle === null || end <= runStart) return;
      runs.push({
        ax: horizontal ? runStart * tile : fixed * tile,
        az: horizontal ? fixed * tile : runStart * tile,
        bx: horizontal ? end * tile : fixed * tile,
        bz: horizontal ? fixed * tile : end * tile,
        horizontal,
        style: runStyle,
        postA: runStart === s && freeStart,
        postB: end === e && freeEnd,
        roomOnPositiveSide: runPositive,
      });
    };
    for (let i = s; i < e; i++) {
      const a = horizontal ? grid.tag(i, fixed - 1) : grid.tag(fixed - 1, i);
      const b = horizontal ? grid.tag(i, fixed) : grid.tag(fixed, i);
      const style = styleFor(a, b, horizontal);
      const positive = !a;
      if (style !== runStyle || positive !== runPositive) {
        flush(i);
        runStart = i;
        runStyle = style;
        runPositive = positive;
      }
    }
    flush(e);
  }
  return runs;
}

/** A floor edge with open water beyond it. (nx, nz) points at the water. */
export interface RimEdge {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  nx: number;
  nz: number;
  tag: RoomTag;
}

export function collectRimEdges(grid: HollowGrid): RimEdge[] {
  const out: RimEdge[] = [];
  const t = grid.tile;
  for (let gz = grid.minGz; gz < grid.minGz + grid.rows; gz++) {
    for (let gx = grid.minGx; gx < grid.minGx + grid.cols; gx++) {
      const tag = grid.tag(gx, gz);
      if (!tag) continue;
      const x0 = gx * t, x1 = (gx + 1) * t, z0 = gz * t, z1 = (gz + 1) * t;
      if (grid.room(gx, gz - 1) < 0) out.push({ x0, z0, x1, z1: z0, nx: 0, nz: -1, tag });
      if (grid.room(gx, gz + 1) < 0) out.push({ x0, z0: z1, x1, z1, nx: 0, nz: 1, tag });
      if (grid.room(gx - 1, gz) < 0) out.push({ x0, z0, x1: x0, z1, nx: -1, nz: 0, tag });
      if (grid.room(gx + 1, gz) < 0) out.push({ x0: x1, z0, x1, z1, nx: 1, nz: 0, tag });
    }
  }
  return out;
}

/** A floor corner that juts into the water: one land cell, three of water. (nx, nz) is the diagonal out. */
export interface RimCorner {
  x: number;
  z: number;
  nx: number;
  nz: number;
  tag: RoomTag;
}

export function collectRimCorners(grid: HollowGrid): RimCorner[] {
  const out: RimCorner[] = [];
  const t = grid.tile;
  for (let vz = grid.minGz; vz <= grid.minGz + grid.rows; vz++) {
    for (let vx = grid.minGx; vx <= grid.minGx + grid.cols; vx++) {
      const quads: Array<[number, number, number, number]> = [
        [vx - 1, vz - 1, 1, 1],
        [vx, vz - 1, -1, 1],
        [vx - 1, vz, 1, -1],
        [vx, vz, -1, -1],
      ];
      let land = 0;
      let hit: [number, number, number, number] | null = null;
      for (const q of quads) {
        if (grid.room(q[0], q[1]) >= 0) {
          land++;
          hit = q;
        }
      }
      if (land !== 1 || !hit) continue;
      const tag = grid.tag(hit[0], hit[1]);
      if (!tag) continue;
      out.push({ x: vx * t, z: vz * t, nx: hit[2], nz: hit[3], tag });
    }
  }
  return out;
}

