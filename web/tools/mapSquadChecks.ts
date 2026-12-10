import type { ArenaJson } from './compile_map';
import type { MapSquadSeatSource } from '../src/world/mapTypes';

export interface SquadAndSeamStats {
  squadCount: number;
  totalSquadSeats: number;
  reachableSquadSeats: number;
  minInterSquadDistM: number;
  spawnToSpawnLosPairs: number;
  minSeamSeparationM: number;
}

export interface SoloStartStats {
  soloStartCount: number;
  reachableSoloStarts: number;
  minInterSoloDistM: number;
  soloSpawnToSpawnLosPairs: number;
}

/**
 * Exact 2D segment-vs-segment intersection test on XZ plane (inclusive endpoints).
 */
function segmentsIntersect(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): boolean {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-9) {
    return false;
  }
  const qpx = cx - ax;
  const qpz = cz - az;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * rz - qpz * rx) / denom;
  return t >= 0 && t <= 1 && u >= -1e-4 && u <= 1 + 1e-4;
}

/**
 * Distance from point (px, pz) to segment (ax, az)-(bx, bz).
 */
function pointToSegmentDist2D(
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

/**
 * Returns true if any wall segment (including its collision radius) or pillar blocks
 * the direct sightline between (ax, az) and (bx, bz).
 */
export function isLineOfSightBlocked(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  arenaJson: ArenaJson
): boolean {
  for (const w of arenaJson.walls) {
    const [[wx1, wz1], [wx2, wz2]] = w.points;
    if (segmentsIntersect(ax, az, bx, bz, wx1, wz1, wx2, wz2)) {
      return true;
    }
    // Also check wall capsule thickness against the sight ray
    if (
      pointToSegmentDist2D(wx1, wz1, ax, az, bx, bz) < w.radius ||
      pointToSegmentDist2D(wx2, wz2, ax, az, bx, bz) < w.radius
    ) {
      return true;
    }
  }
  for (const p of arenaJson.pillars) {
    if (pointToSegmentDist2D(p.x, p.z, ax, az, bx, bz) < p.radius) {
      return true;
    }
  }
  return false;
}

/**
 * Validates multi-squad spawn spacing, BFS reachability, zero spawn-to-spawn LOS,
 * and balanced extraction seam spread across map quadrants.
 */
export function checkSquadAndSeamInvariants(
  arenaJson: ArenaJson,
  isTargetReachable: (x: number, z: number, toleranceM?: number) => boolean,
  errors: string[],
  options: {
    expectedSquads?: number;
    expectedSeatsPerSquad?: number;
    minInterSquadDistM?: number;
    minSeamSeparationM?: number;
  } = {}
): SquadAndSeamStats {
  const expectedSquads = options.expectedSquads ?? 5;
  const expectedSeats = options.expectedSeatsPerSquad ?? 4;
  const reqSquadDist = options.minInterSquadDistM ?? 14.0;
  const reqSeamDist = options.minSeamSeparationM ?? 20.0;

  const squads = arenaJson.raid?.squad_starts ?? [];
  const squadCount = squads.length;
  let totalSquadSeats = 0;
  let reachableSquadSeats = 0;

  if (squadCount !== expectedSquads) {
    errors.push(
      `arena.json raid.squad_starts must have ${expectedSquads} squads (got ${squadCount}).`
    );
  }

  for (let s = 0; s < squads.length; s++) {
    const sq = squads[s];
    if (sq.length !== expectedSeats) {
      errors.push(`Squad ${s} must have ${expectedSeats} seats (got ${sq.length}).`);
    }
    for (let i = 0; i < sq.length; i++) {
      totalSquadSeats++;
      const seat = sq[i];
      if (isTargetReachable(seat.x, seat.z, 0.35)) {
        reachableSquadSeats++;
      } else {
        errors.push(
          `Squad[${s}] seat[${i}] at (${seat.x}, ${seat.z}) is NOT reachable by inflated BFS.`
        );
      }
      // Verify no monster spawns directly on top of a squad seat (< 4.0m)
      for (const sp of arenaJson.spawns) {
        if (sp.kind === 'dummy') continue;
        const dMonster = Math.hypot(seat.x - sp.x, seat.z - sp.z);
        if (dMonster < 4.0) {
          errors.push(
            `Squad[${s}] seat[${i}] (${seat.x}, ${seat.z}) is too close (${dMonster.toFixed(2)}m < 4.0m) to ${sp.kind} at (${sp.x}, ${sp.z}).`
          );
        }
      }
    }
  }

  let minInterSquadDistM = Infinity;
  let spawnToSpawnLosPairs = 0;

  for (let sA = 0; sA < squads.length; sA++) {
    for (let sB = sA + 1; sB < squads.length; sB++) {
      let pairMinDist = Infinity;
      let pairHasLos = false;
      for (const a of squads[sA]) {
        for (const b of squads[sB]) {
          const d = Math.hypot(a.x - b.x, a.z - b.z);
          if (d < pairMinDist) pairMinDist = d;
          if (d < minInterSquadDistM) minInterSquadDistM = d;
          if (!isLineOfSightBlocked(a.x, a.z, b.x, b.z, arenaJson)) {
            pairHasLos = true;
          }
        }
      }
      if (pairMinDist < reqSquadDist) {
        errors.push(
          `Squad[${sA}] and Squad[${sB}] minimum seat distance ${pairMinDist.toFixed(2)}m < ${reqSquadDist.toFixed(1)}m.`
        );
      }
      if (pairHasLos) {
        spawnToSpawnLosPairs++;
        errors.push(
          `Squad[${sA}] and Squad[${sB}] have direct unobstructed spawn-to-spawn line-of-sight.`
        );
      }
    }
  }

  // Extraction seam quadrant separation check (prevent corner clustering)
  let minSeamSeparationM = Infinity;
  const seams = arenaJson.raid?.seams ?? [];
  for (let i = 0; i < seams.length; i++) {
    for (let j = i + 1; j < seams.length; j++) {
      const d = Math.hypot(seams[i].x - seams[j].x, seams[i].z - seams[j].z);
      if (d < minSeamSeparationM) minSeamSeparationM = d;
      if (d < reqSeamDist) {
        errors.push(
          `Seam[${i}] ("${seams[i].notes}") and Seam[${j}] ("${seams[j].notes}") are clustered (${d.toFixed(2)}m < ${reqSeamDist.toFixed(1)}m).`
        );
      }
    }
  }

  return {
    squadCount,
    totalSquadSeats,
    reachableSquadSeats,
    minInterSquadDistM: Number.isFinite(minInterSquadDistM) ? minInterSquadDistM : 0,
    spawnToSpawnLosPairs,
    minSeamSeparationM: Number.isFinite(minSeamSeparationM) ? minSeamSeparationM : 0,
  };
}

/**
 * Validates macro Solo spawn pads: count >= minSoloStarts, BFS reachability,
 * >= 4.0m away from monsters, >= minInterSoloDistM apart, and 0 direct spawn-to-spawn LOS.
 */
export function checkSoloStartInvariants(
  soloStarts: readonly MapSquadSeatSource[] | undefined,
  arenaJson: ArenaJson,
  isTargetReachable: (x: number, z: number, toleranceM?: number) => boolean,
  errors: string[],
  options: {
    minSoloStarts?: number;
    minInterSoloDistM?: number;
  } = {}
): SoloStartStats {
  if (!soloStarts || soloStarts.length === 0) {
    return {
      soloStartCount: 0,
      reachableSoloStarts: 0,
      minInterSoloDistM: 0,
      soloSpawnToSpawnLosPairs: 0,
    };
  }

  const minSoloStarts = options.minSoloStarts ?? 12;
  const reqSoloDist = options.minInterSoloDistM ?? 14.0;
  let reachableSoloStarts = 0;

  if (soloStarts.length < minSoloStarts) {
    errors.push(`soloStarts must define at least ${minSoloStarts} pads (got ${soloStarts.length}).`);
  }

  for (let i = 0; i < soloStarts.length; i++) {
    const pad = soloStarts[i];
    if (isTargetReachable(pad.x, pad.z, 0.35)) {
      reachableSoloStarts++;
    } else {
      errors.push(`SoloStart[${i}] at (${pad.x}, ${pad.z}) is NOT reachable by inflated BFS.`);
    }
    for (const sp of arenaJson.spawns) {
      if (sp.kind === 'dummy') continue;
      const dMonster = Math.hypot(pad.x - sp.x, pad.z - sp.z);
      if (dMonster < 4.0) {
        errors.push(
          `SoloStart[${i}] (${pad.x}, ${pad.z}) is too close (${dMonster.toFixed(2)}m < 4.0m) to ${sp.kind} at (${sp.x}, ${sp.z}).`
        );
      }
    }
  }

  let minInterSoloDistM = Infinity;
  let soloSpawnToSpawnLosPairs = 0;
  for (let i = 0; i < soloStarts.length; i++) {
    for (let j = i + 1; j < soloStarts.length; j++) {
      const d = Math.hypot(soloStarts[i].x - soloStarts[j].x, soloStarts[i].z - soloStarts[j].z);
      if (d < minInterSoloDistM) minInterSoloDistM = d;
      if (d < reqSoloDist) {
        errors.push(
          `SoloStart[${i}] and SoloStart[${j}] distance ${d.toFixed(2)}m < ${reqSoloDist.toFixed(1)}m.`
        );
      }
      if (!isLineOfSightBlocked(soloStarts[i].x, soloStarts[i].z, soloStarts[j].x, soloStarts[j].z, arenaJson)) {
        soloSpawnToSpawnLosPairs++;
        errors.push(`SoloStart[${i}] and SoloStart[${j}] have direct unobstructed spawn-to-spawn line-of-sight.`);
      }
    }
  }

  return {
    soloStartCount: soloStarts.length,
    reachableSoloStarts,
    minInterSoloDistM: Number.isFinite(minInterSoloDistM) ? minInterSoloDistM : 0,
    soloSpawnToSpawnLosPairs,
  };
}
