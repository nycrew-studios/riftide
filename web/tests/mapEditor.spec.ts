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

describe('2D/3D Map Generator & Semantic Zone Pipeline', () => {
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
