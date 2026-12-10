/**
 * Generator for "Obsidian Citadel" — High-Risk Macro Raid Map (240m x 240m on 2.0m grid).
 *
 *   cd web && npx tsx tools/gen_obsidian_citadel.ts
 *
 * Features:
 *   - Tighter siege chokes & flanking corridors with heavy LOS pillar cover
 *   - 8 Named POIs (Obsidian Pinnacle Boss Sanctum, North/South Siege Barbicans,
 *     East/West Keyed Reliquaries, Northeast Iron Cloister, Southwest Ash Cloister,
 *     Obsidian Rampart Extraction Tears)
 *   - Elite Rupture Revenant packs (remnant_bulwark, grunt_elite, lamplighter, bellwarden)
 *   - Rare & Mythic loot tables (chest_rich, chest_vault, reliquary)
 *   - 12 isolated perimeter Solo spawn garrisons & 5 spread Trio/engine squad starts
 *   - Staggered Extraction Tears: 2 early Rampart tears (unlock 3m30s) + 1 late Nave tear (unlock 7m30s)
 *   - High-Risk policy: { tier: 'high_risk', verifiedRaiderRequired: true, allowBotFill: false }
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  MapChestSource,
  MapDoorwaySource,
  MapPillarSource,
  MapPoiDef,
  MapRoomSource,
  MapSeamSource,
  MapSource,
  MapSpawnSource,
  RoomRole,
} from '../src/world/mapTypes';
import type { ZoneType } from '../src/world/mapZones';
import { MACRO_RAID_LIMITS } from '../src/shared/phase1Contract';
import { makeDoor, rotPt, rotRect, rotYaw } from './gen_rupture_valley';

const T = 2.0;
type Rect = [number, number, number, number];
type Pt = [number, number];

const SECTORS = ['N', 'E', 'S', 'W'] as const;
const SECTOR_NAMES = ['North', 'East', 'South', 'West'] as const;
const CORNER_NAMES = ['Northeast', 'Southeast', 'Southwest', 'Northwest'] as const;
const CORNER_KEYS = new Set(['cloister', 'choke_in', 'bastion_in', 'rampart', 'flank_hall']);

interface RoomTpl {
  key: string;
  name: string;
  role: RoomRole;
  zone: ZoneType;
  rect: Rect;
}

const GAR_X = [-48, 0, 48] as const;
const GAR_Z: [number, number] = [-120, -94];
const GAR_TAG = ['West', 'Central', 'East'] as const;

const SECTOR_ROOMS: RoomTpl[] = [];
GAR_X.forEach((cx, i) => {
  SECTOR_ROOMS.push({
    key: `gar${i}`,
    name: `Garrison ${GAR_TAG[i]}`,
    role: 'start',
    zone: 'start',
    rect: [cx - 12, GAR_Z[0], cx + 12, GAR_Z[1]],
  });
});

SECTOR_ROOMS.push(
  { key: 'ring_road', name: 'Outer Siege Walk', role: 'tunnel', zone: 'corridor', rect: [-74, -94, 74, -86] },
  { key: 'causeway', name: 'Siege Gatehouse', role: 'side', zone: 'open_space', rect: [-10, -86, 10, -68] },
  { key: 'flank_hall', name: 'Flank Sapping Hall', role: 'tunnel', zone: 'corridor', rect: [46, -86, 58, -68] },
  { key: 'rampart', name: 'Rampart Bastion', role: 'side', zone: 'open_space', rect: [74, -104, 104, -74] },
  { key: 'barbican', name: 'Siege Bastion', role: 'fight', zone: 'combat', rect: [-18, -68, 18, -42] },
  { key: 'gallery_w', name: 'West Siege Gallery', role: 'side', zone: 'loot_side', rect: [-36, -64, -18, -50] },
  { key: 'gallery_e', name: 'East Siege Gallery', role: 'side', zone: 'loot_side', rect: [18, -64, 36, -50] },
  { key: 'cloister', name: 'Obsidian Cloister', role: 'fight', zone: 'combat', rect: [36, -68, 68, -36] },
  { key: 'choke_in', name: 'Inner Siege Choke', role: 'tunnel', zone: 'corridor', rect: [24, -46, 36, -32] },
  { key: 'barbican_bridge', name: 'Pinnacle Causeway', role: 'tunnel', zone: 'corridor', rect: [-6, -42, 6, -24] },
  { key: 'nave', name: 'Obsidian Nave', role: 'tunnel', zone: 'corridor', rect: [-16, -24, 16, -16] },
  { key: 'bastion_in', name: 'Inner Vault', role: 'fight', zone: 'boss_exit', rect: [16, -32, 32, -16] }
);

type DoorTpl = [string, number, string, number, number, Pt];
const SECTOR_DOORS: DoorTpl[] = [];
GAR_X.forEach((cx, i) => {
  SECTOR_DOORS.push([`gar${i}`, 0, 'ring_road', 0, 6, [cx, -94]]);
});
SECTOR_DOORS.push(
  ['ring_road', 0, 'causeway', 0, 6, [0, -86]],
  ['ring_road', 0, 'flank_hall', 0, 6, [52, -86]],
  ['ring_road', 0, 'rampart', 0, 6, [74, -90]],
  ['ring_road', 0, 'rampart', -1, 6, [-74, -90]],
  ['flank_hall', 0, 'cloister', 0, 6, [52, -68]],
  ['causeway', 0, 'barbican', 0, 6, [0, -68]],
  ['barbican', 0, 'gallery_w', 0, 6, [-18, -57]],
  ['barbican', 0, 'gallery_e', 0, 6, [18, -57]],
  ['gallery_e', 0, 'cloister', 0, 6, [36, -57]],
  ['gallery_w', 0, 'cloister', -1, 6, [-36, -57]],
  ['cloister', 0, 'choke_in', 0, 6, [36, -41]],
  ['choke_in', 0, 'bastion_in', 0, 6, [28, -32]],
  ['barbican', 0, 'barbican_bridge', 0, 6, [0, -42]],
  ['barbican_bridge', 0, 'nave', 0, 6, [0, -24]],
  ['nave', 0, 'bastion_in', 0, 6, [16, -20]],
  ['nave', 0, 'bastion_in', -1, 6, [-16, -20]],
  ['nave', 0, 'pinnacle', 0, 6, [0, -16]]
);

type PillarTpl = [string, number, number, number, number];
const SECTOR_PILLARS: PillarTpl[] = [];
GAR_X.forEach((cx, i) => {
  // Baffle obelisk inside each garrison shields the spawn pad from the Siege Walk sightline
  SECTOR_PILLARS.push([`gar${i}`, cx, -101, 1.2, 3.6]);
});
SECTOR_PILLARS.push(
  ['ring_road', -32, -90, 0.9, 1.6],
  ['ring_road', 32, -90, 0.9, 1.6],
  ['causeway', 0, -77, 1.4, 3.6],
  // Siege Bastions / Keyed Reliquaries: quad tactical cover columns
  ['barbican', -9, -60, 1.0, 3.6],
  ['barbican', 9, -60, 1.0, 3.6],
  ['barbican', -9, -49, 1.0, 3.6],
  ['barbican', 9, -49, 1.0, 3.6],
  ['gallery_w', -27, -57, 0.9, 1.4],
  ['gallery_e', 27, -57, 0.9, 1.4],
  // Obsidian Cloisters: tight flank cover pillars
  ['cloister', 44, -60, 1.0, 3.6],
  ['cloister', 60, -60, 1.0, 3.6],
  ['cloister', 44, -44, 1.0, 3.6],
  ['cloister', 60, -44, 1.0, 3.6],
  ['cloister', 52, -52, 1.5, 2.0],
  // Outer Rampart Bastions: wide anchor pillars clear of the corner Extraction Tears
  ['rampart', 83, -83, 1.1, 3.6],
  ['rampart', 95, -83, 1.1, 3.6],
  ['rampart', 83, -95, 1.1, 3.6],
  ['rampart', 95, -95, 1.1, 3.6],
  // Inner Vault cover blocks
  ['bastion_in', 20, -28, 0.8, 1.3],
  ['bastion_in', 28, -20, 0.8, 1.3],
  ['nave', -9, -20, 0.8, 3.6],
  ['nave', 9, -20, 0.8, 3.6]
);

type BrazierTpl = [string, number, number];
const SECTOR_BRAZIERS: BrazierTpl[] = [];
GAR_X.forEach((cx, i) => {
  SECTOR_BRAZIERS.push([`gar${i}`, cx - 10, -118], [`gar${i}`, cx + 10, -118]);
});
SECTOR_BRAZIERS.push(
  ['barbican', -16, -66],
  ['barbican', 16, -66],
  ['barbican', -16, -44],
  ['barbican', 16, -44],
  ['cloister', 38, -66],
  ['cloister', 66, -38],
  ['rampart', 76, -102],
  ['rampart', 102, -76],
  ['bastion_in', 30, -30]
);

type ChestTpl = [string, number, number, number, MapChestSource['rarity'], string, MapChestSource['lootTier']];
const SECTOR_CHESTS: ChestTpl[] = [
  ['barbican', 0, -55, 180, 'vault', 'Reliquary Chest', 'mythic'],
  ['cloister', 52, -46.5, 180, 'rare', 'Cloister Warchest', 'rare'],
  ['gallery_w', -27, -61.5, 180, 'rare', 'West Gallery Cache', 'rare'],
  ['gallery_e', 27, -61.5, 180, 'rare', 'East Gallery Cache', 'rare'],
  ['rampart', 99, -78, -90, 'rare', 'Rampart Armory Crate', 'magic'],
];

type SpawnTpl = [string, string, number, number, number, string, number?];
const SECTOR_SPAWNS: SpawnTpl[] = [
  // Elite Siege Bastion / Keyed Reliquary Revenant squads
  ['barbican', 'remnant_bulwark', 0, -49.5, 180, 'barbican', 1.2],
  ['barbican', 'grunt_elite', -5, -62, 160, 'barbican', 1.15],
  ['barbican', 'grunt_elite', 5, -62, -160, 'barbican', 1.15],
  ['barbican', 'lamplighter', 0, -65, 180, 'barbican', 1.1],
  ['gallery_w', 'wretch', -22, -53, 135, 'gallery_w'],
  ['gallery_e', 'wretch', 22, -53, -135, 'gallery_e'],
  // Cloister Revenant ambushers
  ['cloister', 'remnant_bulwark', 52, -57, 180, 'cloister', 1.15],
  ['cloister', 'grunt_elite', 40, -52, 90, 'cloister', 1.1],
  ['cloister', 'lamplighter', 64, -52, -90, 'cloister', 1.1],
  // Rampart sentries
  ['rampart', 'grunt_elite', 89, -79, 180, 'rampart', 1.1],
  ['rampart', 'wretch', 78, -89, 90, 'rampart'],
];

interface Seat {
  x: number;
  z: number;
  yawDeg: number;
  roomId: number;
}

function sectorRoomDisplayName(key: string, sectorIdx: number): string {
  if (key === 'barbican') {
    if (sectorIdx === 0) return 'North Siege Barbican';
    if (sectorIdx === 1) return 'East Keyed Reliquary';
    if (sectorIdx === 2) return 'South Siege Barbican';
    return 'West Keyed Reliquary';
  }
  if (key === 'cloister') {
    if (sectorIdx === 0) return 'Northeast Iron Cloister';
    if (sectorIdx === 1) return 'Southeast Obsidian Cloister';
    if (sectorIdx === 2) return 'Southwest Ash Cloister';
    return 'Northwest Obsidian Cloister';
  }
  if (key === 'bastion_in') {
    return `${CORNER_NAMES[sectorIdx]} Inner Vault`;
  }
  const region = CORNER_KEYS.has(key) ? CORNER_NAMES[sectorIdx] : SECTOR_NAMES[sectorIdx];
  const tpl = SECTOR_ROOMS.find((r) => r.key === key);
  return `${region} ${tpl?.name ?? key}`;
}

function build(): { map: MapSource; plan: unknown } {
  const rooms: MapRoomSource[] = [];
  const rects: Rect[] = [];
  const idOf = new Map<string, number>();
  const key = (k: string, s: number) => (k === 'pinnacle' ? 'pinnacle' : `${SECTORS[((s % 4) + 4) % 4]}.${k}`);
  const addRoom = (k: string, name: string, role: RoomRole, zone: ZoneType, rect: Rect) => {
    const id = rooms.length;
    idOf.set(k, id);
    rects.push(rect);
    rooms.push({
      id,
      name,
      role,
      zoneType: zone,
      gx: rect[0] / T,
      gz: rect[1] / T,
      gw: (rect[2] - rect[0]) / T,
      gd: (rect[3] - rect[1]) / T,
    });
  };

  addRoom('pinnacle', 'The Obsidian Pinnacle (Boss Sanctum)', 'exit', 'boss_exit', [-16, -16, 16, 16]);
  for (let s = 0; s < 4; s++) {
    for (const r of SECTOR_ROOMS) {
      addRoom(key(r.key, s), sectorRoomDisplayName(r.key, s), r.role, r.zone, rotRect(r.rect, s));
    }
  }

  const doorways: MapDoorwaySource[] = [];
  for (let s = 0; s < 4; s++) {
    for (const [ka, oa, kb, ob, width, hint] of SECTOR_DOORS) {
      const a = idOf.get(key(ka, s + oa));
      const b = idOf.get(key(kb, s + ob));
      if (a === undefined || b === undefined) throw new Error(`door ${ka}-${kb}: unknown room`);
      doorways.push(
        makeDoor(`${SECTORS[s]}.${ka}-${kb}${ob ? 'L' : ''}`, a, b, rects[a], rects[b], width, rotPt(hint, s))
      );
    }
  }

  // Pinnacle Boss Sanctum: 8 obsidian pillars, 4 braziers, Pinnacle Bellwarden + elite honor guard, mythic vault chests
  const pillars: MapPillarSource[] = (
    [
      [-11, -5],
      [11, -5],
      [-11, 5],
      [11, 5],
      [-5, -11],
      [5, -11],
      [-5, 11],
      [5, 11],
    ] as Pt[]
  ).map(([x, z]) => ({ x, z, radius: 1.0, height: 3.6, roomId: 0 }));

  const braziers = (
    [
      [-14.5, -14.5],
      [14.5, -14.5],
      [-14.5, 14.5],
      [14.5, 14.5],
    ] as Pt[]
  ).map(([x, z]) => ({ x, z, roomId: 0 }));

  const chests: MapChestSource[] = [
    {
      x: 0,
      z: 3,
      yawDeg: 180,
      table: 'reliquary',
      roomId: 0,
      label: 'Obsidian Pinnacle Reliquary',
      rarity: 'vault',
      lootTier: 'mythic',
    },
    {
      x: -5,
      z: 0,
      yawDeg: 90,
      table: 'chest_vault',
      roomId: 0,
      label: 'Pinnacle Sovereign Strongbox',
      rarity: 'vault',
      lootTier: 'rare',
    },
  ];

  const spawns: MapSpawnSource[] = [
    {
      kind: 'bellwarden',
      x: 0,
      z: -4.5,
      yawDeg: 180,
      roomId: 0,
      group: 'pinnacle_boss',
      isKeeper: true,
      hpMult: 1.25,
    },
    {
      kind: 'remnant_bulwark',
      x: -7.5,
      z: -6,
      yawDeg: 135,
      roomId: 0,
      group: 'pinnacle_guard',
      hpMult: 1.2,
    },
    {
      kind: 'remnant_bulwark',
      x: 7.5,
      z: -6,
      yawDeg: -135,
      roomId: 0,
      group: 'pinnacle_guard',
      hpMult: 1.2,
    },
    {
      kind: 'grunt_elite',
      x: 0,
      z: 8.5,
      yawDeg: 0,
      roomId: 0,
      group: 'pinnacle_guard',
      hpMult: 1.15,
    },
  ];

  for (let s = 0; s < 4; s++) {
    const id = (k: string) => idOf.get(key(k, s))!;
    for (const [rk, x, z, radius, height] of SECTOR_PILLARS) {
      const [px, pz] = rotPt([x, z], s);
      pillars.push({ x: px, z: pz, radius, height, roomId: id(rk) });
    }
    for (const [rk, x, z] of SECTOR_BRAZIERS) {
      const [bx, bz] = rotPt([x, z], s);
      braziers.push({ x: bx, z: bz, roomId: id(rk) });
    }
    for (const [rk, x, z, yaw, rarity, label, lootTier] of SECTOR_CHESTS) {
      const [cx, cz] = rotPt([x, z], s);
      const isReliquaryWing = rk === 'barbican' && (s === 1 || s === 3);
      const table = isReliquaryWing ? 'reliquary' : rarity === 'vault' ? 'chest_vault' : 'chest_rich';
      const niceLabel = isReliquaryWing
        ? `${SECTOR_NAMES[s]} Keyed Reliquary`
        : `${CORNER_KEYS.has(rk) ? CORNER_NAMES[s] : SECTOR_NAMES[s]} ${label}`;
      chests.push({
        x: cx,
        z: cz,
        yawDeg: rotYaw(yaw, s),
        table,
        roomId: id(rk),
        label: niceLabel,
        rarity,
        lootTier,
      });
    }
    for (const [rk, kind, x, z, yaw, group, hpMult] of SECTOR_SPAWNS) {
      const [mx, mz] = rotPt([x, z], s);
      spawns.push({
        kind,
        x: mx,
        z: mz,
        yawDeg: rotYaw(yaw, s),
        roomId: id(rk),
        group: `${SECTORS[s]}_${group}`,
        ...(hpMult !== undefined ? { hpMult } : {}),
      });
    }
  }

  // Staggered Extraction Tears:
  // - 2 early outer Rampart tears (NW & SE Ramparts, unlock @ 3m30s = 210s)
  // - 1 late central Nave tear (NE Inner Vault, unlock @ 7m30s = 450s)
  const rampartCenter: Pt = [89, -89];
  const [nwX, nwZ] = rotPt(rampartCenter, 3);
  const [seX, seZ] = rotPt(rampartCenter, 1);
  const [centX, centZ] = rotPt([24, -24], 0);
  const seams: MapSeamSource[] = [
    {
      x: nwX,
      z: nwZ,
      yawDeg: Math.round((Math.atan2(-nwX, -nwZ) * 180) / Math.PI + 180),
      roomId: idOf.get(key('rampart', 3))!,
      label: 'Northwest Rampart Tear',
      tier: 'early',
      unlockSec: 210,
    },
    {
      x: seX,
      z: seZ,
      yawDeg: Math.round((Math.atan2(-seX, -seZ) * 180) / Math.PI + 180),
      roomId: idOf.get(key('rampart', 1))!,
      label: 'Southeast Rampart Tear',
      tier: 'early',
      unlockSec: 210,
    },
    {
      x: centX,
      z: centZ,
      yawDeg: Math.round((Math.atan2(-centX, -centZ) * 180) / Math.PI + 180),
      roomId: idOf.get(key('bastion_in', 0))!,
      label: 'Pinnacle Inner Tear',
      tier: 'late',
      unlockSec: 450,
    },
  ];

  // 12 Isolated Garrison spawn pads (3 per cardinal wall) -> Solo & Trio starts
  const garPadZ = -112;
  const garrisons: Array<{
    id: string;
    name: string;
    soloPad: Seat;
    trioSeats: Seat[];
    engineSeats: Seat[];
    nearestSeamM: number;
  }> = [];

  for (let s = 0; s < 4; s++) {
    GAR_X.forEach((cx, i) => {
      const roomId = idOf.get(key(`gar${i}`, s))!;
      const yaw = rotYaw(180, s);
      const seat = (x: number, z: number): Seat => {
        const [px, pz] = rotPt([x, z], s);
        return { x: px, z: pz, yawDeg: yaw, roomId };
      };
      const soloPad = seat(cx, garPadZ);
      garrisons.push({
        id: `${SECTORS[s]}${i}`,
        name: `${SECTOR_NAMES[s]} Garrison ${GAR_TAG[i]}`,
        soloPad,
        trioSeats: [seat(cx - 2, garPadZ), seat(cx + 2, garPadZ), seat(cx, garPadZ + 2)],
        engineSeats: [
          seat(cx - 2, garPadZ),
          seat(cx + 2, garPadZ),
          seat(cx, garPadZ + 2),
          seat(cx, garPadZ - 2),
        ],
        nearestSeamM: Math.min(...seams.map((sm) => Math.hypot(sm.x - soloPad.x, sm.z - soloPad.z))),
      });
    });
  }

  // Pick 5 maximally spread garrison starts for Trios / combat_core squad_starts
  const sortedBySeam = garrisons
    .map((_, i) => i)
    .sort((a, b) => garrisons[a].nearestSeamM - garrisons[b].nearestSeamM || a - b);
  const engineSquads: number[] = [sortedBySeam[0]];
  while (engineSquads.length < 5) {
    let best = -1;
    let bestD = -1;
    for (const idx of sortedBySeam) {
      if (engineSquads.includes(idx)) continue;
      const d = Math.min(
        ...engineSquads.map((j) =>
          Math.hypot(
            garrisons[idx].soloPad.x - garrisons[j].soloPad.x,
            garrisons[idx].soloPad.z - garrisons[j].soloPad.z
          )
        )
      );
      if (d > bestD) {
        bestD = d;
        best = idx;
      }
    }
    engineSquads.push(best);
  }

  const squadStarts = engineSquads.map((idx) => garrisons[idx].engineSeats);
  const soloStarts = garrisons.map((g) => g.soloPad);

  const pois: MapPoiDef[] = [
    {
      id: 'obsidian_pinnacle',
      name: 'The Obsidian Pinnacle (Boss Sanctum)',
      category: 'boss_sanctum',
      x: 0,
      z: 0,
      roomIds: [0],
      lootTierHint: 'Mythic · Pinnacle Bellwarden',
    },
    {
      id: 'north_siege_barbican',
      name: 'North Siege Barbican',
      category: 'contested_vault',
      x: 0,
      z: -55,
      roomIds: [idOf.get(key('barbican', 0))!, idOf.get(key('causeway', 0))!],
      lootTierHint: 'Rare–Mythic · Elite Guard',
    },
    {
      id: 'south_siege_barbican',
      name: 'South Siege Barbican',
      category: 'contested_vault',
      x: 0,
      z: 55,
      roomIds: [idOf.get(key('barbican', 2))!, idOf.get(key('causeway', 2))!],
      lootTierHint: 'Rare–Mythic · Elite Guard',
    },
    {
      id: 'east_keyed_reliquary',
      name: 'East Keyed Reliquary',
      category: 'reliquary',
      x: 55,
      z: 0,
      roomIds: [idOf.get(key('barbican', 1))!, idOf.get(key('gallery_w', 1))!, idOf.get(key('gallery_e', 1))!],
      lootTierHint: 'Mythic Reliquary · Bulwark Pack',
    },
    {
      id: 'west_keyed_reliquary',
      name: 'West Keyed Reliquary',
      category: 'reliquary',
      x: -55,
      z: 0,
      roomIds: [idOf.get(key('barbican', 3))!, idOf.get(key('gallery_w', 3))!, idOf.get(key('gallery_e', 3))!],
      lootTierHint: 'Mythic Reliquary · Bulwark Pack',
    },
    {
      id: 'northeast_iron_cloister',
      name: 'Northeast Iron Cloister',
      category: 'flank_lane',
      x: 52,
      z: -52,
      roomIds: [idOf.get(key('cloister', 0))!, idOf.get(key('choke_in', 0))!],
      lootTierHint: 'Rare · Tight Choke',
    },
    {
      id: 'southwest_ash_cloister',
      name: 'Southwest Ash Cloister',
      category: 'flank_lane',
      x: -52,
      z: 52,
      roomIds: [idOf.get(key('cloister', 2))!, idOf.get(key('choke_in', 2))!],
      lootTierHint: 'Rare · Tight Choke',
    },
    {
      id: 'obsidian_rampart_tears',
      name: 'Obsidian Rampart Tears',
      category: 'extraction',
      x: -89,
      z: -89,
      roomIds: [
        idOf.get(key('rampart', 3))!,
        idOf.get(key('rampart', 1))!,
        idOf.get(key('bastion_in', 0))!,
      ],
      lootTierHint: 'Staggered Early & Late Tears',
    },
  ];

  const map: MapSource = {
    name: 'obsidian_citadel',
    version: 1,
    biome: 'obsidian_citadel',
    metadata: {
      tier: 'high_risk',
      verifiedRaiderRequired: true,
      allowBotFill: false,
      openGearEntry: true,
      targetPlayersSolos: MACRO_RAID_LIMITS.SOLOS_PLAYERS,
      targetSquadsTrios: [MACRO_RAID_LIMITS.TRIOS_MIN_SQUADS, MACRO_RAID_LIMITS.TRIOS_MAX_SQUADS],
      targetDurationSec: [MACRO_RAID_LIMITS.MIN_DURATION_S, MACRO_RAID_LIMITS.MAX_DURATION_S],
    },
    pois,
    tileSize: T,
    wallHeight: 3.6,
    wallThickness: 0.8,
    gravityMps2: 9.81,
    ringRadius: 0,
    raidPreset: 'loop_test',
    playerStart: { ...squadStarts[0][0] },
    squadStarts,
    soloStarts,
    rooms,
    doorways,
    pillars,
    braziers,
    chests,
    spawns,
    seams,
  };

  const plan = {
    notes:
      'Obsidian Citadel High-Risk macro seat plan (240m x 240m). Verified Raider required; allowBotFill=false. ' +
      'Solos: 12 isolated perimeter garrisons (0 LOS). Trios: 4-5 squads of 3.',
    garrisons,
    trioQueue: { squads: 5, minSquads: 4, seatsPerSquad: 3 },
    soloQueue: { players: 12 },
    engineSquads,
  };

  return { map, plan };
}

function runCli(): void {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { map, plan } = build();
  fs.writeFileSync(path.join(webRoot, 'maps', 'obsidian_citadel.map.json'), `${JSON.stringify(map, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(webRoot, 'maps', 'obsidian_citadel.spawnplan.json'), `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  console.log(
    `[gen_obsidian_citadel] ${map.rooms.length} rooms, ${map.doorways.length} doorways, ${map.pillars.length} pillars, ` +
      `${map.chests.length} chests, ${map.spawns.length} monster spawns, ${map.seams.length} seams, ` +
      `${map.soloStarts?.length ?? 0} soloStarts, ${map.squadStarts?.length ?? 0} squadStarts.`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runCli();
}
export { build };
