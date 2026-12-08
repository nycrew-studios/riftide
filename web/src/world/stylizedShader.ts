import * as THREE from 'three';
import type { CutawayUniforms } from './cutaway';
import type { LosUniforms } from './losOcclusion';

export interface ChiaroscuroShaderOptions {
  /** Optional Bayer 4x4 camera-to-hero cutaway uniforms for walls & pillars */
  cutaway?: CutawayUniforms;
  /** Optional Vaultbreakers-style 2D raycasted LOS wall & rock occlusion uniforms */
  los?: LosUniforms;
  /** Minimum ambient visibility inside occluded zones (default 0.05) */
  losMinAmbient?: number;
  /** Enable per-instance vec4 `aInstEmissive` attribute for hit-flash & poise glow */
  instancedEmissive?: boolean;
  /** 0..1 strength of the stepped 2.5-band cel-shading contrast */
  celStrength?: number;
  /** Subtle painterly world-space warm/cool tonal variation (0..0.25) */
  painterlyPatch?: number;
  /** World-space height (m) over which base-contact AO darkens architecture */
  baseAoHeight?: number;
  /** 0..1 darkness of base-contact AO at y = 0 */
  baseAoStrength?: number;
  /** 0..1 Fresnel rim light strength (ideal on actors & gear) */
  rimStrength?: number;
  /** Hex color for Fresnel rim highlight */
  rimColor?: string;
  /** Cool indigo/plum tint injected into deep shadows */
  shadowTint?: string;
  /** Cache key suffix to distinguish shader variants cleanly */
  variantTag?: string;
}

const BAYER_HELPER_GLSL = /* glsl */ `
float cutawayBayer4x4( vec2 fragCoord ) {
  vec2 p = mod( floor( fragCoord ), 4.0 );
  int x = int( p.x );
  int y = int( p.y );
  int idx = y * 4 + x;
  if ( idx == 0 ) return 0.0 / 16.0;
  if ( idx == 1 ) return 8.0 / 16.0;
  if ( idx == 2 ) return 2.0 / 16.0;
  if ( idx == 3 ) return 10.0 / 16.0;
  if ( idx == 4 ) return 12.0 / 16.0;
  if ( idx == 5 ) return 4.0 / 16.0;
  if ( idx == 6 ) return 14.0 / 16.0;
  if ( idx == 7 ) return 6.0 / 16.0;
  if ( idx == 8 ) return 3.0 / 16.0;
  if ( idx == 9 ) return 11.0 / 16.0;
  if ( idx == 10 ) return 1.0 / 16.0;
  if ( idx == 11 ) return 9.0 / 16.0;
  if ( idx == 12 ) return 15.0 / 16.0;
  if ( idx == 13 ) return 7.0 / 16.0;
  if ( idx == 14 ) return 13.0 / 16.0;
  return 5.0 / 16.0;
}
`;

/**
 * Unified Riftide Chiaroscuro Torch-Ink + PvP Clarity shader enhancer.
 * Composes stepped 2.5-band cel shading, cool shadow temperature shift,
 * world-space base contact AO, Fresnel rim lighting, optional Bayer cutaway,
 * and optional per-instance emissive flash in a single MeshStandardMaterial pass.
 */
export function applyChiaroscuroShader(
  material: THREE.MeshStandardMaterial,
  opts: ChiaroscuroShaderOptions = {}
): THREE.MeshStandardMaterial {
  const hasCutaway = Boolean(opts.cutaway);
  const hasLos = Boolean(opts.los);
  const losMinAmbient = opts.losMinAmbient ?? 0.05;
  const hasInstEmissive = Boolean(opts.instancedEmissive);
  const celStrength = opts.celStrength ?? 0.65;
  const painterlyPatch = opts.painterlyPatch ?? 0.0;
  const baseAoHeight = opts.baseAoHeight ?? 0.0;
  const baseAoStrength = opts.baseAoStrength ?? 0.0;
  const rimStrength = opts.rimStrength ?? 0.0;
  const rimColor = new THREE.Color(opts.rimColor ?? '#ffd89e');
  const shadowTint = new THREE.Color(opts.shadowTint ?? '#191d38');

  const needsWorldPos = hasCutaway || hasLos || baseAoHeight > 0.001 || painterlyPatch > 0.001;

  material.customProgramCacheKey = () =>
    [
      'riftide-chiaroscuro-v3',
      hasCutaway ? 'cw1' : 'cw0',
      hasLos ? 'los1' : 'los0',
      hasInstEmissive ? 'ie1' : 'ie0',
      baseAoHeight > 0.001 ? 'ao1' : 'ao0',
      painterlyPatch > 0.001 ? 'pp1' : 'pp0',
      rimStrength > 0.001 ? 'rm1' : 'rm0',
      material.vertexColors ? 'vc1' : 'vc0',
      opts.variantTag ?? '',
    ].join('_');

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCelStrength = { value: celStrength };
    shader.uniforms.uPainterlyPatch = { value: painterlyPatch };
    shader.uniforms.uBaseAoHeight = { value: baseAoHeight };
    shader.uniforms.uBaseAoStrength = { value: baseAoStrength };
    shader.uniforms.uRimStrength = { value: rimStrength };
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uShadowTint = { value: shadowTint };

    if (opts.cutaway) {
      shader.uniforms.uHeroPos = opts.cutaway.uHeroPos;
      shader.uniforms.uCameraPos = opts.cutaway.uCameraPos;
      shader.uniforms.uCutawayRadius = opts.cutaway.uCutawayRadius;
      shader.uniforms.uEnabled = opts.cutaway.uEnabled;
    }
    if (opts.los) {
      shader.uniforms.uLosTex = opts.los.uLosTex;
      shader.uniforms.uLosBounds = opts.los.uLosBounds;
      shader.uniforms.uLosEnabled = opts.los.uLosEnabled;
      shader.uniforms.uLosShroudColor = opts.los.uLosShroudColor;
      shader.uniforms.uChLosMinAmbient = { value: losMinAmbient };
    }

    // ---- Vertex shader injections ----
    let vCommon = '#include <common>\n';
    if (needsWorldPos) {
      vCommon += 'varying vec3 vStylizedWorldPos;\n';
    }
    if (hasInstEmissive) {
      vCommon += 'attribute vec4 aInstEmissive;\nvarying vec4 vInstEmissive;\n';
    }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', vCommon);

    if (hasInstEmissive) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvInstEmissive = aInstEmissive;'
      );
    }

    if (needsWorldPos) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
#include <worldpos_vertex>
{
  vec4 stWorldPos = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    stWorldPos = batchingMatrix * stWorldPos;
  #endif
  #ifdef USE_INSTANCING
    stWorldPos = instanceMatrix * stWorldPos;
  #endif
  stWorldPos = modelMatrix * stWorldPos;
  vStylizedWorldPos = stWorldPos.xyz;
}
`
      );
    }

    // ---- Fragment shader injections ----
    let fCommon = /* glsl */ `
#include <common>
uniform float uCelStrength;
uniform float uPainterlyPatch;
uniform float uBaseAoHeight;
uniform float uBaseAoStrength;
uniform float uRimStrength;
uniform vec3 uRimColor;
uniform vec3 uShadowTint;
`;
    if (needsWorldPos) {
      fCommon += 'varying vec3 vStylizedWorldPos;\n';
    }
    if (hasInstEmissive) {
      fCommon += 'varying vec4 vInstEmissive;\n';
    }
    if (hasCutaway) {
      fCommon += /* glsl */ `
uniform vec3 uHeroPos;
uniform vec3 uCameraPos;
uniform float uCutawayRadius;
uniform float uEnabled;
${BAYER_HELPER_GLSL}
`;
    }
    if (hasLos) {
      fCommon += /* glsl */ `
uniform sampler2D uLosTex;
uniform vec4 uLosBounds;
uniform float uLosEnabled;
uniform vec3 uLosShroudColor;
uniform float uChLosMinAmbient;
`;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', fCommon);

    if (hasCutaway) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `
#include <clipping_planes_fragment>
if ( uEnabled > 0.5 && vStylizedWorldPos.y > 0.35 ) {
  vec3 camToHero = uHeroPos - uCameraPos;
  float segLen = length( camToHero );
  if ( segLen > 0.01 ) {
    vec3 rayDir = camToHero / segLen;
    vec3 camToFrag = vStylizedWorldPos - uCameraPos;
    float proj = dot( camToFrag, rayDir );
    if ( proj > 0.5 && proj < segLen - 0.35 ) {
      vec3 closest = uCameraPos + rayDir * proj;
      float radialDist = length( vStylizedWorldPos - closest );
      float radialFade = 1.0 - smoothstep( uCutawayRadius * 0.42, uCutawayRadius, radialDist );
      float heightFade = smoothstep( 0.35, 0.85, vStylizedWorldPos.y );
      float ditherAlpha = radialFade * heightFade;
      if ( ditherAlpha > 0.02 ) {
        float threshold = cutawayBayer4x4( gl_FragCoord.xy );
        if ( ditherAlpha > threshold ) {
          discard;
        }
      }
    }
  }
}
`
      );
    }

    if (hasInstEmissive) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += vInstEmissive.rgb * vInstEmissive.a;
diffuseColor.rgb = mix( diffuseColor.rgb, vInstEmissive.rgb, clamp( vInstEmissive.a * 0.85, 0.0, 1.0 ) );
`
      );
    }

    if (painterlyPatch > 0.001) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `
#include <map_fragment>
{
  float wpA = sin( vStylizedWorldPos.x * 0.27 + vStylizedWorldPos.z * 0.19 ) * cos( vStylizedWorldPos.z * 0.23 - vStylizedWorldPos.x * 0.14 );
  float wpB = sin( ( vStylizedWorldPos.x - vStylizedWorldPos.z ) * 0.15 + vStylizedWorldPos.y * 0.35 );
  float wpV = clamp( 0.5 + 0.32 * wpA + 0.18 * wpB, 0.0, 1.0 );
  vec3 warmWash = vec3( 1.07, 1.02, 0.92 );
  vec3 coolWash = vec3( 0.88, 0.90, 0.96 );
  diffuseColor.rgb *= mix( vec3( 1.0 ), mix( coolWash, warmWash, wpV ), uPainterlyPatch );
}
`
      );
    }

    // Apply stepped chiaroscuro cel contrast, cool shadow shift, base AO & Fresnel rim right before output
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
{
  // 1. Stepped 2.5-band chiaroscuro light quantizer (Curse of the Dead Gods contrast)
  vec3 baseDirect = reflectedLight.directDiffuse;
  float dLum = dot( baseDirect, vec3( 0.299, 0.587, 0.114 ) );
  float bandMid = smoothstep( 0.045, 0.115, dLum );
  float bandHi  = smoothstep( 0.22, 0.34, dLum );
  float celTarget = mix( 0.12, mix( 0.36, 0.80, bandHi ), bandMid );
  float celFactor = ( dLum > 0.002 ) ? ( celTarget / max( dLum, 0.002 ) ) : 1.0;
  vec3 celDirect = baseDirect * mix( 1.0, clamp( celFactor, 0.50, 1.70 ), uCelStrength );

  // 2. Push unlit shadows toward readable cool indigo/slate while preserving warm torch highlights
  float shadowMask = 1.0 - bandMid;
  vec3 coolIndirect = mix(
    reflectedLight.indirectDiffuse,
    reflectedLight.indirectDiffuse * 0.88 + diffuseColor.rgb * uShadowTint * 0.62,
    shadowMask * uCelStrength
  );

  outgoingLight = celDirect + coolIndirect + reflectedLight.directSpecular * 0.65 + reflectedLight.indirectSpecular + totalEmissiveRadiance;

  // 3. World-space base contact AO for architectural grounding (zero extra draw calls)
  ${
    needsWorldPos
      ? `if ( uBaseAoHeight > 0.001 ) {
    float aoT = smoothstep( 0.0, uBaseAoHeight, vStylizedWorldPos.y );
    outgoingLight *= mix( 1.0 - uBaseAoStrength, 1.0, aoT );
  }`
      : ''
  }

  // 4. Crisp Fresnel rim light so heroic silhouettes pop cleanly inside shadow pools
  if ( uRimStrength > 0.001 ) {
    float vLen = length( vViewPosition );
    vec3 vDir = vLen > 1e-4 ? ( vViewPosition / vLen ) : vec3( 0.0, 0.0, 1.0 );
    float nLen = length( normal );
    vec3 nDir = nLen > 1e-4 ? ( normal / nLen ) : vec3( 0.0, 1.0, 0.0 );
    float ndv = clamp( dot( nDir, vDir ), 0.0, 1.0 );
    float rim = smoothstep( 0.42, 0.78, 1.0 - ndv );
    outgoingLight += uRimColor * ( rim * uRimStrength );
  }
${
  hasLos
    ? /* glsl */ `
  // 5. League-of-Legends-style soft desaturated Fog-of-War veil (finite circular sight + wall/pillar occlusion)
  if ( uLosEnabled > 0.5 ) {
    vec2 losUv = vec2(
      ( vStylizedWorldPos.x - uLosBounds.x ) * uLosBounds.z,
      1.0 - ( vStylizedWorldPos.z - uLosBounds.y ) * uLosBounds.w
    );
    float inB = step( 0.0, losUv.x ) * step( losUv.x, 1.0 ) * step( 0.0, losUv.y ) * step( losUv.y, 1.0 );
    float rawLos = texture2D( uLosTex, clamp( losUv, 0.0, 1.0 ) ).r * inB;
    float fowVis = smoothstep( 0.05, 0.92, rawLos );
    // Cool desaturated twilight fog veil (~30% brightness) so static layout stays readable while enemies stay hidden
    vec3 litBase = celDirect + coolIndirect;
    float luma = dot( litBase, vec3( 0.299, 0.587, 0.114 ) );
    vec3 coolDesat = mix( litBase, vec3( luma ) * vec3( 0.66, 0.76, 1.16 ), 0.74 );
    float mistWave = 0.93 + 0.07 * sin( vStylizedWorldPos.x * 0.22 + vStylizedWorldPos.z * 0.18 );
    float fowFloor = max( 0.30, uChLosMinAmbient );
    vec3 fogVeil = mix( uLosShroudColor * 0.75, coolDesat * fowFloor * mistWave + uLosShroudColor * 0.38, 0.74 );
    outgoingLight = mix( fogVeil, outgoingLight, fowVis );
  }
`
    : ''
}
  outgoingLight = vec3(
    ( outgoingLight.r >= 0.0 && outgoingLight.r <= 64.0 ) ? outgoingLight.r : 0.0,
    ( outgoingLight.g >= 0.0 && outgoingLight.g <= 64.0 ) ? outgoingLight.g : 0.0,
    ( outgoingLight.b >= 0.0 && outgoingLight.b <= 64.0 ) ? outgoingLight.b : 0.0
  );
}
#include <opaque_fragment>
`
    );
  };

  material.needsUpdate = true;
  return material;
}

/**
 * Creates a back-face extruded inverted-hull ink outline material for actors & gear.
 * Zero extra fragment lighting cost (MeshBasicMaterial) and fully InstancedMesh-compatible.
 */
export function createInkOutlineMaterial(
  thickness = 0.036,
  colorHex = '#07080e'
): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    side: THREE.BackSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  mat.customProgramCacheKey = () => `riftide-ink-outline-v1_${thickness.toFixed(3)}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = { value: thickness };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uOutlineThickness;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
#include <begin_vertex>
vec3 safeOutN = length( normal ) > 1e-4 ? normalize( normal ) : vec3( 0.0, 1.0, 0.0 );
transformed += safeOutN * uOutlineThickness;
`
      );
  };
  mat.needsUpdate = true;
  return mat;
}
