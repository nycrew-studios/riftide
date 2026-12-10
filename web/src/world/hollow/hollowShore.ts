import type { CompiledVisualManifest } from '../mapTypes';
import type { HollowGrid } from './hollowGrid';

/** How far every point of an area is from the nearest stamped shape, baked to one byte per texel. */
export interface DistanceField {
  data: Uint8Array;
  width: number;
  height: number;
  originX: number;
  originZ: number;
  /** Metres per texel. */
  cell: number;
  /** Distance that maps to 255. */
  maxDist: number;
}

/** Shapes are stamped in, then `build` measures the distance to them. */
export interface DistanceMask {
  stampRect(x0: number, z0: number, x1: number, z1: number): void;
  stampDisc(x: number, z: number, r: number): void;
  build(): DistanceField;
}

export function createDistanceMask(
  originX: number, originZ: number, widthM: number, heightM: number, cell: number, maxDist: number
): DistanceMask {
  const width = Math.ceil(widthM / cell);
  const height = Math.ceil(heightM / cell);
  const dist = new Float32Array(width * height).fill(1e6);

  const stampRect = (x0: number, z0: number, x1: number, z1: number): void => {
    // A texel is covered when its centre is inside the rectangle.
    const ix0 = Math.max(0, Math.ceil((Math.min(x0, x1) - originX) / cell - 0.5));
    const ix1 = Math.min(width - 1, Math.floor((Math.max(x0, x1) - originX) / cell - 0.5));
    const iz0 = Math.max(0, Math.ceil((Math.min(z0, z1) - originZ) / cell - 0.5));
    const iz1 = Math.min(height - 1, Math.floor((Math.max(z0, z1) - originZ) / cell - 0.5));
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) dist[iz * width + ix] = 0;
    }
  };

  const stampDisc = (x: number, z: number, r: number): void => {
    const ix0 = Math.max(0, Math.floor((x - r - originX) / cell));
    const ix1 = Math.min(width - 1, Math.ceil((x + r - originX) / cell));
    const iz0 = Math.max(0, Math.floor((z - r - originZ) / cell));
    const iz1 = Math.min(height - 1, Math.ceil((z + r - originZ) / cell));
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const wx = originX + (ix + 0.5) * cell;
        const wz = originZ + (iz + 0.5) * cell;
        if (Math.hypot(wx - x, wz - z) <= r) dist[iz * width + ix] = 0;
      }
    }
  };

  const build = (): DistanceField => {
    // Two-pass chamfer distance transform.
    const D1 = cell, D2 = cell * Math.SQRT2;
    for (let iz = 0; iz < height; iz++) {
      for (let ix = 0; ix < width; ix++) {
        const i = iz * width + ix;
        let d = dist[i];
        if (ix > 0) d = Math.min(d, dist[i - 1] + D1);
        if (iz > 0) {
          d = Math.min(d, dist[i - width] + D1);
          if (ix > 0) d = Math.min(d, dist[i - width - 1] + D2);
          if (ix < width - 1) d = Math.min(d, dist[i - width + 1] + D2);
        }
        dist[i] = d;
      }
    }
    for (let iz = height - 1; iz >= 0; iz--) {
      for (let ix = width - 1; ix >= 0; ix--) {
        const i = iz * width + ix;
        let d = dist[i];
        if (ix < width - 1) d = Math.min(d, dist[i + 1] + D1);
        if (iz < height - 1) {
          d = Math.min(d, dist[i + width] + D1);
          if (ix < width - 1) d = Math.min(d, dist[i + width + 1] + D2);
          if (ix > 0) d = Math.min(d, dist[i + width - 1] + D2);
        }
        dist[i] = d;
      }
    }
    const data = new Uint8Array(width * height);
    for (let i = 0; i < dist.length; i++) {
      data[i] = Math.round((Math.min(maxDist, dist[i]) / maxDist) * 255);
    }
    return { data, width, height, originX, originZ, cell, maxDist };
  };

  return { stampRect, stampDisc, build };
}

/**
 * The lake's shoreline. The stone floor is land from the start; the kit then stamps in whatever
 * it builds out into the water (rim blocks, islets, rocks). Timber bridges stand over the water
 * and are left out.
 */
export function createShoreMask(grid: HollowGrid, marginM = 40, maxDist = 12, cell = 0.5): DistanceMask {
  const t = grid.tile;
  const mask = createDistanceMask(
    grid.minGx * t - marginM, grid.minGz * t - marginM,
    grid.cols * t + marginM * 2, grid.rows * t + marginM * 2,
    cell, maxDist
  );
  for (let gz = grid.minGz; gz < grid.minGz + grid.rows; gz++) {
    for (let gx = grid.minGx; gx < grid.minGx + grid.cols; gx++) {
      const tag = grid.tag(gx, gz);
      if (tag && tag !== 'bridge') mask.stampRect(gx * t, gz * t, (gx + 1) * t, (gz + 1) * t);
    }
  }
  return mask;
}

/**
 * How far each point of the floor is from something standing on it: a wall or a prop.
 * The floor darkens into those corners and moss gathers there.
 */
export function buildStandingField(manifest: CompiledVisualManifest, cell = 0.25, maxDist = 4): DistanceField {
  const b = manifest.bounds;
  const margin = 2;
  const mask = createDistanceMask(
    b.minX - margin, b.minZ - margin,
    b.maxX - b.minX + margin * 2, b.maxZ - b.minZ + margin * 2,
    cell, maxDist
  );
  for (const w of manifest.wallSegments) {
    const r = w.radius;
    mask.stampRect(Math.min(w.ax, w.bx) - r, Math.min(w.az, w.bz) - r, Math.max(w.ax, w.bx) + r, Math.max(w.az, w.bz) + r);
  }
  for (const p of manifest.pillars) mask.stampDisc(p.x, p.z, p.radius);
  return mask.build();
}

/** A distance field as a texture: one red channel, 0 at the shapes, 1 at `maxDist` and beyond. */
export function distanceFieldRect(field: DistanceField): [number, number, number, number] {
  return [field.originX, field.originZ, 1 / (field.width * field.cell), 1 / (field.height * field.cell)];
}
