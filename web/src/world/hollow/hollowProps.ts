import type { CompiledPillar, CompiledVisualManifest } from '../mapTypes';
import type { GeoBuilder } from './hollowGeo';
import type { WallRun } from './hollowGrid';
import { HOLLOW, mixRgb, pick, rand, rgb, shade, type RGB, type Rng } from './hollowPalette';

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

/** A blossom tree: bare dark trunk, a few faceted clouds of pink or red, petals on the ground. */
export function addTree(
  out: PropBuilders, rng: Rng,
  x: number, y: number, z: number, height: number,
  petals = true
): void {
  const trunkH = height * 0.56;
  const lean = (rng() - 0.5) * 0.5;
  out.solid.box(x, y, z, 0.62, trunkH, 0.62, C.trunk, C.trunk, { taper: 0.5, leanX: lean, leanZ: (rng() - 0.5) * 0.4, yaw: rng() * 1.5 });
  const hue = rng();
  const main = hue < 0.5 ? C.pink : hue < 0.8 ? C.rose : C.red;
  const alt = hue < 0.5 ? C.rose : hue < 0.8 ? C.pink : C.rose;
  const topY = y + trunkH + 0.75;
  const R = height * 0.26;
  out.foliage.blob(x + lean, topY, z, R * 1.15, R * 0.82, R * 1.15, main, rng, 0.2);
  const lobes = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < lobes; i++) {
    const a = rng() * Math.PI * 2;
    const d = R * (0.7 + rng() * 0.35);
    const r = R * (0.55 + rng() * 0.25);
    out.foliage.blob(x + lean + Math.cos(a) * d, topY - 0.25 + rng() * 0.7, z + Math.sin(a) * d, r, r * 0.78, r, rng() < 0.5 ? main : alt, rng, 0.22);
  }
  if (!petals) return;
  for (let i = 0; i < 14; i++) {
    const a = rng() * Math.PI * 2;
    const d = 0.6 + rng() * 2.6;
    const s = 0.1 + rng() * 0.1;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    out.foliage.floorQuad(px - s, pz - s * 0.7, px + s, pz + s * 0.7, y + 0.02, rng() < 0.5 ? main : alt);
  }
}

function addColumn(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const r = p.radius;
  const tint = 0.95 + rng() * 0.1;
  out.solid.prism(p.x, 0, p.z, r, r, 0.32, 8, shade(C.stoneDark, tint), shade(C.stoneDark, tint * 1.1), Math.PI / 8);
  const top = rng() < 0.4 ? C.moss : shade(C.stoneTop, tint);
  out.solid.prism(p.x, 0.32, p.z, r * 0.86, r * 0.8, p.height - 0.32, 8, shade(C.stone, tint), top, Math.PI / 8);
  if (p.height >= 3.0) {
    out.solid.prism(p.x, p.height, p.z, r * 0.98, r * 0.98, 0.26, 8, shade(C.stoneTop, tint), shade(C.stoneTop, tint * 1.05), Math.PI / 8);
  } else {
    // Broken: a shard still standing on the stump.
    out.solid.box(p.x + r * 0.2, p.height, p.z - r * 0.15, r * 0.7, 0.5 + rng() * 0.5, r * 0.6, shade(C.stone, tint), shade(C.stoneTop, tint), { taper: 0.5, yaw: rng() * 3 });
  }
}

function addStatue(out: PropBuilders, rng: Rng, p: CompiledPillar): void {
  const r = p.radius;
  const tint = 0.97 + rng() * 0.06;
  const stone = shade(C.stone, tint);
  out.solid.box(p.x, 0, p.z, r * 1.36, 0.9, r * 1.36, shade(C.stoneDark, tint), shade(C.stoneTop, tint));
  out.solid.box(p.x, 0.9, p.z, r * 1.1, 0.2, r * 1.1, stone, shade(C.stoneTop, tint));
  // Robed, hooded figure.
  const bodyH = p.height - 1.1 - 0.75;
  out.solid.prism(p.x, 1.1, p.z, r * 0.6, r * 0.36, bodyH, 6, stone, stone, rng() * 1);
  out.solid.blob(p.x, 1.1 + bodyH + 0.3, p.z, r * 0.42, 0.42, r * 0.42, shade(C.stoneTop, tint), rng, 0.1);
  out.solid.box(p.x, 1.1 + bodyH * 0.55, p.z, r * 1.25, 0.2, r * 0.3, stone, shade(C.stoneTop, tint), { yaw: Math.PI / 4 });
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
    const w = 0.07 * scale, h = (0.26 + rng() * 0.3) * scale;
    const cs = Math.cos(a + 1.3), sn = Math.sin(a + 1.3);
    const tipX = bx + Math.cos(a) * 0.12 * scale, tipZ = bz + Math.sin(a) * 0.12 * scale;
    // Two-sided so a blade never vanishes edge-on.
    out.foliage.tri(bx - cs * w, y, bz - sn * w, bx + cs * w, y, bz + sn * w, tipX, y + h, tipZ, tone, bx - sn, y, bz + cs);
    out.foliage.tri(bx - cs * w, y, bz - sn * w, bx + cs * w, y, bz + sn * w, tipX, y + h, tipZ, tone, bx + sn, y, bz - cs);
  }
}

function addBush(out: PropBuilders, rng: Rng, x: number, z: number): void {
  const hue = rng();
  const tone: RGB = hue < 0.55 ? C.green : hue < 0.7 ? C.deep : hue < 0.87 ? C.pink : C.red;
  const r = 0.36 + rng() * 0.16;
  out.foliage.blob(x, r * 0.7, z, r * 1.2, r * 0.9, r * 0.8, tone, rng, 0.22);
  if (rng() < 0.5) out.foliage.blob(x + (rng() - 0.5) * 0.6, r * 0.5, z + (rng() - 0.5) * 0.6, r * 0.8, r * 0.66, r * 0.7, tone, rng, 0.22);
}

/**
 * What a squad leaves where it lands: a cold fire and its bedrolls, in the squad's colours.
 * All of it lies flat, so walking over it looks right.
 */
export function buildCampDressing(manifest: CompiledVisualManifest, out: PropBuilders, rng: Rng): void {
  const ember = shade(rgb(HOLLOW.lantern), 1.9);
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
      out.solid.blob(fx + Math.cos(a) * 0.68, r * 0.5, fz + Math.sin(a) * 0.68, r * 1.3, r, r * 1.3, shade(C.stone, 0.9 + rng() * 0.25), rng, 0.2);
    }
    for (let i = 0; i < 3; i++) {
      const a = rng() * Math.PI;
      out.solid.box(fx, 0.03, fz, 0.9, 0.11, 0.13, shade(C.trunk, 0.7), shade(C.trunk, 0.55), { yaw: a });
    }
    out.glow.box(fx, 0.14, fz, 0.2, 0.05, 0.2, ember, ember, { yaw: 0.6 });

    for (let i = 0; i < 3; i++) {
      const a = Math.PI * (0.15 + i * 0.35) * side + Math.PI / 2;
      const bx = fx + Math.cos(a) * 2.1, bz = fz + Math.sin(a) * 2.1 * 0.9;
      const yaw = -a + Math.PI / 2 + (rng() - 0.5) * 0.4;
      out.solid.box(bx, 0, bz, 0.72, 0.07, 1.8, shade(cloth, 0.62), shade(cloth, 0.8), { yaw });
      // The rolled head end.
      const hx = bx + Math.sin(yaw) * 0.78, hz = bz + Math.cos(yaw) * 0.78;
      out.solid.box(hx, 0.07, hz, 0.74, 0.14, 0.3, C.cloth, C.cloth, { yaw });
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
