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
  background: '#08090f',
  fog: '#08090f',
  stoneDark: '#171b27',
  stoneMid: '#252c3d',
  stoneLight: '#3b455d',
  wallBody: '#3f4a63',
  wallCap: '#252e42',
  pillarStone: '#4b5875',
  thresholdStone: '#53607d',
  mortar: '#0d101a',
  brass: '#c99844',
  goldBright: '#f5cb6e',
  woodDark: '#473123',
  woodMid: '#634530',
  ironDark: '#202530',
  brazierIron: '#252a36',
  amberFlame: '#ff902b',
  amberCore: '#ffdc73',
  tearEmerald: '#2ee8a5',
  tearCyan: '#5cf0ff',
  tearChannel: '#f5c75d',
  tearShut: '#363e4d',
  crimson: '#f03e5a',
  heroTorch: '#ff9e42',
} as const;

export const ROOM_FLOOR_TINTS: Record<RoomRole, { base: string; alt: string }> = {
  start: { base: '#3d465c', alt: '#353e52' }, // Quiet warm slate vestibule
  fight: { base: '#364056', alt: '#2f384c' }, // Low-noise slate PvP hall
  side: { base: '#3b3754', alt: '#332f4a' }, // Deep plum reliquary
  tunnel: { base: '#30414b', alt: '#293841' }, // Shadowy damp cloister
  exit: { base: '#40364a', alt: '#372e40' }, // Obsidian-bronze sanctum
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

  // 3x3 larger hand-painted flagstones per 2.0m tile (cleaner low-noise floor for PvP readability!)
  const rows = 3;
  const cols = 3;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offsetX = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offsetX;
      const y = r * rowH;
      const shade = Math.round(186 + (nextRand() - 0.5) * 26);
      ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 7})`;
      ctx.fillRect(x + 4, y + 4, colW - 8, rowH - 8);

      // Subtle painted bevel catch-light on top/left slab rim
      ctx.fillStyle = 'rgba(255, 250, 240, 0.08)';
      ctx.fillRect(x + 4, y + 4, colW - 8, 4);
      ctx.fillRect(x + 4, y + 4, 4, rowH - 8);

      // Crisp dark ink bottom/right recess
      ctx.fillStyle = 'rgba(8, 10, 18, 0.28)';
      ctx.fillRect(x + 4, y + rowH - 8, colW - 8, 4);
      ctx.fillRect(x + colW - 8, y + 4, 4, rowH - 8);

      // Occasional painterly stone fracture line (Curse of the Dead Gods ink crack)
      if (nextRand() > 0.62) {
        const cx0 = x + 16 + nextRand() * (colW - 36);
        const cy0 = y + 14 + nextRand() * (rowH - 28);
        ctx.strokeStyle = 'rgba(10, 12, 20, 0.42)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx0, cy0);
        ctx.lineTo(cx0 + (nextRand() - 0.5) * 34, cy0 + (nextRand() - 0.5) * 28);
        ctx.lineTo(cx0 + (nextRand() - 0.5) * 52, cy0 + (nextRand() - 0.5) * 44);
        ctx.stroke();
      }
    }
  }

  // Deep inked mortar seams
  ctx.strokeStyle = 'rgba(7, 9, 15, 0.78)';
  ctx.lineWidth = 6;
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
