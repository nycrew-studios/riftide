import palette from './palette_frontier.json';
import * as THREE from 'three';
import { makeRng } from './hollow/hollowPalette';
import { HOLLOW_VEIL_GLSL, type HollowMaterials } from './hollow/hollowMaterials';
import type { CompiledVisualManifest } from './mapTypes';

/** Static seeds, one GPU particle batch. No simulation state or per-frame buffer uploads. */
export function frontierAir(map: CompiledVisualManifest, mats: HollowMaterials) {
  const tint = palette.weather;
  const snow = map.visualKit === 'frost',
    iron = map.visualKit === 'iron';
  const rng = makeRng(map.name + '-air');
  const pos: number[] = [],
    attributes: number[] = [],
    colors: number[] = [];
  function seed(x: number, y: number, z: number, size: number, mode: number, color: string) {
    pos.push(x, y, z);
    attributes.push(size, mode, rng(), rng());
    const c = new THREE.Color(color);
    colors.push(c.r, c.g, c.b);
  }
  // Snow and dust wrap in world coordinates. The camera can move without dragging the weather.
  for (let i = 0; i < (snow ? 550 : 145); i++) {
    seed(
      rng() * 72,
      0,
      rng() * 72,
      snow ? 0.07 + rng() * 0.18 : 0.04 + rng() * 0.12,
      0,
      snow ? tint.snow : iron ? tint.ash : tint.dust
    );
  }
  for (const b of map.braziers) {
    seed(b.x, 1.34, b.z, 2.4, 1, snow ? tint.ice : tint.amber);
    if (!snow) for (let i = 0; i < 5; i++) seed(b.x, 1.28, b.z, 0.16, 2, tint.cinder);
  }
  for (const p of map.pillars) {
    if (iron && p.kind === 'column') {
      seed(p.x, p.height + 0.4, p.z, p.radius * 3.5, 1, tint.heat);
      for (let i = 0; i < 40; i++) {
        seed(
          p.x + (rng() - 0.5) * p.radius,
          p.height,
          p.z + (rng() - 0.5) * p.radius,
          0.08 + 0.17 * rng(),
          2,
          rng() > 0.5 ? tint.spark : tint.coal
        );
      }
    }
    if (snow && p.kind === 'fountain') seed(p.x, p.height, p.z, 7, 1, p.z > 0 ? tint.blueBeacon : tint.redBeacon);
    if (iron && p.kind === 'urn') {
      for (let i = 0; i < 9; i++) seed(p.x, p.height, p.z, 2.2, 3, tint.steam);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(attributes, 4));
  geo.setAttribute('aTint', new THREE.Float32BufferAttribute(colors, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { ...mats.los, uTime: mats.time, uScale: { value: 360 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uScale;
      attribute vec4 aSeed;
      attribute vec3 aTint;
      varying vec3 vColor;
      varying vec3 vPos;
      varying vec2 vFade;
      void main() {
        vec3 p = position;
        float size = aSeed.x, mode = aSeed.y, t = uTime;
        float alpha, softness;
        float life = fract(t*(.22+aSeed.w*.17)+aSeed.z);
        float wave = sin(t*1.6+aSeed.z*23.);
        if(mode < .5) {
          life = fract(t*(.11+aSeed.w*.08)+aSeed.z);
          p.y = ${snow ? '(1.-life)*9.' : 'life*6.'};
          p.x += t*${snow ? '1.2' : '.34'} + wave*.58;
          p.z += .25*t + aSeed.z;
          vec3 back = vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
          vec2 center = cameraPosition.xz - back.xz*cameraPosition.y/max(.2,back.y);
          p.xz = mod(p.xz-center+36.,72.)-36.+center;
          alpha = sin(3.14159*life)*.63;
          softness = 1.8;
        } else if(mode < 1.5) {
          size *= 1.+.08*wave;
          alpha = .39+.05*wave;
          softness = 3.4;
        } else {
          bool steam = mode > 2.5;
          p.y += life * (steam ? 3.3 : 2.7);
          p.x += life*(wave*.7+.75);
          p.z += life*(aSeed.w-.5)*2.;
          alpha = sin(3.14159*life)*(steam ? .072 : .94);
          softness = steam ? 3. : 1.6;
          if(steam) size *= .5+life*1.45;
        }
        vec4 mv = viewMatrix*vec4(p,1.);
        gl_Position = projectionMatrix*mv;
        gl_PointSize = clamp(size*uScale*projectionMatrix[1][1]/max(1.,-mv.z),1.,180.);
        vColor = aTint;
        vFade = vec2(alpha*(1.-smoothstep(62.,87.,-mv.z)),softness);
        vPos = p;
      }
    `,
    fragmentShader: /* glsl */ `
      ${HOLLOW_VEIL_GLSL}
      varying vec3 vColor;
      varying vec3 vPos;
      varying vec2 vFade;
      void main() {
        float d = length(gl_PointCoord-.5)*2.;
        if (d > 1. || vFade.x <= 0.) discard;
        float strength = pow(max(0.,1.-d*d),vFade.y);
        gl_FragColor = vec4(hollowVeil(vColor,vPos,1.),vFade.x*strength);
      }
    `,
  });
  const points = new THREE.Points(geo, material);
  const size = new THREE.Vector2();
  points.name = map.name + '_weather';
  points.frustumCulled = false;
  points.onBeforeRender = (renderer) => {
    material.uniforms.uScale.value = renderer.getDrawingBufferSize(size).y * 0.5;
  };
  return {
    points,
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
