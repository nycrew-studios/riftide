import * as THREE from 'three';
import type { MapAtmosphere } from '../atmosphere';
import type { RoomTag } from '../mapTypes';

/**
 * The "hollow" world kit: a drowned parish in soft daylight, after Death's Door.
 * Muted teal-grey stone, green water, moss, and small loud accents of pink and red.
 */
export const HOLLOW = {
  // Stone
  floor: {
    court: '#91929f',
    camp: '#918f9b',
    yard: '#849891',
    causeway: '#96a4a6',
    pocket: '#829290',
    node: '#928ca4',
    bridge: '#8a6a4c',
  } satisfies Record<RoomTag, string>,
  wallSide: '#7c8c88',
  wallTop: '#a9b6ae',
  wallDark: '#66767a',
  rimTop: '#9fae9f',
  cliff: '#62757a',
  cliffDeep: '#4d6168',
  moss: '#617d49',
  mossBright: '#91a95b',
  // Wood and iron
  wood: '#8b6a4a',
  woodLight: '#a58560',
  woodDark: '#5e4636',
  iron: '#39454a',
  // Life
  foliagePink: '#dc8fa6',
  foliageRose: '#c9627e',
  foliageRed: '#bf4a50',
  foliageGreen: '#6f9a5c',
  foliageDeep: '#4f7a54',
  trunk: '#5b4a48',
  mushroomCap: '#cf4a40',
  mushroomStem: '#eadfc8',
  grass: '#86a862',
  lily: '#6fa26a',
  // Things
  pot: '#b3764e',
  potDark: '#8c5638',
  bronze: '#a8843c',
  cloth: '#e9e2cf',
  lantern: '#ffd08a',
  // Water
  waterDeep: '#3f8274',
  waterShallow: '#79b89f',
  waterFoam: '#e2f1e4',
} as const;

export const HOLLOW_ATMOSPHERE: MapAtmosphere = {
  background: '#8fb0a6',
  fogColor: '#9ab8ad',
  fogNear: 90,
  fogFar: 260,
  hemiSky: '#d2e5ff',
  hemiGround: '#8296aa',
  hemiIntensity: 1.28,
  overviewHemiIntensity: 1.5,
  sunColor: '#ffe6c4',
  sunIntensity: 2.45,
  // From the south-south-west: tops brightest, the south faces the camera sees lit, east faces in shade.
  sunPos: [-22, 33, 17],
  exposure: 1.0,
  cameraFar: 420,
  torchFog: false,
  heroLightScale: 0.12,
  losShroud: '#4c6a69',
  sightInner: 24,
  sightRadius: 30,
  bloomThreshold: 1.25,
  bloomStrength: 0.22,
  vignette: 0.2,
  tiltShift: 1.45,
  skyLight: 0.85,
};

/** Linear RGB triple, as vertex colours want it. */
export type RGB = readonly [number, number, number];

const scratch = new THREE.Color();

export function rgb(hex: string): RGB {
  scratch.set(hex);
  return [scratch.r, scratch.g, scratch.b];
}

export function shade(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export type Rng = () => number;

/** Small deterministic generator: the same map always grows the same moss. */
export function makeRng(seedText: string): Rng {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let s = h >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rand(rng: Rng, lo: number, hi: number): number {
  return lo + (hi - lo) * rng();
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}
