import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkMapInvariants, runWasmDashContainmentFuzz } from '../tools/check_map';
import type { CompiledVisualManifest, MapSource } from '../src/world/mapTypes';

const WEB_ROOT = path.resolve(__dirname, '..');

describe('Gates 2 & 3: Dungeon Map Invariants & 200-Dash Containment', () => {
  for (const mapName of ['sunken_vault', 'citadel_grounds', 'citadel_grounds_2', 'rupture_camp'] as const) {
    it(`[${mapName}] passes visual-collision parity (<= 0.01m), doorway clearance (>= 2.4x), and inflated BFS reachability`, () => {
      const mapSource = JSON.parse(
        fs.readFileSync(path.join(WEB_ROOT, 'maps', `${mapName}.map.json`), 'utf8')
      ) as MapSource;
      const arenaJson = JSON.parse(
        fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${mapName}.arena.json`), 'utf8')
      );
      const visualJson = JSON.parse(
        fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${mapName}.visual.json`), 'utf8')
      ) as CompiledVisualManifest;

      const result = checkMapInvariants(mapSource, arenaJson, visualJson);
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.stats.maxVisualCollisionDriftM).toBeLessThanOrEqual(0.01);
      expect(result.stats.minDoorwayClearanceM).toBeGreaterThanOrEqual(result.stats.requiredHurtDoorwayM);
      expect(result.stats.reachableSpawns).toBe(arenaJson.spawns.length);
      expect(result.stats.reachableChests).toBe(arenaJson.raid.chests.length);
      expect(result.stats.reachableSeams).toBe(arenaJson.raid.seams.length);
      expect(result.stats.squadCount).toBe(5);
      expect(result.stats.totalSquadSeats).toBe(20);
      expect(result.stats.reachableSquadSeats).toBe(20);
      expect(result.stats.minInterSquadDistM).toBeGreaterThanOrEqual(14.0);
      expect(result.stats.spawnToSpawnLosPairs).toBe(0);
      expect(result.stats.minSeamSeparationM).toBeGreaterThanOrEqual(20.0);
    });

    it(`[${mapName}] passes 200-dash containment fuzz test in combat_core.wasm without escaping walls or penetrating pillars`, async () => {
      const posesBundle = fs.readFileSync(path.join(WEB_ROOT, 'public', 'poses-bundle.json'), 'utf8');
      const arenaJsonText = fs.readFileSync(
        path.join(WEB_ROOT, 'public', 'maps', `${mapName}.arena.json`),
        'utf8'
      );
      const visualJson = JSON.parse(
        fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${mapName}.visual.json`), 'utf8')
      ) as CompiledVisualManifest;

      const fuzz = await runWasmDashContainmentFuzz(visualJson, arenaJsonText, posesBundle, 200);
      expect(fuzz.errors).toEqual([]);
      expect(fuzz.ok).toBe(true);
      expect(fuzz.dashesRun).toBe(200);
      expect(fuzz.escapedCount).toBe(0);
      expect(fuzz.maxPillarOverlapM).toBeLessThanOrEqual(0.05);
    });
  }
});
