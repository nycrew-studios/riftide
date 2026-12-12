import * as THREE from 'three';
import type { CompiledVisualManifest } from './mapTypes';
import { HOLLOW_VEIL_GLSL, type HollowMaterials } from './hollow/hollowMaterials';
import { makeRng } from './hollow/hollowPalette';

/** A single transparent batch for the light scattered by dust, mist or steam.
 * The base stays in world space. Depth testing lets the architecture break the light. */
export function lightShafts(map: CompiledVisualManifest, mats: HollowMaterials) {
  const cold = map.visualKit === 'frost';
  const iron = map.visualKit === 'iron';
  const rand = makeRng(map.name + '_shafts');
  const positions: number[] = [];
  const samples: number[] = [];
  function shaft(x: number, z: number, span: number, power: number) {
    const phase = rand() * 6.28;
    for (const i of [0, 1, 2, 2, 1, 3]) {
      const side = (i % 2) - 0.5;
      const top = i >> 1;
      const y = cold ? top * 14 - 5.9 : top * 13 + 0.05;
      const width = span * (1 - top * 0.22);
      positions.push(x + side * width - top * (cold ? 2 : 11), y, z + top * (cold ? 2 : -5.8));
      samples.push(side, top, phase, power);
    }
  }
  if (cold) {
    // Curtains of light drift in the chasm beyond the parapets.
    for (let z = map.bounds.minZ; z < map.bounds.maxZ; z += 10) {
      for (const side of [-1, 1]) shaft(side * (18 + rand() * 6), z + rand() * 3, 12, 0.19 + rand() * 0.15);
    }
  } else {
    for (const room of map.rooms) {
      const { minX, maxX, minZ, maxZ } = room;
      const width = maxX - minX;
      const depth = maxZ - minZ;
      if (width < 10 || depth < 10) continue;
      const rows = Math.ceil(depth / 21);
      for (let j = 0; j < rows; j++) {
        const z = minZ + depth * ((j + 0.52 + rand() * 0.18) / rows);
        const x = minX + width * (0.48 + rand() * 0.34);
        const span = Math.min(width * 0.61, 12);
        shaft(x, z, span, iron ? 0.15 : 0.14);
        shaft(x - span * 0.41, z + 0.3, span * 0.18, 0.07);
        if (width > 35) shaft(x - width * 0.39, z - 4, span * 0.73, 0.12);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aSample', new THREE.Float32BufferAttribute(samples, 4));
  const material = new THREE.ShaderMaterial({
    uniforms: { ...mats.los, uTime: mats.time },
    depthWrite: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSample;
      varying vec4 vSample;
      varying vec3 vPos;
      void main() {
        vPos = position;
        vSample = aSample;
        gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HOLLOW_VEIL_GLSL}
      uniform float uTime;
      varying vec4 vSample;
      varying vec3 vPos;
      void main() {
        float u = vSample.x;
        float v = vSample.y;
        float phase = vSample.z + uTime * .28;
        float fade = 1. - smoothstep(36., 65., length(cameraPosition-vPos));
        float beam = 1. - smoothstep(.03,.5,abs(u));
        float light = beam * sin(3.14159*v) * fade * vSample.w;
        ${
          cold
            ? `
          float arc = u + .11*sin(phase+v*2.+u*6.);
          float bands = .54 + .24*cos(arc*37.) + .12*sin(arc*126.+phase);
          vec3 tint = mix(vec3(.05,1.,.82), vec3(.42,.26,1.),smoothstep(.25,.88,v));
          light *= bands*(1.-smoothstep(.3,.92,v));
        `
            : `
          float striation = .7 + .12*sin(u*49.+phase) + .08*sin(u*117.+phase);
          light *= striation * (.85 + .15*sin(phase+v*3.));
          vec3 tint = ${iron ? 'vec3(.46,.8,1.)' : 'vec3(1.,.76,.38)'};
        `
        }
        gl_FragColor = vec4(hollowVeil(tint,vPos,1.),light);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = map.name + '_scattered_light';
  return {
    mesh,
    triangles: positions.length / 9,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
