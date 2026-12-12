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
  vec3 q = fract( p.xyx * vec3( 0.1031, 0.1030, 0.0973 ) );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}

// Linear interpolation across triangles gives the washes the same broad facets as the rocks.
float wPlanes( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 corner = f.x > f.y ? vec2( 1.0, 0.0 ) : vec2( 0.0, 1.0 );
  return wHash( i ) * ( 1.0 - max( f.x, f.y ) ) +
         wHash( i + corner ) * abs( f.x - f.y ) +
         wHash( i + 1.0 ) * min( f.x, f.y );
}

// Tapered strokes in small groups. Fade the thinnest marks when the camera pulls back.
float wGlints( vec2 q, float light ) {
  vec2 cell = q * vec2( 0.31, 1.28 ) + vec2( uWaterTime * 0.043, 0.0 );
  float pixel = fwidth( cell.y );
  cell.x += wHash( vec2( floor( cell.y ), 8.0 ) ) * 6.0;
  float seed = wHash( floor( cell ) );
  float len = fract( seed * 17.6 );
  vec2 uv = fract( cell ) - 0.5;
  uv.y += ( fract( seed * 7.4 ) - 0.5 ) * 0.32 + uv.x * ( len - 0.5 ) * 0.18;
  float edge = 0.012 + min( pixel, 0.16 ) * 0.55;
  float crest = abs( uv.y ) + abs( uv.x ) * ( 0.46 - len * 0.32 );
  float echo = abs( uv.y - 0.145 ) + abs( uv.x - 0.16 ) * 0.28;
  float stroke = 1.0 - smoothstep( 0.046 - edge, 0.046 + edge, crest );
  stroke += ( 1.0 - smoothstep( 0.026 - edge, 0.026 + edge, echo ) ) * len * 0.72;
  float flicker = 0.65 + 0.35 * sin( uWaterTime * 1.1 + seed * 29.0 );
  return stroke * smoothstep( 0.62, 0.94, seed ) * flicker *
         smoothstep( 0.23, 0.75, light ) * ( 1.0 - smoothstep( 0.09, 0.35, pixel ) );
}

void main() {
  vec2 p = vWorldPos.xz;
  vec2 shoreUv = ( p - uShoreRect.xy ) * uShoreRect.zw;
  float inField = step( 0.0, shoreUv.x ) * step( shoreUv.x, 1.0 ) * step( 0.0, shoreUv.y ) * step( shoreUv.y, 1.0 );
  float d = mix( uShoreMaxDist, texture2D( uShoreTex, clamp( shoreUv, 0.0, 1.0 ) ).r * uShoreMaxDist, inField );

  // The reef pattern stays fixed. Two layers of light travel across it at different speeds.
  vec2 q = vec2( p.x + 0.10 * p.y, p.y - 0.10 * p.x );
  float reef = wPlanes( p * 0.23 + vec2( 7.6, 1.3 ) );
  float swell = wPlanes( q * vec2( 0.16, 0.38 ) + vec2( uWaterTime * 0.029, 2.6 ) );
  float ripple = wPlanes( q * vec2( 0.52, 1.62 ) + vec2( uWaterTime * 0.09, -uWaterTime * 0.05 ) );
  float depth = smoothstep( 0.7, 9.5, d + ( reef - 0.5 ) * 3.4 );
  float shelf = smoothstep( 0.18, 0.27, depth ) + smoothstep( 0.60, 0.73, depth );
  vec3 deep = uDeep * vec3( 0.72, 0.84, 1.04 );
  vec3 color = mix( uShallow, deep, 0.76 * depth + 0.12 * shelf );
  float light = swell * 0.65 + ripple * 0.35;
  color *= 0.80 + 0.25 * swell + 0.12 * smoothstep( 0.50, 0.59, light );
  color += uShallow * 0.10 * smoothstep( 0.66, 0.73, light );

  // Dark water against stone, then a pale wash with scattered crests where waves meet the rim.
  float chop = wPlanes( p * 0.84 + vec2( 0.0, uWaterTime * 0.14 ) );
  float tide = d + 0.44 * ( chop - 0.5 ) + 0.15 * sin( uWaterTime * 0.86 + reef * 7.0 );
  color *= mix( vec3( 0.42, 0.56, 0.64 ), vec3( 1.0 ), smoothstep( 0.12, 1.22, tide ) );
  float wash = 1.0 - smoothstep( 0.22, 1.15, abs( tide - 0.74 ) );
  float crest = 1.0 - smoothstep( 0.035, 0.21, abs( tide - 0.64 ) );
  float foam = wash * ( 0.025 + 0.12 * chop ) + crest * 0.48 * smoothstep( 0.38, 0.72, chop );
  float glint = wGlints( q, light ) * smoothstep( 0.45, 1.5, d );
  color = mix( color, uFoam, max( foam, 0.42 * glint ) );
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
