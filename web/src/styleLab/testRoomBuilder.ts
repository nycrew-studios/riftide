/**
 * Builds the ~22x18m Ruined Cave Camp test room, Neutral Studio Asset Lineup,
 * and AI-vs-Procedural boulder comparison using validated runtime GLBs.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  BIOME_PALETTES,
  type BiomePaletteId,
  type LightingScenarioId,
  type MaterialFamilyId,
} from './styleConfig';
import { SharedStylizedMaterialRegistry } from './stylizedMaterialAdapter';

export interface LoadedAssetRecord {
  id: string;
  scene: THREE.Group;
  ok: boolean;
  error?: string;
  triangles: number;
  bytes: number;
}

export interface TestRoomHandles {
  roomGroup: THREE.Group;
  studioGroup: THREE.Group;
  aiCompareGroup: THREE.Group;
  waterMaterial: THREE.MeshStandardMaterial;
  telegraphMaterial: THREE.MeshBasicMaterial;
  lootMaterial: THREE.MeshStandardMaterial;
  groundMaterial: THREE.MeshStandardMaterial;
  lanternLight: THREE.PointLight;
  crystalLight: THREE.PointLight;
  stressActorsGroup: THREE.Group;
  loadedAssets: Record<string, LoadedAssetRecord>;
  totalPayloadBytes: number;
  applyPalette: (paletteId: BiomePaletteId, lighting: LightingScenarioId) => void;
  setStressActors: (enabled: boolean) => void;
}

const CORE_ASSETS: { id: string; fallbackFamily: MaterialFamilyId }[] = [
  { id: 'rock_moss_01', fallbackFamily: 'stone_moss' },
  { id: 'rock_pillar_01', fallbackFamily: 'stone_moss' },
  { id: 'wall_ruin_01', fallbackFamily: 'stone_moss' },
  { id: 'floor_stone_01', fallbackFamily: 'stone_ruin' },
  { id: 'crystal_teal_01', fallbackFamily: 'crystal_teal' },
  { id: 'chest_iron_01', fallbackFamily: 'wood_planks' },
  { id: 'barrel_wood_01', fallbackFamily: 'wood_planks' },
  { id: 'lantern_amber_01', fallbackFamily: 'iron_dark' },
  { id: 'rock_moss_ai_01', fallbackFamily: 'stone_moss' },
];

function createSoftBlobTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(10, 14, 22, 0.56)');
  grad.addColorStop(0.55, 'rgba(10, 14, 22, 0.24)');
  grad.addColorStop(1.0, 'rgba(10, 14, 22, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function countGroupTris(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const idx = obj.geometry.index;
      if (idx) tris += idx.count / 3;
      else if (obj.geometry.attributes.position) tris += obj.geometry.attributes.position.count / 3;
    }
  });
  return Math.round(tris);
}

function makePlaceholderAsset(id: string): THREE.Group {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.9, 0.9),
    new THREE.MeshStandardMaterial({ color: '#b55264', roughness: 0.8 })
  );
  m.position.y = 0.45;
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = `${id}_placeholder`;
  g.add(m);
  return g;
}

function cloneAndRegister(
  template: THREE.Group,
  registry: SharedStylizedMaterialRegistry,
  fallbackFamily: MaterialFamilyId
): THREE.Group {
  const inst = template.clone(true);
  inst.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      registry.registerMesh(obj, fallbackFamily);
    }
  });
  return inst;
}

/**
 * Instanced placement helper for repeated single-mesh assets sharing geometry & material.
 */
function placeInstancedSingleMesh(
  parent: THREE.Group,
  template: THREE.Group,
  transforms: { pos: [number, number, number]; rotY: number; scale: [number, number, number] }[],
  registry: SharedStylizedMaterialRegistry,
  fallbackFamily: MaterialFamilyId,
  name: string
): boolean {
  const meshes: THREE.Mesh[] = [];
  template.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });
  if (meshes.length !== 1) return false;

  const src = meshes[0];
  const im = new THREE.InstancedMesh(src.geometry, src.material, transforms.length);
  im.name = name;
  im.castShadow = true;
  im.receiveShadow = true;

  const dummy = new THREE.Object3D();
  transforms.forEach((t, i) => {
    dummy.position.set(t.pos[0], t.pos[1], t.pos[2]);
    dummy.rotation.set(0, t.rotY, 0);
    dummy.scale.set(t.scale[0], t.scale[1], t.scale[2]);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  });
  im.instanceMatrix.needsUpdate = true;
  registry.registerMesh(im, fallbackFamily);
  parent.add(im);
  return true;
}

function buildActorProxy(
  kind: 'hero' | 'enemy',
  registry: SharedStylizedMaterialRegistry,
  blobMat: THREE.MeshBasicMaterial
): THREE.Group {
  const g = new THREE.Group();
  const isHero = kind === 'hero';
  const fam: MaterialFamilyId = isHero ? 'actor_hero' : 'actor_enemy';

  // Sculptural Death's Door-inspired readable cloak/silhouette proxy (~1.75m tall)
  const cloakMat = new THREE.MeshStandardMaterial({
    color: isHero ? '#242936' : '#523A4A',
    roughness: 0.72,
    metalness: 0.12,
  });
  const cloak = new THREE.Mesh(new THREE.ConeGeometry(isHero ? 0.38 : 0.42, isHero ? 1.15 : 1.25, 8), cloakMat);
  cloak.position.y = isHero ? 0.62 : 0.66;
  cloak.castShadow = true;
  cloak.receiveShadow = true;
  registry.registerMesh(cloak, fam);
  g.add(cloak);

  const headMat = new THREE.MeshStandardMaterial({
    color: isHero ? '#DCD8CE' : '#A99BA8',
    roughness: 0.64,
    metalness: 0.08,
  });
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(isHero ? 0.25 : 0.27, 1), headMat);
  head.position.y = isHero ? 1.38 : 1.44;
  head.castShadow = true;
  registry.registerMesh(head, fam);
  g.add(head);

  // Accent weapon / crest (glowing crimson/amber hero blade or enemy shoulder glow)
  const accentMat = new THREE.MeshStandardMaterial({
    color: isHero ? '#F46A5E' : '#EA665D',
    emissive: isHero ? '#F45D52' : '#D94D45',
    emissiveIntensity: isHero ? 1.5 : 0.9,
    roughness: 0.3,
  });
  const blade = new THREE.Mesh(
    isHero ? new THREE.BoxGeometry(0.11, 0.92, 0.06) : new THREE.OctahedronGeometry(0.18, 0),
    accentMat
  );
  blade.position.set(isHero ? 0.44 : 0.48, isHero ? 0.98 : 1.1, isHero ? 0.16 : 0.1);
  blade.rotation.z = isHero ? -0.32 : 0.2;
  g.add(blade);

  // Soft contact shadow blob
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.25), blobMat);
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.025;
  g.add(blob);

  return g;
}

export async function buildCaveTestEnvironment(
  registry: SharedStylizedMaterialRegistry,
  lodLevel: number,
  onProgress?: (loaded: number, total: number, assetId: string) => void
): Promise<TestRoomHandles> {
  const loader = new GLTFLoader();
  const loadedAssets: Record<string, LoadedAssetRecord> = {};
  let totalPayloadBytes = 0;

  let doneCount = 0;
  for (const item of CORE_ASSETS) {
    const requestedLod =
      item.id === 'floor_stone_01' || item.id === 'lantern_amber_01'
        ? 0
        : Math.min(lodLevel, item.id === 'rock_moss_01' || item.id === 'rock_pillar_01' || item.id === 'wall_ruin_01' || item.id === 'rock_moss_ai_01' ? 2 : 1);
    const url = `./assets_v2/${item.id}/lod${requestedLod}.glb`;
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      totalPayloadBytes += buf.byteLength;
      const gltf = await loader.parseAsync(buf, `./assets_v2/${item.id}/`);
      loadedAssets[item.id] = {
        id: item.id,
        scene: gltf.scene,
        ok: true,
        triangles: countGroupTris(gltf.scene),
        bytes: buf.byteLength,
      };
    } catch (err) {
      const fallback = makePlaceholderAsset(item.id);
      loadedAssets[item.id] = {
        id: item.id,
        scene: fallback,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        triangles: countGroupTris(fallback),
        bytes: 0,
      };
    }
    doneCount += 1;
    onProgress?.(doneCount, CORE_ASSETS.length, item.id);
  }

  const blobMat = new THREE.MeshBasicMaterial({
    map: createSoftBlobTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
  });

  const roomGroup = new THREE.Group();
  roomGroup.name = 'cave_camp_test_room';

  const pal = BIOME_PALETTES.cave_camp_v2.colors;

  // 1. Calm cavern floor bed (28x24m surrounding the 22x18m room)
  const groundMaterial = new THREE.MeshStandardMaterial({
    color: '#505662',
    roughness: 0.94,
    metalness: 0.02,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(34, 30), groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  registry.registerMesh(ground, 'stone_ruin');
  roomGroup.add(ground);

  // 2. Instanced broad flagstone walkway & ~10x10m open combat clearing (floor_stone_01)
  const floorTransforms: { pos: [number, number, number]; rotY: number; scale: [number, number, number] }[] = [];
  for (let gx = -2; gx <= 2; gx++) {
    for (let gz = -2; gz <= 2; gz++) {
      // Leave east crystal pool cutout open for shallow teal water!
      if (gx === 2 && (gz === -1 || gz === 0)) continue;
      floorTransforms.push({
        pos: [gx * 3.0, -0.155, gz * 3.0],
        rotY: ((gx * 3 + gz * 5) & 3) * (Math.PI / 2),
        scale: [1, 1, 1],
      });
    }
  }
  placeInstancedSingleMesh(
    roomGroup,
    loadedAssets.floor_stone_01.scene,
    floorTransforms,
    registry,
    'stone_ruin',
    'inst_floor_stones'
  );

  // 3. Modular Ruined Back Wall along far north side (wall_ruin_01 x 5)
  const wallSpecs: { pos: [number, number, number]; rotY: number; scale?: [number, number, number] }[] = [
    { pos: [-7.8, 0, -8.2], rotY: 0.04 },
    { pos: [-3.9, 0, -8.3], rotY: -0.02 },
    { pos: [0.0, 0, -8.35], rotY: 0.0 },
    { pos: [3.9, 0, -8.25], rotY: 0.03 },
    { pos: [7.8, 0, -8.1], rotY: -0.05 },
    // Short ruined wing walls framing west camp & east pool
    { pos: [-10.2, 0, -4.4], rotY: Math.PI / 2 - 0.06, scale: [0.95, 0.9, 1] },
    { pos: [10.2, 0, -4.6], rotY: -Math.PI / 2 + 0.05, scale: [0.95, 0.85, 1] },
  ];
  for (const w of wallSpecs) {
    const inst = cloneAndRegister(loadedAssets.wall_ruin_01.scene, registry, 'stone_moss');
    inst.position.set(w.pos[0], w.pos[1], w.pos[2]);
    inst.rotation.y = w.rotY;
    if (w.scale) inst.scale.set(w.scale[0], w.scale[1], w.scale[2]);
    roomGroup.add(inst);
  }

  // 4. Instanced Cave Pillars framing edges (rock_pillar_01 — shares stone_moss with boulders!)
  const pillarTransforms: { pos: [number, number, number]; rotY: number; scale: [number, number, number] }[] = [
    { pos: [-9.8, 0, -7.8], rotY: 0.4, scale: [1.15, 1.15, 1.15] },
    { pos: [9.8, 0, -7.6], rotY: 2.1, scale: [1.2, 1.25, 1.15] },
    { pos: [-10.4, 0, 1.6], rotY: 1.2, scale: [1.05, 1.0, 1.05] },
    { pos: [10.5, 0, 2.2], rotY: 3.4, scale: [1.1, 1.05, 1.05] },
    { pos: [-9.2, 0, 7.6], rotY: 5.0, scale: [0.95, 0.82, 0.95] },
    { pos: [9.4, 0, 7.4], rotY: 0.8, scale: [0.95, 0.85, 0.95] },
  ];
  placeInstancedSingleMesh(
    roomGroup,
    loadedAssets.rock_pillar_01.scene,
    pillarTransforms,
    registry,
    'stone_moss',
    'inst_rock_pillars'
  );

  // 5. Instanced Moss Boulders around room edges (rock_moss_01)
  const rockTransforms: { pos: [number, number, number]; rotY: number; scale: [number, number, number] }[] = [
    { pos: [-8.2, 0, -6.2], rotY: 0.5, scale: [1.15, 1.05, 1.1] },
    { pos: [-8.8, 0, -1.6], rotY: 2.2, scale: [1.0, 0.9, 1.0] },
    { pos: [-8.4, 0, 4.4], rotY: 4.1, scale: [1.2, 1.1, 1.15] },
    { pos: [-5.4, 0, 7.2], rotY: 1.4, scale: [0.95, 0.85, 0.95] },
    { pos: [5.2, 0, 7.4], rotY: 3.1, scale: [1.1, 0.95, 1.05] },
    { pos: [8.4, 0, 4.8], rotY: 0.9, scale: [1.25, 1.1, 1.1] },
    { pos: [8.2, 0, -5.8], rotY: 2.7, scale: [1.05, 1.0, 1.0] },
    { pos: [3.2, 0, -6.8], rotY: 5.2, scale: [0.85, 0.8, 0.85] },
    { pos: [-3.8, 0, -6.9], rotY: 1.8, scale: [0.9, 0.82, 0.9] },
  ];
  placeInstancedSingleMesh(
    roomGroup,
    loadedAssets.rock_moss_01.scene,
    rockTransforms,
    registry,
    'stone_moss',
    'inst_rock_moss'
  );

  // Also place AI boulder (rock_moss_ai_01) near the south-left clearing edge right beside a procedural rock
  // to prove visual cohesion between AI and procedural meshes under the same shared stone_moss family!
  if (loadedAssets.rock_moss_ai_01?.ok) {
    const aiRock = cloneAndRegister(loadedAssets.rock_moss_ai_01.scene, registry, 'stone_moss');
    aiRock.position.set(-6.8, 0, 6.2);
    aiRock.rotation.y = 0.65;
    roomGroup.add(aiRock);
  }

  // 6. West Camp Pocket: Chest, Barrels & Warm Amber Lanterns
  const chest = cloneAndRegister(loadedAssets.chest_iron_01.scene, registry, 'wood_planks');
  chest.position.set(-6.8, 0, -3.4);
  chest.rotation.y = 0.52;
  roomGroup.add(chest);

  const chestBlob = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.3), blobMat);
  chestBlob.rotation.x = -Math.PI / 2;
  chestBlob.position.set(-6.8, 0.03, -3.4);
  roomGroup.add(chestBlob);

  const barrelSpots: [number, number, number, number][] = [
    [-7.9, 0, -2.2, 0.3],
    [-7.2, 0, -1.6, 1.5],
    [-8.1, 0, -3.5, 2.4],
    [5.8, 0, -6.2, 0.8],
  ];
  for (const [bx, by, bz, ry] of barrelSpots) {
    const b = cloneAndRegister(loadedAssets.barrel_wood_01.scene, registry, 'wood_planks');
    b.position.set(bx, by, bz);
    b.rotation.y = ry;
    roomGroup.add(b);
  }

  const lanternPositions: [number, number, number][] = [
    [-5.8, 0, -3.9],
    [-6.2, 0, -1.3],
  ];
  for (const [lx, ly, lz] of lanternPositions) {
    const l = cloneAndRegister(loadedAssets.lantern_amber_01.scene, registry, 'iron_dark');
    l.position.set(lx, ly, lz);
    l.rotation.y = 0.4;
    roomGroup.add(l);
  }

  const lanternLight = new THREE.PointLight(pal.amber, 3.4, 8.5, 1.6);
  lanternLight.position.set(-6.0, 1.35, -2.9);
  lanternLight.castShadow = false;
  roomGroup.add(lanternLight);

  // 7. East Teal Crystal Pool: Restrained Stylized Sunken Shallow Water + Crystal Clusters
  // Recessed cleanly at y=-0.012 inside the missing flagstone pocket (x in [4.5, 9.8], z in [-4.5, 1.5])
  // with zero Z-overlap against adjacent flagstones!
  const waterMaterial = new THREE.MeshStandardMaterial({
    color: pal.water_shallow,
    emissive: pal.water_deep,
    emissiveIntensity: 0.25,
    roughness: 0.24,
    metalness: 0.14,
    transparent: true,
    opacity: 0.9,
  });
  const waterPool = new THREE.Mesh(new THREE.CircleGeometry(2.78, 28), waterMaterial);
  waterPool.rotation.x = -Math.PI / 2;
  waterPool.position.set(7.25, -0.012, -1.5);
  waterPool.receiveShadow = true;
  roomGroup.add(waterPool);

  const crystalSpecs: { pos: [number, number, number]; rotY: number; scale: number }[] = [
    { pos: [7.6, -0.01, -2.5], rotY: 0.3, scale: 1.25 },
    { pos: [8.4, -0.01, -0.8], rotY: 2.0, scale: 1.05 },
    { pos: [5.9, -0.01, -2.9], rotY: 4.1, scale: 0.88 },
    { pos: [7.1, -0.01, 0.45], rotY: 1.2, scale: 0.78 },
  ];
  for (const cs of crystalSpecs) {
    const c = cloneAndRegister(loadedAssets.crystal_teal_01.scene, registry, 'crystal_teal');
    c.position.set(cs.pos[0], cs.pos[1], cs.pos[2]);
    c.rotation.y = cs.rotY;
    c.scale.setScalar(cs.scale);
    roomGroup.add(c);
  }

  const crystalLight = new THREE.PointLight(pal.crystal, 2.6, 7.5, 1.6);
  crystalLight.position.set(6.8, 1.6, -1.8);
  crystalLight.castShadow = false;
  roomGroup.add(crystalLight);

  // 8. Open Combat Plane Readability Elements: Hero, Enemies, Ground Telegraph & Loot Marker
  const hero = buildActorProxy('hero', registry, blobMat);
  hero.position.set(-1.4, 0.025, 1.2);
  hero.rotation.y = 0.65;
  roomGroup.add(hero);

  const defaultEnemies: [number, number, number][] = [
    [1.9, 0.025, -1.4],
    [3.1, 0.025, 1.6],
    [-0.6, 0.025, -3.6],
  ];
  for (const [ex, ey, ez] of defaultEnemies) {
    const en = buildActorProxy('enemy', registry, blobMat);
    en.position.set(ex, ey, ez);
    en.rotation.y = Math.atan2(-1.4 - ex, 1.2 - ez);
    roomGroup.add(en);
  }

  // Stress test pool: 16 extra actor proxies -> total 20 actors (5 squads of 4!)
  const stressActorsGroup = new THREE.Group();
  stressActorsGroup.name = 'stress_20_actors';
  stressActorsGroup.visible = false;
  const squadCoords: [number, number, 'hero' | 'enemy'][] = [
    [-2.8, 2.2, 'hero'], [-2.0, 2.9, 'hero'], [-0.3, 2.4, 'hero'],
    [1.2, -3.2, 'enemy'], [2.5, -2.8, 'enemy'], [3.8, -1.9, 'enemy'], [4.2, 0.2, 'enemy'],
    [3.8, 3.1, 'enemy'], [2.2, 3.6, 'enemy'], [0.6, 4.1, 'enemy'], [-1.4, 4.2, 'enemy'],
    [-3.6, 3.4, 'enemy'], [-4.6, 0.8, 'enemy'], [-4.1, -1.4, 'enemy'], [-2.8, -4.2, 'enemy'], [0.5, -4.6, 'enemy'],
  ];
  for (const [sx, sz, kind] of squadCoords) {
    const p = buildActorProxy(kind, registry, blobMat);
    p.position.set(sx, 0.025, sz);
    p.rotation.y = Math.atan2(-sx, -sz);
    stressActorsGroup.add(p);
  }
  roomGroup.add(stressActorsGroup);

  // Crisp enemy telegraph circle on combat floor (#EA665D)
  const telegraphMaterial = new THREE.MeshBasicMaterial({
    color: pal.telegraph,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const telegraphRing = new THREE.Mesh(new THREE.RingGeometry(1.42, 1.62, 48), telegraphMaterial);
  telegraphRing.rotation.x = -Math.PI / 2;
  telegraphRing.position.set(1.9, 0.045, -1.4);
  roomGroup.add(telegraphRing);

  const telegraphFill = new THREE.Mesh(
    new THREE.CircleGeometry(1.42, 48),
    new THREE.MeshBasicMaterial({
      color: pal.telegraph,
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
    })
  );
  telegraphFill.rotation.x = -Math.PI / 2;
  telegraphFill.position.set(1.9, 0.042, -1.4);
  roomGroup.add(telegraphFill);

  // High-contrast glowing loot marker near camp chest
  const lootMaterial = new THREE.MeshStandardMaterial({
    color: pal.loot,
    emissive: pal.loot,
    emissiveIntensity: 1.2,
    roughness: 0.25,
    metalness: 0.2,
  });
  const lootGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), lootMaterial);
  lootGem.position.set(-4.7, 0.52, -2.5);
  roomGroup.add(lootGem);

  const lootRing = new THREE.Mesh(
    new THREE.RingGeometry(0.38, 0.48, 32),
    new THREE.MeshBasicMaterial({ color: pal.loot, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
  );
  lootRing.rotation.x = -Math.PI / 2;
  lootRing.position.set(-4.7, 0.045, -2.5);
  roomGroup.add(lootRing);

  // ---- B. Neutral Studio Asset Contact Sheet Group (all built assets lined up cleanly) ----
  const studioGroup = new THREE.Group();
  studioGroup.name = 'neutral_asset_studio';
  studioGroup.visible = false;

  const studioFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 20),
    new THREE.MeshStandardMaterial({ color: '#787B80', roughness: 0.92, metalness: 0.0 })
  );
  studioFloor.rotation.x = -Math.PI / 2;
  studioFloor.receiveShadow = true;
  studioGroup.add(studioFloor);

  const studioLayout: { id: string; x: number; z: number; rotY: number; scale?: number }[] = [
    { id: 'rock_moss_01', x: -7.5, z: -2.2, rotY: 0.45 },
    { id: 'rock_moss_ai_01', x: -3.5, z: -2.2, rotY: 0.45 },
    { id: 'rock_pillar_01', x: 0.5, z: -2.5, rotY: 0.35, scale: 0.72 },
    { id: 'wall_ruin_01', x: 5.5, z: -2.6, rotY: 0.2, scale: 0.85 },
    { id: 'floor_stone_01', x: -7.0, z: 2.6, rotY: 0.15, scale: 0.85 },
    { id: 'crystal_teal_01', x: -2.5, z: 2.4, rotY: 0.4 },
    { id: 'chest_iron_01', x: 1.5, z: 2.4, rotY: 0.45, scale: 1.35 },
    { id: 'barrel_wood_01', x: 4.8, z: 2.4, rotY: 0.4, scale: 1.5 },
    { id: 'lantern_amber_01', x: 7.4, z: 2.4, rotY: 0.5, scale: 2.2 },
  ];
  for (const item of studioLayout) {
    const rec = loadedAssets[item.id];
    if (!rec) continue;
    const obj = cloneAndRegister(rec.scene, registry, CORE_ASSETS.find((c) => c.id === item.id)!.fallbackFamily);
    obj.position.set(item.x, 0, item.z);
    obj.rotation.y = item.rotY;
    if (item.scale) obj.scale.setScalar(item.scale);
    studioGroup.add(obj);
  }

  // ---- C. Side-by-Side Procedural vs AI Boulder Comparison Group ----
  const aiCompareGroup = new THREE.Group();
  aiCompareGroup.name = 'ai_vs_procedural_boulder';
  aiCompareGroup.visible = false;

  const cmpFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 10),
    new THREE.MeshStandardMaterial({ color: '#646A73', roughness: 0.9, metalness: 0.0 })
  );
  cmpFloor.rotation.x = -Math.PI / 2;
  cmpFloor.receiveShadow = true;
  registry.registerMesh(cmpFloor, 'stone_ruin');
  aiCompareGroup.add(cmpFloor);

  const procRock = cloneAndRegister(loadedAssets.rock_moss_01.scene, registry, 'stone_moss');
  procRock.position.set(-1.35, 0, 0);
  procRock.rotation.y = 0.4;
  aiCompareGroup.add(procRock);

  const aiRockCmp = cloneAndRegister(loadedAssets.rock_moss_ai_01.scene, registry, 'stone_moss');
  aiRockCmp.position.set(1.35, 0, 0);
  aiRockCmp.rotation.y = 0.4;
  aiCompareGroup.add(aiRockCmp);

  const applyPalette = (paletteId: BiomePaletteId, lighting: LightingScenarioId) => {
    const c = BIOME_PALETTES[paletteId].colors;
    waterMaterial.color.set(c.water_shallow);
    waterMaterial.emissive.set(c.water_deep);
    waterMaterial.emissiveIntensity = lighting === 'dark' ? 0.42 : 0.2;
    telegraphMaterial.color.set(c.telegraph);
    lootMaterial.color.set(c.loot);
    lootMaterial.emissive.set(c.loot);
    lanternLight.color.set(c.amber);
    crystalLight.color.set(c.crystal);
  };

  return {
    roomGroup,
    studioGroup,
    aiCompareGroup,
    waterMaterial,
    telegraphMaterial,
    lootMaterial,
    groundMaterial,
    lanternLight,
    crystalLight,
    stressActorsGroup,
    loadedAssets,
    totalPayloadBytes,
    applyPalette,
    setStressActors: (enabled: boolean) => {
      stressActorsGroup.visible = enabled;
    },
  };
}
