import { createBlankMap, findRoomIdAtWorld } from './editorState';
import { makeRng } from '../world/hollow/hollowPalette';
import type { MapChestSource, MapPoiDef, MapSource, PillarKind } from '../world/mapTypes';
import { carveFrostveil, frozenRiver } from './frostveilTerrain';

/** Map Studio preset. Once saved, only the edited .map.json is consumed at runtime. */
export function createFrostveil(name = 'frostveil'): MapSource {
  const map = createBlankMap(name);
  const rng = makeRng('Frostveil:thaw');
  map.title = 'Frostveil';
  map.biome = map.visualKit = 'frostveil';
  map.raidPreset = 'macro_15m';
  map.frozenRiver = frozenRiver();
  carveFrostveil(map);
  const at = (x: number, z: number) => ({ x, z, roomId: findRoomIdAtWorld(map, x, z) });
  const poi = (id: string, x: number, z: number, category: MapPoiDef['category'], lootTierHint: string) => {
    const name = map.rooms[at(x, z).roomId].name;
    const roomIds = map.rooms.filter(r => r.name === name).map(r => r.id);
    return { id, name, category, x, z, roomIds, lootTierHint };
  };
  map.pois = [
    poi('pines', 4, 108, 'spawn_ring', 'common'), poi('fangs', 36, 62, 'flank_lane', 'rare'),
    poi('mirror', -2, 5, 'contested_vault', 'rare'), poi('delve', -64, -42, 'reliquary', 'rare'),
    poi('starfall', 72, -4, 'contested_vault', 'rare'), poi('court', 1, -30, 'boss_sanctum', 'mythic'),
    poi('divide', -10, -101, 'flank_lane', 'rare'), poi('watch', 104, -50, 'extraction', 'common'),
  ];
  const camps = [[4, 108], [-114, 14], [-76, -85], [80, -85], [102, 39]];
  map.squadStarts = camps.map(([x, z]) => {
    const yawDeg = Math.round(Math.atan2(-x, -z) * 180 / Math.PI);
    return [[0, 0], [-1.5, 0], [1.5, 0], [0, 1.5]].map(([dx, dz]) => ({ ...at(x + dx, z + dz), yawDeg }));
  });
  map.playerStart = { ...at(4, 108), yawDeg: 180 };
  const pads = [...camps, [-52, 94], [-94, 62], [-114, -42], [-14, -113], [42, -101], [120, -18], [70, 85]];
  map.soloStarts = pads.map(([x, z]) => ({ ...at(x, z), yawDeg: Math.round(Math.atan2(-x, -z)*180/Math.PI) }));
  map.seams = [
    { ...at(-79, 68), label: 'Foxfire Crossing', yawDeg: 60 },
    { ...at(104, -50), label: 'The Eastwind', yawDeg: -75 },
    { ...at(-19, -52), label: 'Crown Pass', yawDeg: 0 },
  ];
  map.braziers = [
    ...camps.map(([x, z]) => at(x - 3, z - 2)),
    ...[[-4,-27], [6,-27], [-24,3], [27,18], [-2,100], [7,97], [-31,-14], [18,-19],
      [-62,-3], [-55,-60], [-79,-44], [-44,-24], [44,-12], [96,4], [78,-18], [58,13],
      [36,78], [51,46], [20,51], [-90,20], [-57,55], [87,61], [4,-88]].map(([x,z]) => at(x,z)),
  ];
  map.chests = [];
  const chest = (x: number, z: number, label: string, rarity: MapChestSource['rarity'] = 'common') => {
    const table = rarity === 'rare' ? 'chest_rich' : `chest_${rarity}`;
    map.chests.push({ ...at(x, z), label, rarity, table, yawDeg: Math.round(rng() * 360) });
  };
  camps.forEach(([x, z]) => chest(x + 3, z - 2, 'Wayfarer’s Satchel'));
  chest(1, -35, 'The Winter Crown', 'vault');
  chest(-2, 4, 'Heart under Glass', 'rare');
  chest(-27, 1, 'Foxfire Reliquary', 'rare');
  chest(30, 20, 'Starfall Cache', 'rare');
  chest(20, -20, 'The Last Vigil', 'rare');
  chest(-78, -41, 'Smuggler’s Hoard', 'rare');
  chest(-61, -34, 'Foxfire Tithe');
  chest(79, -19, 'Starfall Reliquary', 'rare');
  chest(58, 14, 'Fallen Surveyor');
  chest(50, 62, 'Fangmouth Cache', 'rare');
  chest(25, 60, 'Old Miner’s Lunch');
  chest(-99, -34, 'The Rimewood Tithe', 'rare');
  chest(-53, 53, 'White Hart');
  chest(-73, 16, 'Under the Ice');
  chest(-44, -96, 'Northwind');
  chest(1, -91, 'Winter Tribute', 'rare');
  chest(72, -49, 'Eastwatch Treasury', 'rare');
  chest(110, -11, 'Cliffside');
  chest(85, 58, 'The Last Hearth');
  chest(-48, 78, 'Red Birch');
  chest(33, 91, 'Sled Wreck');
  chest(17, 33, 'Hunter’s Cache');
  chest(-18, 29, 'Sledrunner’s Pack');
  chest(-43, -3, 'Lost Courier');
  chest(28, 0, 'Longwatch');
  chest(13, -43, 'Silver Boughs');

  map.spawns = [{ ...at(1, -30), kind: 'bellwarden', isKeeper: true, yawDeg: 0 }];
  function elves(x: number, z: number, group: string, ...kinds: string[]) {
    kinds.forEach((kind, i) => {
      const spawn = at(x + [0, -2.5, 2][i], z + [0, 1.5, 2][i]);
      map.spawns.push({ ...spawn, group, kind, yawDeg: Math.round(rng() * 360) });
    });
  }
  elves(3, 31, 'outriders', 'grunt', 'wretch');
  elves(17, 28, 'hunters', 'grunt', 'lamplighter');
  elves(-19, 25, 'foxes', 'wretch', 'grunt');
  elves(-26, 4, 'vigil', 'grunt_elite', 'lamplighter', 'grunt');
  elves(27, 17, 'comet', 'remnant_bulwark', 'wretch');
  elves(-2, 1, 'mirror', 'grunt_elite', 'wretch', 'lamplighter');
  elves(-31, -12, 'rime', 'grunt', 'lamplighter');
  elves(30, -4, 'eastern', 'wretch', 'grunt');
  elves(18, -17, 'vow', 'grunt_elite', 'grunt', 'lamplighter');
  elves(-12, -19, 'veil', 'wretch', 'wretch');
  elves(10, -41, 'crown', 'grunt', 'lamplighter');
  // Guard the bends and prizes, not every exit. The outer routes get small
  // pickets; coming through the fast passes risks meeting an elite detail.
  elves(3, 94, 'scouts', 'wretch', 'grunt');
  elves(-12, 73, 'sled', 'grunt', 'lamplighter');
  elves(32, 87, 'fangmouth', 'wretch', 'grunt');
  elves(39, 61, 'fangs', 'grunt_elite', 'lamplighter', 'grunt');
  elves(28, 44, 'pursuit', 'wretch', 'wretch');
  elves(81, 62, 'hearth', 'grunt', 'lamplighter');
  elves(77, 36, 'pass', 'grunt', 'wretch');
  elves(112, -6, 'cliffs', 'grunt', 'grunt');
  elves(72, -5, 'nave', 'remnant_bulwark', 'wretch', 'lamplighter');
  elves(57, -10, 'shards', 'wretch', 'grunt');
  elves(74, -53, 'treasury', 'grunt_elite', 'lamplighter', 'grunt');
  elves(42, -44, 'rangers', 'grunt', 'wretch');
  elves(59, -78, 'wind', 'grunt', 'lamplighter');
  elves(-3, -88, 'tribute', 'remnant_bulwark', 'grunt', 'lamplighter');
  elves(-43, -91, 'boughs', 'grunt', 'wretch');
  elves(-24, -63, 'passage', 'grunt', 'lamplighter');
  elves(-62, -70, 'hounds', 'wretch', 'wretch');
  elves(-62, -43, 'miners', 'grunt_elite', 'grunt', 'lamplighter');
  elves(-53, -19, 'delve', 'grunt', 'wretch');
  elves(-103, -30, 'tithe', 'grunt', 'lamplighter');
  elves(-81, 13, 'crossing', 'wretch', 'grunt');
  elves(-51, 10, 'couriers', 'grunt', 'wretch');
  elves(-55, 50, 'hart', 'grunt_elite', 'lamplighter', 'grunt');
  elves(-48, 75, 'birch', 'wretch', 'grunt');
  elves(-24, 47, 'white', 'wretch', 'lamplighter');

  const place = (kind: PillarKind, x: number, z: number, radius: number, height: number) => {
    map.pillars.push({ ...at(x, z), kind, radius, height });
  };
  // Paired broken spires flank the vault. The open south arc frames the approach.
  for (const side of [-1, 1]) {
    place('column', 1 + 3 * side, -36, 0.92, 6.5);
    place('column', 1 + 7 * side, -32, 0.86, side === 1 ? 3 : 4.8);
    place('column', 1 + 6 * side, -25, 0.82, side === 1 ? 4 : 2.1);
  }
  place('ice', -27, -2, 1.6, 4.5);
  place('ice', 29, 16, 1.5, 3.6);
  place('ice', -6, 6, 1.35, 2.6);
  place('tree', -2, 105, 0.72, 6.8);
  place('tree', 10, 103, 0.68, 5.9);
  place('rock', -70, -42, 1.7, 3.5);
  place('ice', 68, -10, 2, 4.4);
  place('ice', 75, 5, 1.4, 3.6);
  place('ice', 63, 8, 1.6, 3.2);
  place('rock', 32, 62, 1.65, 3);
  for (const [x, z] of [[67,-53], [68,-46], [76,-46], [-8,-91], [6,-94], [5,-85]]) {
    place('column', x, z, 0.88, 2.5 + rng() * 3);
  }

  // Keep the mouths readable from their approaches, with cover on the sides.
  const approaches = [[40,85], [39,89], [38,93], [27,39], [47,39], [-58,5],
    [-57,-65], [-40,-26], [39,-10], [104,6], [3,99]].map(([x,z]) => ({ x, z }));
  const reserved = [...map.chests, ...map.spawns, ...map.seams, ...map.braziers, ...map.squadStarts.flat(), ...map.soloStarts, ...approaches];
  const woods = map.rooms.filter(r => r.role !== 'tunnel');
  const clear = (x: number, z: number, r: number) => {
    const pad = r + 1.75;
    for (const edge of [z - pad, z, z + pad]) {
      if (!woods.some(b => b.gz * 2 <= edge && (b.gz+b.gd)*2 > edge &&
          b.gx * 2 <= x-pad && (b.gx+b.gw)*2 >= x+pad)) return false;
    }
    return !reserved.some(p => Math.hypot(x - p.x, z - p.z) < r + 1.8) &&
      !map.pillars.some(p => Math.hypot(x - p.x, z - p.z) < r + p.radius + 1.6);
  };

  // Break long sightlines between landings with individual glacial erratics, never fences.
  for (const [i, a] of pads.entries()) {
    for (const b of pads.slice(i + 1)) {
      for (const t of [0.29, 0.72, 0.38, 0.62, 0.2, 0.8, 0.48, 0.54]) {
        const x = Math.round((a[0] * (1-t) + b[0] * t) * 2) / 2;
        const z = Math.round((a[1] * (1-t) + b[1] * t) * 2) / 2;
        if (!clear(x, z, 1.9) || Math.hypot(x - 1, z + 30) < 9) continue;
        place('rock', x, z, 1.9, 2.6);
        break;
      }
    }
  }
  // Clustered groves leave a chain of clearings, a walkable river and two curved flank routes.
  for (let i = 0; i < 800; i++) {
    const cx = rng() * 276 - 138, cz = rng() * 248 - 124;
    for (let j = 0; j < 7; j++) {
      const x = Math.round((cx + rng() * 14 - 7) * 2) / 2;
      const z = Math.round((cz + rng() * 14 - 7) * 2) / 2;
      const radius = 0.48 + Math.round(rng() * 5) * 0.05;
      if (Math.hypot(x - 1, z + 30) < 10 || Math.abs(Math.abs(x - 6 * Math.sin(z / 7)) - 21) < 2.6) continue;
      if (map.frozenRiver.some(p => (x - p.x)**2 + (z - p.z)**2 < (p.radius + 0.6)**2)) continue;
      if (!clear(x, z, radius)) continue;
      if (rng() < 0.13 && clear(x, z, 1.15)) place(rng() < 0.4 ? 'ice' : 'rock', x, z, 1.15, 2.2);
      else place('tree', x, z, +radius.toFixed(2), 4 + Math.round(rng() * 39) / 10);
    }
  }
  return map;
}
