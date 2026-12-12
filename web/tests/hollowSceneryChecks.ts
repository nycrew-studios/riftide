import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { limitParishDraw } from '../src/world/hollow/hollowBands';
import { addBelfry } from '../src/world/hollow/hollowBelfry';
import { addRowboat } from '../src/world/hollow/hollowBoat';
import { GeoBuilder } from '../src/world/hollow/hollowGeo';
import { addIslet } from '../src/world/hollow/hollowIslet';
import { buildOutcrop } from '../src/world/hollow/hollowOutcrop';
import { HOLLOW, rgb } from '../src/world/hollow/hollowPalette';
import { createDistanceMask, type DistanceField } from '../src/world/hollow/hollowShore';
import { WATER_Y } from '../src/world/hollow/hollowWater';

describe('SPEC-0021 AC-80 · Parish draw ranges', () => {
  it('selects different rows for the camera and sun, then restores the full mesh', () => {
    const geo = new GeoBuilder();
    for (const z of [20, -20, 0]) geo.floorQuad(-1, z - 1, 1, z + 1, 0, [1, 1, 1]);
    const mesh = new THREE.Mesh(geo.build(), new THREE.MeshBasicMaterial());
    mesh.position.z = 5;
    mesh.updateMatrixWorld();
    limitParishDraw(mesh);
    const cameraAt = (z: number, size = 3) => {
      const c = new THREE.OrthographicCamera(-size, size, size, -size, 0.1, 50);
      c.position.set(0, 20, z);
      c.rotation.x = -Math.PI / 2;
      c.updateMatrixWorld();
      return c;
    };
    const { geometry, material } = mesh;
    const range = geometry.drawRange;
    const r = {} as THREE.WebGLRenderer, scene = new THREE.Scene(), group = new THREE.Group();
    const camera = cameraAt(25);
    mesh.onBeforeShadow(r, scene, camera, cameraAt(-15), geometry, material, group);
    expect(range).toEqual({ start: 0, count: 6 });
    mesh.onAfterShadow(r, scene, camera, cameraAt(-15), geometry, material, group);
    expect(range.count).toBe(Infinity);
    mesh.onBeforeRender(r, scene, camera, geometry, material, group);
    expect(range).toEqual({ start: 12, count: 6 });
    mesh.onAfterRender(r, scene, camera, geometry, material, group);
    expect(range).toEqual({ start: 0, count: Infinity });
    mesh.onBeforeRender(r, scene, cameraAt(5, 50), geometry, material, group);
    expect(range).toEqual({ start: 0, count: 18 });
    // The quad across Z = 0 straddles two rows. Its negative centroid sorts first.
    expect(Array.from(geometry.index!.array)).toEqual([6, 7, 8, 9, 10, 11, 15, 16, 17, 12, 13, 14, 0, 1, 2, 3, 4, 5]);
    mesh.onBeforeRender(r, scene, cameraAt(160), geometry, material, group);
    expect(range).toEqual({ start: 0, count: 0 });
    // The mesh ends 0.06 m outside the view. Wind can still push it into view.
    mesh.onBeforeRender(r, scene, cameraAt(29.06), geometry, material, group);
    expect(range).toEqual({ start: 12, count: 6 });
  });
});

/** Reads a baked distance field back in metres. */
export function fieldAt(f: DistanceField, x: number, z: number): number {
  const ix = Math.floor((x - f.originX) / f.cell);
  const iz = Math.floor((z - f.originZ) / f.cell);
  return (f.data[iz * f.width + ix] / 255) * f.maxDist;
}

describe('SPEC-0021 AC-79 · Parish shoreline', () => {
  const builders = () => ({ solid: new GeoBuilder(), foliage: new GeoBuilder(), glow: new GeoBuilder() });
  const stone = rgb(HOLLOW.cliff), moss = rgb(HOLLOW.moss);
  function inspect(solid: GeoBuilder) {
    const geo = solid.build();
    const p = geo.getAttribute('position');
    expect(p.array.every(Number.isFinite)).toBe(true);
    const points = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i));
    const mesh = new THREE.Mesh(geo);
    const surface = (x: number, z: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, 12, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0]?.point.y;
    return { points, bounds: geo.boundingBox!, surface };
  }

  it.each([true, false])('supports trees and columns on a flat irregular islet (moss %s)', mossy => {
    const out = builders(), shore = createDistanceMask(-6, -6, 12, 12, 0.1, 3);
    const top = -0.5, size = 2.5;
    addIslet(out, shore, 0, top, 0, size, 0.22, stone, mossy ? moss : stone, mossy, 0);
    const { points, bounds, surface } = inspect(out.solid);
    const rim = points.filter(p => p.y === top && p.lengthSq() > 1);
    expect(new Set(rim.map(p => Math.hypot(p.x, p.z))).size).toBeGreaterThan(6);
    expect(bounds.min.y).toBeLessThan(WATER_Y);
    expect(bounds.max.y).toBeCloseTo(top + (mossy ? 0.032 : 0.018), 4);
    expect(points.every(p => Math.hypot(p.x, p.z) < size * 1.7)).toBe(true);
    for (const [x, z] of [[0, 0], [0.62, 0], [-0.62, 0], [0, 0.62], [0, -0.62]]) {
      expect(surface(x, z)).toBeCloseTo(top, 4);
    }
    const field = shore.build();
    expect(fieldAt(field, 0, 0)).toBe(0);
    expect(fieldAt(field, size * 1.2, 0)).toBe(0); // Lower step.
    expect(fieldAt(field, -5, 0)).toBeGreaterThan(1);
  });

  it('keeps the spire and exposed bell within the tower foundation', () => {
    const out = builders();
    addBelfry(out, 0, 0);
    const { bounds, points } = inspect(out.solid);
    expect(points.every(p => Math.max(Math.abs(p.x), Math.abs(p.z)) <= 2.701)).toBe(true);
    expect(bounds.min.y).toBeLessThan(WATER_Y);
    expect(bounds.max.y).toBeCloseTo(11);
    expect(points.some(p => p.y > 5 && p.y < 6 && p.z > 2.4 && Math.abs(p.x) < 0.8)).toBe(true);
  });

  it('keeps the open hull across the waterline with the floor below the benches', () => {
    const out = builders();
    addRowboat(out, 0, 0, 0);
    const { bounds, surface, points } = inspect(out.solid);
    expect(points.every(p => Math.abs(p.x) < 1.7 && Math.abs(p.z) < 1.9)).toBe(true);
    expect(bounds.min.y).toBeLessThan(WATER_Y);
    expect(bounds.max.y).toBeLessThan(WATER_Y + 0.9);
    expect(surface(0, 0)).toBeCloseTo(WATER_Y + 0.07);
    expect(surface(0, 0.56)).toBeCloseTo(WATER_Y + 0.32);
  });

  it.each([[1, 0], [-1, 0], [0, 1], [0, -1]])('cuts the water side of each lower shelf (%i, %i)', (nx, nz) => {
    const solid = new GeoBuilder();
    buildOutcrop(solid, 0, 0, 2, 1.5, nx, nz, -4.4, -1, stone, moss);
    const { points, bounds } = inspect(solid);
    expect(points.every(p => Math.abs(p.x) <= 1 && Math.abs(p.z) <= 0.75)).toBe(true);
    expect(bounds.max.y).toBeCloseTo(-1, 1);
    expect(bounds.min.y).toBeCloseTo(-4.4);
    const tide = points.filter(p => p.y > WATER_Y && p.y < WATER_Y + 0.3);
    expect(tide.every(p => p.x * nx + p.z * nz > 0)).toBe(true);
    expect(new Set(tide.map(p => p.y)).size).toBeGreaterThan(2);
    expect(solid.triangleCount).toBeLessThanOrEqual(26);
  });
});
