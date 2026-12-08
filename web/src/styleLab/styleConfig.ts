/**
 * Versioned v2.0 style configuration registry for Riftide Style Lab.
 * Mirrors asset_pipeline/style/{palette_*_v2.json, material_families_v2.json, profiles_v2.json}
 * so biome palettes, material families, and visual profiles switch live without regenerating meshes.
 */

export type StyleProfileId = 'pbr_baseline' | 'deaths_door' | 'hades_accent';
export type LightingScenarioId = 'bright' | 'dark';
export type QualityTierId = 'desktop' | 'mobile';
export type BiomePaletteId = 'cave_camp_v2' | 'autumn_courtyard_v2';

export type MaterialFamilyId =
  | 'stone_moss'
  | 'stone_ruin'
  | 'wood_planks'
  | 'iron_dark'
  | 'crystal_teal'
  | 'lantern_amber'
  | 'actor_hero'
  | 'actor_enemy';

export interface BiomePaletteColors {
  stone: string;
  recess: string;
  highlight: string;
  moss: string;
  wood: string;
  iron: string;
  crystal: string;
  amber: string;
  telegraph: string;
  loot: string;
  water_shallow: string;
  water_deep: string;
  background_bright: string;
  background_dark: string;
  fog_bright: string;
  fog_dark: string;
}

export interface BiomePaletteConfig {
  version: string;
  id: BiomePaletteId;
  name: string;
  colors: BiomePaletteColors;
}

export interface MaterialFamilyConfig {
  paletteRole: keyof BiomePaletteColors;
  recessRole: keyof BiomePaletteColors;
  highlightRole: keyof BiomePaletteColors;
  mossRole: keyof BiomePaletteColors | null;
  emissiveRole?: keyof BiomePaletteColors;
  baseRoughness: number;
  baseMetalness: number;
  worldPatchScale: number;
  worldPatchStrength: number;
  mossUpBias: number;
  mossStrength: number;
  cavityStrength: number;
  edgeCatchStrength: number;
  baseContactHeight: number;
  baseContactStrength: number;
  emissiveIntensity: number;
  rimStrength: number;
}

export interface StyleProfileConfig {
  id: StyleProfileId;
  label: string;
  description: string;
  useStylizedShader: boolean;
  paletteTintStrength: number;
  diffuseSoftness: number;
  diffuseMidpoint: number;
  diffuseContrast: number;
  shadowTintBright: string;
  shadowTintDark: string;
  shadowTintStrength: number;
  warmHighlightTint: string;
  warmHighlightStrength: number;
  edgeCatchMultiplier: number;
  mossMultiplier: number;
  worldPatchMultiplier: number;
  baseContactMultiplier: number;
  rimMultiplier: number;
  emissiveMultiplier: number;
  heightFogHeight: number;
  heightFogStrength: number;
  bloomStrengthDesktop: number;
}

export interface LightingScenarioConfig {
  id: LightingScenarioId;
  label: string;
  exposure: number;
  sunColor: string;
  sunIntensity: number;
  sunPosition: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  lanternIntensity: number;
  lanternDistance: number;
  crystalLightIntensity: number;
  crystalLightDistance: number;
  fogNear: number;
  fogFar: number;
}

export interface QualityTierConfig {
  id: QualityTierId;
  maxDpr: number;
  shadowMapSize: number;
  lodBias: number;
  enableBloom: boolean;
}

export const BIOME_PALETTES: Record<BiomePaletteId, BiomePaletteConfig> = {
  cave_camp_v2: {
    version: '2.0',
    id: 'cave_camp_v2',
    name: 'Ruined Cave Camp',
    colors: {
      stone: '#777D87',
      recess: '#414354',
      highlight: '#A9A9AD',
      moss: '#64764B',
      wood: '#76533E',
      iron: '#525C70',
      crystal: '#41D4D1',
      amber: '#F3AF65',
      telegraph: '#EA665D',
      loot: '#F7D96E',
      water_shallow: '#356F72',
      water_deep: '#1E3A47',
      background_bright: '#7B8C98',
      background_dark: '#252D3B',
      fog_bright: '#8EA1A8',
      fog_dark: '#252D3B',
    },
  },
  autumn_courtyard_v2: {
    version: '2.0',
    id: 'autumn_courtyard_v2',
    name: 'Autumn Courtyard (Swap Demo)',
    colors: {
      stone: '#968A84',
      recess: '#4F404B',
      highlight: '#C7BDB5',
      moss: '#8C6F3E',
      wood: '#6E4434',
      iron: '#484556',
      crystal: '#E08B55',
      amber: '#F7B955',
      telegraph: '#EA4E49',
      loot: '#66E5D4',
      water_shallow: '#5E6B59',
      water_deep: '#313B38',
      background_bright: '#A89382',
      background_dark: '#2D232E',
      fog_bright: '#B8A290',
      fog_dark: '#2D232E',
    },
  },
};

export const MATERIAL_FAMILIES: Record<MaterialFamilyId, MaterialFamilyConfig> = {
  stone_moss: {
    paletteRole: 'stone',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: 'moss',
    baseRoughness: 0.88,
    baseMetalness: 0.02,
    worldPatchScale: 0.28,
    worldPatchStrength: 0.14,
    mossUpBias: 0.62,
    mossStrength: 0.58,
    cavityStrength: 0.32,
    edgeCatchStrength: 0.16,
    baseContactHeight: 0.55,
    baseContactStrength: 0.24,
    emissiveIntensity: 0.0,
    rimStrength: 0.0,
  },
  stone_ruin: {
    paletteRole: 'stone',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: 'moss',
    baseRoughness: 0.90,
    baseMetalness: 0.02,
    worldPatchScale: 0.20,
    worldPatchStrength: 0.10,
    mossUpBias: 0.78,
    mossStrength: 0.16,
    cavityStrength: 0.22,
    edgeCatchStrength: 0.10,
    baseContactHeight: 0.25,
    baseContactStrength: 0.10,
    emissiveIntensity: 0.0,
    rimStrength: 0.0,
  },
  wood_planks: {
    paletteRole: 'wood',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: null,
    baseRoughness: 0.82,
    baseMetalness: 0.04,
    worldPatchScale: 0.45,
    worldPatchStrength: 0.10,
    mossUpBias: 1.0,
    mossStrength: 0.0,
    cavityStrength: 0.28,
    edgeCatchStrength: 0.14,
    baseContactHeight: 0.35,
    baseContactStrength: 0.22,
    emissiveIntensity: 0.0,
    rimStrength: 0.06,
  },
  iron_dark: {
    paletteRole: 'iron',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: null,
    baseRoughness: 0.48,
    baseMetalness: 0.68,
    worldPatchScale: 0.60,
    worldPatchStrength: 0.06,
    mossUpBias: 1.0,
    mossStrength: 0.0,
    cavityStrength: 0.24,
    edgeCatchStrength: 0.26,
    baseContactHeight: 0.25,
    baseContactStrength: 0.16,
    emissiveIntensity: 0.0,
    rimStrength: 0.08,
  },
  crystal_teal: {
    paletteRole: 'crystal',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: null,
    emissiveRole: 'crystal',
    baseRoughness: 0.24,
    baseMetalness: 0.10,
    worldPatchScale: 0.50,
    worldPatchStrength: 0.08,
    mossUpBias: 1.0,
    mossStrength: 0.0,
    cavityStrength: 0.18,
    edgeCatchStrength: 0.34,
    baseContactHeight: 0.35,
    baseContactStrength: 0.20,
    emissiveIntensity: 0.85,
    rimStrength: 0.28,
  },
  lantern_amber: {
    paletteRole: 'amber',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: null,
    emissiveRole: 'amber',
    baseRoughness: 0.28,
    baseMetalness: 0.0,
    worldPatchScale: 0.40,
    worldPatchStrength: 0.0,
    mossUpBias: 1.0,
    mossStrength: 0.0,
    cavityStrength: 0.0,
    edgeCatchStrength: 0.10,
    baseContactHeight: 0.0,
    baseContactStrength: 0.0,
    emissiveIntensity: 1.65,
    rimStrength: 0.15,
  },
  actor_hero: {
    paletteRole: 'iron',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: null,
    baseRoughness: 0.65,
    baseMetalness: 0.18,
    worldPatchScale: 0.40,
    worldPatchStrength: 0.0,
    mossUpBias: 1.0,
    mossStrength: 0.0,
    cavityStrength: 0.15,
    edgeCatchStrength: 0.14,
    baseContactHeight: 0.0,
    baseContactStrength: 0.0,
    emissiveIntensity: 0.0,
    rimStrength: 0.36,
  },
  actor_enemy: {
    paletteRole: 'recess',
    recessRole: 'recess',
    highlightRole: 'highlight',
    mossRole: null,
    baseRoughness: 0.72,
    baseMetalness: 0.12,
    worldPatchScale: 0.40,
    worldPatchStrength: 0.0,
    mossUpBias: 1.0,
    mossStrength: 0.0,
    cavityStrength: 0.18,
    edgeCatchStrength: 0.14,
    baseContactHeight: 0.0,
    baseContactStrength: 0.0,
    emissiveIntensity: 0.0,
    rimStrength: 0.34,
  },
};

export const STYLE_PROFILES: Record<StyleProfileId, StyleProfileConfig> = {
  pbr_baseline: {
    id: 'pbr_baseline',
    label: 'PBR Baseline (Control)',
    description: 'Unmodified MeshStandardMaterial control; zero artistic shader overrides.',
    useStylizedShader: false,
    paletteTintStrength: 0.0,
    diffuseSoftness: 0.0,
    diffuseMidpoint: 0.35,
    diffuseContrast: 1.0,
    shadowTintBright: '#647284',
    shadowTintDark: '#293349',
    shadowTintStrength: 0.0,
    warmHighlightTint: '#FFF4E4',
    warmHighlightStrength: 0.0,
    edgeCatchMultiplier: 0.0,
    mossMultiplier: 0.0,
    worldPatchMultiplier: 0.0,
    baseContactMultiplier: 0.0,
    rimMultiplier: 0.0,
    emissiveMultiplier: 1.0,
    heightFogHeight: 0.0,
    heightFogStrength: 0.0,
    bloomStrengthDesktop: 0.0,
  },
  deaths_door: {
    id: 'deaths_door',
    label: "Death's Door (Primary)",
    description:
      'Primary v2.0 candidate: smooth sculptural matte lighting, cool slate-sage shadows, warm subtle key lift, restrained moss, soft edge catches, calm perimeter mist.',
    useStylizedShader: true,
    paletteTintStrength: 0.58,
    diffuseSoftness: 0.58,
    diffuseMidpoint: 0.34,
    diffuseContrast: 1.12,
    shadowTintBright: '#52677D',
    shadowTintDark: '#26344D',
    shadowTintStrength: 0.48,
    warmHighlightTint: '#FAF0E0',
    warmHighlightStrength: 0.22,
    edgeCatchMultiplier: 0.90,
    mossMultiplier: 1.05,
    worldPatchMultiplier: 1.0,
    baseContactMultiplier: 1.05,
    rimMultiplier: 0.78,
    emissiveMultiplier: 1.18,
    heightFogHeight: 1.45,
    heightFogStrength: 0.14,
    bloomStrengthDesktop: 0.20,
  },
  hades_accent: {
    id: 'hades_accent',
    label: 'Hades II Accent (Secondary)',
    description:
      'Secondary comparison: bold cool-indigo/violet shadow split, crisper stylized diffuse contrast, warm amber highlights, heightened emissive and rim contrast on identical geometry.',
    useStylizedShader: true,
    paletteTintStrength: 0.72,
    diffuseSoftness: 0.16,
    diffuseMidpoint: 0.40,
    diffuseContrast: 1.42,
    shadowTintBright: '#3D337A',
    shadowTintDark: '#1E144D',
    shadowTintStrength: 0.80,
    warmHighlightTint: '#FFD09A',
    warmHighlightStrength: 0.36,
    edgeCatchMultiplier: 1.65,
    mossMultiplier: 0.75,
    worldPatchMultiplier: 1.25,
    baseContactMultiplier: 1.35,
    rimMultiplier: 1.45,
    emissiveMultiplier: 1.75,
    heightFogHeight: 1.35,
    heightFogStrength: 0.16,
    bloomStrengthDesktop: 0.38,
  },
};

/**
 * Locked lighting scenarios: identical light placement, intensity, and exposure across all 3 profiles!
 */
export const LIGHTING_SCENARIOS: Record<LightingScenarioId, LightingScenarioConfig> = {
  bright: {
    id: 'bright',
    label: 'Bright / Soft Daylight Key',
    exposure: 1.06,
    sunColor: '#FFF3DF',
    sunIntensity: 2.35,
    sunPosition: [14, 24, 12],
    hemiSky: '#B8C9D9',
    hemiGround: '#4A525E',
    hemiIntensity: 1.05,
    lanternIntensity: 3.4,
    lanternDistance: 8.5,
    crystalLightIntensity: 2.6,
    crystalLightDistance: 7.5,
    fogNear: 28,
    fogFar: 68,
  },
  dark: {
    id: 'dark',
    label: 'Dark / Cool Cave Lighting',
    exposure: 0.96,
    sunColor: '#AEC4E0',
    sunIntensity: 0.92,
    sunPosition: [14, 24, 12],
    hemiSky: '#566A8A',
    hemiGround: '#1E2534',
    hemiIntensity: 0.72,
    lanternIntensity: 7.5,
    lanternDistance: 11.5,
    crystalLightIntensity: 5.8,
    crystalLightDistance: 10.0,
    fogNear: 22,
    fogFar: 56,
  },
};

export const QUALITY_TIERS: Record<QualityTierId, QualityTierConfig> = {
  desktop: {
    id: 'desktop',
    maxDpr: 2.0,
    shadowMapSize: 2048,
    lodBias: 0,
    enableBloom: true,
  },
  mobile: {
    id: 'mobile',
    maxDpr: 1.25,
    shadowMapSize: 1024,
    lodBias: 1,
    enableBloom: false,
  },
};
