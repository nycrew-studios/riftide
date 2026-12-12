import { addFrontierSurface, frontierKind } from './frontierTerrain';
import { loadStoneTexture } from './stoneLoading';
import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';
import { createDeathsDoorFloorTextures, createVaultbreakersFloorTexture, type ArtThemeConfig } from './artTheme';
import { createFlagstoneTexture, flatMat } from './palette';
import { applyChiaroscuroShader } from './stylizedShader';
import { applyDeathsDoorShader } from './deathsDoorShader';
import { resolveBiomeKit } from './biomeKit';
import { createStonePigments, paintedStoneGLSL } from './obsidianStone';
import { campBoulders, campTerrainGLSL } from './campTerrain';
import type { LosUniforms } from './losOcclusion';

export function buildDungeonFloorGeometry(
  manifest: Pick<CompiledVisualManifest, 'rooms' | 'floorTiles'>, theme: ArtThemeConfig, paintedStoneAlbedo: boolean
) {
  const isDeathsDoor = theme.id === 'deaths_door';
  const isVaultbreakers = theme.id === 'vaultbreakers';
  const color = new THREE.Color();
  const rooms = new Map(manifest.rooms.map(room => [room.id, room]));
  const lightStone = new THREE.Color('#ffffff');
  // Seamless single-draw-call merged floor with continuous world-space XZ UVs (zero 2m tile seams!)
  const tileCount = manifest.floorTiles.length;
  // The obsidian floor atlas has a 0.5 repeat transform.
  const uvScale = isDeathsDoor ? 1 / 7.2 : isVaultbreakers ? 1 / 7.6 : 1 / 2.1;
  // Share corners within one tile. Adjacent rooms can paint the same corner different colors.
  const vertexCount = tileCount * 4;
  // WebGL 2 reserves the largest index of each type for primitive restart.
  const indices = vertexCount <= 0xffff ? new Uint16Array(tileCount * 6) : new Uint32Array(tileCount * 6);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);

  for (let i = 0; i < tileCount; i++) {
    const tile = manifest.floorTiles[i];
    const x0 = tile.x - tile.w * 0.5;
    const x1 = tile.x + tile.w * 0.5;
    const z0 = tile.z - tile.d * 0.5;
    const z1 = tile.z + tile.d * 0.5;
    const tint = theme.roomFloors[tile.role] ?? theme.roomFloors.fight;
    color.set(tint.base);
    if (theme.id === 'chiaroscuro' && paintedStoneAlbedo) {
      color.lerp(lightStone, 0.48);
    } else if (isVaultbreakers && paintedStoneAlbedo) {
      color.lerp(lightStone, 0.42);
    }

    // Two CCW upward-facing triangles: (x0,z0)-(x0,z1)-(x1,z1) and (x0,z0)-(x1,z1)-(x1,z0)
    const base = i * 4;
    const start = i * 6;
    indices[start] = base;
    indices[start + 1] = base + 1;
    indices[start + 2] = base + 2;
    indices[start + 3] = base;
    indices[start + 4] = base + 2;
    indices[start + 5] = base + 3;
    const room = theme.id === 'chiaroscuro' ? rooms.get(tile.roomId) : undefined;
    for (let v = 0; v < 4; v++) {
      const vx = v < 2 ? x0 : x1;
      const vz = v === 1 || v === 2 ? z1 : z0;
      const pIdx = (base + v) * 3;
      const uIdx = (base + v) * 2;
      positions[pIdx] = vx;
      positions[pIdx + 1] = 0.0;
      positions[pIdx + 2] = vz;
      normals[pIdx] = 0;
      normals[pIdx + 1] = 1;
      normals[pIdx + 2] = 0;
      uvs[uIdx] = vx * uvScale;
      uvs[uIdx + 1] = vz * uvScale;
      // Fade the open stone into the perimeter recess. Use the same value at shared corners.
      let shade = 1;
      if (room) {
        const edge = Math.min(vx - room.minX, room.maxX - vx, vz - room.minZ, room.maxZ - vz);
        const wash = Math.sin(vx * 0.48 + vz * 0.32) * Math.cos(vz * 0.64 - vx * 0.2);
        shade = (0.64 + 0.38 * THREE.MathUtils.smoothstep(edge, 0, 4.8)) * (1 + wash * 0.10);
      }
      // Keep the original cool stone pigments distinct beneath the amber key.
      colors[pIdx] = color.r * shade;
      colors[pIdx + 1] = color.g * shade * (room ? 1.15 : 1);
      colors[pIdx + 2] = color.b * shade * (room ? 1.37 : 1);
    }
  }

  const mergedFloorGeo = new THREE.BufferGeometry();
  mergedFloorGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  mergedFloorGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  mergedFloorGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  const uv = new THREE.BufferAttribute(uvs, 2);
  mergedFloorGeo.setAttribute('uv', uv);
  mergedFloorGeo.setAttribute('uv1', uv);
  mergedFloorGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  return mergedFloorGeo;
}

/** Keep the painted cracks and ink lines, and compress the brighter stone faces. */
function varyObsidianStone(
  material: THREE.MeshStandardMaterial, pigments: THREE.DataTexture,
  rocks: THREE.Vector4[], terrain: THREE.Texture | null
) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '_obsidian' + (terrain ? '_camp_' + rocks.length : '');
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uStonePigments = { value: pigments };
    if (terrain) {
      shader.uniforms.uCampRocks = { value: rocks };
      shader.uniforms.uCampTerrain = { value: terrain };
      shader.vertexShader = 'varying vec2 vCampXZ;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvCampXZ = position.xz;'
      );
      shader.fragmentShader = `#define CAMP_ROCK_COUNT ${rocks.length}\n` + campTerrainGLSL + shader.fragmentShader;
    }
    shader.fragmentShader = 'uniform sampler2D uStonePigments;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', paintedStoneGLSL);
  };
}

/** Project staggered courses onto the wall after scaling each instance.
 * The merged arch and jamb meshes share this wall material.
 */
export function projectObsidianWall(material: THREE.MeshStandardMaterial) {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '_stone_metres';
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', /* glsl */ `
#include <uv_vertex>
{
  vec4 stonePosition = vec4(position, 1.0);
  vec3 stoneFace = normal;
  #ifdef USE_INSTANCING
    stonePosition = instanceMatrix * stonePosition;
    mat3 basis = mat3(instanceMatrix);
    stoneFace = basis * (normal / vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2])));
  #endif
  vec3 p = (modelMatrix * stonePosition).xyz;
  vec3 f = abs(mat3(modelMatrix) * stoneFace);
  vec2 face = f.y > max(f.x, f.z) ? p.xz : vec2(f.x > f.z ? p.z : p.x, p.y);
  vec2 masonry = face / vec2(7.2, 3.2);
  #ifdef USE_MAP
    vMapUv = masonry;
  #endif
  #ifdef USE_BUMPMAP
    vBumpMapUv = masonry;
  #endif
}
`);
  };
}

/** Register the architectural textures with the dungeon's disposal list. */
export function createDungeonFloor(
  manifest: CompiledVisualManifest,
  theme: ArtThemeConfig,
  textures: THREE.Texture[],
  losUniforms?: LosUniforms
) {
  const isDeathsDoor = theme.id === 'deaths_door';
  const isVaultbreakers = theme.id === 'vaultbreakers';
  const isChiaroscuro = theme.id === 'chiaroscuro';
  const isCitadel2 = manifest.name === 'citadel_grounds_2';
  const loadHandPaintedTex = (url: string, isColor: boolean, repeat = 1): THREE.Texture | null => {
    if (typeof window === 'undefined' || typeof Image === 'undefined') return null;
    const tex = loadStoneTexture(url, isColor);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = 4;
    textures.push(tex);
    return tex;
  };

  // For Death's Door v2.0, load the Cycles-baked 3D sculpted seamless flagstone PBR texture set
  // (albedo + tangent-space normal + packed ORM R=AO, G=Roughness). Fallback to canvas in headless Node tests.
  const ddBakedAlbedo = isDeathsDoor && !isCitadel2 ? loadHandPaintedTex('./textures/dd_floor_albedo.png', true, 1) : null;
  const ddBakedNormal = isDeathsDoor && !isCitadel2 ? loadHandPaintedTex('./textures/dd_floor_normal.png', false, 1) : null;
  const ddBakedOrm = isDeathsDoor && !isCitadel2 ? loadHandPaintedTex('./textures/dd_floor_orm.png', false, 1) : null;
  if (ddBakedAlbedo) ddBakedAlbedo.anisotropy = 8;
  if (ddBakedNormal) ddBakedNormal.anisotropy = 8;
  if (ddBakedOrm) {
    ddBakedOrm.anisotropy = 8;
    // Share UV0 cleanly for aoMap + roughnessMap
    ddBakedOrm.channel = 0;
  }

  const ddFloorTex = isDeathsDoor && !ddBakedAlbedo && !isCitadel2 ? createDeathsDoorFloorTextures() : null;
  if (ddFloorTex) {
    textures.push(ddFloorTex.map, ddFloorTex.bumpMap);
  }

  const biomeKitCfg = resolveBiomeKit(manifest.biome);
  const paintedStoneAlbedo = isCitadel2
    ? loadHandPaintedTex('./textures/citadel2/floor_albedo.png', true, 1.0)
    : isDeathsDoor
      ? null
      : loadHandPaintedTex(
          isVaultbreakers ? './textures/vb_stone_albedo.png' : biomeKitCfg.textures.floorAlbedo,
          true,
          isVaultbreakers ? 1.0 : 0.5
        );
  const paintedStoneBump = isCitadel2
    ? loadHandPaintedTex('./textures/citadel2/floor_bump.png', false, 1.0)
    : isDeathsDoor
      ? null
      : loadHandPaintedTex(
          isVaultbreakers ? './textures/vb_stone_bump.png' : biomeKitCfg.textures.floorBump,
          false,
          isVaultbreakers ? 1.0 : 0.5
        );
  const citadel2WallAlbedo = isCitadel2
    ? loadHandPaintedTex('./textures/citadel2/wall_albedo.png', true, 1.0)
    : null;
  const citadel2WallBump = isCitadel2
    ? loadHandPaintedTex('./textures/citadel2/wall_bump.png', false, 1.0)
    : null;

  const fallbackFlagstone = isCitadel2
    ? paintedStoneAlbedo ?? createFlagstoneTexture()
    : isDeathsDoor
      ? ddBakedAlbedo ?? ddFloorTex?.map ?? null
      : paintedStoneAlbedo ??
        (theme.id === 'vaultbreakers' ? createVaultbreakersFloorTexture() : createFlagstoneTexture());
  if (
    fallbackFlagstone &&
    fallbackFlagstone !== paintedStoneAlbedo &&
    fallbackFlagstone !== ddBakedAlbedo &&
    fallbackFlagstone !== ddFloorTex?.map
  ) {
    textures.push(fallbackFlagstone);
  }

  const floorMatOpts: THREE.MeshStandardMaterialParameters = {
    roughness: isDeathsDoor ? (ddBakedOrm ? 1.0 : 0.88) : isVaultbreakers ? 0.82 : 0.88,
    metalness: isDeathsDoor ? 0.02 : 0.05,
    flatShading: !isDeathsDoor && !isVaultbreakers,
    vertexColors: true,
  };
  if (fallbackFlagstone) floorMatOpts.map = fallbackFlagstone;
  if (isDeathsDoor && ddBakedNormal) {
    floorMatOpts.normalMap = ddBakedNormal;
    floorMatOpts.normalScale = new THREE.Vector2(1.18, 1.18);
  } else if (isDeathsDoor && ddFloorTex?.bumpMap) {
    floorMatOpts.bumpMap = ddFloorTex.bumpMap;
    floorMatOpts.bumpScale = 0.065;
  } else if (paintedStoneBump) {
    floorMatOpts.bumpMap = paintedStoneBump;
    floorMatOpts.bumpScale = isVaultbreakers ? 0.058 : 0.035;
  }
  if (isDeathsDoor && ddBakedOrm) {
    floorMatOpts.roughnessMap = ddBakedOrm;
    floorMatOpts.aoMap = ddBakedOrm;
    floorMatOpts.aoMapIntensity = 0.78;
  }
  const floorMat = (
    isDeathsDoor
      ? applyDeathsDoorShader(flatMat('#ffffff', floorMatOpts), {
          family: 'stone_ruin',
          mossStrength: 0.08,
          worldPatchStrength: 0.08,
          baseContactHeight: 0.0,
          shadowTint: theme.shadowTint,
          los: losUniforms,
          losMinAmbient: 0.04,
          variantTag: 'dd_floor',
        })
      : applyChiaroscuroShader(flatMat('#ffffff', floorMatOpts), {
          celStrength: theme.floorCelStrength,
          painterlyPatch: isVaultbreakers ? 0.16 : 0.0,
          shadowTint: theme.shadowTint,
          los: losUniforms,
          losMinAmbient: 0.04,
          variantTag: `floor_${theme.id}`,
        })
  );

  let surfaceAt: ReturnType<typeof addFrontierSurface> | undefined;
  const pigments = isChiaroscuro && !isCitadel2 && paintedStoneAlbedo ? createStonePigments() : null;
  if (pigments) {
    textures.push(pigments);
    const rocks = campBoulders(manifest);
    const terrain = rocks.length ? loadHandPaintedTex('./textures/torch_ink_camp.png', true) : null;
    if (terrain) terrain.flipY = false;
    varyObsidianStone(floorMat, pigments, rocks, terrain);
    const kind = frontierKind(manifest.name);
    const paint = kind && loadHandPaintedTex('./textures/torch_ink_' + kind + '.png', true);
    if (paint && kind) surfaceAt = addFrontierSurface(floorMat, manifest, kind, paint, textures);
  }
  const floorGeo = buildDungeonFloorGeometry(manifest, theme, !!paintedStoneAlbedo);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.name = isChiaroscuro ? 'dungeon_floors' : 'dungeon_floors_organic';
  floorMesh.receiveShadow = true;
  return {
    floorMesh, surfaceAt, biomeKitCfg, loadHandPaintedTex, fallbackFlagstone,
    paintedStoneAlbedo, paintedStoneBump, citadel2WallAlbedo, citadel2WallBump,
  };
}
