// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { TacticalMinimap } from '../src/ui/minimap';
import { FullTacticalMap } from '../src/ui/fullMap';
import { SquadPingSender } from '../src/ui/squadSignals';
import { portalChargeLabel } from '../src/ui/hud/feed';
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
  it('SPEC-0027 AC-1 keeps the Help delay after 16 newer pings displace the marker', () => {
    const map = new TacticalMinimap(document.createElement('div'), manifest, false);
    const send = vi.fn(() => true);
    const sender = new SquadPingSender(send);
    expect(sender.submitHelp(2, 3, true, 0)).toBe('sent');
    map.addPing(2, 3, 'help');
    for (let i = 0; i < 16; i++) map.addPing(i, 0, 'team');
    expect(map.getPings().some(p => p.kind === 'help')).toBe(false);
    expect(sender.submitHelp(2, 3, true, 3999)).toBe('repeat');
    expect(sender.submitHelp(2, 3, true, 4000)).toBe('sent');
    sender.reset();
    expect(sender.submitHelp(2, 3, false, 4001)).toBe('sent');
    expect(sender.submitHelp(2, 3, false, 4002)).toBe('repeat');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('SPEC-0027 AC-2/3 clears markers on both maps after 4 s and on map change', () => {
    const root = document.createElement('div');
    const mini = new TacticalMinimap(root, manifest, true);
    const full = new FullTacticalMap(root, () => {});
    full.setManifest(manifest);
    full.setOpen(true);
    const state = { hero: null, heroTeam: 1, aimYaw: 0, players: [], spectateActorId: null };
    const draw = (dt: number, visible = true) => {
      mini.update(dt, 0, { ...state, visible });
      full.update(dt, 0, { ...state, pings: mini.getPings() });
    };
    mini.addPing(1, 2, 'help');
    draw(3.75);
    expect(root.querySelector('[data-squad-ping="help"]')).toBeTruthy();
    expect(full.element.querySelectorAll('circle')).toHaveLength(2);
    draw(0.25, false);
    draw(0);
    expect(root.querySelectorAll('circle')).toHaveLength(0);
    mini.addPing(3, 4, 'team');
    draw(0.1);
    expect(root.querySelectorAll('circle').length).toBeGreaterThan(0);
    mini.clearPings();
    full.setManifest({ ...manifest });
    expect(root.querySelectorAll('circle')).toHaveLength(0);
  });

  it('reports the actual portal charge duration without assuming the baseline (#74)', () => {
    expect(portalChargeLabel(3600)).toBe(' · 60s');
    expect(portalChargeLabel(2100)).toBe(' · 35s');
    expect(portalChargeLabel(61)).toBe(' · 2s');
    expect(portalChargeLabel(0)).toBe('');
    expect(portalChargeLabel()).toBe('');
  });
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
    expect(DEFAULT_KEYBINDS.reviveStranger).toBe('KeyV');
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
