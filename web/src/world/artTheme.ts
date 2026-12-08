import * as THREE from 'three';
import type { RoomRole } from './mapTypes';

export type ArtStyleId = 'chiaroscuro' | 'vaultbreakers' | 'deaths_door';

export interface ArtThemeConfig {
  id: ArtStyleId;
  label: string;
  subtitle: string;
  background: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  exposure: number;
  defaultTorchFog: boolean;
  // Architectural palette
  wallBody: string;
  wallCap: string;
  pillarStone: string;
  pillarRune: string;
  pillarRuneEmissive: number;
  thresholdStone: string;
  stoneLight: string;
  brazierIron: string;
  brazierFlame: string;
  brazierCore: string;
  brazierLightColor: string;
  tearDormant: string;
  tearOpen: string;
  tearChannel: string;
  heroTorchColor: string;
  aimRingColor: number;
  roomFloors: Record<RoomRole, { base: string; alt: string }>;
  // Shader parameters
  floorCelStrength: number;
  wallCelStrength: number;
  actorCelStrength: number;
  shadowTint: string;
  baseAoStrength: number;
  pillarRimStrength: number;
  pillarRimColor: string;
  actorRimStrength: number;
  actorRimColor: string;
  gearRimStrength: number;
  gearRimColor: string;
  actorFlatShading: boolean;
  actorInkOutlines: boolean;
  actorOutlineColor: string;
  actorOutlineThickness: number;
}

export const ART_THEMES: Record<ArtStyleId, ArtThemeConfig> = {
  chiaroscuro: {
    id: 'chiaroscuro',
    label: 'Chiaroscuro Torch-Ink',
    subtitle: 'Curse of the Dead Gods + Albion PvP Clarity',
    background: '#08090f',
    fogColor: '#08090f',
    fogNear: 46,
    fogFar: 108,
    hemiSky: '#94addf',
    hemiGround: '#15192e',
    hemiIntensity: 0.90,
    sunColor: '#ffdfba',
    sunIntensity: 1.52,
    sunPos: [18, 34, 20],
    exposure: 1.08,
    defaultTorchFog: false,
    wallBody: '#3f4a63',
    wallCap: '#252e42',
    pillarStone: '#4b5875',
    pillarRune: '#c99844',
    pillarRuneEmissive: 0.28,
    thresholdStone: '#53607d',
    stoneLight: '#495672',
    brazierIron: '#252a36',
    brazierFlame: '#ff902b',
    brazierCore: '#ffdc73',
    brazierLightColor: '#ff9633',
    tearDormant: '#2ee8a5',
    tearOpen: '#5cf0ff',
    tearChannel: '#f5c75d',
    heroTorchColor: '#ff9e42',
    aimRingColor: 0x38bdf8,
    roomFloors: {
      start: { base: '#3d465c', alt: '#353e52' },
      fight: { base: '#364056', alt: '#2f384c' },
      side: { base: '#3b3754', alt: '#332f4a' },
      tunnel: { base: '#30414b', alt: '#293841' },
      exit: { base: '#40364a', alt: '#372e40' },
    },
    floorCelStrength: 0.45,
    wallCelStrength: 0.72,
    actorCelStrength: 0.78,
    shadowTint: '#171936',
    baseAoStrength: 0.46,
    pillarRimStrength: 0.14,
    pillarRimColor: '#8ba4cf',
    actorRimStrength: 0.44,
    actorRimColor: '#ffd9a0',
    gearRimStrength: 0.48,
    gearRimColor: '#ffe3b3',
    actorFlatShading: true,
    actorInkOutlines: true,
    actorOutlineColor: '#06070c',
    actorOutlineThickness: 0.042,
  },

  vaultbreakers: {
    id: 'vaultbreakers',
    label: 'Painted Rupture (Hades / Vaultbreakers)',
    subtitle: 'Hand-Painted Warm Ruins · Dramatic Shadows · Golden Fire · Jewel-Bright Spells',
    background: '#14101a',
    fogColor: '#181220',
    fogNear: 56,
    fogFar: 136,
    hemiSky: '#b7b3c4',
    hemiGround: '#2c2220',
    hemiIntensity: 0.96,
    sunColor: '#ffe4bc',
    sunIntensity: 1.78,
    sunPos: [20, 34, 16],
    exposure: 1.05,
    defaultTorchFog: false,
    wallBody: '#8a7e6e',
    wallCap: '#4e4640',
    pillarStone: '#8c8070',
    pillarRune: '#e5b04a',
    pillarRuneEmissive: 0.55,
    thresholdStone: '#847868',
    stoneLight: '#756b5e',
    brazierIron: '#48403a',
    brazierFlame: '#ff901c',
    brazierCore: '#ffe678',
    brazierLightColor: '#ff982b',
    tearDormant: '#38b6ff',
    tearOpen: '#a85cff',
    tearChannel: '#ffb638',
    heroTorchColor: '#ffbe6b',
    aimRingColor: 0x52b4ff,
    roomFloors: {
      start: { base: '#8c7f6c', alt: '#827664' }, // Warm sunlit hand-painted castle sandstone
      fight: { base: '#8a7c69', alt: '#7f7260' }, // Sun-warmed ochre-grey combat flagstones
      side: { base: '#737668', alt: '#696c5e' },  // Moss-kissed teal crystal shrine stone
      tunnel: { base: '#696562', alt: '#605c59' }, // Shaded warm taupe hallway stone
      exit: { base: '#685c70', alt: '#5d5265' },  // Corrupted twilight sanctum stone
    },
    floorCelStrength: 0.22,
    wallCelStrength: 0.34,
    actorCelStrength: 0.36,
    shadowTint: '#221728',
    baseAoStrength: 0.46,
    pillarRimStrength: 0.20,
    pillarRimColor: '#f5cc8c',
    actorRimStrength: 0.50,
    actorRimColor: '#ffe1a6',
    gearRimStrength: 0.54,
    gearRimColor: '#ffe1a6',
    actorFlatShading: false,
    actorInkOutlines: true,
    actorOutlineColor: '#161015',
    actorOutlineThickness: 0.022,
  },

  deaths_door: {
    id: 'deaths_door',
    label: "Death's Door v2.0",
    subtitle: 'Sculptural Matte Stone · Cool Atmospheric Shadows · Warm Camp & Teal Rupture',
    background: '#19202c',
    fogColor: '#1b2230',
    fogNear: 56,
    fogFar: 138,
    hemiSky: '#b0c4db',
    hemiGround: '#2f3848',
    hemiIntensity: 1.02,
    sunColor: '#fff1d6',
    sunIntensity: 1.98,
    sunPos: [18, 34, 15],
    exposure: 1.06,
    defaultTorchFog: false,
    wallBody: '#767a6e',
    wallCap: '#596370',
    pillarStone: '#747a84',
    pillarRune: '#41d4d1',
    pillarRuneEmissive: 0.0,
    thresholdStone: '#787b6f',
    stoneLight: '#6e7580',
    brazierIron: '#485163',
    brazierFlame: '#f3af65',
    brazierCore: '#fff0b3',
    brazierLightColor: '#f3af65',
    tearDormant: '#41d4d1',
    tearOpen: '#6cf5f2',
    tearChannel: '#f3af65',
    heroTorchColor: '#f3af65',
    aimRingColor: 0x41d4d1,
    roomFloors: {
      start: { base: '#969a84', alt: '#90947e' }, // Calm weathered olive-sage sculpted flagstones
      fight: { base: '#929681', alt: '#8c907b' }, // Quiet low-contrast combat plaza
      side: { base: '#7f8c83', alt: '#78857c' },  // Cool mossy crystal shrine stone
      tunnel: { base: '#78807b', alt: '#717974' }, // Shaded cavern passage
      exit: { base: '#7f838b', alt: '#787c84' },  // Atmospheric Rupture Sanctum stone
    },
    floorCelStrength: 0.0,
    wallCelStrength: 0.0,
    actorCelStrength: 0.0,
    shadowTint: '#2a3852',
    baseAoStrength: 0.34,
    pillarRimStrength: 0.12,
    pillarRimColor: '#b9c6d6',
    actorRimStrength: 0.36,
    actorRimColor: '#f7ead6',
    gearRimStrength: 0.38,
    gearRimColor: '#f7ead6',
    actorFlatShading: false,
    actorInkOutlines: false,
    actorOutlineColor: '#1a202c',
    actorOutlineThickness: 0.0,
  },
};

export function resolveArtStyle(defaultStyle: ArtStyleId = 'chiaroscuro'): ArtStyleId {
  if (typeof window === 'undefined') return defaultStyle;
  const params = new URLSearchParams(window.location.search);
  const q = params.get('style')?.toLowerCase();
  if (q === 'deaths_door' || q === 'dd' || q === 'v2') return 'deaths_door';
  if (q === 'vaultbreakers' || q === 'vb') return 'vaultbreakers';
  if (q === 'chiaroscuro' || q === 'ink') return 'chiaroscuro';
  const attr = document.documentElement.dataset.artStyle;
  if (attr === 'deaths_door' || attr === 'vaultbreakers' || attr === 'chiaroscuro') return attr;
  return defaultStyle;
}

export function getArtTheme(style: ArtStyleId): ArtThemeConfig {
  return ART_THEMES[style] ?? ART_THEMES.chiaroscuro;
}

/**
 * Generates an authentic Vaultbreakers warm weathered-cobblestone texture:
 * rounded earthy stone slabs, dusty sepia mortar, subtle stone wear & sparse corner moss.
 */
export function createVaultbreakersFloorTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Warm dusty earth base underneath stone pavers
  ctx.fillStyle = '#998977';
  ctx.fillRect(0, 0, size, size);

  let seed = 918273;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const rows = 3;
  const cols = 3;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offsetX = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offsetX;
      const y = r * rowH;
      const v = Math.round(184 + (nextRand() - 0.5) * 32);
      ctx.fillStyle = `rgb(${v + 8}, ${v + 1}, ${v - 9})`;
      ctx.fillRect(x + 6, y + 6, colW - 12, rowH - 12);

      // Soft warm sunlit stone shoulder highlight
      ctx.fillStyle = 'rgba(255, 238, 206, 0.16)';
      ctx.fillRect(x + 6, y + 6, colW - 12, 6);
      ctx.fillRect(x + 6, y + 6, 6, rowH - 12);

      // Warm dark-chocolate bottom-right paver recess
      ctx.fillStyle = 'rgba(34, 24, 16, 0.30)';
      ctx.fillRect(x + 6, y + rowH - 12, colW - 12, 6);
      ctx.fillRect(x + colW - 12, y + 6, 6, rowH - 12);

      // Subtle weathered crack line
      if (nextRand() > 0.55) {
        const cx0 = x + 22 + nextRand() * (colW - 44);
        const cy0 = y + 22 + nextRand() * (rowH - 44);
        ctx.strokeStyle = 'rgba(36, 26, 18, 0.32)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx0, cy0);
        ctx.lineTo(cx0 + (nextRand() - 0.5) * 38, cy0 + (nextRand() - 0.5) * 34);
        ctx.stroke();
      }

      // Sparse dark-olive moss speck in recessed joint
      if (nextRand() > 0.72) {
        const mx = x + 8 + nextRand() * 24;
        const my = y + 8 + nextRand() * 24;
        const grad = ctx.createRadialGradient(mx, my, 2, mx, my, 16);
        grad.addColorStop(0, 'rgba(62, 92, 42, 0.36)');
        grad.addColorStop(1, 'rgba(62, 92, 42, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(mx, my, 16, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Deep earthy brown stone seams
  ctx.strokeStyle = 'rgba(32, 23, 16, 0.72)';
  ctx.lineWidth = 8;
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

/**
 * Generates seamless 1024x1024 organic weathered diagonal flagstone albedo + bump textures
 * for Death's Door v2.0:
 *  - Large 45°-rotated weathered stone slabs with hand-chipped wobbly meandering seams
 *  - Dark recessed cracks with warm sunlit ochre-tan beveled highlight lips
 *  - Faint weathered sub-stone masonry ghosting & soft olive-slate painterly washes
 *  - Matching height/bump map so directional light catches chipped slab edges naturally
 */
export function createDeathsDoorFloorTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;
  const size = 1024;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctx = albedoCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');
  if (!ctx || !bctx) return null;

  let seed = 420819;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Base warm weathered olive-slate stone tone
  ctx.fillStyle = '#aeb09c';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#c4c4c4';
  bctx.fillRect(0, 0, size, size);

  const half = size * 0.25; // 256px half-diagonal -> 512px pitch -> 8 seamless diamond slabs per 1024 tile
  const wraps: [number, number][] = [];
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      wraps.push([ox, oy]);
    }
  }

  // 1. Paint each of the 8 unique diagonal diamond slabs with subtle tonal shift + faint weathered sub-masonry ghosting
  const slabCenters: [number, number][] = [];
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      if ((gx + gy) % 2 === 0) {
        slabCenters.push([gx * half, gy * half]);
      }
    }
  }

  const drawWrappedDiamond = (
    targetCtx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    drawFn: (dx: number, dy: number) => void
  ) => {
    for (const [ox, oy] of wraps) {
      const px = cx + ox;
      const py = cy + oy;
      if (px + r < -20 || px - r > size + 20 || py + r < -20 || py - r > size + 20) continue;
      targetCtx.save();
      targetCtx.translate(px, py);
      drawFn(px, py);
      targetCtx.restore();
    }
  };

  for (const [cx, cy] of slabCenters) {
    const toneShift = Math.round((nextRand() - 0.5) * 18);
    const rCol = 176 + toneShift;
    const gCol = 178 + toneShift + Math.round((nextRand() - 0.5) * 6);
    const bCol = 156 + toneShift + Math.round((nextRand() - 0.5) * 8);

    // Pre-generate faint weathered sub-stone ghost pavers (rotated 45° inside each big slab)
    const ghostBlocks: { x: number; y: number; w: number; h: number; alpha: number; dark: boolean }[] = [];
    const subRows = 4;
    const subCols = 3;
    const innerSpan = half * 1.24;
    const bh = innerSpan / subRows;
    const bw = innerSpan / subCols;
    for (let sr = 0; sr < subRows; sr++) {
      const rowOff = (sr % 2) * (bw * 0.42);
      for (let sc = -1; sc <= subCols; sc++) {
        if (nextRand() < 0.25) continue;
        ghostBlocks.push({
          x: -innerSpan * 0.5 + sc * bw + rowOff + (nextRand() - 0.5) * 8,
          y: -innerSpan * 0.5 + sr * bh + (nextRand() - 0.5) * 6,
          w: bw * (0.76 + nextRand() * 0.18),
          h: bh * (0.74 + nextRand() * 0.18),
          alpha: 0.045 + nextRand() * 0.055,
          dark: nextRand() > 0.35,
        });
      }
    }

    // Painterly organic olive/slate wash blotches
    const washes: { x: number; y: number; rad: number; warm: boolean; alpha: number }[] = [];
    for (let w = 0; w < 3; w++) {
      washes.push({
        x: (nextRand() - 0.5) * half * 0.9,
        y: (nextRand() - 0.5) * half * 0.9,
        rad: 75 + nextRand() * 95,
        warm: nextRand() > 0.48,
        alpha: 0.08 + nextRand() * 0.07,
      });
    }

    // Sparse delicate pale surface scuffs near slab rims
    const scuffs: { x0: number; y0: number; dx: number; dy: number }[] = [];
    for (let s = 0; s < 3; s++) {
      const ang = nextRand() * Math.PI * 2;
      const dist = half * (0.58 + nextRand() * 0.22);
      scuffs.push({
        x0: Math.cos(ang) * dist,
        y0: Math.sin(ang) * dist,
        dx: (nextRand() - 0.5) * 52,
        dy: (nextRand() - 0.5) * 52,
      });
    }

    drawWrappedDiamond(ctx, cx, cy, half + 12, () => {
      ctx.beginPath();
      ctx.moveTo(0, -half);
      ctx.lineTo(half, 0);
      ctx.lineTo(0, half);
      ctx.lineTo(-half, 0);
      ctx.closePath();
      ctx.fillStyle = `rgb(${rCol}, ${gCol}, ${bCol})`;
      ctx.fill();
      ctx.clip();

      // Subtle top-to-bottom natural directional patina gradient inside slab
      const grad = ctx.createLinearGradient(-half * 0.6, -half * 0.6, half * 0.6, half * 0.6);
      grad.addColorStop(0.0, 'rgba(214, 214, 190, 0.10)');
      grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.0)');
      grad.addColorStop(1.0, 'rgba(58, 62, 52, 0.12)');
      ctx.fillStyle = grad;
      ctx.fillRect(-half, -half, half * 2, half * 2);

      // Faint weathered sub-stone masonry ghosting (45° aligned inside slab)
      ctx.save();
      ctx.rotate(Math.PI * 0.25);
      for (const gb of ghostBlocks) {
        ctx.fillStyle = gb.dark
          ? `rgba(68, 72, 58, ${gb.alpha.toFixed(3)})`
          : `rgba(218, 216, 192, ${(gb.alpha * 0.75).toFixed(3)})`;
        ctx.fillRect(gb.x, gb.y, gb.w, gb.h);
        ctx.strokeStyle = `rgba(52, 56, 46, ${(gb.alpha * 0.85).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.strokeRect(gb.x, gb.y, gb.w, gb.h);
      }
      ctx.restore();

      // Broad calm olive / warm earth washes
      for (const ws of washes) {
        const wg = ctx.createRadialGradient(ws.x, ws.y, 8, ws.x, ws.y, ws.rad);
        const col = ws.warm ? `164, 152, 114` : `98, 116, 86`;
        wg.addColorStop(0, `rgba(${col}, ${ws.alpha.toFixed(3)})`);
        wg.addColorStop(1, `rgba(${col}, 0.0)`);
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.arc(ws.x, ws.y, ws.rad, 0, Math.PI * 2);
        ctx.fill();
      }

      // Delicate pale diagonal surface scuffs
      ctx.strokeStyle = 'rgba(225, 222, 198, 0.20)';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      for (const sc of scuffs) {
        ctx.beginPath();
        ctx.moveTo(sc.x0, sc.y0);
        ctx.lineTo(sc.x0 + sc.dx, sc.y0 + sc.dy);
        ctx.stroke();
      }
    });

    // Subtle stone relief in bump map for sub-masonry ghosting
    drawWrappedDiamond(bctx, cx, cy, half + 12, () => {
      bctx.beginPath();
      bctx.moveTo(0, -half);
      bctx.lineTo(half, 0);
      bctx.lineTo(0, half);
      bctx.lineTo(-half, 0);
      bctx.closePath();
      const bVal = 196 + Math.round(toneShift * 0.45);
      bctx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bctx.fill();
      bctx.clip();

      bctx.save();
      bctx.rotate(Math.PI * 0.25);
      for (const gb of ghostBlocks) {
        bctx.strokeStyle = 'rgba(130, 130, 130, 0.22)';
        bctx.lineWidth = 2.5;
        bctx.strokeRect(gb.x, gb.y, gb.w, gb.h);
      }
      bctx.restore();
    });
  }

  // 2. Build organic hand-chipped wobbly seam polylines along all 16 unique diamond edges
  // Each diamond center (cx, cy) owns its 2 south-facing edges:
  //   SE edge: (cx + half, cy) -> (cx, cy + half)
  //   SW edge: (cx - half, cy) -> (cx, cy + half)
  type Pt = [number, number];
  const makeOrganicEdge = (x0: number, y0: number, x1: number, y1: number): Pt[] => {
    const steps = 14;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len;
    const ny = dx / len;
    const pts: Pt[] = [];
    let wobble = 0;
    const phase = nextRand() * Math.PI * 2;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const env = Math.sin(t * Math.PI); // pinned cleanly to 0 at corners so intersections meet tightly
      const wave = Math.sin(t * Math.PI * 2.5 + phase) * 5.2;
      const chip = (nextRand() - 0.5) * 7.5;
      wobble = wobble * 0.45 + (wave + chip) * 0.55;
      const disp = wobble * env;
      pts.push([x0 + dx * t + nx * disp, y0 + dy * t + ny * disp]);
    }
    return pts;
  };

  const seamEdges: { pts: Pt[]; nx: number; ny: number; chips: Pt[] }[] = [];
  const vertices: Pt[] = [];
  for (const [cx, cy] of slabCenters) {
    vertices.push([cx, cy + half]);
    vertices.push([cx + half, cy]);
    const pairs: [number, number, number, number][] = [
      [cx + half, cy, cx, cy + half],
      [cx - half, cy, cx, cy + half],
    ];
    for (const [x0, y0, x1, y1] of pairs) {
      const pts = makeOrganicEdge(x0, y0, x1, y1);
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      const chips: Pt[] = [];
      // 1-2 subtle edge chips along each slab seam
      for (let c = 0; c < 2; c++) {
        if (nextRand() > 0.35) {
          const idx = 3 + Math.floor(nextRand() * (pts.length - 6));
          chips.push(pts[idx]);
        }
      }
      seamEdges.push({ pts, nx: -dy / len, ny: dx / len, chips });
    }
  }

  const strokePolylineWrapped = (
    targetCtx: CanvasRenderingContext2D,
    pts: Pt[],
    shiftX: number,
    shiftY: number,
    style: string,
    width: number
  ) => {
    targetCtx.strokeStyle = style;
    targetCtx.lineWidth = width;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    for (const [ox, oy] of wraps) {
      targetCtx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i][0] + ox + shiftX;
        const py = pts[i][1] + oy + shiftY;
        if (i === 0) targetCtx.moveTo(px, py);
        else targetCtx.lineTo(px, py);
      }
      targetCtx.stroke();
    }
  };

  // Pass A: Soft bevel lip highlights (warm sunlit ochre-tan on lower-right lip, pale olive on upper-left lip)
  for (const edge of seamEdges) {
    strokePolylineWrapped(ctx, edge.pts, 4.5, 4.5, 'rgba(202, 180, 128, 0.56)', 6.5);
    strokePolylineWrapped(ctx, edge.pts, -3.5, -3.5, 'rgba(210, 212, 188, 0.32)', 5.2);
    // Raised bevel rim in bump map
    strokePolylineWrapped(bctx, edge.pts, 5.0, 5.0, 'rgba(236, 236, 236, 0.72)', 7.0);
    strokePolylineWrapped(bctx, edge.pts, -4.5, -4.5, 'rgba(228, 228, 228, 0.62)', 6.5);
  }

  // Pass B: Soft recessed shadow shoulder & deep dark hand-chipped organic crack core
  for (const edge of seamEdges) {
    strokePolylineWrapped(ctx, edge.pts, 0, 0, 'rgba(54, 48, 38, 0.58)', 9.5);
    strokePolylineWrapped(ctx, edge.pts, 0, 0, 'rgba(26, 24, 21, 0.92)', 4.2);

    strokePolylineWrapped(bctx, edge.pts, 0, 0, 'rgba(72, 72, 72, 0.85)', 11.0);
    strokePolylineWrapped(bctx, edge.pts, 0, 0, 'rgba(18, 18, 18, 1.0)', 4.8);

    // Subtle edge-chip notches along seams
    for (const [cx, cy] of edge.chips) {
      for (const [ox, oy] of wraps) {
        ctx.fillStyle = 'rgba(34, 30, 25, 0.72)';
        ctx.beginPath();
        ctx.ellipse(cx + ox, cy + oy, 6.5, 3.8, 0.7, 0, Math.PI * 2);
        ctx.fill();

        bctx.fillStyle = 'rgba(36, 36, 36, 0.9)';
        bctx.beginPath();
        bctx.ellipse(cx + ox, cy + oy, 7.0, 4.2, 0.7, 0, Math.PI * 2);
        bctx.fill();
      }
    }
  }

  // Pass C: Slightly widened dark weathered notch where 4 slab corners meet (signature Reference-2 look!)
  for (const [vx, vy] of vertices) {
    for (const [ox, oy] of wraps) {
      const px = vx + ox;
      const py = vy + oy;
      if (px < -24 || px > size + 24 || py < -24 || py > size + 24) continue;
      ctx.fillStyle = 'rgba(26, 23, 19, 0.86)';
      ctx.beginPath();
      ctx.moveTo(px, py - 9);
      ctx.lineTo(px + 9, py);
      ctx.lineTo(px, py + 9);
      ctx.lineTo(px - 9, py);
      ctx.closePath();
      ctx.fill();

      bctx.fillStyle = 'rgba(14, 14, 14, 1.0)';
      bctx.beginPath();
      bctx.arc(px, py, 8.5, 0, Math.PI * 2);
      bctx.fill();
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;

  return { map, bumpMap };
}

export function createDeathsDoorFloorTexture(): THREE.CanvasTexture | null {
  return createDeathsDoorFloorTextures()?.map ?? null;
}
