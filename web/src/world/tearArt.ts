import * as THREE from 'three';
import { SEAM_STATE, type SeamInfo } from '../sim/types';
import { applyLosShader, type LosUniforms } from './losOcclusion';
import type { CompiledVisualManifest } from './mapTypes';
import type { ArtThemeConfig } from './artTheme';
import { PALETTE } from './palette';

// A unit-radius inlay. The outside lip never moves. Only the inside notches
// light in sequence, clockwise from north. All facets share one draw.
function inlay() {
  const positions: number[] = [], colors: number[] = [], marks: number[] = [];
  function point(turn: number, r: number, value: number, alpha = 1, mark = -1) {
    const a = Math.PI * 2 * turn;
    positions.push(Math.sin(a) * r, 0, -Math.cos(a) * r);
    colors.push(value, value, value, alpha);
    marks.push(mark);
  }
  function strip(a: number, b: number, ri: number, ro: number, lo: number, hi: number, alpha: number, mark = -1) {
    const inside = (t: number) => point(t, ri, lo, alpha, mark);
    const outside = (t: number) => point(t, ro, hi, alpha, mark);
    inside(a); inside(b); outside(a);
    outside(a); inside(b); outside(b);
  }
  for (let i = 0; i < 96; i++) {
    const a = i / 96, b = (i + 1) / 96;
    strip(a, b, 0.955, 1, 1.8, 0.64, 0.98);
    strip(a, b, 0.88, 0.955, 0.01, 0.24, 0.76);
    if (i % 12 !== 0 && i % 12 !== 11) {
      strip(a + 0.0009, b - 0.0009, i % 3 === 1 ? 0.793 : 0.833, 0.88, 0.7, 1.8, 0.94, (i + 0.5) / 96);
    }
  }
  for (let i = 0; i < 8; i++) {
    const t = i / 8, tip = i % 2 ? 0.69 : 0.59;
    point(t, 0.88, 2); point(t - 0.016, 0.79, 1.25); point(t, tip, 2.7);
    point(t, 0.88, 0.48); point(t, tip, 1.1); point(t + 0.016, 0.79, 0.18);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  g.setAttribute('mark', new THREE.Float32BufferAttribute(marks, 1));
  return g;
}

// Bright planes and deep ink edges stay legible under the dungeon and daylight grades.
function crystal() {
  const positions: number[] = [], colors: number[] = [];
  function shard(x: number, y: number, z: number, radius: number, height: number, lean: number) {
    const rim = (i: number, value: number) => {
      const angle = i * Math.PI / 3;
      positions.push(x + radius * Math.cos(angle), y, z + radius * Math.sin(angle));
      colors.push(value, value, value);
    };
    const planes = [0.32, 1.5, 0.62, 0.2, 1.1, 0.42];
    for (let i = 0; i < 6; i++) {
      const k = planes[i];
      rim(i + 1, k); rim(i, k * 0.66);
      positions.push(x + lean, y + height, z);
      colors.push(k * 4, k * 3, k * 3);
      rim(i, k * 0.43); rim(i + 1, k * 0.23);
      positions.push(x - lean * 0.5, y - height * 0.85, z);
      colors.push(0.06, 0.12, 0.23);
    }
  }
  shard(0, 0, 0, 0.41, 1, 0);
  shard(0.6, -0.18, 0.15, 0.14, 0.48, 0.12);
  shard(-0.57, 0.12, -0.16, 0.17, 0.41, -0.13);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

function shaft() {
  const g = new THREE.CylinderGeometry(0.25, 0.74, 4, 10, 1, true);
  g.translate(0, 2, 0);
  const p = g.getAttribute('position'), colors = [];
  for (let i = 0; i < p.count; i++) {
    colors.push(1, 1, 1, p.getY(i) > 0 ? 0 : i % 2 ? 0.08 : 0.39);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  return g;
}

export function buildTears(
  seams: CompiledVisualManifest['seams'],
  los?: LosUniforms,
  elevation?: (x: number, z: number) => number,
  theme?: Pick<ArtThemeConfig, 'tearDormant' | 'tearOpen'>
) {
  if (!seams.length) return null;
  const ground = seams.map(s => elevation?.(s.x, s.z) ?? 0);
  function batch(g: THREE.BufferGeometry, mat: THREE.MeshBasicMaterial, name: string) {
    if (los) applyLosShader(mat, los, { variantTag: name, minAmbient: 0 });
    const mesh = new THREE.InstancedMesh(g, mat, seams.length);
    mesh.name = 'dungeon_seam_' + name;
    mesh.frustumCulled = false;
    return mesh;
  }
  const ring = inlay();
  const fill = new THREE.InstancedBufferAttribute(new Float32Array(seams.length), 1);
  ring.setAttribute('riftFill', fill);
  const rim = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  rim.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float mark, riftFill;\n' + shader.vertexShader.replace(
      '#include <color_vertex>',
      `#include <color_vertex>
      if (mark >= 0.0 && mark > riftFill) vColor.rgb *= 0.12;`
    );
  };
  const rings = batch(ring, rim, 'rings');
  const gems = batch(crystal(), new THREE.MeshBasicMaterial({ vertexColors: true }), 'crystals');
  const beams = batch(shaft(), new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }), 'beams');
  const meshes = [gems, rings, beams];
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  function update(elapsed: number, live?: readonly SeamInfo[]) {
    for (let i = 0; i < seams.length; i++) {
      const s = seams[i], info = live?.find(item => item.index === i);
      const state = info?.state ?? SEAM_STATE.DORMANT;
      const radius = info?.extractRadiusM ?? 1.5;
      const closed = state === SEAM_STATE.SHUT;
      const charging = state === SEAM_STATE.CHARGING;
      const channel = state === SEAM_STATE.CHANNELING;
      const open = state === SEAM_STATE.OPEN;
      const total = info?.chargeTicksTotal ?? 0;
      const progress = charging && total > 0 ? 1 - (info?.chargeTicksLeft ?? total) / total
        : channel ? info?.channelProgress ?? 0 : open ? 1 : 0;
      fill.setX(i, THREE.MathUtils.clamp(progress, 0, 1));
      color.set(closed ? PALETTE.tearShut : charging ? '#ff9f43' : channel ? '#fff1a8'
        : open ? theme?.tearOpen ?? PALETTE.tearCyan : theme?.tearDormant ?? PALETTE.tearEmerald);
      dummy.position.set(s.x, ground[i] + (elevation ? 0.06 : 0.035), s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(radius);
      dummy.updateMatrix();
      rings.setMatrixAt(i, dummy.matrix);
      rings.setColorAt(i, color);

      const pulse = Math.sin(elapsed * (channel ? 6 : charging ? 4 : 2.2) + i * 1.5);
      const intensity = open || channel ? 1 : charging ? 0.5 + progress * 0.5 : 0.18;
      dummy.position.y = ground[i] + (closed ? 0.6 : 1.12 + intensity * 0.5 + pulse * 0.11);
      dummy.rotation.y = elapsed * (closed ? 0.15 : channel ? 2.6 : 0.85) + i * 2.1;
      dummy.scale.setScalar(closed ? 0.48 : 0.9 + intensity * 0.28);
      dummy.updateMatrix();
      gems.setMatrixAt(i, dummy.matrix);
      gems.setColorAt(i, color);

      dummy.position.y = ground[i] + 0.04;
      dummy.scale.set(1, 0.35 + intensity * 1.2, 1);
      dummy.updateMatrix();
      beams.setMatrixAt(i, dummy.matrix);
      beams.setColorAt(i, color.multiplyScalar(closed ? 0 : (0.92 + pulse * 0.3) * intensity));
    }
    fill.needsUpdate = true;
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  update(0);
  return {
    meshes, update,
    dispose() {
      for (const mesh of meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
