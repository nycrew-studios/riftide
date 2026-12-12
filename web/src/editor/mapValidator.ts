import type { CompiledVisualManifest, MapSource } from '../world/mapTypes';
import { compileMap, type ArenaJson } from '../world/mapCompiler';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  message: string;
  x?: number;
  z?: number;
}

export interface LiveValidationResult {
  ok: boolean;
  compiled: { arena: ArenaJson; visual: CompiledVisualManifest } | null;
  issues: ValidationIssue[];
  stats: {
    rooms: number;
    doorways: number;
    wallSegments: number;
    pillars: number;
    spawns: number;
    chests: number;
    seams: number;
    minDoorwayClearanceM: number | null;
    minPillarClearanceM: number | null;
    reachablePct: number;
  };
}

const CELL_M = 0.5;
const MAX_COMPILE_TILES = 250_000;
const MAX_BFS_CELLS = 2_000_000; // 12 MB for walkable, visited and the queue combined.

// compileMap itself iterates the entire tile rectangle, even between distant rooms.
// Reject malformed or excessive spans before it can allocate the floor tiles.
function checkTileBounds(source: MapSource): void {
  if (!Number.isFinite(source.tileSize) || source.tileSize <= 0) {
    throw new Error('Tile size must be finite and positive.');
  }
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const { gx, gz, gw, gd } of source.rooms) {
    if (![gx, gz, gw, gd, gx + gw, gz + gd].every(Number.isSafeInteger) || gw <= 0 || gd <= 0) {
      throw new Error('Rooms require integer grid coordinates and positive tile dimensions.');
    }
    minX = Math.min(minX, gx);
    minZ = Math.min(minZ, gz);
    maxX = Math.max(maxX, gx + gw);
    maxZ = Math.max(maxZ, gz + gd);
  }
  // The compiler rounds world coordinates to millimetres before scanning for seats.
  const safeEdge = (edge: number) => Number.isSafeInteger(Math.round(edge * source.tileSize * 1000));
  if (![minX, minZ, maxX, maxZ].every(safeEdge)) {
    throw new Error('Map bounds exceed supported world coordinate precision.');
  }
  if ((maxX - minX) * (maxZ - minZ) > MAX_COMPILE_TILES) {
    throw new Error(`Map bounds exceed the live reachability limit of ${MAX_COMPILE_TILES} tiles.`);
  }
}

function pointToSegmentDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-12) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

function rasterizeWalkable(visual: CompiledVisualManifest, cols: number, rows: number): Uint8Array {
  const { minX, minZ } = visual.bounds;
  const walkable = new Uint8Array(cols * rows);
  // Inclusive cell-center bounds, clipped to the grid. Rooms fill contiguous row runs.
  const first = (v: number, origin: number) => Math.max(0, Math.ceil((v - origin) / CELL_M - 0.5));
  const last = (v: number, origin: number, size: number) =>
    Math.min(size - 1, Math.floor((v - origin) / CELL_M - 0.5));
  for (const r of visual.rooms) {
    const x0 = first(r.minX, minX);
    const x1 = last(r.maxX, minX, cols);
    const z0 = first(r.minZ, minZ);
    const z1 = last(r.maxZ, minZ, rows);
    for (let iz = z0; iz <= z1; iz++) {
      walkable.fill(1, iz * cols + x0, iz * cols + x1 + 1);
    }
  }

  // Only test centers in each inflated AABB. The exact capsule test preserves
  // rounded wall ends; a pillar is a zero-length segment with the same inflation.
  function carve(ax: number, az: number, bx: number, bz: number, radius: number): void {
    const pad = radius + 0.55;
    const x0 = first(Math.min(ax, bx) - pad, minX);
    const x1 = last(Math.max(ax, bx) + pad, minX, cols);
    const z0 = first(Math.min(az, bz) - pad, minZ);
    const z1 = last(Math.max(az, bz) + pad, minZ, rows);
    for (let iz = z0; iz <= z1; iz++) {
      const cz = minZ + (iz + 0.5) * CELL_M;
      for (let ix = x0; ix <= x1; ix++) {
        const idx = iz * cols + ix;
        if (!walkable[idx]) continue;
        const cx = minX + (ix + 0.5) * CELL_M;
        if (pointToSegmentDist(cx, cz, ax, az, bx, bz) < pad) walkable[idx] = 0;
      }
    }
  }
  for (const w of visual.wallSegments) carve(w.ax, w.az, w.bx, w.bz, w.radius);
  for (const p of visual.pillars) carve(p.x, p.z, p.x, p.z, p.radius);
  return walkable;
}

/**
 * Fast browser-side invariant validator mirroring `web/tools/check_map.ts`.
 * Runs synchronously on every edit so designers get instant visual feedback.
 */
export function validateMapLive(source: MapSource): LiveValidationResult {
  const issues: ValidationIssue[] = [];

  if (source.rooms.length === 0) {
    issues.push({ severity: 'error', message: 'Map must contain at least 1 room.' });
    return {
      ok: false,
      compiled: null,
      issues,
      stats: {
        rooms: 0,
        doorways: source.doorways.length,
        wallSegments: 0,
        pillars: source.pillars.length,
        spawns: source.spawns.length,
        chests: source.chests.length,
        seams: source.seams.length,
        minDoorwayClearanceM: null,
        minPillarClearanceM: null,
        reachablePct: 0,
      },
    };
  }

  let compiled: { arena: ArenaJson; visual: CompiledVisualManifest };
  try {
    checkTileBounds(source);
    compiled = compileMap(source);
  } catch (err) {
    issues.push({
      severity: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
    return {
      ok: false,
      compiled: null,
      issues,
      stats: {
        rooms: source.rooms.length,
        doorways: source.doorways.length,
        wallSegments: 0,
        pillars: source.pillars.length,
        spawns: source.spawns.length,
        chests: source.chests.length,
        seams: source.seams.length,
        minDoorwayClearanceM: null,
        minPillarClearanceM: null,
        reachablePct: 0,
      },
    };
  }

  const { arena, visual } = compiled;

  // 1. Extraction seams requirement (kSeams = 3 in combat_core)
  if (source.seams.length !== 3) {
    issues.push({
      severity: 'error',
      message: `combat_core requires exactly 3 extraction seams (currently ${source.seams.length}).`,
    });
  }

  // 2. Pillar clearances >= 1.2m
  let minPillarClearance = Infinity;
  for (let i = 0; i < visual.pillars.length; i++) {
    const p1 = visual.pillars[i];
    for (let j = i + 1; j < visual.pillars.length; j++) {
      const p2 = visual.pillars[j];
      const gap = Math.hypot(p1.x - p2.x, p1.z - p2.z) - p1.radius - p2.radius;
      if (gap < minPillarClearance) minPillarClearance = gap;
      if (gap < 1.2) {
        issues.push({
          severity: 'error',
          message: `Pillar #${i} & #${j} gap ${gap.toFixed(2)}m < 1.20m minimum.`,
          x: (p1.x + p2.x) * 0.5,
          z: (p1.z + p2.z) * 0.5,
        });
      }
    }
    for (const w of visual.wallSegments) {
      const gap = pointToSegmentDist(p1.x, p1.z, w.ax, w.az, w.bx, w.bz) - p1.radius - w.radius;
      if (gap < minPillarClearance) minPillarClearance = gap;
      if (gap < 1.2) {
        issues.push({
          severity: 'error',
          message: `Pillar #${i} to wall gap ${gap.toFixed(2)}m < 1.20m minimum.`,
          x: p1.x,
          z: p1.z,
        });
      }
    }
  }

  // 3. Doorway clearances (>= 2.4 * maxHurtDiameter; typical max hurt diameter ~1.18m => ~2.83m)
  // Using 2.30m warning / 2.16m error for standard actors (exact check runs on Save via check_map.ts)
  let minDoorwayClearance = Infinity;
  for (const d of visual.doorways) {
    let minNegDist = Infinity;
    let minPosDist = Infinity;
    for (const w of visual.wallSegments) {
      if (d.axis === 'z') {
        if (Math.abs(w.az - d.z) < 0.05 && Math.abs(w.bz - d.z) < 0.05) {
          const wMinX = Math.min(w.ax, w.bx);
          const wMaxX = Math.max(w.ax, w.bx);
          if (wMaxX <= d.x + 1e-6) minNegDist = Math.min(minNegDist, d.x - (wMaxX + w.radius));
          if (wMinX >= d.x - 1e-6) minPosDist = Math.min(minPosDist, wMinX - w.radius - d.x);
        }
      } else {
        if (Math.abs(w.ax - d.x) < 0.05 && Math.abs(w.bx - d.x) < 0.05) {
          const wMinZ = Math.min(w.az, w.bz);
          const wMaxZ = Math.max(w.az, w.bz);
          if (wMaxZ <= d.z + 1e-6) minNegDist = Math.min(minNegDist, d.z - (wMaxZ + w.radius));
          if (wMinZ >= d.z - 1e-6) minPosDist = Math.min(minPosDist, wMinZ - w.radius - d.z);
        }
      }
    }
    const clearWidth =
      Number.isFinite(minNegDist) && Number.isFinite(minPosDist)
        ? minNegDist + minPosDist
        : d.width - source.wallThickness;
    if (clearWidth < minDoorwayClearance) minDoorwayClearance = clearWidth;
    if (clearWidth < 2.4) {
      issues.push({
        severity: 'error',
        message: `Doorway "${d.id}" clear width ${clearWidth.toFixed(2)}m is too narrow (use >= 2-3 tiles wide).`,
        x: d.x,
        z: d.z,
      });
    }
  }

  // 4. Fast 0.5m inflated BFS reachability from playerStart
  const { minX, maxX, minZ, maxZ } = visual.bounds;
  const cols = Math.ceil((maxX - minX) / CELL_M);
  const rows = Math.ceil((maxZ - minZ) / CELL_M);
  const total = cols * rows;

  let reachablePct = 0;
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_BFS_CELLS) {
    issues.push({
      severity: 'error',
      message: `Invalid or oversized live reachability grid (limit ${MAX_BFS_CELLS} cells at ${CELL_M}m).`,
    });
  } else {
    const walkable = rasterizeWalkable(visual, cols, rows);
    const visited = new Uint8Array(total);
    let walkableCount = 0;
    for (let i = 0; i < total; i++) walkableCount += walkable[i];

    const toCell = (x: number, z: number): [number, number] => [
      Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / CELL_M))),
      Math.max(0, Math.min(rows - 1, Math.floor((z - minZ) / CELL_M))),
    ];

    const [sx, sz] = toCell(source.playerStart.x, source.playerStart.z);
    const startIdx = sz * cols + sx;
    let reached = 0;

    if (!walkable[startIdx]) {
      issues.push({
        severity: 'error',
        message: 'Player Start is blocked or outside rooms.',
        x: source.playerStart.x,
        z: source.playerStart.z,
      });
    } else {
      const q = new Int32Array(total);
      let head = 0;
      let tail = 0;
      visited[startIdx] = 1;
      q[tail++] = startIdx;
      while (head < tail) {
        const cur = q[head++];
        reached++;
        const cx = cur % cols;
        const cz = (cur - cx) / cols;
        if (cx + 1 < cols && !visited[cur + 1] && walkable[cur + 1]) {
          visited[cur + 1] = 1;
          q[tail++] = cur + 1;
        }
        if (cx - 1 >= 0 && !visited[cur - 1] && walkable[cur - 1]) {
          visited[cur - 1] = 1;
          q[tail++] = cur - 1;
        }
        if (cz + 1 < rows && !visited[cur + cols] && walkable[cur + cols]) {
          visited[cur + cols] = 1;
          q[tail++] = cur + cols;
        }
        if (cz - 1 >= 0 && !visited[cur - cols] && walkable[cur - cols]) {
          visited[cur - cols] = 1;
          q[tail++] = cur - cols;
        }
      }
      reachablePct = walkableCount > 0 ? Math.round((reached / walkableCount) * 100) : 0;

      const isReachable = (x: number, z: number): boolean => {
        const [tx, tz] = toCell(x, z);
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = tx + dx;
            const nz = tz + dz;
            if (nx >= 0 && nx < cols && nz >= 0 && nz < rows && visited[nz * cols + nx]) {
              return true;
            }
          }
        }
        return false;
      };

      for (const r of visual.rooms) {
        const [x0, z0] = toCell(r.minX + 0.25, r.minZ + 0.25);
        const [x1, z1] = toCell(r.maxX - 0.25, r.maxZ - 0.25);
        let anyReached = false;
        for (let iz = z0; iz <= z1 && !anyReached; iz++) {
          for (let ix = x0; ix <= x1; ix++) {
            if (visited[iz * cols + ix]) {
              anyReached = true;
              break;
            }
          }
        }
        if (!anyReached) {
          issues.push({
            severity: 'error',
            message: `Room #${r.id} "${r.name}" is disconnected from Player Start (add a doorway!).`,
            x: (r.minX + r.maxX) * 0.5,
            z: (r.minZ + r.maxZ) * 0.5,
          });
        }
      }
      for (let i = 0; i < source.spawns.length; i++) {
        const sp = source.spawns[i];
        if (!isReachable(sp.x, sp.z)) {
          issues.push({
            severity: 'error',
            message: `Spawn #${i} (${sp.kind}) is unreachable.`,
            x: sp.x,
            z: sp.z,
          });
        }
      }
      for (let i = 0; i < source.chests.length; i++) {
        const ch = source.chests[i];
        if (!isReachable(ch.x, ch.z)) {
          issues.push({
            severity: 'error',
            message: `Chest #${i} (${ch.label}) is unreachable.`,
            x: ch.x,
            z: ch.z,
          });
        }
      }
      for (let i = 0; i < source.seams.length; i++) {
        const sm = source.seams[i];
        if (!isReachable(sm.x, sm.z)) {
          issues.push({
            severity: 'error',
            message: `Seam #${i} (${sm.label}) is unreachable.`,
            x: sm.x,
            z: sm.z,
          });
        }
      }
    }
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    compiled: { arena, visual },
    issues,
    stats: {
      rooms: visual.rooms.length,
      doorways: visual.doorways.length,
      wallSegments: visual.wallSegments.length,
      pillars: visual.pillars.length,
      spawns: visual.spawns.length,
      chests: visual.chests.length,
      seams: visual.seams.length,
      minDoorwayClearanceM: Number.isFinite(minDoorwayClearance) ? minDoorwayClearance : null,
      minPillarClearanceM: Number.isFinite(minPillarClearance) ? minPillarClearance : null,
      reachablePct,
    },
  };
}
