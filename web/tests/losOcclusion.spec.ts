import { describe, expect, it } from 'vitest';
import { computeVisibilityPolygon, createLosOcclusion } from '../src/world/losOcclusion';
import type { CompiledPillar, CompiledWallSegment } from '../src/world/mapTypes';

describe('LOS wall & pillar occlusion', () => {
  const walls: CompiledWallSegment[] = [
    // Dividing wall along x = -24 with a 6m doorway gap between z = -4 and z = +2
    { ax: -24, az: -18, bx: -24, bz: -4, radius: 0.4, height: 3, topY: 3 },
    { ax: -24, az: 2, bx: -24, bz: 22, radius: 0.4, height: 3, topY: 3 },
  ];
  const pillars: CompiledPillar[] = [
    { x: -6.0, z: 1.0, radius: 1.35, height: 2.8, roomId: 0 },
  ];
  const bounds = { minX: -40, maxX: 40, minZ: -36, maxZ: 22 };

  it('drops distant endpoint rays but keeps walls that cross the sight disk', () => {
    const crossing = { ax: 3, az: -100, bx: 3, bz: 100, dx: 0, dz: 200 };
    const distant = Array.from({ length: 250 }, (_, i) => ({
      ax: 12 + i, az: 1, bx: 12 + i, bz: 4, dx: 0, dz: 3,
    }));
    const polygon = computeVisibilityPolygon(0, 0, [crossing, ...distant], 10);
    expect(polygon).toEqual(computeVisibilityPolygon(0, 0, [crossing], 10));
    expect(Math.max(...polygon.filter((_, i) => i % 2 === 0))).toBeCloseTo(3);
  });

  it('refreshes local blockers after moving and respects custom sight and close pillar clearance', () => {
    const wall = { ...walls[0], ax: 20, bx: 20, az: -100, bz: 100 };
    const tree = { ...pillars[0], x: -30, z: 0, radius: 0.35 };
    const los = createLosOcclusion([wall], bounds, true, '#10151f', [tree], { sightRadius: 24 });
    los.update(0, 0, true);
    expect(los.sampleVisibility(22, 0)).toBe(0);
    expect(los.sampleVisibility(-22, 0)).toBeGreaterThan(0);
    los.update(-20, 0, true);
    expect(los.sampleVisibility(-35, 0)).toBe(0);
    los.update(-29.55, 0, true);
    expect(los.sampleVisibility(-35, 0)).toBe(1);
    los.dispose();
  });

  it('occludes rooms behind solid walls and reveals straight through open archways', () => {
    const los = createLosOcclusion(walls, bounds, true, '#10151f', pillars);
    los.update(-13.5, 6.2, true);

    // Same room (clear LOS)
    expect(los.sampleVisibility(-5, 6.0)).toBeGreaterThan(0.9);
    // Directly behind solid dividing wall x = -24 (Teal Crystal Shrine south pool area)
    expect(los.sampleVisibility(-32, 4.0)).toBe(0);
    expect(los.sampleVisibility(-30, 6.0)).toBe(0);

    // Move hero right in front of the archway at (-21, -1) -> Crystal Shrine becomes visible!
    los.update(-21.0, -1.0, true);
    expect(los.sampleVisibility(-32.0, -1.0)).toBeGreaterThan(0.9);

    // Disabling LOS restores full open vision
    los.setEnabled(false);
    expect(los.sampleVisibility(-32, 4.0)).toBe(1.0);
    los.dispose();
  });

  it('casts a real LOS shadow behind rock outcrops/pillars matching sim lineClear', () => {
    const los = createLosOcclusion(walls, bounds, true, '#10151f', pillars);
    // Stand south of pillar (-6, 1) at (-6, 6)
    los.update(-6.0, 6.0, true);

    // Space in front of rock is fully visible
    expect(los.sampleVisibility(-6.0, 3.0)).toBeGreaterThan(0.9);
    // Space directly behind rock (-6, -4) is cast into LOS shadow
    expect(los.sampleVisibility(-6.0, -4.0)).toBe(0);
    // Space to the side of rock (-2, -4) remains visible
    expect(los.sampleVisibility(-2.0, -4.0)).toBeGreaterThan(0.9);

    // League-of-Legends finite circular sight distance: points beyond MAX_SIGHT_RADIUS (16.5m) fall into fog even with clear LOS
    expect(los.sampleVisibility(-6.0 + 18.0, 6.0)).toBe(0);
    // Soft falloff inside outer penumbra ring (12.5m..16.5m)
    const midEdge = los.sampleVisibility(-6.0 + 14.5, 6.0);
    expect(midEdge).toBeGreaterThan(0.1);
    expect(midEdge).toBeLessThan(0.9);

    los.dispose();
  });
});
