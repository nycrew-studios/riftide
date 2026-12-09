import * as THREE from 'three';
import type { SimBridge } from '../sim/types';
import type { ArtThemeConfig } from './artTheme';
import type { CutawayUniforms } from './cutaway';
import { buildDungeon, type DungeonBuildResult } from './dungeonBuilder';
import { buildSummonersRiftWorld } from './summonersRiftWorld';
import type { FogOfWarController } from './fogOfWar';
import { createLosOcclusion, type LosOcclusionController } from './losOcclusion';
import type { CompiledVisualManifest } from './mapTypes';
import { createDebugOverlay, type DebugColliderOverlay } from '../ui/debugOverlay';
import type { TacticalMinimap } from '../ui/minimap';

export type MapId = 'summoners_rift' | 'citadel_grounds' | 'sunken_vault' | 'rupture_camp' | (string & {});

export function normalizeMapId(raw?: string | null): MapId {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'sunken_vault' || s.includes('sunken_vault')) return 'sunken_vault';
  if (s === 'rupture_camp' || s.includes('rupture_camp')) return 'rupture_camp';
  if (s === 'citadel_grounds') return 'citadel_grounds';
  if (s === 'summoners_rift' || s.includes('summoners_rift')) return 'summoners_rift';
  if (s && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s)) return s;
  return 'summoners_rift';
}

export function getMapTitle(mapId: MapId): string {
  if (mapId === 'sunken_vault') return 'THE SUNKEN VAULT';
  if (mapId === 'rupture_camp') return 'THE RUPTURE CAMP';
  if (mapId === 'citadel_grounds') return 'CITADEL GROUNDS';
  if (mapId === 'summoners_rift') return "SUMMONER'S RIFT";
  return mapId.replace(/[_-]+/g, ' ').toUpperCase();
}

interface CachedMapAssets {
  visualManifest: CompiledVisualManifest;
  arenaJson?: string;
}

export interface WorldMapControllerOptions {
  scene: THREE.Scene;
  sim: SimBridge;
  theme: ArtThemeConfig;
  cutawayUniforms: CutawayUniforms;
  usesModernPolish: boolean;
  losShroudHex: string;
  initialDebugVisible: boolean;
  defaultMapId: MapId;
  initialManifest: CompiledVisualManifest;
  initialArenaJson: string;
}

/**
 * Owns the active 3D dungeon / GLB map, LOS occlusion mask, and collider debug overlay,
 * and cleanly disposes & rebuilds them when switching maps (e.g. online squad floor selection).
 */
export class WorldMapController {
  /** The map local raids start on (and return to); the last map the player picked. */
  defaultMapId: MapId;
  activeMapId: MapId;
  activeMapTitle: string;
  visualManifest: CompiledVisualManifest;
  dungeon: DungeonBuildResult;
  losOcclusion: LosOcclusionController | undefined;
  debugOverlay: DebugColliderOverlay;
  ready: Promise<void>;

  private readonly scene: THREE.Scene;
  private readonly sim: SimBridge;
  private readonly theme: ArtThemeConfig;
  private readonly cutawayUniforms: CutawayUniforms;
  private readonly usesModernPolish: boolean;
  private readonly losShroudHex: string;
  private readonly cache = new Map<MapId, CachedMapAssets>();
  private minimap: TacticalMinimap | null = null;
  private fog: FogOfWarController | null = null;

  constructor(opts: WorldMapControllerOptions) {
    this.scene = opts.scene;
    this.sim = opts.sim;
    this.theme = opts.theme;
    this.cutawayUniforms = opts.cutawayUniforms;
    this.usesModernPolish = opts.usesModernPolish;
    this.losShroudHex = opts.losShroudHex;
    this.defaultMapId = opts.defaultMapId;
    this.activeMapId = opts.defaultMapId;
    this.activeMapTitle = getMapTitle(opts.defaultMapId);
    this.visualManifest = opts.initialManifest;

    this.cache.set(opts.defaultMapId, {
      visualManifest: opts.initialManifest,
      arenaJson: opts.initialArenaJson,
    });

    const isGlbMap = Boolean(opts.initialManifest.glbMapUrl);
    this.losOcclusion =
      this.usesModernPolish && !isGlbMap
        ? createLosOcclusion(
            opts.initialManifest.wallSegments,
            opts.initialManifest.bounds,
            true,
            this.losShroudHex,
            opts.initialManifest.pillars
          )
        : undefined;
    this.losOcclusion?.update(
      opts.initialManifest.playerStart.x,
      opts.initialManifest.playerStart.z,
      true
    );

    if (isGlbMap) {
      const srWorld = buildSummonersRiftWorld(opts.initialManifest);
      this.dungeon = srWorld;
      this.ready = srWorld.ready;
    } else {
      this.dungeon = buildDungeon(
        opts.initialManifest,
        this.cutawayUniforms,
        this.theme,
        this.losOcclusion
      );
      this.ready = Promise.resolve();
    }
    this.scene.add(this.dungeon.group);

    this.debugOverlay = createDebugOverlay(opts.initialManifest, opts.initialDebugVisible);
    this.scene.add(this.debugOverlay.group);
  }

  attachMinimap(minimap: TacticalMinimap): void {
    this.minimap = minimap;
  }

  attachFog(fog: FogOfWarController): void {
    this.fog = fog;
  }

  private rebuildWorld(mapId: MapId, manifest: CompiledVisualManifest): void {
    const wasLosEnabled = this.losOcclusion ? this.losOcclusion.isEnabled() : true;
    const wasDebugVisible = this.debugOverlay.isVisible();

    this.scene.remove(this.dungeon.group);
    this.dungeon.dispose();

    this.scene.remove(this.debugOverlay.group);
    this.debugOverlay.dispose();

    this.losOcclusion?.dispose();

    this.activeMapId = mapId;
    this.activeMapTitle = getMapTitle(mapId);
    this.visualManifest = manifest;

    const isGlbMap = Boolean(manifest.glbMapUrl);
    this.losOcclusion =
      this.usesModernPolish && !isGlbMap
        ? createLosOcclusion(
            manifest.wallSegments,
            manifest.bounds,
            wasLosEnabled,
            this.losShroudHex,
            manifest.pillars
          )
        : undefined;
    this.losOcclusion?.update(manifest.playerStart.x, manifest.playerStart.z, true);

    if (isGlbMap) {
      const srWorld = buildSummonersRiftWorld(manifest);
      this.dungeon = srWorld;
      this.ready = srWorld.ready;
    } else {
      this.dungeon = buildDungeon(manifest, this.cutawayUniforms, this.theme, this.losOcclusion);
      this.ready = Promise.resolve();
    }
    this.scene.add(this.dungeon.group);

    this.debugOverlay = createDebugOverlay(manifest, wasDebugVisible);
    this.scene.add(this.debugOverlay.group);

    this.minimap?.setManifest(manifest);
    if (this.losOcclusion) {
      this.fog?.setWallLosOcclusion(wasLosEnabled);
    } else {
      this.fog?.setWallLosOcclusion(false);
    }
  }

  /**
   * Synchronous switch when the target map's assets are already cached (e.g. returning to defaultMapId).
   */
  switchToCachedMap(rawMapId: string, opts?: { reloadSimLevel?: boolean }): boolean {
    const targetId = normalizeMapId(rawMapId);
    const cached = this.cache.get(targetId);
    if (!cached) return false;
    if (opts?.reloadSimLevel) {
      if (!cached.arenaJson) return false;
      this.sim.loadLevel(cached.arenaJson);
    }
    if (targetId !== this.activeMapId) {
      this.rebuildWorld(targetId, cached.visualManifest);
    } else {
      this.losOcclusion?.update(
        cached.visualManifest.playerStart.x,
        cached.visualManifest.playerStart.z,
        true
      );
    }
    return true;
  }

  /**
   * Fetches (if needed) and switches the 3D scene, LOS occlusion, debug overlay, and minimap to targetMapId.
   */
  async switchToMap(rawMapId: string, opts?: { reloadSimLevel?: boolean }): Promise<void> {
    const targetId = normalizeMapId(rawMapId);
    const reloadSimLevel = Boolean(opts?.reloadSimLevel);

    let entry = this.cache.get(targetId);
    if (!entry) {
      const [visualManifest, arenaJson] = await Promise.all([
        fetch(`./maps/${targetId}.visual.json`).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch ./maps/${targetId}.visual.json (${r.status})`);
          return r.json() as Promise<CompiledVisualManifest>;
        }),
        reloadSimLevel
          ? fetch(`./maps/${targetId}.arena.json`).then((r) => {
              if (!r.ok) throw new Error(`Failed to fetch ./maps/${targetId}.arena.json (${r.status})`);
              return r.text();
            })
          : Promise.resolve(undefined),
      ]);
      entry = { visualManifest, arenaJson };
      this.cache.set(targetId, entry);
    } else if (reloadSimLevel && !entry.arenaJson) {
      const res = await fetch(`./maps/${targetId}.arena.json`);
      if (!res.ok) throw new Error(`Failed to fetch ./maps/${targetId}.arena.json (${res.status})`);
      entry.arenaJson = await res.text();
    }

    if (reloadSimLevel && entry.arenaJson) {
      this.sim.loadLevel(entry.arenaJson);
    }

    if (targetId !== this.activeMapId) {
      this.rebuildWorld(targetId, entry.visualManifest);
      await this.ready;
    } else {
      this.losOcclusion?.update(
        entry.visualManifest.playerStart.x,
        entry.visualManifest.playerStart.z,
        true
      );
    }
  }

  getRoomName(x: number, z: number): string {
    for (const r of this.visualManifest.rooms) {
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        return r.name;
      }
    }
    return this.activeMapTitle;
  }

  dispose(): void {
    this.scene.remove(this.dungeon.group);
    this.dungeon.dispose();
    this.scene.remove(this.debugOverlay.group);
    this.debugOverlay.dispose();
    this.losOcclusion?.dispose();
  }
}
