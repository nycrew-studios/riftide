/**
 * Walkable 0.5 m grid of a compiled map (walls and pillars inflated by the largest pushbox) plus an
 * octile Dijkstra distance field: the shared basis of the spawn-plan and pacing audits.
 */
import type { ArenaJson } from './compile_map';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

export const PUSH_M = 0.595; // bellwarden, the largest pushbox (check_map.ts)
export const CELL_M = 0.5;

export interface WalkGrid {
  cols: number;
  rows: number;
  minX: number;
  minZ: number;
  walk: Uint8Array;
  cellOf(x: number, z: number): number;
  centreOf(cell: number): [number, number];
  /** Shortest walking distance (m) from the sources to every cell; Infinity where unreachable. */
  distanceField(sources: Array<{ x: number; z: number }>): Float32Array;
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax, vz = bz - az;
  const l = vx * vx + vz * vz;
  const t = l <= 1e-12 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / l));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

export function buildWalkGrid(arena: ArenaJson, visual: CompiledVisualManifest): WalkGrid {
  const { minX, maxX, minZ, maxZ } = visual.bounds;
  const cols = Math.ceil((maxX - minX) / CELL_M);
  const rows = Math.ceil((maxZ - minZ) / CELL_M);
  const walk = new Uint8Array(cols * rows);
  const cx = (ix: number) => minX + (ix + 0.5) * CELL_M;
  const cz = (iz: number) => minZ + (iz + 0.5) * CELL_M;
  for (const r of visual.rooms) {
    for (let iz = Math.floor((r.minZ - minZ) / CELL_M); iz < Math.ceil((r.maxZ - minZ) / CELL_M); iz++) {
      for (let ix = Math.floor((r.minX - minX) / CELL_M); ix < Math.ceil((r.maxX - minX) / CELL_M); ix++) {
        const x = cx(ix), z = cz(iz);
        if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) walk[iz * cols + ix] = 1;
      }
    }
  }
  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  for (const w of arena.walls) {
    const [[ax, az], [bx, bz]] = w.points;
    const pad = w.radius + PUSH_M;
    for (let iz = clamp(Math.floor((Math.min(az, bz) - pad - minZ) / CELL_M), rows - 1); iz <= clamp(Math.ceil((Math.max(az, bz) + pad - minZ) / CELL_M), rows - 1); iz++) {
      for (let ix = clamp(Math.floor((Math.min(ax, bx) - pad - minX) / CELL_M), cols - 1); ix <= clamp(Math.ceil((Math.max(ax, bx) + pad - minX) / CELL_M), cols - 1); ix++) {
        if (segDist(cx(ix), cz(iz), ax, az, bx, bz) < pad) walk[iz * cols + ix] = 0;
      }
    }
  }
  for (const p of arena.pillars) {
    const pad = p.radius + PUSH_M;
    for (let iz = clamp(Math.floor((p.z - pad - minZ) / CELL_M), rows - 1); iz <= clamp(Math.ceil((p.z + pad - minZ) / CELL_M), rows - 1); iz++) {
      for (let ix = clamp(Math.floor((p.x - pad - minX) / CELL_M), cols - 1); ix <= clamp(Math.ceil((p.x + pad - minX) / CELL_M), cols - 1); ix++) {
        if (Math.hypot(cx(ix) - p.x, cz(iz) - p.z) < pad) walk[iz * cols + ix] = 0;
      }
    }
  }
  const cellOf = (x: number, z: number) => Math.floor((z - minZ) / CELL_M) * cols + Math.floor((x - minX) / CELL_M);
  const steps = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]];
  const distanceField = (sources: Array<{ x: number; z: number }>): Float32Array => {
    const d = new Int32Array(cols * rows).fill(0x7fffffff);
    const buckets: number[][] = [];
    for (const s of sources) {
      const c = cellOf(s.x, s.z);
      d[c] = 0;
      (buckets[0] ??= []).push(c);
    }
    for (let cost = 0; cost < buckets.length; cost++) {
      const b = buckets[cost];
      if (!b) continue;
      for (const c of b) {
        if (d[c] !== cost) continue;
        const x = c % cols, z = (c - x) / cols;
        for (const [dx, dz, w] of steps) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
          const n = nz * cols + nx;
          if (!walk[n] || (dx && dz && (!walk[z * cols + nx] || !walk[nz * cols + x]))) continue;
          if (cost + w < d[n]) {
            d[n] = cost + w;
            (buckets[cost + w] ??= []).push(n);
          }
        }
      }
      buckets[cost] = undefined as unknown as number[];
    }
    const out = new Float32Array(cols * rows);
    for (let i = 0; i < d.length; i++) out[i] = d[i] === 0x7fffffff ? Infinity : (d[i] / 10) * CELL_M;
    return out;
  };
  return {
    cols, rows, minX, minZ, walk, cellOf,
    centreOf: (cell) => [cx(cell % cols), cz(Math.floor(cell / cols))],
    distanceField,
  };
}
