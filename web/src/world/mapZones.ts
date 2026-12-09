import type { RoomRole } from './mapTypes';

/**
 * Semantic region classification for Riftide maps.
 * Each ZoneType carries a canonical color (used in the 2D blueprint editor,
 * exported semantic PNGs, and optional 3D overlays) and maps cleanly to a
 * deterministic combat_core RoomRole.
 */
export type ZoneType =
  | 'start'
  | 'combat'
  | 'open_space'
  | 'corridor'
  | 'loot_side'
  | 'boss_exit';

export interface ZoneMeta {
  id: ZoneType;
  label: string;
  shortLabel: string;
  defaultRole: RoomRole;
  /** Primary canonical hex color for 2D/3D pipeline readability */
  color: string;
  /** Translucent fill for 2D canvas */
  fillRgba: string;
  /** Stroke / border color */
  borderColor: string;
  /** Pipeline hints for downstream 3D dressing & lighting */
  pipelineHint: string;
}

export const ZONE_ORDER: readonly ZoneType[] = [
  'start',
  'combat',
  'open_space',
  'corridor',
  'loot_side',
  'boss_exit',
] as const;

export const ZONE_PALETTE: Record<ZoneType, ZoneMeta> = {
  start: {
    id: 'start',
    label: 'Start / Safe Camp',
    shortLabel: 'START',
    defaultRole: 'start',
    color: '#38bdf8',
    fillRgba: 'rgba(56, 189, 248, 0.24)',
    borderColor: '#7dd3fc',
    pipelineHint: 'Safe spawn zone, warm camp braziers, clear sightlines, low enemy density.',
  },
  combat: {
    id: 'combat',
    label: 'Combat Arena',
    shortLabel: 'COMBAT',
    defaultRole: 'fight',
    color: '#ef4444',
    fillRgba: 'rgba(239, 68, 68, 0.24)',
    borderColor: '#fca5a5',
    pipelineHint: 'Primary encounter space with tactical cover pillars, flanking lanes, and squad spawns.',
  },
  open_space: {
    id: 'open_space',
    label: 'Open Space / Courtyard',
    shortLabel: 'OPEN',
    defaultRole: 'side',
    color: '#22c55e',
    fillRgba: 'rgba(34, 197, 94, 0.22)',
    borderColor: '#86efac',
    pipelineHint: 'Wide traversal courtyard / hub with open sightlines and multi-route connectivity.',
  },
  corridor: {
    id: 'corridor',
    label: 'Corridor / Passage',
    shortLabel: 'CORRIDOR',
    defaultRole: 'tunnel',
    color: '#f59e0b',
    fillRgba: 'rgba(245, 158, 11, 0.24)',
    borderColor: '#fcd34d',
    pipelineHint: 'Connecting passage / chokepoint linking major regions; keep >= 2-3 tiles wide.',
  },
  loot_side: {
    id: 'loot_side',
    label: 'Side Room / Vault',
    shortLabel: 'LOOT',
    defaultRole: 'side',
    color: '#a855f7',
    fillRgba: 'rgba(168, 85, 247, 0.24)',
    borderColor: '#d8b4fe',
    pipelineHint: 'Optional risk-reward alcove with chests, shrines, or extraction rifts.',
  },
  boss_exit: {
    id: 'boss_exit',
    label: 'Boss / Extraction Sanctum',
    shortLabel: 'SANCTUM',
    defaultRole: 'exit',
    color: '#ec4899',
    fillRgba: 'rgba(236, 72, 153, 0.24)',
    borderColor: '#f9a8d4',
    pipelineHint: 'Climax arena housing Keeper boss, vault chest, and primary extraction seam.',
  },
};

export function inferZoneTypeFromRole(role: RoomRole): ZoneType {
  switch (role) {
    case 'start':
      return 'start';
    case 'fight':
      return 'combat';
    case 'tunnel':
      return 'corridor';
    case 'exit':
      return 'boss_exit';
    case 'side':
    default:
      return 'loot_side';
  }
}

export function resolveZoneMeta(zoneType: ZoneType | undefined, role: RoomRole): ZoneMeta {
  const key = zoneType && zoneType in ZONE_PALETTE ? zoneType : inferZoneTypeFromRole(role);
  return ZONE_PALETTE[key];
}
