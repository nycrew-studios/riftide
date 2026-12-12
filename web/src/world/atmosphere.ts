import accents from './palette_frontier.json';
import { frontierKind } from './frontierTerrain';
import type { ArtThemeConfig } from './artTheme';
import type { CompiledVisualManifest } from './mapTypes';
import { HOLLOW_ATMOSPHERE } from './hollow/hollowPalette';

/**
 * Everything about a map's light and air that is not geometry: sky, fog, sun,
 * exposure, the hero's torch, the fog-of-war veil and the post grade.
 * A map's world kit may bring its own; otherwise the art theme decides.
 */
export interface MapAtmosphere {
  background: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** Hemisphere intensity in the straight-down overview camera. */
  overviewHemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  /** Sun position relative to the camera target; the shadow frustum follows the hero. */
  sunPos: [number, number, number];
  exposure: number;
  cameraFar: number;
  /** Whether the directional torch cone starts on. */
  torchFog: boolean;
  /** Multiplier on the hero's torch point light (1 = a dark dungeon, ~0.2 = daylight). */
  heroLightScale: number;
  /** Colour unseen ground is pulled toward. */
  losShroud: string;
  /** How far the hero sees when nothing is in the way, in metres: where the veil starts and where it is full. */
  sightInner: number;
  sightRadius: number;
  bloomThreshold: number;
  bloomStrength: number;
  vignette: number;
  /** Lens blur toward the top and bottom of the frame, in pixels at 1080p (0 = sharp throughout). */
  tiltShift: number;
  /** Strength of the sky reflected in metal (0 = no sky: a vault lit by torches). */
  skyLight: number;
}

const GLB_ATMOSPHERE = {
  background: '#1b2a38',
  fogColor: '#243747',
  fogNear: 105,
  fogFar: 275,
  hemiSky: '#eef6ff',
  hemiGround: '#3e5344',
  hemiIntensity: 1.12,
  cameraFar: 560,
};

export function resolveAtmosphere(
  manifest: Pick<CompiledVisualManifest, 'glbMapUrl' | 'visualKit'> & { name?: string },
  theme: ArtThemeConfig
): MapAtmosphere {
  if (manifest.visualKit === 'hollow') return HOLLOW_ATMOSPHERE;
  if (manifest.visualKit === 'frostveil') {
    return {
      background: '#c5dfef', fogColor: '#bed6ed', fogNear: 41, fogFar: 82,
      hemiSky: '#c0deff', hemiGround: '#7d9fc9', hemiIntensity: 1.65, overviewHemiIntensity: 1.8,
      sunColor: '#fff0da', sunIntensity: 2.45, sunPos: [-24, 26, -14],
      exposure: 1.04, cameraFar: 720, torchFog: false, heroLightScale: 0.12,
      losShroud: '#7196bd', sightInner: 23, sightRadius: 30,
      bloomThreshold: 1.22, bloomStrength: 0.21, vignette: 0.13, tiltShift: 1.35, skyLight: 0.75,
    };
  }

  if (manifest.visualKit) {
    const { sky, ground, sun, shroud, sunIntensity, hemiIntensity, exposure } = accents[manifest.visualKit].air;
    return {
      ...HOLLOW_ATMOSPHERE, background: sky, fogColor: sky, hemiGround: ground,
      hemiSky: sky, sunColor: sun, losShroud: shroud, tiltShift: 0.72,
      sunIntensity, hemiIntensity, exposure, sunPos: [-28, 29, -15],
      bloomThreshold: 0.94, bloomStrength: 0.34, vignette: 0.29,
      // The 268 m crossing needs 530 m of height in the overview at a 30 degree FOV.
      cameraFar: 620,
      heroLightScale: manifest.visualKit === 'iron' ? 0.6 : 0.12,
    };
  }


  const isGlb = Boolean(manifest.glbMapUrl);
  const kind = theme.id === 'chiaroscuro' && !isGlb ? frontierKind(manifest.name) : null;
  const dawn = kind === 'meadow';
  const losShroud =
    theme.id === 'vaultbreakers' ? '#15101d' : theme.id === 'deaths_door' ? '#0e131d' : '#101428';
  return {
    background: isGlb ? GLB_ATMOSPHERE.background : theme.background,
    fogColor: isGlb ? GLB_ATMOSPHERE.fogColor : theme.fogColor,
    fogNear: isGlb ? GLB_ATMOSPHERE.fogNear : theme.fogNear,
    fogFar: isGlb ? GLB_ATMOSPHERE.fogFar : theme.fogFar,
    hemiSky: isGlb ? GLB_ATMOSPHERE.hemiSky : dawn ? '#c8e7ff' : kind ? '#b1c4ed' : theme.hemiSky,
    hemiGround: isGlb ? GLB_ATMOSPHERE.hemiGround : dawn ? '#485653' : theme.hemiGround,
    hemiIntensity: isGlb ? GLB_ATMOSPHERE.hemiIntensity : dawn ? 1.56 : kind ? 1.16 : theme.hemiIntensity,
    overviewHemiIntensity: 1.65,
    sunColor: theme.sunColor,
    sunIntensity: dawn ? 2.20 : kind ? 1.83 : theme.sunIntensity,
    sunPos: theme.sunPos,
    exposure: theme.exposure,
    cameraFar: isGlb ? GLB_ATMOSPHERE.cameraFar : 280,
    torchFog: isGlb ? false : theme.defaultTorchFog,
    heroLightScale: 1,
    losShroud,
    sightInner: 12.5,
    sightRadius: 16.5,
    bloomThreshold: 0.88,
    bloomStrength: 0.36,
    vignette: dawn ? 0.17 : 0.24,
    tiltShift: 0,
    skyLight: 0,
  };
}
