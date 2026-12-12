import * as THREE from 'three';
import type { ArtThemeConfig } from '../artTheme';
import type { CutawayUniforms } from '../cutaway';
import type { DungeonBuildResult } from '../dungeonBuilder';
import { GeoBuilder } from '../hollow/hollowGeo';
import { createHollowMaterials } from '../hollow/hollowMaterials';
import { buildStandingField } from '../hollow/hollowShore';
import { buildInteractables } from '../interactables';
import type { LosOcclusionController } from '../losOcclusion';
import type { CompiledVisualManifest } from '../mapTypes';
import { cavernVaults } from './caverns';
import { buildGrove } from './grove';
import { buildSanctuary } from './sanctuary';
import { snowfall, snowSurface, SNOW_PATTERN } from './snow';
import { VisibleBatch } from './visibleBatch';

export function buildFrostveil(
  m: CompiledVisualManifest,
  cutaway: CutawayUniforms,
  theme: ArtThemeConfig,
  los?: LosOcclusionController
): DungeonBuildResult {
  const group = new THREE.Group();
  group.name = 'frostveil';
  const materials = createHollowMaterials(cutaway, buildStandingField(m), los?.uniforms, m.biome,
    { key: 'frostveil', fragment: SNOW_PATTERN });
  const solid = new VisibleBatch(), glow = new GeoBuilder();
  const grove = buildGrove(m, solid, materials.foliage);
  const cullers = [grove.update];
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  buildSanctuary(m, solid, glow);
  const world: THREE.Mesh[] = [...grove.meshes];
  const vaults = cavernVaults(m, materials.solid, cutaway);
  if (vaults) {
    world.push(vaults.mesh);
    cullers.push(vaults.update);
  }
  const ground = new THREE.Mesh(snowSurface(m), materials.floor);
  ground.receiveShadow = true;
  world.push(ground);
  for (const [builder, material] of [
    [solid, materials.solid], [glow, materials.glow],
  ] as const) {
    if (!builder.triangleCount) continue;
    const mesh = new THREE.Mesh(builder.build(), material);
    if (builder instanceof VisibleBatch) cullers.push(builder.makeCuller(mesh.geometry));
    mesh.castShadow = builder === solid;
    mesh.receiveShadow = builder !== glow;
    world.push(mesh);
  }
  const snow = snowfall(m);
  const props = buildInteractables(m, theme, los?.uniforms);
  group.add(...world, snow.mesh, ...props.meshes);
  const lanterns = m.braziers.map(b => ({ ...b, y: 1 }));
  const triangles = world.reduce((n, mesh) => {
    const vertices = mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count;
    return n + vertices / 3 * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1);
  }, props.triangles);
  return {
    group,
    update(dt, elapsed, seams, chests, hero = m.playerStart, camera) {
      if (camera) {
        frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        for (const cull of cullers) cull(frustum);
      }
      materials.time.value = snow.time.value = elapsed;
      snow.focus.value.set(hero.x, hero.z);
      props.update(dt, elapsed, seams, chests);
    },
    getBrazierPositions: () => lanterns,
    getDrawCallCount: () => world.length + 1 + props.drawCalls,
    getTriangleCount: () => triangles,
    dispose() {
      for (const mesh of world) mesh.geometry.dispose();
      for (const mesh of grove.meshes) mesh.dispose();
      vaults?.mesh.material.dispose();
      snow.mask.dispose();
      snow.mesh.geometry.dispose();
      snow.mesh.material.dispose();
      materials.dispose();
      props.dispose();
    },
  };
}
