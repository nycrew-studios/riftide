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

/** Which renderer builds the world. Absent means the classic dungeon kit. */
export type MapVisualKit = 'hollow' | 'bazaar' | 'frost' | 'iron' | 'frostveil';

/** Overlapping brush strokes in metres; level, traversable ice, not a water obstacle. */
export interface IceStroke {
  x: number;
  z: number;
  radius: number;
}

/** What a room is for, as the renderer dresses it (floor material, railings, props). */
export type RoomTag = 'court' | 'camp' | 'yard' | 'bridge' | 'causeway' | 'pocket' | 'node';

/** A collidable prop's look. Its footprint is always the pillar's radius. */
export type PillarKind = 'column' | 'statue' | 'tree' | 'grave' | 'lamp' | 'urn' | 'fountain' | 'rock' | 'ice';

/** Where one squad starts a raid: one seat per member, all facing yawDeg. */
export interface MapSquadStart {
  name: string;
  /** Squad colour as #rrggbb (banners, team rings). */
  color: string;
  roomId: number;
  yawDeg: number;
  seats: Array<{ x: number; z: number }>;
}

export interface MapRoomSource {
  id: number;
  name: string;
  role: RoomRole;
  /** Optional semantic region classification for 2D/3D pipeline color-coding */
  zoneType?: ZoneType;
  /** Optional custom hex color override (defaults to ZONE_PALETTE[zoneType].color) */
  zoneColor?: string;
  tag?: RoomTag;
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
  kind?: PillarKind;
}

export interface MapBrazierSource {
  x: number;
  z: number;
  roomId: number;
}

export interface MapChestSource {
  /** Roles travel with the objects as Map Studio reorders or renames them. */
  reliquaryRole?: 'sigil' | 'cache';
  channelTicks?: number;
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
  reliquaryBoss?: boolean;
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
  /** Display name, when it differs from the map id. */
  title?: string;
  visualKit?: MapVisualKit;
  frozenRiver?: IceStroke[];
  /** Authored rich squad landings (name, color, roomId, seats) for hollow-kit maps. */
  squadLandings?: MapSquadStart[];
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
  kind?: PillarKind;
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
  tag?: RoomTag;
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

export interface GroundHeightGrid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cols: number;
  rows: number;
  heights: number[];
}

export interface MapStructureInstance {
  kind: 'turret_order' | 'turret_chaos' | 'inhibitor_order' | 'inhibitor_chaos' | 'nexus_order' | 'nexus_chaos';
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  scale: number;
  colliderRadius: number;
  label: string;
}

export interface CompiledVisualManifest {
  name: string;
  biome?: string;
  metadata?: MapMetadata;
  pois?: MapPoiDef[];
  tileSize: number;
  wallHeight: number;
  wallThickness: number;
  title?: string;
  visualKit?: MapVisualKit;
  frozenRiver?: IceStroke[];
  /** Authored rich squad landings (name, color, roomId, seats) for hollow-kit maps. */
  squadLandings?: MapSquadStart[];
  /** Optional external full-world GLB map (e.g., Summoner's Rift) */
  glbMapUrl?: string;
  /** Optional bilinear terrain heightfield for ground snapping props/shadows/VFX */
  groundHeightGrid?: GroundHeightGrid;
  /** Optional GLB structures (Turrets, Inhibitors, Nexuses) placed in world space */
  structures?: MapStructureInstance[];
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

export function sampleGroundHeight(manifest: CompiledVisualManifest, x: number, z: number): number {
  const g = manifest.groundHeightGrid;
  if (!g || g.cols < 2 || g.rows < 2 || g.heights.length < g.cols * g.rows) {
    return 0;
  }
  const u = Math.max(0, Math.min(1, (x - g.minX) / Math.max(1e-5, g.maxX - g.minX)));
  const v = Math.max(0, Math.min(1, (z - g.minZ) / Math.max(1e-5, g.maxZ - g.minZ)));
  const fx = u * (g.cols - 1);
  const fz = v * (g.rows - 1);
  const x0 = Math.min(g.cols - 2, Math.floor(fx));
  const z0 = Math.min(g.rows - 2, Math.floor(fz));
  const tx = fx - x0;
  const tz = fz - z0;
  const h00 = g.heights[z0 * g.cols + x0];
  const h10 = g.heights[z0 * g.cols + x0 + 1];
  const h01 = g.heights[(z0 + 1) * g.cols + x0];
  const h11 = g.heights[(z0 + 1) * g.cols + x0 + 1];
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
}
