import * as THREE from 'three';
import { lootPaint } from './lootPaint';
import { dungeonChest } from './lootArt';
import { buildTears } from './tearArt';
import type { SeamInfo } from '../sim/types';
import type { ArtThemeConfig } from './artTheme';
import { applyLosShader, type LosUniforms } from './losOcclusion';
import type { CompiledVisualManifest } from './mapTypes';
import { geometryTriangles, mergeSimpleGeometries } from './mergeGeometry';
import { flatMat } from './palette';

export type LooterRelation = 'none' | 'self' | 'ally' | 'rival';

export interface ChestVisualState {
  index: number;
  opened: boolean;
  locked?: boolean;
  scanning?: boolean;
  /** Highlights chest & swings lid open when self, an ally, or a visible rival is actively looting it */
  lootingBy?: LooterRelation;
}

/** The things a player uses in a level: loot chests and extraction tears. Shared by every world kit. */
export interface InteractablesResult {
  meshes: THREE.InstancedMesh[];
  chestBaseMesh: THREE.InstancedMesh | null;
  chestLidMesh: THREE.InstancedMesh | null;
  drawCalls: number;
  triangles: number;
  update(
    dt: number,
    elapsed: number,
    seams?: readonly SeamInfo[],
    chestStates?: readonly ChestVisualState[]
  ): void;
  dispose(): void;
}

/** Low-poly chest base + brass/iron framing bands (width 1.1m, depth 0.64m, height 0.46m). */
function createChestBaseGeometry(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1.06, 0.44, 0.60);
  box.translate(0, 0.22, 0);

  const bandL = new THREE.BoxGeometry(0.10, 0.46, 0.64);
  bandL.translate(-0.36, 0.23, 0);

  const bandR = new THREE.BoxGeometry(0.10, 0.46, 0.64);
  bandR.translate(0.36, 0.23, 0);

  const clasp = new THREE.BoxGeometry(0.16, 0.18, 0.08);
  clasp.translate(0, 0.34, 0.31);

  return mergeSimpleGeometries([box, bandL, bandR, clasp]);
}

/** Chest lid with its origin at the rear hinge, so rotating X tilts the lid open. */
function createChestLidGeometry(): THREE.BufferGeometry {
  const lower = new THREE.BoxGeometry(1.10, 0.14, 0.64);
  lower.translate(0, 0.07, 0.30);

  const crown = new THREE.BoxGeometry(1.04, 0.12, 0.44);
  crown.translate(0, 0.19, 0.30);

  return mergeSimpleGeometries([lower, crown]);
}

const CHEST_RARITY_COLORS: Record<'common' | 'rare' | 'vault', { base: string; lid: string }> = {
  common: { base: '#6e5038', lid: '#805e42' },
  rare: { base: '#7a452e', lid: '#c99c4a' },
  vault: { base: '#3d334f', lid: '#f2c76e' },
};

export function buildInteractables(
  manifest: CompiledVisualManifest,
  theme: Pick<ArtThemeConfig, 'tearDormant' | 'tearOpen'> & Partial<Pick<ArtThemeConfig, 'id'>>,
  losUniforms?: LosUniforms,
  chestGeometry?: () => { base: THREE.BufferGeometry; lid: THREE.BufferGeometry }
): InteractablesResult {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const meshes: THREE.InstancedMesh[] = [];
  let triangles = 0;

  const dummy = new THREE.Object3D();


  const register = (mesh: THREE.InstancedMesh, name: string): void => {
    mesh.name = name;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    meshes.push(mesh);
    triangles += geometryTriangles(mesh.geometry) * mesh.count;
  };

  // Chests: bases + hinged lids (2 InstancedMeshes)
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
    const chest = chestGeometry?.() ?? (theme.id === 'chiaroscuro' ? dungeonChest() : undefined);
    const chestBaseGeo = chest?.base ?? createChestBaseGeometry();
    const chestLidGeo = chest?.lid ?? createChestLidGeometry();
    geometries.push(chestBaseGeo, chestLidGeo);
    const chestMat = flatMat('#ffffff', { roughness: 0.62, metalness: 0.32 });
    chestMat.vertexColors = Boolean(chest);
    if (chest && !chestGeometry) chestMat.map = lootPaint();
    materials.push(chestMat);
    if (losUniforms) applyLosShader(chestMat, losUniforms, { variantTag: 'chest', minAmbient: 0.0 });

    chestBaseMesh = new THREE.InstancedMesh(chestBaseGeo, chestMat, chestCount);
    chestBaseMesh.castShadow = true;
    chestBaseMesh.receiveShadow = true;

    chestLidMesh = new THREE.InstancedMesh(chestLidGeo, chestMat, chestCount);
    chestLidMesh.castShadow = false;
    chestLidMesh.receiveShadow = true;

    for (let i = 0; i < chestCount; i++) {
      const ch = manifest.chests[i];
      const yawRad = (ch.yawDeg * Math.PI) / 180;
      const palette = CHEST_RARITY_COLORS[ch.rarity] ?? CHEST_RARITY_COLORS.common;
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

    register(chestBaseMesh, 'dungeon_chest_bases');
    register(chestLidMesh, 'dungeon_chest_lids');
  }

  const tears = buildTears(manifest.seams, losUniforms, undefined, theme);
  if (tears) for (const mesh of tears.meshes) register(mesh, mesh.name);

  // Reusable euler for hinged chest lid rotation (YXZ: yaw first, then local pitch)
  const lidEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  function update(
    dt: number,
    elapsed: number,
    seams?: readonly SeamInfo[],
    chestStates?: readonly ChestVisualState[]
  ): void {
    // Hinged chest lids & dynamic looting color highlight (ally/self/rival)
    if (chestLidMesh && chestBaseMesh && chestStates) {
      let dirty = false;
      let colorDirty = false;
      const step = Math.min(1, dt * 6.5);
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6.5);
      for (let i = 0; i < chestCount; i++) {
        const st = chestStates[i];
        const looter = st?.lootingBy ?? 'none';
        const isBeingLooted = looter !== 'none';
        const targetOpen = !st?.locked && (st?.opened || isBeingLooted) ? 1 : 0;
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

        if (st?.locked) {
          if (chestLootDirty[i]) chestBaseMesh.setColorAt(i, chestBaseColors[i]);
          tmpChestColor.copy(chestLidColors[i]).lerp(lootSelfColor, 0.32 + 0.28 * pulse);
          chestLidMesh.setColorAt(i, tmpChestColor);
          chestLootDirty[i] = 1;
          colorDirty = true;
        } else if (isBeingLooted) {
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

    tears?.update(elapsed, seams);
  }

  function dispose(): void {
    tears?.dispose();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  }

  return { meshes, chestBaseMesh, chestLidMesh, drawCalls: meshes.length, triangles, update, dispose };
}
