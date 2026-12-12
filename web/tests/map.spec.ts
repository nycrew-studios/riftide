import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkMapInvariants, runWasmDashContainmentFuzz } from '../tools/check_map';
import { getMapPolicy, normalizeMapId } from '../src/world/mapSwitcher';
import type { CompiledVisualManifest, MapSource } from '../src/world/mapTypes';
import { compileMap } from '../src/world/mapCompiler';

const WEB_ROOT = path.resolve(__dirname, '..');

it('SPEC-0019 AC-1 · Citadel binds a separate vault cache, West Shrine key and ordinary Bellwarden', () => {
  const source: MapSource = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'maps/citadel_grounds.map.json'), 'utf8'));
  const { arena, visual } = compileMap(source);
  const saved = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'public/maps/citadel_grounds.arena.json'), 'utf8'));
  expect(saved.raid).toEqual(arena.raid);
  expect(arena.raid.chests).toHaveLength(10);
  expect(arena.raid.seams).toHaveLength(3);
  const { places: [cache], sigils: [key] } = arena.raid.objectives!;
  expect(visual.chests[key.chest].label).toBe('West Shrine Coffer');
  expect(visual.chests[cache.chest]).toMatchObject({
    label: 'Bell Cache', table: 'chest_vault', roomId: 1, x: cache.x, z: cache.z,
  });
  expect(arena.spawns[cache.boss_spawn].kind).toBe('bellwarden');
  expect(cache.channel_ticks).toBe(900);
  const original = visual.chests.find(c => c.label === 'Grand Hall Reliquary')!;
  expect(original.table).toBe('chest_rich');
  expect(Math.hypot(original.x - cache.x, original.z - cache.z)).toBeGreaterThan(5);
});

describe('Gates 2 & 3: Dungeon Map Invariants & 200-Dash Containment', () => {
  for (const mapName of [
    'sunken_vault',
    'citadel_grounds',
    'citadel_grounds_2',
    'rupture_camp',
    'rupture_valley',
    'obsidian_citadel',
  ] as const) {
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

describe('Epic 11: Macro Open-Entry Maps (220m+, POIs, SoloStarts, Policies & Staggered Tears)', () => {
  for (const spec of [
    {
      mapName: 'rupture_valley' as const,
      expectedTier: 'frontier',
      verifiedRaiderRequired: false,
      allowBotFill: true,
      minSoloStarts: 24,
    },
    {
      mapName: 'obsidian_citadel' as const,
      expectedTier: 'high_risk',
      verifiedRaiderRequired: true,
      allowBotFill: false,
      minSoloStarts: 12,
    },
  ]) {
    it(`[${spec.mapName}] validates 220m+ footprint, 6-8 named POIs, staggered seams, soloStarts, and map policy`, () => {
      expect(normalizeMapId(spec.mapName)).toBe(spec.mapName);
      const mapSource = JSON.parse(
        fs.readFileSync(path.join(WEB_ROOT, 'maps', `${spec.mapName}.map.json`), 'utf8')
      ) as MapSource;
      const visualJson = JSON.parse(
        fs.readFileSync(path.join(WEB_ROOT, 'public', 'maps', `${spec.mapName}.visual.json`), 'utf8')
      ) as CompiledVisualManifest;

      const width = visualJson.bounds.maxX - visualJson.bounds.minX;
      const height = visualJson.bounds.maxZ - visualJson.bounds.minZ;
      expect(width).toBeGreaterThanOrEqual(220);
      expect(height).toBeGreaterThanOrEqual(220);

      expect(visualJson.pois?.length).toBeGreaterThanOrEqual(6);
      expect(visualJson.pois?.length).toBeLessThanOrEqual(8);
      expect(visualJson.soloStarts?.length).toBeGreaterThanOrEqual(spec.minSoloStarts);

      const seamUnlocks = mapSource.seams.map((s) => s.unlockSec ?? 0);
      expect(Math.max(...seamUnlocks)).toBeGreaterThan(Math.min(...seamUnlocks));

      const policy = getMapPolicy(spec.mapName, visualJson);
      expect(policy.tier).toBe(spec.expectedTier);
      expect(policy.verifiedRaiderRequired).toBe(spec.verifiedRaiderRequired);
      expect(policy.allowBotFill).toBe(spec.allowBotFill);
      expect(policy.openGearEntry).toBe(true);
    });
  }
});
