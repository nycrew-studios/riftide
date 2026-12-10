import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { SEAM_STATE, type SeamInfo } from '../sim/types';
import {
  sampleGroundHeight,
  type CompiledVisualManifest,
  type MapStructureInstance,
} from './mapTypes';
import type { ChestVisualState, DungeonBuildResult } from './dungeonBuilder';
import { PALETTE } from './palette';

export interface SummonersRiftWorldResult extends DungeonBuildResult {
  readonly ready: Promise<void>;
}

const STRUCTURE_GLB_URLS: Record<MapStructureInstance['kind'], string> = {
  turret_order: './models/maps/structures/turret_order.glb',
  turret_chaos: './models/maps/structures/turret_chaos.glb',
  inhibitor_order: './models/maps/structures/inhibitor_order.glb',
  inhibitor_chaos: './models/maps/structures/inhibitor_chaos.glb',
  nexus_order: './models/maps/structures/nexus_order.glb',
  nexus_chaos: './models/maps/structures/nexus_chaos.glb',
};

/**
 * Builds the playable Default Summoner's Rift 3D world from the optimized
 * meshopt/WebP terrain GLB + all 30 official Order/Chaos Structures
 * (22 Turrets, 6 Inhibitors, 2 Nexuses) alongside terrain-snapped chests,
 * extraction seams, and subtle golden sunlight motes.
 */
export function buildSummonersRiftWorld(manifest: CompiledVisualManifest): SummonersRiftWorldResult {
  const group = new THREE.Group();
  group.name = 'summoners_rift_world';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const loadedRoots: THREE.Object3D[] = [];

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

  // ---------------------------------------------------------------------------
  // 1. Async GLTF + MeshoptDecoder load of Default Summoner's Rift + Structures
  // ---------------------------------------------------------------------------
  const loader = new GLTFLoader();
  const ready = (async () => {
    await MeshoptDecoder.ready;
    loader.setMeshoptDecoder(MeshoptDecoder);

    const mapUrl = manifest.glbMapUrl || './models/maps/summoners_rift_default.glb';
    const structures = manifest.structures ?? [];
    const uniqueKinds = Array.from(new Set(structures.map((s) => s.kind)));

    // Load terrain GLB and all unique structure GLBs concurrently
    const [mapGltf, ...structureGltfs] = await Promise.all([
      loader.loadAsync(mapUrl),
      ...uniqueKinds.map((kind) => loader.loadAsync(STRUCTURE_GLB_URLS[kind])),
    ]);

    const glbScene = mapGltf.scene;
    glbScene.name = 'summoners_rift_default_glb';
    loadedRoots.push(glbScene);

    glbScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geom = obj.geometry as THREE.BufferGeometry;
      if (!geom.getAttribute('normal')) {
        geom.computeVertexNormals();
      }

      obj.frustumCulled = true;
      obj.receiveShadow = true;
      obj.castShadow = false;

      const srcMat = obj.material as THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
      const matName = (srcMat?.name || obj.name || '').toLowerCase();
      if (srcMat && 'map' in srcMat && srcMat.map) {
        srcMat.map.colorSpace = THREE.SRGBColorSpace;
        srcMat.map.anisotropy = 4;
        textures.push(srcMat.map);

        const isBrush = matName.includes('vertexdeform');
        const isBlend = srcMat.transparent && srcMat.alphaTest === 0;
        const baseColor = isBrush
          ? new THREE.Color('#5a8648')
          : new THREE.Color('#6c7172');
        const emColor = isBrush
          ? new THREE.Color('#6f9b58')
          : new THREE.Color('#ffffff');

        // Preserve Riot's hand-painted Summoner's Rift albedo via calibrated emissiveMap + diffuse
        // (total ~1.0 in sunlight, ~0.68 in cast shadow) without blowing out highlights
        const litMat = trackMat(
          new THREE.MeshLambertMaterial({
            color: baseColor,
            map: srcMat.map,
            emissive: emColor,
            emissiveMap: srcMat.map,
            emissiveIntensity: isBrush ? 0.56 : 0.65,
            transparent: isBlend,
            opacity: srcMat.opacity,
            depthWrite: !isBlend,
            alphaTest: srcMat.alphaTest > 0 ? srcMat.alphaTest : 0,
            side: srcMat.side,
          })
        );
        srcMat.dispose();
        obj.material = litMat;
      }

      geom.computeBoundingSphere();

      drawCalls += 1;
      const idx = geom.index;
      totalTriangles += idx ? idx.count / 3 : (geom.getAttribute('position')?.count ?? 0) / 3;
    });

    group.add(glbScene);

    // Prepare reusable structure templates (upgrade materials & shadow flags once per template)
    const templateByKind = new Map<MapStructureInstance['kind'], THREE.Object3D>();
    const templateStats = new Map<MapStructureInstance['kind'], { draws: number; tris: number }>();

    for (let i = 0; i < uniqueKinds.length; i++) {
      const kind = uniqueKinds[i];
      const root = structureGltfs[i].scene;
      loadedRoots.push(root);

      let tDraws = 0;
      let tTris = 0;
      const isChaos = kind.endsWith('_chaos');
      const isCrystal = kind.startsWith('nexus_') || kind.startsWith('inhibitor_');

      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const geom = obj.geometry as THREE.BufferGeometry;
        if (!geom.getAttribute('normal')) {
          geom.computeVertexNormals();
        }
        obj.frustumCulled = true;
        obj.castShadow = true;
        obj.receiveShadow = true;

        const srcMat = obj.material as THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
        if (srcMat && 'map' in srcMat && srcMat.map) {
          srcMat.map.colorSpace = THREE.SRGBColorSpace;
          srcMat.map.anisotropy = 4;
          textures.push(srcMat.map);

          const isBlend = srcMat.transparent && srcMat.alphaTest === 0;
          const litMat = trackMat(
            new THREE.MeshLambertMaterial({
              color: new THREE.Color('#7a7d84'),
              map: srcMat.map,
              emissive: isCrystal
                ? new THREE.Color(isChaos ? '#ffd4d4' : '#d6f2ff')
                : new THREE.Color('#ffffff'),
              emissiveMap: srcMat.map,
              emissiveIntensity: isCrystal ? 0.68 : 0.60,
              transparent: isBlend,
              opacity: srcMat.opacity,
              depthWrite: !isBlend,
              alphaTest: srcMat.alphaTest > 0 ? srcMat.alphaTest : 0,
              side: srcMat.side,
            })
          );
          srcMat.dispose();
          obj.material = litMat;
        }

        geom.computeBoundingSphere();
        tDraws += 1;
        const idx = geom.index;
        tTris += idx ? idx.count / 3 : (geom.getAttribute('position')?.count ?? 0) / 3;
      });

      templateByKind.set(kind, root);
      templateStats.set(kind, { draws: tDraws, tris: tTris });
    }

    // Place all 30 Summoner's Rift structures (Turrets, Inhibitors, Nexuses) on exact terrain sockets
    if (structures.length > 0) {
      const structuresGroup = new THREE.Group();
      structuresGroup.name = 'summoners_rift_structures';

      for (const st of structures) {
        const template = templateByKind.get(st.kind);
        if (!template) continue;
        const instance = template.clone(true);
        instance.name = st.label;
        instance.position.set(st.x, st.y, st.z);
        instance.rotation.set(0, (st.yawDeg * Math.PI) / 180, 0);
        instance.scale.setScalar(st.scale);
        structuresGroup.add(instance);

        const stats = templateStats.get(st.kind);
        if (stats) {
          drawCalls += stats.draws;
          totalTriangles += stats.tris;
        }
      }

      group.add(structuresGroup);
    }
  })();

  // ---------------------------------------------------------------------------
  // 2. Terrain-snapped Interactive Loot Chests (2 InstancedMeshes)
  // ---------------------------------------------------------------------------
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const lidEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  const chestCount = manifest.chests.length;
  const chestOpenAnim = new Float32Array(chestCount);
  let chestBaseMesh: THREE.InstancedMesh | null = null;
  let chestLidMesh: THREE.InstancedMesh | null = null;

  if (chestCount > 0) {
    const baseGeo = trackGeo(new THREE.BoxGeometry(0.95, 0.48, 0.68));
    baseGeo.translate(0, 0.24, 0);
    const lidGeo = trackGeo(new THREE.BoxGeometry(0.98, 0.18, 0.70));
    lidGeo.translate(0, 0.09, 0.34);

    const chestMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.55,
        metalness: 0.35,
      })
    );
    chestBaseMesh = new THREE.InstancedMesh(baseGeo, chestMat, chestCount);
    chestBaseMesh.castShadow = true;
    chestBaseMesh.receiveShadow = true;
    chestLidMesh = new THREE.InstancedMesh(lidGeo, chestMat, chestCount);
    chestLidMesh.castShadow = true;
    chestLidMesh.receiveShadow = true;

    for (let i = 0; i < chestCount; i++) {
      const ch = manifest.chests[i];
      const gy = sampleGroundHeight(manifest, ch.x, ch.z);
      const yaw = (ch.yawDeg * Math.PI) / 180;
      const tint =
        ch.rarity === 'vault'
          ? '#f0c056'
          : ch.rarity === 'rare'
            ? '#6ec8f5'
            : '#9e6c45';

      dummy.position.set(ch.x, gy, ch.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      chestBaseMesh.setMatrixAt(i, dummy.matrix);
      chestBaseMesh.setColorAt(i, color.set(tint));

      const hingeX = ch.x - Math.sin(yaw) * 0.34;
      const hingeZ = ch.z - Math.cos(yaw) * 0.34;
      dummy.position.set(hingeX, gy + 0.48, hingeZ);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      chestLidMesh.setMatrixAt(i, dummy.matrix);
      chestLidMesh.setColorAt(i, color.set(tint));
    }
    chestBaseMesh.instanceMatrix.needsUpdate = true;
    chestLidMesh.instanceMatrix.needsUpdate = true;
    if (chestBaseMesh.instanceColor) chestBaseMesh.instanceColor.needsUpdate = true;
    if (chestLidMesh.instanceColor) chestLidMesh.instanceColor.needsUpdate = true;
    group.add(chestBaseMesh, chestLidMesh);
  }

  // ---------------------------------------------------------------------------
  // 3. Terrain-snapped Extraction Rift Tears (3 InstancedMeshes)
  // ---------------------------------------------------------------------------
  const seamCount = manifest.seams.length;
  let seamCrystalMesh: THREE.InstancedMesh | null = null;
  let seamRingMesh: THREE.InstancedMesh | null = null;
  let seamBeamMesh: THREE.InstancedMesh | null = null;

  if (seamCount > 0) {
    const crystalGeo = trackGeo(new THREE.OctahedronGeometry(0.55, 0));
    crystalGeo.scale(0.68, 1.55, 0.68);
    const crystalMat = trackMat(
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.92 })
    );
    seamCrystalMesh = new THREE.InstancedMesh(crystalGeo, crystalMat, seamCount);

    const ringGeo = trackGeo(new THREE.RingGeometry(1.18, 1.55, 24));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      })
    );
    seamRingMesh = new THREE.InstancedMesh(ringGeo, ringMat, seamCount);

    const beamGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.85, 3.6, 12, 1, true));
    beamGeo.translate(0, 1.8, 0);
    const beamMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    seamBeamMesh = new THREE.InstancedMesh(beamGeo, beamMat, seamCount);

    group.add(seamCrystalMesh, seamRingMesh, seamBeamMesh);
  }

  // ---------------------------------------------------------------------------
  // 4. Subtle Summoner's Rift Sunlight Motes (1 Points draw call)
  // ---------------------------------------------------------------------------
  const MOTE_COUNT = 80;
  const motePositions = new Float32Array(MOTE_COUNT * 3);
  const moteSeeds = new Float32Array(MOTE_COUNT * 3);
  for (let i = 0; i < MOTE_COUNT; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 4 + ((i * 19.7) % 32);
    moteSeeds[i * 3] = Math.cos(a) * r;
    moteSeeds[i * 3 + 1] = 1.0 + ((i * 7.13) % 5.0);
    moteSeeds[i * 3 + 2] = Math.sin(a) * r;
    motePositions[i * 3] = moteSeeds[i * 3];
    motePositions[i * 3 + 1] = moteSeeds[i * 3 + 1];
    motePositions[i * 3 + 2] = moteSeeds[i * 3 + 2];
  }
  const moteGeo = trackGeo(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = trackMat(
    new THREE.PointsMaterial({
      color: '#ffeaa8',
      size: 0.18,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.name = 'summoners_rift_motes';
  motes.frustumCulled = false;
  group.add(motes);

  function update(
    dt: number,
    elapsed: number,
    seams?: readonly SeamInfo[],
    chestStates?: readonly ChestVisualState[],
    heroPos?: { x: number; z: number }
  ): void {
    // 1. Animate chests at exact terrain elevation
    if (chestLidMesh && chestCount > 0) {
      let dirty = false;
      const step = Math.min(1, dt * 8.0);
      for (let i = 0; i < chestCount; i++) {
        const st = chestStates?.find((c) => c.index === i);
        const targetOpen = st?.opened ? 1 : 0;
        const prev = chestOpenAnim[i];
        if (Math.abs(targetOpen - prev) > 0.001) {
          chestOpenAnim[i] = prev + (targetOpen - prev) * step;
          dirty = true;
        }
        if (dirty) {
          const ch = manifest.chests[i];
          const gy = sampleGroundHeight(manifest, ch.x, ch.z);
          const yaw = (ch.yawDeg * Math.PI) / 180;
          const hingeX = ch.x - Math.sin(yaw) * 0.34;
          const hingeZ = ch.z - Math.cos(yaw) * 0.34;
          lidEuler.set(-chestOpenAnim[i] * 1.18, yaw, 0, 'YXZ');
          dummy.position.set(hingeX, gy + 0.48, hingeZ);
          dummy.rotation.copy(lidEuler);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          chestLidMesh.setMatrixAt(i, dummy.matrix);
        }
      }
      if (dirty) chestLidMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Animate extraction tears snapped to terrain height
    if (seamCrystalMesh && seamRingMesh && seamBeamMesh) {
      for (let i = 0; i < seamCount; i++) {
        const s = manifest.seams[i];
        const gy = sampleGroundHeight(manifest, s.x, s.z);
        const live = seams?.find((item) => item.index === i);
        const state = live ? live.state : SEAM_STATE.DORMANT;
        const progress = live ? live.channelProgress : 0;
        const radiusScale = (live?.extractRadiusM ?? 1.55) / 1.55;

        let spinSpeed = 0.85;
        let bobY = gy + 1.25 + Math.sin(elapsed * 2.2 + i * 1.5) * 0.14;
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
          bobY = gy + 1.48 + chProg * 0.35 + Math.sin(elapsed * 7.5 + i) * 0.12;
          crystalScale = 1.12 + chProg * 0.25;
          ringScale = (0.92 + Math.sin(elapsed * 7.5) * 0.08) * radiusScale;
          beamScaleXZ = 0.95 + chProg * 0.55;
          beamScaleY = 1.65 + chProg * 1.15 + Math.sin(elapsed * 7.0) * 0.2;
          mainHex = '#ff9f43';
          beamHex = '#ff6b4a';
        } else if (state === SEAM_STATE.CHANNELING) {
          spinSpeed = 2.6 + progress * 3.5;
          bobY = gy + 1.38 + progress * 0.45 + Math.sin(elapsed * 9.0) * 0.08;
          crystalScale = 1.05 + progress * 0.25;
          ringScale = (0.94 + Math.sin(elapsed * 10.0) * 0.08) * radiusScale;
          beamScaleXZ = 0.85 + progress * 0.55;
          beamScaleY = 1.6 + progress * 1.0;
          mainHex = '#fff1a8';
          beamHex = '#ffe082';
        } else if (state === SEAM_STATE.OPEN) {
          spinSpeed = 4.2;
          bobY = gy + 1.65 + Math.sin(elapsed * 4.5 + i) * 0.16;
          crystalScale = 1.28;
          ringScale = (1.0 + Math.sin(elapsed * 5.0) * 0.05) * radiusScale;
          beamScaleXZ = 1.25;
          beamScaleY = 1.35;
          mainHex = PALETTE.tearCyan;
          beamHex = PALETTE.tearEmerald;
        } else if (state === SEAM_STATE.SHUT) {
          spinSpeed = 0.15;
          bobY = gy + 0.72;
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
        seamCrystalMesh.setColorAt(i, color.set(mainHex));

        dummy.position.set(s.x, gy + 0.06, s.z);
        dummy.rotation.set(0, elapsed * 0.35 * (i % 2 === 0 ? 1 : -1), 0);
        dummy.scale.set(ringScale, ringScale, ringScale);
        dummy.updateMatrix();
        seamRingMesh.setMatrixAt(i, dummy.matrix);
        seamRingMesh.setColorAt(i, color.set(mainHex));

        dummy.position.set(s.x, gy + 0.06, s.z);
        dummy.rotation.set(0, -elapsed * 1.1, 0);
        dummy.scale.set(beamScaleXZ, beamScaleY, beamScaleXZ);
        dummy.updateMatrix();
        seamBeamMesh.setMatrixAt(i, dummy.matrix);
        seamBeamMesh.setColorAt(i, color.set(beamHex));
      }
      seamCrystalMesh.instanceMatrix.needsUpdate = true;
      seamRingMesh.instanceMatrix.needsUpdate = true;
      seamBeamMesh.instanceMatrix.needsUpdate = true;
      if (seamCrystalMesh.instanceColor) seamCrystalMesh.instanceColor.needsUpdate = true;
      if (seamRingMesh.instanceColor) seamRingMesh.instanceColor.needsUpdate = true;
      if (seamBeamMesh.instanceColor) seamBeamMesh.instanceColor.needsUpdate = true;
    }

    // 3. Drift subtle sunlight motes around the hero
    const hx = heroPos?.x ?? manifest.playerStart.x;
    const hz = heroPos?.z ?? manifest.playerStart.z;
    const hgy = sampleGroundHeight(manifest, hx, hz);
    const posAttr = moteGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < MOTE_COUNT; i++) {
      const sx = moteSeeds[i * 3];
      const sy = moteSeeds[i * 3 + 1];
      const sz = moteSeeds[i * 3 + 2];
      const driftY = ((sy + elapsed * 0.22) % 5.0 + 5.0) % 5.0;
      const swayX = Math.sin(elapsed * 0.65 + i * 1.3) * 0.85;
      const swayZ = Math.cos(elapsed * 0.55 + i * 0.9) * 0.85;
      posAttr.setXYZ(i, hx + sx + swayX, hgy + 0.45 + driftY, hz + sz + swayZ);
    }
    posAttr.needsUpdate = true;
  }

  function dispose(): void {
    for (const root of loadedRoots) {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
        }
      });
    }
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    group.clear();
  }

  return {
    group,
    ready,
    update,
    getBrazierPositions: () => [],
    getDrawCallCount: () => drawCalls,
    getTriangleCount: () => Math.round(totalTriangles),
    dispose,
  };
}
