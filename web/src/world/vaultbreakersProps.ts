import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CompiledVisualManifest } from './mapTypes';
import { applyChiaroscuroShader } from './stylizedShader';
import type { ArtThemeConfig } from './artTheme';
import type { LosUniforms } from './losOcclusion';

interface ColoredPart {
  geo: THREE.BufferGeometry;
  color: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

function mergeColoredParts(parts: ColoredPart[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const col = new THREE.Color();
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    part.geo.dispose();
    g.deleteAttribute('uv');

    p.set(part.pos?.[0] ?? 0, part.pos?.[1] ?? 0, part.pos?.[2] ?? 0);
    e.set(part.rot?.[0] ?? 0, part.rot?.[1] ?? 0, part.rot?.[2] ?? 0);
    q.setFromEuler(e);
    s.set(part.scale?.[0] ?? 1, part.scale?.[1] ?? 1, part.scale?.[2] ?? 1);
    mat.compose(p, q, s);
    g.applyMatrix4(mat);
    g.computeVertexNormals();

    col.set(part.color);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) throw new Error('vaultbreakersProps: mergeGeometries failed');
  merged.computeBoundingSphere();
  return merged;
}

/** Lush dark-forest foliage cluster studded with tiny warm orange wildflowers */
function createBushClusterGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geo: new THREE.DodecahedronGeometry(0.62, 0), color: '#274719', pos: [0, 0.36, 0], scale: [1.15, 0.72, 1.05] },
    { geo: new THREE.DodecahedronGeometry(0.46, 0), color: '#335c20', pos: [0.46, 0.30, 0.24], scale: [1.0, 0.75, 0.95] },
    { geo: new THREE.DodecahedronGeometry(0.42, 0), color: '#2e541d', pos: [-0.44, 0.28, -0.20], scale: [1.05, 0.72, 1.0] },
    { geo: new THREE.DodecahedronGeometry(0.32, 0), color: '#3f6e27', pos: [0.12, 0.62, -0.06], scale: [1.0, 0.70, 1.0] },
    // Warm orange/vermilion blossom dots (signature Vaultbreakers foliage accent)
    { geo: new THREE.OctahedronGeometry(0.11, 0), color: '#e05a1e', pos: [0.22, 0.74, 0.16] },
    { geo: new THREE.OctahedronGeometry(0.09, 0), color: '#eb7a24', pos: [-0.30, 0.54, 0.18] },
    { geo: new THREE.OctahedronGeometry(0.10, 0), color: '#d94d1a', pos: [0.52, 0.48, -0.08] },
    { geo: new THREE.OctahedronGeometry(0.09, 0), color: '#f08c2b', pos: [-0.12, 0.66, -0.30] },
  ]);
}

/** Clustered oak barrels + banded wood crate (non-blocking corner dressing) */
function createBarrelCrateClusterGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Standing oak barrel
    { geo: new THREE.CylinderGeometry(0.30, 0.27, 0.78, 7), color: '#5c3b20', pos: [0, 0.39, 0] },
    { geo: new THREE.CylinderGeometry(0.32, 0.32, 0.08, 7), color: '#2e2a28', pos: [0, 0.18, 0] },
    { geo: new THREE.CylinderGeometry(0.32, 0.32, 0.08, 7), color: '#2e2a28', pos: [0, 0.60, 0] },
    // Companion smaller barrel
    { geo: new THREE.CylinderGeometry(0.24, 0.22, 0.64, 7), color: '#6b4728', pos: [0.54, 0.32, 0.18] },
    { geo: new THREE.CylinderGeometry(0.26, 0.26, 0.07, 7), color: '#2e2a28', pos: [0.54, 0.48, 0.18] },
    // Low banded wooden supply crate
    { geo: new THREE.BoxGeometry(0.66, 0.52, 0.56), color: '#4d321c', pos: [-0.46, 0.26, 0.34], rot: [0, 0.28, 0] },
    { geo: new THREE.BoxGeometry(0.70, 0.09, 0.60), color: '#785230', pos: [-0.46, 0.48, 0.34], rot: [0, 0.28, 0] },
  ]);
}

/** Carved concentric sandstone medallion dais placed beneath central room plazas */
function createStoneMedallionTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size * 0.5;
  const cy = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  // Outer carved stone circle
  ctx.beginPath();
  ctx.arc(cx, cy, 246, 0, Math.PI * 2);
  ctx.fillStyle = '#82715c';
  ctx.fill();

  // Concentric stone rings with subtle radial paver seams
  const rings = [242, 206, 152, 96, 54];
  for (let rIdx = 0; rIdx < rings.length; rIdx++) {
    const r = rings[rIdx];
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(34, 26, 20, 0.72)';
    ctx.lineWidth = rIdx === 0 ? 7 : 4;
    ctx.stroke();

    if (rIdx < rings.length - 1) {
      const innerR = rings[rIdx + 1];
      const segs = rIdx === 0 ? 28 : rIdx === 1 ? 22 : 14;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2 + rIdx * 0.22;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
        ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        ctx.strokeStyle = 'rgba(36, 28, 21, 0.55)';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
  }

  // Subtle gilded inner trim ring
  ctx.beginPath();
  ctx.arc(cx, cy, 54, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(224, 174, 84, 0.55)';
  ctx.lineWidth = 5;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export interface VaultbreakersPropsResult {
  group: THREE.Group;
  drawCalls: number;
  triangles: number;
  dispose(): void;
}

/**
 * Adds Vaultbreakers-signature environmental dressing (forest bushes w/ orange blossoms,
 * oak barrel/crate clusters tucked into safe room corners, and carved concentric stone
 * plaza medallions) in ONLY 3 InstancedMesh draw calls total.
 */
export function buildVaultbreakersProps(
  manifest: CompiledVisualManifest,
  theme: ArtThemeConfig,
  los?: LosUniforms
): VaultbreakersPropsResult {
  const group = new THREE.Group();
  group.name = 'vaultbreakers_props';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  let drawCalls = 0;
  let triangles = 0;

  const dummy = new THREE.Object3D();

  // Compute safe non-blocking corner placements inside every non-tunnel room
  const bushSpots: Array<{ x: number; z: number; rot: number; scl: number }> = [];
  const barrelSpots: Array<{ x: number; z: number; rot: number; scl: number }> = [];
  const daisSpots: Array<{ x: number; z: number; radius: number }> = [];

  for (const r of manifest.rooms) {
    if (r.role === 'tunnel') continue;
    const w = r.maxX - r.minX;
    const d = r.maxZ - r.minZ;
    const cx = (r.minX + r.maxX) * 0.5;
    const cz = (r.minZ + r.maxZ) * 0.5;

    // Carved circular stone plaza medallion in major halls & courtyards
    if (w >= 14 && d >= 14) {
      daisSpots.push({ x: cx, z: cz, radius: Math.min(w, d) >= 20 ? 5.6 : 3.8 });
    }

    // Place lush bushes & wooden barrels neatly in inner corners + flank wall niches (far from doors)
    const inset = 1.55;
    const candidates: Array<{ x: number; z: number; rot: number; kind: 'bush' | 'barrel' }> = [
      { x: r.minX + inset, z: r.minZ + inset, rot: 0.4, kind: 'bush' },
      { x: r.maxX - inset, z: r.minZ + inset, rot: 2.1, kind: 'barrel' },
      { x: r.minX + inset, z: r.maxZ - inset, rot: -0.8, kind: 'bush' },
      { x: r.maxX - inset, z: r.maxZ - inset, rot: 1.3, kind: 'barrel' },
    ];
    // For large halls (>= 20m), also tuck lush foliage & barrel clusters along the non-door wall wings
    if (w >= 20 && d >= 20) {
      candidates.push(
        { x: r.minX + inset, z: cz + 6.4, rot: 0.2, kind: 'bush' },
        { x: r.minX + inset, z: cz - 6.4, rot: 1.1, kind: 'bush' },
        { x: r.maxX - inset, z: cz + 6.4, rot: -0.4, kind: 'barrel' },
        { x: r.maxX - inset, z: cz - 6.4, rot: 2.4, kind: 'barrel' },
        { x: cx - 6.6, z: r.minZ + inset, rot: 0.8, kind: 'barrel' },
        { x: cx + 6.6, z: r.maxZ - inset, rot: -1.1, kind: 'bush' }
      );
    }

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      // Skip if too close to any brazier, chest, seam, doorway, or pillar
      const crowded =
        manifest.braziers.some((b) => Math.hypot(b.x - c.x, b.z - c.z) < 2.1) ||
        manifest.chests.some((ch) => Math.hypot(ch.x - c.x, ch.z - c.z) < 2.4) ||
        manifest.seams.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 2.6) ||
        manifest.pillars.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 2.2) ||
        manifest.doorways.some((dw) => Math.hypot(dw.x - c.x, dw.z - c.z) < dw.width * 0.5 + 1.4);
      if (crowded) continue;

      if (c.kind === 'bush') {
        bushSpots.push({ x: c.x, z: c.z, rot: c.rot + r.id * 0.6, scl: 1.02 + ((r.id + i) % 3) * 0.16 });
      } else {
        barrelSpots.push({ x: c.x, z: c.z, rot: c.rot + r.id * 0.9, scl: 1.05 });
      }
    }
  }

  const propMat = applyChiaroscuroShader(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      flatShading: false,
      roughness: 0.82,
      metalness: 0.08,
    }),
    {
      celStrength: theme.wallCelStrength,
      shadowTint: theme.shadowTint,
      rimStrength: 0.18,
      rimColor: '#f0c98d',
      los,
      losMinAmbient: 0.04,
      variantTag: 'vb_props',
    }
  );
  materials.push(propMat);

  if (bushSpots.length > 0) {
    const bushGeo = createBushClusterGeometry();
    geometries.push(bushGeo);
    const bushMesh = new THREE.InstancedMesh(bushGeo, propMat, bushSpots.length);
    bushMesh.castShadow = true;
    bushMesh.receiveShadow = true;
    for (let i = 0; i < bushSpots.length; i++) {
      const s = bushSpots[i];
      dummy.position.set(s.x, 0, s.z);
      dummy.rotation.set(0, s.rot, 0);
      dummy.scale.setScalar(s.scl);
      dummy.updateMatrix();
      bushMesh.setMatrixAt(i, dummy.matrix);
    }
    bushMesh.instanceMatrix.needsUpdate = true;
    bushMesh.name = 'vb_foliage_bushes';
    group.add(bushMesh);
    drawCalls += 1;
    triangles += (bushGeo.attributes.position.count / 3) * bushSpots.length;
  }

  if (barrelSpots.length > 0) {
    const barrelGeo = createBarrelCrateClusterGeometry();
    geometries.push(barrelGeo);
    const barrelMesh = new THREE.InstancedMesh(barrelGeo, propMat, barrelSpots.length);
    barrelMesh.castShadow = true;
    barrelMesh.receiveShadow = true;
    for (let i = 0; i < barrelSpots.length; i++) {
      const s = barrelSpots[i];
      dummy.position.set(s.x, 0, s.z);
      dummy.rotation.set(0, s.rot, 0);
      dummy.scale.setScalar(s.scl);
      dummy.updateMatrix();
      barrelMesh.setMatrixAt(i, dummy.matrix);
    }
    barrelMesh.instanceMatrix.needsUpdate = true;
    barrelMesh.name = 'vb_barrels_crates';
    group.add(barrelMesh);
    drawCalls += 1;
    triangles += (barrelGeo.attributes.position.count / 3) * barrelSpots.length;
  }

  if (daisSpots.length > 0) {
    const daisTex = createStoneMedallionTexture();
    if (daisTex) textures.push(daisTex);
    const daisGeo = new THREE.PlaneGeometry(2.0, 2.0);
    daisGeo.rotateX(-Math.PI * 0.5);
    geometries.push(daisGeo);
    const daisMat = applyChiaroscuroShader(
      new THREE.MeshStandardMaterial({
        color: '#b8a48b',
        map: daisTex ?? undefined,
        transparent: true,
        roughness: 0.86,
        metalness: 0.06,
        depthWrite: false,
      }),
      {
        celStrength: theme.floorCelStrength,
        shadowTint: theme.shadowTint,
        los,
        losMinAmbient: 0.04,
        variantTag: 'vb_dais',
      }
    );
    materials.push(daisMat);
    const daisMesh = new THREE.InstancedMesh(daisGeo, daisMat, daisSpots.length);
    daisMesh.receiveShadow = true;
    for (let i = 0; i < daisSpots.length; i++) {
      const d = daisSpots[i];
      dummy.position.set(d.x, 0.016, d.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(d.radius, 1, d.radius);
      dummy.updateMatrix();
      daisMesh.setMatrixAt(i, dummy.matrix);
    }
    daisMesh.instanceMatrix.needsUpdate = true;
    daisMesh.name = 'vb_stone_medallions';
    group.add(daisMesh);
    drawCalls += 1;
    triangles += 2 * daisSpots.length;
  }

  return {
    group,
    drawCalls,
    triangles,
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      group.clear();
    },
  };
}
