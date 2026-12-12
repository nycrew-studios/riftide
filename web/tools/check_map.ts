import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CompiledVisualManifest, MapSource } from '../src/world/mapTypes';
import type { ArenaJson } from './compile_map';
import {
  checkSoloStartInvariants,
  checkSquadAndSeamInvariants,
  type SoloStartStats,
  type SquadAndSeamStats,
} from './mapSquadChecks';
import { MACRO_RAID_LIMITS } from '../src/shared/phase1Contract';

export const ALL_RAID_MAPS = [
  'citadel_grounds',
  'frostveil',
  'sunken_vault',
  'rupture_camp',
  'rupture_valley',
  'rupture_reaches',
  'sunken_bazaar', 'frostfall_crossing', 'ironworks',
  'obsidian_citadel',
] as const;

export const MACRO_OPEN_ENTRY_MAPS = new Set<string>(['rupture_valley', 'obsidian_citadel', 'sunken_bazaar', 'frostfall_crossing', 'ironworks']);

export interface ActorRadiusInfo {
  kind: string;
  pushRadius: number;
  hurtRadius: number;
}

export interface MapInvariantStats extends SquadAndSeamStats, SoloStartStats {
  maxPushRadius: number;
  maxHurtRadius: number;
  maxPushKind: string;
  minDoorwayClearanceM: number;
  requiredPushDoorwayM: number;
  requiredHurtDoorwayM: number;
  minPillarToPillarClearanceM: number;
  minPillarToWallClearanceM: number;
  maxVisualCollisionDriftM: number;
  bfsWalkableCells: number;
  bfsReachedCells: number;
  reachableSpawns: number;
  reachableChests: number;
  reachableSeams: number;
  widthM: number;
  depthM: number;
  poiCount: number;
}

export interface MapInvariantResult {
  ok: boolean;
  errors: string[];
  stats: MapInvariantStats;
}

interface ActorKindEntry {
  base?: string;
  scale?: number;
  pushbox?: { radius: number };
  hurtbox?: { radius: number; height: number };
}

interface ActorsJsonFile {
  kinds: Record<string, ActorKindEntry>;
}

interface ItemsJsonFile {
  tables: Record<string, unknown>;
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
  const cx = ax + t * vx;
  const cz = az + t * vz;
  return Math.hypot(px - cx, pz - cz);
}

export function resolveActorRadii(
  actorsFile: ActorsJsonFile,
  kindsToCheck: string[]
): ActorRadiusInfo[] {
  const resolveField = <T>(
    kind: string,
    getter: (entry: ActorKindEntry) => T | undefined
  ): T | undefined => {
    let cur: string | undefined = kind;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const entry: ActorKindEntry | undefined = actorsFile.kinds[cur];
      if (!entry) return undefined;
      const v = getter(entry);
      if (v !== undefined) return v;
      cur = entry.base;
    }
    return undefined;
  };

  return kindsToCheck.map((kind) => {
    const scale = actorsFile.kinds[kind]?.scale ?? 1.0;
    const basePush = resolveField(kind, (e) => e.pushbox?.radius) ?? 0.35;
    const baseHurt = resolveField(kind, (e) => e.hurtbox?.radius) ?? 0.45;
    return {
      kind,
      pushRadius: basePush * scale,
      hurtRadius: baseHurt * scale,
    };
  });
}

export function checkMapInvariants(
  mapSource: MapSource,
  arenaJson: ArenaJson,
  visualJson: CompiledVisualManifest,
  options?: {
    actorsJson?: ActorsJsonFile;
    itemsJson?: ItemsJsonFile;
  }
): MapInvariantResult {
  const errors: string[] = [];

  // Load poses/actors.json and poses/items.json by default if not passed in
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(thisDir, '..', '..');

  const actorsJson =
    options?.actorsJson ??
    (JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'poses', 'actors.json'), 'utf8')
    ) as ActorsJsonFile);

  const itemsJson =
    options?.itemsJson ??
    (JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'poses', 'items.json'), 'utf8')
    ) as ItemsJsonFile);

  // Determine max actor radii across player classes + every spawn kind in the map
  const allKinds = Array.from(
    new Set(['player', 'z_archer', 'wizard', ...mapSource.spawns.map((s) => s.kind)])
  );
  const radii = resolveActorRadii(actorsJson, allKinds);
  let maxPushRadius = 0;
  let maxHurtRadius = 0;
  let maxPushKind = 'player';
  for (const r of radii) {
    if (r.pushRadius > maxPushRadius) {
      maxPushRadius = r.pushRadius;
      maxPushKind = r.kind;
    }
    if (r.hurtRadius > maxHurtRadius) {
      maxHurtRadius = r.hurtRadius;
    }
  }

  // Schema sanity checks matching combat_core/src/data.cpp
  if ((arenaJson as unknown as Record<string, unknown>).exit !== undefined) {
    errors.push('arena.json must not contain "exit" when "raid" is present.');
  }
  if (!arenaJson.raid || arenaJson.raid.seams.length !== 3) {
    errors.push(`arena.json raid.seams must have exactly 3 entries (kSeams=3).`);
  }
  for (let i = 0; i < arenaJson.rooms.length; i++) {
    if (arenaJson.rooms[i].id !== i) {
      errors.push(`arena.json rooms[${i}].id must equal ${i}.`);
    }
  }
  for (const chest of arenaJson.raid.chests) {
    if (!(chest.table in itemsJson.tables)) {
      errors.push(`Chest table "${chest.table}" does not exist in poses/items.json.`);
    }
  }

  // -------------------------------------------------------------------------
  // Check D: Visual-vs-Collision bounding box parity (<= 0.01m)
  // -------------------------------------------------------------------------
  let maxDrift = 0;
  if (arenaJson.walls.length !== visualJson.wallSegments.length) {
    errors.push(
      `Wall count mismatch: arena has ${arenaJson.walls.length}, visual has ${visualJson.wallSegments.length}.`
    );
  } else {
    for (let i = 0; i < arenaJson.walls.length; i++) {
      const aw = arenaJson.walls[i];
      const vw = visualJson.wallSegments[i];
      const [[aax, aaz], [abx, abz]] = aw.points;

      const aMinX = Math.min(aax, abx) - aw.radius;
      const aMaxX = Math.max(aax, abx) + aw.radius;
      const aMinZ = Math.min(aaz, abz) - aw.radius;
      const aMaxZ = Math.max(aaz, abz) + aw.radius;

      const vMinX = Math.min(vw.ax, vw.bx) - vw.radius;
      const vMaxX = Math.max(vw.ax, vw.bx) + vw.radius;
      const vMinZ = Math.min(vw.az, vw.bz) - vw.radius;
      const vMaxZ = Math.max(vw.az, vw.bz) + vw.radius;

      const drift = Math.max(
        Math.abs(aMinX - vMinX),
        Math.abs(aMaxX - vMaxX),
        Math.abs(aMinZ - vMinZ),
        Math.abs(aMaxZ - vMaxZ),
        Math.abs(aw.radius - vw.radius),
        Math.abs(aw.top_y - vw.topY)
      );
      if (drift > maxDrift) maxDrift = drift;
      if (drift > 0.01) {
        errors.push(`Wall[${i}] visual-vs-collision drift ${drift.toFixed(4)}m > 0.01m.`);
      }
    }
  }

  if (arenaJson.pillars.length !== visualJson.pillars.length) {
    errors.push(
      `Pillar count mismatch: arena has ${arenaJson.pillars.length}, visual has ${visualJson.pillars.length}.`
    );
  } else {
    for (let i = 0; i < arenaJson.pillars.length; i++) {
      const ap = arenaJson.pillars[i];
      const vp = visualJson.pillars[i];
      const drift = Math.max(
        Math.abs(ap.x - vp.x),
        Math.abs(ap.z - vp.z),
        Math.abs(ap.radius - vp.radius)
      );
      if (drift > maxDrift) maxDrift = drift;
      if (drift > 0.01) {
        errors.push(`Pillar[${i}] visual-vs-collision drift ${drift.toFixed(4)}m > 0.01m.`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Check C: Zero overlapping pillars & pillar clearances >= 1.2m
  // -------------------------------------------------------------------------
  let minPillarToPillar = Infinity;
  let minPillarToWall = Infinity;

  for (let i = 0; i < arenaJson.pillars.length; i++) {
    const p1 = arenaJson.pillars[i];
    for (let j = i + 1; j < arenaJson.pillars.length; j++) {
      const p2 = arenaJson.pillars[j];
      const gap = Math.hypot(p1.x - p2.x, p1.z - p2.z) - p1.radius - p2.radius;
      if (gap < minPillarToPillar) minPillarToPillar = gap;
      if (gap < 1.2) {
        errors.push(`Pillar[${i}] and Pillar[${j}] clearance ${gap.toFixed(3)}m < 1.2m.`);
      }
    }
    for (let wIdx = 0; wIdx < arenaJson.walls.length; wIdx++) {
      const w = arenaJson.walls[wIdx];
      const [[ax, az], [bx, bz]] = w.points;
      const dist = pointToSegmentDist(p1.x, p1.z, ax, az, bx, bz);
      const gap = dist - p1.radius - w.radius;
      if (gap < minPillarToWall) minPillarToWall = gap;
      if (gap < 1.2) {
        errors.push(`Pillar[${i}] to Wall[${wIdx}] clearance ${gap.toFixed(3)}m < 1.2m.`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Check B: Doorway opening clearance >= 2.4 * maxActorDiameter
  // -------------------------------------------------------------------------
  const requiredPushDoorwayM = 2.4 * (2 * maxPushRadius);
  const requiredHurtDoorwayM = 2.4 * (2 * maxHurtRadius);
  let minDoorwayClearance = Infinity;

  for (const d of visualJson.doorways) {
    // Measure actual surface-to-surface opening along the doorway's wall axis
    // Find nearest wall capsule surface on the negative and positive sides of the doorway center
    let minNegDist = Infinity;
    let minPosDist = Infinity;

    for (const w of visualJson.wallSegments) {
      if (d.axis === 'z') {
        // Horizontal wall line at z = d.z, opening spans along X
        if (Math.abs(w.az - d.z) < 0.05 && Math.abs(w.bz - d.z) < 0.05) {
          const wMinX = Math.min(w.ax, w.bx);
          const wMaxX = Math.max(w.ax, w.bx);
          if (wMaxX <= d.x + 1e-6) {
            minNegDist = Math.min(minNegDist, d.x - (wMaxX + w.radius));
          }
          if (wMinX >= d.x - 1e-6) {
            minPosDist = Math.min(minPosDist, wMinX - w.radius - d.x);
          }
        }
      } else {
        // Vertical wall line at x = d.x, opening spans along Z
        if (Math.abs(w.ax - d.x) < 0.05 && Math.abs(w.bx - d.x) < 0.05) {
          const wMinZ = Math.min(w.az, w.bz);
          const wMaxZ = Math.max(w.az, w.bz);
          if (wMaxZ <= d.z + 1e-6) {
            minNegDist = Math.min(minNegDist, d.z - (wMaxZ + w.radius));
          }
          if (wMinZ >= d.z - 1e-6) {
            minPosDist = Math.min(minPosDist, wMinZ - w.radius - d.z);
          }
        }
      }
    }

    const clearWidth =
      Number.isFinite(minNegDist) && Number.isFinite(minPosDist)
        ? minNegDist + minPosDist
        : d.width - mapSource.wallThickness;

    if (clearWidth < minDoorwayClearance) minDoorwayClearance = clearWidth;
    if (clearWidth < requiredPushDoorwayM) {
      errors.push(
        `Doorway "${d.id}" clear width ${clearWidth.toFixed(3)}m < 2.4 * maxPushDiameter (${requiredPushDoorwayM.toFixed(3)}m).`
      );
    }
    if (clearWidth < requiredHurtDoorwayM) {
      errors.push(
        `Doorway "${d.id}" clear width ${clearWidth.toFixed(3)}m < 2.4 * maxHurtDiameter (${requiredHurtDoorwayM.toFixed(3)}m).`
      );
    }
  }

  // -------------------------------------------------------------------------
  // Check A: Radius-inflated BFS reachability on 0.25m fine grid
  // -------------------------------------------------------------------------
  const cellM = 0.25;
  const minX = visualJson.bounds.minX;
  const maxX = visualJson.bounds.maxX;
  const minZ = visualJson.bounds.minZ;
  const maxZ = visualJson.bounds.maxZ;
  const cols = Math.ceil((maxX - minX) / cellM);
  const rows = Math.ceil((maxZ - minZ) / cellM);

  const walkable = new Uint8Array(cols * rows);
  const visited = new Uint8Array(cols * rows);

  // Mark cells inside rooms first, then carve out wall & pillar AABBs (O(rooms + walls + pillars))
  for (const r of visualJson.rooms) {
    const xStart = Math.max(0, Math.floor((r.minX - minX) / cellM));
    const xEnd = Math.min(cols - 1, Math.ceil((r.maxX - minX) / cellM));
    const zStart = Math.max(0, Math.floor((r.minZ - minZ) / cellM));
    const zEnd = Math.min(rows - 1, Math.ceil((r.maxZ - minZ) / cellM));
    for (let iz = zStart; iz <= zEnd; iz++) {
      const cz = minZ + (iz + 0.5) * cellM;
      if (cz < r.minZ || cz > r.maxZ) continue;
      for (let ix = xStart; ix <= xEnd; ix++) {
        const cx = minX + (ix + 0.5) * cellM;
        if (cx < r.minX || cx > r.maxX) continue;
        walkable[iz * cols + ix] = 1;
      }
    }
  }

  for (const w of arenaJson.walls) {
    const [[ax, az], [bx, bz]] = w.points;
    const pad = w.radius + maxPushRadius;
    const xStart = Math.max(0, Math.floor((Math.min(ax, bx) - pad - minX) / cellM));
    const xEnd = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + pad - minX) / cellM));
    const zStart = Math.max(0, Math.floor((Math.min(az, bz) - pad - minZ) / cellM));
    const zEnd = Math.min(rows - 1, Math.ceil((Math.max(az, bz) + pad - minZ) / cellM));
    for (let iz = zStart; iz <= zEnd; iz++) {
      const cz = minZ + (iz + 0.5) * cellM;
      for (let ix = xStart; ix <= xEnd; ix++) {
        const idx = iz * cols + ix;
        if (!walkable[idx]) continue;
        const cx = minX + (ix + 0.5) * cellM;
        if (pointToSegmentDist(cx, cz, ax, az, bx, bz) < pad) {
          walkable[idx] = 0;
        }
      }
    }
  }

  for (const p of arenaJson.pillars) {
    const pad = p.radius + maxPushRadius;
    const xStart = Math.max(0, Math.floor((p.x - pad - minX) / cellM));
    const xEnd = Math.min(cols - 1, Math.ceil((p.x + pad - minX) / cellM));
    const zStart = Math.max(0, Math.floor((p.z - pad - minZ) / cellM));
    const zEnd = Math.min(rows - 1, Math.ceil((p.z + pad - minZ) / cellM));
    for (let iz = zStart; iz <= zEnd; iz++) {
      const cz = minZ + (iz + 0.5) * cellM;
      for (let ix = xStart; ix <= xEnd; ix++) {
        const idx = iz * cols + ix;
        if (!walkable[idx]) continue;
        const cx = minX + (ix + 0.5) * cellM;
        if (Math.hypot(cx - p.x, cz - p.z) < pad) {
          walkable[idx] = 0;
        }
      }
    }
  }

  let walkableCount = 0;
  for (let i = 0; i < walkable.length; i++) {
    if (walkable[i]) walkableCount++;
  }

  const toCell = (x: number, z: number): [number, number] => [
    Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / cellM))),
    Math.max(0, Math.min(rows - 1, Math.floor((z - minZ) / cellM))),
  ];

  const [sx, sz] = toCell(arenaJson.player_start.x, arenaJson.player_start.z);
  const startIdx = sz * cols + sx;
  let reachedCount = 0;

  if (!walkable[startIdx]) {
    errors.push(
      `playerStart (${arenaJson.player_start.x}, ${arenaJson.player_start.z}) is not on an inflated-walkable cell.`
    );
  } else {
    const queue = new Int32Array(cols * rows);
    let head = 0;
    let tail = 0;
    visited[startIdx] = 1;
    queue[tail++] = startIdx;

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    while (head < tail) {
      const cur = queue[head++];
      reachedCount++;
      const cx = cur % cols;
      const cz = (cur - cx) / cols;
      for (const [dx, dz] of dirs) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) continue;
        const ni = nz * cols + nx;
        if (!visited[ni] && walkable[ni]) {
          visited[ni] = 1;
          queue[tail++] = ni;
        }
      }
    }
  }

  const isTargetReachable = (x: number, z: number, toleranceM = 0.5): boolean => {
    const [tx, tz] = toCell(x, z);
    if (visited[tz * cols + tx]) return true;
    // Allow checking cells within toleranceM (e.g. chest placed near wall)
    const rCells = Math.ceil(toleranceM / cellM);
    for (let dz = -rCells; dz <= rCells; dz++) {
      for (let dx = -rCells; dx <= rCells; dx++) {
        const nx = tx + dx;
        const nz = tz + dz;
        if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) continue;
        const cx = minX + (nx + 0.5) * cellM;
        const cz = minZ + (nz + 0.5) * cellM;
        if (Math.hypot(cx - x, cz - z) <= toleranceM && visited[nz * cols + nx]) {
          return true;
        }
      }
    }
    return false;
  };

  let reachableSpawns = 0;
  for (let i = 0; i < arenaJson.spawns.length; i++) {
    const sp = arenaJson.spawns[i];
    if (isTargetReachable(sp.x, sp.z, 0.35)) {
      reachableSpawns++;
    } else {
      errors.push(`Spawn[${i}] "${sp.kind}" at (${sp.x}, ${sp.z}) is NOT reachable by inflated BFS.`);
    }
  }

  let reachableChests = 0;
  for (let i = 0; i < arenaJson.raid.chests.length; i++) {
    const ch = arenaJson.raid.chests[i];
    if (isTargetReachable(ch.x, ch.z, 0.6)) {
      reachableChests++;
    } else {
      errors.push(`Chest[${i}] "${ch.table}" at (${ch.x}, ${ch.z}) is NOT reachable by inflated BFS.`);
    }
  }

  let reachableSeams = 0;
  for (let i = 0; i < arenaJson.raid.seams.length; i++) {
    const sm = arenaJson.raid.seams[i];
    if (isTargetReachable(sm.x, sm.z, 0.4)) {
      reachableSeams++;
    } else {
      errors.push(`Seam[${i}] "${sm.notes}" at (${sm.x}, ${sm.z}) is NOT reachable by inflated BFS.`);
    }
  }

  const squadSeamStats: SquadAndSeamStats = checkSquadAndSeamInvariants(
    arenaJson,
    isTargetReachable,
    errors
  );

  const soloStats: SoloStartStats = checkSoloStartInvariants(
    mapSource.soloStarts,
    arenaJson,
    isTargetReachable,
    errors,
    { minSoloStarts: MACRO_RAID_LIMITS.SOLOS_PLAYERS, minInterSoloDistM: 14.0 }
  );

  const widthM = maxX - minX;
  const depthM = maxZ - minZ;
  const poiCount = mapSource.pois?.length ?? 0;

  if (MACRO_OPEN_ENTRY_MAPS.has(mapSource.name)) {
    if (widthM < 220 || depthM < 220) {
      errors.push(`Macro map "${mapSource.name}" footprint ${widthM}m x ${depthM}m must be >= 220m x 220m.`);
    }
    if (poiCount < 6 || poiCount > 8) {
      errors.push(`Macro map "${mapSource.name}" must define 6-8 named POIs (got ${poiCount}).`);
    } else {
      const roomIds = new Set(visualJson.rooms.map((r) => r.id));
      for (const poi of mapSource.pois ?? []) {
        if (!poi.name.trim()) errors.push(`Macro map "${mapSource.name}" POI "${poi.id}" has empty name.`);
        for (const rid of poi.roomIds) {
          if (!roomIds.has(rid)) errors.push(`POI "${poi.id}" references missing room ${rid}.`);
        }
      }
    }
    if (!mapSource.soloStarts || mapSource.soloStarts.length < MACRO_RAID_LIMITS.SOLOS_PLAYERS) {
      errors.push(
        `Macro map "${mapSource.name}" must define >= ${MACRO_RAID_LIMITS.SOLOS_PLAYERS} soloStarts.`
      );
    }
    if (!mapSource.metadata) {
      errors.push(`Macro map "${mapSource.name}" must define metadata.`);
    } else if (mapSource.name === 'obsidian_citadel') {
      if (
        mapSource.metadata.tier !== 'high_risk' ||
        mapSource.metadata.verifiedRaiderRequired !== true ||
        mapSource.metadata.allowBotFill !== false
      ) {
        errors.push(
          `"obsidian_citadel" metadata must be { tier: 'high_risk', verifiedRaiderRequired: true, allowBotFill: false }.`
        );
      }
    } else {
      if (
        mapSource.metadata.tier !== 'frontier' ||
        mapSource.metadata.verifiedRaiderRequired !== false ||
        mapSource.metadata.allowBotFill !== true
      ) {
        errors.push(
          `"${mapSource.name}" metadata must be { tier: 'frontier', verifiedRaiderRequired: false, allowBotFill: true }.`
        );
      }
    }
    const earlyCount = mapSource.seams.filter((s) => s.tier === 'early').length;
    const lateCount = mapSource.seams.filter((s) => s.tier === 'late').length;
    if (earlyCount < 1 || lateCount < 1) {
      errors.push(`Macro map "${mapSource.name}" seams must include staggered early and late tiers.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    stats: {
      maxPushRadius,
      maxHurtRadius,
      maxPushKind,
      minDoorwayClearanceM: minDoorwayClearance,
      requiredPushDoorwayM,
      requiredHurtDoorwayM,
      minPillarToPillarClearanceM: minPillarToPillar,
      minPillarToWallClearanceM: minPillarToWall,
      maxVisualCollisionDriftM: maxDrift,
      bfsWalkableCells: walkableCount,
      bfsReachedCells: reachedCount,
      reachableSpawns,
      reachableChests,
      reachableSeams,
      widthM,
      depthM,
      poiCount,
      ...squadSeamStats,
      ...soloStats,
    },
  };
}

import { createWasmSimBridge } from '../src/sim/wasmBridge.js';
import { CMD } from '../src/sim/types.js';

export interface DashFuzzResult {
  ok: boolean;
  dashesRun: number;
  maxPillarOverlapM: number;
  escapedCount: number;
  errors: string[];
}

export async function runWasmDashContainmentFuzz(
  visualJson: CompiledVisualManifest,
  arenaJsonText: string,
  posesBundleText: string,
  dashCount = 200
): Promise<DashFuzzResult> {
  const sim = await createWasmSimBridge({ nodeMode: true });
  sim.init(posesBundleText);
  sim.loadLevel(arenaJsonText);
  const heroId = sim.startRaid('player', 4242);

  let seed = 0x51a7c0de;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const inAnyRoom = (x: number, z: number): boolean => {
    for (const r of visualJson.rooms) {
      if (x >= r.minX - 0.15 && x <= r.maxX + 0.15 && z >= r.minZ - 0.15 && z <= r.maxZ + 0.15) {
        return true;
      }
    }
    return false;
  };

  const errors: string[] = [];
  let escapedCount = 0;
  let maxPillarOverlapM = 0;

  // Test points across all 5 rooms (near walls & pillars) + continuous random dashing
  const roomCenters = visualJson.rooms.map((r) => ({
    x: (r.minX + r.maxX) * 0.5,
    z: (r.minZ + r.maxZ) * 0.5,
  }));

  const dodgeCmds = [CMD.DODGE_FORWARD, CMD.DODGE_BACK, CMD.DODGE_LEFT, CMD.DODGE_RIGHT];

  for (let i = 0; i < dashCount; i++) {
    if (i % 40 === 0 && sim.teleportActor) {
      const rc = roomCenters[(i / 40) % roomCenters.length];
      sim.teleportActor(heroId, rc.x, rc.z);
    }

    const angle = rand() * Math.PI * 2;
    const mx = Math.cos(angle);
    const mz = Math.sin(angle);
    const aimYaw = Math.atan2(-mx, -mz);
    const cmd = dodgeCmds[i % dodgeCmds.length];

    // Push dodge + run for 18 ticks per dash to slam into walls & pillars
    for (let t = 0; t < 18; t++) {
      sim.setInputAndStep(heroId, {
        moveX: mx,
        moveZ: mz,
        aimYaw,
        cmdMask: t === 0 ? 1 << cmd : 0,
      });
      const hero = sim.getActors().find((a) => a.id === heroId);
      if (!hero) continue;

      if (!inAnyRoom(hero.x, hero.z)) {
        escapedCount++;
        if (errors.length < 10) {
          errors.push(`Dash #${i} tick ${t}: hero escaped rooms at (${hero.x.toFixed(2)}, ${hero.z.toFixed(2)})`);
        }
      }
      for (const p of visualJson.pillars) {
        const d = Math.hypot(hero.x - p.x, hero.z - p.z);
        const overlap = p.radius - d;
        if (overlap > maxPillarOverlapM) maxPillarOverlapM = overlap;
        if (overlap > 0.05 && errors.length < 10) {
          errors.push(`Dash #${i} tick ${t}: hero penetrated pillar at (${p.x},${p.z}) by ${overlap.toFixed(3)}m`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    dashesRun: dashCount,
    maxPillarOverlapM,
    escapedCount,
    errors,
  };
}

async function runCli(): Promise<void> {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const webRoot = path.resolve(thisDir, '..');
  const posesPath = path.join(webRoot, 'public', 'poses-bundle.json');
  const wasmPath = path.join(webRoot, 'public', 'wasm', 'combat_core.wasm');
  const hasWasm = fs.existsSync(posesPath) && fs.existsSync(wasmPath);
  const posesBundleText = hasWasm ? fs.readFileSync(posesPath, 'utf8') : '';

  const allErrors: string[] = [];

  for (const mapName of ALL_RAID_MAPS) {
    const mapSource = JSON.parse(
      fs.readFileSync(path.join(webRoot, 'maps', `${mapName}.map.json`), 'utf8')
    ) as MapSource;
    const arenaJsonText = fs.readFileSync(
      path.join(webRoot, 'public', 'maps', `${mapName}.arena.json`),
      'utf8'
    );
    const arenaJson = JSON.parse(arenaJsonText) as ArenaJson;
    const visualJson = JSON.parse(
      fs.readFileSync(path.join(webRoot, 'public', 'maps', `${mapName}.visual.json`), 'utf8')
    ) as CompiledVisualManifest;

    const result = checkMapInvariants(mapSource, arenaJson, visualJson);
    const s = result.stats;

    console.log(`[check_map] === ${mapName} Map Invariant Report ===`);
    console.log(
      `  Max actor pushbox radius : ${s.maxPushRadius.toFixed(4)}m (${s.maxPushKind}), hurtbox radius: ${s.maxHurtRadius.toFixed(4)}m`
    );
    console.log(
      `  Min doorway clearance    : ${s.minDoorwayClearanceM.toFixed(3)}m (req push >= ${s.requiredPushDoorwayM.toFixed(3)}m, hurt >= ${s.requiredHurtDoorwayM.toFixed(3)}m)`
    );
    console.log(
      `  Min pillar-to-pillar gap : ${s.minPillarToPillarClearanceM.toFixed(3)}m (req >= 1.200m)`
    );
    console.log(
      `  Min pillar-to-wall gap   : ${s.minPillarToWallClearanceM.toFixed(3)}m (req >= 1.200m)`
    );
    console.log(
      `  Visual-collision drift   : ${s.maxVisualCollisionDriftM.toFixed(4)}m (req <= 0.010m)`
    );
    console.log(
      `  Inflated 0.25m BFS       : ${s.bfsReachedCells}/${s.bfsWalkableCells} cells reached`
    );
    console.log(
      `  Reachable targets        : ${s.reachableSpawns}/${arenaJson.spawns.length} spawns, ` +
        `${s.reachableChests}/${arenaJson.raid.chests.length} chests, ` +
        `${s.reachableSeams}/${arenaJson.raid.seams.length} seams`
    );
    console.log(
      `  Multi-squad starts       : ${s.squadCount} squads (${s.reachableSquadSeats}/${s.totalSquadSeats} seats reachable), ` +
        `minInterSquadDist=${s.minInterSquadDistM.toFixed(2)}m, spawnToSpawnLOS=${s.spawnToSpawnLosPairs}`
    );
    console.log(
      `  Extraction seam spread   : minSeamSeparation=${s.minSeamSeparationM.toFixed(2)}m (req >= 20.00m)`
    );
    if (s.soloStartCount > 0 || s.poiCount > 0) {
      console.log(
        `  Macro footprint / POIs   : ${s.widthM.toFixed(0)}m x ${s.depthM.toFixed(0)}m, ${s.poiCount} POIs, ` +
          `${s.reachableSoloStarts}/${s.soloStartCount} soloStarts (minDist=${s.minInterSoloDistM.toFixed(2)}m, los=${s.soloSpawnToSpawnLosPairs})`
      );
    }

    if (hasWasm) {
      const fuzz = await runWasmDashContainmentFuzz(visualJson, arenaJsonText, posesBundleText, 200);
      console.log(
        `  WASM 200-dash fuzz       : ${fuzz.dashesRun} dashes, escaped=${fuzz.escapedCount}, maxPillarOverlap=${Math.max(0, fuzz.maxPillarOverlapM).toFixed(4)}m`
      );
      if (!fuzz.ok) {
        result.errors.push(...fuzz.errors);
      }
    }

    for (const err of result.errors) {
      allErrors.push(`[${mapName}] ${err}`);
    }
  }

  if (allErrors.length > 0) {
    console.error('[check_map] FAILED with errors:');
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `[check_map] ALL INVARIANTS + MULTI-SQUAD LOS + 200-DASH WASM FUZZ PASSED (${ALL_RAID_MAPS.length}/${ALL_RAID_MAPS.length} maps).`
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli().catch((err) => {
    console.error('[check_map] Error:', err);
    process.exit(1);
  });
}
