import * as THREE from 'three';
import { SEAM_STATE, type SeamInfo } from '../sim/types';
import type { ArtThemeConfig } from './artTheme';
import { applyLosShader, type LosUniforms } from './losOcclusion';
import type { CompiledVisualManifest } from './mapTypes';
import { geometryTriangles, mergeSimpleGeometries } from './mergeGeometry';
import { flatMat, PALETTE } from './palette';

export type LooterRelation = 'none' | 'self' | 'ally' | 'rival';

export interface ChestVisualState {
  index: number;
  opened: boolean;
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

/** Tall faceted crystal shard for extraction tears. */
function createSeamCrystalGeometry(): THREE.BufferGeometry {
  const main = new THREE.OctahedronGeometry(0.42, 0);
  main.scale(0.68, 2.15, 0.68);

  const shardA = new THREE.OctahedronGeometry(0.18, 0);
  shardA.scale(0.6, 1.5, 0.6);
  shardA.translate(0.45, -0.22, 0.15);

  const shardB = new THREE.OctahedronGeometry(0.16, 0);
  shardB.scale(0.6, 1.4, 0.6);
  shardB.translate(-0.42, 0.18, -0.18);

  return mergeSimpleGeometries([main, shardA, shardB]);
}

const CHEST_RARITY_COLORS: Record<'common' | 'rare' | 'vault', { base: string; lid: string }> = {
  common: { base: '#6e5038', lid: '#805e42' },
  rare: { base: '#7a452e', lid: '#c99c4a' },
  vault: { base: '#3d334f', lid: '#f2c76e' },
};

export function buildInteractables(
  manifest: CompiledVisualManifest,
  theme: Pick<ArtThemeConfig, 'tearDormant' | 'tearOpen'>,
  losUniforms?: LosUniforms
): InteractablesResult {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const meshes: THREE.InstancedMesh[] = [];
  let triangles = 0;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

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
    const chestBaseGeo = createChestBaseGeometry();
    const chestLidGeo = createChestLidGeometry();
    geometries.push(chestBaseGeo, chestLidGeo);
    const chestMat = flatMat('#ffffff', { roughness: 0.62, metalness: 0.32 });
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

  // Extraction tears: crystal beacon + capture ring + rift beam (3 InstancedMeshes)
  const seamCount = manifest.seams.length;
  let seamCrystalMesh: THREE.InstancedMesh | null = null;
  let seamRingMesh: THREE.InstancedMesh | null = null;
  let seamBeamMesh: THREE.InstancedMesh | null = null;

  if (seamCount > 0) {
    const crystalGeo = createSeamCrystalGeometry();
    const crystalMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: theme.tearDormant,
      emissiveIntensity: 1.45,
      flatShading: true,
      roughness: 0.20,
      metalness: 0.15,
    });
    if (losUniforms) applyLosShader(crystalMat, losUniforms, { variantTag: 'seam_crystal', minAmbient: 0.0 });
    seamCrystalMesh = new THREE.InstancedMesh(crystalGeo, crystalMat, seamCount);

    // Outer radius 1.50m matches poses/raid.json seam.extract_radius_m
    const ringGeo = new THREE.RingGeometry(1.32, 1.50, 24);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    if (losUniforms) applyLosShader(ringMat, losUniforms, { variantTag: 'seam_ring' });
    seamRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, seamCount);

    const beamGeo = new THREE.CylinderGeometry(0.18, 0.58, 4.4, 8, 1, true);
    beamGeo.translate(0, 2.2, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    if (losUniforms) applyLosShader(beamMat, losUniforms, { variantTag: 'seam_beam' });
    seamBeamMesh = new THREE.InstancedMesh(beamGeo, beamMat, seamCount);

    geometries.push(crystalGeo, ringGeo, beamGeo);
    materials.push(crystalMat, ringMat, beamMat);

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
      dummy.updateMatrix();
      seamRingMesh.setMatrixAt(i, dummy.matrix);
      seamRingMesh.setColorAt(i, color);

      dummy.position.set(s.x, 0.04, s.z);
      dummy.scale.set(0.65, 0.5, 0.65);
      dummy.updateMatrix();
      seamBeamMesh.setMatrixAt(i, dummy.matrix);
      color.set(theme.tearOpen);
      seamBeamMesh.setColorAt(i, color);
    }

    register(seamCrystalMesh, 'dungeon_seam_crystals');
    register(seamRingMesh, 'dungeon_seam_rings');
    register(seamBeamMesh, 'dungeon_seam_beams');
  }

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

    // Extraction tears follow the live SeamInfo state
    if (seamCrystalMesh && seamRingMesh && seamBeamMesh) {
      for (let i = 0; i < seamCount; i++) {
        const s = manifest.seams[i];
        const live = seams?.find((item) => item.index === i);
        const state = live ? live.state : SEAM_STATE.DORMANT;
        const progress = live ? live.channelProgress : 0;
        const radiusScale = (live?.extractRadiusM ?? 1.5) / 1.5;

        let spinSpeed = 0.85;
        let bobY = 1.22 + Math.sin(elapsed * 2.2 + i * 1.5) * 0.14;
        let crystalScale = 0.92;
        let ringScale = (0.96 + Math.sin(elapsed * 2.0 + i) * 0.04) * radiusScale;
        let beamScaleXZ = 0.52;
        let beamScaleY = 0.45;
        let mainHex: string = PALETTE.tearEmerald;
        let beamHex: string = PALETTE.tearCyan;

        if (state === SEAM_STATE.CHARGING) {
          const chTotal = live?.chargeTicksTotal ?? 0;
          const chProg = chTotal > 0 ? Math.max(0, Math.min(1, 1 - (live?.chargeTicksLeft ?? 0) / chTotal)) : 0.5;
          spinSpeed = 2.4 + chProg * 3.0;
          bobY = 1.48 + chProg * 0.35 + Math.sin(elapsed * 7.5 + i) * 0.12;
          crystalScale = 1.12 + chProg * 0.25;
          ringScale = (0.92 + Math.sin(elapsed * 7.5) * 0.08) * radiusScale;
          beamScaleXZ = 0.95 + chProg * 0.55;
          beamScaleY = 1.65 + chProg * 1.15 + Math.sin(elapsed * 7.0) * 0.2;
          mainHex = '#ff9f43';
          beamHex = '#ff6b4a';
        } else if (state === SEAM_STATE.CHANNELING) {
          spinSpeed = 2.6 + progress * 3.5;
          bobY = 1.35 + progress * 0.45 + Math.sin(elapsed * 9.0) * 0.08;
          crystalScale = 1.05 + progress * 0.25;
          ringScale = (0.94 + Math.sin(elapsed * 10.0) * 0.08) * radiusScale;
          beamScaleXZ = 0.85 + progress * 0.55;
          beamScaleY = 1.6 + progress * 1.0;
          mainHex = '#fff1a8';
          beamHex = '#ffe082';
        } else if (state === SEAM_STATE.OPEN) {
          spinSpeed = 4.2;
          bobY = 1.65 + Math.sin(elapsed * 4.5 + i) * 0.16;
          crystalScale = 1.28;
          ringScale = (1.0 + Math.sin(elapsed * 5.0) * 0.05) * radiusScale;
          beamScaleXZ = 1.25;
          beamScaleY = 1.35;
          mainHex = PALETTE.tearCyan;
          beamHex = PALETTE.tearEmerald;
        } else if (state === SEAM_STATE.SHUT) {
          spinSpeed = 0.15;
          bobY = 0.72;
          crystalScale = 0.58;
          ringScale = 0.72 * radiusScale;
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
  }

  function dispose(): void {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  }

  return { meshes, chestBaseMesh, chestLidMesh, drawCalls: meshes.length, triangles, update, dispose };
}
