import * as THREE from 'three';
import { mergeSimpleGeometries } from './mergeGeometry';
import type { ArtThemeConfig } from './artTheme';
import type { LosUniforms } from './losOcclusion';
import { applyLosShader } from './losOcclusion';

/** Hot coals and three twisting tongues, batched with the original flame instances. */
export function createBrazierFire(theme: ArtThemeConfig, los?: LosUniforms) {
  const positions: number[] = [];
  const colors: number[] = [];
  const core = new THREE.Color(theme.brazierCore).multiplyScalar(4.2);
  const gold = new THREE.Color(theme.brazierFlame).multiplyScalar(2.1);
  const tip = new THREE.Color('#fb5219');
  function tongue(x: number, z: number, radius: number, height: number, lean: number) {
    const start = positions.length / 3;
    for (let ring = 0; ring < 2; ring++) {
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 0.4 + ring * 0.35;
        const r = radius * (ring ? 0.68 : 1);
        positions.push(x + r * Math.cos(a) - ring * lean * 0.32,
          -0.10 + ring * height * 0.48, z + r * Math.sin(a));
        (ring ? gold : core).toArray(colors, colors.length);
      }
    }
    positions.push(x + lean, height - 0.10, z - 0.045);
    tip.toArray(colors, colors.length);
    for (let i = 0; i < 5; i++) {
      const a = start + i;
      const b = start + (i + 1) % 5;
      indices.push(a, a + 5, b, b, a + 5, b + 5, a + 5, start + 10, b + 5);
    }
  }
  const indices: number[] = [];
  tongue(0, 0, 0.27, 0.77, 0.12);
  tongue(-0.19, 0.09, 0.14, 0.44, -0.07);
  tongue(0.16, -0.10, 0.16, 0.55, 0.08);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  // Flames need the visibility mask's alpha path. Desaturating a hot core
  // as opaque scenery leaves a bright white silhouette in the shroud.
  const fade = !!los && theme.id === 'chiaroscuro';
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: fade, depthWrite: !fade });
  const time = { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFireTime = time;
    shader.vertexShader = 'uniform float uFireTime;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      float phase = uFireTime * 6.2 + instanceMatrix[3].x + position.x * 7.0;
      float lift = max(0.0, position.y);
      transformed.x += lift * 0.24 * sin(phase);
      transformed.y += lift * 0.18 * cos(phase * 1.31);
    `);
  };
  if (los) applyLosShader(material, los, { variantTag: 'brazier_fire', minAmbient: 0 });
  return { geometry, material, time };
}

/**
 * Low-poly iron brazier pedestal + flared octagonal bowl.
 */
export function createBrazierStandGeometry(): THREE.BufferGeometry {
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
