import * as THREE from 'three';
import type { CosmeticSkinPalette } from '../meta/skinsCatalog';

// One set of uniforms per material, shared across its shadow and lighting variants.
const dyes = new WeakMap<THREE.MeshStandardMaterial, {
  uDyeAmount: { value: number };
  uDyePrimary: { value: THREE.Color };
  uDyeSecondary: { value: THREE.Color };
  uDyeAccent: { value: THREE.Color };
}>();

function pigmentHue(target: THREE.Color, hex: string) {
  target.set(hex);
  const luminance = target.r * 0.2126 + target.g * 0.7152 + target.b * 0.0722;
  target.multiplyScalar(1 / Math.max(0.001, luminance));
}

/** Return false for materials without a painted hero atlas. */
export function setAtlasPalette(mat: THREE.MeshStandardMaterial, palette?: CosmeticSkinPalette): boolean {
  const dye = dyes.get(mat);
  if (!dye) return false;
  dye.uDyeAmount.value = palette ? 0.96 : 0;
  if (palette) {
    pigmentHue(dye.uDyePrimary.value, palette.primary);
    pigmentHue(dye.uDyeSecondary.value, palette.secondary);
    pigmentHue(dye.uDyeAccent.value, palette.accent);
  }
  return true;
}

// SPEC-0021 AC-74. The base heroes have one painted texture apiece. Isolate
// neutral plate, olive cloth or blue robes in linear RGB before lighting.
// Warm leather, skin and ink stay in the original painting.
function dyeShader(archetype: string): string {
  const mask = archetype === 'knight'
    ? '1.0 - smoothstep(0.16, 0.40, 1.0 - min(rel.r, min(rel.g, rel.b)))'
    : archetype === 'ranger'
      ? 'smoothstep(0.46, 0.66, rel.g) * smoothstep(0.23, 0.40, rel.g - rel.b)'
      : 'smoothstep(0.15, 0.40, rel.b - max(rel.r, rel.g))';
  const tones = archetype === 'knight' ? '0.002, 0.014, 0.026, 0.09'
    : archetype === 'ranger' ? '0.012, 0.075, 0.17, 0.29' : '0.016, 0.052, 0.083, 0.17';
  return /* glsl */ `
  if (uDyeAmount > 0.0) {
    vec3 rel = atlas.rgb / max(0.001, value);
    float cloth = ${mask};
    vec4 tones = vec4(${tones});
    vec3 dye = mix(uDyeSecondary, uDyePrimary, smoothstep(tones.x, tones.y, value));
    dye = mix(dye, uDyeAccent, smoothstep(tones.z, tones.w, value));
    float paintedLuma = dot(pigment, vec3(0.2126, 0.7152, 0.0722));
    pigment = mix(pigment, paintedLuma * dye, uDyeAmount * cloth);
  }
`;
}

/**
 * The base pack's low-value atlases lose their folds in the unlit vault.
 * Restore the midtones in linear space before applying skin tints and lighting.
 * Leave the separate gear and emissive atlases alone.
 */
export function gradeActorAtlas(mat: THREE.MeshStandardMaterial, archetype: string, heroBody = false) {
  const family = mat.userData.material_family;
  if (!mat.map || mat.userData.style_version !== '3.0_hades') return;
  if (family !== 'cloth_cloak' && family !== 'enemy_chitin') return;

  const knight = archetype === 'knight';
  const enemy = family === 'enemy_chitin';
  const dye = heroBody && !enemy ? {
    uDyeAmount: { value: 0 },
    uDyePrimary: { value: new THREE.Color() },
    uDyeSecondary: { value: new THREE.Color() },
    uDyeAccent: { value: new THREE.Color() },
  } : null;
  if (dye) dyes.set(mat, dye);
  const gain = knight ? 1.12 : enemy && archetype !== 'barbarian' ? 0.86 : 0.24;
  if (enemy) mat.metalness = Math.min(mat.metalness, 0.62);
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '_atlas' + (dye ? '_dye_' + archetype : '');
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    shader.uniforms.uAtlasGain = { value: gain };
    if (dye) Object.assign(shader.uniforms, dye);
    shader.fragmentShader = /* glsl */ `
uniform float uAtlasGain;
${dye ? 'uniform float uDyeAmount; uniform vec3 uDyePrimary, uDyeSecondary, uDyeAccent;' : ''}
` + shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
#ifdef USE_MAP
  vec4 atlas = texture2D( map, vMapUv );
  // Preserve hue and ink blacks. The gain falls away at bright trim and highlights.
  float value = max( atlas.r, max( atlas.g, atlas.b ) );
  float rolloff = 1.0 - smoothstep(0.0, 0.54, value);
  vec3 pigment = atlas.rgb * (1.0 + uAtlasGain * rolloff * inversesqrt(0.002 + value));
  ${dye ? dyeShader(archetype) : ''}
  diffuseColor *= vec4( pigment, atlas.a );
#endif
`);
  };
}
