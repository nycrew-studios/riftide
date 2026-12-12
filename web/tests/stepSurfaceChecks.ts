import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { addFrontierSurface, frontierKind } from '../src/world/frontierTerrain';
import { buildHollowGrid } from '../src/world/hollow/hollowGrid';
import { parishSurfaceAt } from '../src/world/hollow/hollowWorld';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const manifest = (name: string): CompiledVisualManifest =>
  JSON.parse(readFileSync(new URL('../public/maps/' + name + '.visual.json', import.meta.url), 'utf8'));

describe('SPEC-0021 AC-83 · footstep surfaces', () => {
  it.each(['rupture_valley', 'rupture_reaches', 'obsidian_citadel'])(
    'samples the shared paint field in %s', name => {
      const mat = new THREE.MeshStandardMaterial();
      const paint = new THREE.Texture();
      const textures: THREE.Texture[] = [];
      try {
        const sample = addFrontierSurface(mat, manifest(name), frontierKind(name)!, paint, textures);
        expect(textures).toHaveLength(1);
        expect(sample(1, 1)).toBe('stone');
        if (name === 'obsidian_citadel') {
          // The Pinnacle ring and the eastern edge of the North Garrison runner.
          expect(sample(9, 1)).toBe('iron');
          expect(sample(-45.1, -107)).toBe('iron');
          expect(sample(-44.9, -107)).toBe('stone');
        } else {
          expect(sample(41, -41)).toBe('meadow');
        }
        expect(sample(-300, -300)).toBe('stone');
      } finally {
        textures.forEach(t => t.dispose());
        paint.dispose();
        mat.dispose();
      }
    }
  );

  it('changes at both north-south and east-west Parish bridge entrances', () => {
    const grid = buildHollowGrid(manifest('citadel_grounds_2'));
    expect(parishSurfaceAt(grid, 0, 13.9)).toBe('stone');
    expect(parishSurfaceAt(grid, 0, 14.1)).toBe('wood');
    expect(parishSurfaceAt(grid, 23, 9)).toBe('wood');
    expect(parishSurfaceAt(grid, -14.1, 9)).toBe('wood');
    expect(parishSurfaceAt(grid, -13.9, 9)).toBe('stone');
  });
});
