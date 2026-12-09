import type { ZoneType } from './mapZones';

export type RoomRole = 'start' | 'fight' | 'tunnel' | 'side' | 'exit';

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
  tileSize: number;
  wallHeight: number;
  wallThickness: number;
  gravityMps2: number;
  ringRadius: number;
  raidPreset: string;
  playerStart: { x: number; z: number; yawDeg: number; roomId: number };
  squadStarts?: MapSquadSeatSource[][];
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
  tileSize: number;
  wallHeight: number;
  wallThickness: number;
  /** Optional external full-world GLB map (e.g., Summoner's Rift) */
  glbMapUrl?: string;
  /** Optional bilinear terrain heightfield for ground snapping props/shadows/VFX */
  groundHeightGrid?: GroundHeightGrid;
  /** Optional GLB structures (Turrets, Inhibitors, Nexuses) placed in world space */
  structures?: MapStructureInstance[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  playerStart: { x: number; z: number; yawDeg: number; roomId: number };
  squadStarts: Array<Array<{ x: number; z: number; yawDeg: number }>>;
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
