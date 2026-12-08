import { describe, expect, it } from 'vitest';
import { createLosOcclusion } from '../src/world/losOcclusion';
import type { CompiledWallSegment } from '../src/world/mapTypes';

describe('LOS wall occlusion', () => {
  const walls: CompiledWallSegment[] = [
    // Dividing wall along x = -24 with a 6m doorway gap between z = -4 and z = +2
    { ax: -24, az: -18, bx: -24, bz: -4, radius: 0.4, height: 3, topY: 3 },
    { ax: -24, az: 2, bx: -24, bz: 22, radius: 0.4, height: 3, topY: 3 },
  ];
  const bounds = { minX: -40, maxX: 40, minZ: -36, maxZ: 22 };

  it('occludes rooms behind solid walls and reveals straight through open archways', () => {
    const los = createLosOcclusion(walls, bounds, true);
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
});
