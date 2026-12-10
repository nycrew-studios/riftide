import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';
import type { LosOcclusionController } from './losOcclusion';

export interface Citadel2PolishResult {
  group: THREE.Group;
  update(elapsed: number, heroPos?: { x: number; z: number }): void;
  dispose(): void;
}

interface RunePlacement {
  x: number;
  z: number;
  radius: number;
  speed: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

function makeCarpetTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  // Deep crimson gothic woven runner with gold filigree border & subtle worn thread texture
  ctx.fillStyle = '#4e121a';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle woven center diamond pattern
  ctx.fillStyle = '#641723';
  for (let y = 0; y < 128; y += 32) {
    ctx.beginPath();
    ctx.moveTo(64, y + 4);
    ctx.lineTo(86, y + 16);
    ctx.lineTo(64, y + 28);
    ctx.lineTo(42, y + 16);
    ctx.closePath();
    ctx.fill();
  }

  // Twin gilded outer trim borders
  ctx.fillStyle = '#c89b4b';
  ctx.fillRect(6, 0, 7, 128);
  ctx.fillRect(115, 0, 7, 128);
  ctx.fillStyle = '#8b5e22';
  ctx.fillRect(16, 0, 3, 128);
  ctx.fillRect(109, 0, 3, 128);

  // Subtle dark grime edge fade
  ctx.fillStyle = 'rgba(12, 8, 14, 0.55)';
  ctx.fillRect(0, 0, 5, 128);
  ctx.fillRect(123, 0, 5, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function makeSoftRadialGlowTex(
  r: number,
  g: number,
  b: number,
  coreAlpha = 0.72
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const gr = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  gr.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, ${coreAlpha})`);
  gr.addColorStop(0.38, `rgba(${r}, ${Math.round(g * 0.75)}, ${Math.round(b * 0.55)}, ${coreAlpha * 0.45})`);
  gr.addColorStop(0.72, `rgba(${Math.round(r * 0.75)}, ${Math.round(g * 0.42)}, ${Math.round(b * 0.35)}, ${coreAlpha * 0.14})`);
  gr.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a single-mesh Gothic archway pillar-rib frame (span along local X, thickness along Z)
 * that straddles linear bridges and cathedral approaches without obstructing combat sightlines.
 */
function createGothicArchFrameGeo(spanWidth: number, height: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const half = spanWidth * 0.5;

  // Left & right carved stone piers outside the bridge edge
  for (const side of [-1, 1]) {
    const pier = new THREE.BoxGeometry(0.75, height, 0.95);
    pier.translate(side * (half + 0.15), height * 0.5, 0);
    parts.push(pier);

    const cap = new THREE.BoxGeometry(1.02, 0.34, 1.18);
    cap.translate(side * (half + 0.15), height + 0.12, 0);
    parts.push(cap);

    // Angled gothic shoulder corbel inward
    const corbel = new THREE.BoxGeometry(1.25, 0.42, 0.72);
    corbel.rotateZ(side * -0.45);
    corbel.translate(side * (half - 0.55), height - 0.12, 0);
    parts.push(corbel);
  }

  // Overhead Gothic lintel beam (high enough at y ~ 4.4m to frame bridges dramatically)
  const lintel = new THREE.BoxGeometry(spanWidth + 1.1, 0.44, 0.68);
  lintel.translate(0, height + 0.38, 0);
  parts.push(lintel);

  const nonIdx = parts.map((p) => {
    const ni = p.index ? p.toNonIndexed() : p;
    if (!ni.getAttribute('normal')) ni.computeVertexNormals();
    return ni;
  });
  let verts = 0;
  for (const g of nonIdx) verts += g.getAttribute('position').count;
  const pos = new Float32Array(verts * 3);
  const norm = new Float32Array(verts * 3);
  let off = 0;
  for (const g of nonIdx) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const k = (off + i) * 3;
      pos[k] = p.getX(i);
      pos[k + 1] = p.getY(i);
      pos[k + 2] = p.getZ(i);
      norm[k] = n.getX(i);
      norm[k + 1] = n.getY(i);
      norm[k + 2] = n.getZ(i);
    }
    off += p.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  return merged;
}

/**
 * Diablo 4 / Hades architectural & atmospheric polish layer for Citadel Grounds 2
 * ('The Ashen Catacomb Delve'):
 * 1) Continuous crimson-gold woven cathedral carpet runners pulling the eye down the linear delve
 * 2) Gothic stone archways framing chasm bridges & the Processional Nave (1 InstancedMesh = 1 DC)
 * 3) Chamber-specific glowing floor rune mandalas synced with Fog-of-War LOS
 * 4) Glowing subterranean rift mist pools hovering over the chasms flanking every bridge
 * 5) Floating torch embers & arcane soul motes + warm radial brazier glow halos
 */
export function buildCitadel2Polish(
  manifest: CompiledVisualManifest,
  los?: LosOcclusionController
): Citadel2PolishResult {
  const group = new THREE.Group();
  group.name = 'citadel2_polish';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const canLoadTex = typeof window !== 'undefined' && typeof Image !== 'undefined';
  let runeTex: THREE.Texture | null = null;
  let arcaneTex: THREE.Texture | null = null;

  if (canLoadTex) {
    const loader = new THREE.TextureLoader();
    runeTex = loader.load('./textures/citadel2/rune_decal.png');
    runeTex.colorSpace = THREE.SRGBColorSpace;
    runeTex.anisotropy = 4;
    textures.push(runeTex);

    arcaneTex = loader.load('./textures/vfx/arcane_rune.png');
    arcaneTex.colorSpace = THREE.SRGBColorSpace;
    arcaneTex.anisotropy = 4;
    textures.push(arcaneTex);
  }

  const dummy = new THREE.Object3D();

  // ---------------------------------------------------------------------------
  // 1. Crimson-Gold Cathedral Carpet Runners (1 batched BufferGeometry = 1 DC!)
  //    Pulls the player's eye naturally along the sweeping linear dungeon delve.
  // ---------------------------------------------------------------------------
  const carpetTex = makeCarpetTexture();
  if (carpetTex) textures.push(carpetTex);

  const runnerSegs: Array<{ ax: number; az: number; bx: number; bz: number; width: number }> = [
    { ax: -38, az: 54, bx: -38, bz: 8.55, width: 3.1 }, // Pilgrim's Gate -> Broken Causeway -> Hall of Ash
    { ax: -36.45, az: 10, bx: -0.55, bz: 10, width: 2.9 },  // Hall of Ash -> Ashen Gallery -> Catacomb turn
    { ax: -2, az: 8.55, bx: -2, bz: -22.55, width: 2.9 },  // Serpentine Catacomb -> Sunken Crossroads
    { ax: 2, az: -25.45, bx: 2, bz: -116, width: 3.4 },  // Crossroads -> Obsidian Bridge -> Judgement -> Boss Cathedral -> High Altar!
    { ax: -46, az: -24, bx: 50, bz: -24, width: 2.6 },   // Continuous West-to-East Wing runner joining Cursed Ossuary <-> Crossroads <-> Gilded Reliquary!
  ];

  const cPos: number[] = [];
  const cNorm: number[] = [];
  const cUv: number[] = [];
  for (const s of runnerSegs) {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const hw = s.width * 0.5;
    const x0 = s.ax - nx * hw;
    const z0 = s.az - nz * hw;
    const x1 = s.ax + nx * hw;
    const z1 = s.az + nz * hw;
    const x2 = s.bx + nx * hw;
    const z2 = s.bx - nx * hw;
    const z2a = s.bz + nz * hw;
    const z2b = s.bz - nz * hw;
    const rep = len / 3.0;
    const tris: Array<[number, number, number, number]> = [
      [x0, z0, 0, 0],
      [x1, z1, 1, 0],
      [x2, z2a, 1, rep],
      [x0, z0, 0, 0],
      [x2, z2a, 1, rep],
      [z2, z2b, 0, rep],
    ];
    for (const [px, pz, u, v] of tris) {
      cPos.push(px, 0.018, pz);
      cNorm.push(0, 1, 0);
      cUv.push(u, v);
    }
  }
  const carpetGeo = new THREE.BufferGeometry();
  carpetGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  carpetGeo.setAttribute('normal', new THREE.Float32BufferAttribute(cNorm, 3));
  carpetGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  geometries.push(carpetGeo);

  const carpetMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: carpetTex,
    roughness: 0.92,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  materials.push(carpetMat);
  const carpetMesh = new THREE.Mesh(carpetGeo, carpetMat);
  carpetMesh.name = 'citadel2_cathedral_runners';
  carpetMesh.receiveShadow = true;
  group.add(carpetMesh);

  // ---------------------------------------------------------------------------
  // 2. Gothic Stone Bridge & Nave Archways (1 InstancedMesh = 1 DC!)
  // ---------------------------------------------------------------------------
  const archPlacements: Array<{ x: number; z: number; yaw: number; scaleX: number }> = [
    // Broken Causeway bridge ribs
    { x: -38, z: 42, yaw: 0, scaleX: 1.0 },
    { x: -38, z: 34, yaw: 0, scaleX: 1.0 },
    { x: -38, z: 26, yaw: 0, scaleX: 1.0 },
    // Ashen Gallery & Catacomb portals
    { x: -24, z: 10, yaw: Math.PI * 0.5, scaleX: 1.0 },
    { x: -12, z: 10, yaw: Math.PI * 0.5, scaleX: 1.0 },
    // Whispering Span & Sunken Aqueduct chasm bridge ribs
    { x: -22, z: -24, yaw: Math.PI * 0.5, scaleX: 1.0 },
    { x: 26, z: -24, yaw: Math.PI * 0.5, scaleX: 1.0 },
    // The Obsidian Bridge (3 dramatic Gothic viaduct arches!)
    { x: 2, z: -38, yaw: 0, scaleX: 1.0 },
    { x: 2, z: -46, yaw: 0, scaleX: 1.0 },
    { x: 2, z: -54, yaw: 0, scaleX: 1.0 },
    // Processional Nave grand cathedral portal
    { x: 2, z: -76, yaw: 0, scaleX: 1.48 },
    { x: 2, z: -85, yaw: 0, scaleX: 1.48 },
  ];

  const archGeo = createGothicArchFrameGeo(7.6, 3.7);
  geometries.push(archGeo);
  const archMat = new THREE.MeshStandardMaterial({
    color: '#34394a',
    roughness: 0.86,
    metalness: 0.14,
  });
  materials.push(archMat);
  const archIm = new THREE.InstancedMesh(archGeo, archMat, archPlacements.length);
  archIm.name = 'citadel2_gothic_arches';
  archIm.castShadow = false;
  archIm.receiveShadow = true;
  for (let i = 0; i < archPlacements.length; i++) {
    const a = archPlacements[i];
    dummy.position.set(a.x, 0, a.z);
    dummy.rotation.set(0, a.yaw, 0);
    dummy.scale.set(a.scaleX, 1, 1);
    dummy.updateMatrix();
    archIm.setMatrixAt(i, dummy.matrix);
  }
  archIm.instanceMatrix.needsUpdate = true;
  group.add(archIm);

  // ---------------------------------------------------------------------------
  // 3. Landmark Chamber Sanctuary Floor Mandalas (LOS-aware!)
  // ---------------------------------------------------------------------------
  const runeSpecs: Array<{ x: number; z: number; r: number; speed: number; col: string; arcane?: boolean }> = [
    { x: -38.0, z: 52.0, r: 4.5, speed: 0.14, col: '#ffe29a' }, // Pilgrim's Gate start
    { x: -38.0, z: 12.0, r: 5.4, speed: -0.12, col: '#ffbe6b' }, // Hall of Ash centerpiece
    { x: 2.0, z: -24.0, r: 6.2, speed: 0.11, col: '#7ef2e6', arcane: true }, // Sunken Crossroads hub
    { x: -42.0, z: -24.0, r: 4.8, speed: 0.17, col: '#a892ff', arcane: true }, // Cursed Ossuary
    { x: 46.0, z: -24.0, r: 4.8, speed: -0.17, col: '#ffd27a' }, // Gilded Reliquary
    { x: 2.0, z: -65.0, r: 5.2, speed: 0.14, col: '#ff9466' }, // Antechamber of Judgement
    { x: 2.0, z: -98.0, r: 8.8, speed: 0.08, col: '#ffe18f' }, // Sovereign Abyss Cathedral boss arena
    { x: 2.0, z: -116.0, r: 4.6, speed: -0.16, col: '#7ff5ff', arcane: true }, // High Altar Apse
  ];

  const runeGeo = new THREE.PlaneGeometry(2.0, 2.0);
  runeGeo.rotateX(-Math.PI * 0.5);
  geometries.push(runeGeo);

  const runes: RunePlacement[] = [];
  for (const spec of runeSpecs) {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(spec.col),
      map: (spec.arcane ? arcaneTex : runeTex) ?? runeTex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.push(mat);
    const mesh = new THREE.Mesh(runeGeo, mat);
    mesh.position.set(spec.x, 0.032, spec.z);
    mesh.scale.setScalar(spec.r);
    mesh.renderOrder = 2;
    group.add(mesh);
    runes.push({
      x: spec.x,
      z: spec.z,
      radius: spec.r,
      speed: spec.speed,
      mesh,
      mat,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Glowing Abyssal Chasm Mist Pools flanking every chasm bridge (1 DC!)
  // ---------------------------------------------------------------------------
  const chasmTex = makeSoftRadialGlowTex(120, 74, 215, 0.44);
  if (chasmTex) textures.push(chasmTex);
  const chasmSpots: Array<{ x: number; z: number; sx: number; sz: number; col: string }> = [
    // Flanking Broken Causeway
    { x: -51, z: 34, sx: 16, sz: 22, col: '#5b3cc4' },
    { x: -24, z: 34, sx: 18, sz: 22, col: '#9e3838' },
    // Deep chasm between Hall of Ash & Cursed Ossuary
    { x: -38, z: -6, sx: 26, sz: 14, col: '#4a2e9e' },
    // Chasms flanking The Obsidian Bridge (dramatic fiery-violet Hades canyon!)
    { x: -16, z: -46, sx: 24, sz: 22, col: '#b83c2a' },
    { x: 20, z: -46, sx: 24, sz: 22, col: '#6338c4' },
    // Flanking Processional Nave
    { x: -14, z: -80, sx: 18, sz: 14, col: '#5a32a8' },
    { x: 18, z: -80, sx: 18, sz: 14, col: '#b0422e' },
  ];
  const chasmGeo = new THREE.PlaneGeometry(1, 1);
  chasmGeo.rotateX(-Math.PI * 0.5);
  geometries.push(chasmGeo);
  const chasmMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: chasmTex,
    transparent: true,
    opacity: chasmTex ? 0.62 : 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(chasmMat);
  const chasmIm = new THREE.InstancedMesh(chasmGeo, chasmMat, chasmSpots.length);
  chasmIm.name = 'citadel2_abyss_mist';
  chasmIm.frustumCulled = false;
  chasmIm.renderOrder = 1;
  const col = new THREE.Color();
  for (let i = 0; i < chasmSpots.length; i++) {
    const cs = chasmSpots[i];
    dummy.position.set(cs.x, 0.35, cs.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(cs.sx, 1, cs.sz);
    dummy.updateMatrix();
    chasmIm.setMatrixAt(i, dummy.matrix);
    col.set(cs.col);
    chasmIm.setColorAt(i, col);
  }
  chasmIm.instanceMatrix.needsUpdate = true;
  if (chasmIm.instanceColor) chasmIm.instanceColor.needsUpdate = true;
  group.add(chasmIm);

  // ---------------------------------------------------------------------------
  // 5. Floating Dungeon Ember & Soul-Wisp Motes (1 InstancedMesh = 1 DC)
  // ---------------------------------------------------------------------------
  const MOTE_COUNT = 160;
  const moteGeo = new THREE.OctahedronGeometry(0.09, 0);
  geometries.push(moteGeo);
  const moteMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.80,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(moteMat);
  const moteMesh = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_COUNT);
  moteMesh.frustumCulled = false;
  moteMesh.renderOrder = 5;

  const moteSeeds: Array<{ x: number; y: number; z: number; phase: number; speed: number; radius: number }> = [];
  // Scatter motes directly inside our actual linear chambers & bridges (not empty void!)
  for (let i = 0; i < MOTE_COUNT; i++) {
    const room = manifest.rooms[i % manifest.rooms.length];
    const h1 = Math.abs(Math.sin(i * 12.9898 + 4.1414) * 43758.5453) % 1;
    const h2 = Math.abs(Math.sin(i * 78.233 + 1.7171) * 29481.2137) % 1;
    const h3 = Math.abs(Math.sin(i * 39.425 + 9.213) * 18371.1923) % 1;
    const mx = room.minX + 1.0 + h1 * Math.max(1.0, room.maxX - room.minX - 2.0);
    const mz = room.minZ + 1.0 + h2 * Math.max(1.0, room.maxZ - room.minZ - 2.0);
    const my = 0.45 + h3 * 2.9;
    moteSeeds.push({
      x: mx,
      y: my,
      z: mz,
      phase: h3 * Math.PI * 2,
      speed: 0.45 + h1 * 0.72,
      radius: 0.65 + h2 * 0.85,
    });
    col.set(i % 3 === 0 ? '#ff9b42' : i % 3 === 1 ? '#ffd875' : '#85e8ff');
    moteMesh.setColorAt(i, col);
  }
  if (moteMesh.instanceColor) moteMesh.instanceColor.needsUpdate = true;
  group.add(moteMesh);

  // ---------------------------------------------------------------------------
  // 6. Soft Radial Warm Brazier Torchlight Glow Pools (1 InstancedMesh = 1 DC)
  // ---------------------------------------------------------------------------
  const haloTex = makeSoftRadialGlowTex(255, 194, 108, 0.74);
  if (haloTex) textures.push(haloTex);
  const haloGeo = new THREE.PlaneGeometry(5.8, 5.8);
  haloGeo.rotateX(-Math.PI * 0.5);
  geometries.push(haloGeo);
  const haloMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffb259'),
    map: haloTex,
    transparent: true,
    opacity: haloTex ? 0.58 : 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(haloMat);
  const haloMesh =
    manifest.braziers.length > 0
      ? new THREE.InstancedMesh(haloGeo, haloMat, manifest.braziers.length)
      : null;
  if (haloMesh) {
    haloMesh.frustumCulled = false;
    haloMesh.renderOrder = 1;
    for (let i = 0; i < manifest.braziers.length; i++) {
      const b = manifest.braziers[i];
      dummy.position.set(b.x, 0.024, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      haloMesh.setMatrixAt(i, dummy.matrix);
    }
    haloMesh.instanceMatrix.needsUpdate = true;
    group.add(haloMesh);
  }

  function update(elapsed: number, heroPos?: { x: number; z: number }): void {
    for (let i = 0; i < runes.length; i++) {
      const r = runes[i];
      r.mesh.rotation.y = elapsed * r.speed;
      const pulse = 0.60 + Math.sin(elapsed * 2.1 + i * 1.3) * 0.14;
      const vis = los ? Math.max(0.06, los.sampleVisibility(r.x, r.z)) : 1.0;
      r.mat.opacity = pulse * vis;
    }

    // Subtle chasm mist breathing
    for (let i = 0; i < chasmSpots.length; i++) {
      const cs = chasmSpots[i];
      const breathe = 1.0 + Math.sin(elapsed * 0.9 + i * 1.4) * 0.08;
      dummy.position.set(cs.x, 0.35 + Math.sin(elapsed * 0.7 + i) * 0.14, cs.z);
      dummy.rotation.set(0, elapsed * 0.05 * (i % 2 === 0 ? 1 : -1), 0);
      dummy.scale.set(cs.sx * breathe, 1, cs.sz * breathe);
      dummy.updateMatrix();
      chasmIm.setMatrixAt(i, dummy.matrix);
    }
    chasmIm.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MOTE_COUNT; i++) {
      const m = moteSeeds[i];
      const px = m.x + Math.cos(elapsed * m.speed + m.phase) * 0.85;
      const pz = m.z + Math.sin(elapsed * m.speed * 0.8 + m.phase) * 0.85;
      const py = 0.35 + ((m.y + elapsed * 0.32 * m.speed) % 3.1);
      const vis = los ? los.sampleVisibility(px, pz) : 1.0;
      const nearHero =
        heroPos ? Math.max(0, 1 - Math.hypot(px - heroPos.x, pz - heroPos.z) / 38) : 1.0;
      const s =
        m.radius *
        (0.45 + 0.55 * Math.sin(elapsed * 3.1 + m.phase)) *
        (vis > 0.12 ? nearHero : 0.0);
      dummy.position.set(px, py, pz);
      dummy.rotation.set(elapsed * 0.9, elapsed * 1.3 + m.phase, 0);
      dummy.scale.setScalar(Math.max(0.0001, s));
      dummy.updateMatrix();
      moteMesh.setMatrixAt(i, dummy.matrix);
    }
    moteMesh.instanceMatrix.needsUpdate = true;

    if (haloMesh) {
      for (let i = 0; i < manifest.braziers.length; i++) {
        const b = manifest.braziers[i];
        const vis = los ? los.sampleVisibility(b.x, b.z) : 1.0;
        const sc = (0.92 + Math.sin(elapsed * 5.8 + i * 1.7) * 0.12) * (vis > 0.1 ? 1.0 : 0.001);
        dummy.position.set(b.x, 0.024, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        haloMesh.setMatrixAt(i, dummy.matrix);
      }
      haloMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function dispose(): void {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    group.clear();
  }

  return { group, update, dispose };
}
