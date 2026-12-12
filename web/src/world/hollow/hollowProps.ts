import type { CompiledPillar, CompiledVisualManifest } from '../mapTypes';
import type { GeoBuilder } from './hollowGeo';
import type { WallRun } from './hollowGrid';
import { HOLLOW, makeRng, mixRgb, pick, rand, rgb, shade, type RGB, type Rng } from './hollowPalette';

const C = {
  stone: rgb(HOLLOW.wallSide),
  stoneTop: rgb(HOLLOW.wallTop),
  stoneDark: rgb(HOLLOW.wallDark),
  moss: rgb(HOLLOW.moss),
  trunk: rgb(HOLLOW.trunk),
  pink: rgb(HOLLOW.foliagePink),
  rose: rgb(HOLLOW.foliageRose),
  red: rgb(HOLLOW.foliageRed),
  green: rgb(HOLLOW.foliageGreen),
  deep: rgb(HOLLOW.foliageDeep),
  grass: rgb(HOLLOW.grass),
  cap: rgb(HOLLOW.mushroomCap),
  stem: rgb(HOLLOW.mushroomStem),
  cloth: rgb(HOLLOW.cloth),
  pot: rgb(HOLLOW.pot),
  potDark: rgb(HOLLOW.potDark),
  iron: rgb(HOLLOW.iron),
  bronze: rgb(HOLLOW.bronze),
  patina: mixRgb(rgb(HOLLOW.iron), rgb(HOLLOW.bronze), 0.27),
  wood: rgb(HOLLOW.wood),
  woodDark: rgb(HOLLOW.woodDark),
  water: rgb(HOLLOW.waterShallow),
  lantern: shade(rgb(HOLLOW.lantern), 2.6),
};

export interface PropBuilders {
  solid: GeoBuilder;
  foliage: GeoBuilder;
  glow: GeoBuilder;
}

/** A low, spreading crown with a dark fork below each shelf of blossom. */
export function addTree(
  out: PropBuilders, rng: Rng,
  x: number, y: number, z: number, height: number,
  petals = true
): void {
  const trunkH = height * 0.56;
  const lean = (rng() - 0.5) * 0.5;
  const drift = (rng() - 0.5) * 0.4;
  const yaw = rng() * 1.5;
  const tx = x + lean * Math.cos(yaw) + drift * Math.sin(yaw);
  const tz = z - lean * Math.sin(yaw) + drift * Math.cos(yaw);
  out.solid.box(x, y, z, 0.62, trunkH, 0.62, C.trunk, C.trunk, { taper: 0.52, leanX: lean, leanZ: drift, yaw });
  // A separate stream keeps additions to one tree from moving the rest of the garden.
  const detail = makeRng(`blossom:${x}:${z}`);
  for (let i = 0; i < 3; i++) {
    const a = yaw + i * 2 * Math.PI / 3;
    out.solid.box(x + Math.cos(a) * 0.39, y, z + Math.sin(a) * 0.39, 0.32, 0.47, 0.24,
      shade(C.trunk, 0.8), C.trunk, { yaw: -a, leanX: -0.25, taper: 0.38 });
  }
  const hue = rng();
  const main = hue < 0.5 ? C.pink : hue < 0.8 ? C.rose : C.red;
  const alt = hue < 0.5 ? C.rose : hue < 0.8 ? C.pink : C.rose;
  const topY = y + trunkH + 0.75;
  const R = height * 0.26;
  const light = mixRgb(main, C.cloth, 0.28);
  out.foliage.blob(tx, topY, tz, R * 1.06, R * 0.77, R, main, rng, 0.2);
  out.foliage.blob(tx - R * 0.24, topY + R * 0.47, tz, R * 0.69, R * 0.34, R * 0.66, light, detail, 0.22);
  const lobes = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < lobes; i++) {
    const a = yaw + i * 2 * Math.PI / lobes + (rng() - 0.5) * 0.65;
    const d = R * (0.74 + rng() * 0.3);
    const r = R * (0.55 + rng() * 0.25);
    const bx = tx + Math.cos(a) * d, bz = tz + Math.sin(a) * d;
    const by = topY - R * (0.14 + rng() * 0.36);
    const tone = rng() < 0.5 ? main : alt;
    const joint = 0.52 + i * 0.07;
    const jx = x + (tx - x) * joint, jz = z + (tz - z) * joint;
    // End solid wood just inside the crown. Only leaves overhang the walking lane.
    const reach = Math.min(1, 1.02 / Math.hypot(bx - x, bz - z));
    out.solid.box(jx, y + trunkH * joint, jz, 0.24, by - y - trunkH * joint, 0.23, C.trunk, C.trunk,
      { leanX: x + (bx - x) * reach - jx, leanZ: z + (bz - z) * reach - jz, taper: 0.46 });
    out.foliage.blob(bx, by, bz, r, r * 0.61, r, tone, rng, 0.22);
    // Smaller tufts catch the light on the leading edge.
    out.foliage.blob(bx - r * 0.32, by + r * 0.29, bz + r * 0.38,
      r * 0.55, r * 0.35, r * 0.48, mixRgb(tone, light, 0.65), detail, 0.25);
  }
  if (!petals) return;
  for (let i = 0; i < 14; i++) {
    const a = rng() * Math.PI * 2;
    const d = 0.6 + rng() * 2.6;
    const s = 0.1 + rng() * 0.1;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    const dx = Math.cos(a) * s, dz = Math.sin(a) * s, py = y + 0.025;
    out.foliage.quad([px - dx, py, pz - dz], [px - dz * 0.55, py, pz + dx * 0.55],
      [px + dx, py, pz + dz], [px + dz * 0.55, py, pz - dx * 0.55], rng() < 0.5 ? light : alt, px, y - 1, pz);
  }
}

function addColumn(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const { x, z, radius: r, height: h } = p;
  const tint = 0.95 + rng() * 0.1;
  const stone = shade(C.stone, tint);
  const rim = shade(C.stoneTop, tint);
  const ring = (y: number, height: number, base: number, end: number, side: RGB, lid: RGB) =>
    out.solid.prism(x, y, z, r * base, r * end, height, 8, side, lid, Math.PI / 8);
  ring(0, 0.32, 1, 1, C.stoneDark, stone);
  ring(0.32, 0.18, 1, 0.87, stone, rim);
  ring(0.5, 0.14, 0.88, 0.88, C.patina, C.bronze);
  const top = rng() < 0.4 ? C.moss : shade(C.stoneTop, tint);
  ring(0.64, h - 0.64, 0.8, 0.8, stone, top);
  // A recessed lancet on each face, with one pale lip catching the light.
  for (let i = 0; i < 8; i++) {
    const cs = Math.cos(i * Math.PI / 4), sn = Math.sin(i * Math.PI / 4);
    const at = (u: number, y: number) => [x + r * (0.743 * cs - u * sn), y, z + r * (0.743 * sn + u * cs)];
    const peak = at(0, h - 0.4), foot = at(0, 0.75);
    const right = at(0.15, h - 0.62), bottom = at(0.15, 0.88);
    out.solid.quad(peak, right, bottom, foot, shade(stone, 0.74), x, h / 2, z);
    out.solid.quad(peak, at(-0.15, h - 0.62), at(-0.15, 0.88), foot, shade(stone, 0.53), x, h / 2, z);
    out.solid.quad(right, at(0.19, h - 0.6), at(0.19, 0.86), bottom, rim, x, h / 2, z);
  }
  ring(h - 0.35, 0.15, 0.84, 0.86, C.patina, C.bronze);
  if (h >= 3.0) {
    ring(h - 0.2, 0.2, 0.8, 0.97, C.stoneDark, rim);
    ring(h, 0.15, 0.98, 0.98, stone, rim);
    ring(h + 0.15, 0.11, 0.98, 0.87, rim, rim);
    ring(h + 0.26, 0.04, 0.69, 0.65, C.patina, C.patina);
    ring(h + 0.3, 0.05, 0.57, 0.51, C.bronze, stone);
    out.solid.prism(x, h + 0.35, z, r * 0.34, 0, 0.09, 4, C.bronze);
  } else {
    // Broken: a shard still standing on the stump.
    out.solid.box(p.x + r * 0.2, p.height, p.z - r * 0.15, r * 0.7, 0.5 + rng() * 0.5, r * 0.6, shade(C.stone, tint), shade(C.stoneTop, tint), { taper: 0.5, yaw: rng() * 3 });
    out.solid.box(x - r * 0.29, h, z + r * 0.18, r * 0.46, 0.29, r * 0.39, C.stoneDark, rim,
      { taper: 0.62, yaw: -0.42, leanX: 0.11 });
  }
}

function addStatue(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const r = p.radius;
  const tint = 0.97 + rng() * 0.06;
  const stone = shade(C.stone, tint);
  const { x, z } = p;
  const rim = shade(C.stoneTop, tint);
  out.solid.box(x, 0, z, r * 1.4, 0.21, r * 1.4, C.stoneDark, stone, { taper: 0.89 });
  out.solid.box(x, 0.21, z, r * 1.19, 0.56, r * 1.19, stone, rim, { taper: 0.91 });
  out.solid.box(x, 0.77, z, r * 1.24, 0.13, r * 1.24, C.patina, C.bronze);
  out.solid.box(x, 0.9, z, r * 1.38, 0.2, r * 1.38, stone, rim, { taper: 0.89 });
  // Robed, hooded figure.
  const bodyH = p.height - 1.1 - 0.75;
  out.solid.prism(p.x, 1.1, p.z, r * 0.6, r * 0.36, bodyH, 6, stone, stone, rng() * 1);
  out.solid.blob(p.x, 1.1 + bodyH + 0.3, p.z, r * 0.42, 0.42, r * 0.42, shade(C.stoneTop, tint), rng, 0.1);
  const neck = 1.1 + bodyH;
  out.solid.prism(x, neck - 0.33, z, r * 0.64, r * 0.46, 0.26, 8, stone, rim);
  out.solid.prism(x, neck - 0.11, z, r * 0.52, r * 0.43, 0.14, 8, C.patina, C.bronze);
  // Shadow inside the hood, gathered sleeves and a bronze clasp.
  out.solid.box(x, neck + 0.07, z + r * 0.32, r * 0.41, 0.42, r * 0.27, C.iron, C.stoneDark, { taper: 0.67 });
  for (const side of [-1, 1]) {
    out.solid.box(x + side * r * 0.23, neck - 0.76, z + r * 0.42, r * 0.37, 0.53, r * 0.38,
      stone, rim, { leanX: side * r * 0.23, leanZ: -r * 0.31, taper: 0.92 });
    out.solid.box(x + side * r * 0.27, 1.1, z + r * 0.37, r * 0.19, bodyH - 0.72, r * 0.3,
      C.stoneDark, stone, { leanX: -side * r * 0.14, taper: 0.54 });
  }
  out.solid.prism(x, neck - 0.7, z + r * 0.56, r * 0.19, 0, 0.32, 5, C.bronze);
  if (rng() < 0.6) out.foliage.blob(p.x - r * 0.4, 0.95, p.z + r * 0.5, 0.3, 0.16, 0.3, C.moss, rng, 0.2);
}

function addGrave(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const tint = 0.94 + rng() * 0.12;
  const yaw = (rng() - 0.5) * 0.35;
  const stone = shade(C.stone, tint);
  out.solid.box(p.x, 0, p.z, 0.86, 0.14, 0.56, shade(C.stoneDark, tint), shade(C.stoneDark, tint * 1.1), { yaw });
  if (rng() < 0.35) {
    // A cross.
    out.solid.box(p.x, 0.14, p.z, 0.22, p.height, 0.2, stone, shade(C.stoneTop, tint), { yaw, leanX: (rng() - 0.5) * 0.12 });
    out.solid.box(p.x, 0.14 + p.height * 0.58, p.z, 0.7, 0.2, 0.2, stone, shade(C.stoneTop, tint), { yaw });
  } else {
    const lean = (rng() - 0.5) * 0.16;
    out.solid.box(p.x, 0.14, p.z, 0.72, p.height * 0.78, 0.22, stone, stone, { yaw, leanZ: lean });
    out.solid.box(p.x, 0.14 + p.height * 0.78, p.z + lean, 0.5, p.height * 0.2, 0.22, stone, rng() < 0.4 ? C.moss : shade(C.stoneTop, tint), { yaw });
  }
}

function addLamp(out: PropBuilders, p: CompiledPillar): void {
  out.solid.box(p.x, 0, p.z, 0.56, 0.3, 0.56, C.stoneDark, C.stoneTop);
  out.solid.prism(p.x, 0.3, p.z, 0.13, 0.09, p.height - 0.95, 6, C.iron, C.iron);
  out.solid.box(p.x, p.height - 0.68, p.z, 0.46, 0.06, 0.46, C.iron, C.iron);
  out.glow.box(p.x, p.height - 0.62, p.z, 0.34, 0.42, 0.34, C.lantern, C.lantern);
  out.solid.prism(p.x, p.height - 0.2, p.z, 0.4, 0, 0.34, 4, C.iron, C.iron, Math.PI / 4);
}

function addUrn(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const r = p.radius, h = p.height;
  const tone = shade(C.pot, 0.92 + rng() * 0.16);
  out.solid.prism(p.x, 0, p.z, r * 0.56, r * 0.98, h * 0.45, 8, tone, tone);
  out.solid.prism(p.x, h * 0.45, p.z, r * 0.98, r * 0.6, h * 0.33, 8, shade(tone, 1.06), tone);
  out.solid.prism(p.x, h * 0.78, p.z, r * 0.46, r * 0.62, h * 0.22, 8, C.potDark, shade(C.potDark, 0.6));
}

function addFountain(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const r = p.radius;
  out.solid.prism(p.x, 0, p.z, r, r * 0.96, 0.62, 10, C.stone, C.stoneTop);
  out.solid.prism(p.x, 0.5, p.z, r * 0.8, r * 0.8, 0.13, 10, C.water, shade(C.water, 1.1));
  out.solid.prism(p.x, 0.5, p.z, r * 0.2, r * 0.16, p.height - 0.5, 6, C.stone, C.stoneTop);
  out.solid.prism(p.x, p.height - 0.2, p.z, r * 0.22, r * 0.46, 0.26, 8, C.stoneTop, shade(C.water, 1.05));
  out.foliage.blob(p.x + r * 0.55, 0.66, p.z - r * 0.6, 0.34, 0.14, 0.3, C.moss, rng, 0.2);
}

/** The collidable props. Each stays inside its pillar's radius at ground level. */
export function buildPillarProps(manifest: CompiledVisualManifest, out: PropBuilders, rng: Rng): void {
  for (const p of manifest.pillars) {
    switch (p.kind) {
      case 'tree': addTree(out, rng, p.x, 0, p.z, p.height); break;
      case 'statue': addStatue(out, rng, p); break;
      case 'grave': addGrave(out, rng, p); break;
      case 'lamp': addLamp(out, p); break;
      case 'urn': addUrn(out, rng, p); break;
      case 'fountain': addFountain(out, rng, p); break;
      default: addColumn(out, rng, p);
    }
  }
}

function addPots(out: PropBuilders, rng: Rng, x: number, z: number): void {
  const n = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const px = x + (rng() - 0.5) * 0.5, pz = z + (rng() - 0.5) * 0.5;
    const r = 0.15 + rng() * 0.07, h = 0.34 + rng() * 0.2;
    const tone = shade(rng() < 0.7 ? C.pot : C.potDark, 0.9 + rng() * 0.2);
    out.solid.prism(px, 0, pz, r * 0.7, r * 1.1, h * 0.6, 6, tone, tone);
    out.solid.prism(px, h * 0.6, pz, r * 1.1, r * 0.6, h * 0.4, 6, tone, shade(C.potDark, 0.5));
  }
}

/** A clump of red caps. `geo` is the solid mesh at a wall's foot, the walk-through one out on the floor. */
function addMushrooms(geo: GeoBuilder, rng: Rng, x: number, z: number): void {
  const n = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const px = x + (rng() - 0.5) * 0.5, pz = z + (rng() - 0.5) * 0.5;
    const h = 0.14 + rng() * 0.2, r = 0.09 + rng() * 0.1;
    geo.prism(px, 0, pz, r * 0.4, r * 0.32, h, 5, C.stem, C.stem);
    geo.prism(px, h, pz, r * 1.25, r * 0.2, r * 0.9, 6, shade(C.cap, 0.92 + rng() * 0.16), C.stem);
  }
}

/** A tuft of grass: a few upright blades. Walked through, never collided with. */
export function addGrass(out: PropBuilders, rng: Rng, x: number, y: number, z: number, scale = 1): void {
  const blades = 3 + Math.floor(rng() * 4);
  const tone = shade(mixRgb(C.grass, C.green, rng()), 0.92 + rng() * 0.2);
  for (let i = 0; i < blades; i++) {
    const a = rng() * Math.PI * 2;
    const bx = x + Math.cos(a) * 0.14 * scale, bz = z + Math.sin(a) * 0.14 * scale;
    const w = 0.1 * scale, h = (0.23 + rng() * 0.3) * scale;
    const cs = Math.cos(a), sn = Math.sin(a);
    const tipX = bx + cs * 0.23 * scale, tipZ = bz + sn * 0.23 * scale;
    // The material is double-sided. Use both triangles for the fold along the blade.
    const rx = bx + cs * w * 0.66, rz = bz + sn * w * 0.66;
    out.foliage.tri(bx - sn * w, y, bz + cs * w, rx, y, rz, tipX, y + h, tipZ, shade(tone, 0.68), bx, y - 1, bz);
    out.foliage.tri(rx, y, rz, bx + sn * w, y, bz - cs * w, tipX, y + h, tipZ, shade(tone, 1.14), bx, y - 1, bz);
  }
}

function addBush(out: PropBuilders, rng: Rng, x: number, z: number): void {
  const hue = rng();
  const tone: RGB = hue < 0.55 ? C.green : hue < 0.7 ? C.deep : hue < 0.87 ? C.pink : C.red;
  const r = 0.36 + rng() * 0.16;
  out.foliage.blob(x, r * 0.7, z, r * 1.2, r * 0.9, r * 0.8, tone, rng, 0.22);
  if (rng() < 0.5) out.foliage.blob(x + (rng() - 0.5) * 0.6, r * 0.5, z + (rng() - 0.5) * 0.6, r * 0.8, r * 0.66, r * 0.7, tone, rng, 0.22);
}

/** Rolled linen, a folded blanket and the squad's stripe on a dark canvas backing. */
function addBedroll(geo: GeoBuilder, x: number, z: number, yaw: number, cloth: RGB): void {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const at = (u: number, v: number, y: number): number[] => [x + u * cs + v * sn, y, z - u * sn + v * cs];
  const band = (v: number, width: number, color: RGB) => {
    geo.quad(at(-0.34, v, 0.137), at(0.34, v, 0.137), at(0.34, v + width, 0.137),
      at(-0.34, v + width, 0.137), color, x, 0, z);
  };
  const rim = mixRgb(C.iron, cloth, 0.1);
  geo.box(x, 0, z, 0.81, 0.065, 1.84, C.woodDark, rim, { yaw });
  geo.box(x - sn * 0.1, 0.064, z - cs * 0.1, 0.74, 0.065, 1.49, shade(cloth, 0.44), shade(cloth, 0.77), { yaw, taper: 0.94 });
  band(-0.71, 0.11, rim);
  band(-0.55, 0.07, C.cloth);
  band(0.35, 0.21, shade(cloth, 0.49));
  const [hx, , hz] = at(0, 0.73, 0);
  geo.box(hx, 0.065, hz, 0.76, 0.19, 0.38, shade(C.cloth, 0.68), C.cloth, { yaw, taper: 0.82 });
  for (const side of [-1, 1]) {
    const [sx, , sz] = at(side * 0.21, 0.73, 0);
    geo.box(sx, 0.06, sz, 0.078, 0.205, 0.39, C.woodDark, C.wood, { yaw, taper: 0.84 });
  }
}

/** Low, asymmetric tongues on the existing ember mesh. They stay within the ash ring. */
function addCampFire(geo: GeoBuilder, x: number, z: number): void {
  const edge = rgb('#fc681d');
  const heart = shade(rgb('#ffcd54'), 2.3);
  for (const [dx, dz, width, height, lean] of [
    [-0.17, -0.04, 0.39, 0.55, -0.07],
    [0.07, -0.08, 0.48, 0.8, 0.16],
    [0.21, 0.08, 0.28, 0.41, 0.09],
  ]) {
    const cx = x + dx, cz = z + dz;
    geo.box(cx, 0.1, cz, width, height, width * 0.82, edge, edge, { taper: 0, leanX: lean, leanZ: -0.14, yaw: dx * 2 });
    geo.box(cx, 0.12, cz + 0.11, width * 0.73, height * 0.72, width * 0.65, heart, heart, { taper: 0, leanX: lean, leanZ: -0.1 });
  }
}

/** Low camp dressing in the squad's colours. All placements are walkable. */
export function buildCampDressing(manifest: CompiledVisualManifest, out: PropBuilders, rng: Rng): void {
  const ash = rgb('#3d3f42');
  for (const squad of manifest.squadLandings ?? []) {
    const room = manifest.rooms.find((r) => r.id === squad.roomId);
    if (!room) continue;
    const cloth = rgb(squad.color);
    const cx = (room.minX + room.maxX) / 2, cz = (room.minZ + room.maxZ) / 2;
    // To one side of where the squad stands, toward whichever end wall is further from the seats.
    const side = rng() < 0.5 ? -1 : 1;
    const fx = cx + side * (room.maxX - room.minX) * 0.28;
    const fz = cz - (room.maxZ - room.minZ) * 0.14;

    out.solid.prism(fx, 0, fz, 0.62, 0.62, 0.03, 9, ash, ash);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng() * 0.3;
      const r = 0.1 + rng() * 0.05;
      out.solid.blob(fx + Math.cos(a) * 0.68, r * 0.55, fz + Math.sin(a) * 0.68, r * 1.75, r * 1.3, r * 1.75, shade(C.stone, 0.86 + rng() * 0.25), rng, 0.2);
    }
    for (let i = 0; i < 3; i++) {
      const a = rng() * Math.PI;
      out.solid.box(fx, 0.035 + i * 0.045, fz, 1.04, 0.14, 0.19, C.woodDark, shade(C.wood, 0.75), { yaw: a });
    }
    addCampFire(out.glow, fx, fz);

    for (let i = 0; i < 3; i++) {
      const a = Math.PI * (0.15 + i * 0.35) * side + Math.PI / 2;
      const bx = fx + Math.cos(a) * 2.1, bz = fz + Math.sin(a) * 2.1 * 0.9;
      const yaw = -a + Math.PI / 2 + (rng() - 0.5) * 0.4;
      addBedroll(out.solid, bx, bz, yaw, cloth);
    }
  }
}

interface Keepout {
  x: number;
  z: number;
  r: number;
}

function keepouts(manifest: CompiledVisualManifest): Keepout[] {
  const out: Keepout[] = [];
  for (const c of manifest.chests) out.push({ x: c.x, z: c.z, r: 1.3 });
  for (const s of manifest.seams) out.push({ x: s.x, z: s.z, r: 2.2 });
  for (const b of manifest.braziers) out.push({ x: b.x, z: b.z, r: 0.9 });
  for (const p of manifest.pillars) out.push({ x: p.x, z: p.z, r: p.radius + 0.5 });
  return out;
}

function blocked(k: readonly Keepout[], x: number, z: number): boolean {
  for (const o of k) {
    if (Math.hypot(o.x - x, o.z - z) < o.r) return true;
  }
  return false;
}

/**
 * Dressing against the inside of the tall walls: bushes, pots, mushrooms.
 * Everything sits at the wall's foot, where an actor only reaches by pressing against the wall.
 */
export function buildWallDressing(
  manifest: CompiledVisualManifest, runs: readonly WallRun[], out: PropBuilders, rng: Rng
): void {
  const k = keepouts(manifest);
  for (const run of runs) {
    if (run.style !== 'tall') continue;
    const L = run.horizontal ? run.bx - run.ax : run.bz - run.az;
    for (let s = 1.2; s < L - 1.2; s += 1.6 + rng() * 1.4) {
      if (rng() < 0.4) continue;
      const inset = run.roomOnPositiveSide ? 0.66 : -0.66;
      const x = run.horizontal ? run.ax + s : run.ax + inset;
      const z = run.horizontal ? run.az + inset : run.az + s;
      if (blocked(k, x, z)) continue;
      const roll = rng();
      if (roll < 0.42) addBush(out, rng, x, z);
      else if (roll < 0.62) addPots(out, rng, x, z);
      else if (roll < 0.8) addMushrooms(out.solid, rng, x, z);
      else addGrass(out, rng, x, 0, z, 1.5);
    }
  }
}

/** Grass, flowers and the odd mushroom scattered over open floor. All of it is walked through. */
export function buildFloorDressing(manifest: CompiledVisualManifest, out: PropBuilders, rng: Rng): void {
  const k = keepouts(manifest);
  const density: Record<string, number> = { yard: 0.085, pocket: 0.09, node: 0.07, camp: 0.05, court: 0.02, causeway: 0.03 };
  for (const r of manifest.rooms) {
    const d = density[r.tag ?? 'yard'] ?? 0;
    if (d <= 0) continue;
    const n = Math.round((r.maxX - r.minX) * (r.maxZ - r.minZ) * d);
    for (let i = 0; i < n; i++) {
      const x = rand(rng, r.minX + 0.9, r.maxX - 0.9);
      const z = rand(rng, r.minZ + 0.9, r.maxZ - 0.9);
      if (blocked(k, x, z)) continue;
      const roll = rng();
      if (roll < 0.74) {
        addGrass(out, rng, x, 0, z, 0.9 + rng() * 0.5);
        if (rng() < 0.3) addGrass(out, rng, x + 0.3, 0, z + 0.2, 0.8);
      } else if (roll < 0.9) {
        // A few low flowers.
        const tone = pick(rng, [C.pink, C.rose, C.red, C.stem]);
        for (let f = 0; f < 3; f++) {
          const fx = x + (rng() - 0.5) * 0.5, fz = z + (rng() - 0.5) * 0.5;
          out.foliage.blob(fx, 0.12, fz, 0.07, 0.06, 0.07, tone, rng, 0.1);
        }
        addGrass(out, rng, x, 0, z, 0.7);
      } else {
        addMushrooms(out.foliage, rng, x, z);
      }
    }
  }
}
