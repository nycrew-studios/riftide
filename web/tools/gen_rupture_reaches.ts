/**
 * Generator for "Rupture Reaches": the paced variant of Rupture Valley (docs/maps/rupture_reaches.md).
 *
 *   cd web && npx tsx tools/gen_rupture_reaches.ts
 *
 * Same core (Rupture Heart, Inner Ring, four Rift Plazas, three seams) and mid-ring language as Rupture Valley,
 * but the rim is rebuilt for spawn pacing (docs/maps/spawn_pacing.md):
 *   - no shared perimeter road: 24 identical Spawn Pockets that open only inward;
 *   - every pocket is a five-room switchback (Billet -> Cache Hall -> three Switchbacks) holding its own PvE
 *     and loot, so ~78 m of private path lies between a spawn and the shared world;
 *   - pockets exit in pairs onto 12 short Muster Lanes; lanes on a side are gated to each other and lead
 *     inward to the Ruins, Forecourt and corner Overlooks (equal lane-to-lane routes keep spawns fair).
 * Solos use all 24 pockets; Trios use the first pocket of each lane (12), leaving every Trio an empty
 * neighbour pocket to raid.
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
import { makeDoor, rotPt, rotRect, rotYaw } from './gen_rupture_valley';

const T = 2.0;
type Rect = [number, number, number, number];
type Pt = [number, number];
const SECTORS = ['N', 'E', 'S', 'W'] as const;
const SECTOR_NAMES = ['North', 'East', 'South', 'West'] as const;
const CORNER_NAMES = ['Northeast', 'Southeast', 'Southwest', 'Northwest'] as const;
const CORNER_KEYS = new Set(['grove', 'plaza', 'overlook']);

// Home-pocket stop budget (s): ~8 s to clear one 500 HP grunt + ~8 s to loot one chest (estimates; tune in playtests).
const HOME_STOP_S = 16;

// ---------------------------------------------------------------------------------------------
// North-sector templates (metres; the sector is rotated four times about the origin).
// ---------------------------------------------------------------------------------------------
interface RoomTpl { key: string; name: string; role: RoomRole; zone: ZoneType; rect: Rect }
const POCKET_X = [-70, -42, -14, 14, 42, 70] as const; // six 28 m pockets per side
const W = 14; // pocket half-width
// rim -> inward: Billet 14 m, Cache Hall 16 m, then three 8 m switchbacks; inner face at z = -84 (= pocket half-span)
const Z = { a: [-138, -124], b: [-124, -108], c: [-108, -100], d: [-100, -92], e: [-92, -84] } as const;
const PAD_Z = -131;
const LANES: Array<{ key: string; x0: number; x1: number; pockets: number[] }> = [
  { key: 'lane_w', x0: -76, x1: -28, pockets: [0, 1] },
  { key: 'lane_m', x0: -28, x1: 28, pockets: [2, 3] },
  { key: 'lane_e', x0: 28, x1: 76, pockets: [4, 5] },
];
const TRIO_POCKETS = new Set([0, 2, 4]); // first pocket of each lane

const SECTOR_ROOMS: RoomTpl[] = [];
POCKET_X.forEach((c, i) => {
  const r = (k: string, nm: string, z: readonly [number, number], role: RoomRole, zone: ZoneType): RoomTpl =>
    ({ key: `p${i}_${k}`, name: `Pocket ${i + 1} · ${nm}`, role, zone, rect: [c - W, z[0], c + W, z[1]] });
  SECTOR_ROOMS.push(
    r('a', 'Billet', Z.a, 'start', 'start'),
    r('b', 'Cache Hall', Z.b, 'side', 'loot_side'),
    r('c', 'Switchback I', Z.c, 'tunnel', 'corridor'),
    r('d', 'Switchback II', Z.d, 'tunnel', 'corridor'),
    r('e', 'Switchback III', Z.e, 'tunnel', 'corridor')
  );
});
for (const l of LANES) {
  SECTOR_ROOMS.push({ key: l.key, name: `Muster Lane ${l.key.slice(-1).toUpperCase()}`, role: 'tunnel', zone: 'corridor', rect: [l.x0, -84, l.x1, -76] });
}
SECTOR_ROOMS.push(
  { key: 'fore', name: 'Chapel Forecourt', role: 'side', zone: 'open_space', rect: [-8, -76, 8, -62] },
  { key: 'chapel', name: 'Bell Chapel', role: 'fight', zone: 'combat', rect: [-14, -62, 14, -40] },
  { key: 'cause', name: 'Chapel Causeway', role: 'tunnel', zone: 'corridor', rect: [-4, -40, 4, -24] },
  { key: 'wr_a', name: 'Left Ruins · Outer', role: 'side', zone: 'open_space', rect: [-60, -76, -40, -60] },
  { key: 'wr_b', name: 'Left Ruins · Inner', role: 'side', zone: 'open_space', rect: [-48, -60, -14, -48] },
  { key: 'er_a', name: 'Right Ruins · Outer', role: 'side', zone: 'open_space', rect: [40, -76, 60, -60] },
  { key: 'er_b', name: 'Right Ruins · Inner', role: 'side', zone: 'open_space', rect: [14, -60, 48, -48] },
  { key: 'aw', name: 'Left Rift Approach', role: 'tunnel', zone: 'corridor', rect: [-30, -48, -18, -30] },
  { key: 'ae', name: 'Right Rift Approach', role: 'tunnel', zone: 'corridor', rect: [18, -48, 30, -30] },
  { key: 'grove', name: 'Hollow Grove', role: 'fight', zone: 'combat', rect: [30, -48, 48, -30] },
  { key: 'overlook', name: 'Overlook', role: 'fight', zone: 'combat', rect: [60, -76, 76, -60] },
  { key: 'plaza', name: 'Rift Plaza', role: 'fight', zone: 'boss_exit', rect: [16, -30, 30, -16] },
  { key: 'ring', name: 'Inner Ring', role: 'tunnel', zone: 'corridor', rect: [-16, -24, 16, -16] }
);

type DoorTpl = [string, number, string, number, number, Pt];
const SECTOR_DOORS: DoorTpl[] = [];
POCKET_X.forEach((c, i) => {
  const lane = LANES.find((l) => l.pockets.includes(i))!.key;
  SECTOR_DOORS.push(
    [`p${i}_a`, 0, `p${i}_b`, 0, 6, [c - 9, Z.a[1]]],
    [`p${i}_b`, 0, `p${i}_c`, 0, 6, [c + 9, Z.b[1]]],
    [`p${i}_c`, 0, `p${i}_d`, 0, 6, [c - 9, Z.c[1]]],
    [`p${i}_d`, 0, `p${i}_e`, 0, 6, [c + 9, Z.d[1]]],
    [`p${i}_e`, 0, lane, 0, 6, [c, Z.e[1]]]
  );
});
SECTOR_DOORS.push(
  ['lane_w', 0, 'wr_a', 0, 6, [-52, -76]],
  ['lane_w', 0, 'lane_m', 0, 6, [-28, -80]],
  ['lane_m', 0, 'lane_e', 0, 6, [28, -80]],
  ['lane_m', 0, 'fore', 0, 8, [0, -76]],
  ['lane_e', 0, 'er_a', 0, 6, [52, -76]],
  ['wr_a', 0, 'wr_b', 0, 6, [-44, -60]],
  ['er_a', 0, 'er_b', 0, 6, [44, -60]],
  ['er_a', 0, 'overlook', 0, 6, [60, -68]],
  ['wr_a', 0, 'overlook', -1, 6, [-60, -68]],
  ['fore', 0, 'chapel', 0, 8, [0, -62]],
  ['chapel', 0, 'cause', 0, 6, [0, -40]],
  ['chapel', 0, 'wr_b', 0, 6, [-14, -54]],
  ['chapel', 0, 'er_b', 0, 6, [14, -54]],
  ['wr_b', 0, 'aw', 0, 6, [-24, -48]],
  ['er_b', 0, 'ae', 0, 6, [24, -48]],
  ['er_b', 0, 'grove', 0, 6, [39, -48]],
  ['wr_b', 0, 'grove', -1, 6, [-39, -48]],
  ['ae', 0, 'grove', 0, 6, [30, -39]],
  ['aw', 0, 'grove', -1, 6, [-30, -39]],
  ['aw', 0, 'plaza', -1, 6, [-24, -30]],
  ['ae', 0, 'plaza', 0, 6, [24, -30]],
  ['cause', 0, 'ring', 0, 6, [0, -24]],
  ['ring', 0, 'plaza', 0, 6, [16, -20]],
  ['ring', 0, 'plaza', -1, 6, [-16, -20]],
  ['ring', 0, 'sanctum', 0, 8, [0, -16]]
);

type PillarTpl = [string, number, number, number, number];
const SECTOR_PILLARS: PillarTpl[] = [];
POCKET_X.forEach((c, i) => {
  SECTOR_PILLARS.push([`p${i}_a`, c + 8, -133, 0.8, 1.2], [`p${i}_b`, c - 6, -116, 0.9, 3.2], [`p${i}_b`, c + 6, -116, 0.9, 3.2]);
});
SECTOR_PILLARS.push(
  ['lane_w', -60, -80, 0.8, 1.4], ['lane_m', 0, -80, 0.8, 1.4], ['lane_e', 60, -80, 0.8, 1.4],
  ['fore', 0, -69, 1.8, 2.6],
  ['chapel', -7, -57, 0.9, 1.0], ['chapel', 7, -57, 0.9, 1.0], ['chapel', -7, -51, 0.9, 1.0],
  ['chapel', 7, -51, 0.9, 1.0], ['chapel', -7, -45, 0.9, 1.0], ['chapel', 7, -45, 0.9, 1.0],
  ['chapel', -11, -45, 0.9, 3.2], ['chapel', 11, -45, 0.9, 3.2], ['chapel', -11, -57, 0.9, 3.2], ['chapel', 11, -57, 0.9, 3.2],
  ['wr_a', -50, -68, 1.2, 1.4], ['er_a', 50, -68, 1.2, 1.4],
  ['wr_b', -36, -54, 1.0, 3.2], ['wr_b', -24, -54, 0.8, 1.2], ['er_b', 36, -54, 1.0, 3.2], ['er_b', 24, -54, 0.8, 1.2],
  ['grove', 39, -39, 1.8, 1.6], ['grove', 34, -44, 0.9, 3.2], ['grove', 44, -34, 0.9, 3.2],
  ['overlook', 68, -68, 1.5, 3.2], ['overlook', 64, -72, 0.8, 1.2],
  ['plaza', 19, -27, 0.8, 1.1], ['plaza', 27, -27, 0.8, 1.1], ['plaza', 19, -19, 0.8, 1.1], ['plaza', 27, -19, 0.8, 1.1],
  ['ring', -9, -20, 0.8, 3.2], ['ring', 9, -20, 0.8, 3.2]
);

type BrazierTpl = [string, number, number];
const SECTOR_BRAZIERS: BrazierTpl[] = [];
POCKET_X.forEach((c, i) => {
  SECTOR_BRAZIERS.push([`p${i}_a`, c - 12.5, -136.5], [`p${i}_b`, c + 12.5, -109.5]);
});
SECTOR_BRAZIERS.push(
  ['fore', -6.5, -74.5], ['fore', 6.5, -74.5],
  ['chapel', -12.5, -60.5], ['chapel', 12.5, -60.5], ['chapel', -12.5, -41.5], ['chapel', 12.5, -41.5],
  ['wr_a', -58.5, -74.5], ['er_a', 58.5, -74.5], ['grove', 46.5, -46.5], ['overlook', 74.5, -61.5], ['plaza', 28.5, -28.5]
);

type ChestTpl = [string, number, number, number, MapChestSource['rarity'], string];
const SECTOR_CHESTS: ChestTpl[] = [
  ...POCKET_X.map((c, i): ChestTpl => [`p${i}_b`, c + 10, -121, 180, 'common', `Pocket ${i + 1} Cache`]),
  ['chapel', 0, -51, 180, 'rare', 'Bell Chapel Reliquary'],
];
const TABLE: Record<MapChestSource['rarity'], string> = { common: 'chest_common', rare: 'chest_rich', vault: 'chest_vault' };

type SpawnTpl = [string, string, number, number, number, string];
const SECTOR_SPAWNS: SpawnTpl[] = [
  ...POCKET_X.map((c, i): SpawnTpl => [`p${i}_b`, 'grunt', c, -112, 180, `pocket${i}`]),
  ['chapel', 'grunt_elite', 0, -46, 180, 'chapel'],
  ['chapel', 'grunt', -3.5, -56, 160, 'chapel'],
  ['chapel', 'lamplighter', 0, -59, 180, 'chapel'],
  ['grove', 'remnant_bulwark', 39, -44.5, 180, 'grove'],
  ['grove', 'lamplighter', 45, -43, -135, 'grove'],
  ['overlook', 'grunt_elite', 64, -64, -135, 'overlook'],
  ['overlook', 'wretch', 72, -64, -135, 'overlook'],
  ['wr_b', 'wretch', -30, -56, 135, 'ruins_l'],
  ['er_b', 'wretch', 30, -56, -135, 'ruins_r'],
];

// ---------------------------------------------------------------------------------------------
interface Seat { x: number; z: number; yawDeg: number; roomId: number }
interface PocketPlan {
  id: string;
  name: string;
  trioEligible: boolean;
  homeStopS: number;
  trioSeats: Seat[];
  soloPads: Seat[];
  engineSeats: Seat[];
  nearestSeamM: number;
  /** The pocket's own Cache Hall chest: the home loot the pacing audit protects. */
  homeCache: { x: number; z: number };
}

function build(): { map: MapSource; plan: unknown } {
  const rooms: MapRoomSource[] = [];
  const rects: Rect[] = [];
  const idOf = new Map<string, number>();
  const key = (k: string, s: number) => (k === 'sanctum' ? 'sanctum' : `${SECTORS[((s % 4) + 4) % 4]}.${k}`);
  const region = (k: string, s: number) => (CORNER_KEYS.has(k) ? CORNER_NAMES[s] : SECTOR_NAMES[s]);
  const addRoom = (k: string, name: string, role: RoomRole, zone: ZoneType, rect: Rect) => {
    const id = rooms.length;
    idOf.set(k, id);
    rects.push(rect);
    rooms.push({ id, name, role, zoneType: zone, gx: rect[0] / T, gz: rect[1] / T, gw: (rect[2] - rect[0]) / T, gd: (rect[3] - rect[1]) / T });
  };

  addRoom('sanctum', 'The Rupture Heart (Boss Sanctum)', 'exit', 'boss_exit', [-16, -16, 16, 16]);
  for (let s = 0; s < 4; s++) {
    for (const r of SECTOR_ROOMS) {
      const nm = r.key === 'plaza' ? (s === 0 ? 'Collapsed Rift (Vault Plaza)' : `${CORNER_NAMES[s]} Rift Plaza`) : `${region(r.key, s)} ${r.name}`;
      addRoom(key(r.key, s), nm, r.role, r.zone, rotRect(r.rect, s));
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

  const pillars: MapPillarSource[] = ([[-11, -5], [11, -5], [-11, 5], [11, 5], [-5, -11], [5, -11], [-5, 11], [5, 11]] as Pt[])
    .map(([x, z]) => ({ x, z, radius: 1.0, height: 3.2, roomId: 0 }));
  const braziers = ([[-14.5, -14.5], [14.5, -14.5], [-14.5, 14.5], [14.5, 14.5]] as Pt[]).map(([x, z]) => ({ x, z, roomId: 0 }));
  const chests: MapChestSource[] = [{ x: 0, z: 2.5, yawDeg: 180, table: TABLE.vault, roomId: 0, label: 'Rupture Heart Altar', rarity: 'vault' }];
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
      chests.push({ x: cx, z: cz, yawDeg: rotYaw(yaw, s), table: TABLE[rarity], roomId: id(rk), label: `${SECTOR_NAMES[s]} ${label}`, rarity });
    }
    for (const [rk, kind, x, z, yaw, group] of SECTOR_SPAWNS) {
      const [mx, mz] = rotPt([x, z], s);
      spawns.push({ kind, x: mx, z: mz, yawDeg: rotYaw(yaw, s), roomId: id(rk), group: `${SECTORS[s]}_${group}` });
    }
  }
  const plazaCentre: Pt = [23, -23];
  const [vx, vz] = rotPt(plazaCentre, 0);
  chests.push({ x: vx, z: vz, yawDeg: 225, table: TABLE.vault, roomId: idOf.get(key('plaza', 0))!, label: 'Collapsed Rift Vault', rarity: 'vault' });
  const seams = [1, 2, 3].map((s) => {
    const [x, z] = rotPt(plazaCentre, s);
    return { x, z, yawDeg: Math.round((Math.atan2(-x, -z) * 180) / Math.PI + 180), roomId: idOf.get(key('plaza', s))!, label: `${CORNER_NAMES[s]} Rift` };
  });

  // Seat plan
  const pockets: PocketPlan[] = [];
  for (let s = 0; s < 4; s++) {
    POCKET_X.forEach((c, i) => {
      const yaw = rotYaw(180, s);
      const roomId = idOf.get(key(`p${i}_a`, s))!;
      const seat = (x: number, z: number): Seat => {
        const [px, pz] = rotPt([x, z], s);
        return { x: px, z: pz, yawDeg: yaw, roomId };
      };
      const pad = seat(c, PAD_Z);
      pockets.push({
        id: `${SECTORS[s]}${i + 1}`,
        name: `${SECTOR_NAMES[s]} Pocket ${i + 1}`,
        trioEligible: TRIO_POCKETS.has(i),
        homeStopS: HOME_STOP_S,
        trioSeats: [seat(c - 1.5, PAD_Z), seat(c + 1.5, PAD_Z), seat(c, PAD_Z + 1.5)],
        soloPads: [pad],
        engineSeats: [seat(c - 1.5, PAD_Z), seat(c + 1.5, PAD_Z), seat(c, PAD_Z + 1.5), seat(c, PAD_Z - 1.5)],
        homeCache: (([hx, hz]) => ({ x: hx, z: hz }))(rotPt([c + 10, -121], s)),
        nearestSeamM: Math.min(...seams.map((sm) => Math.hypot(sm.x - pad.x, sm.z - pad.z))),
      });
    });
  }
  const byDist = (a: number, b: number) => pockets[a].nearestSeamM - pockets[b].nearestSeamM || a - b;
  const trioOrder = pockets.map((_, i) => i).filter((i) => pockets[i].trioEligible).sort(byDist);
  const soloOrder = pockets.map((_, i) => i).sort(byDist);
  const engine: number[] = [trioOrder[0]];
  const at = (i: number) => pockets[i].trioSeats[0];
  while (engine.length < 5) {
    let best = -1, bestD = -1;
    for (const i of trioOrder.slice(0, 10)) {
      if (engine.includes(i)) continue;
      const d = Math.min(...engine.map((j) => Math.hypot(at(i).x - at(j).x, at(i).z - at(j).z)));
      if (d > bestD) { bestD = d; best = i; }
    }
    engine.push(best);
  }
  const squadStarts = engine.map((i) => pockets[i].engineSeats);

  const map: MapSource = {
    name: 'rupture_reaches',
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
  const plan = {
    notes:
      'Rupture Reaches seat plan (docs/maps/rupture_reaches.md, docs/maps/spawn_pacing.md). 24 Spawn Pockets. Solos: one ' +
      'player per pocket, soloQueue.pads nearest-seam first. Trios: the 12 trioEligible pockets (first of each Muster Lane), ' +
      'campOrder nearest-seam first; 10 squads leave the two farthest empty. homeStopS is the estimated PvE + loot time of a ' +
      'pocket used by the pacing audit. combat_core loads only engineSquads today (5 teams x 4 seats).',
    camps: pockets,
    trioQueue: { squads: 10, seatsPerSquad: 3, campOrder: trioOrder },
    soloQueue: { players: 24, pads: soloOrder.map((camp) => ({ camp, pad: 0 })) },
    engineSquads: engine,
  };
  return { map, plan };
}

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { map, plan } = build();
fs.writeFileSync(path.join(webRoot, 'maps', 'rupture_reaches.map.json'), `${JSON.stringify(map, null, 2)}\n`, 'utf8');
fs.writeFileSync(path.join(webRoot, 'maps', 'rupture_reaches.spawnplan.json'), `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
console.log(
  `[gen_rupture_reaches] ${map.rooms.length} rooms, ${map.doorways.length} doorways, ${map.pillars.length} pillars, ` +
    `${map.chests.length} chests, ${map.spawns.length} monster spawns, ${map.seams.length} seams, 24 pockets (12 trio-eligible).`
);
