import type { ZoneType } from './mapZones';

export type RoomRole = 'start' | 'fight' | 'tunnel' | 'side' | 'exit';
export type MapTier = 'frontier' | 'high_risk';

export interface MapMetadata {
  tier: MapTier;
  verifiedRaiderRequired: boolean;
  allowBotFill: boolean;
  openGearEntry?: boolean;
  targetPlayersSolos?: number;
  targetSquadsTrios?: [number, number];
  targetDurationSec?: [number, number];
}

export interface MapPoiDef {
  id: string;
  name: string;
  category: 'spawn_ring' | 'flank_lane' | 'contested_vault' | 'boss_sanctum' | 'reliquary' | 'extraction';
  x: number;
  z: number;
  roomIds: number[];
  lootTierHint: string;
}

export interface MapRoomSource {
  id: number;
  name: string;
  role: RoomRole;
  /** Optional semantic region classification for 2D/3D pipeline color-coding */
  zoneType?: ZoneType;
  /** Optional custom hex color override (defaults to ZONE_PALETTE[zoneType].color) */
  zoneColor?: string;
  /** Grid coordinates (inclusive min, exclusive max) in 2.0m tile units */
  gx: number;
  gz: number;
  gw: number;
  gd: number;
}

export interface MapDoorwaySource {
  id: string;
  fromRoom: number;
  toRoom: number;
  /** Grid coordinates (inclusive min, exclusive max) of the carved doorway opening */
  gx: number;
  gz: number;
  gw: number;
  gd: number;
  axis: 'x' | 'z';
}

export interface MapPillarSource {
  x: number;
  z: number;
  radius: number;
  height?: number;
  roomId: number;
}

export interface MapBrazierSource {
  x: number;
  z: number;
  roomId: number;
}

export interface MapChestSource {
  x: number;
  z: number;
  yawDeg: number;
  table: string;
  roomId: number;
  label: string;
  rarity: 'common' | 'rare' | 'vault';
  lootTier?: 'common' | 'uncommon' | 'magic' | 'rare' | 'mythic';
}

export interface MapSpawnSource {
  kind: string;
  x: number;
  z: number;
  yawDeg: number;
  roomId: number;
  group?: string;
  noLeash?: boolean;
  hpMult?: number;
  isKeeper?: boolean;
}

export interface MapSeamSource {
  x: number;
  z: number;
  yawDeg: number;
  roomId: number;
  label: string;
  tier?: 'early' | 'late';
  unlockSec?: number;
}

export interface MapSquadSeatSource {
  x: number;
  z: number;
  yawDeg: number;
  roomId?: number;
}

export interface MapSource {
  name: string;
  version: number;
  biome?: string;
  metadata?: MapMetadata;
  pois?: MapPoiDef[];
  tileSize: number;
  wallHeight: number;
  wallThickness: number;
  gravityMps2: number;
  ringRadius: number;
  raidPreset: string;
  playerStart: { x: number; z: number; yawDeg: number; roomId: number };
  squadStarts?: MapSquadSeatSource[][];
  soloStarts?: MapSquadSeatSource[];
  rooms: MapRoomSource[];
  doorways: MapDoorwaySource[];
  pillars: MapPillarSource[];
  braziers: MapBrazierSource[];
  chests: MapChestSource[];
  spawns: MapSpawnSource[];
  seams: MapSeamSource[];
}

export interface CompiledWallSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  radius: number;
  height: number;
  topY: number;
}

export interface CompiledPillar {
  x: number;
  z: number;
  radius: number;
  height: number;
  roomId: number;
}

export interface CompiledFloorTile {
  x: number;
  z: number;
  w: number;
  d: number;
  roomId: number;
  role: RoomRole;
  zoneType?: ZoneType;
  zoneColor?: string;
}

export interface CompiledRoom {
  id: number;
  name: string;
  role: RoomRole;
  zoneType?: ZoneType;
  zoneColor?: string;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface CompiledDoorway {
  id: string;
  x: number;
  z: number;
  width: number;
  axis: 'x' | 'z';
  fromRoom: number;
  toRoom: number;
}

export interface CompiledVisualManifest {
  name: string;
  biome?: string;
  metadata?: MapMetadata;
  pois?: MapPoiDef[];
  tileSize: number;
  wallHeight: number;
  wallThickness: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  playerStart: { x: number; z: number; yawDeg: number; roomId: number };
  squadStarts: Array<Array<{ x: number; z: number; yawDeg: number }>>;
  soloStarts?: Array<{ x: number; z: number; yawDeg: number; roomId?: number }>;
  rooms: CompiledRoom[];
  floorTiles: CompiledFloorTile[];
  wallSegments: CompiledWallSegment[];
  pillars: CompiledPillar[];
  doorways: CompiledDoorway[];
  braziers: MapBrazierSource[];
  chests: Array<MapChestSource & { index: number }>;
  seams: Array<MapSeamSource & { index: number }>;
  spawns: MapSpawnSource[];
}
