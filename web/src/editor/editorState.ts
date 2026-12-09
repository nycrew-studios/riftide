import type {
  MapDoorwaySource,
  MapRoomSource,
  MapSource,
  RoomRole,
} from '../world/mapTypes';
import { ZONE_PALETTE, type ZoneType } from '../world/mapZones';

export type EditorTool =
  | 'select'
  | 'room'
  | 'corridor'
  | 'doorway'
  | 'playerStart'
  | 'pillar'
  | 'brazier'
  | 'chest'
  | 'spawn'
  | 'seam'
  | 'erase';

export type SelectionTarget =
  | { kind: 'room'; index: number }
  | { kind: 'doorway'; index: number }
  | { kind: 'pillar'; index: number }
  | { kind: 'brazier'; index: number }
  | { kind: 'chest'; index: number }
  | { kind: 'spawn'; index: number }
  | { kind: 'seam'; index: number }
  | { kind: 'playerStart' }
  | null;

export const ENEMY_KINDS = [
  'grunt',
  'wretch',
  'lamplighter',
  'remnant_bulwark',
  'grunt_elite',
  'bellwarden',
  'z_archer',
  'z_assassin',
  'z_spear',
  'dummy',
] as const;

export const LOOT_TABLES = [
  'chest_common',
  'chest_rich',
  'chest_vault',
  'reliquary',
  'all_items',
] as const;

export const ROOM_ROLES: readonly RoomRole[] = ['start', 'fight', 'tunnel', 'side', 'exit'] as const;

export const BIOME_OPTIONS = [
  { id: 'obsidian_citadel', label: 'Obsidian Citadel' },
] as const;

export function cloneMap(map: MapSource): MapSource {
  return JSON.parse(JSON.stringify(map)) as MapSource;
}

export function findRoomIdAtWorld(map: MapSource, x: number, z: number): number {
  const ts = map.tileSize || 2.0;
  for (const r of map.rooms) {
    const minX = r.gx * ts;
    const maxX = (r.gx + r.gw) * ts;
    const minZ = r.gz * ts;
    const maxZ = (r.gz + r.gd) * ts;
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      return r.id;
    }
  }
  return map.rooms[0]?.id ?? 0;
}

export function roomsOverlap(
  a: { gx: number; gz: number; gw: number; gd: number },
  b: { gx: number; gz: number; gw: number; gd: number }
): boolean {
  return (
    a.gx < b.gx + b.gw &&
    a.gx + a.gw > b.gx &&
    a.gz < b.gz + b.gd &&
    a.gz + a.gd > b.gz
  );
}

/**
 * Re-indexes room IDs densely 0..N-1 (required by combat_core) and updates
 * all room references on doorways, pillars, braziers, chests, spawns, seams, playerStart.
 */
export function reindexRoomsAndRefs(map: MapSource, deletedRoomId?: number): void {
  const idMap = new Map<number, number>();
  map.rooms.forEach((r, idx) => {
    idMap.set(r.id, idx);
    r.id = idx;
  });

  // Keep doorways whose both rooms still exist
  map.doorways = map.doorways
    .filter((d) => {
      if (deletedRoomId !== undefined && (d.fromRoom === deletedRoomId || d.toRoom === deletedRoomId)) {
        return false;
      }
      return idMap.has(d.fromRoom) && idMap.has(d.toRoom);
    })
    .map((d) => ({
      ...d,
      fromRoom: idMap.get(d.fromRoom)!,
      toRoom: idMap.get(d.toRoom)!,
    }));

  const remap = (oldId: number, x: number, z: number): number => {
    if (deletedRoomId !== undefined && oldId === deletedRoomId) {
      return findRoomIdAtWorld(map, x, z);
    }
    return idMap.get(oldId) ?? findRoomIdAtWorld(map, x, z);
  };

  map.playerStart.roomId = remap(map.playerStart.roomId, map.playerStart.x, map.playerStart.z);
  if (map.squadStarts) {
    const affected =
      deletedRoomId !== undefined &&
      map.squadStarts.some((sq) => sq.some((s) => s.roomId === deletedRoomId));
    if (affected) {
      delete map.squadStarts;
    } else {
      for (const sq of map.squadStarts) {
        for (const seat of sq) {
          if (seat.roomId !== undefined) {
            seat.roomId = remap(seat.roomId, seat.x, seat.z);
          }
        }
      }
    }
  }
  for (const p of map.pillars) p.roomId = remap(p.roomId, p.x, p.z);
  for (const b of map.braziers) b.roomId = remap(b.roomId, b.x, b.z);
  for (const c of map.chests) c.roomId = remap(c.roomId, c.x, c.z);
  for (const s of map.spawns) s.roomId = remap(s.roomId, s.x, s.z);
  for (const sm of map.seams) sm.roomId = remap(sm.roomId, sm.x, sm.z);
}

/**
 * Finds the shared boundary between two adjacent rooms (if any) and returns
 * a valid centered doorway spanning 2 cells across the wall and up to `desiredSpan`
 * tiles along the wall.
 */
export function computeDoorwayBetweenRooms(
  a: MapRoomSource,
  b: MapRoomSource,
  desiredSpan = 3
): MapDoorwaySource | null {
  // Check horizontal adjacency (vertical wall at gx = a.gx + a.gw or b.gx + b.gw)
  if (a.gx + a.gw === b.gx || b.gx + b.gw === a.gx) {
    const wallX = a.gx + a.gw === b.gx ? b.gx : a.gx;
    const overlapMinZ = Math.max(a.gz, b.gz);
    const overlapMaxZ = Math.min(a.gz + a.gd, b.gz + b.gd);
    const overlapLen = overlapMaxZ - overlapMinZ;
    if (overlapLen >= 2) {
      const span = Math.min(desiredSpan, overlapLen);
      const startZ = overlapMinZ + Math.floor((overlapLen - span) / 2);
      return {
        id: `d_${a.id}_${b.id}`,
        fromRoom: a.id,
        toRoom: b.id,
        gx: wallX - 1,
        gz: startZ,
        gw: 2,
        gd: span,
        axis: 'x',
      };
    }
  }

  // Check vertical adjacency (horizontal wall at gz = a.gz + a.gd or b.gz + b.gd)
  if (a.gz + a.gd === b.gz || b.gz + b.gd === a.gz) {
    const wallZ = a.gz + a.gd === b.gz ? b.gz : a.gz;
    const overlapMinX = Math.max(a.gx, b.gx);
    const overlapMaxX = Math.min(a.gx + a.gw, b.gx + b.gw);
    const overlapLen = overlapMaxX - overlapMinX;
    if (overlapLen >= 2) {
      const span = Math.min(desiredSpan, overlapLen);
      const startX = overlapMinX + Math.floor((overlapLen - span) / 2);
      return {
        id: `d_${a.id}_${b.id}`,
        fromRoom: a.id,
        toRoom: b.id,
        gx: startX,
        gz: wallZ - 1,
        gw: span,
        gd: 2,
        axis: 'z',
      };
    }
  }

  return null;
}

/**
 * Automatically creates doorways between all touching room pairs that don't
 * already have a doorway connecting them. Returns the number of doorways added.
 */
export function autoConnectDoorways(map: MapSource, desiredSpan = 3): number {
  let added = 0;
  for (let i = 0; i < map.rooms.length; i++) {
    for (let j = i + 1; j < map.rooms.length; j++) {
      const a = map.rooms[i];
      const b = map.rooms[j];
      const exists = map.doorways.some(
        (d) =>
          (d.fromRoom === a.id && d.toRoom === b.id) ||
          (d.fromRoom === b.id && d.toRoom === a.id)
      );
      if (exists) continue;
      const door = computeDoorwayBetweenRooms(a, b, desiredSpan);
      if (door) {
        map.doorways.push(door);
        added++;
      }
    }
  }
  return added;
}

export function createBlankMap(name = 'custom_dungeon'): MapSource {
  return {
    name,
    version: 1,
    biome: 'obsidian_citadel',
    tileSize: 2.0,
    wallHeight: 3.0,
    wallThickness: 0.8,
    gravityMps2: 9.81,
    ringRadius: 0,
    raidPreset: 'test',
    playerStart: { x: 0, z: 4, yawDeg: 0, roomId: 0 },
    rooms: [
      {
        id: 0,
        name: 'Entry Camp',
        role: 'start',
        zoneType: 'start',
        zoneColor: ZONE_PALETTE.start.color,
        gx: -4,
        gz: -2,
        gw: 8,
        gd: 6,
      },
    ],
    doorways: [],
    pillars: [],
    braziers: [
      { x: -4, z: 4, roomId: 0 },
      { x: 4, z: 4, roomId: 0 },
    ],
    chests: [
      {
        x: 0,
        z: 0,
        yawDeg: 0,
        table: 'chest_common',
        roomId: 0,
        label: 'Starter Supply Chest',
        rarity: 'common',
      },
    ],
    spawns: [],
    seams: [
      { x: -5, z: -1, yawDeg: 45, roomId: 0, label: 'West Rift' },
      { x: 0, z: -2.5, yawDeg: 0, roomId: 0, label: 'North Rift' },
      { x: 5, z: -1, yawDeg: -45, roomId: 0, label: 'East Rift' },
    ],
  };
}

/**
 * Generates a ready-to-play multi-region dungeon showcasing all 6 semantic
 * color-coded zones (Start, Corridor, Combat Arena, Open Courtyard, Side Vault,
 * Boss Sanctum) that passes every combat_core & check_map invariant out of the box.
 */
export function createStarterMap(name = 'custom_dungeon'): MapSource {
  const map: MapSource = {
    name,
    version: 1,
    biome: 'obsidian_citadel',
    tileSize: 2.0,
    wallHeight: 3.0,
    wallThickness: 0.8,
    gravityMps2: 9.81,
    ringRadius: 0,
    raidPreset: 'test',
    playerStart: { x: -5.5, z: 24.5, yawDeg: 0, roomId: 0 },
    squadStarts: [
      [
        { x: -5.5, z: 24.5, yawDeg: 0, roomId: 0 },
        { x: -6.5, z: 24.5, yawDeg: 0, roomId: 0 },
        { x: -5.5, z: 26, yawDeg: 0, roomId: 0 },
        { x: -6.5, z: 26, yawDeg: 0, roomId: 0 },
      ],
      [
        { x: -24.5, z: -7.5, yawDeg: 135, roomId: 3 },
        { x: -26, z: -7.5, yawDeg: 135, roomId: 3 },
        { x: -24.5, z: -6, yawDeg: 135, roomId: 3 },
        { x: -26, z: -6, yawDeg: 135, roomId: 3 },
      ],
      [
        { x: 20.5, z: 1.5, yawDeg: -135, roomId: 4 },
        { x: 22, z: 1.5, yawDeg: -135, roomId: 4 },
        { x: 20.5, z: 2.5, yawDeg: -135, roomId: 4 },
        { x: 22, z: 2.5, yawDeg: -135, roomId: 4 },
      ],
      [
        { x: -7, z: -25, yawDeg: 180, roomId: 5 },
        { x: -8.5, z: -25, yawDeg: 180, roomId: 5 },
        { x: -7, z: -26.5, yawDeg: 180, roomId: 5 },
        { x: -8.5, z: -26.5, yawDeg: 180, roomId: 5 },
      ],
      [
        { x: -9.5, z: 5.5, yawDeg: 45, roomId: 2 },
        { x: -10.5, z: 5.5, yawDeg: 45, roomId: 2 },
        { x: -9.5, z: 6.5, yawDeg: 45, roomId: 2 },
        { x: -10.5, z: 6.5, yawDeg: 45, roomId: 2 },
      ],
    ],
    rooms: [
      {
        id: 0,
        name: 'South Entry Camp',
        role: 'start',
        zoneType: 'start',
        zoneColor: ZONE_PALETTE.start.color,
        gx: -4,
        gz: 8,
        gw: 8,
        gd: 6,
      },
      {
        id: 1,
        name: 'South Approach Corridor',
        role: 'tunnel',
        zoneType: 'corridor',
        zoneColor: ZONE_PALETTE.corridor.color,
        gx: -2,
        gz: 4,
        gw: 4,
        gd: 4,
      },
      {
        id: 2,
        name: 'Central Combat Arena',
        role: 'fight',
        zoneType: 'combat',
        zoneColor: ZONE_PALETTE.combat.color,
        gx: -6,
        gz: -6,
        gw: 12,
        gd: 10,
      },
      {
        id: 3,
        name: 'West Open Courtyard',
        role: 'side',
        zoneType: 'open_space',
        zoneColor: ZONE_PALETTE.open_space.color,
        gx: -14,
        gz: -5,
        gw: 8,
        gd: 8,
      },
      {
        id: 4,
        name: 'East Reliquary Vault',
        role: 'side',
        zoneType: 'loot_side',
        zoneColor: ZONE_PALETTE.loot_side.color,
        gx: 6,
        gz: -4,
        gw: 6,
        gd: 6,
      },
      {
        id: 5,
        name: 'North Sanctum',
        role: 'exit',
        zoneType: 'boss_exit',
        zoneColor: ZONE_PALETTE.boss_exit.color,
        gx: -5,
        gz: -14,
        gw: 10,
        gd: 8,
      },
    ],
    doorways: [],
    pillars: [
      { x: -6, z: -2, radius: 1.0, height: 3.0, roomId: 2 },
      { x: 6, z: -2, radius: 1.0, height: 3.0, roomId: 2 },
      { x: -6, z: 4, radius: 1.0, height: 3.0, roomId: 2 },
      { x: 6, z: 4, radius: 1.0, height: 3.0, roomId: 2 },
      { x: -5, z: -20, radius: 1.0, height: 3.0, roomId: 5 },
      { x: 5, z: -20, radius: 1.0, height: 3.0, roomId: 5 },
    ],
    braziers: [
      { x: -5, z: 22, roomId: 0 },
      { x: 5, z: 22, roomId: 0 },
      { x: -9, z: -8, roomId: 2 },
      { x: 9, z: -8, roomId: 2 },
      { x: -20, z: -2, roomId: 3 },
      { x: 18, z: -2, roomId: 4 },
      { x: -7, z: -25, roomId: 5 },
      { x: 7, z: -25, roomId: 5 },
    ],
    chests: [
      {
        x: -5,
        z: 19,
        yawDeg: 45,
        table: 'chest_common',
        roomId: 0,
        label: 'Camp Supply Chest',
        rarity: 'common',
      },
      {
        x: 21,
        z: -2,
        yawDeg: 270,
        table: 'chest_rich',
        roomId: 4,
        label: 'East Reliquary Chest',
        rarity: 'rare',
      },
      {
        x: 0,
        z: -26,
        yawDeg: 180,
        table: 'chest_vault',
        roomId: 5,
        label: 'Sanctum Hoard',
        rarity: 'vault',
      },
    ],
    spawns: [
      { kind: 'grunt', x: -3, z: 1, yawDeg: 180, roomId: 2, group: 'arena' },
      { kind: 'wretch', x: 3, z: 1, yawDeg: 180, roomId: 2, group: 'arena' },
      { kind: 'lamplighter', x: -1, z: -4, yawDeg: 180, roomId: 2, group: 'arena' },
      { kind: 'grunt', x: -18, z: 2, yawDeg: 90, roomId: 3, group: 'courtyard' },
      { kind: 'remnant_bulwark', x: 18, z: -5.5, yawDeg: 270, roomId: 4, group: 'vault' },
      {
        kind: 'bellwarden',
        x: 2,
        z: -20,
        yawDeg: 180,
        roomId: 5,
        group: 'sanctum',
        hpMult: 1.25,
        isKeeper: true,
      },
    ],
    seams: [
      { x: -25, z: -7, yawDeg: 135, roomId: 3, label: 'Courtyard Rift' },
      { x: 21, z: -6, yawDeg: -135, roomId: 4, label: 'Reliquary Rift' },
      { x: 6, z: -25, yawDeg: 180, roomId: 5, label: 'Sanctum Rift' },
    ],
  };

  autoConnectDoorways(map, 3);
  return map;
}

export class EditorHistory {
  private undoStack: MapSource[] = [];
  private redoStack: MapSource[] = [];
  private readonly maxDepth = 60;

  push(snapshot: MapSource): void {
    this.undoStack.push(cloneMap(snapshot));
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(current: MapSource): MapSource | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(cloneMap(current));
    return prev;
  }

  redo(current: MapSource): MapSource | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(cloneMap(current));
    return next;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}

export function createRoomWithZone(
  id: number,
  gx: number,
  gz: number,
  gw: number,
  gd: number,
  zoneType: ZoneType
): MapRoomSource {
  const meta = ZONE_PALETTE[zoneType];
  return {
    id,
    name: `${meta.label.split('/')[0].trim()} ${id + 1}`,
    role: meta.defaultRole,
    zoneType,
    zoneColor: meta.color,
    gx,
    gz,
    gw,
    gd,
  };
}
