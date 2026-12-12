import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildBotSpawns } from '../src/sim/botRoster';
import type { BotSpawnSpec } from '../src/sim/types';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

// Issue #66: the selected squad size (Solos 1, Trios 3) must set every bot squad on every map.
// The hero is team 1 and is not in the spec list, so team 1 holds only the squadmates.

const WEB_ROOT = path.resolve(__dirname, '..');

/** The three maps named in issue #66. Authored squadStarts (Citadel, Valley) or squadLandings (Parish). */
const MAPS = [
  { id: 'citadel_grounds', label: 'Citadel Grounds' },
  { id: 'rupture_valley', label: 'Rupture Valley' },
  { id: 'citadel_grounds_2', label: 'The Drowned Parish' },
] as const;

function loadManifest(mapId: string): CompiledVisualManifest {
  const file = path.join(WEB_ROOT, 'public', 'maps', `${mapId}.visual.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as CompiledVisualManifest;
}

function teamSizes(specs: BotSpawnSpec[]): Array<[number, number]> {
  const counts = new Map<number, number>();
  for (const s of specs) counts.set(s.team, (counts.get(s.team) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => a[0] - b[0]);
}

function minPairDistance(specs: BotSpawnSpec[]): number {
  let min = Infinity;
  for (let i = 0; i < specs.length; i++) {
    for (let j = i + 1; j < specs.length; j++) {
      const d = Math.hypot(specs[i].x - specs[j].x, specs[i].z - specs[j].z);
      if (d < min) min = d;
    }
  }
  return min;
}

const TRIOS_9 = { allyCount: 2, rivalCount: 9, difficulty: 'normal' as const };
const TRIOS_12 = { allyCount: 2, rivalCount: 12, difficulty: 'normal' as const };
const SOLOS_12 = { allyCount: 0, rivalCount: 12, difficulty: 'normal' as const };

describe('Issue #66: bot squads use the selected squad size on every map', () => {
  for (const map of MAPS) {
    const manifest = loadManifest(map.id);

    it(`[${map.label}] Trios with 9 rivals makes 4 trios (team 1 has 2 squadmates)`, () => {
      const specs = buildBotSpawns(manifest, TRIOS_9, 1337);
      expect(specs).toHaveLength(11);
      expect(teamSizes(specs)).toEqual([
        [1, 2],
        [2, 3],
        [3, 3],
        [4, 3],
      ]);
    });

    it(`[${map.label}] Trios with 12 rivals makes 5 trios with 15 players`, () => {
      const specs = buildBotSpawns(manifest, TRIOS_12, 1337);
      expect(specs).toHaveLength(14);
      expect(teamSizes(specs)).toEqual([
        [1, 2],
        [2, 3],
        [3, 3],
        [4, 3],
        [5, 3],
      ]);
    });

    it(`[${map.label}] Trios spawns keep clearance and are deterministic`, () => {
      const first = buildBotSpawns(manifest, TRIOS_12, 1337);
      const second = buildBotSpawns(manifest, TRIOS_12, 1337);
      expect(second).toEqual(first);
      expect(minPairDistance(first)).toBeGreaterThanOrEqual(0.9);
    });
  }

  it('[Citadel Grounds] Solos with 12 rivals makes 12 independent teams', () => {
    const specs = buildBotSpawns(loadManifest('citadel_grounds'), SOLOS_12, 1337);
    expect(specs).toHaveLength(12);
    expect(teamSizes(specs)).toEqual(Array.from({ length: 12 }, (_, i) => [i + 2, 1]));
    expect(minPairDistance(specs)).toBeGreaterThanOrEqual(0.9);
  });

  it('[Rupture Valley] Solos with 12 rivals makes 12 independent teams', () => {
    const specs = buildBotSpawns(loadManifest('rupture_valley'), SOLOS_12, 1337);
    expect(specs).toHaveLength(12);
    expect(teamSizes(specs)).toEqual(Array.from({ length: 12 }, (_, i) => [i + 2, 1]));
    expect(minPairDistance(specs)).toBeGreaterThanOrEqual(0.9);
  });

  it('[The Drowned Parish] Solos stops at the 4 authored landings (decision: keep the cap, issue #66)', () => {
    // Five landings hold one hero squad and four rival squads. Extra solos are left out, not stacked.
    const specs = buildBotSpawns(loadManifest('citadel_grounds_2'), SOLOS_12, 1337);
    expect(teamSizes(specs)).toEqual([
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
    ]);
  });
});
