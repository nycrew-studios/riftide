import * as THREE from 'three';
import type { SimBridge } from '../sim/types';
import type { ArtThemeConfig } from './artTheme';
import { resolveAtmosphere } from './atmosphere';
import type { CutawayUniforms } from './cutaway';
import { buildDungeon, type DungeonBuildResult } from './dungeonBuilder';
import { buildHollowWorld } from './hollow/hollowWorld';
import { buildSummonersRiftWorld } from './summonersRiftWorld';
import type { FogOfWarController } from './fogOfWar';
import { createLosOcclusion, type LosOcclusionController } from './losOcclusion';
import type { CompiledVisualManifest, MapMetadata } from './mapTypes';
import { createDebugOverlay, type DebugColliderOverlay } from '../ui/debugOverlay';
import type { TacticalMinimap } from '../ui/minimap';

export type MapId =
  | 'sunken_bazaar'
  | 'frostfall_crossing'
  | 'ironworks'
  | 'summoners_rift'
  | 'citadel_grounds'
  | 'citadel_grounds_2'
  | 'sunken_vault'
  | 'rupture_camp'
  | 'rupture_valley'
  | 'rupture_reaches'
  | 'obsidian_citadel'
  | (string & {});

export function normalizeMapId(raw?: string | null): MapId {
  const s = (raw ?? '').trim().toLowerCase().replace(/_(solos|trios)$/, '');
  if (s === 'sunken_vault' || s.includes('sunken_vault')) return 'sunken_vault';
  if (s === 'rupture_camp' || s.includes('rupture_camp')) return 'rupture_camp';
  if (s === 'rupture_valley' || s.startsWith('rupture_valley')) return 'rupture_valley';
  if (s === 'rupture_reaches' || s.startsWith('rupture_reaches')) return 'rupture_reaches';
  if (s === 'obsidian_citadel' || s.startsWith('obsidian_citadel')) return 'obsidian_citadel';
  if (s === 'citadel_grounds_2' || s.includes('citadel_grounds_2') || s.includes('citadel2')) {
    return 'citadel_grounds_2';
  }
  if (s === 'citadel_grounds' || s.includes('citadel_grounds')) return 'citadel_grounds';
  if (s === 'summoners_rift' || s.includes('summoners_rift')) return 'summoners_rift';
  if (s && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s)) return s;
  return 'citadel_grounds';
}

export function getMapTitle(mapId: MapId): string {
  if (mapId === 'sunken_vault') return 'THE SUNKEN VAULT';
  if (mapId === 'rupture_camp') return 'THE RUPTURE CAMP';
  if (mapId === 'rupture_valley') return 'RUPTURE VALLEY';
  if (mapId === 'rupture_reaches') return 'RUPTURE REACHES';
  if (mapId === 'obsidian_citadel') return 'OBSIDIAN CITADEL';
  if (mapId === 'citadel_grounds_2') return 'THE DROWNED PARISH';
  if (mapId === 'citadel_grounds') return 'CITADEL GROUNDS';
  if (mapId === 'sunken_bazaar') return 'THE SUNKEN BAZAAR';
  if (mapId === 'ironworks') return 'THE IRONWORKS';
  if (mapId === 'summoners_rift') return "SUMMONER'S RIFT";
  return mapId.replace(/[_-]+/g, ' ').toUpperCase();
}

export function getMapPolicy(mapId: MapId, manifest?: CompiledVisualManifest | null): MapMetadata {
  if (manifest?.metadata) {
    return { ...manifest.metadata };
  }
  const normalized = normalizeMapId(mapId);
  if (normalized === 'obsidian_citadel') {
    return {
      tier: 'high_risk',
      verifiedRaiderRequired: true,
      allowBotFill: false,
      openGearEntry: true,
      targetPlayersSolos: 12,
      targetSquadsTrios: [4, 5],
      targetDurationSec: [720, 900],
    };
  }
  return {
    tier: 'frontier',
    verifiedRaiderRequired: false,
    allowBotFill: true,
    openGearEntry: true,
    targetPlayersSolos: 12,
    targetSquadsTrios: [4, 5],
    targetDurationSec: [720, 900],
  };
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

    this.losOcclusion = this.createLos(opts.initialManifest, true);
    this.losOcclusion?.update(
      opts.initialManifest.playerStart.x,
      opts.initialManifest.playerStart.z,
      true
    );

    const built = this.buildWorld(opts.initialManifest);
    this.dungeon = built.dungeon;
    this.ready = built.ready;
    this.scene.add(this.dungeon.group);

    this.debugOverlay = createDebugOverlay(opts.initialManifest, opts.initialDebugVisible);
    this.scene.add(this.debugOverlay.group);
  }

  /** The sight mask for a map: how far the hero sees there, and what unseen ground fades toward. */
  private createLos(manifest: CompiledVisualManifest, enabled: boolean): LosOcclusionController | undefined {
    if (!this.usesModernPolish || manifest.glbMapUrl) return undefined;
    const air = resolveAtmosphere(manifest, this.theme);
    const span = Math.max(manifest.bounds.maxX - manifest.bounds.minX, manifest.bounds.maxZ - manifest.bounds.minZ);
    return createLosOcclusion(
      manifest.wallSegments,
      manifest.bounds,
      enabled,
      manifest.visualKit ? air.losShroud : this.losShroudHex,
      manifest.pillars,
      { sightInner: air.sightInner, sightRadius: air.sightRadius, maskRes: span > 120 ? 512 : 256 }
    );
  }

  /** Each map is drawn by the world kit it asks for. */
  private buildWorld(manifest: CompiledVisualManifest): { dungeon: DungeonBuildResult; ready: Promise<void> } {
    if (manifest.glbMapUrl) {
      const srWorld = buildSummonersRiftWorld(manifest);
      return { dungeon: srWorld, ready: srWorld.ready };
    }
    const dungeon =
      manifest.visualKit === 'hollow'
        ? buildHollowWorld(manifest, this.cutawayUniforms, this.theme, this.losOcclusion)
        : buildDungeon(manifest, this.cutawayUniforms, this.theme, this.losOcclusion);
    return { dungeon, ready: Promise.resolve() };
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

    this.losOcclusion = this.createLos(manifest, wasLosEnabled);
    this.losOcclusion?.update(manifest.playerStart.x, manifest.playerStart.z, true);

    const built = this.buildWorld(manifest);
    this.dungeon = built.dungeon;
    this.ready = built.ready;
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
