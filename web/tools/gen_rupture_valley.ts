/**
 * Generator for "Rupture Valley" — the first GDD-scale macro raid map (docs/maps/rupture_valley.md).
 *
 *   cd web && npx tsx tools/gen_rupture_valley.ts
 *
 * Writes web/maps/rupture_valley.map.json (the single source compile_map.ts / Map Studio read) and
 * web/maps/rupture_valley.spawnplan.json (the full 12-camp Trios / Solos seat plan the engine cannot
 * load yet: combat_core holds 5 teams and 24 player slots today).
 *
 * The map is one hand-designed "north sector" rotated four times about the origin, so every spawn camp
 * sees the same geometry, plus a shared core (Boss Sanctum, ring corridors, four Rift Plazas). Rotation
 * (x, z) -> (-z, x) keeps every rectangle on the 2.0 m grid; yaw rotates by -90 degrees per step.
 * All coordinates below are metres in north-sector space (north = -z, the map centre is the origin).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  MapChestSource,
  MapDoorwaySource,
  MapPillarSource,
  MapRoomSource,
  MapSource,
  MapSpawnSource,
  RoomRole,
} from '../src/world/mapTypes';
import type { ZoneType } from '../src/world/mapZones';

const T = 2.0; // tile size (m)
const SECTORS = ['N', 'E', 'S', 'W'] as const;
const SECTOR_NAMES = ['North', 'East', 'South', 'West'] as const;
// Corner pieces (grove, plaza, keep, tower) sit on the diagonal clockwise of their sector.
const CORNER_NAMES = ['Northeast', 'Southeast', 'Southwest', 'Northwest'] as const;
const CORNER_KEYS = new Set(['grove', 'plaza', 'keep', 'tower']);

type Rect = [number, number, number, number]; // x0, z0, x1, z1 (metres)
type Pt = [number, number];

export function rotPt([x, z]: Pt, k: number): Pt {
  let p: Pt = [x, z];
  for (let i = 0; i < ((k % 4) + 4) % 4; i++) p = [-p[1], p[0]];
  return p;
}
export function rotRect([x0, z0, x1, z1]: Rect, k: number): Rect {
  const a = rotPt([x0, z0], k);
  const b = rotPt([x1, z1], k);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}
export function rotYaw(yaw: number, k: number): number {
  let y = yaw - 90 * (((k % 4) + 4) % 4);
  while (y <= -180) y += 360;
  while (y > 180) y -= 360;
  return y;
}

// ---------------------------------------------------------------------------------------------
// Room templates (north sector). key -> [name, role, zone, rect]
// ---------------------------------------------------------------------------------------------
interface RoomTpl {
  key: string;
  name: string;
  role: RoomRole;
  zone: ZoneType;
  rect: Rect;
}

const CAMP_X = [-44, 0, 44] as const; // three spawn camps per side, 44 m apart
const CAMP_Z: [number, number] = [-110, -88]; // 22 m deep, on the outer edge
const CAMP_TAG = ['West', 'Central', 'East'] as const;

const SECTOR_ROOMS: RoomTpl[] = [];
CAMP_X.forEach((cx, i) => {
  const base = `camp${i}`;
  SECTOR_ROOMS.push(
    { key: `${base}_w`, name: `Camp ${CAMP_TAG[i]} · Left Billet`, role: 'start', zone: 'start', rect: [cx - 18, CAMP_Z[0], cx - 6, CAMP_Z[1]] },
    { key: `${base}_y`, name: `Camp ${CAMP_TAG[i]} · Muster Yard`, role: 'start', zone: 'start', rect: [cx - 6, CAMP_Z[0], cx + 6, CAMP_Z[1]] },
    { key: `${base}_e`, name: `Camp ${CAMP_TAG[i]} · Right Billet`, role: 'start', zone: 'start', rect: [cx + 6, CAMP_Z[0], cx + 18, CAMP_Z[1]] }
  );
});
SECTOR_ROOMS.push(
  { key: 'road', name: 'Rim Road', role: 'tunnel', zone: 'corridor', rect: [-66, -88, 66, -80] },
  { key: 'fore', name: 'Chapel Forecourt', role: 'side', zone: 'open_space', rect: [-8, -80, 8, -62] },
  { key: 'chapel', name: 'Bell Chapel', role: 'fight', zone: 'combat', rect: [-14, -62, 14, -40] },
  { key: 'cause', name: 'Chapel Causeway', role: 'tunnel', zone: 'corridor', rect: [-4, -40, 4, -24] },
  { key: 'wr_a', name: 'Left Ruins · Outer', role: 'side', zone: 'open_space', rect: [-30, -80, -14, -64] },
  { key: 'wr_b', name: 'Left Ruins · Inner', role: 'side', zone: 'open_space', rect: [-30, -64, -14, -48] },
  { key: 'er_a', name: 'Right Ruins · Outer', role: 'side', zone: 'open_space', rect: [14, -80, 30, -64] },
  { key: 'er_b', name: 'Right Ruins · Inner', role: 'side', zone: 'open_space', rect: [14, -64, 30, -48] },
  { key: 'aw', name: 'Left Rift Approach', role: 'tunnel', zone: 'corridor', rect: [-30, -48, -18, -30] },
  { key: 'ae', name: 'Right Rift Approach', role: 'tunnel', zone: 'corridor', rect: [18, -48, 30, -30] },
  { key: 'grove', name: 'Hollow Grove', role: 'fight', zone: 'combat', rect: [30, -64, 64, -30] },
  { key: 'plaza', name: 'Rift Plaza', role: 'fight', zone: 'boss_exit', rect: [16, -30, 30, -16] },
  { key: 'ring', name: 'Inner Ring', role: 'tunnel', zone: 'corridor', rect: [-16, -24, 16, -16] },
  { key: 'keep', name: 'Watchtower Bailey', role: 'side', zone: 'open_space', rect: [66, -98, 98, -66] },
  { key: 'tower', name: 'Watchtower Vault', role: 'side', zone: 'loot_side', rect: [76, -110, 92, -98] }
);

// Doors: [roomA, sectorOffsetA, roomB, sectorOffsetB, widthM, hint point on the shared edge]
type DoorTpl = [string, number, string, number, number, Pt];
const SECTOR_DOORS: DoorTpl[] = [];
CAMP_X.forEach((cx, i) => {
  SECTOR_DOORS.push(
    [`camp${i}_w`, 0, 'road', 0, 6, [cx - 12, -88]],
    [`camp${i}_y`, 0, 'road', 0, 6, [cx, -88]],
    [`camp${i}_e`, 0, 'road', 0, 6, [cx + 12, -88]]
  );
});
SECTOR_DOORS.push(
  ['road', 0, 'fore', 0, 8, [0, -80]],
  ['road', 0, 'wr_a', 0, 6, [-22, -80]],
  ['road', 0, 'er_a', 0, 6, [22, -80]],
  ['road', 0, 'keep', 0, 6, [66, -84]],
  ['road', 0, 'keep', -1, 6, [-66, -84]],
  ['fore', 0, 'chapel', 0, 8, [0, -62]],
  ['chapel', 0, 'cause', 0, 6, [0, -40]],
  ['chapel', 0, 'wr_b', 0, 6, [-14, -55]],
  ['chapel', 0, 'er_b', 0, 6, [14, -55]],
  ['wr_a', 0, 'wr_b', 0, 6, [-25, -64]], // offset gaps leave a broken wall stub as cover
  ['er_a', 0, 'er_b', 0, 6, [25, -64]],
  ['wr_b', 0, 'aw', 0, 6, [-24, -48]],
  ['er_b', 0, 'ae', 0, 6, [24, -48]],
  ['aw', 0, 'plaza', -1, 6, [-24, -30]],
  ['ae', 0, 'plaza', 0, 6, [24, -30]],
  ['er_b', 0, 'grove', 0, 6, [30, -55]],
  ['ae', 0, 'grove', 0, 6, [30, -39]],
  ['aw', 0, 'grove', -1, 6, [-30, -39]],
  ['wr_b', 0, 'grove', -1, 6, [-30, -55]],
  ['cause', 0, 'ring', 0, 6, [0, -24]],
  ['ring', 0, 'plaza', 0, 6, [16, -20]],
  ['ring', 0, 'plaza', -1, 6, [-16, -20]],
  ['ring', 0, 'sanctum', 0, 8, [0, -16]],
  ['keep', 0, 'tower', 0, 6, [84, -98]]
);

// Pillars (cover). height < wallHeight reads as low cover (pews, crates, rubble); blocks hits like columns.
type PillarTpl = [string, number, number, number, number]; // room, x, z, radius, height
const SECTOR_PILLARS: PillarTpl[] = [];
CAMP_X.forEach((cx, i) => {
  // a crate stack between each spawn pad and its door: no sightline from the road into a billet
  SECTOR_PILLARS.push([`camp${i}_w`, cx - 12, -93, 0.8, 1.2], [`camp${i}_y`, cx, -93, 0.8, 1.2], [`camp${i}_e`, cx + 12, -93, 0.8, 1.2]);
});
SECTOR_PILLARS.push(
  ['road', -50, -84, 0.8, 1.4], ['road', -22, -84, 0.8, 1.4], ['road', 22, -84, 0.8, 1.4], ['road', 50, -84, 0.8, 1.4],
  // a central monument breaks the 200 m camp-to-camp axis that every centre door lines up on
  ['fore', 0, -71, 1.8, 2.6],
  // Bell Chapel: two rows of low pews + four tall columns
  ['chapel', -7, -57, 0.9, 1.0], ['chapel', 7, -57, 0.9, 1.0], ['chapel', -7, -51, 0.9, 1.0],
  ['chapel', 7, -51, 0.9, 1.0], ['chapel', -7, -45, 0.9, 1.0], ['chapel', 7, -45, 0.9, 1.0],
  ['chapel', -11, -45, 0.9, 3.2], ['chapel', 11, -45, 0.9, 3.2], ['chapel', -11, -57, 0.9, 3.2], ['chapel', 11, -57, 0.9, 3.2],
  ['wr_a', -19, -70, 1.2, 1.4], ['wr_a', -25, -74, 0.8, 3.2], ['wr_b', -19, -56, 1.0, 3.2], ['wr_b', -26, -60, 0.8, 1.2],
  ['er_a', 19, -70, 1.2, 1.4], ['er_a', 25, -74, 0.8, 3.2], ['er_b', 19, -56, 1.0, 3.2], ['er_b', 26, -60, 0.8, 1.2],
  // Hollow Grove: 8 "trees" around a central rift-scar boulder
  ['grove', 37, -57, 1.0, 3.2], ['grove', 47, -57, 1.0, 3.2], ['grove', 57, -57, 1.0, 3.2], ['grove', 37, -47, 1.0, 3.2],
  ['grove', 57, -47, 1.0, 3.2], ['grove', 37, -37, 1.0, 3.2], ['grove', 47, -37, 1.0, 3.2], ['grove', 57, -37, 1.0, 3.2],
  ['grove', 47, -47, 2.2, 1.6],
  // Rift Plaza: four waist-high blocks round the tear
  ['plaza', 19, -27, 0.8, 1.1], ['plaza', 27, -27, 0.8, 1.1], ['plaza', 19, -19, 0.8, 1.1], ['plaza', 27, -19, 0.8, 1.1],
  ['ring', -9, -20, 0.8, 3.2], ['ring', 9, -20, 0.8, 3.2],
  ['keep', 74, -74, 1.0, 3.2], ['keep', 90, -74, 1.0, 3.2], ['keep', 74, -90, 1.0, 3.2], ['keep', 90, -90, 1.0, 3.2],
  ['keep', 82, -82, 2.5, 3.2]
);

type BrazierTpl = [string, number, number];
const SECTOR_BRAZIERS: BrazierTpl[] = [];
CAMP_X.forEach((cx, i) => {
  SECTOR_BRAZIERS.push([`camp${i}_w`, cx - 16.5, -108.5], [`camp${i}_y`, cx + 4.5, -108.5], [`camp${i}_e`, cx + 16.5, -108.5]);
});
SECTOR_BRAZIERS.push(
  ['road', -36, -86.5], ['road', 36, -86.5], ['fore', -6.5, -78.5], ['fore', 6.5, -78.5],
  ['chapel', -12.5, -60.5], ['chapel', 12.5, -60.5], ['chapel', -12.5, -41.5], ['chapel', 12.5, -41.5],
  ['wr_a', -28.5, -66], ['er_a', 28.5, -66], ['grove', 32, -62], ['grove', 62, -32],
  ['plaza', 28.5, -28.5], ['keep', 68, -96], ['keep', 96, -68], ['tower', 78, -108.5], ['tower', 90, -108.5]
);

type ChestTpl = [string, number, number, number, MapChestSource['rarity'], string];
const SECTOR_CHESTS: ChestTpl[] = [
  ['chapel', 0, -51, 180, 'rare', 'Bell Chapel Reliquary'],
  ['grove', 47, -42.5, 180, 'rare', 'Grove Rootbound Cache'],
  ['tower', 84, -107, 180, 'rare', 'Watchtower Strongbox'],
  ['keep', 94, -70, -90, 'common', 'Bailey Supply Crate'],
  ['wr_a', -27, -77, 90, 'common', 'Left Ruins Satchel'],
  ['er_a', 27, -77, -90, 'common', 'Right Ruins Satchel'],
];
const TABLE: Record<MapChestSource['rarity'], string> = { common: 'chest_common', rare: 'chest_rich', vault: 'chest_vault' };

type SpawnTpl = [string, string, number, number, number, string];
const SECTOR_SPAWNS: SpawnTpl[] = [
  ['chapel', 'grunt_elite', 0, -46, 180, 'chapel'],
  ['chapel', 'grunt', -3.5, -56, 160, 'chapel'],
  ['chapel', 'grunt', 3.5, -56, -160, 'chapel'],
  ['chapel', 'lamplighter', 0, -59, 180, 'chapel'],
  ['wr_b', 'wretch', -22, -53, 135, 'ruins_l'],
  ['wr_b', 'wretch', -17, -61, 135, 'ruins_l'],
  ['er_b', 'wretch', 22, -53, -135, 'ruins_r'],
  ['er_b', 'wretch', 17, -61, -135, 'ruins_r'],
  ['grove', 'remnant_bulwark', 47, -52.5, 180, 'grove'],
  ['grove', 'grunt', 42, -42, 135, 'grove'],
  ['grove', 'grunt', 52, -42, -135, 'grove'],
  ['grove', 'lamplighter', 52, -61, -135, 'grove'],
  ['keep', 'grunt', 77, -70, -135, 'keep'],
  ['keep', 'grunt', 87, -79, -135, 'keep'],
  ['keep', 'wretch', 70, -84, 90, 'keep'],
  ['tower', 'lamplighter', 84, -102, 180, 'tower'],
  ['tower', 'grunt', 79, -104, 135, 'tower'],
];

// ---------------------------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------------------------
function build(): { map: MapSource; plan: SpawnPlan } {
  const rooms: MapRoomSource[] = [];
  const rects: Rect[] = [];
  const idOf = new Map<string, number>();
  const addRoom = (key: string, name: string, role: RoomRole, zone: ZoneType, rect: Rect) => {
    const id = rooms.length;
    idOf.set(key, id);
    rects.push(rect);
    rooms.push({ id, name, role, zoneType: zone, gx: rect[0] / T, gz: rect[1] / T, gw: (rect[2] - rect[0]) / T, gd: (rect[3] - rect[1]) / T });
  };
  const key = (k: string, s: number) => (k === 'sanctum' ? 'sanctum' : `${SECTORS[((s % 4) + 4) % 4]}.${k}`);

  addRoom('sanctum', 'The Rupture Heart (Boss Sanctum)', 'exit', 'boss_exit', [-16, -16, 16, 16]);
  for (let s = 0; s < 4; s++) {
    for (const r of SECTOR_ROOMS) {
      const region = CORNER_KEYS.has(r.key) ? CORNER_NAMES[s] : SECTOR_NAMES[s];
      const name = r.key === 'plaza' ? (s === 0 ? 'Collapsed Rift (Vault Plaza)' : `${region} Rift Plaza`) : `${region} ${r.name}`;
      addRoom(key(r.key, s), name, r.role, r.zone, rotRect(r.rect, s));
    }
  }

  const doorways: MapDoorwaySource[] = [];
  for (let s = 0; s < 4; s++) {
    for (const [ka, oa, kb, ob, width, hint] of SECTOR_DOORS) {
      const a = idOf.get(key(ka, s + oa));
      const b = idOf.get(key(kb, s + ob));
      if (a === undefined || b === undefined) throw new Error(`door ${ka}-${kb}: unknown room`);
      doorways.push(makeDoor(`${SECTORS[s]}.${ka}-${kb}${ob ? 'L' : ''}`, a, b, rects[a], rects[b], width, rotPt(hint, s)));
    }
  }

  const pillars: MapPillarSource[] = [
    // Boss Sanctum: eight columns ringing the altar
    ...([[-11, -5], [11, -5], [-11, 5], [11, 5], [-5, -11], [5, -11], [-5, 11], [5, 11]] as Pt[]).map(([x, z]) => ({ x, z, radius: 1.0, height: 3.2, roomId: 0 })),
  ];
  const braziers = [
    ...([[-14.5, -14.5], [14.5, -14.5], [-14.5, 14.5], [14.5, 14.5]] as Pt[]).map(([x, z]) => ({ x, z, roomId: 0 })),
  ];
  const chests: MapChestSource[] = [
    { x: 0, z: 2.5, yawDeg: 180, table: TABLE.vault, roomId: 0, label: 'Rupture Heart Altar', rarity: 'vault' },
  ];
  const spawns: MapSpawnSource[] = [
    { kind: 'bellwarden', x: 0, z: -4, yawDeg: 180, roomId: 0, group: 'heart_boss', isKeeper: true },
    { kind: 'grunt_elite', x: -7.5, z: 0, yawDeg: 90, roomId: 0, group: 'heart_guard' },
    { kind: 'grunt_elite', x: 7.5, z: 0, yawDeg: -90, roomId: 0, group: 'heart_guard' },
    { kind: 'lamplighter', x: 0, z: 8, yawDeg: 0, roomId: 0, group: 'heart_guard' },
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
    for (const [rk, x, z, yaw, rarity, label] of SECTOR_CHESTS) {
      const [cx, cz] = rotPt([x, z], s);
      chests.push({ x: cx, z: cz, yawDeg: rotYaw(yaw, s), table: TABLE[rarity], roomId: id(rk), label: `${CORNER_KEYS.has(rk) ? CORNER_NAMES[s] : SECTOR_NAMES[s]} ${label}`, rarity });
    }
    for (const [rk, kind, x, z, yaw, group] of SECTOR_SPAWNS) {
      const [mx, mz] = rotPt([x, z], s);
      spawns.push({ kind, x: mx, z: mz, yawDeg: rotYaw(yaw, s), roomId: id(rk), group: `${SECTORS[s]}_${group}` });
    }
  }

  // Plazas: sector 0 (NE) is the Collapsed Rift vault; the other three hold the raid's three seams.
  const plazaCentre: Pt = [23, -23];
  const [vx, vz] = rotPt(plazaCentre, 0);
  chests.push({ x: vx, z: vz, yawDeg: 225, table: TABLE.vault, roomId: idOf.get(key('plaza', 0))!, label: 'Collapsed Rift Vault', rarity: 'vault' });
  const seams = [1, 2, 3].map((s) => {
    const [x, z] = rotPt(plazaCentre, s);
    return { x, z, yawDeg: Math.round((Math.atan2(-x, -z) * 180) / Math.PI + 180), roomId: idOf.get(key('plaza', s))!, label: `${CORNER_NAMES[s]} Rift` };
  });

  const plan = buildSpawnPlan(idOf, key, seams);
  const squadStarts = plan.engineSquads.map((ci) => plan.camps[ci].engineSeats);

  const map: MapSource = {
    name: 'rupture_valley',
    version: 1,
    biome: 'obsidian_citadel',
    tileSize: T,
    wallHeight: 3.2,
    wallThickness: 0.8,
    gravityMps2: 9.81,
    ringRadius: 0,
    raidPreset: 'normal',
    playerStart: { ...squadStarts[0][0] },
    squadStarts,
    rooms,
    doorways,
    pillars,
    braziers,
    chests,
    spawns,
    seams,
  };
  return { map, plan };
}

export function makeDoor(id: string, a: number, b: number, ra: Rect, rb: Rect, widthM: number, hint: Pt): MapDoorwaySource {
  const w = widthM / T;
  if (ra[2] === rb[0] || rb[2] === ra[0]) {
    // vertical shared edge at x = X; opening runs along z
    const X = ra[2] === rb[0] ? ra[2] : ra[0];
    const lo = Math.max(ra[1], rb[1]) / T;
    const hi = Math.min(ra[3], rb[3]) / T;
    let start = Math.round(hint[1] / T - w / 2);
    start = Math.max(lo, Math.min(hi - w, start));
    if (hi - lo < w) throw new Error(`door ${id}: shared edge ${(hi - lo) * T}m < ${widthM}m`);
    return { id, fromRoom: a, toRoom: b, gx: X / T - 1, gz: start, gw: 2, gd: w, axis: 'x' };
  }
  if (ra[3] === rb[1] || rb[3] === ra[1]) {
    const Z = ra[3] === rb[1] ? ra[3] : ra[1];
    const lo = Math.max(ra[0], rb[0]) / T;
    const hi = Math.min(ra[2], rb[2]) / T;
    let start = Math.round(hint[0] / T - w / 2);
    start = Math.max(lo, Math.min(hi - w, start));
    if (hi - lo < w) throw new Error(`door ${id}: shared edge ${(hi - lo) * T}m < ${widthM}m`);
    return { id, fromRoom: a, toRoom: b, gx: start, gz: Z / T - 1, gw: w, gd: 2, axis: 'z' };
  }
  throw new Error(`door ${id}: rooms ${a} and ${b} share no edge`);
}

// ---------------------------------------------------------------------------------------------
// Spawn plan: 12 camps. Trios: one squad per Muster Yard (10 of 12 used). Solos: one player per
// billet (24 pads). Today's engine export: 5 squads x 4 seats in the 5 most spread yards.
// ---------------------------------------------------------------------------------------------
interface Seat { x: number; z: number; yawDeg: number; roomId: number }
interface CampPlan {
  id: string;
  name: string;
  trioSeats: Seat[];
  soloPads: Seat[];
  engineSeats: Seat[];
  nearestSeamM: number;
}
export interface SpawnPlan {
  notes: string;
  camps: CampPlan[];
  trioQueue: { squads: number; seatsPerSquad: number; campOrder: number[] };
  soloQueue: { players: number; pads: Array<{ camp: number; pad: number }> };
  engineSquads: number[];
}

function buildSpawnPlan(idOf: Map<string, number>, key: (k: string, s: number) => string, seams: Array<{ x: number; z: number }>): SpawnPlan {
  const camps: CampPlan[] = [];
  const padZ = -99;
  for (let s = 0; s < 4; s++) {
    CAMP_X.forEach((cx, i) => {
      const yaw = rotYaw(180, s); // face the map centre
      const seat = (rk: string, x: number, z: number): Seat => {
        const [px, pz] = rotPt([x, z], s);
        return { x: px, z: pz, yawDeg: yaw, roomId: idOf.get(key(rk, s))! };
      };
      const y = `camp${i}_y`;
      const centre = rotPt([cx, padZ], s);
      camps.push({
        id: `${SECTORS[s]}${i}`,
        name: `${SECTOR_NAMES[s]} Camp ${CAMP_TAG[i]}`,
        trioSeats: [seat(y, cx - 1.5, padZ), seat(y, cx + 1.5, padZ), seat(y, cx, padZ + 1.5)],
        soloPads: [seat(`camp${i}_w`, cx - 12, padZ), seat(`camp${i}_e`, cx + 12, padZ)],
        engineSeats: [seat(y, cx - 1.5, padZ), seat(y, cx + 1.5, padZ), seat(y, cx, padZ + 1.5), seat(y, cx, padZ - 1.5)],
        nearestSeamM: Math.min(...seams.map((sm) => Math.hypot(sm.x - centre[0], sm.z - centre[1]))),
      });
    });
  }
  // Trios fill the camps nearest a seam first (the two farthest stay empty at 10 squads);
  // the 5-squad engine export picks the five most spread-out of those ten yards (greedy max-min distance).
  const seamDist = (p: Seat) => Math.min(...seams.map((sm) => Math.hypot(sm.x - p.x, sm.z - p.z)));
  const soloOrder = camps
    .flatMap((c, ci) => c.soloPads.map((p, pad) => ({ camp: ci, pad, d: seamDist(p) })))
    .sort((a, b) => a.d - b.d || a.camp - b.camp || a.pad - b.pad)
    .map(({ camp, pad }) => ({ camp, pad }));
  const order = camps.map((_, i) => i).sort((a, b) => camps[a].nearestSeamM - camps[b].nearestSeamM || a - b);
  const centreOf = (i: number) => camps[i].trioSeats[0];
  const engine: number[] = [order[0]];
  while (engine.length < 5) {
    let best = -1;
    let bestD = -1;
    for (const i of order.slice(0, 10)) {
      if (engine.includes(i)) continue;
      const d = Math.min(...engine.map((j) => Math.hypot(centreOf(i).x - centreOf(j).x, centreOf(i).z - centreOf(j).z)));
      if (d > bestD) { bestD = d; best = i; }
    }
    engine.push(best);
  }
  return {
    notes:
      'Rupture Valley seat plan (docs/maps/rupture_valley.md). Trios: one squad of 3 per Muster Yard, campOrder fills ' +
      'the yards nearest a seam first (10 squads = 30 players leaves the last two empty). Solos: one player per billet ' +
      '(24 pads, every pad >= 20 m from the next and walled off); soloQueue.pads fills the pads nearest a seam first. combat_core loads only engineSquads today (5 teams x 4 ' +
      'seats, kMaxSquad = 5, kMaxPlayers = 24); this plan is the target once the engine lifts those caps.',
    camps,
    trioQueue: { squads: 10, seatsPerSquad: 3, campOrder: order },
    soloQueue: { players: 24, pads: soloOrder },
    engineSquads: engine,
  };
}

function runCli(): void {
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { map, plan } = build();
  fs.writeFileSync(path.join(webRoot, 'maps', 'rupture_valley.map.json'), `${JSON.stringify(map, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(webRoot, 'maps', 'rupture_valley.spawnplan.json'), `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  console.log(
    `[gen_rupture_valley] ${map.rooms.length} rooms, ${map.doorways.length} doorways, ${map.pillars.length} pillars, ` +
      `${map.chests.length} chests, ${map.spawns.length} monster spawns, ${map.seams.length} seams, ` +
      `${plan.camps.length} camps (${plan.camps.length * 3} trio seats / ${plan.camps.length * 2} solo pads).`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) runCli();
export { build };
