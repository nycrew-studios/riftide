import * as THREE from 'three';
import { GeoBuilder } from '../hollow/hollowGeo';
import { makeRng, pick, rgb, shade, type Rng } from '../hollow/hollowPalette';
import type { CompiledVisualManifest } from '../mapTypes';
import type { VisibleBatch } from './visibleBatch';
import { cavernFace } from './caverns';

const bark = rgb('#57434b'), snow = rgb('#f1faff'), blue = rgb('#a9c8e4');
const spruce = ['#163d46', '#275965'].map(rgb);
const slate = rgb('#44566e');

// A reusable six-metre fir. Each whorl has irregular drooping tips with their
// own snow shelves; the offset, exposed lower skirt keeps the needles visible.
function fir(variant: number) {
  const rng = makeRng(`fir:${variant}`);
  const g = new GeoBuilder();
  g.prism(0, 0, 0, 0.55, 0.14, 5.5, 8, bark);
  for (let k = 0; k < 5; k++) {
    const y = 1.18 + k * 0.87;
    const r = (1.82 - k * 0.29) * (0.92 + rng() * 0.16);
    const peak = y + (k === 4 ? 1.34 : 1.95);
    const count = 16 - 2 * k;
    const phase = rng() * Math.PI;
    const tips: number[][] = [], caps: number[][] = [];
    for (let i = 0; i < count; i++) {
      const a = phase + i * 2 * Math.PI / count;
      const reach = (i % 2 ? 0.65 : 1.04) * (0.85 + 0.29 * rng());
      const x = Math.cos(a) * reach * r, z = Math.sin(a) * reach * r;
      const drop = (reach - 0.8) * 0.62 + rng() * 0.23;
      tips.push([x, y - drop, z]);
      const cover = 0.76 + 0.22 * rng();
      caps.push([x * cover, y - drop + 0.19 + (1 - cover) * 1.8, z * cover]);
    }
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const a = tips[i], b = tips[j], c = caps[i], d = caps[j];
      g.quad(a, b, d, c, shade(spruce[variant], 0.74 + rng() * 0.48), 0, y, 0);
      // Break the snow line around occasional bare branches, especially low down.
      const color = i % 5 === 0 && k < 3 ? spruce[variant] : shade(i % 2 ? snow : blue, 0.87 + 0.16*rng());
      g.tri(c[0], c[1], c[2], d[0], d[1], d[2], 0, peak, 0, color, 0, y, 0);
    }
  }
  return g.build();
}

function crag(g: GeoBuilder, rng: Rng, x: number, z: number, r: number, h: number) {
  const yaw = rng() * 6;
  const rock = shade(slate, 0.72 + rng() * 0.62);
  g.prism(x, -0.4, z, r * 1.09, r * 0.76, h * 0.8 + 0.4, 7, rock, blue, yaw);
  g.blob(x, h * 0.69, z, r, h * 0.34, r, rock, rng);
  g.blob(x, h * 0.85, z, r * 1.02, h * 0.24, r, snow, rng, 0.13);
  g.blob(x + r * 0.54, h * 0.22, z + r * 0.35, r * 0.6, h * 0.42, r * 0.55, slate, rng);
}

function iceBloom(g: GeoBuilder, rng: Rng, x: number, z: number, r: number, h: number) {
  crag(g, rng, x, z, r, h * 0.24);
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4, side = i > 0;
    const s = (side ? 0.37 : 0.58) * r;
    const height = h * (side ? 0.27 + 0.48 * rng() : 1);
    const dx = side ? Math.cos(a) * r * 0.58 : 0, dz = side ? Math.sin(a) * r * 0.58 : 0;
    const b = [x + dx * 0.7, 0, z + dz * 0.7];
    const t = [x + dx * 1.75, height, z + dz * 1.75];
    const ring = (j: number) => [
      x + dx * 1.3 + Math.cos(a + j * Math.PI / 3) * s, height * 0.63,
      z + dz * 1.3 + Math.sin(a + j * Math.PI / 3) * s,
    ];
    for (let j = 0; j < 6; j++) {
      const v = ring(j), w = ring(j + 1);
      const tint = j % 2 ? rgb('#5cd3ec') : rgb('#3a91bd');
      g.tri(b[0], b[1], b[2], v[0], v[1], v[2], w[0], w[1], w[2], tint, x+dx, height*0.45, z+dz);
      g.tri(t[0], t[1], t[2], v[0], v[1], v[2], w[0], w[1], w[2], j % 2 ? snow : rgb('#89efff'), x+dx, height*0.45, z+dz);
    }
  }
}

function undergrowth(g: GeoBuilder, rng: Rng, x: number, z: number, r: number) {
  g.blob(x, 0, z, r * 1.85, r * 0.55, r * 1.6, blue, rng);
  const leaves = pick(rng, [rgb('#9f3949'), rgb('#426573'), rgb('#af8761'), rgb('#335458')]);
  for (let i = 0; i < 5; i++) {
    const a = rng() * 6.28;
    const cx = x + Math.cos(a) * (r + 0.7 * rng()), cz = z + Math.sin(a) * (r + 0.7 * rng());
    if (rng() < 0.35) {
      g.blob(cx, 0, cz, 0.28, 0.26, 0.21, rng() < 0.5 ? slate : snow, rng);
      continue;
    }
    for (let j = 0; j < 7; j++) {
      const angle = j * 2.4, size = 0.17 + rng() * 0.35;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      g.tri(cx - 0.08*dz, 0, cz + 0.08*dx, cx + 0.08*dz, 0, cz - 0.08*dx,
        cx + size*dx, size, cz + size*dz, shade(leaves, 0.7 + rng()), cx, -1, cz);
    }
  }
}

// Simplified silhouettes beyond the perimeter; never used for an obstacle.
function distantFir() {
  const g = new GeoBuilder();
  for (let i = 0; i < 4; i++) {
    const r = 1.7 - 0.28*i, y = 0.6 + i*1.15;
    g.prism(0, y, 0, r, 0, 1.7, 8, spruce[0], blue, i);
    g.prism(0, y+0.36, 0, r*0.89, 0, 1.58, 8, blue, snow, i);
  }
  return g.build();
}

export function buildGrove(m: CompiledVisualManifest, solid: VisibleBatch, material: THREE.Material) {
  const rng = makeRng('winter:groves');
  const trees = spruce.map((): THREE.Matrix4[] => []);
  const distant: THREE.Matrix4[] = [];
  const tree = (x: number, z: number, r: number, h: number, y = 0, backdrop = false) => {
    const matrix = new THREE.Matrix4().makeRotationY(rng() * 6.28);
    matrix.scale(new THREE.Vector3(r / 0.55, h / 6, r / 0.55));
    matrix.setPosition(x, y, z);
    (backdrop ? distant : pick(rng, trees)).push(matrix);
  };
  for (const p of m.pillars) {
    const { x, z, radius: r, height: h } = p;
    if (p.kind === 'tree') tree(x, z, r, h);
    else if (p.kind === 'ice') iceBloom(solid, rng, x, z, r, h);
    else if (p.kind !== 'column') crag(solid, rng, x, z, r, h);
    // Low brush and snow at the base share one static draw with the crags.
    undergrowth(solid, rng, x, z, r);
    solid.finishCluster(x, z, p.kind === 'tree' ? r * 2 + 2 : h * 1.8 + r);
  }

  // Follow each actual collision run, placing the mass of the ridge outside
  // the playable area. The near rock faces stop at the wall capsule.
  const roomAt = (x: number, z: number) => m.rooms.find(r => x >= r.minX && x < r.maxX && z >= r.minZ && z < r.maxZ);
  for (const w of m.wallSegments) {
    const n = Math.ceil(Math.hypot(w.bx - w.ax, w.bz - w.az) / 1.8);
    const dx = w.ax === w.bx ? 1 : 0, dz = 1 - dx;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = w.ax + (w.bx - w.ax) * t, z = w.az + (w.bz - w.az) * t;
      const near = roomAt(x + dx * 0.5, z + dz * 0.5);
      const sign = near ? -1 : 1;
      if ((near ?? roomAt(x - dx * 0.5, z - dz * 0.5))?.role === 'tunnel') {
        cavernFace(solid, rng, x, z, dx * sign, dz * sign);
        solid.finishCluster(x, z, 9);
        continue;
      }
      const r = 1.15 + rng() * 0.78;
      const offset = sign * (r - 0.33);
      crag(solid, rng, x + dx * offset, z + dz * offset, r, 1.15 + rng() * 2.1);
      solid.finishCluster(x, z, 7);
      if (rng() < 0.62 && !roomAt(x + dx*sign*2.1, z + dz*sign*2.1)) {
        tree(x + dx*sign*2.1, z + dz*sign*2.1, 0.65, 4 + rng()*5, 1);
      }
    }
  }
  const b = m.bounds;
  for (let i = 0; i < 4000; i++) {
    const x = b.minX - 14 + rng() * (b.maxX - b.minX + 28);
    const z = b.minZ - 14 + rng() * (b.maxZ - b.minZ + 28);
    const dist = Math.min(...m.rooms.map(r => Math.hypot(
      Math.max(r.minX-x, x-r.maxX, 0), Math.max(r.minZ-z, z-r.maxZ, 0))));
    if (dist < 3 || dist > 16) continue;
    tree(x, z, 0.38 + rng() * 0.46, 4 + rng() * 7, 0, dist > 5);
    if (dist > 10 && rng() < 0.5) {
      const height = 6 + rng() * 12;
      const width = 6 + rng() * 4;
      const yaw = rng() * 6;
      solid.prism(x, -1, z, width, 0, height, 7, slate, snow, yaw);
      solid.prism(x, height*0.26, z, width*0.74, 0, height*0.76, 7, blue, snow, yaw+0.14);
      solid.finishCluster(x, z, height + width);
    }
  }
  trees.push(distant);
  const meshes = trees.map((matrices, i) => {
    const mesh = new THREE.InstancedMesh(matrices === distant ? distantFir() : fir(i), material, matrices.length);
    mesh.name = `frostveil_fir_${i}`;
    matrices.forEach((v, idx) => mesh.setMatrixAt(idx, v));
    mesh.castShadow = matrices !== distant;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  });
  // Cull individual instances rather than the entire valley as one bounding sphere.
  // Include a margin toward the sun so offscreen trees can still cast into view.
  const bounds = trees.map(batch => batch.map(({ elements: e }) => {
    const h = e[5] * 6;
    return new THREE.Sphere(new THREE.Vector3(e[12] + h*0.4, e[13] + h*0.45, e[14] + h*0.22), h*0.86);
  }));
  const visible = trees.map(batch => batch.map(() => true));
  function update(frustum: THREE.Frustum) {
    meshes.forEach((mesh, i) => {
      let count = 0, dirty = false;
      for (let j = 0; j < trees[i].length; j++) {
        const show = frustum.intersectsSphere(bounds[i][j]);
        if (show !== visible[i][j]) {
          dirty = true;
          visible[i][j] = show;
        }
        if (!show) continue;
        if (dirty) mesh.setMatrixAt(count, trees[i][j]);
        count++;
      }
      mesh.count = count;
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    });
  }
  return { meshes, update };
}
