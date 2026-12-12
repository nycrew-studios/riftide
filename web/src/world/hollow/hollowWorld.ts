import * as THREE from 'three';
import type { SeamInfo } from '../../sim/types';
import type { ArtThemeConfig } from '../artTheme';
import type { CutawayUniforms } from '../cutaway';
import type { ChestVisualState, DungeonBuildResult } from '../dungeonBuilder';
import { buildInteractables } from '../interactables';
import type { LosOcclusionController } from '../losOcclusion';
import type { CompiledVisualManifest } from '../mapTypes';
import { limitParishDraw } from './hollowBands';
import { GeoBuilder } from './hollowGeo';
import { parishChest } from './hollowChest';
import { PavingBuilder } from './hollowPaving';
import { buildHollowGrid, classifyWallRuns, type HollowGrid } from './hollowGrid';
import { createHollowMaterials } from './hollowMaterials';
import { makeRng } from './hollowPalette';
import { buildCampDressing, buildFloorDressing, buildPillarProps, buildWallDressing } from './hollowProps';
import { buildScenery } from './hollowScenery';
import { buildStandingField, createShoreMask } from './hollowShore';
import { buildBridges, buildFloor, buildRim, buildShrineLanterns, buildWalls, shrineSpot } from './hollowTerrain';
import { buildHollowWater } from './hollowWater';

/** Bridge cells receive planks in place of the normal stone paving. */
export function parishSurfaceAt(grid: HollowGrid, x: number, z: number): 'wood' | 'stone' {
  return grid.tag(Math.floor(x / grid.tile), Math.floor(z / grid.tile)) === 'bridge' ? 'wood' : 'stone';
}

/**
 * Builds a map in the "hollow" kit: a walled stone plateau standing in a green lake,
 * in daylight. Collision is exactly the compiled map's; this only decides how it looks.
 */
export function buildHollowWorld(
  manifest: CompiledVisualManifest,
  cutawayUniforms: CutawayUniforms,
  theme: Pick<ArtThemeConfig, 'tearDormant' | 'tearOpen'>,
  los?: LosOcclusionController
): DungeonBuildResult {
  const group = new THREE.Group();
  group.name = `hollow_${manifest.name}`;

  const grid = buildHollowGrid(manifest);
  const runs = classifyWallRuns(manifest, grid);
  const shoreMask = createShoreMask(grid);

  const floor = new PavingBuilder();
  const solid = new GeoBuilder();
  const foliage = new GeoBuilder();
  const glow = new GeoBuilder();
  const terrain = { floor, solid, glow };
  const props = { solid, foliage, glow };

  // One generator per job, so changing how walls are built does not move the moss.
  const seed = (job: string) => makeRng(`${manifest.name}:${job}`);
  buildFloor(manifest, terrain, seed('floor'));
  buildRim(grid, terrain, seed('rim'), shoreMask);
  buildWalls(runs, terrain, seed('walls'));
  buildBridges(manifest, terrain, seed('bridges'));
  buildShrineLanterns(manifest, terrain, seed('lanterns'));
  buildPillarProps(manifest, props, seed('props'));
  buildWallDressing(manifest, runs, props, seed('wall-dressing'));
  buildFloorDressing(manifest, props, seed('floor-dressing'));
  buildCampDressing(manifest, props, seed('camps'));
  buildScenery(manifest, grid, shoreMask, props, seed('scenery'));

  const materials = createHollowMaterials(cutawayUniforms, buildStandingField(manifest), los?.uniforms, { biome: manifest.biome });
  const geometries: THREE.BufferGeometry[] = [];
  let triangles = 0;
  let drawCalls = 0;

  const addMesh = (name: string, builder: GeoBuilder, material: THREE.Material, cast: boolean, receive: boolean): void => {
    if (builder.triangleCount === 0) return;
    const geometry = builder.build();
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    // One mesh per material. Restrict the two large merged meshes each pass.
    if (builder === solid || builder === foliage) limitParishDraw(mesh);
    mesh.frustumCulled = false;
    group.add(mesh);
    triangles += builder.triangleCount;
    drawCalls++;
  };
  addMesh('hollow_floor', floor, materials.floor, false, true);
  addMesh('hollow_solid', solid, materials.solid, true, true);
  addMesh('hollow_foliage', foliage, materials.foliage, true, true);
  addMesh('hollow_glow', glow, materials.glow, false, false);

  const water = buildHollowWater(manifest, shoreMask.build(), materials.los);
  group.add(water.mesh);
  triangles += 2;
  drawCalls++;

  const interactables = buildInteractables(manifest, theme, los?.uniforms, parishChest);
  for (const mesh of interactables.meshes) group.add(mesh);
  drawCalls += interactables.drawCalls;
  triangles += interactables.triangles;

  const lanterns = manifest.braziers.map((b) => ({ ...shrineSpot(manifest, b.x, b.z), y: 0.9, roomId: b.roomId }));

  return {
    group,
    surfaceAt: (x, z) => parishSurfaceAt(grid, x, z),
    update(
      dt: number,
      elapsed: number,
      seams?: readonly SeamInfo[],
      chestStates?: readonly ChestVisualState[]
    ): void {
      materials.time.value = elapsed;
      water.update(elapsed);
      interactables.update(dt, elapsed, seams, chestStates);
    },
    getBrazierPositions: () => lanterns,
    getDrawCallCount: () => drawCalls,
    getTriangleCount: () => Math.round(triangles),
    dispose(): void {
      for (const g of geometries) g.dispose();
      materials.dispose();
      water.dispose();
      interactables.dispose();
    },
  };
}
