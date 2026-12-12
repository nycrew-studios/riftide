import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SimBridge } from '../src/sim/types';
import { getArtTheme } from '../src/world/artTheme';
import { createCutawayUniforms } from '../src/world/cutaway';
import { MapSelection, WorldMapController } from '../src/world/mapSwitcher';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

// Keep the actual map cache, scene replacement, loadLevel boundary and launch ordering.
// Only the renderer assets and network use stand-ins.
vi.mock('../src/world/dungeonBuilder', () => ({
  buildDungeon: () => ({ group: new THREE.Group(), dispose: vi.fn() }),
}));
const buildGlb = vi.hoisted(() => vi.fn());
vi.mock('../src/world/summonersRiftWorld', () => ({ buildSummonersRiftWorld: buildGlb }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function manifest(name: string) {
  return {
    name, wallSegments: [], pillars: [], playerStart: { x: 0, z: 0 },
    glbMapUrl: name === 'summoners_rift' ? 'world.glb' : undefined,
  } as unknown as CompiledVisualManifest;
}

function fixture() {
  const blocked = new Map<string, Promise<void>>();
  const failures = new Set<string>();
  const fetch = vi.fn(async (url: string) => {
    const id = url.split('/').pop()!.split('.')[0];
    if (url.endsWith('.visual.json')) await blocked.get(id);
    return { ok: !failures.has(id), status: 503, json: async () => manifest(id), text: async () => id };
  });
  vi.stubGlobal('fetch', fetch);
  const loadLevel = vi.fn();
  const world = new WorldMapController({
    scene: new THREE.Scene(), sim: { loadLevel } as unknown as SimBridge,
    theme: getArtTheme('chiaroscuro'), cutawayUniforms: createCutawayUniforms(),
    usesModernPolish: false, losShroudHex: '', initialDebugVisible: false,
    defaultMapId: 'citadel_grounds', initialManifest: manifest('citadel_grounds'), initialArenaJson: 'citadel_grounds',
  });
  expect(loadLevel.mock.calls).toEqual([['citadel_grounds']]);
  loadLevel.mockClear();
  const notice = vi.fn();
  const selection = new MapSelection(world, notice);
  const starts: string[] = [];
  const launch = () => starts.push(world.activeMapId);
  return { blocked, failures, fetch, loadLevel, world, notice, selection, starts, launch };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('SPEC-0021 AC-50: local map selection', () => {
  it('shares pending requests and commits only the last map, even in reverse order', async () => {
    const { blocked, fetch, loadLevel, world, selection, starts, launch } = fixture();
    const first = deferred();
    blocked.set('sunken_vault', first.promise);
    const slow = selection.select('sunken_vault');
    expect(selection.select('sunken_vault', launch)).toBe(slow);
    expect(selection.select('sunken_vault', launch)).toBe(slow);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(starts).toEqual([]);
    await selection.select('rupture_camp');
    expect(starts).toEqual(['rupture_camp']);
    first.resolve();
    await slow;
    expect(loadLevel.mock.calls).toEqual([['rupture_camp']]);
    expect(world.defaultMapId).toBe('rupture_camp');
    expect(world.visualManifest.name).toBe('rupture_camp');
    expect(starts).toEqual(['rupture_camp']);
  });

  it('keeps the current scene on failure and requires a new launch after retry', async () => {
    const { failures, world, loadLevel, notice, selection, starts, launch } = fixture();
    const original = world.dungeon;
    failures.add('sunken_vault');
    await selection.select('sunken_vault', launch);
    expect(notice).toHaveBeenLastCalledWith('sunken_vault', 'failed');
    expect(world.dungeon).toBe(original);
    expect(loadLevel).not.toHaveBeenCalled();
    failures.clear();
    await selection.select('sunken_vault');
    expect(starts).toEqual([]);
    void selection.select('sunken_vault', launch);
    expect(starts).toEqual(['sunken_vault']);
    expect(loadLevel).toHaveBeenCalledTimes(1);
  });

  it('allows Dive to retry a refused arena without disposing the previous world', async () => {
    const { world, loadLevel, selection, starts, launch } = fixture();
    const original = world.dungeon;
    loadLevel.mockImplementationOnce(() => { throw new Error('Invalid arena'); });
    await selection.select('sunken_vault', launch);
    expect(original.dispose).not.toHaveBeenCalled();
    expect(starts).toEqual([]);
    await selection.select('sunken_vault', launch);
    expect(starts).toEqual(['sunken_vault']);
    expect(original.dispose).toHaveBeenCalledTimes(1);
  });

  it('discards a pending 3D scene when the player returns to the current map', async () => {
    const { world, loadLevel, selection, starts, launch } = fixture();
    const loading = deferred();
    const ready = deferred();
    const dispose = vi.fn();
    buildGlb.mockImplementationOnce(() => {
      loading.resolve();
      return { group: new THREE.Group(), ready: ready.promise, dispose };
    });
    const slow = selection.select('summoners_rift');
    await loading.promise;
    await selection.select('citadel_grounds', launch);
    ready.resolve();
    await slow;
    expect(world.activeMapId).toBe('citadel_grounds');
    expect(loadLevel).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(starts).toEqual(['citadel_grounds']);
  });

  it('cancels a queued local raid before online entry and ignores the late failure', async () => {
    const { blocked, failures, loadLevel, notice, selection, starts, launch } = fixture();
    const wait = deferred();
    blocked.set('sunken_vault', wait.promise);
    failures.add('sunken_vault');
    const slow = selection.select('sunken_vault', launch);
    selection.cancel();
    wait.resolve();
    await slow;
    expect(notice).toHaveBeenLastCalledWith('citadel_grounds', 'idle');
    expect(starts).toEqual([]);
    expect(loadLevel).not.toHaveBeenCalled();
  });
});
