import type { IceStroke, MapSource } from '../world/mapTypes';
import { ZONE_PALETTE, type ZoneType } from '../world/mapZones';
import { autoConnectDoorways } from './editorState';

// Each 2m-grid contour starts at z and extends to the next row. Subtract
// ridgelines, then cut passages back through them. A passage reaching a
// ridge's edge opens a side entrance. Nothing can walk on top of a tunnel.
type Ridge = [west: number, east: number, ...passages: [number, number][]];
type Contour = [z: number, west: number, east: number, ...ridges: Ridge[]];
const valley: Contour[] = [
  [-124, -18, 16], [-120, -42, 24], [-116, -50, 40], [-110, -62, 64],
  [-104, -82, 76], [-98, -88, 92, [-26, -14]],
  [-90, -98, 96, [-38, -20], [32, 44]],
  [-80, -96, 102, [-44, -28], [24, 50]],
  [-74, -108, 94, [36, 54]], [-68, -114, 102],
  // The west spine: two blind turns, a smugglers' pocket, and a side exit.
  [-62, -110, 110, [-76, -44, [-62, -52]]],
  [-54, -124, 118, [-86, -40, [-66, -56]]],
  [-46, -128, 110, [-92, -34, [-82, -56]]],
  [-38, -126, 116, [-94, -36, [-68, -52]], [64, 86]],
  [-30, -134, 124, [-86, -42, [-58, -42]], [50, 96]],
  [-22, -130, 132, [-80, -36, [-58, -48]], [42, 102, [72, 86]]],
  // Two offset mouths on the east glacier meet in a high crystal nave.
  [-14, -124, 128, [-76, -42, [-62, -52]], [42, 98, [42, 84]]],
  [-6, -132, 138, [-68, -48, [-62, -54]], [34, 106, [62, 80]]],
  [2, -138, 132, [40, 100, [56, 100]]],
  [10, -134, 126, [46, 100, [54, 66]]],
  [18, -130, 130, [52, 90]], [24, -122, 134, [64, 78]],
  [30, -116, 124, [-80, -58]], [36, -124, 112, [-88, -64]],
  // A southern fork: two separate sheltered approaches to the lake.
  [42, -118, 118, [-94, -74], [12, 58, [22, 32], [42, 52]]],
  [50, -110, 112, [-94, -82], [6, 70, [18, 30], [38, 50]]],
  [58, -116, 104, [10, 66, [22, 54]]],
  [66, -102, 104, [18, 60, [30, 42]]],
  [74, -98, 96, [-46, -26], [22, 56, [34, 46]]],
  [82, -90, 88, [-40, -18]], [90, -78, 82, [-32, -20]],
  [98, -66, 72], [104, -56, 68], [112, -42, 50], [118, -24, 30],
];

function region(x: number, z: number, covered: boolean): [string, ZoneType] {
  if (covered) return [x < 0 ? 'Foxfire Delve' : z < 30 ? 'Starfall Grotto' : 'Twin Fangs', 'corridor'];
  if (z < -66) return ['The Pale Divide', 'loot_side'];
  if (x < -30) return ['The Rimewood', 'combat'];
  if (z < -16 && x < 35) return ['Court of Winter', 'boss_exit'];
  if (x > 34) return ['Eastwatch', 'loot_side'];
  if (z < 42) return ['Mirrorwater', 'open_space'];
  return z < 74 ? ['The White Hunt', 'combat'] : ['Emberfall Pines', 'start'];
}

export function carveFrostveil(map: MapSource) {
  map.rooms = [];
  for (const [i, [z, west, east, ...ridges]] of valley.entries()) {
    const south = valley[i + 1]?.[0] ?? 124;
    const band = (left: number, right: number, covered = false) => {
      // Keep the compass label local on wide traverses. These semantic
      // divisions are joined across their entire edge just like the contours.
      if (!covered && z >= -68 && z < 90) {
        for (const boundary of [-26, 28]) {
          if (left < boundary - 6 && right > boundary + 6) {
            band(left, boundary);
            band(boundary, right);
            return;
          }
        }
      }
      const [name, zoneType] = region(left <= 0 && right >= 0 ? 0 : (left + right) / 2, z, covered);
      const { defaultRole: role, color: zoneColor } = ZONE_PALETTE[zoneType];
      map.rooms.push({
        id: map.rooms.length, name, role, zoneType, zoneColor,
        gx: left / 2, gz: z / 2, gw: (right - left) / 2, gd: (south - z) / 2,
      });
    };
    let start = west;
    for (const [a, b, ...tunnels] of ridges) {
      band(start, a);
      for (const [l, r] of tunnels) band(l, r, true);
      start = b;
    }
    band(start, east);
  }
  autoConnectDoorways(map, Infinity);
}

// A broad, fast but exposed north/south route; a second ice tongue cuts west
// toward the extraction. The gaps between the two are wooded islands of cover.
export function frozenRiver(): IceStroke[] {
  const strokes: IceStroke[] = [];
  const dab = (x: number, z: number, radius: number) =>
    strokes.push({ x: +x.toFixed(1), z: +z.toFixed(1), radius: +radius.toFixed(1) });
  for (let z = -112; z <= 110; z++) {
    const x = 9 * Math.sin(z * 0.098) + 4 * Math.cos(z * 0.18) - 6;
    const radius = 3.8 + 11 * Math.exp(-((z - 6) ** 2) / 140) + 4 * Math.exp(-((z + 76) ** 2) / 60);
    dab(x, z, radius);
  }
  for (let x = -105; x <= 0; x++) dab(x, 16 + 5 * Math.sin(x / 10), 2.8 + 0.6 * Math.cos(x / 4));
  return strokes;
}
