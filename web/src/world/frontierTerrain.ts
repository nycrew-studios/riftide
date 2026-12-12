import * as THREE from 'three';
import type { CompiledVisualManifest, CompiledRoom } from './mapTypes';

type Pillars = CompiledVisualManifest['pillars'];
type Frontier = 'meadow' | 'iron';

export function frontierKind(name?: string): Frontier | null {
  if (name === 'rupture_valley' || name === 'rupture_reaches') return 'meadow';
  return name === 'obsidian_citadel' ? 'iron' : null;
}

/** Only the surface and silhouette change. Keep each authored blocker exactly once. */
export function partitionCover(manifest: CompiledVisualManifest, painted: boolean) {
  const kind = painted && frontierKind(manifest.name);
  const camp = painted && manifest.name === 'rupture_camp';
  const rooms = new Map(manifest.rooms.map(r => [r.id, r]));
  const columns: Pillars = [], boulders: Pillars = [], grove: Pillars = [], bells: Pillars = [], iron: Pillars = [];
  for (const p of manifest.pillars) {
    const room = rooms.get(p.roomId);
    if (!room) { columns.push(p); continue; }
    if (kind === 'meadow' && room.name.includes('Hollow Grove')) grove.push(p);
    else if (kind === 'meadow' && room.name.includes('Bell Chapel') && p.height >= 3) bells.push(p);
    else if (kind === 'iron' && p.height >= 3 && /Garrison|Gatehouse|Bastion|Barbican|Iron Cloister/.test(room.name)) iron.push(p);
    else if ((camp && room.role === 'start') || (kind === 'meadow' &&
      (room.role === 'start' || /Muster Lane|Rim Road/.test(room.name) || (room.zoneType === 'open_space' && p.height < 3)))) boulders.push(p);
    else columns.push(p);
  }
  return { columns, boulders, grove, bells, iron };
}

// Red holds signed distance from the painted border. Green stores contact shade.
// The field is static. Sampling costs the same for a room with 1 or 200 pillars.
const density = 2;
function roomProfile(r: CompiledRoom, kind: Frontier, manifest: CompiledVisualManifest) {
  const w = r.maxX - r.minX, d = r.maxZ - r.minZ;
  const cx = r.minX + w / 2, cz = r.minZ + d / 2;
  if (kind === 'iron') {
    const vault = r.zoneType === 'boss_exit' || r.name.includes('Cloister');
    const cross = r.zoneType === 'combat' || r.zoneType === 'open_space';
    const span = Math.min(w, d);
    const width = span >= 18 ? 3 : 2;
    return (x: number, z: number) => {
      const dx = Math.abs(x - cx), dz = Math.abs(z - cz);
      const edge = Math.min(w / 2 - dx, d / 2 - dz);
      // Octagonal inlays in vaults, straight runners on the siege walks.
      if (vault) {
        const oct = Math.max(dx, dz, (dx + dz) * Math.SQRT1_2);
        return span * 0.142 - Math.abs(oct - span * 0.30);
      }
      const lane = cross ? Math.min(dx, dz) : w > d ? dz : dx;
      return Math.max(1 - edge, width - lane);
    };
  }
  if (r.name.includes('Hollow Grove')) return () => 2;
  const yard = r.role === 'start';
  const open = r.zoneType === 'open_space' || r.name.includes('Overlook');
  if (!yard && !open && !/Muster Lane|Switchback|Rim Road|Rift Approach|Chapel Causeway/.test(r.name)) return null;
  const doors = manifest.doorways.filter(d => d.fromRoom === r.id || d.toRoom === r.id);
  const across = yard ? Math.abs(cx) > Math.abs(cz) : w > d;
  const routes: Array<(x: number, z: number) => number> = [];
  const path = (x: number, z: number, x1: number, z1: number) => {
    const dx = x1 - x, dz = z1 - z, len2 = dx * dx + dz * dz;
    if (!len2) return;
    const bend = Math.min(0.8, Math.sqrt(len2) * 0.09);
    routes.push((vx, vz) => {
      const t = THREE.MathUtils.clamp(((vx - x) * dx + (vz - z) * dz) / len2, 0, 1);
      const wave = bend * Math.sin(t * Math.PI) * Math.cos(vx * 0.39 + vz * 0.46);
      const u = vx - x - t * dx + (Math.abs(dx) < Math.abs(dz) ? wave : 0);
      const v = vz - z - t * dz + (Math.abs(dx) >= Math.abs(dz) ? wave : 0);
      return Math.sqrt(u * u + v * v);
    });
  };
  // The Reaches billet exits are off centre. The switchbacks reverse on each floor strip.
  // Connect the actual thresholds, including side gates on the long roads.
  if (r.zoneType === 'corridor' && doors.length > 2) {
    const coords = doors.map(d => across ? d.x : d.z);
    if (across) path(Math.min(...coords), cz, Math.max(...coords), cz);
    else path(cx, Math.min(...coords), cx, Math.max(...coords));
    for (const d of doors) path(d.x, d.z, across ? d.x : cx, across ? cz : d.z);
  } else {
    for (const d of doors) path(d.x, d.z, cx, cz);
    if (yard && doors.length === 1) {
      const dir = doors[0];
      const dx = Math.sign(cx - dir.x), dz = Math.sign(cz - dir.z);
      path(cx, cz, cx + dx * w * (dir.axis === 'x' ? 0.33 : 0.10), cz + dz * d * (dir.axis === 'z' ? 0.33 : 0.10));
    }
  }
  if (!routes.length) return () => 2;
  const rocks = manifest.pillars.filter(p => p.roomId === r.id && p.radius > 1.2);
  return (x: number, z: number) => {
    let lane = Infinity;
    for (const route of routes) lane = Math.min(lane, route(x, z));
    for (const p of rocks) {
      const around = Math.abs(Math.sqrt((p.x - x) ** 2 + (p.z - z) ** 2) - p.radius - 0.95);
      lane = Math.min(lane, around + 0.78);
    }
    const erosion = Math.sin(x * 1.81 + z * 0.72) * 0.42 + Math.sin(z * 1.63 - x * 1.22) * 0.47;
    return lane + erosion - (open ? 2.25 : yard ? 1.78 : 1.92);
  };
}

export function createFrontierField(manifest: CompiledVisualManifest, kind: Frontier) {
  const { minX, minZ, maxX, maxZ } = manifest.bounds;
  const width = Math.ceil((maxX - minX) * density), height = Math.ceil((maxZ - minZ) * density);
  const data = new Uint8Array(width * height * 2);
  const px = (x: number) => THREE.MathUtils.clamp(Math.round((x - minX) * density), 0, width);
  const pz = (z: number) => THREE.MathUtils.clamp(Math.round((z - minZ) * density), 0, height);
  const world = (i: number) => (i + 0.5) / density;
  for (const r of manifest.rooms) {
    const paint = roomProfile(r, kind, manifest);
    if (!paint) continue;
    const x0 = px(r.minX), x1 = px(r.maxX), z1 = pz(r.maxZ);
    for (let j = pz(r.minZ); j < z1; j++) {
      const z = world(j) + minZ;
      for (let i = x0; i < x1; i++) {
        const dist = paint(world(i) + minX, z);
        data[2 * (j * width + i)] = THREE.MathUtils.clamp(128 + dist * 72, 0, 255);
      }
    }
  }
  for (const p of manifest.pillars) {
    const outer = p.radius + 1.6;
    const x0 = px(p.x - outer), x1 = px(p.x + outer), z1 = pz(p.z + outer);
    for (let j = pz(p.z - outer); j < z1; j++) {
      for (let i = x0; i < x1; i++) {
        const dist = Math.hypot(world(i) + minX - p.x, world(j) + minZ - p.z);
        const shade = 1 - THREE.MathUtils.smoothstep(dist, p.radius * 0.62, outer);
        const k = 2 * (j * width + i) + 1;
        data[k] = Math.max(data[k], shade * 255);
      }
    }
  }
  const field = new THREE.DataTexture(data, width, height, THREE.RGFormat);
  field.name = 'frontier_' + kind;
  field.magFilter = field.minFilter = THREE.LinearFilter;
  field.needsUpdate = true;
  // SPEC-0021 AC-83. Match the texture's linear filtering at texel centres.
  // Sample the painted boundary, ignoring the shader's fine colour and wear.
  const surfaceAt = (x: number, z: number): Frontier | 'stone' => {
    if (x < minX || x >= maxX || z < minZ || z >= maxZ) return 'stone';
    const u = THREE.MathUtils.clamp((x - minX) * density - 0.5, 0, width - 1);
    const v = THREE.MathUtils.clamp((z - minZ) * density - 0.5, 0, height - 1);
    const i = Math.floor(u), j = Math.floor(v);
    const a = 2 * (j * width + i);
    const b = j + 1 < height ? a + 2 * width : a;
    const stride = i + 1 < width ? 2 : 0;
    const near = THREE.MathUtils.lerp(data[a], data[a + stride], u - i);
    const far = THREE.MathUtils.lerp(data[b], data[b + stride], u - i);
    return THREE.MathUtils.lerp(near, far, v - j) >= 128 ? kind : 'stone';
  };
  return { field, bounds: new THREE.Vector4(minX, minZ, density / width, density / height), surfaceAt };
}

export function addFrontierSurface(
  mat: THREE.MeshStandardMaterial, manifest: CompiledVisualManifest, kind: Frontier,
  paint: THREE.Texture, textures: THREE.Texture[]
) {
  const { field, bounds, surfaceAt } = createFrontierField(manifest, kind);
  textures.push(field);
  const compile = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '_frontier_' + kind;
  mat.onBeforeCompile = (shader, renderer) => {
    compile.call(mat, shader, renderer);
    shader.uniforms.uFrontierField = { value: field };
    shader.uniforms.uFrontierBounds = { value: bounds };
    shader.uniforms.uFrontierPaint = { value: paint };
    shader.vertexShader = 'varying vec2 vFrontierXZ;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvFrontierXZ = position.xz;'
    );
    shader.fragmentShader = (kind === 'iron' ? '#define FORGED_FLOOR\n' : '') + frontierGLSL +
      shader.fragmentShader;
  };
  return surfaceAt;
}

const frontierGLSL = /* glsl */ `
#define FRONTIER_PAINT
uniform sampler2D uFrontierField, uFrontierPaint;
uniform vec4 uFrontierBounds;
varying vec2 vFrontierXZ;
#ifndef FORGED_FLOOR
// Paint three overlapping patches per triangle. Each patch samples the interior of
// the source painting. Adjacent triangles share the same two patches at their edge.
vec3 patchColor(vec2 delta, vec2 cell, vec2 gx, vec2 gy) {
  vec2 seed = fract(cell * mat2(0.753, 0.569, 0.419, 0.817));
  vec2 uv = 0.5 + (seed - 0.5) * 0.22 + 0.38 * delta;
  return textureGrad(uFrontierPaint, uv, gx, gy).rgb;
}
vec3 meadow(vec2 p) {
  vec2 uv = (p + 0.18 * sin(p.yx * 0.62)) / 3.85;
  vec2 f = fract(uv), cell = floor(uv);
  vec2 mid = f.x > f.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec3 w = vec3(1.0 - max(f.x, f.y), abs(f.x - f.y), min(f.x, f.y));
  w = w*w*w*w;
  vec2 gx = dFdx(uv) * 0.38, gy = dFdy(uv) * 0.38;
  vec3 a = patchColor(f, cell, gx, gy);
  vec3 b = patchColor(f - mid, cell + mid, gx, gy);
  vec3 c = patchColor(f - 1.0, cell + 1.0, gx, gy);
  vec3 pigment = (a*w.x + b*w.y + c*w.z) / dot(w, vec3(1.0));
  float wash = sin(p.y * 0.27 - p.x * 0.54) * cos(p.y * 0.62 + p.x * 0.32);
  return pigment * mix(vec3(0.63, 0.95, 1.22), vec3(1.23, 1.36, 0.90), wash * 0.5 + 0.5);
}
#endif
vec3 frontierSurface(vec3 stone) {
  vec2 p = vFrontierXZ;
  vec2 field = texture2D(uFrontierField, (p - uFrontierBounds.xy) * uFrontierBounds.zw).rg;
  float edge = (field.r - 0.502) * 3.54;
#ifdef FORGED_FLOOR
  vec3 iron = texture2D(uFrontierPaint, p * 0.25).rgb * vec3(1.28, 1.35, 1.40);
  vec3 surface = mix(stone, iron, smoothstep(-0.065, 0.065, edge));
  float bevel = abs(edge);
  float aa = max(0.018, fwidth(edge) * 0.5);
  surface *= 0.24 + 0.76 * smoothstep(0.14 - aa, 0.14 + aa, bevel);
  float rail = 1.0 - smoothstep(0.064 - aa, 0.064 + aa, bevel);
  surface = mix(surface, vec3(0.32, 0.17, 0.061) * (0.60 + 3.2 * iron.g), rail);
#else
  vec3 grass = meadow(p);
  float broken = 0.23 * sin(4.8 * p.x + 3.1 * p.y) + 0.17 * sin(7.4 * p.y - p.x * 2.7);
  float cover = smoothstep(-0.48, 0.35, edge + broken + (grass.g - stone.r) * 2.4);
  vec3 surface = mix(stone, grass, cover);
#endif
  return surface * (1.0 - field.g * 0.72);
}
`;
