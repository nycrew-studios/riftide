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
    defaultTorchFog: true,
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
    label: 'Vaultbreakers',
    subtitle: 'Warm Weathered Ruins · Golden Fire · Jewel-Bright Spells',
    background: '#17131d',
    fogColor: '#1c1624',
    fogNear: 50,
    fogFar: 118,
    hemiSky: '#b5b8be',
    hemiGround: '#322b24',
    hemiIntensity: 1.02,
    sunColor: '#ffe7c4',
    sunIntensity: 1.58,
    sunPos: [22, 34, 18],
    exposure: 1.04,
    defaultTorchFog: false,
    wallBody: '#7a756d',
    wallCap: '#4d4a44',
    pillarStone: '#857f74',
    pillarRune: '#e0ad48',
    pillarRuneEmissive: 0.48,
    thresholdStone: '#7d7569',
    stoneLight: '#6e6a62',
    brazierIron: '#524b42',
    brazierFlame: '#ff941f',
    brazierCore: '#ffe46e',
    brazierLightColor: '#ff9626',
    tearDormant: '#4ca6ff',
    tearOpen: '#a85cff',
    tearChannel: '#ffb638',
    heroTorchColor: '#ffbe6b',
    aimRingColor: 0x52a8ff,
    roomFloors: {
      start: { base: '#7d7466', alt: '#736a5d' }, // Dusty weathered castle limestone
      fight: { base: '#807668', alt: '#756c5e' }, // Sun-warmed ochre-grey plaza pavers
      side: { base: '#6f6d5d', alt: '#656354' },  // Moss-kissed courtyard stone
      tunnel: { base: '#666560', alt: '#5d5c57' }, // Shaded grey-taupe hallway stone
      exit: { base: '#615a69', alt: '#57505e' },  // Corrupted twilight sanctum stone
    },
    floorCelStrength: 0.14,
    wallCelStrength: 0.22,
    actorCelStrength: 0.24,
    shadowTint: '#261d19',
    baseAoStrength: 0.44,
    pillarRimStrength: 0.16,
    pillarRimColor: '#f2c98d',
    actorRimStrength: 0.44,
    actorRimColor: '#ffe0a8',
    gearRimStrength: 0.48,
    gearRimColor: '#ffdfa8',
    actorFlatShading: false,
    actorInkOutlines: false,
    actorOutlineColor: '#14100d',
    actorOutlineThickness: 0.02,
  },

  deaths_door: {
    id: 'deaths_door',
    label: "Death's Door v2.0",
    subtitle: 'Sculptural Matte Stone · Cool Atmospheric Shadows · Warm Camp & Teal Rupture',
    background: '#222a38',
    fogColor: '#252d3b',
    fogNear: 44,
    fogFar: 108,
    hemiSky: '#a8bdd4',
    hemiGround: '#323c4e',
    hemiIntensity: 1.05,
    sunColor: '#fff2dc',
    sunIntensity: 1.92,
    sunPos: [18, 32, 16],
    exposure: 1.04,
    defaultTorchFog: false,
    wallBody: '#777d87',
    wallCap: '#596370',
    pillarStone: '#747a84',
    pillarRune: '#41d4d1',
    pillarRuneEmissive: 0.55,
    thresholdStone: '#828791',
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
      start: { base: '#787e84', alt: '#71787e' }, // Calm matte slate camp flagstones
      fight: { base: '#747b83', alt: '#6d747d' }, // Quiet low-contrast combat plaza
      side: { base: '#6a7779', alt: '#637072' },  // Cool mossy crystal cove stone
      tunnel: { base: '#616a75', alt: '#5b636e' }, // Shaded cavern passage
      exit: { base: '#666b7c', alt: '#5f6475' },  // Atmospheric Rupture Sanctum stone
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
 * Generates a calm, quiet matte Death's Door flagstone texture:
 * broad low-contrast slate slabs, soft painterly moss/sage washes, restrained mortar grooves.
 */
export function createDeathsDoorFloorTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Muted slate-grey grout base
  ctx.fillStyle = '#a8aeb5';
  ctx.fillRect(0, 0, size, size);

  let seed = 420819;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Large 2x2 calm broad flagstones per 2m tile (Death's Door quiet floor rhythm!)
  const grid = 2;
  const step = size / grid;
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const x = c * step;
      const y = r * step;
      const v = Math.round(212 + (nextRand() - 0.5) * 16);
      ctx.fillStyle = `rgb(${v - 4}, ${v - 1}, ${v + 4})`;
      ctx.fillRect(x + 5, y + 5, step - 10, step - 10);

      // Gentle soft bevel highlight on top-left edge
      ctx.fillStyle = 'rgba(255, 252, 245, 0.14)';
      ctx.fillRect(x + 5, y + 5, step - 10, 5);
      ctx.fillRect(x + 5, y + 5, 5, step - 10);

      // Subtle cool slate recess along bottom-right edge
      ctx.fillStyle = 'rgba(54, 62, 78, 0.18)';
      ctx.fillRect(x + 5, y + step - 10, step - 10, 5);
      ctx.fillRect(x + step - 10, y + 5, 5, step - 10);

      // Broad calm painterly moss/olive wash in occasional corners (never speckled!)
      if (nextRand() > 0.45) {
        const mx = x + 40 + nextRand() * (step - 80);
        const my = y + 40 + nextRand() * (step - 80);
        const rad = 52 + nextRand() * 44;
        const grad = ctx.createRadialGradient(mx, my, 6, mx, my, rad);
        grad.addColorStop(0, 'rgba(104, 126, 86, 0.16)');
        grad.addColorStop(1, 'rgba(104, 126, 86, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(mx, my, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Quiet low-contrast mortar seams (keeps combat telegraphs & silhouettes effortlessly readable)
  ctx.strokeStyle = 'rgba(58, 64, 78, 0.42)';
  ctx.lineWidth = 6;
  for (let i = 0; i <= grid; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
