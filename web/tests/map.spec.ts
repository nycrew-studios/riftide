import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkMapInvariants, runWasmDashContainmentFuzz } from '../tools/check_map';
import { getMapPolicy, normalizeMapId } from '../src/world/mapSwitcher';
import { createWasmSimBridge } from '../src/sim/wasmBridge';
import type { CompiledVisualManifest, MapSource } from '../src/world/mapTypes';
import { compileMap } from '../src/world/mapCompiler';

const WEB_ROOT = path.resolve(__dirname, '..');

it('SPEC-0034 AC-1 · Citadel binds a separate vault cache, West Shrine key and ordinary Bellwarden', () => {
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
  it('Frostveil cave caches break sight in combat_core while the nave remains open', async () => {
    const sim = await createWasmSimBridge({ nodeMode: true });
    sim.init(fs.readFileSync(path.join(WEB_ROOT, 'public/poses-bundle.json'), 'utf8'));
    sim.loadLevel(fs.readFileSync(path.join(WEB_ROOT, 'public/maps/frostveil.arena.json'), 'utf8'));
    sim.startRaid('player', 6001, []);
    expect(sim.lineClear(-78, 1, -41, -62, 1, -43, 0.05)).toBe(false);
    expect(sim.lineClear(79, 1, -19, 55, 1, -10, 0.05)).toBe(false);
    expect(sim.lineClear(58, 1, 14, 71, 1, 0, 0.05)).toBe(false);
    expect(sim.lineClear(70, 1, 0, 70, 1, -6, 0.05)).toBe(true);
  });

  for (const mapName of [
    'sunken_vault',
    'citadel_grounds',
    'citadel_grounds_2',
    'frostveil',
    'rupture_camp',
    'sunken_bazaar', 'frostfall_crossing', 'ironworks',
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

describe('SPEC-0020 AC-1: Frontier routes', () => {
  for (const id of ['sunken_bazaar', 'frostfall_crossing', 'ironworks']) {
    it(`[${id}] has a central vault and no dead-end passages`, () => {
      const map: MapSource = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'maps', id + '.map.json'), 'utf8'));
      expect(map.soloStarts).toHaveLength(12);
      expect(map.pois?.filter(p => p.category === 'boss_sanctum')).toHaveLength(1);
      const boss = map.spawns.find(s => s.isKeeper);
      expect(boss?.kind).toBe('bellwarden');
      expect(map.chests.some(c => c.rarity === 'vault' && c.roomId === boss?.roomId)).toBe(true);
      for (const room of map.rooms.filter(r => r.role === 'tunnel')) {
        const doors = map.doorways.filter(d => d.fromRoom === room.id || d.toRoom === room.id);
        expect(doors.length, room.name).toBeGreaterThanOrEqual(2);
      }
    });
  }
});

describe('SPEC-0020 AC-5: Distinct Frontier routes', () => {
  function layout(id: string) {
    const map: MapSource = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, 'maps', id + '.map.json'), 'utf8'));
    const room = (name: string) => {
      const found = map.rooms.find(r => r.name === name);
      if (!found) throw new Error('Missing landmark ' + name);
      return found;
    };
    const neighbors = (id: number) => map.doorways
      .filter(d => d.fromRoom === id || d.toRoom === id)
      .map(d => d.fromRoom === id ? d.toRoom : d.fromRoom);
    const route = (...names: string[]) => {
      for (let i = 1; i < names.length; i++) {
        expect(neighbors(room(names[i - 1]).id), names[i]).toContain(room(names[i]).id);
      }
    };
    return { map, room, neighbors, route };
  }

  it('gives each market two approaches and separates the long road from the short arcade', () => {
    const { room, route, map } = layout('sunken_bazaar');
    route('Brass Doors', 'East Bend', 'Long Road', 'Saffron Court');
    route('Market Rise', 'Well of Coins', 'Short Arcade', 'Blue Steps', 'Dyers Balcony', 'Saffron Court');
    route('Indigo Hall', 'Upper Passage', 'Spice Cellar', 'West Tunnel', 'Salt Market');
    route('Spice Cellar', 'Lower Passage', 'Well of Coins', 'Copper Gate', 'Caravan Exchange', 'Salt Market');
    expect(room('Long Road').gd).toBeGreaterThanOrEqual(room('Long Road').gw * 4);
    for (const name of ['Salt Market', 'Saffron Court']) {
      expect(map.seams.some(s => s.roomId === room(name).id && s.tier === 'early')).toBe(true);
    }
  });

  it('keeps every crossing on one continuous bridge between the keeps', () => {
    const { room, route, map, neighbors } = layout('frostfall_crossing');
    const deck = ['South Watchtower', 'South Frostspan', 'North Watchtower', 'North Frostspan'];
    for (const name of deck) {
      const r = room(name);
      expect(r.gx * 2 + r.gw).toBe(0);
      expect(r.gw * map.tileSize).toBe(24);
      expect(neighbors(r.id)).toHaveLength(2);
      for (const d of map.doorways.filter(d => d.fromRoom === r.id || d.toRoom === r.id)) {
        expect(d.gw).toBe(r.gw);
      }
    }
    for (const side of ['North', 'South']) {
      route(side + ' Ice Gate', side + ' Crown Bastion', side + ' Frostspan', side + ' Watchtower', 'Crown of Winter');
    }
    const blocked = room('Crown of Winter').id;
    const reachable = new Set([room('North Ice Gate').id]);
    for (const id of reachable) for (const next of neighbors(id)) if (next !== blocked) reachable.add(next);
    expect(reachable.has(room('South Ice Gate').id)).toBe(false);
    expect(map.soloStarts?.filter(p => reachable.has(p.roomId!))).toHaveLength(6);
  });

  it('connects the four silos in one hall to the office, boiler, turbine and service routes', () => {
    const { room, map, route } = layout('ironworks');
    const hall = room('The Crucible');
    expect(map.pillars.filter(p => p.roomId === hall.id && p.kind === 'fountain')).toHaveLength(4);
    expect(hall.gw * hall.gd).toBeGreaterThan(2 * Math.max(...map.rooms.filter(r => r !== hall).map(r => r.gw * r.gd)));
    route('Foreman Office', 'Machine Gallery', hall.name, 'Service Duct', 'Slag Bend', 'Turbine Hall');
    route('Boiler Room', hall.name, 'Turbine Hall', 'Freight Gate');
    route('Valve Alley', 'Boiler Room', 'West Loading Gate');
  });
});
