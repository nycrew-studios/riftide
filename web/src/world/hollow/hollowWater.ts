import * as THREE from 'three';
import type { LosUniforms } from '../losOcclusion';
import type { CompiledVisualManifest } from '../mapTypes';
import { fieldTexture, HOLLOW_VEIL_GLSL } from './hollowMaterials';
import { HOLLOW } from './hollowPalette';
import { distanceFieldRect, type DistanceField } from './hollowShore';

/** Height of the lake's surface. The floor is at 0; the rim's lower shelf stands a little proud of this. */
export const WATER_Y = -2.0;

export interface HollowWater {
  mesh: THREE.Mesh;
  update(elapsed: number): void;
  dispose(): void;
}

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec3 vWorldPos;
void main() {
  vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
  vWorldPos = worldPosition.xyz;
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec3 vWorldPos;
uniform sampler2D uShoreTex;
/** (originX, originZ, 1 / widthMetres, 1 / heightMetres) */
uniform vec4 uShoreRect;
uniform float uShoreMaxDist;
uniform float uWaterTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uFoam;
${HOLLOW_VEIL_GLSL}

float wHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
float wNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( wHash( i ), wHash( i + vec2( 1.0, 0.0 ) ), f.x ),
    mix( wHash( i + vec2( 0.0, 1.0 ) ), wHash( i + vec2( 1.0, 1.0 ) ), f.x ),
    f.y
  );
}

void main() {
  vec2 p = vWorldPos.xz;
  vec2 shoreUv = ( p - uShoreRect.xy ) * uShoreRect.zw;
  float inField = step( 0.0, shoreUv.x ) * step( shoreUv.x, 1.0 ) * step( 0.0, shoreUv.y ) * step( shoreUv.y, 1.0 );
  float d = mix( uShoreMaxDist, texture2D( uShoreTex, clamp( shoreUv, 0.0, 1.0 ) ).r * uShoreMaxDist, inField );

  // Pale over the shallows, green in the deep, with slow broad patches so it never reads as a flat fill.
  float depth = smoothstep( 0.2, 8.5, d );
  float drift = wNoise( p * 0.045 + vec2( uWaterTime * 0.012, 0.0 ) );
  vec3 color = mix( uShallow, uDeep, depth );
  color *= 0.94 + 0.12 * drift;

  // Foam: a soft band lapping at whatever stands in the water, then a thin ring further out.
  float wobble = ( wNoise( p * 0.55 + vec2( 0.0, uWaterTime * 0.22 ) ) - 0.5 ) * 0.5;
  float lap = 0.42 + 0.16 * sin( uWaterTime * 0.9 + wNoise( p * 0.2 ) * 6.283 );
  float foam = 1.0 - smoothstep( lap, lap + 0.16, d + wobble );
  float ringAt = 1.35 + 0.35 * sin( uWaterTime * 0.55 + wNoise( p * 0.13 + 4.0 ) * 6.283 );
  float ring = ( 1.0 - smoothstep( 0.05, 0.11, abs( d + wobble * 0.8 - ringAt ) ) ) * step( 0.3, wNoise( p * 0.4 + 9.0 ) );
  foam = max( foam, ring * 0.55 );

  // Ripples: short pale dashes drifting across open water.
  vec2 rp = vec2( p.x * 0.3 + uWaterTime * 0.05, p.y * 1.5 );
  float dashRow = floor( rp.y );
  float dashPos = rp.x + wHash( vec2( dashRow, 1.0 ) ) * 20.0;
  float dashCell = floor( dashPos );
  float dashOn = step( 0.72, wHash( vec2( dashCell, dashRow ) ) );
  float dashLen = 0.5 - abs( fract( dashPos ) - 0.5 );
  float dashThick = 0.5 - abs( fract( rp.y ) - 0.5 );
  float dash = dashOn * smoothstep( 0.12, 0.3, dashLen ) * smoothstep( 0.36, 0.42, dashThick );
  dash *= 0.5 + 0.5 * sin( uWaterTime * 0.7 + dashCell * 1.7 );
  foam = max( foam, dash * 0.26 * smoothstep( 1.5, 4.0, d ) );

  color = mix( color, uFoam, clamp( foam, 0.0, 1.0 ) );
  gl_FragColor = vec4( hollowVeil( color, vWorldPos, 0.55 ), 1.0 );
  #include <fog_fragment>
}
`;

/** The lake the parish stands in: one flat sheet, shaded by how far each point is from the shore. */
export function buildHollowWater(
  manifest: CompiledVisualManifest,
  shore: DistanceField,
  los: LosUniforms
): HollowWater {
  const texture = fieldTexture(shore);

  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]);
  uniforms.uShoreTex = { value: texture };
  uniforms.uShoreRect = { value: new THREE.Vector4(...distanceFieldRect(shore)) };
  uniforms.uShoreMaxDist = { value: shore.maxDist };
  uniforms.uWaterTime = { value: 0 };
  uniforms.uDeep = { value: new THREE.Color(HOLLOW.waterDeep) };
  uniforms.uShallow = { value: new THREE.Color(HOLLOW.waterShallow) };
  uniforms.uFoam = { value: new THREE.Color(HOLLOW.waterFoam) };
  uniforms.uLosTex = los.uLosTex;
  uniforms.uLosBounds = los.uLosBounds;
  uniforms.uLosEnabled = los.uLosEnabled;
  uniforms.uLosShroudColor = los.uLosShroudColor;

  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, fog: true });

  // Far enough out that the distance haze has swallowed the sheet before its edge.
  const reach = 320;
  const b = manifest.bounds;
  const geometry = new THREE.PlaneGeometry(b.maxX - b.minX + reach * 2, b.maxZ - b.minZ + reach * 2);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'hollow_water';
  mesh.position.set((b.minX + b.maxX) / 2, WATER_Y, (b.minZ + b.maxZ) / 2);
  mesh.frustumCulled = false;

  return {
    mesh,
    update(elapsed) {
      uniforms.uWaterTime.value = elapsed;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
