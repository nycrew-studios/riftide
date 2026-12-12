import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import type { InstancedMesh, Mesh, Scene } from 'three';
import type { CompiledVisualManifest } from '../../src/world/mapTypes';

type YardWindow = typeof window & { yardScenes: Scene[] };

/** Observe the rendered geometry through Three's existing scene events. */
export async function observeYard(page: Page) {
  await page.addInitScript(() => {
    const scenes: Scene[] = [];
    const events = new EventTarget();
    events.addEventListener('observe', event => {
      const object = (event as CustomEvent).detail;
      if (object.isScene) scenes.push(object);
    });
    Object.assign(window, { __THREE_DEVTOOLS__: events, yardScenes: scenes });
  });
}

/** SPEC-0021 AC-17. Check the live batch against the authored collision cylinders. */
export async function expectRuptureYard(page: Page) {
  const file = new URL('../../public/maps/rupture_camp.visual.json', import.meta.url);
  const map: CompiledVisualManifest = JSON.parse(readFileSync(file, 'utf8'));
  const start = map.rooms.find(room => room.role === 'start')!.id;
  const yard = map.pillars.filter(p => p.roomId === start);
  const sanctum = map.pillars.filter(p => p.roomId !== start);
  expect(yard).toHaveLength(7);
  expect(sanctum).toHaveLength(2);

  const result = await page.evaluate(pillars => {
    const dungeon = (window as YardWindow).yardScenes
      .map(scene => scene.getObjectByName('dungeon_rupture_camp')).find(Boolean)!;
    const rocks = dungeon.getObjectByName('rupture_grounds_boulders') as Mesh;
    const pos = rocks.geometry.getAttribute('position');
    const sizes = pillars.map(() => ({ height: 0, radius: 0 }));
    for (let i = 0; i < pos.count; i++) {
      const index = pillars.findIndex(p => Math.hypot(pos.getX(i) - p.x, pos.getZ(i) - p.z) <= p.radius + 1e-5);
      if (index === -1) throw new Error('Boulder vertex outside yard cover');
      const size = sizes[index], p = pillars[index];
      size.height = Math.max(size.height, pos.getY(i));
      if (pos.getY(i) === 0) size.radius = Math.max(size.radius, Math.hypot(pos.getX(i) - p.x, pos.getZ(i) - p.z));
    }
    const centres = (name: string) => {
      const mesh = dungeon.getObjectByName(name) as InstancedMesh;
      return Array.from({ length: mesh.count }, (_, i) => {
        const m = mesh.instanceMatrix.array;
        return [m[i * 16 + 12], m[i * 16 + 14]];
      });
    };
    return { sizes, columns: centres('dungeon_pillars'), collars: centres('dungeon_pillar_runes') };
  }, yard);
  yard.forEach((p, i) => {
    expect(result.sizes[i].height).toBeCloseTo(p.height, 5);
    expect(result.sizes[i].radius).toBeCloseTo(p.radius, 5);
  });
  const centres = sanctum.map(p => [p.x, p.z]);
  expect(result.columns).toEqual(centres);
  expect(result.collars).toEqual(centres);
}
