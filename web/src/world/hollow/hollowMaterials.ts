import * as THREE from 'three';
import { CUTAWAY_GLSL, type CutawayUniforms } from '../cutaway';
import type { LosUniforms } from '../losOcclusion';
import { resolveBiomeKit } from '../biomeKit';
import { createStonePigments, paintedStoneGLSL } from '../obsidianStone';
import { INLAY_GLSL, PAVING_GLSL } from './hollowPaving';
import { HOLLOW } from './hollowPalette';
import { distanceFieldRect, type DistanceField } from './hollowShore';

export interface HollowMaterials {
  floor: THREE.MeshLambertMaterial;
  solid: THREE.MeshLambertMaterial;
  foliage: THREE.MeshLambertMaterial;
  glow: THREE.MeshBasicMaterial;
  /** Seconds, drives the wind. */
  time: { value: number };
  /** Sight uniforms every hollow material shares (a stand-in when the map has no sight mask). */
  los: LosUniforms;
  dispose(): void;
}

/** A baked distance field as a texture: red is 0 at the shapes and 1 at the field's `maxDist`. */
export function fieldTexture(field: DistanceField): THREE.DataTexture {
  const texture = new THREE.DataTexture(field.data, field.width, field.height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** What unseen ground looks like here: daylight with the colour let out of it, not darkness. */
export const HOLLOW_VEIL_GLSL = /* glsl */ `
uniform sampler2D uLosTex;
uniform vec4 uLosBounds;
uniform float uLosEnabled;
uniform vec3 uLosShroudColor;

vec3 hollowVeil( vec3 color, vec3 worldPos, float strength ) {
  if ( uLosEnabled < 0.5 ) return color;
  vec2 uv = vec2(
    ( worldPos.x - uLosBounds.x ) * uLosBounds.z,
    1.0 - ( worldPos.z - uLosBounds.y ) * uLosBounds.w
  );
  float inside = step( 0.0, uv.x ) * step( uv.x, 1.0 ) * step( 0.0, uv.y ) * step( uv.y, 1.0 );
  float seen = smoothstep( 0.05, 0.9, texture2D( uLosTex, clamp( uv, 0.0, 1.0 ) ).r * inside );
  float luma = dot( color, vec3( 0.299, 0.587, 0.114 ) );
  vec3 veiled = mix( vec3( luma ), color, 0.5 ) * 0.6 + uLosShroudColor * 0.1;
  return mix( color, veiled, ( 1.0 - seen ) * strength );
}
`;

const NOISE_GLSL = /* glsl */ `
float hHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
float hNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( hHash( i ), hHash( i + vec2( 1.0, 0.0 ) ), f.x ),
    mix( hHash( i + vec2( 0.0, 1.0 ) ), hHash( i + vec2( 1.0, 1.0 ) ), f.x ),
    f.y
  );
}
`;

const WIND_GLSL = /* glsl */ `
#include <begin_vertex>
{
  // Sway grows with height: grass barely moves, a canopy leans.
  float reach = clamp( position.y * 0.3, 0.0, 1.0 );
  float phase = position.x * 0.21 + position.z * 0.17;
  transformed.x += sin( uHollowTime * 1.3 + phase ) * 0.1 * reach;
  transformed.z += cos( uHollowTime * 0.9 + phase * 1.3 ) * 0.07 * reach;
}
`;

export interface SurfaceFinish {
  key: string;
  floor: string;
  solid: string;
  glow: string;
  light: THREE.DataTexture;
}

export interface HollowMaterialStyle {
  biome?: string;
  stain?: string;
}

interface InjectOpts {
  finish?: SurfaceFinish;
  clock?: { value: number };
  key: string;
  cutaway?: CutawayUniforms;
  /** The standing-distance field; its presence turns the flagstone pattern on. */
  floorPattern?: { stain: string; texture: THREE.Texture; pigments?: THREE.Texture; field: DistanceField; fragment: string };
  wind?: { value: number };
}

function inject(material: THREE.Material, los: LosUniforms, opts: InjectOpts): void {
  material.customProgramCacheKey = () => `riftide-hollow-${opts.key}-${opts.finish?.key ?? "default"}-v3`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLosTex = los.uLosTex;
    shader.uniforms.uLosBounds = los.uLosBounds;
    shader.uniforms.uLosEnabled = los.uLosEnabled;
    shader.uniforms.uLosShroudColor = los.uLosShroudColor;

    let vertexPars = CUTAWAY_GLSL.vertexPars;
    let fragmentPars = `varying vec3 vWorldPos;\n${HOLLOW_VEIL_GLSL}`;

    if (opts.cutaway) {
      shader.uniforms.uHeroPos = opts.cutaway.uHeroPos;
      shader.uniforms.uCameraPos = opts.cutaway.uCameraPos;
      shader.uniforms.uCutawayRadius = opts.cutaway.uCutawayRadius;
      shader.uniforms.uEnabled = opts.cutaway.uEnabled;
      // The cutaway chunk declares vWorldPos itself.
      fragmentPars = `${CUTAWAY_GLSL.fragmentPars}\n${HOLLOW_VEIL_GLSL}`;
    }
    if (opts.floorPattern) {
      if (opts.floorPattern.pigments) {
        shader.uniforms.uStonePigments = { value: opts.floorPattern.pigments };
        vertexPars += '\nattribute vec4 inlay;\nvarying vec4 vInlay;\n';
        fragmentPars += '\nuniform sampler2D uStonePigments;\n' + INLAY_GLSL;
      }
      shader.uniforms.uMossColor = { value: new THREE.Color(opts.floorPattern.stain) };
      shader.uniforms.uStandTex = { value: opts.floorPattern.texture };
      shader.uniforms.uStandRect = { value: new THREE.Vector4(...distanceFieldRect(opts.floorPattern.field)) };
      shader.uniforms.uStandMaxDist = { value: opts.floorPattern.field.maxDist };
      fragmentPars += `\nuniform vec3 uMossColor;\nuniform sampler2D uStandTex;\nuniform vec4 uStandRect;\nuniform float uStandMaxDist;\n${NOISE_GLSL}`;
    }
    if (opts.finish && opts.key !== 'foliage') {
      shader.uniforms.uSurfaceTime = opts.clock!;
      fragmentPars += '\nuniform float uSurfaceTime;\n';
      if (opts.key === 'floor') {
        shader.uniforms.uLightField = { value: opts.finish.light };
        fragmentPars += '\nuniform sampler2D uLightField;\n';
      }
      if (opts.key === 'solid') fragmentPars += NOISE_GLSL;
    }
    if (opts.wind) {
      shader.uniforms.uHollowTime = opts.wind;
      vertexPars += '\nuniform float uHollowTime;\n';
    }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${vertexPars}`)
      .replace('#include <worldpos_vertex>', CUTAWAY_GLSL.vertexWorldPos);
    if (opts.wind) {
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', WIND_GLSL);
    }

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fragmentPars}`)
      .replace(
        '#include <dithering_fragment>',
        'gl_FragColor.rgb = hollowVeil( gl_FragColor.rgb, vWorldPos, 1.0 );\n#include <dithering_fragment>'
      );
    if (opts.cutaway) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        CUTAWAY_GLSL.fragmentCutaway
      );
    }
    if (opts.floorPattern) {
      if (opts.floorPattern.pigments) {
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvInlay = inlay;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', paintedStoneGLSL);
      }
      const floor = opts.finish?.floor
        ? opts.floorPattern.fragment + '\n{\n' + opts.finish.floor + '\n}'
        : opts.floorPattern.fragment;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', floor);
    } else if (opts.finish && (opts.key === 'solid' || opts.key === 'glow')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n{\n' + opts.finish[opts.key] + '\n}'
      );
    }
  };
}

function standInLos(): { los: LosUniforms; texture: THREE.Texture } {
  const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return {
    texture,
    los: {
      uLosTex: { value: texture },
      uLosBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uLosEnabled: { value: 0 },
      uLosShroudColor: { value: new THREE.Color('#000000') },
      uLosMinAmbient: { value: 1 },
    },
  };
}

export interface CustomHollowFloor {
  key: string;
  fragment: string;
}

/** Four materials carry the whole kit: stone floor, everything built, everything growing, everything lit. */
export function createHollowMaterials(
  cutaway: CutawayUniforms,
  standing: DistanceField,
  losUniforms?: LosUniforms,
  biome?: string,
  customFloor?: CustomHollowFloor
): HollowMaterials;
export function createHollowMaterials(
  cutaway: CutawayUniforms,
  standing: DistanceField,
  losUniforms?: LosUniforms,
  style?: HollowMaterialStyle,
  finish?: SurfaceFinish
): HollowMaterials;
export function createHollowMaterials(
  cutaway: CutawayUniforms,
  standing: DistanceField,
  losUniforms?: LosUniforms,
  styleOrBiome: HollowMaterialStyle | string = {},
  finishOrCustomFloor?: SurfaceFinish | CustomHollowFloor
): HollowMaterials {
  const style = typeof styleOrBiome === 'string' ? { biome: styleOrBiome } : styleOrBiome;
  const customFloor = finishOrCustomFloor && 'fragment' in finishOrCustomFloor ? finishOrCustomFloor : undefined;
  const finish = finishOrCustomFloor && 'light' in finishOrCustomFloor ? finishOrCustomFloor : undefined;
  const standIn = losUniforms ? null : standInLos();
  const los = losUniforms ?? standIn!.los;
  const time = { value: 0 };

  const floor = new THREE.MeshLambertMaterial({ vertexColors: true });
  const standingTexture = fieldTexture(standing);
  const pigments = customFloor ? undefined : createStonePigments();
  inject(floor, los, {
    key: customFloor?.key ?? 'floor',
    clock: time,
    finish,
    floorPattern: {
      stain: style.stain ?? HOLLOW.moss,
      texture: standingTexture,
      pigments,
      field: standing,
      fragment: customFloor?.fragment ?? PAVING_GLSL,
    },
  });

  // Render the room tint until the painting is ready, including during a slow first dive.
  let disposed = false;
  let atlas: THREE.Texture | undefined;
  if (!customFloor && typeof Image !== 'undefined') {
    const url = resolveBiomeKit(style.biome).textures.floorAlbedo;
    atlas = new THREE.TextureLoader().load(url, (texture) => {
      if (disposed) return;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 4;
      floor.map = texture;
      floor.needsUpdate = true;
    });
  }

  const solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  inject(solid, los, { key: 'solid', cutaway, clock: time, finish });

  // Blades of grass and petals are single sheets.
  const foliage = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  inject(foliage, los, { key: 'foliage', cutaway, wind: time });

  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  inject(glow, los, { key: 'glow', clock: time, finish });

  return {
    floor,
    solid,
    foliage,
    glow,
    time,
    los,
    dispose() {
      disposed = true;
      pigments?.dispose();
      atlas?.dispose();
      finish?.light.dispose();
      floor.dispose();
      solid.dispose();
      foliage.dispose();
      glow.dispose();
      standingTexture.dispose();
      standIn?.texture.dispose();
    },
  };
}
