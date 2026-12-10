import * as THREE from 'three';

export interface CutawayUniforms {
  uHeroPos: { value: THREE.Vector3 };
  uCameraPos: { value: THREE.Vector3 };
  uCutawayRadius: { value: number };
  uEnabled: { value: number };
}

export function createCutawayUniforms(cutawayRadius = 2.4): CutawayUniforms {
  return {
    uHeroPos: { value: new THREE.Vector3(0, 1.0, 0) },
    uCameraPos: { value: new THREE.Vector3(0, 16, 13) },
    uCutawayRadius: { value: cutawayRadius },
    uEnabled: { value: 1.0 },
  };
}

export function updateCutawayUniforms(
  uniforms: CutawayUniforms,
  heroX: number,
  heroY: number,
  heroZ: number,
  cameraPos: THREE.Vector3,
  enabled?: boolean
): void {
  uniforms.uHeroPos.value.set(heroX, heroY, heroZ);
  uniforms.uCameraPos.value.copy(cameraPos);
  if (enabled !== undefined) {
    uniforms.uEnabled.value = enabled ? 1.0 : 0.0;
  }
}

const VERTEX_PARS = /* glsl */ `
varying vec3 vWorldPos;
`;

const VERTEX_WORLD_POS = /* glsl */ `
#include <worldpos_vertex>
{
  vec4 cwWorldPosition = vec4( transformed, 1.0 );
  #ifdef USE_BATCHING
    cwWorldPosition = batchingMatrix * cwWorldPosition;
  #endif
  #ifdef USE_INSTANCING
    cwWorldPosition = instanceMatrix * cwWorldPosition;
  #endif
  cwWorldPosition = modelMatrix * cwWorldPosition;
  vWorldPos = cwWorldPosition.xyz;
}
`;

const FRAGMENT_PARS = /* glsl */ `
uniform vec3 uHeroPos;
uniform vec3 uCameraPos;
uniform float uCutawayRadius;
uniform float uEnabled;
varying vec3 vWorldPos;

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

const FRAGMENT_CUTAWAY = /* glsl */ `
#include <clipping_planes_fragment>
if ( uEnabled > 0.5 && vWorldPos.y > 0.35 ) {
  vec3 camToHero = uHeroPos - uCameraPos;
  float segLen = length( camToHero );
  if ( segLen > 0.01 ) {
    vec3 rayDir = camToHero / segLen;
    vec3 camToFrag = vWorldPos - uCameraPos;
    float proj = dot( camToFrag, rayDir );
    if ( proj > 0.5 && proj < segLen - 0.35 ) {
      vec3 closest = uCameraPos + rayDir * proj;
      float radialDist = length( vWorldPos - closest );
      float radialFade = 1.0 - smoothstep( uCutawayRadius * 0.42, uCutawayRadius, radialDist );
      float heightFade = smoothstep( 0.35, 0.85, vWorldPos.y );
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
`;

/** The cutaway's shader chunks, for world kits that assemble their own material shaders. */
export const CUTAWAY_GLSL = {
  /** Declares `varying vec3 vWorldPos`; goes after `#include <common>` in the vertex shader. */
  vertexPars: VERTEX_PARS,
  /** Replaces `#include <worldpos_vertex>`; fills `vWorldPos`. */
  vertexWorldPos: VERTEX_WORLD_POS,
  /** Uniforms, the varying and the Bayer matrix; goes after `#include <common>` in the fragment shader. */
  fragmentPars: FRAGMENT_PARS,
  /** Replaces `#include <clipping_planes_fragment>`; discards the dithered hole. */
  fragmentCutaway: FRAGMENT_CUTAWAY,
} as const;

/**
 * Injects screen-space 4x4 Bayer ordered-dither wall/pillar cutaway into a
 * MeshStandardMaterial so tall masonry between camera and hero dissolves cleanly
 * while keeping floor slabs and wall bases (y <= 0.35) solid and grounded.
 */
export function applyCutawayShader(
  material: THREE.MeshStandardMaterial,
  uniforms: CutawayUniforms
): THREE.MeshStandardMaterial {
  material.customProgramCacheKey = () => 'riftide-cutaway-bayer4x4-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHeroPos = uniforms.uHeroPos;
    shader.uniforms.uCameraPos = uniforms.uCameraPos;
    shader.uniforms.uCutawayRadius = uniforms.uCutawayRadius;
    shader.uniforms.uEnabled = uniforms.uEnabled;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <worldpos_vertex>', VERTEX_WORLD_POS);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <clipping_planes_fragment>', FRAGMENT_CUTAWAY);
  };
  material.needsUpdate = true;
  return material;
}
