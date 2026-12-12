import type {
  CompiledDoorway,
  CompiledFloorTile,
  CompiledPillar,
  CompiledRoom,
  CompiledVisualManifest,
  CompiledWallSegment,
  MapDoorwaySource,
  MapPoiDef,
  MapSource,
} from './mapTypes';
import { resolveZoneMeta } from './mapZones';
import { compileReliquary, type ArenaReliquary } from './mapReliquary';

export interface ArenaWallJson {
  points: [[number, number], [number, number]];
  closed: boolean;
  radius: number;
  blocks_hits: boolean;
  top_y: number;
}

export interface ArenaPillarJson {
  x: number;
  z: number;
  radius: number;
  blocks_hits: boolean;
}

export interface ArenaRoomJson {
  id: number;
  role: string;
  min: [number, number];
  max: [number, number];
}

export interface ArenaSpawnJson {
  kind: string;
  x: number;
  z: number;
  yaw_deg: number;
  room: number;
  group?: number;
  no_leash?: boolean;
  hp_mult?: number;
}

export interface ArenaJson {
  schema: number;
  notes: string;
  ring_radius: number;
  gravity_mps2: number;
  pillars: ArenaPillarJson[];
  walls: ArenaWallJson[];
  rooms: ArenaRoomJson[];
  player_start: { x: number; z: number; yaw_deg: number };
  spawns: ArenaSpawnJson[];
  raid: {
    objectives?: ArenaReliquary;
    preset: string;
    squad_starts: Array<Array<{ x: number; z: number; yaw_deg: number }>>;
    seams: Array<{ x: number; z: number; yaw_deg: number; notes: string }>;
    chests: Array<{ x: number; z: number; yaw_deg: number; table: string; notes: string }>;
  };
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function cellKey(gx: number, gz: number): string {
  return `${gx},${gz}`;
}

function isEdgeInsideDoorway(
  c1x: number,
  c1z: number,
  r1: number,
  c2x: number,
  c2z: number,
  r2: number,
  doorways: MapDoorwaySource[]
): boolean {
  if (r1 < 0 || r2 < 0 || r1 === r2) return false;
  for (const d of doorways) {
    const matchesRooms =
      (d.fromRoom === r1 && d.toRoom === r2) || (d.fromRoom === r2 && d.toRoom === r1);
    if (!matchesRooms) continue;
    const in1 = c1x >= d.gx && c1x < d.gx + d.gw && c1z >= d.gz && c1z < d.gz + d.gd;
    const in2 = c2x >= d.gx && c2x < d.gx + d.gw && c2z >= d.gz && c2z < d.gz + d.gd;
    if (in1 && in2) return true;
  }
  return false;
}

interface UnitEdge {
  /** Constant coordinate on the orthogonal axis (gz for horizontal, gx for vertical) */
  fixed: number;
  /** Start index on the running axis */
  start: number;
}

function mergeCollinearRuns(
  edges: UnitEdge[],
  orientation: 'h' | 'v',
  tileSize: number,
  radius: number,
  wallHeight: number
): CompiledWallSegment[] {
  const byFixed = new Map<number, number[]>();
  for (const e of edges) {
    let arr = byFixed.get(e.fixed);
    if (!arr) {
      arr = [];
      byFixed.set(e.fixed, arr);
    }
    arr.push(e.start);
  }

  const fixedKeys = Array.from(byFixed.keys()).sort((a, b) => a - b);
  const segments: CompiledWallSegment[] = [];

  for (const fixed of fixedKeys) {
    const starts = Array.from(new Set(byFixed.get(fixed)!)).sort((a, b) => a - b);
    let runStart = starts[0];
    let runEnd = starts[0] + 1;

    const flush = (s: number, e: number) => {
      if (orientation === 'h') {
        segments.push({
          ax: round3(s * tileSize),
          az: round3(fixed * tileSize),
          bx: round3(e * tileSize),
          bz: round3(fixed * tileSize),
          radius: round3(radius),
          height: round3(wallHeight),
          topY: round3(wallHeight),
        });
      } else {
        segments.push({
          ax: round3(fixed * tileSize),
          az: round3(s * tileSize),
          bx: round3(fixed * tileSize),
          bz: round3(e * tileSize),
          radius: round3(radius),
          height: round3(wallHeight),
          topY: round3(wallHeight),
        });
      }
    };

    for (let i = 1; i < starts.length; i++) {
      if (starts[i] === runEnd) {
        runEnd = starts[i] + 1;
      } else {
        flush(runStart, runEnd);
        runStart = starts[i];
        runEnd = starts[i] + 1;
      }
    }
    flush(runStart, runEnd);
  }

  return segments;
}

export function compileMap(source: MapSource): {
  arena: ArenaJson;
  visual: CompiledVisualManifest;
} {
  const { tileSize, wallHeight, wallThickness } = source;
  const wallRadius = wallThickness * 0.5;

  // Validate dense room IDs 0..N-1 in file order (combat_core requirement)
  const roomsSorted = [...source.rooms];
  for (let i = 0; i < roomsSorted.length; i++) {
    if (roomsSorted[i].id !== i) {
      throw new Error(`Room id at index ${i} must be ${i} (got ${roomsSorted[i].id})`);
    }
  }

  // 1. Build 2D occupancy grid (gx, gz) -> roomId
  const cellToRoom = new Map<string, number>();
  let minGx = Infinity;
  let maxGx = -Infinity;
  let minGz = Infinity;
  let maxGz = -Infinity;

  const floorTiles: CompiledFloorTile[] = [];
  const compiledRooms: CompiledRoom[] = [];

  for (const room of roomsSorted) {
    const minX = round3(room.gx * tileSize);
    const minZ = round3(room.gz * tileSize);
    const maxX = round3((room.gx + room.gw) * tileSize);
    const maxZ = round3((room.gz + room.gd) * tileSize);
    const zoneMeta = resolveZoneMeta(room.zoneType, room.role);
    const zoneType = zoneMeta.id;
    const zoneColor = room.zoneColor ?? zoneMeta.color;
    compiledRooms.push({
      id: room.id,
      name: room.name,
      role: room.role,
      zoneType,
      zoneColor,
      ...(room.tag ? { tag: room.tag } : {}),
      minX,
      minZ,
      maxX,
      maxZ,
    });

    for (let gz = room.gz; gz < room.gz + room.gd; gz++) {
      for (let gx = room.gx; gx < room.gx + room.gw; gx++) {
        const key = cellKey(gx, gz);
        if (cellToRoom.has(key)) {
          throw new Error(
            `Overlapping room cells at grid (${gx}, ${gz}): room ${cellToRoom.get(key)} and room ${room.id}`
          );
        }
        cellToRoom.set(key, room.id);
        minGx = Math.min(minGx, gx);
        maxGx = Math.max(maxGx, gx + 1);
        minGz = Math.min(minGz, gz);
        maxGz = Math.max(maxGz, gz + 1);

        floorTiles.push({
          x: round3((gx + 0.5) * tileSize),
          z: round3((gz + 0.5) * tileSize),
          w: tileSize,
          d: tileSize,
          roomId: room.id,
          role: room.role,
          zoneType,
          zoneColor,
        });
      }
    }
  }

  const getRoom = (gx: number, gz: number): number => cellToRoom.get(cellKey(gx, gz)) ?? -1;

  // 2. Extract horizontal and vertical boundary edges (outer perimeter + non-doorway room partitions)
  const hEdges: UnitEdge[] = [];
  const vEdges: UnitEdge[] = [];

  // Horizontal grid lines at gz in [minGz, maxGz], segment gx -> gx+1
  for (let gz = minGz; gz <= maxGz; gz++) {
    for (let gx = minGx; gx < maxGx; gx++) {
      const rNorth = getRoom(gx, gz - 1);
      const rSouth = getRoom(gx, gz);
      if (rNorth === rSouth) continue;
      if (isEdgeInsideDoorway(gx, gz - 1, rNorth, gx, gz, rSouth, source.doorways)) continue;
      hEdges.push({ fixed: gz, start: gx });
    }
  }

  // Vertical grid lines at gx in [minGx, maxGx], segment gz -> gz+1
  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz < maxGz; gz++) {
      const rWest = getRoom(gx - 1, gz);
      const rEast = getRoom(gx, gz);
      if (rWest === rEast) continue;
      if (isEdgeInsideDoorway(gx - 1, gz, rWest, gx, gz, rEast, source.doorways)) continue;
      vEdges.push({ fixed: gx, start: gz });
    }
  }

  // 3. Merge collinear contiguous runs into minimal WallSegments
  const wallSegments: CompiledWallSegment[] = [
    ...mergeCollinearRuns(hEdges, 'h', tileSize, wallRadius, wallHeight),
    ...mergeCollinearRuns(vEdges, 'v', tileSize, wallRadius, wallHeight),
  ];

  // 4. Compile doorways with exact world center and opening width
  const compiledDoorways: CompiledDoorway[] = source.doorways.map((d) => {
    const cx = round3((d.gx + d.gw * 0.5) * tileSize);
    const cz = round3((d.gz + d.gd * 0.5) * tileSize);
    // Nominal grid width along the wall line
    const width = round3((d.axis === 'z' ? d.gw : d.gd) * tileSize);
    return {
      id: d.id,
      x: cx,
      z: cz,
      width,
      axis: d.axis,
      fromRoom: d.fromRoom,
      toRoom: d.toRoom,
    };
  });

  // 5. Compile pillars
  const compiledPillars: CompiledPillar[] = source.pillars.map((p) => ({
    x: round3(p.x),
    z: round3(p.z),
    radius: round3(p.radius),
    height: round3(p.height ?? wallHeight),
    roomId: p.roomId,
    ...(p.kind ? { kind: p.kind } : {}),
  }));

  // 6. Map string group names to dense non-negative integer group IDs per combat_core
  const groupIds = new Map<string, number>();
  let nextGroupId = 0;

  const arenaSpawns: ArenaSpawnJson[] = source.spawns.map((s) => {
    const out: ArenaSpawnJson = {
      kind: s.kind,
      x: round3(s.x),
      z: round3(s.z),
      yaw_deg: round3(s.yawDeg),
      room: s.roomId,
    };
    if (s.group) {
      let gid = groupIds.get(s.group);
      if (gid === undefined) {
        gid = nextGroupId++;
        groupIds.set(s.group, gid);
      }
      out.group = gid;
    }
    if (s.noLeash !== undefined) out.no_leash = s.noLeash;
    if (s.hpMult !== undefined) out.hp_mult = s.hpMult;
    return out;
  });

  // Generate 5 multi-squad spawn zones x 4 seats each (matching poses/net.json squads=5, squad_size=4).
  // Every seat uses exact half-meter coordinates (float32-exact) and avoids walls & pillars.
  const seatClear = (sx: number, sz: number, room?: CompiledRoom): boolean => {
    if (room) {
      const wallPad = 1.25;
      if (
        sx < room.minX + wallPad ||
        sx > room.maxX - wallPad ||
        sz < room.minZ + wallPad ||
        sz > room.maxZ - wallPad
      ) {
        return false;
      }
    }
    for (const p of compiledPillars) {
      if (Math.hypot(sx - p.x, sz - p.z) < p.radius + 0.9) {
        return false;
      }
    }
    return true;
  };

  const snapHalf = (v: number): number => Math.round(v * 2) / 2;

  const makeSquadSeats = (
    cx: number,
    cz: number,
    yawDeg: number,
    room?: CompiledRoom
  ): Array<{ x: number; z: number; yaw_deg: number }> => {
    const baseX = snapHalf(cx);
    const baseZ = snapHalf(cz);
    const snappedYaw = Math.round(yawDeg);
    const candidates: Array<[number, number]> = [
      [0, 0],
      [-1.5, 0],
      [1.5, 0],
      [0, 1.5],
      [0, -1.5],
      [-1.5, 1.5],
      [1.5, 1.5],
      [-1.5, -1.5],
      [1.5, -1.5],
      [-2.5, 0],
      [2.5, 0],
      [0, 2.5],
      [0, -2.5],
      [-2.5, 2],
      [2.5, 2],
      [-2.5, -2],
      [2.5, -2],
    ];
    const picked: Array<{ x: number; z: number; yaw_deg: number }> = [];
    for (const [ox, oz] of candidates) {
      const sx = snapHalf(baseX + ox);
      const sz = snapHalf(baseZ + oz);
      if (seatClear(sx, sz, room)) {
        picked.push({ x: sx, z: sz, yaw_deg: snappedYaw });
        if (picked.length === 4) break;
      }
    }
    // Fallback grid scan inside room if room center was tightly pillared
    if (picked.length < 4 && room) {
      for (let gz = Math.ceil(room.minZ + 1.5); gz <= Math.floor(room.maxZ - 1.5) && picked.length < 4; gz += 1.5) {
        for (let gx = Math.ceil(room.minX + 1.5); gx <= Math.floor(room.maxX - 1.5) && picked.length < 4; gx += 1.5) {
          const sx = snapHalf(gx);
          const sz = snapHalf(gz);
          if (
            seatClear(sx, sz, room) &&
            !picked.some((p) => Math.hypot(p.x - sx, p.z - sz) < 1.1)
          ) {
            picked.push({ x: sx, z: sz, yaw_deg: snappedYaw });
          }
        }
      }
    }
    while (picked.length < 4) {
      picked.push({ x: baseX + picked.length * 0.5, z: baseZ, yaw_deg: snappedYaw });
    }
    return picked;
  };

  let squadStarts: Array<Array<{ x: number; z: number; yaw_deg: number }>>;
  if (Array.isArray(source.squadLandings) && source.squadLandings.length > 0) {
    if (source.squadLandings.length > 5) {
      throw new Error(
        `Map "${source.name}" squadLandings has ${source.squadLandings.length} entries; combat_core takes at most 5`
      );
    }
    squadStarts = source.squadLandings.map((sq, squadIdx) => {
      const room = compiledRooms.find((r) => r.id === sq.roomId);
      if (!room) {
        throw new Error(`Map "${source.name}" squadLandings[${squadIdx}] references unknown roomId ${sq.roomId}`);
      }
      return sq.seats.map((seat, seatIdx) => {
        const sx = snapHalf(seat.x);
        const sz = snapHalf(seat.z);
        if (!seatClear(sx, sz, room)) {
          throw new Error(
            `Map "${source.name}" squadLandings[${squadIdx}].seats[${seatIdx}] (${sx}, ${sz}) violates clearance in room ${room.id}`
          );
        }
        return { x: sx, z: sz, yaw_deg: Math.round(sq.yawDeg) };
      });
    });
  } else if (Array.isArray(source.squadStarts) && source.squadStarts.length > 0) {
    if (source.squadStarts.length !== 5) {
      throw new Error(
        `Map "${source.name}" squadStarts must define exactly 5 squads matching poses/net.json (got ${source.squadStarts.length})`
      );
    }
    squadStarts = source.squadStarts.map((squad, squadIdx) => {
      if (!Array.isArray(squad) || squad.length !== 4) {
        throw new Error(
          `Map "${source.name}" squadStarts[${squadIdx}] must define exactly 4 seats (got ${squad?.length ?? 0})`
        );
      }
      return squad.map((seat, seatIdx) => {
        const sx = snapHalf(seat.x);
        const sz = snapHalf(seat.z);
        const yawDeg = Math.round(seat.yawDeg);
        const seatRoom =
          seat.roomId !== undefined
            ? compiledRooms.find((r) => r.id === seat.roomId)
            : compiledRooms.find(
                (r) => sx >= r.minX && sx <= r.maxX && sz >= r.minZ && sz <= r.maxZ
              );
        if (!seatRoom) {
          throw new Error(
            `Map "${source.name}" squadStarts[${squadIdx}][${seatIdx}] (${sx}, ${sz}) is outside every room`
          );
        }
        if (!seatClear(sx, sz, seatRoom)) {
          throw new Error(
            `Map "${source.name}" squadStarts[${squadIdx}][${seatIdx}] (${sx}, ${sz}) violates wall/pillar clearance in room ${seatRoom.id}`
          );
        }
        return { x: sx, z: sz, yaw_deg: yawDeg };
      });
    });
  } else {
    const startRoom = compiledRooms.find(
      (r) =>
        source.playerStart.x >= r.minX &&
        source.playerStart.x <= r.maxX &&
        source.playerStart.z >= r.minZ &&
        source.playerStart.z <= r.maxZ
    );
    const otherRooms = compiledRooms
      .filter((r) => r !== startRoom && r.maxX - r.minX >= 5 && r.maxZ - r.minZ >= 5)
      .sort((a, b) => {
        const da = Math.hypot((a.minX + a.maxX) * 0.5 - source.playerStart.x, (a.minZ + a.maxZ) * 0.5 - source.playerStart.z);
        const db = Math.hypot((b.minX + b.maxX) * 0.5 - source.playerStart.x, (b.minZ + b.maxZ) * 0.5 - source.playerStart.z);
        return db - da;
      });
    squadStarts = [
      makeSquadSeats(source.playerStart.x, source.playerStart.z, source.playerStart.yawDeg, startRoom),
    ];
    for (let s = 1; s < 5; s++) {
      const room = otherRooms.length > 0 ? otherRooms[(s - 1) % otherRooms.length] : startRoom;
      const rx = room ? (room.minX + room.maxX) * 0.5 : source.playerStart.x;
      const rz = room ? (room.minZ + room.maxZ) * 0.5 : source.playerStart.z;
      const yawToCenter = (Math.atan2(-rx, -rz) * 180) / Math.PI;
      squadStarts.push(makeSquadSeats(rx, rz, yawToCenter, room));
    }
  }

  // 7. Build combat_core ArenaDef + Raid JSON (strict schema match to combat_core/src/data.cpp)
  const arena: ArenaJson = {
    schema: 1,
    notes: `Compiled from web/maps/${source.name}.map.json (v${source.version}) on ${tileSize.toFixed(1)}m snap grid.`,
    ring_radius: source.ringRadius,
    gravity_mps2: source.gravityMps2,
    pillars: compiledPillars.map((p) => ({
      x: p.x,
      z: p.z,
      radius: p.radius,
      blocks_hits: true,
    })),
    walls: wallSegments.map((w) => ({
      points: [
        [w.ax, w.az],
        [w.bx, w.bz],
      ],
      closed: false,
      radius: w.radius,
      blocks_hits: true,
      top_y: w.topY,
    })),
    rooms: compiledRooms.map((r) => ({
      id: r.id,
      role: r.role,
      min: [r.minX, r.minZ],
      max: [r.maxX, r.maxZ],
    })),
    player_start: {
      x: round3(source.playerStart.x),
      z: round3(source.playerStart.z),
      yaw_deg: round3(source.playerStart.yawDeg),
    },
    spawns: arenaSpawns,
    raid: {
      preset: source.raidPreset,
      objectives: compileReliquary(source),
      squad_starts: squadStarts,
      seams: source.seams.map((s) => ({
        x: round3(s.x),
        z: round3(s.z),
        yaw_deg: round3(s.yawDeg),
        notes: s.label,
      })),
      chests: source.chests.map((c) => ({
        x: round3(c.x),
        z: round3(c.z),
        yaw_deg: round3(c.yawDeg),
        table: c.table,
        notes: c.label,
      })),
    },
  };

  // 8. Validate optional soloStarts & POIs, then build CompiledVisualManifest
  let soloStarts: Array<{ x: number; z: number; yawDeg: number; roomId?: number }> | undefined;
  if (Array.isArray(source.soloStarts) && source.soloStarts.length > 0) {
    soloStarts = source.soloStarts.map((seat, idx) => {
      const sx = snapHalf(seat.x);
      const sz = snapHalf(seat.z);
      const yawDeg = Math.round(seat.yawDeg);
      const seatRoom =
        seat.roomId !== undefined
          ? compiledRooms.find((r) => r.id === seat.roomId)
          : compiledRooms.find((r) => sx >= r.minX && sx <= r.maxX && sz >= r.minZ && sz <= r.maxZ);
      if (!seatRoom) {
        throw new Error(`Map "${source.name}" soloStarts[${idx}] (${sx}, ${sz}) is outside every room`);
      }
      if (!seatClear(sx, sz, seatRoom)) {
        throw new Error(
          `Map "${source.name}" soloStarts[${idx}] (${sx}, ${sz}) violates wall/pillar clearance in room ${seatRoom.id}`
        );
      }
      return { x: sx, z: sz, yawDeg, roomId: seatRoom.id };
    });
  }

  let pois: MapPoiDef[] | undefined;
  if (Array.isArray(source.pois) && source.pois.length > 0) {
    const validRoomIds = new Set(compiledRooms.map((r) => r.id));
    pois = source.pois.map((poi) => {
      for (const rid of poi.roomIds) {
        if (!validRoomIds.has(rid)) {
          throw new Error(`Map "${source.name}" POI "${poi.id}" references invalid roomId ${rid}`);
        }
      }
      return { ...poi, roomIds: [...poi.roomIds] };
    });
  }

  const visual: CompiledVisualManifest = {
    name: source.name,
    biome: source.biome ?? 'obsidian_citadel',
    ...(source.metadata ? { metadata: { ...source.metadata } } : {}),
    ...(pois ? { pois } : {}),
    tileSize,
    wallHeight,
    wallThickness,
    ...(source.title ? { title: source.title } : {}),
    ...(source.visualKit ? { visualKit: source.visualKit } : {}),
    ...(source.frozenRiver ? { frozenRiver: source.frozenRiver.map(p => ({ ...p })) } : {}),
    ...(source.squadLandings
      ? {
          squadLandings: source.squadLandings.map((s) => ({
            ...s,
            seats: s.seats.map((p) => ({ ...p })),
          })),
        }
      : {}),
    bounds: {
      minX: round3(minGx * tileSize),
      maxX: round3(maxGx * tileSize),
      minZ: round3(minGz * tileSize),
      maxZ: round3(maxGz * tileSize),
    },
    playerStart: { ...source.playerStart },
    squadStarts: squadStarts.map((sq) => sq.map((s) => ({ x: s.x, z: s.z, yawDeg: s.yaw_deg }))),
    ...(soloStarts ? { soloStarts } : {}),
    rooms: compiledRooms,
    floorTiles,
    wallSegments,
    pillars: compiledPillars,
    doorways: compiledDoorways,
    braziers: source.braziers.map((b) => ({ ...b })),
    chests: source.chests.map((c, index) => ({ ...c, index })),
    seams: source.seams.map((s, index) => ({ ...s, index })),
    spawns: source.spawns.map((s) => ({ ...s })),
  };

  return { arena, visual };
}

