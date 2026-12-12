import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CompiledVisualManifest } from './mapTypes';
import type { CutawayUniforms } from './cutaway';
import type { ArtThemeConfig } from './artTheme';
import type { LosUniforms } from './losOcclusion';
import { applyChiaroscuroShader } from './stylizedShader';
import { flatMat } from './palette';

export type BiomeId = 'obsidian_citadel';

export interface BiomeKitConfig {
  id: BiomeId;
  label: string;
  models: {
    pillar: string;
    wallSegment: string;
    cornerColumn: string;
    doorwayArch: string;
    brazier: string;
    chestBase: string;
    chestLid: string;
    rubbleScatter: string;
  };
  textures: {
    floorAlbedo: string;
    floorBump: string;
    wallAlbedo: string;
    wallBump: string;
    stoneAlbedo: string;
    stoneBump: string;
  };
}

export const BIOME_KITS: Record<BiomeId, BiomeKitConfig> = {
  obsidian_citadel: {
    id: 'obsidian_citadel',
    label: 'Obsidian Citadel',
    models: {
      pillar: './models/biomes/obsidian_citadel/pillar.glb',
      wallSegment: './models/biomes/obsidian_citadel/wall_segment.glb',
      cornerColumn: './models/biomes/obsidian_citadel/corner_column.glb',
      doorwayArch: './models/biomes/obsidian_citadel/doorway_arch.glb',
      brazier: './models/biomes/obsidian_citadel/brazier.glb',
      chestBase: './models/biomes/obsidian_citadel/chest_base.glb',
      chestLid: './models/biomes/obsidian_citadel/chest_lid.glb',
      rubbleScatter: './models/biomes/obsidian_citadel/rubble_scatter.glb',
    },
    textures: {
      floorAlbedo: './textures/hades_stone_albedo.png',
      floorBump: './textures/hades_stone_bump.png',
      wallAlbedo: './textures/torch_ink_wall_albedo.png',
      wallBump: './textures/torch_ink_wall_bump.png',
      stoneAlbedo: './textures/hades_stone_albedo.png',
      stoneBump: './textures/hades_stone_bump.png',
    },
  },
};

export function resolveBiomeKit(biomeId?: string): BiomeKitConfig {
  if (biomeId && biomeId in BIOME_KITS) {
    return BIOME_KITS[biomeId as BiomeId];
  }
  return BIOME_KITS.obsidian_citadel;
}

export interface BiomeUpgradeTargets {
  wallMesh: THREE.InstancedMesh;
  wallCapMesh: THREE.InstancedMesh;
  pillarMesh: THREE.InstancedMesh | null;
  /** Same dense order as the instanced columns. The map can also contain natural cover. */
  columns: Readonly<CompiledVisualManifest['pillars']>;
  runeMesh: THREE.InstancedMesh | null;
  doorMesh: THREE.InstancedMesh | null;
  brazierStandMesh: THREE.InstancedMesh | null;
  chestBaseMesh: THREE.InstancedMesh | null;
  chestLidMesh: THREE.InstancedMesh | null;
  stoneMat: THREE.Material;
  bronzeMat: THREE.Material;
}

export interface BiomeKitExtraResult {
  group: THREE.Group;
  drawCalls: number;
  dispose(): void;
}

interface SubmeshGeometries {
  stone: THREE.BufferGeometry | null;
  bronze: THREE.BufferGeometry | null;
  first: THREE.BufferGeometry | null;
}

/** Use a single cracked slab from the original painting on the raised capital. */
function shadePillar(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  const colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const cap = y >= 0.959 && Math.hypot(x, z) < 0.83;
    if (cap) uv.setXY(i, (383 + x * 65) / 512, 1 - (385 + z * 65) / 512);
    const tone = cap ? (y > 0.995 ? 1.1 : 0.77) : y > 0.94 ? 0.65 : y < 0.14 ? 0.74 : 1;
    colors.setXYZ(i, tone, tone, tone);
  }
  uv.needsUpdate = true;
  geometry.setAttribute('color', colors);
}

function extractSubmeshes(scene: THREE.Object3D): SubmeshGeometries {
  let stone: THREE.BufferGeometry | null = null;
  let bronze: THREE.BufferGeometry | null = null;
  let first: THREE.BufferGeometry | null = null;
  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const g = obj.geometry.clone();
    if (!first) first = g;
    const n = obj.name.toLowerCase();
    if (n.includes('bronze') || n.includes('rune') || n.includes('gold')) {
      bronze = g;
    } else if (n.includes('stone') || !stone) {
      stone = g;
    }
  });
  return { stone, bronze, first };
}

function bakeTransformedCopy(src: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  // Strip extraneous attributes so mergeGeometries succeeds cleanly across different GLBs
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const cnt = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
  }
  g.applyMatrix4(matrix);
  return g;
}

function collectWallCorners(manifest: CompiledVisualManifest): Array<{ x: number; z: number; h: number; t: number }> {
  const seen = new Map<string, { x: number; z: number; h: number; t: number }>();
  const snapKey = (x: number, z: number) => `${Math.round(x * 10)}_${Math.round(z * 10)}`;
  for (const seg of manifest.wallSegments) {
    const t = seg.radius * 2;
    for (const [px, pz] of [
      [seg.ax, seg.az],
      [seg.bx, seg.bz],
    ]) {
      const k = snapKey(px, pz);
      const prev = seen.get(k);
      if (!prev || seg.height > prev.h) {
        seen.set(k, { x: px, z: pz, h: seg.height, t });
      }
    }
  }
  return Array.from(seen.values());
}

function computeCornerRubblePlacements(
  manifest: CompiledVisualManifest
): Array<{ x: number; z: number; yaw: number; scale: number }> {
  const blockers: Array<{ x: number; z: number; r: number }> = [
    { x: manifest.playerStart.x, z: manifest.playerStart.z, r: 2.2 },
    ...manifest.doorways.map((d) => ({ x: d.x, z: d.z, r: Math.max(2.6, d.width * 0.75) })),
    ...manifest.braziers.map((b) => ({ x: b.x, z: b.z, r: 1.8 })),
    ...manifest.chests.map((c) => ({ x: c.x, z: c.z, r: 2.1 })),
    ...manifest.pillars.map((p) => ({ x: p.x, z: p.z, r: p.radius + 1.4 })),
    ...manifest.seams.map((s) => ({ x: s.x, z: s.z, r: 2.4 })),
    ...manifest.spawns.map((s) => ({ x: s.x, z: s.z, r: 1.9 })),
  ];

  const placements: Array<{ x: number; z: number; yaw: number; scale: number }> = [];
  const inset = manifest.wallThickness * 0.5 + 0.62;
  let hash = 1337;
  const nextRand = () => {
    hash = (hash * 1664525 + 1013904223) >>> 0;
    return hash / 4294967296;
  };

  for (const room of manifest.rooms) {
    const w = room.maxX - room.minX;
    const d = room.maxZ - room.minZ;
    if (w < 6 || d < 6) continue;
    const corners: Array<[number, number, number]> = [
      [room.minX + inset, room.minZ + inset, Math.PI * 0.25],
      [room.maxX - inset, room.minZ + inset, -Math.PI * 0.25],
      [room.minX + inset, room.maxZ - inset, Math.PI * 0.75],
      [room.maxX - inset, room.maxZ - inset, -Math.PI * 0.75],
    ];
    for (const [cx, cz, baseYaw] of corners) {
      if (nextRand() < 0.42) continue;
      const clear = blockers.every((b) => Math.hypot(cx - b.x, cz - b.z) >= b.r);
      if (!clear) continue;
      placements.push({
        x: cx,
        z: cz,
        yaw: baseYaw + (nextRand() - 0.5) * 0.5,
        scale: 0.85 + nextRand() * 0.30,
      });
      blockers.push({ x: cx, z: cz, r: 1.6 });
    }
  }
  return placements;
}

/**
 * Upgrade dungeon primitives in-place to the active modular sculpted biome kit (`obsidian_citadel`, etc.).
 *
 * Uses static geometry batching for corner piers + doorway arches (1 DC) and all architectural
 * bronze trim (1 DC, replacing `wallCapMesh`) so the entire 8-piece sculpted kit adds ONLY +1 net DC
 * over the primitive dungeon while preserving 0.000m collision parity, Bayer cutaway & LoL FOW!
 */
export function attachModularBiomeKit(
  manifest: CompiledVisualManifest,
  targets: BiomeUpgradeTargets,
  cutaway: CutawayUniforms,
  theme: ArtThemeConfig,
  los?: LosUniforms
): BiomeKitExtraResult {
  const group = new THREE.Group();
  const kit = resolveBiomeKit(manifest.biome);
  group.name = `biome_kit_${kit.id}`;

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  let drawCalls = 0;

  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return {
      group,
      drawCalls: 0,
      dispose: () => {
        group.clear();
      },
    };
  }

  const loader = new GLTFLoader();
  const dummy = new THREE.Object3D();

  const bronzeCutawayMat = trackMat(
    applyChiaroscuroShader(
      flatMat(theme.pillarRune, {
        emissive: theme.pillarRune,
        emissiveIntensity: Math.max(0.18, theme.pillarRuneEmissive * 0.72),
        roughness: 0.36,
        metalness: 0.64,
      }),
      {
        cutaway,
        celStrength: 0.42,
        rimStrength: 0.22,
        rimColor: '#ffe09e',
        shadowTint: theme.shadowTint,
        los,
        losMinAmbient: 0.05,
        variantTag: `biome_bronze_${kit.id}_${theme.id}`,
      }
    )
  );

  const rubbleMat = trackMat(
    applyChiaroscuroShader(
      flatMat(theme.stoneLight, {
        roughness: 0.86,
        metalness: 0.08,
        flatShading: theme.id !== 'vaultbreakers',
      }),
      {
        celStrength: theme.wallCelStrength * 0.8,
        shadowTint: theme.shadowTint,
        los,
        losMinAmbient: 0.05,
        variantTag: `biome_rubble_${kit.id}_${theme.id}`,
      }
    )
  );

  // 1-3. Load Wall, Corner Column, and Doorway Arch together -> batch static stone & bronze!
  //      - wallMesh gets sculpted stone wall geometry (0 extra DCs)
  //      - corner columns + doorway stone arches merge into 1 static Mesh replacing doorMesh (0 extra DCs!)
  //      - wall + corner + doorway bronze trim merges into 1 static Mesh replacing wallCapMesh (0 extra DCs!)
  const corners = collectWallCorners(manifest);
  void Promise.all([
    loader.loadAsync(kit.models.wallSegment).catch(() => null),
    loader.loadAsync(kit.models.cornerColumn).catch(() => null),
    loader.loadAsync(kit.models.doorwayArch).catch(() => null),
  ]).then(([wallGltf, cornerGltf, doorGltf]) => {
    const wallParts = wallGltf ? extractSubmeshes(wallGltf.scene) : null;
    const cornerParts = cornerGltf ? extractSubmeshes(cornerGltf.scene) : null;
    const doorParts = doorGltf ? extractSubmeshes(doorGltf.scene) : null;

    const archStoneBatch: THREE.BufferGeometry[] = [];
    const bronzeBatch: THREE.BufferGeometry[] = [];

    if (wallParts?.stone) {
      trackGeo(wallParts.stone);
      targets.wallMesh.geometry = wallParts.stone;
      for (let i = 0; i < manifest.wallSegments.length; i++) {
        const seg = manifest.wallSegments[i];
        const dx = seg.bx - seg.ax;
        const dz = seg.bz - seg.az;
        const fullLen = Math.hypot(dx, dz) + seg.radius * 2;
        const thickness = seg.radius * 2;
        dummy.position.set((seg.ax + seg.bx) * 0.5, 0, (seg.az + seg.bz) * 0.5);
        dummy.rotation.set(0, -Math.atan2(dz, dx), 0);
        dummy.scale.set(fullLen, seg.height, thickness);
        dummy.updateMatrix();
        targets.wallMesh.setMatrixAt(i, dummy.matrix);
        if (wallParts.bronze) {
          bronzeBatch.push(bakeTransformedCopy(wallParts.bronze, dummy.matrix));
        }
      }
      targets.wallMesh.instanceMatrix.needsUpdate = true;
    }

    if (cornerParts?.stone) {
      for (const c of corners) {
        dummy.position.set(c.x, 0, c.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(c.t, c.h, c.t);
        dummy.updateMatrix();
        archStoneBatch.push(bakeTransformedCopy(cornerParts.stone, dummy.matrix));
        if (cornerParts.bronze) {
          bronzeBatch.push(bakeTransformedCopy(cornerParts.bronze, dummy.matrix));
        }
      }
      cornerParts.stone.dispose();
    }
    cornerParts?.bronze?.dispose();
    wallParts?.bronze?.dispose();

    if (doorParts?.stone) {
      for (const d of manifest.doorways) {
        const clearSpan = Math.max(1.2, d.width - manifest.wallThickness);
        const yaw = d.axis === 'z' ? 0 : Math.PI * 0.5;
        dummy.position.set(d.x, 0, d.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(clearSpan, manifest.wallHeight, manifest.wallThickness);
        dummy.updateMatrix();
        archStoneBatch.push(bakeTransformedCopy(doorParts.stone, dummy.matrix));
        if (doorParts.bronze) {
          bronzeBatch.push(bakeTransformedCopy(doorParts.bronze, dummy.matrix));
        }
      }
      doorParts.stone.dispose();
    }
    doorParts?.bronze?.dispose();

    if (archStoneBatch.length > 0) {
      const mergedArch = mergeGeometries(archStoneBatch, false);
      for (const g of archStoneBatch) g.dispose();
      if (mergedArch) {
        trackGeo(mergedArch);
        const mesh = new THREE.Mesh(mergedArch, targets.stoneMat);
        mesh.name = 'biome_arch_stone_merged';
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        group.add(mesh);
        if (targets.doorMesh) targets.doorMesh.visible = false;
        else drawCalls += 1;
      }
    }

    if (bronzeBatch.length > 0) {
      const mergedBronze = mergeGeometries(bronzeBatch, false);
      for (const g of bronzeBatch) g.dispose();
      if (mergedBronze) {
        trackGeo(mergedBronze);
        const bMesh = new THREE.Mesh(mergedBronze, bronzeCutawayMat);
        bMesh.name = 'biome_bronze_trim_merged';
        bMesh.castShadow = false;
        bMesh.receiveShadow = true;
        group.add(bMesh);
        targets.wallCapMesh.visible = false;
      }
    }
  });

  // 4. Sculpted Pillars (in-place upgrade -> 0 extra DCs!)
  if (targets.pillarMesh && targets.runeMesh && targets.columns.length > 0) {
    const pMesh = targets.pillarMesh;
    const rMesh = targets.runeMesh;
    void loader
      .loadAsync(kit.models.pillar)
      .then((gltf) => {
        const { stone, bronze } = extractSubmeshes(gltf.scene);
        if (stone) {
          if (theme.id === 'chiaroscuro' && pMesh.material instanceof THREE.MeshStandardMaterial) {
            shadePillar(stone);
            pMesh.material.vertexColors = stone.hasAttribute('color');
            pMesh.material.needsUpdate = true;
          }
          trackGeo(stone);
          pMesh.geometry = stone;
        }
        if (bronze) {
          trackGeo(bronze);
          rMesh.geometry = bronze;
          for (let i = 0; i < targets.columns.length; i++) {
            const p = targets.columns[i];
            dummy.position.set(p.x, 0, p.z);
            dummy.rotation.set(0, Math.PI / 8, 0);
            dummy.scale.set(p.radius, p.height, p.radius);
            dummy.updateMatrix();
            rMesh.setMatrixAt(i, dummy.matrix);
          }
          rMesh.instanceMatrix.needsUpdate = true;
        }
      })
      .catch(() => {});
  }

  // 5. Sculpted Braziers (single 1-DC in-place upgrade -> 0 extra DCs!)
  if (targets.brazierStandMesh && manifest.braziers.length > 0) {
    const sMesh = targets.brazierStandMesh;
    void loader
      .loadAsync(kit.models.brazier)
      .then((gltf) => {
        const { first } = extractSubmeshes(gltf.scene);
        if (first) {
          trackGeo(first);
          sMesh.geometry = first;
        }
      })
      .catch(() => {});
  }

  // Torch-Ink already has fitted hinges and a lined interior. Keep other kits' authored meshes.
  if (theme.id !== 'chiaroscuro' && manifest.chests.length) {
    const mount = (mesh: THREE.InstancedMesh | null, url: string) => {
      if (!mesh) return;
      void loader.loadAsync(url).then(gltf => {
        const { first } = extractSubmeshes(gltf.scene);
        if (first) mesh.geometry = trackGeo(first);
      }).catch(() => {});
    };
    mount(targets.chestBaseMesh, kit.models.chestBase);
    mount(targets.chestLidMesh, kit.models.chestLid);
  }

  // 8. Corner Rubble & Broken Drum Prop Scatter (+1 DC, strictly non-blocking!)
  const rubbleSpots = computeCornerRubblePlacements(manifest);
  if (rubbleSpots.length > 0) {
    void loader
      .loadAsync(kit.models.rubbleScatter)
      .then((gltf) => {
        const { first } = extractSubmeshes(gltf.scene);
        if (!first) return;
        trackGeo(first);
        const rMesh = new THREE.InstancedMesh(first, rubbleMat, rubbleSpots.length);
        rMesh.name = 'biome_rubble_scatter';
        rMesh.castShadow = false;
        rMesh.receiveShadow = true;
        for (let i = 0; i < rubbleSpots.length; i++) {
          const r = rubbleSpots[i];
          dummy.position.set(r.x, 0, r.z);
          dummy.rotation.set(0, r.yaw, 0);
          dummy.scale.setScalar(r.scale);
          dummy.updateMatrix();
          rMesh.setMatrixAt(i, dummy.matrix);
        }
        rMesh.instanceMatrix.needsUpdate = true;
        group.add(rMesh);
        drawCalls += 1;
      })
      .catch(() => {});
  }

  return {
    group,
    get drawCalls() {
      return drawCalls;
    },
    dispose: () => {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      group.clear();
    },
  };
}
