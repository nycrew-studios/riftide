import * as THREE from 'three';
import type { CompiledVisualManifest } from '../mapTypes';
import { makeRng } from '../hollow/hollowPalette';

// Vertex colours carry signed metres to the ice edge and lantern warmth. Keep the
// play surface flat: the banks, powder ridges and ice fissures are purely optical.
export function snowSurface(m: CompiledVisualManifest): THREE.BufferGeometry {
  const b = m.bounds;
  const width = b.maxX - b.minX + 52, depth = b.maxZ - b.minZ + 52;
  const g = new THREE.PlaneGeometry(width, depth, width / 2, depth / 2);
  g.rotateX(-Math.PI / 2);
  g.translate((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
  const pos = g.getAttribute('position');
  const data = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let bank = 8;
    for (const p of m.frozenRiver ?? []) {
      if (Math.abs(z - p.z) < p.radius + bank) {
        bank = Math.min(bank, Math.sqrt((x - p.x) ** 2 + (z - p.z) ** 2) - p.radius);
      }
    }
    data[3 * i] = bank;
    // Blue is positive outside the cliffs, zero in the woods and negative
    // beneath an ice vault. Shared tunnel edges must not leave bright seams.
    let outside = Infinity, passage = Infinity;
    for (const r of m.rooms) {
      const distanceSq = Math.max(r.minX-x, x-r.maxX, 0)**2 + Math.max(r.minZ-z, z-r.maxZ, 0)**2;
      outside = Math.min(outside, distanceSq);
      if (r.role === 'tunnel') passage = Math.min(passage, distanceSq);
    }
    data[3 * i + 2] = Math.sqrt(outside) - Math.max(0, 3 - Math.sqrt(passage));
    for (const p of m.braziers) {
      data[3 * i + 1] += Math.max(0, 1 - ((x - p.x) ** 2 + (z - p.z) ** 2) / 10) ** 3;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return g;
}

export const SNOW_PATTERN = /* glsl */ `
{
  vec2 p = vWorldPos.xz;
  vec2 uv = (p - uStandRect.xy) * uStandRect.zw;
  float base = texture2D(uStandTex, clamp(uv, 0.0, 1.0)).r * uStandMaxDist;
  float drift = hNoise(p * 0.24) * 0.7 + hNoise(p * 0.78) * 0.3;
  if (vColor.b > 16.0 + 7.0*drift) discard;
  float rake = hNoise(vec2(p.x * 0.45, p.y * 3.4 - p.x * 1.2) + drift * 2.0);
  float edge = vColor.r + 2.6 * (drift - 0.5) + 0.4 * (rake - 0.5);
  vec3 powder = mix(vec3(0.48,0.64,0.84), vec3(0.95,0.975,1.0),
                    smoothstep(0.15,0.82,drift + 0.16*rake));
  powder *= 0.94 + 0.055*rake + 0.045*hHash(floor(p*38.0));
  powder += 0.09 * smoothstep(0.67,0.76,rake) * smoothstep(0.4,0.7,drift);
  powder *= mix(vec3(0.35,0.52,0.73),vec3(1.0),smoothstep(-0.2,2.6,base));
  vec3 ground = powder;
  if (edge < 0.5) {
    // A displaced Voronoi seam, with intermittent hairlines below the surface.
    vec2 q = p * 0.31 + vec2(drift, rake * 0.09) * 0.19;
    vec2 cell = floor(q);
    float first = 9.0, second = 9.0;
    for(int j = -1; j <= 1; ++j) for(int i = -1; i <= 1; ++i) {
      vec2 k = vec2(float(i),float(j));
      vec2 site = 0.14 + 0.72*vec2(hHash(cell+k),hHash(cell+k+12.3));
      vec2 delta = k + site - fract(q);
      float d = dot(delta,delta);
      second = min(second,max(first,d));
      first = min(first,d);
    }
    float seam = (1.0-smoothstep(0.002,0.018,second-first)) * smoothstep(0.25,0.7,drift);
    vec3 ice = mix(vec3(0.025,0.10,0.28),vec3(0.19,0.62,0.79),drift + 0.16*rake);
    ice += vec3(0.4,0.64,0.68)*seam + 0.055*first;
    ice += vec3(0.28,0.19,0.14)*smoothstep(-1.8,-0.1,edge);
    ground = mix(ice,powder,smoothstep(-0.42,0.18,edge + 0.3*rake));
  }
  float vault = smoothstep(0.1, 2.7, -vColor.b + (drift-0.5)*1.7);
  vec3 slate = mix(vec3(0.019,0.032,0.079),vec3(0.14,0.31,0.41),drift*drift+0.15*rake);
  float seam = abs(hNoise(p*0.49 + drift*1.2) - 0.52);
  slate += vec3(0.05,0.5,0.75)*(1.0-smoothstep(0.0,0.022,seam))*smoothstep(0.5,0.74,drift);
  slate += vec3(0.055,0.26,0.42)*(1.0-smoothstep(0.0,1.7,base))*rake;
  diffuseColor.rgb = mix(ground,slate,vault) + vec3(1.15,0.39,0.075)*vColor.g;
}
`;

/** World-space snow, wrapped around the camera target; one draw and no particle uploads. */
export function snowfall(m: CompiledVisualManifest) {
  const rng = makeRng('wind');
  const { minX, minZ, maxX, maxZ } = m.bounds;
  const w = Math.round((maxX - minX) / m.tileSize), h = Math.round((maxZ - minZ) / m.tileSize);
  const roof = new Uint8Array(w*h);
  for (const t of m.floorTiles) {
    if (t.role !== 'tunnel') continue;
    roof[Math.floor((t.z-minZ)/m.tileSize)*w + Math.floor((t.x-minX)/m.tileSize)] = 255;
  }
  const mask = new THREE.DataTexture(roof, w, h, THREE.RedFormat);
  mask.needsUpdate = true;
  const rect = new THREE.Vector4(minX, minZ, 1/(maxX-minX), 1/(maxZ-minZ));
  const geometry = new THREE.BufferGeometry();
  const points = Float32Array.from({ length: 2200 * 3 }, () => rng());
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
  const time = { value: 0 };
  const focus = { value: new THREE.Vector2() };
  const material = new THREE.ShaderMaterial({
    uniforms: { time, focus, roof: { value: mask }, rect: { value: rect } }, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float time;
      uniform vec2 focus;
      uniform sampler2D roof;
      uniform vec4 rect;
      varying float opacity;
      void main() {
        float t = time * (0.75 + 0.48 * position.z);
        vec2 gust = vec2(t * 1.55 + sin(t + position.x * 17.0), t * 0.48);
        vec2 offset = mod(position.xz * 44.0 + gust - focus, 44.0) - 22.0;
        float y = mod(position.y * 12.0 - t * 1.9,12.0);
        vec4 mv = modelViewMatrix * vec4(offset.x+focus.x,y,offset.y+focus.y,1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((45.0 + position.y*145.0) / max(1.0,-mv.z),1.0,8.0);
        opacity = (1.0-smoothstep(16.0,22.0,length(offset))) * smoothstep(0.0,0.8,y)
          * (1.0-smoothstep(10.0,12.0,y)) * smoothstep(2.0,8.0,-mv.z);
        opacity *= 1.0 - texture2D(roof, (offset+focus-rect.xy)*rect.zw).r;
      }`,
    fragmentShader: `
      varying float opacity;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        q.y += q.x*0.5;
        float a = 1.0 - smoothstep(0.1,0.5,length(q*vec2(1.0,1.55)));
        gl_FragColor = vec4(1.0,1.0,1.0,0.78*opacity*a);
      }`,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, time, focus, mask };
}
