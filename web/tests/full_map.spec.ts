import { describe, expect, it } from 'vitest';
import { computeMapLayout, mapToWorld, mapToX, mapToY } from '../src/ui/mapLayout';
import { createDefaultSettings, DEFAULT_KEYBINDS, mergeSettings } from '../src/meta/settingsStore';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const manifest = {
  bounds: { minX: -40, maxX: 60, minZ: -20, maxZ: 30 },
  rooms: [],
  wallSegments: [],
  pillars: [],
} as unknown as CompiledVisualManifest;

describe('full tactical map (playtest item 9)', () => {
  it('maps a canvas point back to the world spot it draws', () => {
    const l = computeMapLayout(manifest, 1000, 40);
    for (const [x, z] of [
      [-40, -20],
      [60, 30],
      [12.5, -3.25],
    ]) {
      const w = mapToWorld(l, mapToX(l, x), mapToY(l, z));
      expect(w.x).toBeCloseTo(x, 6);
      expect(w.z).toBeCloseTo(z, 6);
    }
    // The wider span fills the canvas between the pads; the other is centred.
    expect(mapToX(l, -40)).toBeCloseTo(40, 6);
    expect(mapToX(l, 60)).toBeCloseTo(960, 6);
    expect(mapToY(l, -20) + mapToY(l, 30)).toBeCloseTo(1000, 6);
  });

  it('binds the map to M and mute to N, moving a saved mute off M', () => {
    expect(DEFAULT_KEYBINDS.map).toBe('KeyM');
    expect(DEFAULT_KEYBINDS.mute).toBe('KeyN');
    const def = createDefaultSettings();
    const { map: _drop, ...old } = { ...DEFAULT_KEYBINDS, mute: 'KeyM' };
    const migrated = mergeSettings(def, { keybinds: old as typeof DEFAULT_KEYBINDS });
    expect(migrated.keybinds.map).toBe('KeyM');
    expect(migrated.keybinds.mute).toBe('KeyN');
    // A saved set that already names the map keeps the player's own choice.
    const own = mergeSettings(def, { keybinds: { ...DEFAULT_KEYBINDS, map: 'KeyG', mute: 'KeyM' } });
    expect(own.keybinds.map).toBe('KeyG');
    expect(own.keybinds.mute).toBe('KeyM');
  });

  it('has no fog-of-war switch: no key, no Settings value, and a saved one is dropped (SPEC-0003 Q10)', () => {
    // Pablo, 2026-12-12: players cannot turn the shroud off; V is the stranger-revive key (SPEC-0003 Q9).
    expect('fog' in DEFAULT_KEYBINDS).toBe(false);
    expect(Object.entries(DEFAULT_KEYBINDS).filter(([, code]) => code === 'KeyV')).toEqual([['reviveStranger', 'KeyV']]);
    const def = createDefaultSettings();
    expect('fogOfWar' in def.graphics).toBe(false);
    const saved = {
      keybinds: { ...DEFAULT_KEYBINDS, fog: 'KeyV' } as typeof DEFAULT_KEYBINDS,
      graphics: { ...def.graphics, fogOfWar: false } as typeof def.graphics,
    };
    const merged = mergeSettings(def, saved);
    expect('fog' in merged.keybinds).toBe(false);
    expect('fogOfWar' in merged.graphics).toBe(false);
    expect(merged.keybinds.reviveStranger).toBe('KeyV');
  });
});
