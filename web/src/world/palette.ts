import * as THREE from 'three';
import type { RoomRole } from './mapTypes';
import { createCutawayUniforms } from './cutaway';

export { createCutawayUniforms };

/**
 * Shared Riftide dark-fantasy low-poly palette.
 * High-contrast dark obsidian voids, cool slate masonry, warm brass inlays,
 * amber brazier fire, emerald-cyan extraction tears, and crimson threat accents.
 */
export const PALETTE = {
  background: '#0d1017',
  fog: '#0d1017',
  stoneDark: '#1b202d',
  stoneMid: '#2a3244',
  stoneLight: '#3c475e',
  wallBody: '#343e52',
  wallCap: '#1f2636',
  pillarStone: '#435069',
  thresholdStone: '#4c576e',
  mortar: '#11151f',
  brass: '#c99c4a',
  goldBright: '#f2c76e',
  woodDark: '#4d3626',
  woodMid: '#6b4c35',
  ironDark: '#262b36',
  brazierIron: '#2c313d',
  amberFlame: '#ff9633',
  amberCore: '#ffd666',
  tearEmerald: '#3be8b0',
  tearCyan: '#63f2ff',
  tearChannel: '#f5c75d',
  tearShut: '#3d4554',
  crimson: '#e04b5e',
  heroTorch: '#ffad5c',
} as const;

export const ROOM_FLOOR_TINTS: Record<RoomRole, { base: string; alt: string }> = {
  start: { base: '#3a4254', alt: '#323a4b' }, // Warm slate vestibule
  fight: { base: '#313a4d', alt: '#2a3243' }, // Cool vaulted hall
  side: { base: '#35344f', alt: '#2d2c45' }, // Deep indigo reliquary
  tunnel: { base: '#2c3c45', alt: '#25333b' }, // Mossy slate cloister
  exit: { base: '#3b3342', alt: '#312a38' }, // Royal obsidian-bronze sanctum
};

export function flatMat(
  color: THREE.ColorRepresentation,
  opts: THREE.MeshStandardMaterialParameters = {}
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.78,
    metalness: 0.12,
    ...opts,
  });
}

/**
 * Generates a tileable 512x512 low-poly flagstone texture with subtle mortar seams,
 * faceted stone blocks, and worn brass corner inlays.
 * Safe in headless/Node environments (returns null when canvas 2D context is unavailable).
 */
export function createFlagstoneTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Neutral white-grey base so InstancedMesh setColorAt tints each room cleanly
  ctx.fillStyle = '#c8cdd6';
  ctx.fillRect(0, 0, size, size);

  // Deterministic LCG for consistent stone block shades
  let seed = 42071;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // 4x4 staggered flagstone blocks per 2.0m tile
  const rows = 4;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offsetX = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offsetX;
      const y = r * rowH;
      const shade = Math.round(188 + (nextRand() - 0.5) * 34);
      ctx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 9})`;
      ctx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);

      // Subtle bevel highlight on top/left edges of each slab
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fillRect(x + 3, y + 3, colW - 6, 4);
      ctx.fillRect(x + 3, y + 3, 4, rowH - 6);

      // Subtle bottom/right shadow
      ctx.fillStyle = 'rgba(10, 14, 24, 0.22)';
      ctx.fillRect(x + 3, y + rowH - 7, colW - 6, 4);
      ctx.fillRect(x + colW - 7, y + 3, 4, rowH - 6);
    }
  }

  // Dark mortar joints
  ctx.strokeStyle = 'rgba(12, 16, 26, 0.62)';
  ctx.lineWidth = 5;
  for (let r = 0; r <= rows; r++) {
    const y = r * rowH;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  for (let r = 0; r < rows; r++) {
    const offsetX = (r % 2) * (colW * 0.5);
    const y0 = r * rowH;
    const y1 = (r + 1) * rowH;
    for (let c = 0; c <= cols; c++) {
      const x = (c * colW + offsetX) % size;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
    }
  }

  // Subtle brass corner inlay framing each 2m tile
  ctx.strokeStyle = 'rgba(218, 174, 92, 0.22)';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
