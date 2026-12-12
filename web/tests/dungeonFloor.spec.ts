import { readFileSync } from 'node:fs';
import { createGroveGeometry } from '../src/world/frontierGrove';
import { createLandmarkGeometry } from '../src/world/frontierLandmarks';
import { createFrontierField, frontierKind, partitionCover } from '../src/world/frontierTerrain';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getArtTheme } from '../src/world/artTheme';
import { buildDungeonFloorGeometry } from '../src/world/dungeonFloor';
import type { CompiledFloorTile, CompiledRoom, CompiledVisualManifest } from '../src/world/mapTypes';
import { geometryTriangles } from '../src/world/mergeGeometry';

const tile: CompiledFloorTile = { x: 1, z: 2, w: 2, d: 4, roomId: 1, role: 'start' };
const room: CompiledRoom = { id: 1, name: 'Entry', role: 'start', minX: 0, minZ: 0, maxX: 2, maxZ: 4 };

describe('SPEC-0021 AC-51 indexed dungeon floors', () => {
  it.each([
    ['chiaroscuro', 2.1],
    ['vaultbreakers', 7.6],
    ['deaths_door', 7.2],
  ] as const)('preserves triangle order, normals and world UVs in %s', (style, scale) => {
    const geo = buildDungeonFloorGeometry({ rooms: [room], floorTiles: [tile] }, getArtTheme(style), true);
    expect(geo.getAttribute('position').count).toBe(4);
    expect(geo.getAttribute('uv1')).toBe(geo.getAttribute('uv'));
    expect(geometryTriangles(geo)).toBe(2);
    const corners = [[0, 0], [0, 4], [2, 4], [0, 0], [2, 4], [2, 0]];
    const triangles = geo.toNonIndexed();
    expect(triangles.getAttribute('position').array).toEqual(new Float32Array(corners.flatMap(([x, z]) => [x, 0, z])));
    expect(triangles.getAttribute('normal').array).toEqual(new Float32Array(corners.flatMap(() => [0, 1, 0])));
    expect(triangles.getAttribute('uv').array).toEqual(new Float32Array(corners.flatMap(([x, z]) => [x / scale, z / scale])));
  });

  it('preserves separate painted tints where adjacent rooms meet', () => {
    const theme = getArtTheme('chiaroscuro');
    const rooms: CompiledRoom[] = [room, { ...room, id: 2, role: 'exit', minX: -2, maxX: 0 }];
    const floorTiles: CompiledFloorTile[] = [tile, { ...tile, x: -1, role: 'exit', roomId: 2 }];
    const geo = buildDungeonFloorGeometry({ rooms, floorTiles }, theme, true);
    expect(Array.from(geo.index!.array)).toEqual([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    // At the shared origin each room has the perimeter shade and no variation from the stone wash.
    for (const [vertex, role] of [[0, 'start'], [7, 'exit']] as const) {
      const tint = new THREE.Color(theme.roomFloors[role].base).lerp(new THREE.Color('#ffffff'), 0.48);
      const color = geo.getAttribute('color');
      expect(color.getX(vertex)).toBeCloseTo(tint.r * 0.64, 6);
      expect(color.getY(vertex)).toBeCloseTo(tint.g * 0.64 * 1.15, 6);
      expect(color.getZ(vertex)).toBeCloseTo(tint.b * 0.64 * 1.37, 6);
    }
  });

  it.each([16_383, 16_384, 16_385])('avoids WebGL primitive restart and overflow at %i tiles', count => {
    const floorTiles = new Array<CompiledFloorTile>(count).fill(tile);
    const geo = buildDungeonFloorGeometry({ rooms: [], floorTiles }, getArtTheme('chiaroscuro'), true);
    const indices = geo.index!.array;
    expect(indices).toBeInstanceOf(count < 16_384 ? Uint16Array : Uint32Array);
    expect(indices[indices.length - 1]).toBe(count * 4 - 1);
    expect(geometryTriangles(geo)).toBe(count * 2);
  });
});

const readMap = (id: string) => JSON.parse(readFileSync(new URL('../public/maps/' + id + '.visual.json', import.meta.url), 'utf8')) as CompiledVisualManifest;

describe('SPEC-0021 AC-54 to AC-56 terrain and architectural cover', () => {
  it.each(['rupture_valley', 'rupture_reaches', 'obsidian_citadel'])('preserves every blocker in %s', id => {
    const m = readMap(id);
    const kit = partitionCover(m, true);
    const sites = Object.values(kit).flat();
    expect(sites).toHaveLength(m.pillars.length);
    expect(new Set(sites)).toEqual(new Set(m.pillars));
    expect(partitionCover(m, false).columns).toEqual(m.pillars);
    const iron = id === 'obsidian_citadel';
    expect(kit.iron.length > 0).toBe(iron);
    expect(kit.bells.length).toBe(iron ? 0 : 16);
    expect(kit.grove.filter(p => p.radius > 1.5).length).toBe(iron ? 0 : 4);
    const { field, bounds } = createFrontierField(m, frontierKind(id)!);
    const { width, height } = field.image;
    const data = field.image.data as Uint8Array;
    const sample = (x: number, z: number, channel = 0) => {
      const i = Math.floor((x - bounds.x) * bounds.z * width);
      const j = Math.floor((z - bounds.y) * bounds.w * height);
      return data[2 * (i + width * j) + channel];
    };
    expect(data.byteLength).toBeLessThan(650000);
    for (const p of m.pillars) expect(sample(p.x, p.z, 1)).toBeGreaterThan(230);
    if (iron) {
      expect(sample(-48, -110)).toBe(255);
      expect(sample(-41, -110)).toBe(0);
      expect(sample(24, -24)).toBe(0);
    } else {
      expect(sample(37, -37)).toBe(255);
      expect(sample(0, -51)).toBe(0);
      for (const r of m.rooms.filter(r => r.role === 'start' || /Switchback|Muster Lane|Rim Road/.test(r.name))) {
        for (const door of m.doorways.filter(d => d.fromRoom === r.id || d.toRoom === r.id)) {
          const x = THREE.MathUtils.clamp(door.x, r.minX + 0.25, r.maxX - 0.25);
          const z = THREE.MathUtils.clamp(door.z, r.minZ + 0.25, r.maxZ - 0.25);
          expect(sample(x, z), door.id).toBeLessThan(110);
        }
      }
      const yard = m.rooms.find(r => r.role === 'start')!;
      const mid = (yard.minZ + yard.maxZ) / 2;
      expect(sample(yard.minX + 1, mid)).toBeGreaterThan(180);
      expect(sample((yard.minX + yard.maxX) / 2, mid)).toBeLessThan(160);
    }
    field.dispose();
  });

  it('keeps the trunk, roots, bell and iron frame inside the authored cylinder', () => {
    for (const id of ['rupture_valley', 'rupture_reaches', 'obsidian_citadel']) {
      const kit = partitionCover(readMap(id), true);
      for (const type of ['grove', 'bells', 'iron'] as const) {
        for (const site of kit[type]) {
          const geo = type === 'grove' ? createGroveGeometry([site]) : createLandmarkGeometry([site], type === 'bells' ? 'bell' : 'iron');
          const v = geo.getAttribute('position');
          expect(geo.getAttribute('color').count).toBe(v.count);
          expect(geometryTriangles(geo)).toBeLessThanOrEqual(type === 'grove' ? 750 : 600);
          let reach = 0, bottom = Infinity, top = -Infinity;
          for (let i = 0; i < v.count; i++) {
            const h = v.getY(i);
            bottom = Math.min(bottom, h);
            top = Math.max(top, h);
            reach = Math.max(reach, Math.hypot(v.getX(i) - site.x, v.getZ(i) - site.z));
          }
          expect(bottom).toBeCloseTo(0, 4);
          expect(top / site.height).toBeGreaterThanOrEqual(0.98);
          expect(top / site.height).toBeLessThanOrEqual(1.00001);
          expect(reach / site.radius).toBeGreaterThanOrEqual(0.98);
          expect(reach / site.radius).toBeLessThanOrEqual(1.00001);
          geo.dispose();
        }
      }
    }
  });
});
