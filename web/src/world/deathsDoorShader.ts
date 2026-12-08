/**
 * Shared Death's Door v2.0 Stylized Shader Adapter for the playable Riftide game.
 *
 * Unifies dungeon architecture (cutaway-aware), instanced v2.0 cave GLB props,
 * and rigged SkinnedMesh characters under one calm sculptural shader family:
 *  - Smooth light-to-dark wrap (zero harsh cel bands)
 *  - Occlusion-aware cool slate-blue shadow fill (respects real shadow maps!)
 *  - Subtle warm sunlit key highlight lift
 *  - World-space low-frequency tonal variation & upward moss cap blending
 *  - World-space base contact grounding & restrained perimeter height mist
 *  - Optional Bayer 4x4 camera-to-hero cutaway (walls & pillars)
 *  - Optional selective Fresnel rim light (actors & interactables only — zero environment ink outlines!)
 */

import * as THREE from 'three';
import type { CutawayUniforms } from './cutaway';
import type { LosUniforms } from './losOcclusion';

export interface DeathsDoorShaderOptions {
  /** Shared material family tag (from glTF extras or architectural role) */
  family?: string;
  /** Optional Bayer 4x4 camera-to-hero cutaway uniforms for walls & pillars */
  cutaway?: CutawayUniforms;
  /** Optional Vaultbreakers-style 2D raycasted LOS occlusion shroud uniforms */
  los?: LosUniforms;
  /** Minimum ambient visibility inside occluded zones (default 0.05; exterior terrain ~0.14) */
  losMinAmbient?: number;
  /** Enable per-instance vec4 aInstEmissive for hit-flash & poise glow */
  instancedEmissive?: boolean;
  /** World-space upward moss strength (0..1) */
  mossStrength?: number;
  /** World-space upward moss threshold (0..1) */
  mossUpBias?: number;
  /** World-space low-frequency tonal patch strength (0..0.35) */
  worldPatchStrength?: number;
  /** World-space base contact darkening height (m) */
  baseContactHeight?: number;
  /** World-space base contact darkening strength (0..0.5) */
  baseContactStrength?: number;
  /** Selective Fresnel rim strength (actors/crystals/interactables only) */
  rimStrength?: number;
  /** Rim color hex */
  rimColor?: string;
  /** Cool shadow tint hex */
  shadowTint?: string;
  /** Shadow tint strength (0..1) */
  shadowTintStrength?: number;
  /** Soft edge catch strength */
  edgeCatchStrength?: number;
  /** Cache key tag */
  variantTag?: string;
}

const BAYER_GLSL = /* glsl */ `
float ddBayer4x4( vec2 fragCoord ) {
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

export function applyDeathsDoorShader(
  material: THREE.MeshStandardMaterial,
  opts: DeathsDoorShaderOptions = {}
): THREE.MeshStandardMaterial {
  const family = opts.family ?? ((material.userData?.material_family as string) || 'stone_moss');
  const hasCutaway = Boolean(opts.cutaway);
  const hasLos = Boolean(opts.los);
  const losMinAmbient = opts.losMinAmbient ?? 0.05;
  const hasInstEmissive = Boolean(opts.instancedEmissive);

  const isStoneMoss = family === 'stone_moss';
  const isStoneStack = family === 'stone_stack';
  const isStoneCrevice = family === 'stone_crevice';
  const isStoneRuin = family === 'stone_ruin';
  const mossStrength = opts.mossStrength ?? (isStoneMoss ? 0.52 : isStoneStack ? 0.14 : isStoneRuin ? 0.12 : 0.0);
  const mossUpBias = opts.mossUpBias ?? (isStoneMoss ? 0.62 : isStoneStack ? 0.72 : 0.76);
  const worldPatchStrength =
    opts.worldPatchStrength ?? (isStoneMoss || isStoneStack || isStoneRuin ? 0.12 : 0.05);
  const baseContactHeight =
    opts.baseContactHeight ?? (isStoneMoss || isStoneStack ? 0.55 : isStoneRuin ? 0.28 : 0.0);
  const baseContactStrength =
    opts.baseContactStrength ?? (isStoneMoss || isStoneStack ? 0.28 : isStoneRuin ? 0.12 : 0.0);
  const rimStrength = opts.rimStrength ?? 0.0;
  const edgeCatchStrength =
    opts.edgeCatchStrength ??
    (isStoneCrevice ? 0.02 : family === 'iron_dark' || family === 'armor_steel' ? 0.24 : isStoneStack ? 0.18 : 0.14);
  const shadowTintStrength = opts.shadowTintStrength ?? (isStoneCrevice ? 0.62 : 0.48);

  const rimColor = new THREE.Color(opts.rimColor ?? '#F6EBDC');
  const shadowTint = new THREE.Color(opts.shadowTint ?? '#2C3B54');
  const warmHighlight = new THREE.Color('#FAF0E0');
  const mossColor = new THREE.Color(isStoneStack ? '#7d8a4b' : '#64764B');
  const recessColor = new THREE.Color(isStoneStack || isStoneCrevice ? '#232836' : '#414354');
  const highlightColor = new THREE.Color(isStoneStack ? '#B2B6A4' : '#A9A9AD');

  // Cache key strictly by shared family + structural flags (never per asset ID)
  const cacheKey = [
    'riftide-dd-v2',
    family,
    hasCutaway ? 'cw1' : 'cw0',
    hasLos ? 'los1' : 'los0',
    hasInstEmissive ? 'ie1' : 'ie0',
    mossStrength > 0.01 ? 'ms1' : 'ms0',
    baseContactHeight > 0.01 ? 'bc1' : 'bc0',
    rimStrength > 0.01 ? 'rm1' : 'rm0',
    material.vertexColors ? 'vc1' : 'vc0',
    opts.variantTag ?? '',
  ].join('_');

  material.customProgramCacheKey = () => cacheKey;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDdShadowTint = { value: shadowTint };
    shader.uniforms.uDdShadowTintStrength = { value: shadowTintStrength };
    shader.uniforms.uDdWarmHighlight = { value: warmHighlight };
    shader.uniforms.uDdMossColor = { value: mossColor };
    shader.uniforms.uDdRecessColor = { value: recessColor };
    shader.uniforms.uDdHighlightColor = { value: highlightColor };
    shader.uniforms.uDdMossStrength = { value: mossStrength };
    shader.uniforms.uDdMossUpBias = { value: mossUpBias };
    shader.uniforms.uDdWorldPatchStrength = { value: worldPatchStrength };
    shader.uniforms.uDdBaseContactHeight = { value: baseContactHeight };
    shader.uniforms.uDdBaseContactStrength = { value: baseContactStrength };
    shader.uniforms.uDdEdgeCatchStrength = { value: edgeCatchStrength };
    shader.uniforms.uDdRimStrength = { value: rimStrength };
    shader.uniforms.uDdRimColor = { value: rimColor };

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
      shader.uniforms.uDdLosMinAmbient = { value: losMinAmbient };
    }

    // ---- Vertex Shader ----
    let vCommon = '#include <common>\nvarying vec3 vDdWorldPos;\nvarying vec3 vDdWorldNormal;\n';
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

    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      /* glsl */ `
#include <worldpos_vertex>
{
  vec4 ddWp = vec4( transformed, 1.0 );
  vec3 ddWn = objectNormal;
  #ifdef USE_BATCHING
    ddWp = batchingMatrix * ddWp;
    ddWn = mat3( batchingMatrix ) * ddWn;
  #endif
  #ifdef USE_INSTANCING
    ddWp = instanceMatrix * ddWp;
    ddWn = mat3( instanceMatrix ) * ddWn;
  #endif
  ddWp = modelMatrix * ddWp;
  vDdWorldPos = ddWp.xyz;
  vec3 ddModelN = mat3( modelMatrix ) * ddWn;
  vDdWorldNormal = length( ddModelN ) > 1e-4 ? normalize( ddModelN ) : vec3( 0.0, 1.0, 0.0 );
}
`
    );

    // ---- Fragment Shader ----
    let fCommon = /* glsl */ `
#include <common>
varying vec3 vDdWorldPos;
varying vec3 vDdWorldNormal;
uniform vec3 uDdShadowTint;
uniform float uDdShadowTintStrength;
uniform vec3 uDdWarmHighlight;
uniform vec3 uDdMossColor;
uniform vec3 uDdRecessColor;
uniform vec3 uDdHighlightColor;
uniform float uDdMossStrength;
uniform float uDdMossUpBias;
uniform float uDdWorldPatchStrength;
uniform float uDdBaseContactHeight;
uniform float uDdBaseContactStrength;
uniform float uDdEdgeCatchStrength;
uniform float uDdRimStrength;
uniform vec3 uDdRimColor;

float ddLowFreqPatch( vec3 p ) {
  float a = sin( p.x * 0.34 + p.z * 0.23 ) * cos( p.z * 0.29 - p.y * 0.19 );
  float b = sin( ( p.x - p.z ) * 0.17 + p.y * 0.27 );
  return clamp( 0.5 + 0.32 * a + 0.18 * b, 0.0, 1.0 );
}
`;
    if (hasInstEmissive) {
      fCommon += 'varying vec4 vInstEmissive;\n';
    }
    if (hasCutaway) {
      fCommon += /* glsl */ `
uniform vec3 uHeroPos;
uniform vec3 uCameraPos;
uniform float uCutawayRadius;
uniform float uEnabled;
${BAYER_GLSL}
`;
    }
    if (hasLos) {
      fCommon += /* glsl */ `
uniform sampler2D uLosTex;
uniform vec4 uLosBounds;
uniform float uLosEnabled;
uniform vec3 uLosShroudColor;
uniform float uDdLosMinAmbient;
`;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', fCommon);

    if (hasCutaway) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `
#include <clipping_planes_fragment>
if ( uEnabled > 0.5 && vDdWorldPos.y > 0.40 ) {
  vec3 camToHero = uHeroPos - uCameraPos;
  float segLen = length( camToHero );
  if ( segLen > 0.01 ) {
    vec3 rayDir = camToHero / segLen;
    vec3 camToFrag = vDdWorldPos - uCameraPos;
    float proj = dot( camToFrag, rayDir );
    if ( proj > 0.5 && proj < segLen - 0.35 ) {
      vec3 closest = uCameraPos + rayDir * proj;
      float radialDist = length( vDdWorldPos - closest );
      float radialFade = 1.0 - smoothstep( uCutawayRadius * 0.42, uCutawayRadius, radialDist );
      float heightFade = smoothstep( 0.40, 0.90, vDdWorldPos.y );
      float ditherAlpha = radialFade * heightFade;
      if ( ditherAlpha > 0.02 ) {
        float threshold = ddBayer4x4( gl_FragCoord.xy );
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

    // Calm world-space tonal variation + upward moss cap BEFORE lighting
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `
#include <map_fragment>
{
  float patchV = ddLowFreqPatch( vDdWorldPos );
  if ( uDdWorldPatchStrength > 0.001 ) {
    vec3 pCol = mix( uDdRecessColor, uDdHighlightColor, patchV );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( 0.86 + 0.28 * patchV ) * 0.74 + pCol * 0.26, uDdWorldPatchStrength );
  }
  if ( uDdMossStrength > 0.001 ) {
    float upMask = smoothstep( uDdMossUpBias - 0.12, uDdMossUpBias + 0.14, vDdWorldNormal.y - ( patchV - 0.5 ) * 0.24 );
    diffuseColor.rgb = mix( diffuseColor.rgb, uDdMossColor, upMask * uDdMossStrength * 0.42 );
  }
}
`
    );

    // Occlusion-aware smooth sculptural lighting, cool shadow fill, base contact AO & selective rim
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
{
  vec3 directDiff = reflectedLight.directDiffuse;
  float dLum = dot( directDiff, vec3( 0.2126, 0.7152, 0.0722 ) );
  float litRamp = smoothstep( 0.09, 0.58, dLum );
  vec3 softDirect = directDiff * mix( 0.90, 1.12, litRamp );
  softDirect *= mix( vec3( 1.0 ), uDdWarmHighlight, litRamp * 0.20 );

  // Cool slate shadow fill ONLY on genuinely shadowed/occluded areas
  float shadowMask = 1.0 - smoothstep( 0.015, 0.24, dLum );
  vec3 coolIndirect = mix(
    reflectedLight.indirectDiffuse,
    reflectedLight.indirectDiffuse * 0.78 + diffuseColor.rgb * uDdShadowTint * 0.66,
    shadowMask * uDdShadowTintStrength
  );

  float vLen = length( vViewPosition );
  vec3 vDir = vLen > 1e-4 ? ( vViewPosition / vLen ) : vec3( 0.0, 0.0, 1.0 );
  float nLen = length( normal );
  vec3 nDir = nLen > 1e-4 ? ( normal / nLen ) : vec3( 0.0, 1.0, 0.0 );
  float ndv = clamp( dot( nDir, vDir ), 0.0, 1.0 );
  float edgeCatch = smoothstep( 0.48, 0.86, 1.0 - ndv ) * ( 0.35 + 0.65 * litRamp );
  vec3 edgeContrib = uDdHighlightColor * ( edgeCatch * uDdEdgeCatchStrength * 0.20 );
  vec3 rimContrib = uDdRimColor * ( smoothstep( 0.46, 0.82, 1.0 - ndv ) * uDdRimStrength );

  outgoingLight =
    softDirect +
    coolIndirect +
    reflectedLight.directSpecular * 0.72 +
    reflectedLight.indirectSpecular * 0.85 +
    edgeContrib +
    rimContrib +
    totalEmissiveRadiance;

  if ( uDdBaseContactHeight > 0.001 && uDdBaseContactStrength > 0.001 ) {
    float gT = smoothstep( 0.0, uDdBaseContactHeight, max( 0.0, vDdWorldPos.y ) );
    outgoingLight *= mix( 1.0 - uDdBaseContactStrength, 1.0, gT );
  }
${
  hasLos
    ? /* glsl */ `
  if ( uLosEnabled > 0.5 ) {
    vec2 losUv = vec2(
      ( vDdWorldPos.x - uLosBounds.x ) * uLosBounds.z,
      1.0 - ( vDdWorldPos.z - uLosBounds.y ) * uLosBounds.w
    );
    float inB = step( 0.0, losUv.x ) * step( losUv.x, 1.0 ) * step( 0.0, losUv.y ) * step( losUv.y, 1.0 );
    float rawLos = texture2D( uLosTex, clamp( losUv, 0.0, 1.0 ) ).r * inB;
    float losVis = smoothstep( 0.04, 0.88, rawLos );
    // Suppress emissive & rim glow inside occluded rooms so crystals/lanterns never leak through walls
    vec3 occludedBase = ( softDirect + coolIndirect ) * uDdLosMinAmbient;
    vec3 shroudCol = mix( uLosShroudColor, occludedBase + uLosShroudColor * 0.45, 0.55 );
    outgoingLight = mix( shroudCol, outgoingLight, losVis );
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
