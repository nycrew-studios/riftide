import * as THREE from 'three';
import type { ArtThemeConfig } from './artTheme';
import type { CutawayUniforms } from './cutaway';
import type { DungeonBuildResult } from './dungeonBuilder';
import { landmark, surroundings } from './frontierScenery';
import { GeoBuilder } from './hollow/hollowGeo';
import { createHollowMaterials } from './hollow/hollowMaterials';
import { makeRng, rgb, shade, type RGB } from './hollow/hollowPalette';
import { buildStandingField } from './hollow/hollowShore';
import { buildInteractables } from './interactables';
import type { LosOcclusionController } from './losOcclusion';
import type { CompiledVisualManifest, MapVisualKit } from './mapTypes';

type Kit = Exclude<MapVisualKit, 'hollow'>;
const palettes = {
  bazaar: { floor: '#c6aa85', stain: '#d5ba95', wall: '#c19472', cap: '#efbf80', metal: '#543438',
    trim: '#219395', accent: '#b02d38', light: '#ffc35a', abyss: '#886851' },
  frost: { floor: '#607999', stain: '#dcefff', wall: '#475e80', cap: '#ecfbff', metal: '#203659',
    trim: '#6ad4e6', accent: '#4063a7', light: '#a3faff', abyss: '#112440' },
  iron: { floor: '#797675', stain: '#55494b', wall: '#4e4b54', cap: '#96705c', metal: '#302e37',
    trim: '#d6973d', accent: '#ab4c26', light: '#ff6917', abyss: '#281f27' },
};

/** All standing geometry follows Map Studio wall runs, pillars and brazier markers. */
export function buildFrontierWorld(
  map: CompiledVisualManifest, kit: Kit, cutaway: CutawayUniforms, theme: ArtThemeConfig,
  los?: LosOcclusionController
): DungeonBuildResult {
  const group = new THREE.Group();
  group.name = 'frontier_' + map.name;
  const p = palettes[kit];
  const wall = rgb(p.wall), cap = rgb(p.cap), metal = rgb(p.metal);
  const trim = rgb(p.trim), accent = rgb(p.accent), light = rgb(p.light);
  const rng = makeRng(map.name);
  const stone = new GeoBuilder(), ground = new GeoBuilder(), lit = new GeoBuilder();
  const iron = kit === 'iron', snow = kit === 'frost';
  const bounds = map.bounds;
  // Fill the full landscape viewport when the camera fits the longest bridge.
  const margin = bounds.maxZ - bounds.minZ;
  stone.floorQuad(bounds.minX - margin, bounds.minZ - margin, bounds.maxX + margin, bounds.maxZ + margin, -6, rgb(p.abyss));

  // Thin surface inlays distinguish the main routes from the outer courts.
  for (const r of map.rooms) {
    const { minX, maxX, minZ, maxZ } = r;
    const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2;
    const width = maxX - minX, depth = maxZ - minZ;
    const floor = shade(rgb(p.floor), r.tag === 'bridge' ? (snow ? 0.98 : 0.66) : r.tag === 'court' ? 1.1 : 1);
    ground.floorQuad(minX, minZ, maxX, maxZ, 0, floor);
    const stripe = (cx: number, cz: number, w: number, d: number, color: RGB, y = 0.012) =>
      stone.floorQuad(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2, y, color);
    if (kit === 'bazaar' && r.tag === 'camp') {
      for (const side of [-1, 1]) {
        const cx = x + side * 5, cz = z - side * 4;
        stripe(cx, cz, 4.4, 3.4, accent);
        stripe(cx, cz, 4, 3, cap, 0.018);
        stripe(cx, cz, 3.8, 2.8, trim, 0.024);
        for (let i = -2; i <= 2; i++) {
          stone.box(cx + i * 0.68, 0.03, cz, 0.42, 0.01, 0.42, cap, cap, { yaw: Math.PI / 4 });
        }
      }
    }
    if (iron) {
      // Machinery service lanes and the recessed rail bed.
      const rail = r.tag === 'node' || r.tag === 'yard' || r.tag === 'bridge';
      const alongX = width > depth;
      const length = Math.max(width, depth);
      if (rail) {
        const lane = (u: number, v: number, a: number, b: number, col: RGB, y: number) =>
          stripe(x + (alongX ? u : v), z + (alongX ? v : u), alongX ? a : b, alongX ? b : a, col, y);
        lane(0, 0, length, 3.8, shade(metal, 0.5), 0.009);
        for (let i = 0.5; i < length; i++) lane(i - length / 2, 0, 0.34, 3.4, wall, 0.015);
        for (const s of [-1, 1]) {
          lane(0, s * 1.1, length, 0.17, rgb('#afb3ae'), 0.02);
          lane(0, s * 2.2, length, 0.12, trim, 0.023);
        }
      }
      for (const side of [-1, 1]) {
        stripe(x + side * (width / 2 - 1.5), z, 0.12, depth - 3, trim);
        stripe(x, z + side * (depth / 2 - 1.5), width - 3, 0.12, trim);
      }
    } else if (snow && (r.tag === 'bridge' || r.tag === 'node' || r.tag === 'court')) {
      // One unbroken deck between keeps. Side inlays identify the two approaches.
      const glow = z > 0 ? trim : rgb('#e3875a');
      for (const sign of [-1, 1]) {
        stripe(x + sign * 8, z, 1.1, depth, metal);
        stripe(x + sign * 8, z, 0.14, depth, glow, 0.022);
        stripe(x + sign * 5, z, 0.16, depth, cap);
        for (let dz = -depth / 2 + 2; dz <= depth / 2 - 2; dz += 4) {
          stone.box(x + sign * 8, 0.024, z + dz, 0.95, 0.02, 0.95, wall, cap, { yaw: Math.PI / 4 });
          stone.box(x + sign * 8, 0.045, z + dz, 0.64, 0.01, 0.64, wall, glow, { yaw: Math.PI / 4 });
        }
      }
    } else if (!snow && r.tag === 'bridge') {
      for (const sign of [-1, 1]) {
        const long = width > depth;
        const offset = sign * (Math.min(width, depth) / 2 - 1);
        stripe(x + (long ? 0 : offset), z + (long ? offset : 0), long ? width : 0.25, long ? 0.25 : depth, trim);
      }
    }
    if (!snow && !iron && r.tag === 'court' && map.seams.some(s => s.roomId === r.id)) {
      // A painted loading ring and a distinct glyph at each market.
      const east = x > 0;
      const dye = east ? accent : trim;
      stone.prism(x, 0, z, 6.1, 6.1, 0.011, 24, dye);
      stone.prism(x, 0, z, 5.6, 5.6, 0.015, 24, floor);
      const mark = (u: number, v: number, w: number, d: number, yaw = 0) =>
        stone.box(x + u, 0.02, z + v, w, 0.01, d, dye, dye, { yaw });
      if (east) {
        for (const s of [-1, 1]) mark(s * 1.25, 0, 0.88, 7, s * 0.36);
        mark(0, 1, 3, 0.85);
      } else {
        mark(-1.8, 0, 0.86, 6.8);
        for (const v of [-3, 0, 3]) mark(-0.28, v, 3.68, 0.86);
        for (const s of [-1, 1]) mark(1.52, s * 1.5, 0.9, 2.94);
      }
    }
    if (r.tag === 'node' && !iron) {
      const size = 5;
      const count = snow ? 6 : 8;
      for (let i = 0; i < 4; i++) {
        const radius = size * [1, 0.94, 0.8, 0.72][i];
        stone.prism(x, 0, z, radius, radius, 0.01 + i * 0.006, count,
          metal, [trim, cap, accent, shade(floor, 0.8)][i], i * Math.PI / count);
      }
      for (let i = 0; i < count; i++) {
        const yaw = i * 2 * Math.PI / count;
        stone.box(x + Math.sin(yaw) * size * 0.38, 0.03, z + Math.cos(yaw) * size * 0.38,
          0.23, 0.01, size * 0.5, trim, snow ? cap : trim, { yaw });
      }
    }
  }

  for (const w of map.wallSegments) {
    const dx = w.bx - w.ax, dz = w.bz - w.az;
    const length = Math.hypot(dx, dz), yaw = Math.atan2(-dz, dx);
    const count = Math.ceil(length / (iron ? 3 : 2.4)), step = length / count;
    const thickness = 2 * w.radius;
    const cx = (w.ax + w.bx) / 2, cz = (w.az + w.bz) / 2;
    stone.box(cx, -6.1, cz, length, 6.25, thickness, shade(wall, 0.5), wall, { yaw });
    stone.box(cx, 0.15, cz, length, w.height - 0.4, thickness, wall, wall, { yaw });
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count, x = w.ax + t * dx, z = w.az + t * dz;
      const h = w.height - 0.25;
      stone.box(x, h, z, step - 0.025, 0.25, thickness + 0.1, wall, shade(cap, 0.85 + rng() * 0.25), { yaw });
      if (iron) {
        stone.box(x, 0, z, 0.35, h + 0.3, thickness + 0.13, metal, trim, { yaw });
        stone.box(x, h - 0.5, z, step, 0.11, thickness + 0.04, accent, trim, { yaw });
      } else if (snow) {
        stone.box(x, h + 0.25, z, step, 0.08 + rng() * 0.27, thickness + 0.12, cap, cap, { yaw, taper: 0.68 });
      } else {
        stone.box(x, h - 0.46, z, step, 0.18, thickness + 0.04, trim, cap, { yaw });
        if (i % 2 === 0) stone.box(x, h + 0.25, z, step * 0.46, 0.48, thickness, wall, cap, { yaw, taper: 0.8 });
      }
    }
  }

  surroundings(map, stone, lit);
  for (const pillar of map.pillars) {
    if (landmark(stone, lit, kit, pillar)) continue;
    const { x, z, radius: r, height: h, kind } = pillar;
    const drum = (y: number, a: number, b: number, height: number, col: RGB, top = col) =>
      stone.prism(x, h * y, z, a * r, b * r, height * h, 10, col, top);
    drum(0, 1, 0.94, 0.14, metal, cap);
    if (kind === 'urn' && iron) {
      // Short steam tanks give the service ducts a lower silhouette than the foundry.
      drum(0.14, 0.86, 0.86, 0.64, accent);
      drum(0.78, 0.86, 0.54, 0.15, wall, cap);
      drum(0.93, 0.35, 0.35, 0.07, metal, trim);
      for (const y of [0.2, 0.61]) drum(y, 0.93, 0.93, 0.08, metal, cap);
      for (let i = 0; i < 3; i++) {
        stone.box(x, h + 0.02, z, r, 0.09, 0.11, trim, trim, { yaw: i * Math.PI / 3 });
      }
    } else if (kind === 'statue' && snow) {
      // The outer bastions have snow-laden evergreens.
      drum(0.14, 0.28, 0.21, 0.32, metal);
      for (let i = 0; i < 3; i++) {
        const radius = r * (1 - i * 0.21), y = h * (0.22 + i * 0.21);
        stone.prism(x, y, z, radius, 0, h * 0.42, 7, rgb('#21546a'), cap, i);
        stone.prism(x, y + 0.19, z, radius * 0.94, 0, h * 0.41, 7, cap, cap, i);
      }
    } else if (kind === 'urn' && !snow) {
      drum(0.14, 0.71, 0.99, 0.37, accent);
      drum(0.51, 0.99, 0.48, 0.31, wall);
      drum(0.82, 0.48, 0.58, 0.18, trim, cap);
      drum(1, 0.43, 0.43, 0.01, metal);
    } else if (iron) {
      // A banded blast furnace. A glowing grate sits inside the rim.
      drum(0.14, 0.86, 0.86, 0.72, wall);
      for (const y of [0.22, 0.64, 0.86]) drum(y, 0.94, 0.94, 0.06, accent, cap);
      drum(0.92, 0.8, 0.91, 0.08, metal);
      lit.prism(x, h, z, r * 0.68, r * 0.68, 0.015, 10, light);
      for (let i = -2; i <= 2; i++) {
        stone.box(x + i * r * 0.24, h + 0.02, z, 0.11, 0.09, r * 1.33, metal);
      }
      for (let i = 0; i < 8; i++) {
        const yaw = i * Math.PI / 4;
        const px = x + Math.sin(yaw) * r * 0.86, pz = z + Math.cos(yaw) * r * 0.86;
        stone.box(px, h * 0.3, pz, 0.35, h * 0.33, 0.18, metal, cap, { yaw });
        lit.box(px, h * 0.35, pz, 0.11, h * 0.22, 0.21, light, light, { yaw });
      }
    } else if (snow) {
      // A cluster of uneven ice spires, with a snow cap on the windward side.
      drum(0.14, 0.95, 0.78, 0.19, wall, cap);
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI / 2;
        const px = i === 4 ? x : x + Math.cos(a) * r * 0.52;
        const pz = i === 4 ? z : z + Math.sin(a) * r * 0.52;
        const high = h * (i === 4 ? 0.68 : 0.2 + rng() * 0.32);
        const color = i % 2 ? accent : trim;
        stone.prism(px, h * 0.32, pz, r * 0.38, r * 0.31, high * 0.7, 5, color);
        stone.prism(px, h * 0.32 + high * 0.7, pz, r * 0.31, 0, high * 0.3, 5, i % 2 ? trim : cap);
      }
    } else if (kind === 'statue') {
      // A striped awning above a market counter.
      drum(0.14, 0.9, 0.86, 0.28, wall, cap);
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        stone.box(x + a * r * 0.54, h * 0.4, z + b * r * 0.54, 0.12, h * 0.5, 0.12, metal);
      }
      for (const side of [-1, 1]) {
        const cx = x + side * 0.36 * r;
        stone.box(cx, h * 0.42, z, r * 0.65, 0.17, r * 0.9, metal, wall);
        for (let i = 0; i < 8; i++) {
          const color = side === 1 ? rgb('#df8126') : rgb('#91a13e');
          stone.blob(cx + (i % 2 - 0.5) * 0.28, h * 0.42 + 0.23, z + (Math.floor(i / 2) - 1.5) * 0.27,
            0.15, 0.14, 0.15, color, rng);
        }
      }
      for (let i = -3; i <= 3; i++) {
        const stripe = i % 2 ? accent : cap;
        const px = x + i * r * 0.245;
        stone.box(px, h * 0.87, z, r * 0.245, 0.13, r * 1.65, stripe, stripe);
        stone.box(px, h * 0.76, z + r * 0.78, r * 0.245, h * 0.12, 0.1, stripe, stripe, { taper: 0.68 });
      }
    } else {
      drum(0.14, 0.84, 0.63, 0.55, wall);
      drum(0.61, 0.78, 0.78, 0.08, trim);
      drum(0.69, 0.71, 0.97, 0.13, cap);
      drum(0.82, 0.9, 0.4, 0.15, trim);
      drum(0.97, 0.22, 0, 0.09, cap);
    }
  }

  for (const { x, z } of map.braziers) {
    stone.prism(x, 0, z, 0.42, 0.24, 0.8, 6, metal);
    stone.prism(x, 0.8, z, 0.25, 0.47, 0.18, 6, trim);
    lit.prism(x, 0.98, z, 0.33, 0, 0.65, 6, light);
  }

  const mats = createHollowMaterials(cutaway, buildStandingField(map), los?.uniforms, p.stain);
  mats.glow.fog = true;
  const objects = buildInteractables(map, theme, los?.uniforms);
  const meshes = [new THREE.Mesh(ground.build(), mats.floor), new THREE.Mesh(stone.build(), mats.solid),
    new THREE.Mesh(lit.build(), mats.glow)];
  meshes[0].receiveShadow = meshes[1].receiveShadow = meshes[1].castShadow = true;
  group.add(...meshes, ...objects.meshes);
  const lamps = map.braziers.map(b => ({ ...b, y: 1.15 }));
  return {
    group,
    update: (dt, elapsed, seams, chests) => objects.update(dt, elapsed, seams, chests),
    getBrazierPositions: () => lamps,
    getDrawCallCount: () => meshes.length + objects.drawCalls,
    getTriangleCount: () => ground.triangleCount + stone.triangleCount + lit.triangleCount + objects.triangles,
    dispose() {
      for (const mesh of meshes) mesh.geometry.dispose();
      mats.dispose();
      objects.dispose();
    },
  };
}
