import * as THREE from 'three';
import type { CutawayUniforms } from '../cutaway';
import { makeRng, rgb, shade, type Rng } from '../hollow/hollowPalette';
import type { CompiledVisualManifest } from '../mapTypes';
import { VisibleBatch } from './visibleBatch';

const basalt = rgb('#28324c'), shale = rgb('#435b7e'), rime = rgb('#ade1f4');
const blueIce = rgb('#318abd'), deepIce = rgb('#20527d'), snow = rgb('#e3f6ff');

// The rock face is on the far side of the sim wall; only the ice lip
// overhangs it. Leave the ground line visible even under a tall outcrop.
export function cavernFace(g: VisibleBatch, rng: Rng, x: number, z: number, nx: number, nz: number) {
  const h = 4.6 + 1.7 * rng();
  const stone = shade(basalt, 0.8 + 0.65 * rng());
  const cx = x + nx * 1.25, cz = z + nz * 1.25;
  // The southern wall faces away from the camera. Show it in section so
  // players can see right down to the foot of the wall in a narrow pocket.
  if (nz > 0) {
    const edge = 1.2 + 0.8 * rng();
    g.prism(cx, -0.1, cz, 1.65, 1.4, edge, 6, stone, shale, rng());
    g.blob(cx, edge, cz, 1.6, 0.45, 1.5, blueIce, rng);
    g.blob(cx, edge+0.24, cz+0.32, 1.7, 0.45, 1.5, snow, rng);
    return;
  }
  g.prism(cx, -0.1, cz, 1.65, 1.72, h, 6, stone, shale, rng());
  for (let i = 0; i < 3; i++) {
    const u = (i - 1) * 0.63;
    const px = x + nx * 0.47 - nz * u, pz = z + nz * 0.47 + nx * u;
    const y = 1.5 + 1.9 * rng();
    g.prism(px, 0, pz, 0.66, 0.45, y, 5, i === 0 ? deepIce : stone, shale, rng());
    g.prism(px, y - 0.1, pz, 0.46, 0, 0.4 + rng(), 5, shale);
    const drop = 0.8 + rng() * 1.8;
    g.prism(px - nx * 0.85, 4.8 - drop, pz - nz * 0.85, 0.01, 0.18 + 0.25*rng(), drop, 5,
      rng() < 0.5 ? blueIce : rime, snow);
  }
  g.blob(cx, 4.94, cz, 2.45, 1.1, 2.45, shade(blueIce, 0.55 + 0.5 * rng()), rng);
  g.blob(cx, 5.65, cz, 2.36, 0.92, 2.36, snow, rng);
}

// A separate overhead shell keeps the rock face cutaway tight around the hero,
// but opens a much wider skylight above the fight. Keep the survey views open.
export function cavernVaults(m: CompiledVisualManifest, solid: THREE.MeshLambertMaterial, cutaway: CutawayUniforms) {
  const rng = makeRng('frostveil:cornice');
  const shell = new VisibleBatch();
  const rooms = new Set(m.rooms.filter(r => r.role === 'tunnel').map(r => r.id));
  for (const room of m.rooms) {
    if (!rooms.has(room.id)) continue;
    for (let x = room.minX; x < room.maxX; x += 4) {
      for (let z = room.minZ; z < room.maxZ; z += 4) {
        const cx = x + Math.min(2, (room.maxX - x) / 2);
        const cz = z + Math.min(2, (room.maxZ - z) / 2);
        shell.blob(cx, 5.3, cz, 4, 1.2, 4, shale, rng);
        shell.blob(cx+0.9*rng()-0.45, 5.9+rng(), cz, 4, 1.1 + rng(), 4, snow, rng);
        shell.finishCluster(cx, cz, 10);
      }
    }
  }
  for (const d of m.doorways) {
    if (rooms.has(d.fromRoom) === rooms.has(d.toRoom)) continue;
    const dx = d.axis === 'z' ? 1 : 0, dz = 1 - dx;
    // Scalloped blue cornice, with longer icicles at the spring of the arch.
    for (let i = 0; i <= d.width * 3; i++) {
      const u = i / 3 - d.width / 2;
      const x = d.x + u * dx, z = d.z + u * dz;
      const y = 4.9 - 1.4 * (2 * u / d.width) ** 2;
      if (i % 3 === 0) shell.blob(x, y + 0.5, z, 1.42, 1, 1.42, blueIce, rng);
      const h = 0.4 + rng() * 1.4;
      shell.prism(x, y - h, z, 0.005, 0.12 + rng() * 0.23, h, 5, rime);
    }
    shell.finishCluster(d.x, d.z, d.width / 2 + 7);
  }
  if (!shell.triangleCount) return null;
  const mat = solid.clone();
  mat.customProgramCacheKey = () => 'frostveil-vault';
  mat.onBeforeCompile = (shader, renderer) => {
    solid.onBeforeCompile(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
      #include <clipping_planes_fragment>
      float aperture = smoothstep(16.0, 17.0, length(vWorldPos.xz - uHeroPos.xz - vec2(0.0, 3.0)));
      if (aperture <= cutawayBayer4x4(gl_FragCoord.xy)) discard;
    `);
  };
  const mesh = new THREE.Mesh(shell.build(), mat);
  mesh.name = 'frostveil_ice_vaults';
  const cull = shell.makeCuller(mesh.geometry);
  return { mesh, update(frustum: THREE.Frustum) {
    mesh.visible = cutaway.uEnabled.value > 0;
    if (mesh.visible) cull(frustum);
  } };
}
