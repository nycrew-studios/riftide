import { describe, expect, it } from 'vitest';
import { compileMap } from '../src/world/mapCompiler';
import { checkMapInvariants } from '../tools/check_map';
import { ZONE_PALETTE } from '../src/world/mapZones';
import {
  autoConnectDoorways,
  createRoomWithZone,
  createStarterMap,
  reindexRoomsAndRefs,
} from '../src/editor/editorState';
import { validateMapLive } from '../src/editor/mapValidator';
import { createFrostveil } from '../src/editor/frostveil';

describe('SPEC-0034 AC-1 · Map Studio reliquary roles', () => {
  function assignedMap() {
    const map = createStarterMap('reliquary');
    map.chests[0].reliquaryRole = 'sigil';
    map.chests[2].reliquaryRole = 'cache';
    map.chests[2].channelTicks = 900;
    map.spawns.find(s => s.kind === 'bellwarden')!.reliquaryBoss = true;
    return map;
  }

  it('resolves bindings after both lists change order and labels change', () => {
    const map = assignedMap();
    map.chests.reverse();
    map.spawns.reverse();
    map.chests.forEach(c => { c.label = 'Same label'; });
    const { arena } = compileMap(map);
    const cache = map.chests.find(c => c.reliquaryRole === 'cache')!;
    expect(arena.raid.objectives).toEqual({
      sigils: [{ chest: map.chests.findIndex(c => c.reliquaryRole === 'sigil'), item: 'bell_sigil_castle' }],
      places: [{
        kind: 'reliquary', chest: map.chests.indexOf(cache), x: cache.x, z: cache.z,
        boss_spawn: map.spawns.findIndex(s => s.kind === 'bellwarden'), channel_ticks: 900,
      }],
    });
  });

  it('rejects duplicate roles, a missing source, a wrong boss and an invalid duration', () => {
    const map = assignedMap();
    map.chests[1].reliquaryRole = 'sigil';
    expect(validateMapLive(map).ok).toBe(false);
    delete map.chests[1].reliquaryRole;
    delete map.chests[0].reliquaryRole;
    expect(() => compileMap(map)).toThrow(/exactly one sigil/);
    map.chests[0].reliquaryRole = 'sigil';
    const boss = map.spawns.find(s => s.reliquaryBoss)!;
    boss.kind = 'grunt';
    expect(() => compileMap(map)).toThrow(/Bellwarden/);
    boss.kind = 'bellwarden';
    map.chests[2].channelTicks = 0;
    expect(() => compileMap(map)).toThrow(/duration/);
  });

  it('leaves maps without assigned roles free of objective data', () => {
    expect(compileMap(createStarterMap('ordinary')).arena.raid.objectives).toBeUndefined();
  });
});

describe('2D/3D Map Generator & Semantic Zone Pipeline', () => {
  it('generates a macro forest with connected, concealed passages and no arbitrary dividers', () => {
    const source = createFrostveil('forest_test');
    const { stats, issues, compiled } = validateMapLive(source);
    expect(issues).toEqual([]);
    expect(stats.reachablePct).toBe(100);
    expect(stats.minDoorwayClearanceM).toBeGreaterThanOrEqual(5);
    const { arena, visual } = compiled!;
    expect(visual.visualKit).toBe('frostveil');
    expect(visual.frozenRiver).toEqual(source.frozenRiver);
    expect(visual.floorTiles.length * source.tileSize ** 2).toBe(8576 * 5);
    expect(new Set(visual.pois?.map(p => p.name)).size).toBe(8);
    expect(visual.soloStarts).toHaveLength(12);
    expect(arena.spawns.length).toBeGreaterThanOrEqual(78);
    expect(arena.spawns.length + 32).toBeLessThanOrEqual(128);
    expect(arena.raid.chests.length).toBeLessThanOrEqual(32);
    for (const name of ['Foxfire Delve', 'Starfall Grotto', 'Twin Fangs']) {
      const ids = new Set(visual.rooms.filter(r => r.name === name && r.role === 'tunnel').map(r => r.id));
      const mouths = visual.doorways.filter(d => ids.has(d.fromRoom) !== ids.has(d.toRoom));
      expect(mouths.length, name).toBeGreaterThanOrEqual(2);
      expect(visual.chests.some(c => ids.has(c.roomId) && c.rarity === 'rare'), name).toBe(true);
    }
    expect(checkMapInvariants(source, arena, visual).errors).toEqual([]);
    const cells = new Set(visual.floorTiles.map(t => `${t.x},${t.z}`));
    for (const { ax, az, bx, bz } of visual.wallSegments) {
      const dx = ax === bx ? 0 : 1, dz = az === bz ? 0 : 1;
      for (let i = 1; i < Math.hypot(bx - ax, bz - az); i += 2) {
        const x = ax + i * dx, z = az + i * dz;
        expect(cells.has(`${x - dz},${z - dx}`)).not.toBe(cells.has(`${x + dz},${z + dx}`));
      }
    }
  });

  it('still detects a sealed cave on grids above 250,000 half-metre cells', () => {
    const map = createFrostveil();
    const tunnels = new Set(map.rooms.filter(r => r.name === 'Foxfire Delve').map(r => r.id));
    map.doorways = map.doorways.filter(d => tunnels.has(d.fromRoom) === tunnels.has(d.toRoom));
    const { stats, issues } = validateMapLive(map);
    expect(stats.reachablePct).toBeLessThan(100);
    expect(issues.some(i => i.message.includes('unreachable'))).toBe(true);
  });

  it('generates a 6-zone starter map that passes all compileMap + checkMapInvariants gates', () => {
    const map = createStarterMap('starter_test');
    const { arena, visual } = compileMap(map);

    // Every room and floor tile carries canonical semantic zoneType + zoneColor
    expect(visual.rooms.length).toBe(6);
    for (const r of visual.rooms) {
      expect(r.zoneType).toBeDefined();
      expect(r.zoneColor).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(visual.rooms.map((r) => r.zoneType)).toEqual([
      'start',
      'corridor',
      'combat',
      'open_space',
      'loot_side',
      'boss_exit',
    ]);
    expect(visual.rooms[2].zoneColor).toBe(ZONE_PALETTE.combat.color);
    expect(visual.rooms[3].zoneColor).toBe(ZONE_PALETTE.open_space.color);
    expect(visual.rooms[1].zoneColor).toBe(ZONE_PALETTE.corridor.color);

    // Passes full deterministic invariant suite (doorways, pillars, BFS reachability, 3 seams)
    const inv = checkMapInvariants(map, arena, visual);
    expect(inv.errors).toEqual([]);
    expect(inv.ok).toBe(true);

    // Also passes fast browser-side live validator
    const live = validateMapLive(map);
    expect(live.ok).toBe(true);
    expect(live.issues).toEqual([]);
  });

  it('autoConnectDoorways connects newly added rooms and reindexRoomsAndRefs preserves dense IDs', () => {
    const map = createStarterMap('edit_test');
    // Add an extra open space wing adjacent to Room 0 (gx:-4..4, gz:8..14)
    const newRoom = createRoomWithZone(map.rooms.length, 4, 8, 6, 6, 'open_space');
    map.rooms.push(newRoom);
    const added = autoConnectDoorways(map, 3);
    expect(added).toBe(1);

    // Delete middle room #4 and confirm IDs stay dense 0..N-1
    const deletedId = map.rooms[4].id;
    map.rooms.splice(4, 1);
    reindexRoomsAndRefs(map, deletedId);
    expect(map.rooms.map((r) => r.id)).toEqual(map.rooms.map((_, i) => i));
    expect(() => compileMap(map)).not.toThrow();
  });

  it('validateMapLive catches disconnected rooms and missing seams', () => {
    const map = createStarterMap('broken_test');
    map.doorways = [];
    map.seams.pop();
    const res = validateMapLive(map);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes('exactly 3 extraction seams'))).toBe(true);
    expect(res.issues.some((i) => i.message.includes('disconnected'))).toBe(true);
  });
});
