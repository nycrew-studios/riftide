import type { CompiledPillar, CompiledVisualManifest } from './mapTypes';
import type { GeoBuilder } from './hollow/hollowGeo';
import { makeRng, shade, type RGB, type Rng } from './hollow/hollowPalette';
import { lantern, paint as c, rim, spar, tau } from './frontierCraft';

function fronds(g: GeoBuilder, x: number, y: number, z: number, span: number, rand: Rng) {
  for (let i = 0; i < (span < 1 ? 5 : 11); i++) {
    const a = i * 2.4,
      radius = span * (0.74 + rand() * 0.34);
    const lift = (0.28 + rand() * 0.36) * span,
      bend = i % 3 === 0 ? 0.28 : 0;
    const color = i % 2 ? c.leaf : c.frond;
    const section = (t: number, side: number) => {
      const w = Math.sin(Math.PI * t) * radius * 0.14 * side;
      const rise = Math.sin(t * 2.8) * lift - t * t * span * bend - Math.abs(w) * 0.58;
      return [
        x + Math.cos(a) * radius * t - Math.sin(a) * w,
        y + rise,
        z + Math.sin(a) * radius * t + Math.cos(a) * w,
      ];
    };
    for (const s of [-1, 1])
      for (let j = 0; j < 3; j++) {
        const t = j / 3,
          v = t + 1 / 3;
        g.quad(
          section(t, 0),
          section(v, 0),
          section(v, s),
          section(t, s),
          shade(color, s > 0 ? 1.16 : 0.88),
          x,
          y - 3 * span,
          z
        );
      }
  }
}

export function palm(g: GeoBuilder, p: CompiledPillar, rand: Rng) {
  const { x, z, radius: r, height: h } = p;
  g.prism(x, 0, z, r, r * 0.92, 0.72, 10, c.plaster, c.oak);
  rim(g, x, 0.68, z, r * 0.98, 0.21, 0.24, c.sea, 10);
  for (let i = 0; i < 7; i++) {
    g.prism(
      x,
      0.72 + (i * (h - 0.72)) / 7,
      z,
      r * (0.23 - i * 0.014),
      r * (0.26 - i * 0.014),
      (h - 0.72) / 7,
      7,
      i % 2 ? c.oak : c.planks
    );
  }
  fronds(g, x, h, z, r * 1.65, rand);
  for (let i = 0; i < 5; i++) {
    const a = (i * tau) / 5;
    fronds(g, x + Math.cos(a) * 0.62 * r, 0.76, z + Math.sin(a) * 0.62 * r, 0.66, rand);
  }
}

export function stall(g: GeoBuilder, lit: GeoBuilder, p: CompiledPillar, rand: Rng) {
  const { x, z, radius: r, height: h } = p;
  const dye = x > 0 ? c.wine : c.sea;
  const half = 0.7 * r;
  g.box(x, 0, z, 2 * half, h * 0.36, 1.28 * r, c.oak, c.planks);
  for (const side of [-1, 1]) {
    g.box(x, 0.25, z + side * r * 0.65, half * 1.96, h * 0.23, 0.06, dye);
    for (const t of [-1, 1]) {
      g.box(x + half * t, 0, z + half * side, 0.14, h, 0.14, c.oak, c.gold);
      g.prism(x + half * t, h, z + half * side, 0.14, 0, 0.29, 6, c.gold);
    }
    for (let i = 0; i < 3; i++) {
      const px = x + (i - 1) * r * 0.46,
        pz = z + side * r * 0.31;
      g.prism(px, h * 0.36, pz, r * 0.16, r * 0.225, 0.19, 8, c.planks, c.oak);
      g.prism(
        px,
        h * 0.36 + 0.18,
        pz,
        r * 0.2,
        r * 0.05,
        r * (0.12 + 0.1 * rand()),
        7,
        [c.saffron, c.frond, c.petal][i]
      );
    }
  }
  // The fabric drops between two raised seams. Each end has a separate scalloped valance.
  const point = (i: number, j: number) => {
    const u = (i - 4) / 4,
      v = (j - 3) / 3;
    return [x + u * r * 0.91, h * (0.91 - 0.16 * v * v + 0.035 * Math.abs(u)), z + v * r * 0.93];
  };
  for (let i = 0; i < 8; i++) {
    const cloth = i % 2 ? dye : c.canvas;
    for (let j = 0; j < 6; j++) {
      g.quad(point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1), cloth, x, 0, z);
    }
    for (const j of [0, 6]) {
      const [px, py, pz] = point(i + 0.5, j);
      g.box(px, py - 0.32, pz, r * 0.16, 0.34, 0.08, cloth, cloth, { taper: 1.42 });
      g.prism(px, py - 0.42, pz, 0.027, 0.064, 0.12, 5, c.gold);
    }
  }
  // Weave the border into the same faceted surface as the cloth.
  const thread = (u: number, v: number) => {
    const [px, py, pz] = point(u, v);
    return [px, py + 0.032, pz];
  };
  for (let i = 0; i < 8; i++) {
    for (const row of [0.32, 5.46]) {
      g.quad(
        thread(i, row),
        thread(i + 1, row),
        thread(i + 1, row + 0.22),
        thread(i, row + 0.22),
        c.gold,
        x,
        0,
        z
      );
    }
    const u = i + 0.5;
    g.quad(
      thread(u - 0.41, 3),
      thread(u, 2.24),
      thread(u + 0.41, 3),
      thread(u, 3.76),
      i % 2 ? c.gold : dye,
      x,
      0,
      z
    );
  }

  lantern(g, lit, x + half, h * 0.62, z + half, 0.56);
}

// A pointed clerestory rises directly from the wall above a merchant's awning.
// Its stepped stone returns stay within the wall cap, clear of the street.
function arcade(g: GeoBuilder, lit: GeoBuilder, x: number, z: number, dye: RGB) {
  const profile = [
    [1, 0],
    [1, 0.4],
    [0.88, 0.68],
    [0.58, 0.86],
    [0, 1],
  ];
  const sill = 3.36;
  g.box(x, sill, z, 5.1, 0.29, 0.98, c.brass, c.canvas);
  for (const s of [-1, 1]) {
    const point = (k: number, inset: number, depth: number) => [
      x + s * profile[k][0] * (2.4 - inset),
      sill + profile[k][1] * (3.15 - inset),
      z + depth,
    ];
    for (let k = 0; k < profile.length - 1; k++) {
      const a = point(k, 0, 0.43),
        b = point(k + 1, 0, 0.43);
      g.quad(a, b, point(k + 1, 0, -0.39), point(k, 0, -0.39), c.plaster, x, sill, z);
      g.quad(a, b, point(k + 1, 0.37, 0.43), point(k, 0.37, 0.43), k % 2 ? c.canvas : c.gold, x, sill, z);
      g.quad(
        point(k, 0.37, 0.43),
        point(k + 1, 0.37, 0.43),
        point(k + 1, 0.57, 0.24),
        point(k, 0.57, 0.24),
        dye,
        x,
        sill,
        z
      );
      // Close the recess on both sides for the rotating camera.
      for (const rear of [false, true]) {
        const depth = rear ? -0.39 : 0.24;
        const [u, y] = point(k, rear ? 0 : 0.57, depth);
        const [v, h] = point(k + 1, rear ? 0 : 0.57, depth);
        g.tri(x, sill, z + depth, u, y, z + depth, v, h, z + depth, rear ? c.adobe : c.recess, x, sill, z);
      }
    }
    // Glazed lancets flank a gilt diamond.
    for (const i of [1, 2]) {
      const u = x + s * (0.54 + 0.39 * i),
        h = i === 1 ? 1.66 : 1.13;
      const v = z + 0.26;
      lit.quad(
        [u - 0.11, sill, v],
        [u - 0.11, sill + h - 0.27, v],
        [u + 0.11, sill + h - 0.27, v],
        [u + 0.11, sill, v],
        c.lamp,
        x,
        sill,
        z
      );
      lit.tri(u - 0.11, sill + h - 0.27, v, u, sill + h, v, u + 0.11, sill + h - 0.27, v, c.lamp, x, sill, z);
    }
    g.box(x + s * 2.4, sill, z, 0.52, 1.38, 0.92, c.adobe, c.canvas);
    g.prism(x + s * 2.4, sill + 1.38, z, 0.32, 0, 0.58, 6, c.brass);
  }
  for (const r of [0.8, 0.56, 0.25]) {
    const h = sill + 1.26,
      v = z + 0.36 - r * 0.1;
    g.quad([x - r, h, v], [x, h + r, v], [x + r, h, v], [x, h - r, v], r === 0.56 ? dye : c.gold, x, sill, z);
  }
  g.prism(x, sill + 3.01, z, 0.23, 0, 0.78, 6, c.gold);
}

function canopy(g: GeoBuilder, lit: GeoBuilder, x: number, z: number, span: number, dye: RGB) {
  // A curved shade over the first two metres of a shopfront.
  const point = (i: number, t: number) => [
    x + (i / 9 - 0.5) * span,
    3.35 - 1.18 * t + 0.26 * t * t,
    z + 0.41 + 2.1 * t,
  ];
  for (let i = 0; i < 9; i++) {
    const col = i % 3 === 1 ? c.canvas : dye;
    for (const t of [0, 0.5])
      g.quad(point(i, t), point(i + 1, t), point(i + 1, t + 0.5), point(i, t + 0.5), col, x, 0, z);
    const [u, y, v] = point(i + 0.5, 1);
    // Only the outer face is visible from the street.
    const w = span / 18;
    g.quad(
      [u - w, y, v],
      [u + w, y, v],
      [u + w * 0.84, y - 0.34, v],
      [u - w * 0.84, y - 0.34, v],
      col,
      x,
      y,
      z
    );
  }
  for (const s of [-1, 1]) {
    const u = x + (s * span) / 2;
    spar(g, [u, 1.48, z + 0.38], [u, 2.45, z + 2.62], 0.09, c.oak, 0.09, 4);
    lantern(g, lit, u, 2.08, z + 2.5, 0.56);
  }
}

export function marketStreet(map: CompiledVisualManifest, g: GeoBuilder, lit: GeoBuilder) {
  const rand = makeRng(map.name + '_shops');
  for (const w of map.wallSegments) {
    if (w.az !== w.bz) continue;
    const z = w.az,
      length = Math.abs(w.bx - w.ax),
      left = Math.min(w.ax, w.bx);
    for (let i = 4; i < length - 3.6; i += 11) {
      const x = left + i;
      const room = map.rooms.find((r) => x >= r.minX && x <= r.maxX && z === r.minZ);
      if (!room) continue;
      const dye = rand() < 0.3 ? c.saffron : x > 0 ? c.wine : c.sea;
      canopy(g, lit, x, z, 6.1, dye);
      if (room.tag === 'court' || room.tag === 'node') arcade(g, lit, x, z, dye);
    }
  }
  for (const d of map.doorways) {
    const grand = [d.fromRoom, d.toRoom].some((id) => {
      const tag = map.rooms[id].tag;
      return tag === 'court' || tag === 'node';
    });
    const alongX = d.axis === 'z',
      reach = d.width / 2 + 0.46;
    const point = (t: number): [number, number, number] => [
      d.x + (alongX ? t * reach : 0),
      4.32 + 0.99 * t * t,
      d.z + (alongX ? 0 : t * reach),
    ];
    for (const s of [-1, 1]) {
      const [x, y, z] = point(s);
      g.prism(x, 0, z, 0.55, 0.41, y, 6, c.plaster);
      for (const h of [0.1, 2.8, 4.9]) g.prism(x, h, z, 0.62, 0.62, 0.23, 6, c.sea, c.gold);
      g.prism(x, y, z, 0.48, 0, 0.86, 6, c.brass);
      if (grand) {
        // Dyed pennants on the posts mark the district from either approach.
        const silk = d.x > 0 ? c.wine : c.sea;
        for (const side of [-1, 1]) {
          const v = z + side * 0.54;
          const pt = (u: number, h: number) => [x + u, h, v + side * (4.9 - h) * 0.06];
          g.quad(pt(-0.45, 4.91), pt(0.45, 4.91), pt(0.45, 2.13), pt(-0.45, 2.13), silk, x, 4, z);
          g.tri(
            x - 0.45,
            2.13,
            v + side * 0.1662,
            x + 0.45,
            2.13,
            v + side * 0.1662,
            x,
            1.48,
            v + side * 0.26,
            silk,
            x,
            3,
            z
          );
          const diamond = (u: number, h: number) => {
            const [px, py, pz] = pt(u, h);
            return [px, py, pz + side * 0.018];
          };
          g.quad(
            diamond(0, 3.97),
            diamond(0.38, 3.21),
            diamond(0, 2.45),
            diamond(-0.38, 3.21),
            c.gold,
            x,
            3,
            z
          );
        }
      }
    }
    for (let i = 0; i < 10; i++) {
      const t = i / 5 - 1;
      spar(g, point(t), point(t + 0.2), 0.048, c.oak, 0.048, 4);
      const [x, y, z] = point(t + 0.1);
      if (i === 2 || i === 7) lantern(g, lit, x, y - 0.46, z, 0.74);
      else {
        const u = alongX ? reach * 0.076 : 0,
          v = alongX ? 0 : reach * 0.076;
        const col = [c.sea, c.saffron, c.wine, c.canvas][i % 4];
        // Pennants lean in the wind and remain visible from above.
        g.tri(x - u, y, z - v, x + u, y, z + v, x + 0.38, y - 0.83, z + 0.47, col, x, y - 1.5, z);
      }
    }
  }
}
