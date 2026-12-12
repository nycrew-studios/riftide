import type { CompiledVisualManifest } from '../world/mapTypes';

/** World metres to a square SVG canvas of `size` px: the map's bounds fitted with `pad` px either side. */
export interface MapLayout {
  size: number;
  scale: number;
  offsetX: number;
  offsetZ: number;
}

export function computeMapLayout(manifest: CompiledVisualManifest, size: number, pad: number): MapLayout {
  const b = manifest.bounds;
  const spanX = Math.max(1, b.maxX - b.minX);
  const spanZ = Math.max(1, b.maxZ - b.minZ);
  const scale = (size - pad * 2) / Math.max(spanX, spanZ);
  return {
    size,
    scale,
    offsetX: (size - spanX * scale) * 0.5 - b.minX * scale,
    offsetZ: (size - spanZ * scale) * 0.5 - b.minZ * scale,
  };
}

export const mapToX = (l: MapLayout, wx: number): number => wx * l.scale + l.offsetX;
export const mapToY = (l: MapLayout, wz: number): number => wz * l.scale + l.offsetZ;
/** The inverse: a canvas point back to world metres (x, z). */
export function mapToWorld(l: MapLayout, px: number, py: number): { x: number; z: number } {
  return { x: (px - l.offsetX) / l.scale, z: (py - l.offsetZ) / l.scale };
}

/** Layout only (rooms, walls, pillars): never raid intel. `lineScale` thickens strokes on a big canvas. */
export function buildLayoutSvg(manifest: CompiledVisualManifest, l: MapLayout, lineScale = 1): string {
  const parts: string[] = [`<rect x="0" y="0" width="${l.size}" height="${l.size}" fill="rgba(7,10,18,0.92)"/>`];
  const winter = manifest.visualKit === 'frostveil';
  for (const r of manifest.rooms) {
    const x0 = mapToX(l, r.minX).toFixed(1);
    const y0 = mapToY(l, r.minZ).toFixed(1);
    const w = ((r.maxX - r.minX) * l.scale).toFixed(1);
    const h = ((r.maxZ - r.minZ) * l.scale).toFixed(1);
    const floor = winter && r.role === 'tunnel' ? '#40617b' : 'rgba(42,54,78,0.45)';
    parts.push(
      `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${floor}" stroke="${winter ? 'none' : 'rgba(130,155,195,0.28)'}" stroke-width="${lineScale}"/>`
    );
  }
  for (const p of manifest.frozenRiver ?? []) {
    parts.push(`<circle cx="${mapToX(l, p.x)}" cy="${mapToY(l, p.z)}" r="${p.radius * l.scale}" fill="#396785"/>`);
  }
  if (manifest.wallSegments.length > 0) {
    let d = '';
    for (const seg of manifest.wallSegments) {
      d += `M${mapToX(l, seg.ax).toFixed(1)},${mapToY(l, seg.az).toFixed(1)}L${mapToX(l, seg.bx).toFixed(1)},${mapToY(l, seg.bz).toFixed(1)}`;
    }
    const width = (winter ? 0.85 : 1.6) * lineScale;
    parts.push(`<path d="${d}" fill="none" stroke="rgba(218,186,128,0.72)" stroke-width="${width.toFixed(winter ? 2 : 1)}"/>`);
  }
  for (const p of manifest.pillars) {
    const rad = Math.max((winter ? 0.45 : 1.2) * lineScale, p.radius * l.scale).toFixed(1);
    const fill = winter ? (p.kind === 'tree' ? '#458584' : '#97cee0') : 'rgba(218,186,128,0.55)';
    parts.push(
      `<circle cx="${mapToX(l, p.x).toFixed(1)}" cy="${mapToY(l, p.z).toFixed(1)}" r="${rad}" fill="${fill}"/>`
    );
  }
  return parts.join('');
}
