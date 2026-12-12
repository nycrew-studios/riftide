import { LootBuilder } from './lootPaint';
import { rgb, shade, type RGB } from './hollow/hollowPalette';

// The instance supplies the stain (rarity or active search colour). These
// linear multipliers put warm highlights and cool ink over the same stain.
const iron: RGB = [0.095, 0.145, 0.25];
const edge: RGB = [0.35, 0.49, 0.72];
const brass: RGB = [3.2, 3.0, 1.68];
const ink: RGB = [0.06, 0.052, 0.09];
const plank: RGB = [1.18, 0.94, 0.80];

/** Two batches. All lid coordinates are relative to the rear hinge, including its lining. */
export function dungeonChest() {
  const base = new LootBuilder();
  const lid = new LootBuilder();
  // Recess the lining below the rim. Leave the centre open when the lid moves.
  base.box(0, 0, 0, 1.08, 0.10, 0.63, iron, ink);
  for (const s of [-1, 1]) {
    base.box(0, 0.09, s * 0.27, 1.06, 0.31, 0.064, plank);
    base.box(s * 0.49, 0.09, 0, 0.08, 0.31, 0.48, shade(plank, 0.73));
    base.box(0, 0.39, s * 0.27, 1.09, 0.047, 0.09, iron, brass);
    base.box(s * 0.50, 0.39, 0, 0.09, 0.047, 0.45, iron, brass);
    // Separate the bands so that no strap spans the opening.
    for (const z of [-0.30, 0.30]) {
      base.box(s * 0.36, 0.04, z, 0.115, 0.398, 0.055, iron, edge);
    }
    base.box(0, 0.21, s * 0.304, 1.05, 0.022, 0.004, ink);
  }
  for (const x of [-0.36, 0.36]) {
    for (const y of [0.125, 0.33]) {
      base.quad([x-.022,y,.329],[x,y+.023,.329],[x+.022,y,.329],[x,y-.023,.329],brass,0,0,0);
    }
  }
  base.box(0, 0.21, 0.323, 0.19, 0.23, 0.06, brass, brass, { taper: 0.82 });
  base.box(0, 0.26, 0.356, 0.05, 0.10, 0.012, ink);

  // A segmented barrel top. Bands follow the silhouette instead of cutting
  // through the planks. End caps are visible from the side and on opening.
  const arch = [[-0.02, 0], [-0.02, 0.08], [0.072, 0.194], [0.174, 0.24],
    [0.426, 0.24], [0.528, 0.194], [0.62, 0.08], [0.62, 0]];
  const point = (x: number, i: number, lift = 0) => {
    const [z, y] = arch[i];
    return [x, y + lift, z + lift * (z - 0.3) * 2];
  };
  const tones = [0.46, 0.91, 0.68, 1.18, 0.84, 1.04, 0.56];
  for (let i = 0; i < arch.length - 1; i++) {
    const strip = (x: number, w: number, lift: number, c: RGB) =>
      lid.quad(point(x, i, lift), point(x + w, i, lift), point(x + w, i + 1, lift),
        point(x, i + 1, lift), c, x, 0.06, 0.3);
    strip(-0.54, 1.08, 0, shade(plank, tones[i]));
    for (const s of [-1, 1]) {
      const x = 0.36 * s;
      strip(x - 0.06, 0.12, 0.008, iron);
      strip(x - 0.038, 0.076, 0.012, i === 3 ? edge : shade(edge, 0.63));
      const [ax, ay, az] = point(0.54 * s, i);
      const [bx, by, bz] = point(0.54 * s, i + 1);
      lid.tri(ax, ay, az, bx, by, bz, ax, 0, 0.30, iron, 0, 0.05, 0.3);
    }
  }
  lid.quad(point(-0.54, 0), point(0.54, 0), point(0.54, 7), point(-0.54, 7), ink, 0, 0.1, 0.3);
  // Lined inner panel with a brass lip, visible when open.
  for (const s of [-1,1]) {
    const x = s * 0.43;
    lid.quad([x-.02,-.004,.055],[x+.02,-.004,.055],[x+.02,-.004,.545],[x-.02,-.004,.545],edge,0,0.1,0.3);
    const z = 0.3 + s * 0.25;
    lid.quad([-.45,-.006,z-.012],[.45,-.006,z-.012],[.45,-.006,z+.012],[-.45,-.006,z+.012],brass,0,0.1,0.3);
  }
  lid.quad([-.41,-.003,.066],[.41,-.003,.066],[.41,-.003,.534],[-.41,-.003,.534],shade(plank,0.44),0,0.1,0.3);
  // The lozenge echoes the painted brass trim on the pillars.
  for (const [y, size, color] of [[0.241, 0.174, iron], [0.244, 0.121, brass], [0.248, 0.053, ink]] as const) {
    lid.quad([-size, y, 0.3], [0, y, 0.3 - size], [size, y, 0.3], [0, y, 0.3 + size], color, 0, 0, 0.3);
  }
  for (const x of [-0.36, 0.36]) {
    for (const z of [0.21, 0.39]) lid.floorQuad(x - 0.022, z - 0.022, x + 0.022, z + 0.022, 0.255, brass);
  }
  return { base: base.build(), lid: lid.build() };
}

/** A folded hide pouch. Local y=0 is the floor, inside the existing pickup ring. */
export function lootSatchel() {
  const bag = new LootBuilder(true);
  const leather = rgb('#a34b2d'), flap = rgb('#d38442'), seam = rgb('#42242a');
  const rim = rgb('#ffbd68'), buckle = rgb('#ffde85');
  bag.box(0, 0, 0, 0.46, 0.10, 0.30, seam, leather, { taper: 1.13 });
  bag.box(0, 0.09, 0, 0.52, 0.22, 0.34, leather, seam, { taper: 0.82 });
  bag.box(0, 0.24, 0.022, 0.48, 0.116, 0.33, seam, rim, { taper: 0.86, leanZ: -0.022 });
  bag.box(0, 0.175, 0.18, 0.385, 0.16, 0.05, flap, rim, { taper: 1.13, leanZ: -0.023 });
  bag.box(0, 0.344, 0, 0.106, 0.032, 0.334, seam, seam);
  bag.box(0, 0.11, 0.209, 0.10, 0.231, 0.034, seam, seam, { leanZ: -0.02 });
  bag.box(0, 0.173, 0.221, 0.158, 0.1, 0.027, buckle, rim);
  bag.box(0, 0.20, 0.238, 0.074, 0.045, 0.012, seam);
  return bag.build();
}
