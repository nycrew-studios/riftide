import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SEAM_STATE, type SeamInfo } from '../sim/types';
import type { CompiledVisualManifest } from './mapTypes';
import { type CutawayUniforms } from './cutaway';
import { applyChiaroscuroShader } from './stylizedShader';
import { applyDeathsDoorShader } from './deathsDoorShader';
import {
  createDeathsDoorFloorTextures,
  createVaultbreakersFloorTexture,
  getArtTheme,
  type ArtThemeConfig,
} from './artTheme';
import { buildVaultbreakersProps, type VaultbreakersPropsResult } from './vaultbreakersProps';
import { buildDeathsDoorWorld, type DeathsDoorWorldResult } from './deathsDoorWorld';
import { buildExteriorTerrainAndGrounding, type ExteriorTerrainResult } from './exteriorTerrain';
import { applyLosShader, type LosOcclusionController } from './losOcclusion';
import { createFlagstoneTexture, flatMat, PALETTE } from './palette';

export type LooterRelation = 'none' | 'self' | 'ally' | 'rival';

export interface ChestVisualState {
  index: number;
  opened: boolean;
  scanning?: boolean;
  /** Highlights chest & swings lid open when self, an ally, or a visible rival is actively looting it */
  lootingBy?: LooterRelation;
}

export interface DungeonBuildResult {
  group: THREE.Group;
  update(
    dt: number,
    elapsed: number,
    seams?: readonly SeamInfo[],
    chestStates?: readonly ChestVisualState[],
    heroPos?: { x: number; z: number }
  ): void;
  getBrazierPositions(): ReadonlyArray<{ x: number; y: number; z: number; roomId: number }>;
  getDrawCallCount(): number;
  getTriangleCount(): number;
  dispose(): void;
}

/**
 * Merges a list of BufferGeometries (converting to non-indexed with position + normal)
 * so multi-part props stay inside a single InstancedMesh draw call.
 */
function mergeSimpleGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geometries.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    if (!ni.getAttribute('normal')) ni.computeVertexNormals();
    return ni;
  });

  let totalVerts = 0;
  for (const g of nonIndexed) {
    totalVerts += g.getAttribute('position').count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of nonIndexed) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      const idx = (offset + i) * 3;
      const uIdx = (offset + i) * 2;
      positions[idx] = pos.getX(i);
      positions[idx + 1] = pos.getY(i);
      positions[idx + 2] = pos.getZ(i);
      normals[idx] = norm.getX(i);
      normals[idx + 1] = norm.getY(i);
      normals[idx + 2] = norm.getZ(i);
      uvs[uIdx] = uv ? uv.getX(i) : 0;
      uvs[uIdx + 1] = uv ? uv.getY(i) : 0;
    }
    offset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

/**
 * Unit stone pillar geometry (radius = 1.0, height = 1.0, base at y = 0).
 * Octagonal stepped plinth + shaft + stepped capital.
 */
function createUnitPillarGeometry(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(1.04, 1.12, 0.14, 8);
  base.translate(0, 0.07, 0);

  const shaft = new THREE.CylinderGeometry(0.95, 1.0, 0.74, 8);
  shaft.translate(0, 0.51, 0);

  const cap = new THREE.CylinderGeometry(1.10, 0.98, 0.12, 8);
  cap.translate(0, 0.94, 0);

  const merged = mergeSimpleGeometries([base, shaft, cap]);
  base.dispose();
  shaft.dispose();
  cap.dispose();
  return merged;
}

/**
 * Low-poly iron brazier pedestal + flared octagonal bowl.
 */
function createBrazierStandGeometry(): THREE.BufferGeometry {
  const foot = new THREE.CylinderGeometry(0.22, 0.34, 0.16, 6);
  foot.translate(0, 0.08, 0);

  const stem = new THREE.CylinderGeometry(0.11, 0.16, 0.54, 6);
  stem.translate(0, 0.43, 0);

  const bowl = new THREE.CylinderGeometry(0.38, 0.20, 0.26, 8);
  bowl.translate(0, 0.80, 0);

  const merged = mergeSimpleGeometries([foot, stem, bowl]);
  foot.dispose();
  stem.dispose();
  bowl.dispose();
  return merged;
}

/**
 * Low-poly chest base + brass/iron framing bands (width 1.1m, depth 0.64m, height 0.46m).
 */
function createChestBaseGeometry(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1.06, 0.44, 0.60);
  box.translate(0, 0.22, 0);

  const bandL = new THREE.BoxGeometry(0.10, 0.46, 0.64);
  bandL.translate(-0.36, 0.23, 0);

  const bandR = new THREE.BoxGeometry(0.10, 0.46, 0.64);
  bandR.translate(0.36, 0.23, 0);

  const clasp = new THREE.BoxGeometry(0.16, 0.18, 0.08);
  clasp.translate(0, 0.34, 0.31);

  const merged = mergeSimpleGeometries([box, bandL, bandR, clasp]);
  box.dispose();
  bandL.dispose();
  bandR.dispose();
  clasp.dispose();
  return merged;
}

/**
 * Low-poly chest lid with local origin at the rear hinge (0, 0, 0) so rotating X
 * tilts the lid cleanly open.
 */
function createChestLidGeometry(): THREE.BufferGeometry {
  const lower = new THREE.BoxGeometry(1.10, 0.14, 0.64);
  lower.translate(0, 0.07, 0.30);

  const crown = new THREE.BoxGeometry(1.04, 0.12, 0.44);
  crown.translate(0, 0.19, 0.30);

  const merged = mergeSimpleGeometries([lower, crown]);
  lower.dispose();
  crown.dispose();
  return merged;
}

/**
 * Tall faceted crystal shard for Extraction Tears.
 */
function createSeamCrystalGeometry(): THREE.BufferGeometry {
  const main = new THREE.OctahedronGeometry(0.42, 0);
  main.scale(0.68, 2.15, 0.68);

  const shardA = new THREE.OctahedronGeometry(0.18, 0);
  shardA.scale(0.6, 1.5, 0.6);
  shardA.translate(0.45, -0.22, 0.15);

  const shardB = new THREE.OctahedronGeometry(0.16, 0);
  shardB.scale(0.6, 1.4, 0.6);
  shardB.translate(-0.42, 0.18, -0.18);

  const merged = mergeSimpleGeometries([main, shardA, shardB]);
  main.dispose();
  shardA.dispose();
  shardB.dispose();
  return merged;
}

function geometryTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return geo.index.count / 3;
  const pos = geo.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

export function buildDungeon(
  manifest: CompiledVisualManifest,
  cutawayUniforms: CutawayUniforms,
  theme: ArtThemeConfig = getArtTheme('chiaroscuro'),
  los?: LosOcclusionController
): DungeonBuildResult {
  const group = new THREE.Group();
  group.name = `dungeon_${manifest.name}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  let drawCalls = 0;
  let totalTriangles = 0;

  const registerInstanced = (mesh: THREE.InstancedMesh, name: string): THREE.InstancedMesh => {
    mesh.name = name;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
    drawCalls += 1;
    totalTriangles += geometryTriangles(mesh.geometry) * mesh.count;
    return mesh;
  };

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // ---------------------------------------------------------------------------
  // 1. Floor slabs (1 InstancedMesh, hand-painted stone diffuse + bump map)
  // ---------------------------------------------------------------------------
  const loadHandPaintedTex = (url: string, isColor: boolean, repeat = 1): THREE.Texture | null => {
    if (typeof window === 'undefined' || typeof Image === 'undefined') return null;
    const loader = new THREE.TextureLoader();
    const tex = loader.load(url);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = 4;
    textures.push(tex);
    return tex;
  };

  const isDeathsDoor = theme.id === 'deaths_door';
  const isVaultbreakers = theme.id === 'vaultbreakers';
  const isChiaroscuro = theme.id === 'chiaroscuro';
  const useSculptedKit = isDeathsDoor;
  const losUniforms = los?.uniforms;

  // For Death's Door v2.0, load the Cycles-baked 3D sculpted seamless flagstone PBR texture set
  // (albedo + tangent-space normal + packed ORM R=AO, G=Roughness). Fallback to canvas in headless Node tests.
  const ddBakedAlbedo = isDeathsDoor ? loadHandPaintedTex('./textures/dd_floor_albedo.png', true, 1) : null;
  const ddBakedNormal = isDeathsDoor ? loadHandPaintedTex('./textures/dd_floor_normal.png', false, 1) : null;
  const ddBakedOrm = isDeathsDoor ? loadHandPaintedTex('./textures/dd_floor_orm.png', false, 1) : null;
  if (ddBakedAlbedo) ddBakedAlbedo.anisotropy = 8;
  if (ddBakedNormal) ddBakedNormal.anisotropy = 8;
  if (ddBakedOrm) {
    ddBakedOrm.anisotropy = 8;
    // Share UV0 cleanly for aoMap + roughnessMap
    ddBakedOrm.channel = 0;
  }

  const ddFloorTex = isDeathsDoor && !ddBakedAlbedo ? createDeathsDoorFloorTextures() : null;
  if (ddFloorTex) {
    textures.push(ddFloorTex.map, ddFloorTex.bumpMap);
  }

  const paintedStoneAlbedo = isDeathsDoor
    ? null
    : loadHandPaintedTex(
        isVaultbreakers ? './textures/vb_stone_albedo.png' : './textures/hades_stone_albedo.png',
        true,
        isVaultbreakers ? 1.0 : 0.5
      );
  const paintedStoneBump = isDeathsDoor
    ? null
    : loadHandPaintedTex(
        isVaultbreakers ? './textures/vb_stone_bump.png' : './textures/hades_stone_bump.png',
        false,
        isVaultbreakers ? 1.0 : 0.5
      );

  const fallbackFlagstone = isDeathsDoor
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
    vertexColors: isDeathsDoor || isVaultbreakers,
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
  const floorMat = trackMat(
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

  if (isDeathsDoor || isVaultbreakers) {
    // Seamless single-draw-call merged floor with continuous world-space XZ UVs (zero 2m tile seams!)
    const tileCount = manifest.floorTiles.length;
    const uvScale = isDeathsDoor ? 1 / 7.2 : 1 / 7.6;
    const positions = new Float32Array(tileCount * 6 * 3);
    const normals = new Float32Array(tileCount * 6 * 3);
    const uvs = new Float32Array(tileCount * 6 * 2);
    const colors = new Float32Array(tileCount * 6 * 3);

    for (let i = 0; i < tileCount; i++) {
      const tile = manifest.floorTiles[i];
      const x0 = tile.x - tile.w * 0.5;
      const x1 = tile.x + tile.w * 0.5;
      const z0 = tile.z - tile.d * 0.5;
      const z1 = tile.z + tile.d * 0.5;
      const tint = theme.roomFloors[tile.role] ?? theme.roomFloors.fight;
      color.set(tint.base);
      if (isVaultbreakers && paintedStoneAlbedo) {
        color.lerp(new THREE.Color('#ffffff'), 0.42);
      }

      // Two CCW upward-facing triangles: (x0,z0)-(x0,z1)-(x1,z1) and (x0,z0)-(x1,z1)-(x1,z0)
      const verts: [number, number][] = [
        [x0, z0],
        [x0, z1],
        [x1, z1],
        [x0, z0],
        [x1, z1],
        [x1, z0],
      ];
      for (let v = 0; v < 6; v++) {
        const vx = verts[v][0];
        const vz = verts[v][1];
        const pIdx = (i * 6 + v) * 3;
        const uIdx = (i * 6 + v) * 2;
        positions[pIdx] = vx;
        positions[pIdx + 1] = 0.0;
        positions[pIdx + 2] = vz;
        normals[pIdx] = 0;
        normals[pIdx + 1] = 1;
        normals[pIdx + 2] = 0;
        uvs[uIdx] = vx * uvScale;
        uvs[uIdx + 1] = vz * uvScale;
        colors[pIdx] = color.r;
        colors[pIdx + 1] = color.g;
        colors[pIdx + 2] = color.b;
      }
    }

    const mergedFloorGeo = trackGeo(new THREE.BufferGeometry());
    mergedFloorGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    mergedFloorGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    mergedFloorGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    mergedFloorGeo.setAttribute('uv1', new THREE.BufferAttribute(uvs, 2));
    mergedFloorGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const ddFloorMesh = new THREE.Mesh(mergedFloorGeo, floorMat);
    ddFloorMesh.name = 'dungeon_floors_organic';
    ddFloorMesh.receiveShadow = true;
    group.add(ddFloorMesh);
    drawCalls += 1;
    totalTriangles += tileCount * 2;
  } else {
    const floorGeo = trackGeo(new THREE.BoxGeometry(manifest.tileSize, 0.16, manifest.tileSize));
    const floorMesh = new THREE.InstancedMesh(floorGeo, floorMat, manifest.floorTiles.length);
    floorMesh.receiveShadow = true;

    for (let i = 0; i < manifest.floorTiles.length; i++) {
      const tile = manifest.floorTiles[i];
      dummy.position.set(tile.x, -0.08, tile.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(tile.w / manifest.tileSize, 1, tile.d / manifest.tileSize);
      dummy.updateMatrix();
      floorMesh.setMatrixAt(i, dummy.matrix);

      const tint = theme.roomFloors[tile.role] ?? theme.roomFloors.fight;
      const checker = (Math.round(tile.x / manifest.tileSize) + Math.round(tile.z / manifest.tileSize)) & 1;
      // Keep subtle per-room tint without noisy checker contrast when hand-painted stone albedo is active
      color.set(paintedStoneAlbedo ? tint.base : checker ? tint.alt : tint.base);
      if (paintedStoneAlbedo) {
        color.lerp(new THREE.Color('#ffffff'), theme.id === 'vaultbreakers' ? 0.56 : 0.48);
      }
      floorMesh.setColorAt(i, color);
    }
    registerInstanced(floorMesh, 'dungeon_floors');
  }

  // ---------------------------------------------------------------------------
  // 2 & 3. Beveled half-height walls + dark stone top-caps (2 InstancedMeshes)
  //        Exact 0.000m bounding-box match to combat_core WallSegment capsules!
  // ---------------------------------------------------------------------------
  const wallGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const wallMatOpts: THREE.MeshStandardMaterialParameters = {
    roughness: isDeathsDoor ? 0.88 : theme.id === 'vaultbreakers' ? 0.80 : 0.86,
    metalness: isDeathsDoor ? 0.02 : 0.08,
    flatShading: !isDeathsDoor && theme.id !== 'vaultbreakers',
  };
  if (isDeathsDoor && fallbackFlagstone) {
    wallMatOpts.map = fallbackFlagstone;
  } else if (paintedStoneAlbedo) {
    wallMatOpts.map = paintedStoneAlbedo;
  }
  if (paintedStoneBump) {
    wallMatOpts.bumpMap = paintedStoneBump;
    wallMatOpts.bumpScale = 0.04;
  }
  const wallColor = paintedStoneAlbedo
    ? new THREE.Color(theme.wallBody).lerp(new THREE.Color('#ffffff'), 0.42)
    : theme.wallBody;
  const wallMat = trackMat(
    isDeathsDoor
      ? applyDeathsDoorShader(flatMat(wallColor, wallMatOpts), {
          family: 'stone_moss',
          cutaway: cutawayUniforms,
          mossStrength: 0.48,
          baseContactHeight: 0.85,
          baseContactStrength: theme.baseAoStrength,
          shadowTint: theme.shadowTint,
          variantTag: 'dd_wall',
        })
      : applyChiaroscuroShader(
          flatMat(wallColor, wallMatOpts),
          {
            cutaway: cutawayUniforms,
            celStrength: theme.wallCelStrength,
            painterlyPatch: isVaultbreakers ? 0.14 : 0.0,
            baseAoHeight: 0.95,
            baseAoStrength: theme.baseAoStrength,
            shadowTint: theme.shadowTint,
            los: losUniforms,
            losMinAmbient: 0.08,
            variantTag: `wall_${theme.id}`,
          }
        )
  );
  const wallCapMat = trackMat(
    isDeathsDoor
      ? applyDeathsDoorShader(
          flatMat(theme.wallCap, {
            roughness: 0.88,
            metalness: 0.02,
            flatShading: false,
          }),
          {
            family: 'stone_moss',
            cutaway: cutawayUniforms,
            mossStrength: 0.65,
            mossUpBias: 0.45,
            baseContactHeight: 0.0,
            shadowTint: theme.shadowTint,
            variantTag: 'dd_wallcap',
          }
        )
      : applyChiaroscuroShader(
          flatMat(theme.wallCap, {
            roughness: 0.72,
            metalness: 0.12,
            flatShading: theme.id !== 'vaultbreakers',
          }),
          {
            cutaway: cutawayUniforms,
            celStrength: theme.wallCelStrength * 0.88,
            shadowTint: theme.shadowTint,
            los: losUniforms,
            losMinAmbient: 0.08,
            variantTag: `wallcap_${theme.id}`,
          }
        )
  );

  const wallCount = manifest.wallSegments.length;
  const wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, wallCount);
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;

  const wallCapMesh = new THREE.InstancedMesh(wallGeo, wallCapMat, wallCount);
  wallCapMesh.castShadow = false;
  wallCapMesh.receiveShadow = true;

  const capHeight = 0.18;
  for (let i = 0; i < wallCount; i++) {
    const seg = manifest.wallSegments[i];
    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    const fullLen = len + seg.radius * 2;
    const thickness = seg.radius * 2;
    const bodyHeight = Math.max(0.2, seg.height - capHeight);
    const cx = (seg.ax + seg.bx) * 0.5;
    const cz = (seg.az + seg.bz) * 0.5;
    const yaw = -Math.atan2(dz, dx);

    dummy.position.set(cx, bodyHeight * 0.5, cz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(fullLen, bodyHeight, thickness);
    dummy.updateMatrix();
    wallMesh.setMatrixAt(i, dummy.matrix);

    dummy.position.set(cx, seg.height - capHeight * 0.5, cz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(fullLen + 0.06, capHeight, thickness + 0.08);
    dummy.updateMatrix();
    wallCapMesh.setMatrixAt(i, dummy.matrix);
  }
  if (!useSculptedKit) {
    registerInstanced(wallMesh, 'dungeon_walls');
    registerInstanced(wallCapMesh, 'dungeon_wall_caps');
  }

  // ---------------------------------------------------------------------------
  // 4 & 5. Sculpted Hades stone pillars + recessed carved bronze rune collars
  //        (2 InstancedMeshes with cutaway, hand-inked stone UVs & Blender GLB swap)
  // ---------------------------------------------------------------------------
  const pillarCount = manifest.pillars.length;
  if (pillarCount > 0) {
    const pillarStoneAlbedo = isDeathsDoor
      ? null
      : loadHandPaintedTex(
          isVaultbreakers ? './textures/vb_stone_albedo.png' : './textures/hades_stone_albedo.png',
          true,
          1.0
        );
    const pillarStoneBump = isDeathsDoor
      ? null
      : loadHandPaintedTex(
          isVaultbreakers ? './textures/vb_stone_bump.png' : './textures/hades_stone_bump.png',
          false,
          1.0
        );
    const pillarMatOpts: THREE.MeshStandardMaterialParameters = {
      roughness: 0.80,
      metalness: 0.10,
      flatShading: theme.id !== 'vaultbreakers',
    };
    if (pillarStoneAlbedo) pillarMatOpts.map = pillarStoneAlbedo;
    if (pillarStoneBump) {
      pillarMatOpts.bumpMap = pillarStoneBump;
      pillarMatOpts.bumpScale = 0.055;
    }
    const pillarTint = pillarStoneAlbedo
      ? new THREE.Color(theme.pillarStone).lerp(new THREE.Color('#ffffff'), 0.48)
      : theme.pillarStone;

    const pillarGeo = trackGeo(createUnitPillarGeometry());
    const pillarMat = trackMat(
      applyChiaroscuroShader(
        flatMat(pillarTint, pillarMatOpts),
        {
          cutaway: cutawayUniforms,
          celStrength: theme.wallCelStrength,
          baseAoHeight: 0.90,
          baseAoStrength: theme.baseAoStrength,
          rimStrength: theme.pillarRimStrength,
          rimColor: theme.pillarRimColor,
          shadowTint: theme.shadowTint,
          los: losUniforms,
          losMinAmbient: 0.06,
          variantTag: `pillar_${theme.id}`,
        }
      )
    );
    const pillarMesh = new THREE.InstancedMesh(pillarGeo, pillarMat, pillarCount);
    pillarMesh.castShadow = true;
    pillarMesh.receiveShadow = true;

    const runeGeo = trackGeo(new THREE.TorusGeometry(1.0, 0.055, 5, 8));
    runeGeo.rotateX(Math.PI * 0.5);
    const runeMat = trackMat(
      applyChiaroscuroShader(
        flatMat(theme.pillarRune, {
          emissive: theme.pillarRune,
          emissiveIntensity: theme.pillarRuneEmissive,
          roughness: 0.36,
          metalness: 0.58,
        }),
        {
          cutaway: cutawayUniforms,
          celStrength: 0.42,
          rimStrength: 0.22,
          rimColor: '#ffe09e',
          los: losUniforms,
          losMinAmbient: 0.04,
          variantTag: `rune_${theme.id}`,
        }
      )
    );
    const runeMesh = new THREE.InstancedMesh(runeGeo, runeMat, pillarCount);
    runeMesh.castShadow = false;
    runeMesh.receiveShadow = true;

    for (let i = 0; i < pillarCount; i++) {
      const p = manifest.pillars[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, Math.PI / 8, 0);
      dummy.scale.set(p.radius, p.height, p.radius);
      dummy.updateMatrix();
      pillarMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(p.x, Math.min(1.45, p.height * 0.62), p.z);
      dummy.rotation.set(0, Math.PI / 8, 0);
      dummy.scale.set(p.radius, 1, p.radius);
      dummy.updateMatrix();
      runeMesh.setMatrixAt(i, dummy.matrix);
    }
    if (!useSculptedKit) {
      registerInstanced(pillarMesh, 'dungeon_pillars');
      registerInstanced(runeMesh, 'dungeon_pillar_runes');

      // Upgrade in-place to the Blender-sculpted Hades fluted/beveled stone pillar + recessed rune collar
      if (typeof window !== 'undefined' && typeof fetch !== 'undefined') {
        const gltfLoader = new GLTFLoader();
        void gltfLoader
          .loadAsync('./models/props/hades_pillar.glb')
          .then((gltf) => {
            let sculptedStone: THREE.BufferGeometry | null = null;
            let sculptedBronze: THREE.BufferGeometry | null = null;
            gltf.scene.traverse((obj) => {
              if (!(obj instanceof THREE.Mesh)) return;
              const n = obj.name.toLowerCase();
              if (n.includes('stone')) {
                sculptedStone = obj.geometry.clone();
              } else if (n.includes('bronze')) {
                sculptedBronze = obj.geometry.clone();
              }
            });
            if (sculptedStone) {
              trackGeo(sculptedStone);
              pillarMesh.geometry = sculptedStone;
            }
            if (sculptedBronze) {
              trackGeo(sculptedBronze);
              runeMesh.geometry = sculptedBronze;
              // Sculpted bronze collar is authored in unit [0..1] pillar coordinates matching pillarMesh!
              const tmpObj = new THREE.Object3D();
              for (let i = 0; i < pillarCount; i++) {
                const p = manifest.pillars[i];
                tmpObj.position.set(p.x, 0, p.z);
                tmpObj.rotation.set(0, Math.PI / 8, 0);
                tmpObj.scale.set(p.radius, p.height, p.radius);
                tmpObj.updateMatrix();
                runeMesh.setMatrixAt(i, tmpObj.matrix);
              }
              runeMesh.instanceMatrix.needsUpdate = true;
            }
          })
          .catch(() => {
            // Keep textured procedural pillar fallback cleanly if GLB unavailable
          });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Doorway stone thresholds & flanking plinths (1 InstancedMesh)
  // ---------------------------------------------------------------------------
  const doorCount = manifest.doorways.length;
  if (doorCount > 0) {
    const thresholdGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const thresholdMat = trackMat(
      applyChiaroscuroShader(
        flatMat(theme.thresholdStone, { roughness: 0.78, metalness: 0.14 }),
        { celStrength: theme.floorCelStrength, shadowTint: theme.shadowTint, los: losUniforms, variantTag: `threshold_${theme.id}` }
      )
    );
    // 1 floor threshold slab + 2 low flanking jamb plinths per doorway = 3 instances each
    const doorMesh = new THREE.InstancedMesh(thresholdGeo, thresholdMat, doorCount * 3);
    doorMesh.receiveShadow = true;

    for (let i = 0; i < doorCount; i++) {
      const d = manifest.doorways[i];
      const clearSpan = d.width - manifest.wallThickness;
      const isHorizontalWall = d.axis === 'z';
      const yaw = isHorizontalWall ? 0 : Math.PI * 0.5;

      // Flush stone threshold strip across the opening
      dummy.position.set(d.x, 0.015, d.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(clearSpan, 0.03, manifest.wallThickness + 0.36);
      dummy.updateMatrix();
      doorMesh.setMatrixAt(i * 3, dummy.matrix);
      color.set(theme.thresholdStone);
      doorMesh.setColorAt(i * 3, color);

      // Two decorative stone jamb collars hugging the existing wall endcaps
      const offset = d.width * 0.5;
      for (let side = 0; side < 2; side++) {
        const sign = side === 0 ? -1 : 1;
        const jx = isHorizontalWall ? d.x + sign * offset : d.x;
        const jz = isHorizontalWall ? d.z : d.z + sign * offset;
        dummy.position.set(jx, 0.18, jz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(manifest.wallThickness + 0.08, 0.36, manifest.wallThickness + 0.16);
        dummy.updateMatrix();
        doorMesh.setMatrixAt(i * 3 + 1 + side, dummy.matrix);
        color.set(theme.stoneLight);
        doorMesh.setColorAt(i * 3 + 1 + side, color);
      }
    }
    if (!useSculptedKit) {
      registerInstanced(doorMesh, 'dungeon_doorways');
    }
  }

  // ---------------------------------------------------------------------------
  // 7 & 8. Lit Braziers: iron stands + animated amber flames (2 InstancedMeshes)
  // ---------------------------------------------------------------------------
  const brazierPositions = manifest.braziers.map((b) => ({
    x: b.x,
    y: 1.05,
    z: b.z,
    roomId: b.roomId,
  }));

  let brazierFlameMesh: THREE.InstancedMesh | null = null;
  if (brazierPositions.length > 0) {
    const standGeo = trackGeo(createBrazierStandGeometry());
    const standMat = trackMat(
      flatMat(theme.brazierIron, { roughness: 0.55, metalness: 0.58 })
    );
    const standMesh = new THREE.InstancedMesh(standGeo, standMat, brazierPositions.length);
    standMesh.castShadow = false;
    standMesh.receiveShadow = true;

    const flameGeo = trackGeo(new THREE.OctahedronGeometry(0.24, 0));
    const flameMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: theme.brazierCore,
        emissive: theme.brazierFlame,
        emissiveIntensity: 2.1,
        flatShading: true,
        roughness: 0.25,
        metalness: 0.0,
      })
    );
    if (losUniforms) applyLosShader(flameMat, losUniforms, { variantTag: 'brazier_flame', minAmbient: 0.0 });
    brazierFlameMesh = new THREE.InstancedMesh(flameGeo, flameMat, brazierPositions.length);

    for (let i = 0; i < brazierPositions.length; i++) {
      const b = brazierPositions[i];
      dummy.position.set(b.x, 0, b.z);
      dummy.rotation.set(0, (i * 0.7) % (Math.PI * 2), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      standMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(b.x, 1.08, b.z);
      dummy.scale.set(0.95, 1.35, 0.95);
      dummy.updateMatrix();
      brazierFlameMesh.setMatrixAt(i, dummy.matrix);
    }
    if (!useSculptedKit) {
      registerInstanced(standMesh, 'dungeon_brazier_stands');
    }
    registerInstanced(brazierFlameMesh, 'dungeon_brazier_flames');
  }

  // 3 dynamic warm PointLights tracking the 3 closest braziers to hero (0 draw calls!)
  const brazierLights: THREE.PointLight[] = [];
  const lightCount = Math.min(3, brazierPositions.length);
  for (let i = 0; i < lightCount; i++) {
    const pt = new THREE.PointLight(
      theme.brazierLightColor,
      theme.id === 'vaultbreakers' ? 12.5 : 8.5,
      16.5,
      1.5
    );
    const b = brazierPositions[i];
    pt.position.set(b.x, 1.65, b.z);
    group.add(pt);
    brazierLights.push(pt);
  }

  // ---------------------------------------------------------------------------
  // 9 & 10. Interactive Chests: bases + hinged lids (2 InstancedMeshes)
  // ---------------------------------------------------------------------------
  const chestCount = manifest.chests.length;
  let chestBaseMesh: THREE.InstancedMesh | null = null;
  let chestLidMesh: THREE.InstancedMesh | null = null;
  const chestOpenAnim = new Float32Array(chestCount);
  const chestBaseColors: THREE.Color[] = [];
  const chestLidColors: THREE.Color[] = [];
  const chestLootDirty = new Uint8Array(chestCount);
  const tmpChestColor = new THREE.Color();
  const lootAllyColor = new THREE.Color('#36f2cf');
  const lootSelfColor = new THREE.Color('#ffd166');
  const lootRivalColor = new THREE.Color('#ff5a5f');

  if (chestCount > 0) {
    const chestBaseGeo = trackGeo(createChestBaseGeometry());
    const chestLidGeo = trackGeo(createChestLidGeometry());
    const chestMat = trackMat(
      flatMat('#ffffff', { roughness: 0.62, metalness: 0.32 })
    );
    if (losUniforms) applyLosShader(chestMat, losUniforms, { variantTag: 'chest', minAmbient: 0.0 });

    chestBaseMesh = new THREE.InstancedMesh(chestBaseGeo, chestMat, chestCount);
    chestBaseMesh.castShadow = true;
    chestBaseMesh.receiveShadow = true;

    chestLidMesh = new THREE.InstancedMesh(chestLidGeo, chestMat, chestCount);
    chestLidMesh.castShadow = false;
    chestLidMesh.receiveShadow = true;

    const rarityColors: Record<'common' | 'rare' | 'vault', { base: string; lid: string }> = {
      common: { base: '#6e5038', lid: '#805e42' },
      rare: { base: '#7a452e', lid: '#c99c4a' },
      vault: { base: '#3d334f', lid: '#f2c76e' },
    };

    for (let i = 0; i < chestCount; i++) {
      const ch = manifest.chests[i];
      const yawRad = (ch.yawDeg * Math.PI) / 180;
      const palette = rarityColors[ch.rarity] ?? rarityColors.common;
      const baseC = new THREE.Color(palette.base);
      const lidC = new THREE.Color(palette.lid);
      chestBaseColors.push(baseC);
      chestLidColors.push(lidC);

      dummy.position.set(ch.x, 0, ch.z);
      dummy.rotation.set(0, yawRad, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      chestBaseMesh.setMatrixAt(i, dummy.matrix);
      chestBaseMesh.setColorAt(i, baseC);

      // Hinge sits at local (0, 0.44, -0.30) rotated by yawRad
      const hingeX = ch.x - Math.sin(yawRad) * 0.30;
      const hingeZ = ch.z - Math.cos(yawRad) * 0.30;
      dummy.position.set(hingeX, 0.44, hingeZ);
      dummy.rotation.set(0, yawRad, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      chestLidMesh.setMatrixAt(i, dummy.matrix);
      chestLidMesh.setColorAt(i, lidC);
    }

    registerInstanced(chestBaseMesh, 'dungeon_chest_bases');
    registerInstanced(chestLidMesh, 'dungeon_chest_lids');
  }

  // ---------------------------------------------------------------------------
  // 11, 12, 13. Extraction Tears: crystal beacon + capture ring + rift beam
  //             (3 InstancedMeshes)
  // ---------------------------------------------------------------------------
  const seamCount = manifest.seams.length;
  let seamCrystalMesh: THREE.InstancedMesh | null = null;
  let seamRingMesh: THREE.InstancedMesh | null = null;
  let seamBeamMesh: THREE.InstancedMesh | null = null;

  if (seamCount > 0) {
    const crystalGeo = trackGeo(createSeamCrystalGeometry());
    const crystalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: theme.tearDormant,
        emissiveIntensity: 1.45,
        flatShading: true,
        roughness: 0.20,
        metalness: 0.15,
      })
    );
    if (losUniforms) applyLosShader(crystalMat, losUniforms, { variantTag: 'seam_crystal', minAmbient: 0.0 });
    seamCrystalMesh = new THREE.InstancedMesh(crystalGeo, crystalMat, seamCount);

    // Outer radius 1.50m matches poses/raid.json seam.extract_radius_m
    const ringGeo = trackGeo(new THREE.RingGeometry(1.32, 1.50, 24));
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    if (losUniforms) applyLosShader(ringMat, losUniforms, { variantTag: 'seam_ring' });
    seamRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, seamCount);

    const beamGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.58, 4.4, 8, 1, true));
    beamGeo.translate(0, 2.2, 0);
    const beamMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    if (losUniforms) applyLosShader(beamMat, losUniforms, { variantTag: 'seam_beam' });
    seamBeamMesh = new THREE.InstancedMesh(beamGeo, beamMat, seamCount);

    for (let i = 0; i < seamCount; i++) {
      const s = manifest.seams[i];
      dummy.position.set(s.x, 1.25, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      seamCrystalMesh.setMatrixAt(i, dummy.matrix);
      color.set(theme.tearDormant);
      seamCrystalMesh.setColorAt(i, color);

      dummy.position.set(s.x, 0.03, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      seamRingMesh.setMatrixAt(i, dummy.matrix);
      seamRingMesh.setColorAt(i, color);

      dummy.position.set(s.x, 0.04, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.65, 0.5, 0.65);
      dummy.updateMatrix();
      seamBeamMesh.setMatrixAt(i, dummy.matrix);
      color.set(theme.tearOpen);
      seamBeamMesh.setColorAt(i, color);
    }

    registerInstanced(seamCrystalMesh, 'dungeon_seam_crystals');
    registerInstanced(seamRingMesh, 'dungeon_seam_rings');
    registerInstanced(seamBeamMesh, 'dungeon_seam_beams');
  }

  // Optional Vaultbreakers, Chiaroscuro/Hades, or Death's Door v2.0 environmental dressing
  let vbProps: VaultbreakersPropsResult | null = null;
  let ddWorld: DeathsDoorWorldResult | null = null;
  let vbExterior: ExteriorTerrainResult | null = null;
  if (isVaultbreakers) {
    vbProps = buildVaultbreakersProps(manifest, theme, losUniforms);
    group.add(vbProps.group);
    drawCalls += vbProps.drawCalls;
    totalTriangles += vbProps.triangles;
    vbExterior = buildExteriorTerrainAndGrounding(manifest, losUniforms, theme.shadowTint, theme);
    group.add(vbExterior.group);
  } else if (isChiaroscuro) {
    // Surround Chiaroscuro/Hades dungeon with sculpted obsidian-indigo cliffs & wall-to-floor AO grounding
    vbExterior = buildExteriorTerrainAndGrounding(manifest, losUniforms, theme.shadowTint, theme);
    group.add(vbExterior.group);
  } else if (isDeathsDoor) {
    ddWorld = buildDeathsDoorWorld(manifest, cutawayUniforms, los, theme);
    group.add(ddWorld.group);
  }

  // Reusable euler for hinged chest lid rotation (YXZ: yaw first, then local pitch)
  const lidEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  function update(
    dt: number,
    elapsed: number,
    seams?: readonly SeamInfo[],
    chestStates?: readonly ChestVisualState[],
    heroPos?: { x: number; z: number }
  ): void {
    // 1. Animate brazier flames
    if (brazierFlameMesh) {
      for (let i = 0; i < brazierPositions.length; i++) {
        const b = brazierPositions[i];
        const phase = elapsed * 7.2 + i * 1.91;
        const flicker = 0.88 + Math.sin(phase) * 0.14 + Math.cos(phase * 1.7) * 0.08;
        dummy.position.set(b.x, 1.06 + Math.sin(phase * 0.8) * 0.04, b.z);
        dummy.rotation.set(0, elapsed * 1.6 + i, Math.sin(phase * 0.6) * 0.14);
        dummy.scale.set(0.9 * flicker, 1.38 * flicker, 0.9 * flicker);
        dummy.updateMatrix();
        brazierFlameMesh.setMatrixAt(i, dummy.matrix);
      }
      brazierFlameMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Move dynamic brazier point lights to the 3 nearest braziers to hero
    if (brazierLights.length > 0 && heroPos) {
      const ranked = brazierPositions
        .map((b, idx) => ({
          idx,
          b,
          d2: (b.x - heroPos.x) ** 2 + (b.z - heroPos.z) ** 2,
        }))
        .sort((a, b) => a.d2 - b.d2);

      for (let i = 0; i < brazierLights.length; i++) {
        const target = ranked[i];
        const light = brazierLights[i];
        light.position.set(target.b.x, 1.65, target.b.z);
        const vis = los ? Math.max(0.35, los.sampleVisibility(target.b.x, target.b.z)) : 1.0;
        const baseI = isVaultbreakers ? 10.5 : isChiaroscuro ? 9.5 : 7.2;
        light.intensity = (baseI + Math.sin(elapsed * 8.5 + target.idx * 2.1) * 1.3) * vis;
      }
    } else {
      for (let i = 0; i < brazierLights.length; i++) {
        brazierLights[i].intensity = 7.0 + Math.sin(elapsed * 8.0 + i * 2.1) * 1.0;
      }
    }

    // 3. Animate hinged chest lids & dynamic looting color highlight (ally/self/rival)
    if (chestLidMesh && chestBaseMesh && chestStates) {
      let dirty = false;
      let colorDirty = false;
      const step = Math.min(1, dt * 6.5);
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6.5);
      for (let i = 0; i < chestCount; i++) {
        const st = chestStates[i];
        const looter = st?.lootingBy ?? 'none';
        const isBeingLooted = looter !== 'none';
        const targetOpen = (st && st.opened) || isBeingLooted ? 1 : 0;
        const prev = chestOpenAnim[i];
        if (Math.abs(targetOpen - prev) > 0.001) {
          chestOpenAnim[i] = prev + (targetOpen - prev) * step;
          dirty = true;
        }
        const ch = manifest.chests[i];
        const yawRad = (ch.yawDeg * Math.PI) / 180;
        const hingeX = ch.x - Math.sin(yawRad) * 0.30;
        const hingeZ = ch.z - Math.cos(yawRad) * 0.30;
        lidEuler.set(-chestOpenAnim[i] * 1.18, yawRad, 0, 'YXZ');
        dummy.position.set(hingeX, 0.44, hingeZ);
        dummy.rotation.copy(lidEuler);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        chestLidMesh.setMatrixAt(i, dummy.matrix);

        if (isBeingLooted) {
          const tint =
            looter === 'ally' ? lootAllyColor : looter === 'rival' ? lootRivalColor : lootSelfColor;
          const mixAmt = 0.58 + 0.32 * pulse;
          tmpChestColor.copy(chestBaseColors[i]).lerp(tint, mixAmt);
          chestBaseMesh.setColorAt(i, tmpChestColor);
          tmpChestColor.copy(chestLidColors[i]).lerp(tint, mixAmt);
          chestLidMesh.setColorAt(i, tmpChestColor);
          chestLootDirty[i] = 1;
          colorDirty = true;
        } else if (chestLootDirty[i]) {
          chestBaseMesh.setColorAt(i, chestBaseColors[i]);
          chestLidMesh.setColorAt(i, chestLidColors[i]);
          chestLootDirty[i] = 0;
          colorDirty = true;
        }
      }
      if (dirty) chestLidMesh.instanceMatrix.needsUpdate = true;
      if (colorDirty) {
        if (chestBaseMesh.instanceColor) chestBaseMesh.instanceColor.needsUpdate = true;
        if (chestLidMesh.instanceColor) chestLidMesh.instanceColor.needsUpdate = true;
      }
    }

    // 4. Animate extraction tears according to live SeamInfo state
    if (seamCrystalMesh && seamRingMesh && seamBeamMesh) {
      for (let i = 0; i < seamCount; i++) {
        const s = manifest.seams[i];
        const live = seams?.find((item) => item.index === i);
        const state = live ? live.state : SEAM_STATE.DORMANT;
        const progress = live ? live.channelProgress : 0;

        let spinSpeed = 0.85;
        let bobY = 1.22 + Math.sin(elapsed * 2.2 + i * 1.5) * 0.14;
        let crystalScale = 0.92;
        let ringScale = 0.96 + Math.sin(elapsed * 2.0 + i) * 0.04;
        let beamScaleXZ = 0.52;
        let beamScaleY = 0.45;
        let mainHex: string = PALETTE.tearEmerald;
        let beamHex: string = PALETTE.tearCyan;

        if (state === SEAM_STATE.CHANNELING) {
          spinSpeed = 2.6 + progress * 3.5;
          bobY = 1.35 + progress * 0.45 + Math.sin(elapsed * 9.0) * 0.08;
          crystalScale = 1.05 + progress * 0.25;
          ringScale = 0.94 + Math.sin(elapsed * 10.0) * 0.08;
          beamScaleXZ = 0.72 + progress * 0.45;
          beamScaleY = 0.75 + progress * 0.65;
          mainHex = PALETTE.tearChannel;
          beamHex = PALETTE.tearChannel;
        } else if (state === SEAM_STATE.OPEN) {
          spinSpeed = 4.2;
          bobY = 1.65 + Math.sin(elapsed * 4.5 + i) * 0.16;
          crystalScale = 1.28;
          ringScale = 1.0 + Math.sin(elapsed * 6.0) * 0.06;
          beamScaleXZ = 1.25;
          beamScaleY = 1.35;
          mainHex = PALETTE.tearCyan;
          beamHex = PALETTE.tearEmerald;
        } else if (state === SEAM_STATE.SHUT) {
          spinSpeed = 0.15;
          bobY = 0.72;
          crystalScale = 0.58;
          ringScale = 0.72;
          beamScaleXZ = 0.001;
          beamScaleY = 0.001;
          mainHex = PALETTE.tearShut;
          beamHex = PALETTE.tearShut;
        }

        dummy.position.set(s.x, bobY, s.z);
        dummy.rotation.set(0, elapsed * spinSpeed + i * 2.1, 0);
        dummy.scale.set(crystalScale, crystalScale, crystalScale);
        dummy.updateMatrix();
        seamCrystalMesh.setMatrixAt(i, dummy.matrix);
        color.set(mainHex);
        seamCrystalMesh.setColorAt(i, color);

        dummy.position.set(s.x, 0.035, s.z);
        dummy.rotation.set(0, elapsed * 0.35 * (i % 2 === 0 ? 1 : -1), 0);
        dummy.scale.set(ringScale, ringScale, ringScale);
        dummy.updateMatrix();
        seamRingMesh.setMatrixAt(i, dummy.matrix);
        seamRingMesh.setColorAt(i, color);

        dummy.position.set(s.x, 0.04, s.z);
        dummy.rotation.set(0, -elapsed * 1.1, 0);
        dummy.scale.set(beamScaleXZ, beamScaleY, beamScaleXZ);
        dummy.updateMatrix();
        seamBeamMesh.setMatrixAt(i, dummy.matrix);
        color.set(beamHex);
        seamBeamMesh.setColorAt(i, color);
      }

      seamCrystalMesh.instanceMatrix.needsUpdate = true;
      if (seamCrystalMesh.instanceColor) seamCrystalMesh.instanceColor.needsUpdate = true;
      seamRingMesh.instanceMatrix.needsUpdate = true;
      if (seamRingMesh.instanceColor) seamRingMesh.instanceColor.needsUpdate = true;
      seamBeamMesh.instanceMatrix.needsUpdate = true;
      if (seamBeamMesh.instanceColor) seamBeamMesh.instanceColor.needsUpdate = true;
    }

    ddWorld?.update(elapsed);
  }

  function dispose(): void {
    vbProps?.dispose();
    vbExterior?.dispose();
    ddWorld?.dispose();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    group.clear();
  }

  return {
    group,
    update,
    getBrazierPositions: () => brazierPositions,
    getDrawCallCount: () => drawCalls,
    getTriangleCount: () => Math.round(totalTriangles),
    dispose,
  };
}
