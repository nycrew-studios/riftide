import { frontierKind } from './world/frontierTerrain';
import * as THREE from 'three';
import './style.css';
import './ui/meta/hub.css';
import './ui/meta/dive.css';
import './ui/meta/modals.css';
import './ui/meta/panels.css';
import './ui/meta/themeRevamp.css';
import './ui/aaaTheme.css';
import './ui/aaaThemeMenus.css';
import './ui/artTheme.css';
import './ui/artThemeLobby.css';
import './ui/artThemeHud.css';
import './ui/riftcut/index.css';
import {
  CLASS_META,
  CMD,
  EV,
  RAID_OP,
  RAID_PLACE,
  SEAM_STATE,
  type ActorSnapshot,
  type BodyContainerInfo,
  type BotRaidConfig,
  type ChestContainerInfo,
  type DebugShape,
  type FloorPileInfo,
  type FrameInput,
  type HeroInventoryInfo,
  type NetRaidStatus,
  type PlayerClassId,
  type PlayerRosterEntry,
  type RaidStatusInfo,
  type SeamInfo,
  type SimEvent,
} from './sim/types';
import { createWasmSimBridge } from './sim/wasmBridge';
import { buildBotSpawns, parseBotConfigFromUrl } from './sim/botRoster';
import { OnlineClient, type OnlineLobbyState } from './sim/onlineClient';
import { ActorInterpolator } from './sim/actorInterpolator';
import { UnifiedInput } from './sim/input';
import { resetBeltUse, useBeltSlot } from './sim/consumables';
import type { MobaWorldContext } from './sim/mobaControls';
import { sampleGroundHeight, type CompiledVisualManifest } from './world/mapTypes';
import { getArtTheme, resolveArtStyle } from './world/artTheme';
import { resolveAtmosphere } from './world/atmosphere';
import { createSkyEnvironment, type SkyEnvironment } from './world/skyEnvironment';
import { createCutawayUniforms, updateCutawayUniforms } from './world/cutaway';
import { createFogOfWar } from './world/fogOfWar';
import { normalizeMapId, WorldMapController, type MapId } from './world/mapSwitcher';
import { createPostProcessing, type PostProcessingPipeline } from './world/postProcessing';
import { LootWorldMarkers } from './world/lootPilesView';
import { GadgetsWorldView } from './world/gadgetsView';
import { isDebugCollidersEnabledFromUrl } from './ui/debugOverlay';
import { createCameraTuner, type CameraPreset } from './ui/cameraTuner';
import { ActorViewManager } from './actors/actorView';
import { resolveHeroModelPack, type HeroModelPack } from './actors/gltfActors';
import { HitFeedbackSystem } from './feedback/hitFeedback';
import { MobaGroundMarkers } from './feedback/mobaMarkers';
import { isStructureActor } from './world/mapStructures';
import { FloatTextPool } from './feedback/floatText';
import { AudioEngine } from './feedback/audio';
import { TacticalAudio } from './feedback/tacticalAudio';
import { DRINK_MOVE, DrinkWatcher, REGEN_GREEN, drinkRumble, healPresentation } from './feedback/drinkFeedback';
import { heroClassOf, pickHitCue, pickMoveStartCue } from './feedback/combatSfx';
import { downOutBanner, executeEndBanner, REVIVE_STALE_MARGIN_TICKS } from './feedback/downedText';
import { ExecuteChannels, executePrompt, findNearestDownedRival } from './feedback/executeTarget';
import { parseDownedTuning, strangerReviveAllowed } from './feedback/downedTuning';
import { ReviveRings } from './feedback/reviveRing';
import { RaidHud } from './ui/hud';
import { preloadUiArt } from './ui/art';
import { BotNameplateLayer } from './ui/botOverlay';
import { TacticalMinimap } from './ui/minimap';
import { FullTacticalMap } from './ui/fullMap';
import { parseMetaCatalog, playerClassToServer, serverClassToPlayer } from './meta/catalog';
import { nextSpectateTarget } from './sim/spectate';
import { mountMapDropdown } from './ui/mapDropdown';
import { resolveEquippedSkinId } from './meta/skinsCatalog';
import { LocalMetaBackend } from './meta/localBackend';
import { HybridMetaBackend } from './meta/onlineBackend';
import { readInjectedServerAuth } from './sim/supabaseAuth';
import type { ScenarioAbi } from './sim/scenarioAbi';
import { RaidFeedback } from './ui/hud/raidFeedback';
import { promptSeam } from './ui/hud/feed';
import { itemRefusalText } from './ui/hud/refusalReasons';
import { ITEM_REFUSAL } from './sim/refusalCodes';
import { parseActionTuning } from './ui/hud/actionModel';
import { buildMoveRoles } from './ui/hud/moveRoles';
import type { KitRole } from './ui/hud/kitModel';
import {
  enableFeelTrace,
  feelTrace,
  setTraceCause,
  setTraceTick,
  traceEmit,
  type FeelTraceApi,
} from './trace/feelTrace';
import {
  WORN_SLOT_ORDER,
  type ControlScheme,
  type MetaItemInstance,
  type MetaTabTarget,
  type RaidSettlementReport,
  type WornSlotName,
} from './meta/types';

const FIXED_DT = 1 / 60;
// Default camera FOV; live pitch/yaw/distance/FOV/lookY are driven by CameraTuner (default ~42° in Death's Door!)
const CAM_FOV = 30;
const CAM_OFFSET_BASE = new THREE.Vector3(0, 31.5, 25.2);
const CAM_ZOOM_MIN = 0.58;
const CAM_ZOOM_MAX = 1.18;
const CAM_ZOOM_DEFAULT = 1.0;

interface RiftideDebugApi {
  ready: boolean;
  /** QA start: no deploy veil unless `opts.deploy` (SPEC-0014). */
  selectClass(cid: PlayerClassId, botConfig?: BotRaidConfig, opts?: { deploy?: boolean }): void;
  quickDive(cid: PlayerClassId, mapId?: MapId, botConfig?: BotRaidConfig, opts?: { deploy?: boolean }): Promise<void>;
  setBotConfig(botConfig: BotRaidConfig): void;
  showClassPicker?(): void;
  toggleDebugMenu?(): void;
  setMap(mapId: MapId): Promise<void>;
  setHeroModelPack(pack: HeroModelPack): Promise<void>;
  getControlScheme(): ControlScheme;
  setControlScheme(scheme: ControlScheme): void;
  mobaRightClick(worldX: number, worldZ: number, attackMove?: boolean): void;
  useConsumable(slotIndex: number): boolean;
  teleportHero(x: number, z: number): void;
  stepTicks(count: number, input?: Partial<FrameInput>): void;
  stepLiveInputTicks(count: number): void;
  setDebugColliders(on: boolean): void;
  setCameraOverview(on: boolean): void;
  setTorchFog(on: boolean): void;
  setLosOcclusion(on: boolean): void;
  setCameraTunerOpen(on: boolean): void;
  getCameraPreset(): CameraPreset;
  setManualStep(on: boolean): void;
  renderNow(): void;
  /** Test-only scenario ABI (spawn scripted players, queue their input, set health); null unless ?trace=1. */
  scenario?(): ScenarioAbi | null;
  /** Test-only (?trace=1): the hero's input for live ticks, offline or online, until null; `press` rides one tick. */
  scriptInput?(input: Partial<FrameInput> | null, press?: number): void;
  /** Test-only (?trace=1): a raid action for the hero, sent as the game sends it (online: queued to the host). */
  raidAction?(op: number, place: number, index: number, slot?: number, seam?: number, count?: number): void;
  /** Test-only (?trace=1): the lobby client, for scripted squads (tests/feel/multiplayer.feel.ts). */
  online?(): OnlineClient | null;
  openNearestChestAndEquip(): boolean;
  /** Gate 6 / QA: overlay these fields on the raid status the HUD reads (a downed + being-revived stack), or null to clear. HUD only. */
  setDebugRaidStatus?(patch: Partial<RaidStatusInfo> | null): void;
  openNearestChestDrawer?(): boolean;
  openMetaTab?(tab: MetaTabTarget): void;
  setHeroSkin?(skinId: string): boolean;
  triggerSettlement?(outcome: 'extracted' | 'fallen'): RaidSettlementReport | null;
  getTelemetry(): {
    lighting?: { sky: string; fill: number; sun: number; sight: number; torch: boolean };
    drawCalls: number;
    triangles: number;
    tick: number;
    checksum: string;
    phase: string;
    roomName: string;
    hero: ActorSnapshot | null;
    heroScreenPos: { x: number; y: number } | null;
    groundCastScreenPos: { x: number; y: number } | null;
    weaponTipPos: { x: number; y: number; z: number } | null;
    activeShapes: DebugShape[];
    actors: ActorSnapshot[];
    players: PlayerRosterEntry[];
    bodies: BodyContainerInfo[];
    piles: FloorPileInfo[];
    seams: SeamInfo[];
    raidStatus: RaidStatusInfo | null;
    inventory: HeroInventoryInfo | null;
    heroWeapons: { right: string | null; left: string | null };
    floatTextActive: number;
    loadedAudioCount: number;
  };
}

declare global {
  interface Window {
    __riftide?: RiftideDebugApi;
    /** The feel trace (trace/feelTrace.ts), present only with ?trace=1. */
    __riftideTrace?: FeelTraceApi;
  }
}

async function loadRequired(path: string): Promise<Response> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Failed to load ${path} (${response.status})`);
  return response;
}

export async function bootstrap(setStage: (text: string) => void): Promise<void> {
  const uiRoot = document.getElementById('ui-root')!;
  const floatLayer = document.getElementById('float-layer')!;
  preloadUiArt();

  // Resolve the map and the active art style ('chiaroscuro' | 'vaultbreakers' | 'deaths_door')
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('trace') === '1') enableFeelTrace(window);
  const requestedMap =
    urlParams.get('map')?.trim() || document.documentElement.dataset.defaultMap?.trim();
  const initialMapId = normalizeMapId(requestedMap);

  const styleId = resolveArtStyle('chiaroscuro');
  const theme = getArtTheme(styleId);
  document.documentElement.dataset.theme = theme.id;

  // 1. Renderer, Scene, Camera, Lighting (driven by active ArtThemeConfig)
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = theme.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  document.body.prepend(renderer.domElement);

  const isGlbMap = initialMapId === 'summoners_rift';
  const activeBg = isGlbMap ? '#1b2a38' : theme.background;
  const activeFogColor = isGlbMap ? '#243747' : theme.fogColor;
  const activeFogNear = isGlbMap ? 105 : theme.fogNear;
  const activeFogFar = isGlbMap ? 275 : theme.fogFar;
  const activeHemiIntensity = isGlbMap ? 1.12 : theme.hemiIntensity;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(activeBg);
  scene.fog = new THREE.Fog(activeFogColor, activeFogNear, activeFogFar);

  const camera = new THREE.PerspectiveCamera(
    CAM_FOV,
    window.innerWidth / window.innerHeight,
    0.5,
    640
  );

  const hemi = new THREE.HemisphereLight(
    isGlbMap ? '#eef6ff' : theme.hemiSky,
    isGlbMap ? '#3e5344' : theme.hemiGround,
    activeHemiIntensity
  );
  scene.add(hemi);

  const isDeathsDoor = theme.id === 'deaths_door';
  const isVaultbreakers = theme.id === 'vaultbreakers';
  const usesModernPolish = true; // Enable 2048 soft shadows, HDR selective bloom, League-style Fog-of-War & 46° Camera Tuner across all styles!

  const sun = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
  sun.position.set(theme.sunPos[0], theme.sunPos[1], theme.sunPos[2]);
  sun.castShadow = true;
  const shadowRes = 1024;
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = usesModernPolish ? 0.04 : 0.0;
  sun.shadow.radius = usesModernPolish ? 2.0 : 1.0;
  Object.assign(sun.shadow.camera, {
    left: usesModernPolish ? -38 : -28,
    right: usesModernPolish ? 38 : 28,
    top: usesModernPolish ? 38 : 28,
    bottom: usesModernPolish ? -38 : -28,
    near: 2,
    far: 105,
  });
  scene.add(sun);
  scene.add(sun.target);

  let postFx: PostProcessingPipeline | null = null;
  if (usesModernPolish) {
    postFx = createPostProcessing(renderer, scene, camera, window.innerWidth, window.innerHeight, true);
  }

  // 2. Load compiled map assets, poses bundle & combat_core.wasm
  setStage('Loading the raid');
  const [posesBundleText, arenaJsonText, initialManifest, sim] = await Promise.all([
    loadRequired('./poses-bundle.json').then((r) => r.text()),
    loadRequired(`./maps/${initialMapId}.arena.json`).then((r) => r.text()),
    loadRequired(`./maps/${initialMapId}.visual.json`).then((r) => r.json() as Promise<CompiledVisualManifest>),
    createWasmSimBridge({ wasmUrl: './wasm/combat_core.js' }),
  ]);

  setStage('Building the world');
  sim.init(posesBundleText);
  const downedTuning = parseDownedTuning(posesBundleText);
  const metaCatalog = parseMetaCatalog(posesBundleText);
  const localMetaBackend = new LocalMetaBackend(metaCatalog);
  localMetaBackend.setActiveMap(initialMapId);

  // 3. Build 3D World, Cutaway Shader, League-of-Legends Soft Fog-of-War, Debug Overlay, Actors, VFX, Audio
  const cutawayUniforms = createCutawayUniforms(2.8);
  const losShroudHex = isVaultbreakers ? '#15101d' : isDeathsDoor ? '#0e131d' : '#101428';
  const mapWorld = new WorldMapController({
    scene,
    sim,
    theme,
    cutawayUniforms,
    usesModernPolish,
    losShroudHex,
    initialDebugVisible: isDebugCollidersEnabledFromUrl(),
    defaultMapId: initialMapId,
    initialManifest,
    initialArenaJson: arenaJsonText,
  });
  await mapWorld.ready;

  const fog = createFogOfWar(
    initialManifest.glbMapUrl ? false : theme.defaultTorchFog,
    theme.heroTorchColor,
    !initialManifest.glbMapUrl
  );
  scene.add(fog.group);
  mapWorld.attachFog(fog);

  const initialModelPack = resolveHeroModelPack(urlParams.get('models'));
  // Match combat_core's kMaxActors, including raids with large PvE rosters.
  const actorView = new ActorViewManager(scene, 128, theme, initialModelPack);
  const hasIceElves = (manifest: CompiledVisualManifest) =>
    manifest.visualKit === 'frostveil' || manifest.biome === 'frostveil';

  const lootMarkers = new LootWorldMarkers();
  scene.add(lootMarkers.group);
  const mobaMarkers = new MobaGroundMarkers(scene);
  const groundHeight = (x: number, z: number) => sampleGroundHeight(mapWorld.visualManifest, x, z);
  mobaMarkers.setGroundHeightSampler(groundHeight);

  const vfx = new HitFeedbackSystem();
  scene.add(vfx.group);

  const gadgetsView = new GadgetsWorldView();
  scene.add(gadgetsView.group);

  const floatText = new FloatTextPool(floatLayer);
  const botNameplates = new BotNameplateLayer(floatLayer);

  const audio = new AudioEngine('./');
  const drinkWatch = new DrinkWatcher(); // SPEC-0002: an interrupted drink keeps its potion
  audio.setLineClear((x0, y0, z0, x1, y1, z1, r) => sim.lineClear(x0, y0, z0, x1, y1, z1, r));
  void audio.preloadAll();

  // 4. Game State
  let phase: 'pick' | 'playing' | 'extracted' | 'fallen' = 'pick';
  let paused = false;
  let onlineMode = false;
  let currentClass: PlayerClassId = 'player';
  // A map with squad landings fills them by default: the hero's squad of three and four rival squads of three.
  let botConfig: BotRaidConfig =
    parseBotConfigFromUrl(window.location.search) ??
    (initialManifest.squadLandings && initialManifest.squadLandings.length > 1
      ? { allyCount: 2, rivalCount: 12, difficulty: 'normal' }
      : { allyCount: 1, rivalCount: 2, difficulty: 'normal' });
  let heroId = -1;
  let heroTeam = 1;
  let kills = 0;
  let playerKills = 0;
  let damageDealt = 0;
  let seamsTorn = 0;
  let monsterKillsByKind: Record<string, number> = {};
  let settledThisRaid = false;
  let lastSettlement: RaidSettlementReport | null = null;
  let elapsed = 0;
  let raidStartElapsed = 0;
  let bannerText: string | null = null;
  let bannerTimer = 0;
  /** The downed player a revive banner asks for; the banner ends when that player is no longer down (#65). */
  let bannerReviveTargetId: number | null = null;
  let openChestIdx: number | null = null;
  let openBodyIdx: number | null = null;
  let openPileIdx: number | null = null;
  let bagOpen = false;
  let overviewMode = false;
  let manualStepMode = false;
  // Test-only scripted hero input (?trace=1 hooks): persistent move/aim and one-tick command presses.
  let scriptedInput: Partial<FrameInput> | null = null;
  let scriptedPress = 0;
  let cachedInventory: HeroInventoryInfo | null = null;
  let cachedSeams: SeamInfo[] = [];
  let cachedActors: ActorSnapshot[] = [];
  let cachedPlayers: PlayerRosterEntry[] = [];
  let cachedBodies: BodyContainerInfo[] = [];
  let cachedPiles: FloorPileInfo[] = [];
  let cachedRaidStatus: RaidStatusInfo | null = null;
  let cachedNetStatus: NetRaidStatus | null = null;
  const emptyCooldowns: ReturnType<typeof sim.getCooldowns> = { q: 0, w: 0, e: 0, r: 0, tonic: 0 };
  let cachedCooldowns = emptyCooldowns;
  let onlineLobbyState: OnlineLobbyState | null = null;
  let onlineOutcomeConfirmed = false;
  let pendingOnlineDeathResult: Record<string, unknown> | null = null;
  let lastCapturedSimTick = -1;
  let spectateActorId: number | null = null;
  let lastSpectateActorId: number | null = null;
  let giveUpHoldTicks = 0;
  let debugRaidStatus: Partial<RaidStatusInfo> | null = null;
  let giveUpPointerHeld = false; // the downed bar's Give up button is held (SPEC-0017)
  /** F started a revive or an execute channel: release sends revive_stop even before the sim reports the channel. */
  let channelHeld = false;
  let warned3m = false;
  let warned1m = false;
  const playerWeapons = new Map<number, string>();
  const actorVisMap = new Map<number, boolean>();
  // SPEC-0027: use the same allies and visible rivals as the current view. Never use a
  // roster position or an event's fallback coordinates for an actor lost to fog.
  const audibleRivals = new Set<number>();
  const actionTuning = parseActionTuning(posesBundleText);
  const tactical = new TacticalAudio(audio, (id) => {
    const actor = cachedActors.find((a) => a.id === id && a.active);
    if (!actor || actor.id === heroId || actor.team === heroTeam) return actor;
    // A wall or smoke can cut sight between two rendered frames.
    if (!audibleRivals.has(id)) return undefined;
    const viewer = cachedActors.find((a) => a.id === (spectateActorId ?? heroId) && a.active);
    if (!viewer) return undefined;
    if (sim.isActorRevealedByFlare?.(id, viewer.team)) return actor;
    return sim.sightClearWithGadgets?.(
      viewer.x, viewer.y + 1.25, viewer.z, actor.x, actor.y + 1.25, actor.z, 0.15
    ) ? actor : undefined;
  }, actionTuning);
  const resetTacticalAudio = () => {
    audibleRivals.clear();
    tactical.reset();
  };
  const prevSeamStates = new Map<number, number>();
  const seamPulseTimers = new Map<number, number>();
  const seamRingTimers = new Map<number, number>();

  const triggerPortalChargeAlert = (x: number, z: number, seamIndex: number | null): void => {
    vfx.spawnShockwaveRing(x, z, 6.0, '#ff9f43');
    audio.playWorld('seam_charge_alert', x, z, {
      volume: 1.0,
      maxDistM: 180,
      occluded: false,
      priority: true,
    });
    audio.playPortalBeacon(x, z, { mode: 'activate', maxDistM: 180 });
    showBanner('EXTRACTION PORTAL CHARGING · 60s TO STABILIZE — NEARBY RAIDERS ALERTED!', 4.0);
    if (seamIndex !== null) {
      seamPulseTimers.set(seamIndex, elapsed);
      seamRingTimers.set(seamIndex, elapsed);
    }
  };
  const actorInterpolator = new ActorInterpolator();
  let cachedShapes: DebugShape[] = [];
  let invRefreshCounter = 0;
  let heroStepDist = 0;
  let lastHeroX = mapWorld.visualManifest.playerStart.x;
  let lastHeroZ = mapWorld.visualManifest.playerStart.z;

  const camLook = new THREE.Vector3(mapWorld.visualManifest.playerStart.x, 0, mapWorld.visualManifest.playerStart.z);
  const camAimPan = { x: 0, z: 0 };
  const targetAimPan = { x: 0, z: 0 };
  let camZoomTarget = CAM_ZOOM_DEFAULT;
  let camZoom = CAM_ZOOM_DEFAULT;
  const camKick = new THREE.Vector3();
  const tunedCamOffset = new THREE.Vector3();
  const projVec = new THREE.Vector3();

  const cameraTuner = createCameraTuner(uiRoot, renderer.domElement, theme.id);

  const showBanner = (text: string, duration = 2.0) => {
    if (feelTrace.on) traceEmit('banner', text, undefined, { duration });
    bannerText = text;
    bannerTimer = duration;
    bannerReviveTargetId = null;
  };

  actorView.setOnGearSwap((x, y, z, colorHex, _slot, itemId) => {
    vfx.spawnGearSwapBurst(x, y, z, colorHex);
    floatText.spawn(`EQUIPPED ${itemId.replace(/_/g, ' ').toUpperCase()}`, x, y + 0.9, z, 'equip');
    audio.play('loot_equip', { volume: 0.95 });
    showBanner(`EQUIPPED · ${itemId.replace(/_/g, ' ').toUpperCase()}`, 1.8);
  });

  const dispatchRaidAction = (
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count = 0
  ) => {
    if (heroId < 0) return;
    raidFeedback.noteRaidOp(op, place, index, slot); // a refusal pins above the control this came from (SPEC-0017)
    if (onlineMode && onlineClient.isInRaid()) {
      onlineClient.queueRaidAction(op, place, index, slot, seam, count);
    } else {
      sim.pushRaidAction(heroId, op, place, index, slot, seam, count);
    }
  };

  const findNearestChest = (hero: ActorSnapshot): number | null => {
    let bestIdx: number | null = null;
    let bestDist = 2.65;
    for (const ch of mapWorld.visualManifest.chests) {
      const d = Math.hypot(hero.x - ch.x, hero.z - ch.z);
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = ch.index;
      }
    }
    return bestIdx;
  };

  const findNearestBody = (hero: ActorSnapshot): BodyContainerInfo | null => {
    let best: BodyContainerInfo | null = null;
    let bestDist = 2.65;
    for (const body of cachedBodies) {
      if (body.slots.length === 0) continue;
      const d = Math.hypot(hero.x - body.x, hero.z - body.z);
      if (d <= bestDist) {
        bestDist = d;
        best = body;
      }
    }
    return best;
  };

  const findNearestPile = (hero: ActorSnapshot): FloorPileInfo | null => {
    let best: FloorPileInfo | null = null;
    let bestDist = 2.65;
    for (const pile of cachedPiles) {
      if (pile.slots.length === 0) continue;
      const d = Math.hypot(hero.x - pile.x, hero.z - pile.z);
      if (d <= bestDist) {
        bestDist = d;
        best = pile;
      }
    }
    return best;
  };

  /** Item names the hero carries (worn and in the bag), for the stranger-revive item check. */
  const carriedItemNames = (): string[] =>
    cachedInventory ? [...Object.values(cachedInventory.worn), ...cachedInventory.bag.map((i) => i.name)] : [];

  /** A downed, living squadmate within revive reach; a stranger only while the hero carries the stranger-revive item. */
  const findNearestDownedAlly = (hero: ActorSnapshot): PlayerRosterEntry | null => {
    let best: PlayerRosterEntry | null = null;
    let bestDist = downedTuning.reviveReachM;
    const strangersOk = strangerReviveAllowed(carriedItemNames());
    for (const p of cachedPlayers) {
      if (p.actorId === heroId || !p.downed || !p.alive) continue;
      if (p.team !== heroTeam && !strangersOk) continue;
      const d = Math.hypot(hero.x - p.x, hero.z - p.z);
      if (d <= bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  };

  const findNearestSeam = (hero: ActorSnapshot): SeamInfo | null => promptSeam(hero, cachedSeams); // the prompt's seam (feed.ts)

  const getLivingSquadmates = (): PlayerRosterEntry[] =>
    cachedPlayers.filter((p) => p.team === heroTeam && p.actorId !== heroId && p.alive && !p.extracted);

  // The local hero is out of this raid but squadmates may still be in it: the only state that spectates.
  const isLocalHeroDead = (): boolean =>
    phase === 'playing' &&
    (pendingOnlineDeathResult !== null || (heroId >= 0 && sim.getRaidOutcome(heroId) === 'fallen'));

  const cycleSpectator = (delta: number) => {
    spectateActorId = nextSpectateTarget(
      spectateActorId,
      getLivingSquadmates().map((p) => p.actorId),
      delta,
      isLocalHeroDead()
    );
  };

  const handleInteract = () => {
    if (phase !== 'playing' || heroId < 0 || spectateActorId !== null) return;
    const hero = cachedActors.find((a) => a.id === heroId);
    if (!hero) return;

    const triggerSeamInteract = (seam: SeamInfo): boolean => {
      if (seam.state === SEAM_STATE.DORMANT) {
        const firstTick = cachedRaidStatus?.firstTearTick ?? 0;
        if (sim.getTick() < firstTick) {
          hud.refusals.pin(hud.promptEl, itemRefusalText(ITEM_REFUSAL.EARLY) ?? '');
          return true;
        }
        dispatchRaidAction(RAID_OP.TEAR, -1, 0, -1, seam.index, 0);
        showBanner(
          seam.twoStage
            ? 'ACTIVATING PORTAL · 60s CHARGE STARTED!'
            : 'TEARING EXTRACTION RIFT · STAND STILL',
          2.4
        );
        audio.play(seam.twoStage ? 'ui_click' : 'tear_channel', { volume: 0.9 });
        return true;
      }
      if (seam.state === SEAM_STATE.OPEN && seam.twoStage) {
        dispatchRaidAction(RAID_OP.TEAR, -1, 0, -1, seam.index, 0);
        showBanner('PORTING OUT · HOLD POSITION FOR 5s!', 2.8);
        // SEAM_CHANNEL starts the countdown only after the sim accepts this request.
        return true;
      }
      return false;
    };

    const nearSeam = findNearestSeam(hero);
    if (cachedRaidStatus?.heroDowned) {
      if (nearSeam) triggerSeamInteract(nearSeam);
      return; // Otherwise Hold-F handled per tick for Give Up
    }

    const downedAlly = findNearestDownedAlly(hero);
    if (downedAlly) {
      dispatchRaidAction(RAID_OP.REVIVE, -1, downedAlly.actorId, -1, -1, 0);
      channelHeld = true;
      showBanner(`REVIVING ${downedAlly.name} · HOLD F`, 2.0);
      bannerReviveTargetId = downedAlly.actorId;
      return;
    }

    // SPEC-0001 AC-7: a downed rival in reach is finished by holding F (the sim channels down.execute_ticks).
    const rival = findNearestDownedRival(cachedPlayers, hero, heroId, heroTeam, downedTuning.reviveReachM);
    if (rival) {
      dispatchRaidAction(RAID_OP.EXECUTE, -1, rival.actorId, -1, -1, 0);
      channelHeld = true;
      return;
    }

    const pile = findNearestPile(hero);
    if (pile) {
      openChestIdx = null;
      openBodyIdx = null;
      openPileIdx = pile.index;
      audio.play('chest_open', { volume: 0.75 });
      return;
    }

    const body = findNearestBody(hero);
    if (body) {
      openChestIdx = null;
      openPileIdx = null;
      openBodyIdx = body.index;
      dispatchRaidAction(RAID_OP.OPEN, RAID_PLACE.BODY, body.index, -1, -1, 0);
      audio.play('chest_open', { volume: 0.85 });
      return;
    }

    const chestIdx = findNearestChest(hero);
    if (chestIdx !== null) {
      openBodyIdx = null;
      openPileIdx = null;
      openChestIdx = chestIdx;
      dispatchRaidAction(RAID_OP.OPEN, RAID_PLACE.CHEST, chestIdx, -1, -1, 0);
      audio.play('chest_open', { volume: 0.85 });
      return;
    }

    if (nearSeam) {
      triggerSeamInteract(nearSeam);
    }
  };

  const handleInteractRelease = () => {
    giveUpHoldTicks = 0;
    if (phase !== 'playing' || heroId < 0) return;
    // F released: revive_stop ends the hero's revive or execute channel (SPEC-0001 AC-7). It is sent also when the sim
    // has not reported the channel yet (a tap shorter than the action's trip): the sim ignores a stop with nothing to
    // stop, and a tap must never finish a rival.
    const held = channelHeld;
    channelHeld = false;
    if (
      held ||
      (cachedRaidStatus && (cachedRaidStatus.heroRevivingSlot >= 0 || (cachedRaidStatus.heroExecutingSlot ?? -1) >= 0))
    ) {
      dispatchRaidAction(RAID_OP.REVIVE_STOP, -1, 0, -1, -1, 0);
    }
  };

  const refreshPlayerMeta = () => {
    cachedPlayers = sim.getPlayers();
    // #65: a revive banner ends when its target is dead, recovered or gone (the prompt follows the same rule).
    if (bannerReviveTargetId !== null && !cachedPlayers.some((p) => p.actorId === bannerReviveTargetId && p.alive && p.downed)) {
      bannerText = null;
      bannerTimer = 0;
      bannerReviveTargetId = null;
    }
    actorView.setRosterState(cachedPlayers, sim.getTick(), downedTuning.reviveChannelTicks);
    const downedIds = new Set(cachedPlayers.filter((p) => p.downed && p.alive).map((p) => p.actorId));
    reviveRings.retain(actorView.revivalTargets(), executeChannels.refresh(downedIds, sim.getTick()));
    cachedBodies = heroId >= 0 ? sim.getBodies(heroId) : [];
    cachedPiles = sim.getPiles();
    cachedRaidStatus = heroId >= 0 ? sim.getRaidStatus(heroId) : null;
    playerWeapons.clear();
    for (const p of cachedPlayers) {
      if (p.weaponId) {
        playerWeapons.set(p.actorId, p.weaponId);
      }
      if (p.actorId === heroId) {
        heroTeam = p.team;
      }
    }
  };

  const refreshRenderSnapshots = () => {
    if (heroId < 0) return;
    cachedActors = sim.getActors();
    cachedShapes = sim.getDebugShapes();
    cachedSeams = sim.getSeams();
    cachedCooldowns = sim.getCooldowns(heroId);
    cachedInventory = sim.getHeroInventory(heroId);
    refreshPlayerMeta();
    if (phase === 'playing' && !cachedRaidStatus?.raidOver) tactical.sync(cachedPlayers, cachedSeams);
    else resetTacticalAudio();
    vfx.syncProjectiles(sim.getProjectiles(), heroTeam);
    vfx.syncHazards(sim.getHazards(), groundHeight, heroTeam);
    vfx.syncCombatShapes(cachedShapes, cachedActors);
    gadgetsView.sync(phase === 'playing' ? (sim.getGadgets?.() ?? []) : [], elapsed);
  };

  const startRaid = (cid: PlayerClassId, overrideBots?: BotRaidConfig, skipDeploy = false) => {
    resetBeltUse();
    vfx.clear();
    actorView.clearPresentation();
    reviveRings.clear();
    resetTacticalAudio();
    executeChannels.clear();
    void audio.unlock();
    onlineMode = false;
    onlineOutcomeConfirmed = false;
    pendingOnlineDeathResult = null;
    cachedNetStatus = null;
    if (mapWorld.activeMapId !== mapWorld.defaultMapId) {
      mapWorld.switchToCachedMap(mapWorld.defaultMapId, { reloadSimLevel: true });
    }
    currentClass = cid;
    const targetServerClass = playerClassToServer(cid);
    if (metaBackend.getSnapshot().save.classId !== targetServerClass) {
      metaBackend.switchHeroClass(targetServerClass);
    }
    let saveSnap = metaBackend.getSnapshot().save;
    if (!saveSnap.worn.weapon && !saveSnap.worn.body) {
      metaBackend.ensureCharterStarterKit();
      saveSnap = metaBackend.getSnapshot().save;
    }
    const serializeMetaItem = (it: MetaItemInstance | null | undefined) =>
      it
        ? {
            id: it.id,
            count: it.count ?? 1,
            uid: it.uid ?? 0,
            rarity: it.rarity ?? 0,
            maxLives: it.maxLives ?? 0,
            livesRemaining: it.livesRemaining ?? 0,
            mythicPassiveId: it.mythicPassiveId ?? 0,
            extracted: Boolean(it.extracted ?? it.fir),
            perks: it.perks ?? [],
          }
        : null;
    const wornObj: Record<string, unknown> = {};
    for (const sName of WORN_SLOT_ORDER) {
      const serialized = serializeMetaItem(saveSnap.worn[sName]);
      if (serialized) wornObj[sName] = serialized;
    }
    const loadoutJson = JSON.stringify({
      worn: wornObj,
      bag: saveSnap.bag.map((b) => serializeMetaItem(b)),
    });
    const activeBotCfg = overrideBots ?? botConfig;
    const botSpecs = buildBotSpawns(mapWorld.visualManifest, activeBotCfg, 1337);
    heroId = sim.startRaidWithLoadout
      ? sim.startRaidWithLoadout(cid, 1337, botSpecs, loadoutJson)
      : sim.startRaid(cid, 1337, botSpecs);
    heroTeam = 1;
    actorView.setHeroId(heroId);
    actorView.clearCorrections();
    phase = 'playing';
    paused = false;
    kills = 0;
    playerKills = 0;
    damageDealt = 0;
    seamsTorn = 0;
    monsterKillsByKind = {};
    settledThisRaid = false;
    lastSettlement = null;
    openChestIdx = null;
    openBodyIdx = null;
    openPileIdx = null;
    bagOpen = false;
    spectateActorId = null;
    lastSpectateActorId = null;
    giveUpHoldTicks = 0;
    warned3m = false;
    warned1m = false;
    prevSeamStates.clear();
    seamPulseTimers.clear();
    seamRingTimers.clear();
    raidStartElapsed = elapsed;
    invRefreshCounter = 0;
    refreshRenderSnapshots();
    actorInterpolator.capture(cachedActors);
    lastCapturedSimTick = sim.getTick();
    actorVisMap.clear();
    for (const a of cachedActors) {
      actorVisMap.set(a.id, true);
    }
    cachedSeams = sim.getSeams();
    cachedInventory = sim.getHeroInventory(heroId);
    cachedCooldowns = heroId >= 0 ? sim.getCooldowns(heroId) : emptyCooldowns;
    cachedShapes = sim.getDebugShapes();
    floatText.clear();
    botNameplates.clear();
    minimap.clearPings();
    input.setEnabled(true);

    const hero = cachedActors.find((a) => a.id === heroId);
    if (hero) {
      camLook.set(hero.x, 0, hero.z);
      lastHeroX = hero.x;
      lastHeroZ = hero.z;
      mapWorld.losOcclusion?.update(hero.x, hero.z, true);
    }
    // SPEC-0014: no raid-start banner at the top centre; the veil and the top-right mode line carry it. Holds the sim now.
    hud.deployRaidStart(skipDeploy);
    audio.play('ui_click', { volume: 0.8 });
  };

  const enterOnlineRaid = async (info: { localActor: number; floor: string }) => {
    void audio.unlock();
    const sessionSeq = onlineClient.getRaidSessionSeq();
    const targetMapId = normalizeMapId(info.floor || mapWorld.defaultMapId);
    await mapWorld.switchToMap(targetMapId, { reloadSimLevel: false });
    // The map load awaited: a raid that dropped or was replaced meanwhile is not this one (desync review L3).
    if (onlineClient.getRaidSessionSeq() !== sessionSeq) return;
    if (localMetaBackend.getSnapshot().activeMap !== targetMapId) {
      localMetaBackend.setActiveMap(targetMapId);
    }
    actorView.clearPresentation();
    reviveRings.clear();
    resetTacticalAudio();
    executeChannels.clear();
    applyMapAtmosphere(mapWorld.visualManifest);
    if (!onlineClient.isInRaid()) return;

    onlineMode = true;
    onlineOutcomeConfirmed = false;
    pendingOnlineDeathResult = null;
    heroId = info.localActor;
    actorView.setHeroId(heroId);
    actorView.clearCorrections();
    phase = 'playing';
    paused = false;
    kills = 0;
    playerKills = 0;
    damageDealt = 0;
    seamsTorn = 0;
    monsterKillsByKind = {};
    settledThisRaid = false;
    lastSettlement = null;
    openChestIdx = null;
    openBodyIdx = null;
    openPileIdx = null;
    bagOpen = false;
    spectateActorId = null;
    lastSpectateActorId = null;
    giveUpHoldTicks = 0;
    warned3m = false;
    warned1m = false;
    prevSeamStates.clear();
    seamPulseTimers.clear();
    seamRingTimers.clear();
    raidStartElapsed = elapsed;
    refreshRenderSnapshots();
    const hero = cachedActors.find((a) => a.id === heroId);
    if (hero) {
      heroTeam = hero.team;
      if (hero.kind === 'z_archer' || hero.kind === 'wizard' || hero.kind === 'player') {
        currentClass = hero.kind;
      }
      camLook.set(hero.x, 0, hero.z);
      lastHeroX = hero.x;
      lastHeroZ = hero.z;
      mapWorld.losOcclusion?.update(hero.x, hero.z, true);
    }
    actorInterpolator.capture(cachedActors);
    lastCapturedSimTick = sim.getTick();
    actorVisMap.clear();
    for (const a of cachedActors) {
      actorVisMap.set(a.id, true);
    }
    minimap.clearPings();
    input.setEnabled(true);
    onlineClient.notifyFloorLoaded();
  };

  let metaBackend!: HybridMetaBackend;

  const finalizeRaidOutcome = (outcome: 'extracted' | 'fallen'): RaidSettlementReport => {
    resetTacticalAudio();
    if (outcome === 'extracted' && !settledThisRaid) audio.play('extract_success', { volume: 1, priority: true });
    phase = outcome;
    input.setEnabled(false);
    openChestIdx = null;
    openBodyIdx = null;
    openPileIdx = null;
    bagOpen = false;
    if (!settledThisRaid) {
      settledThisRaid = true;
      const inv = heroId >= 0 ? sim.getHeroInventory(heroId) : cachedInventory;
      const wornAfter: Partial<Record<WornSlotName, MetaItemInstance | null>> = {};
      if (inv?.wornItems) {
        for (const slot of WORN_SLOT_ORDER) {
          const wi = inv.wornItems[slot];
          if (wi) {
            wornAfter[slot] = {
              id: wi.name,
              count: wi.count,
              fir: wi.extracted ?? wi.foundInRaid,
              extracted: wi.extracted ?? wi.foundInRaid,
              livesRemaining: wi.livesRemaining,
              maxLives: wi.maxLives,
              rarity: wi.rarity,
              perks: wi.perks,
              mythicPassiveId: wi.mythicPassiveId,
              dur:
                typeof wi.livesRemaining === 'number' && typeof wi.maxLives === 'number'
                  ? [wi.livesRemaining, wi.maxLives]
                  : undefined,
            };
          }
        }
      }
      const bagAfter: Array<MetaItemInstance | null> = Array.from(
        { length: inv?.bagSlots ?? 50 },
        () => null
      );
      if (inv?.bag) {
        for (const b of inv.bag) {
          if (b.slot >= 0 && b.slot < bagAfter.length) {
            bagAfter[b.slot] = {
              id: b.name,
              count: b.count,
              fir: b.extracted ?? b.foundInRaid,
              extracted: b.extracted ?? b.foundInRaid,
              livesRemaining: b.livesRemaining,
              maxLives: b.maxLives,
              rarity: b.rarity,
              perks: b.perks,
              mythicPassiveId: b.mythicPassiveId,
              dur:
                typeof b.livesRemaining === 'number' && typeof b.maxLives === 'number'
                  ? [b.livesRemaining, b.maxLives]
                  : undefined,
              uid: b.uid,
            };
          }
        }
      }
      lastSettlement = metaBackend.settleRaid({
        outcome,
        mapId: mapWorld.activeMapId,
        classId: currentClass,
        elapsedSec: Math.max(0, elapsed - raidStartElapsed),
        kills,
        playerKills,
        monsterKillsByKind,
        damageDealt,
        seamsTorn,
        wornAfter,
        bagAfter,
        haulValue: inv?.haulValue ?? 0,
      });
    }
    return lastSettlement!;
  };

  const onlineClient = new OnlineClient(sim, {
    onLobbyChange: (st) => {
      onlineLobbyState = st;
      metaBackend?.onOnlineLobbyUpdate(st);
    },
    onRaidReady: (info) => enterOnlineRaid(info),
    onRaidDropped: (reason) => {
      resetTacticalAudio();
      if (onlineMode && phase === 'playing') {
        if (pendingOnlineDeathResult !== null) {
          // Spectating after death: the lobby cleared this raid when it settled ours, so no rejoin can
          // succeed. Finish as fallen instead of leaving a frozen spectator view.
          pendingOnlineDeathResult = null;
          spectateActorId = null;
          finalizeRaidOutcome('fallen');
          return;
        }
        showBanner(`ONLINE DISCONNECTED · ${reason} (RECONNECT TO REJOIN)`, 3.5);
      }
    },
    onRaidResult: (res) => {
      const out = String(res.outcome ?? '');
      onlineOutcomeConfirmed = true;
      if (onlineMode && phase === 'playing') {
        if (out === 'extracted') {
          pendingOnlineDeathResult = null;
          spectateActorId = null;
          finalizeRaidOutcome('extracted');
        } else {
          const livingSquad = getLivingSquadmates();
          if (livingSquad.length > 0 && !(cachedRaidStatus?.raidOver)) {
            pendingOnlineDeathResult = res;
            if (spectateActorId === null || !livingSquad.some((p) => p.actorId === spectateActorId)) {
              spectateActorId = livingSquad[0].actorId;
            }
            openChestIdx = null;
            openBodyIdx = null;
            openPileIdx = null;
            bagOpen = false;
            showBanner(`FALLEN · SPECTATING ${livingSquad[0].name} ([ / ] SWITCH · LEAVE TO EXIT)`, 3.0);
          } else {
            pendingOnlineDeathResult = null;
            spectateActorId = null;
            finalizeRaidOutcome('fallen');
          }
        }
      }
    },
  });
  onlineLobbyState = onlineClient.getState();
  metaBackend = new HybridMetaBackend(localMetaBackend, onlineClient);
  // Playtest: no opening class picker. Boot with the last class played (a fresh save's default is the
  // Swordmaster) and follow hub class switches while no raid is running.
  currentClass = serverClassToPlayer(metaBackend.getSnapshot().save.classId);
  metaBackend.subscribe((snap) => {
    if (phase === 'pick') currentClass = serverClassToPlayer(snap.save.classId);
  });
  if (
    urlParams.has('allies') ||
    urlParams.has('rivals') ||
    urlParams.has('botLevel') ||
    (initialManifest.squadLandings && initialManifest.squadLandings.length > 1)
  ) {
    metaBackend.setBotConfig(botConfig);
  } else {
    botConfig = { ...metaBackend.getSnapshot().botConfig };
  }

  const returnToMainMenu = () => {
    resetTacticalAudio();
    if (onlineMode && (onlineClient.isInRaid() || onlineClient.isReconnectingRaid())) {
      if (
        onlineOutcomeConfirmed ||
        phase === 'extracted' ||
        phase === 'fallen' ||
        pendingOnlineDeathResult !== null
      ) {
        onlineClient.disconnectRaidQuietly();
      } else {
        onlineClient.quitRaid();
      }
    }
    onlineMode = false;
    onlineOutcomeConfirmed = false;
    pendingOnlineDeathResult = null;
    lastCapturedSimTick = -1;
    cachedNetStatus = null;
    cachedCooldowns = emptyCooldowns;
    if (mapWorld.activeMapId !== mapWorld.defaultMapId) {
      mapWorld.switchToCachedMap(mapWorld.defaultMapId, { reloadSimLevel: true });
    }
    paused = false;
    phase = 'pick';
    openChestIdx = null;
    openBodyIdx = null;
    openPileIdx = null;
    bagOpen = false;
    spectateActorId = null;
    lastSpectateActorId = null;
    giveUpHoldTicks = 0;
    prevSeamStates.clear();
    seamPulseTimers.clear();
    seamRingTimers.clear();
    actorView.clearCorrections();
    input.setEnabled(false);
    floatText.clear();
    botNameplates.clear();
    minimap.clearPings();
    audio.play('ui_click', { volume: 0.75 });
  };

  const setPaused = (next: boolean) => {
    if (phase !== 'playing') return;
    paused = next;
    input.setEnabled(!paused);
    audio.play('ui_click', { volume: 0.65 });
  };

  const setControlScheme = (scheme: ControlScheme, showToast = true) => {
    input.setControlScheme(scheme);
    if (metaBackend.getSnapshot().settings.controlScheme !== scheme) {
      metaBackend.updateSettings({ controlScheme: scheme });
    }
    if (showToast) {
      showBanner(
        scheme === 'moba'
          ? 'CONTROLS · MOBA (RMB MOVE · LMB ATTACK · QWER · 1–4)'
          : 'CONTROLS · CLASSIC WASD (WASD · LMB/RMB · 1–4)',
        1.8
      );
    }
  };

  const toggleControlScheme = () => {
    setControlScheme(input.getControlScheme() === 'moba' ? 'wasd' : 'moba', true);
  };

  // One path for key 1-4 and a click (SPEC-0013): USE_UTILITY on worn utility_{i+1}, the sim decides what it does.
  const useConsumableSlot = (slotIndex: number): boolean => {
    if (phase !== 'playing' || heroId < 0) return false;
    if (useBeltSlot(slotIndex, cachedInventory, dispatchRaidAction)) return true;
    audio.play('ui_click', { volume: 0.35 });
    return false;
  };

  const buildMobaContext = (hero: ActorSnapshot): MobaWorldContext => ({
    hero,
    actors: cachedActors,
    heroTeam,
    heroClass: currentClass,
    isVisible: (actor) => isStructureActor(actor)
      ? sim.lineClear(hero.x, hero.y + 1, hero.z, actor.x, actor.y + 1, actor.z, 0.05)
      : actorVisMap.get(actor.id) !== false &&
        (mapWorld.losOcclusion?.sampleVisibility(actor.x, actor.z) ?? 1) > 0.08,
    lineClear: (x0, y0, z0, x1, y1, z1, r) => sim.lineClear(x0, y0, z0, x1, y1, z1, r),
  });

  const input = new UnifiedInput(renderer.domElement, {
    groundHeight,
    onInteract: handleInteract,
    onInteractRelease: handleInteractRelease,
    onSpectateCycle: cycleSpectator,
    onUseConsumable: (slotIdx) => {
      if (phase === 'pick') {
        const classes: PlayerClassId[] = ['player', 'z_archer', 'wizard'];
        if (classes[slotIdx]) startRaid(classes[slotIdx]);
        return;
      }
      useConsumableSlot(slotIdx);
    },
    onToggleCameraTuner: () => {
      cameraTuner.toggleOpen();
    },
    isCameraOrbitUnlocked: () => cameraTuner.isOrbitUnlocked(),
    onToggleBag: () => {
      bagOpen = !bagOpen;
      if (!bagOpen) {
        openChestIdx = null;
        openBodyIdx = null;
        openPileIdx = null;
      }
    },
    onPause: () => {
      setPaused(!paused);
    },
    onToggleMute: () => {
      const next = !audio.isMuted();
      audio.setMuted(next);
      showBanner(next ? 'AUDIO · MUTED' : 'AUDIO · UNMUTED', 1.2);
    },
    onQuickSwapClass: (idx) => {
      const classes: PlayerClassId[] = ['player', 'z_archer', 'wizard'];
      if (phase === 'pick' && classes[idx]) startRaid(classes[idx]);
    },
    onUseUtility: (beltIdx) => {
      if (phase === 'pick') {
        const classes: PlayerClassId[] = ['player', 'z_archer', 'wizard'];
        if (classes[beltIdx]) startRaid(classes[beltIdx]);
        return;
      }
      useConsumableSlot(beltIdx);
    },
    onZoomDelta: (delta) => {
      if (usesModernPolish || cameraTuner.isOpen()) {
        cameraTuner.applyZoomDelta(delta);
      } else {
        camZoomTarget = Math.max(CAM_ZOOM_MIN, Math.min(CAM_ZOOM_MAX, camZoomTarget + delta));
      }
    },
  });

  const minimap = new TacticalMinimap(uiRoot, mapWorld.visualManifest, input.isTouchMode);
  mapWorld.attachMinimap(minimap);
  // Playtest item 9: the full map (M); a click marks the spot on every squadmate's maps (the raid host relays it).
  const sendSquadPing = (x: number, z: number) => {
    minimap.addPing(x, z, 'team');
    if (onlineClient.isInRaid()) onlineClient.sendTeamPing(x, z);
    audio.play('ui_click', { volume: 0.8 });
  };
  const fullMap = new FullTacticalMap(uiRoot, sendSquadPing);
  const setFullMapOpen = (on: boolean) => {
    if (on) fullMap.setManifest(mapWorld.visualManifest);
    fullMap.setOpen(on && phase === 'playing');
  };
  if (input.isTouchMode) {
    minimap.element.addEventListener('click', () => setFullMapOpen(true));
  }

  let switchingMap = false;
  let syncMapDropdown: () => void = () => {}; // the top map drop-down, once mounted
  const switchActiveMap = async (nextMap: MapId): Promise<void> => {
    if (nextMap === mapWorld.activeMapId || switchingMap) return;
    switchingMap = true;
    resetTacticalAudio();
    try {
      await mapWorld.switchToMap(nextMap, { reloadSimLevel: true });
      mapWorld.defaultMapId = mapWorld.activeMapId; // local raids now start on the picked map
      const manifest = mapWorld.visualManifest;
      applyMapAtmosphere(manifest);
      const sy = sampleGroundHeight(manifest, manifest.playerStart.x, manifest.playerStart.z);
      camLook.set(manifest.playerStart.x, sy, manifest.playerStart.z);
      lastHeroX = manifest.playerStart.x;
      lastHeroZ = manifest.playerStart.z;
      renderFrame(FIXED_DT);
      showBanner(`MAP LOADED · ${mapWorld.activeMapTitle}`, 1.8);
    } catch (err) {
      showBanner(`FAILED TO LOAD MAP ${nextMap}: ${String(err)}`, 2.5);
    } finally {
      switchingMap = false;
      syncMapDropdown(); // a pick from the Dive tab must show on the drop-down too
    }
  };

  // Apply persisted UserSettings (Control Scheme, Keybinds, Audio, Graphics, Accessibility) live
  let hudRef: RaidHud | null = null;
  const applyMetaSettings = (snap = metaBackend.getSnapshot()) => {
    const st = snap.settings;
    if (!urlParams.has('controls')) {
      input.setControlScheme(st.controlScheme);
    }
    input.setKeybinds(st.keybinds);
    hudRef?.syncKeybinds(st.keybinds);
    audio.setMuted(st.audio.muted);
    audio.setMasterVolume((st.audio.masterVolume / 100) * (st.audio.sfxVolume / 100));
    if (!urlParams.has('style')) {
      document.documentElement.dataset.theme = st.graphics.theme;
    }
    document.documentElement.classList.toggle('reduced-motion', st.accessibility.reducedMotion);
    document.documentElement.classList.toggle('high-contrast', st.accessibility.highContrastHud);
    botConfig = { ...snap.botConfig };
  };
  applyMetaSettings();
  metaBackend.subscribe((snap) => applyMetaSettings(snap));

  const defaultServerUrl =
    urlParams.get('server')?.trim() ||
    (() => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const port = window.location.port;
      if (port === '5173' || port === '4173') {
        return `ws://${window.location.hostname || '127.0.0.1'}:8080/ws/lobby`;
      }
      return `${proto}//${window.location.host}/ws/lobby`;
    })();

  const injectedAuth = readInjectedServerAuth(window.location.origin);

  // Light and air belong to the map: its world kit's, or else the art theme's.
  let air = resolveAtmosphere(mapWorld.visualManifest, theme);
  let airManifest: CompiledVisualManifest | null = null;
  let skyEnv: SkyEnvironment | null = null;
  const applyMapAtmosphere = (manifest: CompiledVisualManifest): void => {
    air = resolveAtmosphere(manifest, theme);
    airManifest = manifest;
    scene.background = new THREE.Color(air.background);
    if (!overviewMode) {
      scene.fog = new THREE.Fog(air.fogColor, air.fogNear, air.fogFar);
    }
    hemi.color.set(air.hemiSky);
    hemi.groundColor.set(air.hemiGround);
    hemi.intensity = air.hemiIntensity;
    sun.color.set(air.sunColor);
    sun.intensity = air.sunIntensity;
    renderer.toneMappingExposure = air.exposure;
    camera.far = air.cameraFar;
    camera.updateProjectionMatrix();
    fog.setTorchFog(air.torchFog);
    fog.setHeroLightScale(air.heroLightScale);
    fog.setSightRadius(air.sightRadius);
    postFx?.setLook({
      bloomThreshold: air.bloomThreshold,
      bloomStrength: air.bloomStrength,
      vignette: air.vignette,
      tiltShift: air.tiltShift,
    });
    skyEnv?.dispose();
    skyEnv = air.skyLight > 0 ? createSkyEnvironment(renderer, air.hemiSky, air.fogColor, air.hemiGround) : null;
    scene.environment = skyEnv ? skyEnv.texture : null;
    scene.environmentIntensity = air.skyLight;
  };
  // A map with its own world kit starts in that kit's light; the rest keep the bootstrap lighting above.
  if (mapWorld.visualManifest.visualKit || (theme.id === 'chiaroscuro' && frontierKind(mapWorld.visualManifest.name))) {
    applyMapAtmosphere(mapWorld.visualManifest);
  } else {
    airManifest = mapWorld.visualManifest;
  }

  const hud = new RaidHud(uiRoot, input, {
    initialMapId,
    initialModelPack,
    onMapChange: (nextMap) => {
      void switchActiveMap(nextMap);
    },
    onModelPackChange: (nextPack) => {
      void actorView.setHeroModelPack(nextPack).then(() => renderFrame(FIXED_DT));
    },
    onSelectClass: (cid) => startRaid(cid),
    onBotConfigChange: (next) => {
      botConfig = { ...next };
    },
    onDiveAgain: () => returnToMainMenu(),
    onRestartRaid: () => {
      if (onlineMode) {
        returnToMainMenu();
      } else {
        startRaid(currentClass);
      }
    },
    onReturnToMenu: () => returnToMainMenu(),
    onTogglePause: () => setPaused(!paused),
    onToggleMute: () => {
      const next = !audio.isMuted();
      audio.setMuted(next);
    },
    onToggleControlScheme: toggleControlScheme,
    onUseConsumable: (slotIdx) => useConsumableSlot(slotIdx),
    onToggleCameraTuner: () => {
      cameraTuner.toggleOpen();
    },
    onToggleBag: () => {
      bagOpen = !bagOpen;
      if (!bagOpen) {
        openChestIdx = null;
        openBodyIdx = null;
        openPileIdx = null;
      }
    },
    onInteract: handleInteract,
    onGiveUpHold: (held) => {
      giveUpPointerHeld = held && phase === 'playing' && Boolean(cachedRaidStatus?.heroDowned);
    },
    onRefusalCue: () => audio.play('ui_error', { volume: 0.5 }),
    onSpectateCycle: (delta) => cycleSpectator(delta),
    onLeaveSpectate: () => {
      spectateActorId = null;
      pendingOnlineDeathResult = null;
      finalizeRaidOutcome('fallen');
      if (onlineMode && (onlineClient.isInRaid() || onlineClient.isReconnectingRaid())) {
        onlineClient.disconnectRaidQuietly();
      }
    },
    onTakeChestItem: (chestIdx, slot) => {
      dispatchRaidAction(RAID_OP.TAKE, RAID_PLACE.CHEST, chestIdx, slot, -1, 0);
      audio.play('loot_equip', { volume: 0.8 });
    },
    onTakeBodyItem: (bodyIdx, slot) => {
      dispatchRaidAction(RAID_OP.TAKE, RAID_PLACE.BODY, bodyIdx, slot, -1, 0);
      audio.play('loot_equip', { volume: 0.8 });
    },
    onTakePileItem: (pileIdx, slot) => {
      dispatchRaidAction(RAID_OP.TAKE, RAID_PLACE.PILE, pileIdx, slot, -1, 0);
      audio.play('loot_equip', { volume: 0.8 });
    },
    onEquipBagSlot: (bagSlot, toWorn) => {
      dispatchRaidAction(RAID_OP.EQUIP, RAID_PLACE.BAG, bagSlot, toWorn ?? -1, -1, 0); // the dropped-on slot (SPEC-0018)
    },
    onUnequipWornSlot: (wornSlotIdx, toBag) => {
      dispatchRaidAction(RAID_OP.UNEQUIP, RAID_PLACE.WORN, wornSlotIdx, toBag ?? -1, -1, 0);
      audio.play('ui_click', { volume: 0.65 });
    },
    onDropBagSlot: (bagSlot) => {
      dispatchRaidAction(RAID_OP.DROP, RAID_PLACE.BAG, bagSlot, -1, -1, 0);
      audio.play('ui_click', { volume: 0.65 });
    },
    onDropWornSlot: (wornSlotIdx) => {
      dispatchRaidAction(RAID_OP.DROP, RAID_PLACE.WORN, wornSlotIdx, -1, -1, 0);
      audio.play('ui_click', { volume: 0.65 });
    },
    onSplitBagSlot: (bagSlot, targetSlot, count) => {
      dispatchRaidAction(RAID_OP.SPLIT, RAID_PLACE.BAG, bagSlot, targetSlot, -1, count);
      audio.play('ui_click', { volume: 0.65 });
    },
    onMergeBagSlot: (fromSlot, toSlot, count) => {
      dispatchRaidAction(RAID_OP.MERGE, RAID_PLACE.BAG, fromSlot, toSlot, -1, count);
      audio.play('ui_click', { volume: 0.65 });
    },
    onSortBag: () => {
      dispatchRaidAction(RAID_OP.SORT, RAID_PLACE.BAG, 0, -1, -1, 0);
      audio.play('ui_click', { volume: 0.65 });
    },
    onCloseChest: () => {
      if (openChestIdx !== null) {
        dispatchRaidAction(RAID_OP.CLOSE, RAID_PLACE.CHEST, openChestIdx, -1, -1, 0);
      }
      if (openBodyIdx !== null) {
        dispatchRaidAction(RAID_OP.CLOSE, RAID_PLACE.BODY, openBodyIdx, -1, -1, 0);
      }
      openChestIdx = null;
      openBodyIdx = null;
      openPileIdx = null;
      bagOpen = false;
    },
    online: {
      onConnect: (serverUrl, callsign, joinCode, authToken) => {
        onlineClient.connectLobby(serverUrl, callsign, joinCode, authToken);
      },
      onDisconnect: () => {
        onlineClient.disconnectAll();
      },
      onSetClass: (cid) => {
        currentClass = cid;
        onlineClient.setClass(cid);
      },
      onSetPreset: (preset) => {
        onlineClient.setLobbyPreset(preset);
      },
      onInvite: (name) => {
        onlineClient.invite(name);
      },
      onAcceptInvite: (from) => {
        onlineClient.acceptInvite(from);
      },
      onDeclineInvite: (from) => {
        onlineClient.declineInvite(from);
      },
      onLeaveSquad: () => {
        onlineClient.leaveSquad();
      },
      onSetReady: (on, fill, preset) => {
        onlineClient.setReady(on, fill, preset);
      },
    },
    defaultServerUrl,
    autoOpenOnline: urlParams.has('server') || injectedAuth?.mode === 'supabase',
    metaBackend,
    onQuickDive: (cid, nextMap, bots) => {
      void quickDive(cid, nextMap, bots);
    },
    onToggleColliders: () => {
      mapWorld.debugOverlay.toggle();
    },
    onTestAudio: () => {
      void audio.unlock();
      audio.play('loot_equip', { volume: 0.9 });
    },
  });
  hud.setBotConfig(botConfig);
  hud.setActionTuning(actionTuning);
  // SPEC-0017: refusals pin above their control, ends feed the action bar. `processEvents` only calls in.
  const moveRolesByKind = new Map<string, ReadonlyMap<string, KitRole>>();
  const raidFeedback = new RaidFeedback({
    hud,
    root: uiRoot,
    heroId: () => heroId,
    moveRoles: () => moveRolesByKind.get(currentClass) ?? moveRolesByKind.set(currentClass, buildMoveRoles(posesBundleText, currentClass)).get(currentClass)!,
    moveName: (id) => sim.getMoveName(id),
    roster: () => cachedPlayers,
    className: () => CLASS_META[currentClass].title,
    touch: input.isTouchMode,
    inventory: () => cachedInventory,
    utilityCooldown: () => cachedCooldowns.utility ?? 0,
  });

  const closeInRaidDrawers = (): boolean => {
    if (openChestIdx === null && openBodyIdx === null && openPileIdx === null && !bagOpen) {
      return false;
    }
    if (openChestIdx !== null) {
      dispatchRaidAction(RAID_OP.CLOSE, RAID_PLACE.CHEST, openChestIdx, -1, -1, 0);
    }
    if (openBodyIdx !== null) {
      dispatchRaidAction(RAID_OP.CLOSE, RAID_PLACE.BODY, openBodyIdx, -1, -1, 0);
    }
    openChestIdx = null;
    openBodyIdx = null;
    openPileIdx = null;
    bagOpen = false;
    return true;
  };

  const quickDive = async (
    cid: PlayerClassId,
    targetMapId?: MapId,
    overrideBots?: BotRaidConfig,
    skipDeploy = false
  ): Promise<void> => {
    metaBackend.setClass(playerClassToServer(cid));
    if (targetMapId && targetMapId !== mapWorld.activeMapId) {
      metaBackend.setActiveMap(targetMapId);
      await switchActiveMap(targetMapId);
    }
    hud.openMetaTab('dive');
    startRaid(cid, overrideBots, skipDeploy);
  };

  // Top-centre map drop-down: in a raid it restarts the raid on the picked map, otherwise it just loads it.
  hudRef = hud;
  hud.syncKeybinds(metaBackend.getSnapshot().settings.keybinds);
  const mapDropdown = mountMapDropdown(uiRoot, {
    getActiveMap: () => mapWorld.activeMapId,
    onPick: (nextMap) => {
      if (onlineMode) {
        showBanner('LEAVE THE ONLINE RAID TO CHANGE MAPS', 2.2);
        mapDropdown.sync();
        return;
      }
      const snap = metaBackend.getSnapshot();
      const me = snap.squad.find((m) => m.name === snap.save.callsign);
      if (snap.mode === 'online' && snap.squad.length > 1 && me && !me.leader) {
        showBanner('ONLY THE PARTY LEADER CAN SELECT THE MAP', 2.2);
        mapDropdown.sync();
        return;
      }
      if (phase === 'pick') {
        metaBackend.setActiveMap(nextMap);
        void switchActiveMap(nextMap).then(() => mapDropdown.sync());
      } else {
        void quickDive(currentClass, nextMap, botConfig).then(() => mapDropdown.sync());
      }
    },
  });
  const syncMapDropdownAccess = (snap = metaBackend.getSnapshot()) => {
    const me = snap.squad.find((m) => m.name === snap.save.callsign);
    const lockedByLeader = snap.mode === 'online' && snap.squad.length > 1 && Boolean(me && !me.leader);
    mapDropdown.setDisabled(lockedByLeader, 'Only the party leader can change the map');
    if (snap.mode === 'online' && lockedByLeader && snap.activeMap && mapWorld.activeMapId !== snap.activeMap && phase === 'pick') {
      void switchActiveMap(snap.activeMap);
    }
    mapDropdown.sync();
  };
  syncMapDropdown = () => mapDropdown.sync();
  syncMapDropdownAccess();
  metaBackend.subscribe((snap) => syncMapDropdownAccess(snap));

  // Single authoritative keyboard handler for Esc, F3 Debug Quick-Dive, M Mute, and Step-1 Class Picker keys
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'F3') {
      e.preventDefault();
      hud.toggleDebugQuickDive();
      return;
    }
    if (e.code === 'Escape') {
      if (hud.handleMetaEscape()) {
        e.preventDefault();
        return;
      }
      if (cameraTuner.isOpen()) {
        e.preventDefault();
        cameraTuner.setOpen(false);
        return;
      }
      if (fullMap.isOpen()) {
        e.preventDefault();
        setFullMapOpen(false);
        return;
      }
      if (phase === 'playing') {
        e.preventDefault();
        if (closeInRaidDrawers()) {
          return;
        }
        setPaused(!paused);
      }
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const keybinds = metaBackend.getSnapshot().settings.keybinds;
    if (e.code === keybinds.map && phase === 'playing' && !e.repeat) {
      e.preventDefault();
      setFullMapOpen(!fullMap.isOpen());
      return;
    }
    if (e.code === keybinds.mute && phase === 'playing') {
      const next = !audio.isMuted();
      audio.setMuted(next);
      showBanner(next ? 'AUDIO · MUTED' : 'AUDIO · UNMUTED', 1.2);
      return;
    }
    if (phase === 'pick' && hud.isClassPickerOpen()) {
      if (e.code === 'Digit1') {
        metaBackend.setClass('sword');
        hud.openMetaTab('dive');
      } else if (e.code === 'Digit2') {
        metaBackend.setClass('archer');
        hud.openMetaTab('dive');
      } else if (e.code === 'Digit3') {
        metaBackend.setClass('wizard');
        hud.openMetaTab('dive');
      }
    } else if ((phase === 'extracted' || phase === 'fallen') && (e.code === 'Space' || e.code === 'Enter')) {
      returnToMainMenu();
    }
  });

  // Process discrete combat_core events
  const reviveRings = new ReviveRings(downedTuning.reviveChannelTicks, downedTuning.executeChannelTicks);
  const executeChannels = new ExecuteChannels(downedTuning.executeChannelTicks, REVIVE_STALE_MARGIN_TICKS);
  scene.add(reviveRings.group);

  const isBaseHero = (a: ActorSnapshot | undefined) =>
    !!a && a.team >= 1 && !!heroClassOf(a.kind) && actorView.getHeroModelPack() === 'base';

  const processEvents = (events: SimEvent[], actors: ActorSnapshot[], previous: ActorSnapshot[]) => {
    const byId = new Map<number, ActorSnapshot>();
    for (const a of actors) {
      byId.set(a.id, a);
      // Play the swing or shot at release, never on a cancelled wind-up.
      if (!a.active || a.moveFrame !== a.moveActiveStart || a.moveId < 0 || !a.basicRecovery) continue;
      const prev = previous.find(p => p.id === a.id);
      if (!prev?.basicWindupLeft || prev.moveId !== a.moveId) continue;
      const cue = pickMoveStartCue(a.kind, a.team, a.moveName, isBaseHero(a));
      if (cue) audio.playWorld(cue.cue, a.x, a.z, { ...cue, local: a.id === heroId });
    }
    let kicked = false;
    const listener = byId.get(spectateActorId ?? heroId);
    if (listener) audio.setListenerPos(listener.x, 1.1, listener.z);

    for (const ev of events) {
      if (feelTrace.on) setTraceCause(ev);
      const actor = byId.get(ev.actor);
      const other = byId.get(ev.other);
      const ex = actor ? actor.x : ev.x;
      const ez = actor ? actor.z : ev.z;

      switch (ev.type) {
        case EV.MOVE_START: {
          const moveName = sim.getMoveName(ev.move);
          const mLow = moveName.toLowerCase();
          if (ev.actor === heroId && moveName === DRINK_MOVE) {
            // An earlier auto-attack must not cancel the drink on the next frame.
            // Leave plain movement alone; a new attack order can still interrupt it.
            const orders = input.getMobaController();
            if (orders.getOrderKind() === 'attack_target' || orders.getOrderKind() === 'attack_move') orders.stop();
          }

          // Per-class / per-move cue selection lives in feedback/combatSfx.ts (unit tested).
          const startCue = pickMoveStartCue(actor?.kind ?? '', actor?.team ?? 0, moveName, isBaseHero(actor));
          if (startCue && !actor?.basicWindupLeft && !tactical.warn(ev.actor, moveName, heroTeam)) {
            audio.playWorld(startCue.cue, ex, ez, { ...startCue, local: !actor || actor.id === heroId });
          }
          if (mLow.includes('roar')) {
            vfx.spawnShockwaveRing(ex, ez, 4.5, '#ff4d6d');
          }
          break;
        }

        case EV.HIT: {
          const target = other ?? actor;
          const attacker = actor;
          const tx = target ? target.x : ev.x;
          const tz = target ? target.z : ev.z;
          const dmg = Math.round(ev.damage || ev.value);
          const heavy = dmg >= 140 || ev.reaction >= 2;
          const isPlayerHit = target?.id === heroId;
          const moveName = sim.getMoveName(ev.move);

          const hitDx = attacker ? tx - attacker.x : 0;
          const hitDz = attacker ? tz - attacker.z : 1;

          if (target) {
            actorView.triggerHitFlash(target.id, heavy ? 3 : 2, heavy ? -0.45 : -0.3);
            if (!heroClassOf(target.kind)) actorView.triggerHitstop(target.id, heavy ? 'heavy' : 'light');
          }
          if (attacker) {
            if (attacker.id === heroId && !isPlayerHit) {
              damageDealt += dmg;
            }
            // Delayed impacts cannot freeze an unrelated cast or stack
            // camera impulses for every victim of the same area effect.
            if (!kicked && (isPlayerHit || (attacker.id === heroId && heavy))) {
              kicked = true;
              vfx.triggerCameraKick(hitDx, hitDz, heavy ? 0.1 : 0.03);
            }
          }

          const ground = target?.y ?? groundHeight(tx, tz);
          vfx.spawnImpactBurst(tx, ground + 1.15, tz, hitDx, hitDz, heavy ? 'heavy' : 'light');
          floatText.spawn(
            heavy && !isPlayerHit ? `${dmg}!` : `${dmg}`,
            tx,
            ground + 1.75,
            tz,
            isPlayerHit ? 'stagger' : heavy ? 'crit' : 'normal',
            hitDx,
            hitDz
          );
          const hitCue = pickHitCue(moveName, heavy, isPlayerHit, target?.kind ?? '');
          audio.playWorld(hitCue.cue, tx, tz, { ...hitCue, local: isPlayerHit || !attacker || attacker.id === heroId });
          break;
        }

        case EV.BLOCKED: {
          const target = other ?? actor;
          if (target) {
            const bdx = actor ? target.x - actor.x : 0;
            const bdz = actor ? target.z - actor.z : 1;
            vfx.spawnImpactBurst(target.x, target.y + 1.15, target.z, bdx, bdz, 'blocked');
            floatText.spawn('BLOCKED', target.x, target.y + 1.8, target.z, 'blocked', bdx, bdz);
            audio.playWorld('block_clang', target.x, target.z, { volume: 0.9 });
          }
          break;
        }

        case EV.GUARD_BREAK: {
          const target = other ?? actor;
          if (target) {
            const gdx = actor ? target.x - actor.x : 0;
            const gdz = actor ? target.z - actor.z : 1;
            actorView.triggerHitFlash(target.id, 3, -0.52);
            actorView.triggerHitstop(target.id, 'break');
            vfx.spawnImpactBurst(target.x, target.y + 1.2, target.z, gdx, gdz, 'break');
            floatText.spawn('GUARD BREAK!', target.x, target.y + 1.95, target.z, 'guard_break', gdx, gdz);
            audio.playWorld('guard_break', target.x, target.z, { volume: 1.0, priority: true });
          }
          break;
        }

        case EV.KO: {
          const victim = actor;
          if (victim && isStructureActor(victim)) {
            if (ev.detail !== -999) {
              floatText.spawn('DESTROYED', victim.x, victim.y + 2, victim.z, 'stagger');
              vfx.spawnShockwaveRing(victim.x, victim.z, victim.hurtRadius ?? 2, '#eb9550');
            }
            break;
          }
          // Only the hero's own KOs count (EV_KO's other is the killer, or a downed player's downer): a teammate's or
          // a bot's kill is not the hero's.
          const heroKill = ev.other === heroId;
          if (ev.detail === -999) {
            if (heroKill && victim && victim.team !== heroTeam && victim.kind !== 'dummy') {
              kills = Math.max(0, kills - 1);
            }
            break;
          }
          if (victim) {
            if (heroKill && victim.team !== heroTeam && victim.kind !== 'dummy') {
              kills++;
              if (victim.team >= 1) {
                playerKills++;
              } else {
                monsterKillsByKind[victim.kind] = (monsterKillsByKind[victim.kind] ?? 0) + 1;
              }
            }
            actorView.triggerHitstop(victim.id, 'break');
            vfx.spawnShockwaveRing(victim.x, victim.z, 2.2, '#e63946');
            const isRivalRaider = victim.team >= 1 && victim.team !== heroTeam;
            floatText.spawn(
              victim.kind === 'bellwarden'
                ? 'BOSS SLAIN!'
                : isRivalRaider
                  ? 'RAIDER SLAIN!'
                  : 'SLAIN',
              victim.x,
              victim.y + 1.9,
              victim.z,
              'stagger'
            );
            audio.playWorld('enemy_ko', victim.x, victim.z, { volume: 0.95 });
            if (victim.kind === 'bellwarden') {
              const name = hasIceElves(mapWorld.visualManifest) ? 'FROSTVEIL KEEPER' : 'BELLWARDEN';
              showBanner(`${name} SLAIN · CLAIM THE VAULT & EXTRACT!`, 3.2);
            } else if (isRivalRaider) {
              const rivalEntry = cachedPlayers.find((p) => p.actorId === victim.id);
              showBanner(`${rivalEntry?.name ?? 'RIVAL RAIDER'} ELIMINATED · LOOT THEIR BODY!`, 2.4);
            }
          }
          break;
        }

        case EV.HEAL: {
          if (actor && actorVisMap.get(actor.id) !== false) {
            // SPEC-0002: a drink's commit floats the dose it committed (the bar's ghost shows it coming in) and gets
            // the glow chime, green motes from the feet and, on touch, a light rumble; an instant heal floats its gain.
            const heal = healPresentation(ev);
            // A full-health instant heal can also report zero gain and a nonzero nominal dose.
            if (heal.amount <= 0 || (heal.regen && sim.getMoveName(ev.move) !== DRINK_MOVE)) break;
            floatText.spawn(`+${heal.amount}`, actor.x, actor.y + 1.8, actor.z, 'heal');
            if (heal.regen) {
              audio.playWorld('potion_glow', actor.x, actor.z, { volume: 0.85 });
              vfx.spawnGearSwapBurst(actor.x, actor.y + 0.25, actor.z, REGEN_GREEN);
              if (actor.id === heroId) {
                drinkWatch.noteCommit();
                drinkRumble(input.isTouchMode);
              }
            } else {
              vfx.spawnShockwaveRing(actor.x, actor.z, 1.05, '#68f7bd');
            }
          }
          break;
        }

        case EV.REGEN_TICK: {
          // SPEC-0002: once a second of regen, a faint green ring at the drinker's feet; the hero hears a quiet shimmer.
          if (actor && actorVisMap.get(actor.id) !== false) {
            vfx.spawnShockwaveRing(actor.x, actor.z, 0.95, REGEN_GREEN, 0.6, 0.35);
            if (actor.id === heroId) audio.play('regen_shimmer', { volume: 0.55 });
          }
          break;
        }

        case EV.GADGET: {
          tactical.gadget(ev, sim.getGadgets?.() ?? []);
          break;
        }

        case EV.HAZARD_BURST: {
          const y = groundHeight(ev.x, ev.z);
          vfx.spawnHazardBurst(ev, sim.getMoveName(ev.move), y, actor?.team === heroTeam);
          audio.playWorld('spell_nova', ev.x, ev.z, { volume: 0.95 });
          break;
        }

        case EV.SEAM_CHARGE: {
          const sm = cachedSeams.find((s) => Math.hypot(s.x - ev.x, s.z - ev.z) < 4.0);
          if (sm) prevSeamStates.set(sm.index, SEAM_STATE.CHARGING);
          triggerPortalChargeAlert(ev.x, ev.z, sm ? sm.index : null);
          break;
        }

        case EV.SEAM_OPEN: {
          seamsTorn++;
          const sm = cachedSeams.find((s) => Math.hypot(s.x - ev.x, s.z - ev.z) < 4.0);
          if (sm) {
            prevSeamStates.set(sm.index, SEAM_STATE.OPEN);
            seamPulseTimers.delete(sm.index);
          }
          vfx.spawnShockwaveRing(ev.x, ev.z, sm?.extractRadiusM ?? 3.8, '#4ec28c');
          audio.playWorld('tear_open', ev.x, ev.z, {
            volume: 1.0,
            maxDistM: sm?.twoStage ? 180 : undefined,
            occluded: sm?.twoStage ? false : undefined,
          });
          if (sm?.twoStage) {
            audio.playPortalBeacon(ev.x, ev.z, { mode: 'stabilized', maxDistM: 180 });
            seamRingTimers.set(sm.index, elapsed);
          }
          showBanner(
            sm?.twoStage
              ? 'EXTRACTION PORTAL STABILIZED · TOUCH [F] FOR 5s TO PORT OUT!'
              : 'EXTRACTION RIFT OPEN · STEP INSIDE TO ESCAPE!',
            3.2
          );
          break;
        }

        case EV.SEAM_CHANNEL: {
          tactical.seamStart(ev, cachedSeams);
          break;
        }

        case EV.SEAM_CHANNEL_END: {
          tactical.seamEnd(ev, cachedSeams);
          raidFeedback.seamChannelEnd(ev, heroId); // the action bar names the cause (SPEC-0017)
          break;
        }

        case EV.SEAM_SHUT: {
          showBanner('EXTRACTION RIFT COLLAPSED', 2.0);
          break;
        }

        case EV.SEAM_READY: {
          showBanner('EXTRACTION RIFTS UNLOCKED · SEEK GREEN MARKERS', 2.6);
          break;
        }

        case EV.DOWN: {
          const victim = actor;
          if (victim) actorView.markDown(victim.id, ev.tick);
          if (victim) {
            if (victim.id === heroId) {
              showBanner('DOWNED · CRAWL TO COVER OR CALL SQUAD FOR REVIVE', 3.0);
              audio.play('player_hurt', { volume: 1.0, priority: true });
            } else if (victim.team === heroTeam) {
              const allyEntry = cachedPlayers.find((p) => p.actorId === victim.id);
              showBanner(`${allyEntry?.name ?? 'SQUADMATE'} DOWNED · HOLD [F] TO REVIVE!`, 2.8);
              bannerReviveTargetId = victim.id;
            }
            if (victim.id !== heroId) {
              // Allies and rivals hear the vocal and the floor thud where the body is (heard within range).
              audio.playWorld('player_hurt', victim.x, victim.z, { volume: 0.9, priority: victim.team === heroTeam });
              audio.playWorld('knockdown', victim.x, victim.z, { volume: 0.7 });
            }
          }
          break;
        }

        case EV.REVIVE: {
          // The reviver kneels into the channel; every client sees the ring on the downed ally and hears the cast start.
          actorView.startRevive(ev.actor, ev.other, ev.tick);
          raidFeedback.reviveStart(ev);
          if (other) {
            vfx.spawnShockwaveRing(other.x, other.z, 1.2, '#ffd166', 0.45, 0.2);
            tactical.reviveStart(ev);
            reviveRings.start(other.id, other.x, other.z, ev.tick);
          }
          break;
        }

        case EV.REVIVED: {
          actorView.markGetUp(ev.actor, ev.tick);
          if (actor) {
            floatText.spawn('REVIVED!', actor.x, actor.y + 1.9, actor.z, 'heal');
            tactical.revived(ev);
            if (actor.id === heroId) {
              showBanner('BACK IN THE FIGHT!', 2.0);
            }
          }
          break;
        }

        case EV.REVIVE_END: {
          tactical.reviveEnd(ev);
          actorView.endRevive(ev.actor, ev.tick);
          reviveRings.end(ev.other, ev.detail !== 0);
          raidFeedback.reviveEnd(ev); // the action bar's interrupted bar names the cause (SPEC-0017)
          break;
        }

        case EV.EXECUTE: {
          // SPEC-0001 AC-7: the finisher's violet ring under the downed rival for every client in view, and its sound.
          if (other) {
            executeChannels.start(ev.actor, other.id, ev.tick);
            reviveRings.start(other.id, other.x, other.z, ev.tick, 'execute');
            audio.playWorld('slash_heavy', other.x, other.z, { volume: 0.85, local: ev.actor === heroId });
          }
          break;
        }

        case EV.EXECUTE_END: {
          executeChannels.end(ev.actor);
          reviveRings.end(ev.other, ev.detail !== 0, 'execute');
          if (ev.detail === 0 && other) audio.playWorld('impact_heavy', other.x, other.z, { volume: 1.0 });
          const cut = executeEndBanner(ev.detail);
          if (ev.actor === heroId && cut) showBanner(cut, 1.8);
          break;
        }

        case EV.DOWN_OUT: {
          if (ev.actor === heroId) {
            const killer = cachedPlayers.find((p) => p.actorId === ev.other);
            showBanner(downOutBanner(ev.detail, killer?.name ?? null), 2.4);
          }
          break;
        }

        case EV.SEARCH_REVEAL: {
          if (ev.actor === heroId) {
            audio.play('ui_click', { volume: 0.35, pitchJitter: 0.12 });
          }
          break;
        }

        // SPEC-0017: refusals pin a toast above the control the player used, never a centre banner.
        case EV.MANA_BLOCKED: {
          if (ev.actor === heroId) raidFeedback.manaBlocked(ev);
          break;
        }

        case EV.DODGE_FAILED: {
          if (ev.actor === heroId) raidFeedback.dodgeFailed(ev);
          break;
        }

        case EV.COOLDOWN_BLOCKED: {
          if (ev.actor === heroId) raidFeedback.cooldownBlocked(ev);
          break;
        }

        case EV.COMMAND_DROPPED: {
          // Only the hero's, and only EMPTY / FULL_HEALTH / DOWNED / BUSY are worded (refusalReasons.ts).
          if (ev.actor === heroId) raidFeedback.commandDropped(ev);
          break;
        }

        case EV.SEARCH_CLOSE: {
          raidFeedback.searchClose(ev, heroId);
          break;
        }

        case EV.EXTRACT: {
          const includesSelf = events.some((e) =>
            e.type === EV.EXTRACT && e.actor === heroId && e.value === ev.value && e.tick === ev.tick
          );
          tactical.extracted(ev, cachedSeams, includesSelf);
          if (ev.actor === heroId) finalizeRaidOutcome('extracted');
          break;
        }

        case EV.ITEM: {
          if (ev.actor === heroId) {
            cachedInventory = sim.getHeroInventory(heroId);
          }
          break;
        }

        case EV.ITEM_REFUSED: {
          if (ev.actor === heroId) raidFeedback.itemRefused(ev);
          break;
        }
      }
    }
    if (feelTrace.on) setTraceCause(null);
  };

  const stepOneTick = (overrideInput?: FrameInput) => {
    if (phase !== 'playing' || heroId < 0) return;
    if (onlineMode) {
      if (onlineClient.isReconnectingRaid()) {
        resetTacticalAudio();
        if (pendingOnlineDeathResult !== null) {
          // Our result is already settled and the lobby closed this raid for us: a rejoin cannot succeed.
          pendingOnlineDeathResult = null;
          spectateActorId = null;
          onlineClient.disconnectRaidQuietly();
          finalizeRaidOutcome('fallen');
          return;
        }
        showBanner('RECONNECTING TO RAID…', 0.5);
        return;
      }
      if (!onlineClient.isInRaid()) {
        resetTacticalAudio();
        return;
      }
    }
    // Snapshot previous actor transforms when sim tick advances for smooth 60 Hz -> display refresh interpolation
    const preStepTick = sim.getTick();
    if (preStepTick !== lastCapturedSimTick) {
      actorInterpolator.capture(cachedActors);
      lastCapturedSimTick = preStepTick;
    }
    const prevHero = cachedActors.find((a) => a.id === heroId);
    const scripted: FrameInput | undefined =
      scriptedInput || scriptedPress
        ? {
            ...scriptedInput,
            moveX: scriptedInput?.moveX ?? 0,
            moveZ: scriptedInput?.moveZ ?? 0,
            aimYaw: scriptedInput?.aimYaw ?? input.getAimYaw(),
            cmdMask: (scriptedInput?.cmdMask ?? 0) | scriptedPress,
          }
        : undefined;
    scriptedPress = 0;
    const frameInput =
      overrideInput ??
      scripted ??
      (spectateActorId !== null
        ? { moveX: 0, moveZ: 0, aimYaw: input.getAimYaw(), cmdMask: 0 }
        : input.sample(
            camera,
            prevHero ? prevHero.x : mapWorld.visualManifest.playerStart.x,
            prevHero ? prevHero.z : mapWorld.visualManifest.playerStart.z,
            prevHero ? buildMobaContext(prevHero) : undefined
          ));

    // Hold [F] while downed to Give Up immediately
    if (cachedRaidStatus?.heroDowned && (input.isInteractHeld() || giveUpPointerHeld)) {
      giveUpHoldTicks++;
      const needTicks = cachedRaidStatus.giveUpHoldTicks || 90;
      if (giveUpHoldTicks >= needTicks) {
        giveUpHoldTicks = 0;
        dispatchRaidAction(RAID_OP.GIVE_UP, -1, 0, -1, -1, 0);
      }
    } else {
      giveUpHoldTicks = 0;
      giveUpPointerHeld = false;
    }

    if (onlineMode) {
      cachedNetStatus = onlineClient.stepRaidTick(frameInput);
      if (cachedNetStatus && cachedNetStatus.corrections.length > 0 && spectateActorId === null) {
        actorView.applyCorrections(cachedNetStatus.corrections);
        actorInterpolator.shiftPrevious(cachedNetStatus.corrections);
      }
    } else {
      sim.setInputAndStep(heroId, frameInput);
    }
    const previous = cachedActors;
    cachedActors = sim.getActors();
    const events = sim.getEvents();
    if (feelTrace.on) setTraceTick(sim.getTick());
    processEvents(events, cachedActors, previous);
    // Release frames can fall between render snapshots when several sim ticks run together.
    vfx.syncClassReleases(cachedActors, heroTeam);

    invRefreshCounter++;
    if (invRefreshCounter >= 6 || events.length > 0) {
      invRefreshCounter = 0;
      cachedInventory = sim.getHeroInventory(heroId);
      refreshPlayerMeta();
    }
    if (manualStepMode) {
      refreshRenderSnapshots();
    }

    if (cachedRaidStatus && cachedRaidStatus.raidTickEnd > 0 && cachedRaidStatus.tick > 60) {
      if (!warned3m && cachedRaidStatus.raidTicksLeft <= 90 * 60 && cachedRaidStatus.raidTicksLeft > 30 * 60) {
        warned3m = true;
        showBanner('90 SECONDS REMAINING · REACH AN EXTRACTION RIFT!', 3.0);
      } else if (!warned1m && cachedRaidStatus.raidTicksLeft <= 30 * 60 && cachedRaidStatus.raidTicksLeft > 0) {
        warned1m = true;
        showBanner('30 SECONDS REMAINING · RIFT COLLAPSE IMMINENT!', 3.4);
      }
    }

    const hero = cachedActors.find((a) => a.id === heroId);
    if (hero) {
      const moved = Math.hypot(hero.x - lastHeroX, hero.z - lastHeroZ);
      lastHeroX = hero.x;
      lastHeroZ = hero.z;
      heroStepDist += moved;
      if (heroStepDist > 1.85) {
        heroStepDist = 0;
        audio.play('footstep_stone', { volume: 0.28, pitchJitter: 0.14 });
      }
      if (openChestIdx !== null) {
        const ch = mapWorld.visualManifest.chests[openChestIdx];
        if (ch && Math.hypot(hero.x - ch.x, hero.z - ch.z) > 2.9) {
          openChestIdx = null;
        }
      }
      if (openBodyIdx !== null) {
        const bd = cachedBodies.find((b) => b.index === openBodyIdx);
        if (!bd || Math.hypot(hero.x - bd.x, hero.z - bd.z) > 2.9) {
          openBodyIdx = null;
        }
      }
      if (openPileIdx !== null) {
        const pl = cachedPiles.find((p) => p.index === openPileIdx);
        if (!pl || pl.slots.length === 0 || Math.hypot(hero.x - pl.x, hero.z - pl.z) > 2.9) {
          openPileIdx = null;
        }
      }
    }

    const outcome = sim.getRaidOutcome(heroId);
    if (outcome === 'extracted') {
      onlineOutcomeConfirmed = true;
      pendingOnlineDeathResult = null;
      spectateActorId = null;
      finalizeRaidOutcome('extracted');
    } else if (outcome === 'fallen' || pendingOnlineDeathResult !== null) {
      const livingSquad = getLivingSquadmates();
      if (livingSquad.length > 0 && !(cachedRaidStatus?.raidOver)) {
        if (spectateActorId === null || !livingSquad.some((p) => p.actorId === spectateActorId)) {
          spectateActorId = livingSquad[0].actorId;
          openChestIdx = null;
          openBodyIdx = null;
          openPileIdx = null;
          bagOpen = false;
          showBanner(`FALLEN · SPECTATING ${livingSquad[0].name}`, 2.6);
        }
      } else {
        pendingOnlineDeathResult = null;
        spectateActorId = null;
        finalizeRaidOutcome('fallen');
      }
    }
  };

  // Visual frame update + render (interpolates smoothly between 60 Hz sim ticks for 120/144Hz monitors!)
  const renderFrame = (dt: number, interpAlpha = 1.0, skipWorldDraw = false) => {
    elapsed += dt;
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) bannerText = null;
    }

    const renderActors = actorInterpolator.interpolate(cachedActors, interpAlpha);

    const hero = renderActors.find((a) => a.id === heroId) ?? null;
    if (drinkWatch.update(hero) === 'interrupted') {
      audio.play('potion_clink', { volume: 0.8 }); // SPEC-0002: the drink was lost before its commit
      hud.flashDrinkInterrupted();
    }
    const spectateActor =
      spectateActorId !== null ? renderActors.find((a) => a.id === spectateActorId) ?? null : null;
    const camActor = spectateActorId !== null ? spectateActor : hero;
    const activeManifest = mapWorld.visualManifest;
    const activeLos = mapWorld.losOcclusion;
    if (activeManifest !== airManifest) applyMapAtmosphere(activeManifest);

    // Camera positioning (either top-down overview for Gate 2 or smooth hero/spectator follow)
    vfx.update(dt);
    vfx.getCameraKickOffset(camKick);

    if (overviewMode) {
      const cx = (activeManifest.bounds.minX + activeManifest.bounds.maxX) * 0.5;
      const cz = (activeManifest.bounds.minZ + activeManifest.bounds.maxZ) * 0.5;
      const span = Math.max(
        activeManifest.bounds.maxX - activeManifest.bounds.minX,
        activeManifest.bounds.maxZ - activeManifest.bounds.minZ
      );
      if (Math.abs(camera.fov - CAM_FOV) > 0.05) {
        camera.fov = CAM_FOV;
        camera.updateProjectionMatrix();
      }
      // High enough to hold the whole map in frame, whatever its shape and the window's.
      const halfTan = Math.tan(THREE.MathUtils.degToRad(CAM_FOV * 0.5));
      const fitZ = (activeManifest.bounds.maxZ - activeManifest.bounds.minZ) * 0.5 / halfTan;
      const fitX = (activeManifest.bounds.maxX - activeManifest.bounds.minX) * 0.5 / (halfTan * camera.aspect);
      const fitHeight = Math.min(Math.max(fitX, fitZ) * 1.06, camera.far * 0.9);
      camera.position.set(cx, Math.max(76, span * 1.65, fitHeight), cz + 0.01);
      camera.lookAt(cx, 0, cz);
      scene.fog = null;
      hemi.intensity = air.overviewHemiIntensity;
      if (activeLos) activeLos.uniforms.uLosEnabled.value = 0.0;
    } else {
      if (!scene.fog) {
        scene.fog = new THREE.Fog(air.fogColor, air.fogNear, air.fogFar);
      }
      hemi.intensity = air.hemiIntensity;
      if (activeLos) {
        activeLos.uniforms.uLosEnabled.value = activeLos.isEnabled() ? 1.0 : 0.0;
      }
      // No actor to follow (a dead hero, a spectate target not in this frame's buffer): mid-raid, hold the last
      // view; jumping to the map's start is where "Prev" used to land with nothing drawn.
      const holdView = spectateActorId !== null || phase === 'playing';
      const targetX = camActor ? camActor.x : holdView ? camLook.x : activeManifest.playerStart.x;
      const targetY = camActor
        ? camActor.y
        : holdView
          ? camLook.y
          : sampleGroundHeight(activeManifest, activeManifest.playerStart.x, activeManifest.playerStart.z);
      const targetZ = camActor ? camActor.z : holdView ? camLook.z : activeManifest.playerStart.z;
      if (spectateActorId !== lastSpectateActorId) {
        resetTacticalAudio();
        if (camActor) {
          camLook.set(targetX, targetY, targetZ);
          lastSpectateActorId = spectateActorId;
        } else if (spectateActorId === null) {
          lastSpectateActorId = null;
        }
      }
      const followAlpha = Math.min(1, dt * 10);
      camLook.x += (targetX - camLook.x) * followAlpha;
      camLook.y += (targetY - camLook.y) * followAlpha;
      camLook.z += (targetZ - camLook.z) * followAlpha;

      // Keep directional sun shadow frustum centered on hero across the world
      sun.position.set(
        camLook.x + air.sunPos[0],
        camLook.y + air.sunPos[1],
        camLook.z + air.sunPos[2]
      );
      sun.target.position.set(camLook.x, camLook.y, camLook.z);
      sun.target.updateMatrixWorld();

      // Smooth optional scroll-wheel zoom (locked on hero — no mouse-driven camera panning)
      camZoom += (camZoomTarget - camZoom) * Math.min(1, dt * 8);
      targetAimPan.x = 0;
      targetAimPan.z = 0;
      camAimPan.x = 0;
      camAimPan.z = 0;

      // Aspect-parity scaling keeps horizontal width fair between 16:9 desktop & ultrawide phones
      const aspect = Math.max(0.5, window.innerWidth / Math.max(1, window.innerHeight));
      const aspectParity = Math.min(1.0, (16 / 9) / aspect);
      const useTuner = usesModernPolish || cameraTuner.isOpen();
      const targetFov = useTuner ? cameraTuner.getFov() : CAM_FOV;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
      const camScale = (useTuner ? 1.0 : camZoom) * aspectParity;

      const lookX = camLook.x + camAimPan.x;
      const lookZ = camLook.z + camAimPan.z;
      const camOffset = useTuner ? cameraTuner.getOffset(tunedCamOffset) : CAM_OFFSET_BASE;
      camera.position.set(
        lookX + camOffset.x * camScale + camKick.x,
        camLook.y + camOffset.y * camScale,
        lookZ + camOffset.z * camScale + camKick.z
      );
      camera.lookAt(
        lookX + camKick.x * 0.5,
        camLook.y + (useTuner ? cameraTuner.getLookY() : 0.72),
        lookZ + camKick.z * 0.5
      );
    }
    camera.updateMatrixWorld();

    // Update 2D raycasted LOS occlusion visibility mask from active camera actor
    if (activeLos && !overviewMode) {
      activeLos.update(
        camActor ? camActor.x : spectateActorId !== null ? camLook.x : activeManifest.playerStart.x,
        camActor ? camActor.z : spectateActorId !== null ? camLook.z : activeManifest.playerStart.z
      );
    }

    // Update cutaway shader cylinder (camera -> active actor)
    if (camActor) {
      updateCutawayUniforms(cutawayUniforms, camActor.x, camActor.y + 0.9, camActor.z, camera.position, !overviewMode);
      audio.setListenerPos(camActor.x, 1.1, camActor.z);
    } else {
      updateCutawayUniforms(
        cutawayUniforms,
        activeManifest.playerStart.x,
        0.9,
        activeManifest.playerStart.z,
        camera.position,
        false
      );
    }

    // Update fog of war + LOS cloaking
    audibleRivals.clear();
    if (camActor && phase === 'playing') {
      const fogRes = fog.updateVisibility(
        dt,
        elapsed,
        sim,
        camActor,
        spectateActorId !== null ? Math.atan2(-camActor.faceX, -camActor.faceZ) : input.getAimYaw(),
        cachedActors,
        activeManifest.chests,
        (nx, nz) => {
          vfx.spawnSoundRipple(nx, nz, '#e63946');
          audio.playWorld('footstep_stone', nx, nz, { volume: 0.45, occluded: true });
        }
      );
      for (const a of cachedActors) {
        if (a.id === heroId || a.team === heroTeam) {
          actorView.setActorVisibility(a.id, true, 1.0);
          actorVisMap.set(a.id, true);
        } else {
          const alpha = fogRes.actorVisibility.get(a.id) ?? 1.0;
          const vis = alpha > 0.08;
          actorView.setActorVisibility(a.id, vis, alpha);
          actorVisMap.set(a.id, vis);
          if (vis && fogRes.actorLos.get(a.id)) audibleRivals.add(a.id);
        }
      }
    }

    // Compute active chest & body looting states (teammates, local hero, and visible rivals)
    type LooterInfo = { who: 'self' | 'ally' | 'rival'; name: string };
    const chestLooters = new Map<number, LooterInfo>();
    const bodyLooters = new Map<number, LooterInfo>();
    const rankWho = (w: LooterInfo['who']) => (w === 'ally' ? 3 : w === 'self' ? 2 : 1);
    const recordLooter = (
      map: Map<number, LooterInfo>,
      idx: number,
      who: LooterInfo['who'],
      name: string
    ) => {
      if (idx < 0) return;
      const cur = map.get(idx);
      if (!cur || rankWho(who) >= rankWho(cur.who)) {
        map.set(idx, { who, name });
      }
    };

    if (openChestIdx !== null) {
      recordLooter(chestLooters, openChestIdx, 'self', 'You');
    }
    if (openBodyIdx !== null) {
      recordLooter(bodyLooters, openBodyIdx, 'self', 'You');
    }
    for (const p of cachedPlayers) {
      if (!p.alive || p.downed || p.extracted) continue;
      const place = p.lootingPlace ?? -1;
      const idx = p.lootingIndex ?? -1;
      if (idx < 0 || (place !== RAID_PLACE.CHEST && place !== RAID_PLACE.BODY)) continue;
      if (p.actorId === heroId) {
        if (place === RAID_PLACE.CHEST) recordLooter(chestLooters, idx, 'self', p.name);
        else recordLooter(bodyLooters, idx, 'self', p.name);
        continue;
      }
      const isAlly = p.team === heroTeam;
      if (!isAlly && !(actorVisMap.get(p.actorId) ?? false)) continue;
      const who: LooterInfo['who'] = isAlly ? 'ally' : 'rival';
      if (place === RAID_PLACE.CHEST) recordLooter(chestLooters, idx, who, p.name);
      else recordLooter(bodyLooters, idx, who, p.name);
    }

    // Update dungeon (braziers, chests, seams) & world loot pile/body markers
    const activeChestHalos: Array<{ x: number; z: number; who: 'self' | 'ally' | 'rival' }> = [];
    const chestVisuals = activeManifest.chests.map((c) => {
      const looter = chestLooters.get(c.index);
      if (looter) {
        activeChestHalos.push({ x: c.x, z: c.z, who: looter.who });
      }
      return {
        index: c.index,
        opened: openChestIdx === c.index || Boolean(looter),
        scanning: Boolean(looter),
        lootingBy: looter ? looter.who : ('none' as const),
      };
    });
    mapWorld.dungeon.update(
      dt,
      elapsed,
      cachedSeams,
      chestVisuals,
      camActor ? { x: camActor.x, z: camActor.z } : activeManifest.playerStart,
      camera
    );
    if (phase === 'playing') {
      for (const seam of cachedSeams) {
        const prev = prevSeamStates.get(seam.index) ?? SEAM_STATE.DORMANT;
        if (seam.state === SEAM_STATE.CHARGING) {
          if (prev !== SEAM_STATE.CHARGING) {
            triggerPortalChargeAlert(seam.x, seam.z, seam.index);
          } else {
            const total = Math.max(1, seam.chargeTicksTotal ?? 3600);
            const left = Math.max(0, seam.chargeTicksLeft ?? total);
            const progress = Math.max(0, Math.min(1, 1 - left / total));
            const pulseInterval = 2.35 - progress * 1.6;
            const lastPulse = seamPulseTimers.get(seam.index) ?? -999;
            if (elapsed - lastPulse >= pulseInterval) {
              seamPulseTimers.set(seam.index, elapsed);
              audio.playPortalBeacon(seam.x, seam.z, {
                mode: 'pulse',
                progress,
                maxDistM: 180,
              });
            }
            const lastRing = seamRingTimers.get(seam.index) ?? -999;
            if (elapsed - lastRing >= 2.2) {
              seamRingTimers.set(seam.index, elapsed);
              vfx.spawnShockwaveRing(seam.x, seam.z, 5.2, '#ff9f43');
            }
          }
        } else if (seam.state === SEAM_STATE.OPEN && seam.twoStage) {
          if (prev === SEAM_STATE.CHARGING) {
            seamPulseTimers.delete(seam.index);
            seamRingTimers.set(seam.index, elapsed);
            vfx.spawnShockwaveRing(seam.x, seam.z, seam.extractRadiusM ?? 3.8, '#4ec28c');
            audio.playWorld('tear_open', seam.x, seam.z, {
              volume: 1.0,
              maxDistM: 180,
              occluded: false,
            });
            audio.playPortalBeacon(seam.x, seam.z, { mode: 'stabilized', maxDistM: 180 });
            showBanner('EXTRACTION PORTAL STABILIZED · TOUCH [F] FOR 5s TO PORT OUT!', 3.2);
          } else {
            const lastRing = seamRingTimers.get(seam.index) ?? -999;
            if (elapsed - lastRing >= 2.6) {
              seamRingTimers.set(seam.index, elapsed);
              vfx.spawnShockwaveRing(seam.x, seam.z, seam.extractRadiusM ?? 3.8, '#4ec28c');
            }
          }
        } else if (seam.state === SEAM_STATE.SHUT || seam.state === SEAM_STATE.DORMANT) {
          seamPulseTimers.delete(seam.index);
          seamRingTimers.delete(seam.index);
        }
        prevSeamStates.set(seam.index, seam.state);
      }
    }
    const bodyLootWho = new Map<number, 'self' | 'ally' | 'rival'>();
    for (const [bIdx, info] of bodyLooters) {
      bodyLootWho.set(bIdx, info.who);
    }
    lootMarkers.sync(cachedPiles, cachedBodies, elapsed, bodyLootWho, activeChestHalos);

    // Sync interpolated actors & debug overlay
    actorView.setSimTick(sim.getTick());
    const iceElves = hasIceElves(activeManifest);
    actorView.setFrostveil(iceElves);
    const characters = mapWorld.syncStructures(renderActors, actorVisMap);
    actorView.sync(characters, dt, elapsed, cachedInventory, camera, playerWeapons);
    reviveRings.update(sim.getTick());
    if (heroId >= 0) {
      const srvCls = playerClassToServer(currentClass);
      const wantSkin = resolveEquippedSkinId(srvCls, metaBackend.getSnapshot().save.equippedSkins);
      if (actorView.getActorSkin(heroId) !== wantSkin) {
        actorView.setActorSkin(heroId, wantSkin);
      }
    }
    mapWorld.debugOverlay.update(cachedShapes, renderActors);

    // Sync League-style point-and-click ground indicators (move/attack pulses, target reticle, AA range)
    const mobaCtrl = input.getMobaController();
    mobaMarkers.update({
      enabled: phase === 'playing' && input.isMobaActive() && spectateActorId === null,
      dtSec: dt,
      timeSec: elapsed,
      hero,
      heroClass: currentClass,
      actors: renderActors,
      lastPulse: mobaCtrl.getLastPulse(),
      lockedTargetId: mobaCtrl.getLockedTargetId(),
      hoveredHostileId: mobaCtrl.getHoveredHostileId(),
      attackMoveArmed: mobaCtrl.isAttackMoveArmed(),
    });

    // Render 3D scene (reset renderer.info once per frame so EffectComposer telemetry stays exact!)
    if (!skipWorldDraw) {
      renderer.info.reset();
      if (postFx) {
        postFx.render();
      } else {
        renderer.render(scene, camera);
      }
    }

    // Update floating combat text & projected bot nameplates
    floatText.update(dt, camera, window.innerWidth, window.innerHeight);
    if (phase === 'playing') {
      botNameplates.update(
        cachedPlayers,
        renderActors,
        heroId,
        camera,
        window.innerWidth,
        window.innerHeight,
        (id) => actorVisMap.get(id) ?? true,
        heroTeam
      );
    } else {
      botNameplates.clear();
    }

    // Teammates' pings (relayed by the raid host), then the maps.
    for (const p of onlineClient.takeTeamPings()) {
      minimap.addPing(p.x, p.z, 'team');
    }
    if (phase !== 'playing' && fullMap.isOpen()) setFullMapOpen(false);
    fullMap.update(dt, elapsed, {
      hero,
      heroTeam,
      aimYaw: input.getAimYaw(),
      players: cachedPlayers,
      pings: minimap.getPings(),
    });
    // Update tactical minimap
    minimap.update(dt, elapsed, {
      visible: phase === 'playing',
      hero,
      heroTeam,
      aimYaw: input.getAimYaw(),
      players: cachedPlayers,
      spectateActorId,
    });

    // Update HUD
    let activeChest: ChestContainerInfo | null = null;
    if (openChestIdx !== null && heroId >= 0) {
      activeChest = sim.getChestInfo(heroId, openChestIdx);
    }
    const activeBody: BodyContainerInfo | null =
      openBodyIdx !== null ? cachedBodies.find((b) => b.index === openBodyIdx) ?? null : null;
    const activePile: FloorPileInfo | null =
      openPileIdx !== null ? cachedPiles.find((p) => p.index === openPileIdx) ?? null : null;

    let interactPrompt: string | null = null;
    // #65: an eliminated hero (out, not downed) has no loot, search or revive action to name.
    if (hero && phase === 'playing' && spectateActorId === null && !cachedRaidStatus?.heroDowned && !isLocalHeroDead()) {
      const da = findNearestDownedAlly(hero);
      const rv = da ? null : findNearestDownedRival(cachedPlayers, hero, heroId, heroTeam, downedTuning.reviveReachM);
      if (da) {
        const stranger = da.team !== heroTeam;
        interactPrompt = `[HOLD F] Revive ${da.name}${stranger ? ' (stranger)' : ''}`;
      } else if (rv) {
        interactPrompt = executePrompt(rv.name); // SPEC-0001 AC-7
      } else {
        const np = findNearestPile(hero);
        if (np && openPileIdx === null) {
          interactPrompt = '[F] Loot Floor Pile';
        } else {
          const nb = findNearestBody(hero);
          if (nb && openBodyIdx === null) {
            const bl = bodyLooters.get(nb.index);
            const tag = bl && bl.who === 'ally' ? ` · LOOTED BY ${bl.name}` : '';
            interactPrompt = `[F] Search ${nb.ownerName}${tag}`;
          } else {
            const nc = findNearestChest(hero);
            if (nc !== null && openChestIdx === null) {
              const cl = chestLooters.get(nc);
              const tag = cl && cl.who === 'ally' ? ` · LOOTED BY ${cl.name}` : '';
              interactPrompt = `[F] Search ${activeManifest.chests[nc].label}${tag}`;
            } else {
              const ns = findNearestSeam(hero);
              if (ns) {
                if (ns.state === SEAM_STATE.DORMANT) {
                  interactPrompt = ns.twoStage
                    ? `[F] Activate Extraction Portal`
                    : `[F] Tear Extraction Rift`;
                } else if (ns.state === SEAM_STATE.OPEN && ns.twoStage) {
                  interactPrompt = `[F] Extract`; // the charge and the channel show in the action bar
                }
              }
            }
          }
        }
      }
    }

    const spectateTarget =
      spectateActorId !== null
        ? cachedPlayers.find((p) => p.actorId === spectateActorId) ?? null
        : null;
    const giveUpProgress =
      cachedRaidStatus?.heroDowned && giveUpHoldTicks > 0
        ? Math.min(1, giveUpHoldTicks / Math.max(1, cachedRaidStatus.giveUpHoldTicks || 90))
        : 0;

    const boss = cachedActors.find((a) => a.kind === 'bellwarden');
    const roomName = camActor ? mapWorld.getRoomName(camActor.x, camActor.z) : 'Entry Vestibule';
    const keeperCourt = iceElves && camActor && boss && Math.hypot(camActor.x - boss.x, camActor.z - boss.z) < 14;
    hud.render({
      phase,
      paused,
      muted: audio.isMuted(),
      classId: currentClass,
      mapId: mapWorld.activeMapId,
      modelPack: actorView.getHeroModelPack(),
      botConfig,
      players: cachedPlayers,
      hero,
      localActorId: heroId,
      heroTeam,
      roomName,
      kills,
      haulValue: cachedInventory?.haulValue ?? 0,
      elapsedSec: Math.max(0, elapsed - raidStartElapsed),
      raidStatus: debugRaidStatus && cachedRaidStatus ? { ...cachedRaidStatus, ...debugRaidStatus } : cachedRaidStatus,
      giveUpProgress,
      spectateTarget,
      spectating: spectateActorId !== null || isLocalHeroDead(),
      netStatus: cachedNetStatus,
      onlineLobby: onlineLobbyState,
      controlScheme: input.getControlScheme(),
      cameraTunerOpen: cameraTuner.isOpen(),
      cooldowns: cachedCooldowns,
      inventory: cachedInventory,
      activeChest,
      activeBody,
      activePile,
      bagOpen,
      interactPrompt,
      searchPlace:
        activeChest && openChestIdx !== null
          ? (activeManifest.chests[openChestIdx]?.label ?? 'Chest')
          : (activeBody?.ownerName ?? null),
      bannerText,
      seams: cachedSeams,
      bossAlive: Boolean(boss && !boss.ko),
      bossTitle: keeperCourt ? `FROSTVEIL KEEPER · ${roomName.toUpperCase()}` : undefined,
      bossHp: boss?.hp ?? 0,
      bossMaxHp: boss?.maxHp ?? 6000,
      settlement: lastSettlement,
    });
  };

  // Resize handler
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    postFx?.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());
  });

  // Preload optimized CC0 rigged KayKit GLB characters so the first rendered frame shows real models
  setStage('Preparing raiders and equipment');
  await actorView.preloadCharacters().catch(() => {});

  // Expose QA & Telemetry API for Playwright gates
  window.__riftide = {
    ready: true,
    selectClass: (cid, overrideBots, opts) => {
      startRaid(cid, overrideBots ?? { allyCount: 0, rivalCount: 0, difficulty: 'normal' }, !opts?.deploy);
    },
    quickDive: (cid, targetMapId, overrideBots, opts) => {
      return quickDive(cid, targetMapId, overrideBots, !opts?.deploy);
    },
    setBotConfig: (next) => {
      botConfig = { ...next };
      hud.setBotConfig(botConfig);
    },
    showClassPicker: () => {
      if (phase !== 'pick') returnToMainMenu();
      hud.showClassPicker();
      renderFrame(FIXED_DT);
    },
    toggleDebugMenu: () => {
      hud.toggleDebugQuickDive();
    },
    setMap: async (targetMapId) => {
      await switchActiveMap(targetMapId);
    },
    setHeroModelPack: async (pack) => {
      await actorView.setHeroModelPack(pack);
      renderFrame(FIXED_DT);
    },
    getControlScheme: () => input.getControlScheme(),
    setControlScheme: (scheme) => {
      setControlScheme(scheme, false);
      renderFrame(FIXED_DT);
    },
    mobaRightClick: (worldX, worldZ, attackMove = false) => {
      const h = cachedActors.find((a) => a.id === heroId);
      if (!h) return;
      input.triggerMobaRightClickWorld(worldX, worldZ, buildMobaContext(h), attackMove);
    },
    useConsumable: (slotIndex) => useConsumableSlot(slotIndex),
    teleportHero: (x, z) => {
      if (onlineMode) return;
      if (heroId >= 0 && sim.teleportActor) {
        sim.teleportActor(heroId, x, z);
        cachedActors = sim.getActors();
        actorInterpolator.capture(cachedActors);
        camLook.set(x, 0, z);
        mapWorld.losOcclusion?.update(x, z, true);
      }
    },
    stepTicks: (count, partialInput) => {
      const fi: FrameInput = {
        ...partialInput,
        moveX: partialInput?.moveX ?? 0,
        moveZ: partialInput?.moveZ ?? 0,
        aimYaw: partialInput?.aimYaw ?? input.getAimYaw(),
        cmdMask: partialInput?.cmdMask ?? 0,
      };
      input.setAimYaw(fi.aimYaw);
      for (let i = 0; i < count; i++) {
        const sustained = fi.targetId != null && fi.targetId >= 0 ? fi.cmdMask & (1 << CMD.LIGHT) : 0;
        stepOneTick(i === 0 ? fi : { ...fi, cmdMask: sustained });
      }
      renderFrame(FIXED_DT);
    },
    stepLiveInputTicks: (count) => {
      for (let i = 0; i < count; i++) {
        stepOneTick();
      }
      renderFrame(FIXED_DT);
    },
    setDebugColliders: (on) => mapWorld.debugOverlay.setVisible(on),
    setCameraOverview: (on) => {
      overviewMode = on;
      fog.setTorchFog(!on);
      renderFrame(FIXED_DT);
    },
    setTorchFog: (on) => {
      fog.setTorchFog(on);
      renderFrame(FIXED_DT);
    },
    setLosOcclusion: (on) => {
      mapWorld.losOcclusion?.setEnabled(on);
      fog.setWallLosOcclusion(on);
      renderFrame(FIXED_DT);
    },
    setCameraTunerOpen: (on) => {
      cameraTuner.setOpen(on);
      renderFrame(FIXED_DT);
    },
    setHeroSkin: (skinId: string) => {
      const res = metaBackend.equipSkin(skinId);
      if (res.ok && heroId >= 0) {
        actorView.setActorSkin(heroId, skinId);
        renderFrame(FIXED_DT);
      }
      return res.ok;
    },
    getCameraPreset: () => cameraTuner.getPreset(),
    setManualStep: (on) => {
      manualStepMode = on;
    },
    renderNow: () => renderFrame(FIXED_DT),
    setDebugRaidStatus: (patch) => {
      if (feelTrace.on) debugRaidStatus = patch; // a test hook: only with ?trace=1, like scriptInput and raidAction
    },
    scenario: () => (feelTrace.on && !onlineMode ? (sim.scenarioAbi?.() ?? null) : null),
    scriptInput: (next, press = 0) => {
      if (!feelTrace.on) return;
      scriptedInput = next;
      scriptedPress |= press;
    },
    raidAction: (op, place, index, slot = -1, seam = -1, count = 0) => {
      if (feelTrace.on) dispatchRaidAction(op, place, index, slot, seam, count);
    },
    online: () => (feelTrace.on ? onlineClient : null),
    openNearestChestAndEquip: () => {
      const hero = cachedActors.find((a) => a.id === heroId);
      if (!hero || heroId < 0) return false;
      const chIdx = findNearestChest(hero);
      if (chIdx === null) return false;
      sim.pushRaidAction(heroId, RAID_OP.OPEN, RAID_PLACE.CHEST, chIdx, -1, -1, 0);
      for (let i = 0; i < 120; i++) stepOneTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      const info = sim.getChestInfo(heroId, chIdx);
      const item = info.slots.find((s) => s.revealed);
      if (!item) return false;
      sim.pushRaidAction(heroId, RAID_OP.TAKE, RAID_PLACE.CHEST, chIdx, item.slot, -1, 0);
      stepOneTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      cachedInventory = sim.getHeroInventory(heroId);
      const equippable = cachedInventory.bag.find((b) => b.wornSlot && b.wornSlot !== 'utility');
      if (equippable) {
        sim.pushRaidAction(heroId, RAID_OP.EQUIP, RAID_PLACE.BAG, equippable.slot, -1, -1, 0);
        stepOneTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        cachedInventory = sim.getHeroInventory(heroId);
      }
      renderFrame(FIXED_DT);
      return true;
    },
    openNearestChestDrawer: () => {
      const hero = cachedActors.find((a) => a.id === heroId);
      if (!hero || heroId < 0) return false;
      const chIdx = findNearestChest(hero);
      if (chIdx === null) return false;
      openBodyIdx = null;
      openPileIdx = null;
      openChestIdx = chIdx;
      sim.pushRaidAction(heroId, RAID_OP.OPEN, RAID_PLACE.CHEST, chIdx, -1, -1, 0);
      for (let i = 0; i < 80; i++) stepOneTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
      openChestIdx = chIdx;
      renderFrame(FIXED_DT);
      return true;
    },
    openMetaTab: (tab) => {
      if (phase !== 'pick') returnToMainMenu();
      hud.openMetaTab(tab);
      renderFrame(FIXED_DT);
    },
    triggerSettlement: (outcome) => {
      const rep = finalizeRaidOutcome(outcome);
      renderFrame(FIXED_DT);
      return rep;
    },
    getTelemetry: () => {
      const hero = cachedActors.find((a) => a.id === heroId) ?? null;
      let heroScreenPos: { x: number; y: number } | null = null;
      let groundCastScreenPos: { x: number; y: number } | null = null;
      let weaponTipPos: { x: number; y: number; z: number } | null = null;
      if (hero) {
        projVec.set(hero.x, hero.y + 1.0, hero.z).project(camera);
        heroScreenPos = {
          x: (projVec.x * 0.5 + 0.5) * window.innerWidth,
          y: (-projVec.y * 0.5 + 0.5) * window.innerHeight,
        };
        const tip = actorView.getWeaponTipPos(heroId);
        if (tip) weaponTipPos = { x: tip.x, y: tip.y, z: tip.z };
        const cast = sim.getHazards().find(h => h.active && h.owner === heroId);
        if (cast) {
          projVec.set(cast.x, sampleGroundHeight(mapWorld.visualManifest, cast.x, cast.z), cast.z).project(camera);
          groundCastScreenPos = {
            x: (projVec.x + 1) * window.innerWidth / 2,
            y: (1 - projVec.y) * window.innerHeight / 2,
          };
        }
      }
      const isProdOnline = onlineMode && !import.meta.env.DEV && !feelTrace.on; // the feel harness sees all
      const telemetryActors = isProdOnline
        ? cachedActors.filter(
            (a) => a.id === heroId || a.team === heroTeam || (actorVisMap.get(a.id) ?? false)
          )
        : cachedActors;
      const telemetryPlayers = isProdOnline
        ? cachedPlayers.filter(
            (p) => p.actorId === heroId || p.team === heroTeam || (actorVisMap.get(p.actorId) ?? false)
          )
        : cachedPlayers;
      const telemetryBodies = isProdOnline
        ? cachedBodies.filter(
            (b) => Math.hypot(b.x - (hero?.x ?? 0), b.z - (hero?.z ?? 0)) <= 14
          )
        : cachedBodies;
      return {
        lighting: feelTrace.on ? {
          sky: hemi.color.getHexString(), fill: hemi.intensity, sun: sun.intensity, sight: air.sightRadius, torch: air.torchFog,
        } : undefined,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        tick: sim.getTick(),
        checksum: sim.getChecksumHex(),
        phase,
        roomName: hero ? mapWorld.getRoomName(hero.x, hero.z) : 'Entry Vestibule',
        hero,
        heroScreenPos,
        groundCastScreenPos,
        weaponTipPos,
        activeShapes: cachedShapes,
        actors: telemetryActors,
        players: telemetryPlayers,
        bodies: telemetryBodies,
        piles: cachedPiles,
        seams: cachedSeams,
        raidStatus: cachedRaidStatus,
        inventory: cachedInventory,
        heroWeapons: actorView.getHeroMountedWeapons(),
        floatTextActive: floatText.getActiveCount(),
        loadedAudioCount: audio.getLoadedCount(),
      };
    },
  };

  // Start fixed 60 Hz animation loop
  let lastTime = performance.now();
  let accumulator = 0;
  let deploymentHeld = false;

  const neutralFrameInput = (): FrameInput => ({ moveX: 0, moveZ: 0, aimYaw: input.getAimYaw(), cmdMask: 0 });

  // Advance the fixed 60 Hz step by dt seconds. Online, the raid keeps ticking while the pause menu is open (the host
  // drops a peer silent for 5 s: desync review C5); the hero just gets neutral input. Load and outcome phases pump
  // the raid session on the same 60 Hz clock rather than once per display frame (C6). Returns true if a tick stepped.
  const advanceFixed = (dt: number, maxSteps: number): boolean => {
    // SPEC-0014: a local raid waits out the deploy veil (the hero is not attackable while the count runs).
    const wasHeld = deploymentHeld;
    deploymentHeld = phase === 'playing' && !onlineMode && hud.isDeployHeld();
    if (deploymentHeld) {
      accumulator = 0;
      return false;
    }
    if (phase === 'playing' && (!paused || onlineMode) && !manualStepMode) {
      // SPEC-0014 AC-2. Start on the first playable frame even at 240 Hz.
      // Keep the clock at zero during the hold. Never carry its time into the raid.
      accumulator += wasHeld && !onlineMode ? Math.max(dt, FIXED_DT) : dt;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < maxSteps) {
        stepOneTick(paused ? neutralFrameInput() : undefined);
        accumulator -= FIXED_DT;
        steps++;
      }
      if (steps > 0) refreshRenderSnapshots(); // M5: only when the sim moved
      return steps > 0;
    }
    if (onlineClient.isInRaid() && (phase === 'pick' || phase === 'extracted' || phase === 'fallen')) {
      // Handshake (kJoined -> kSnapshot) and post-outcome acks, without a combat step.
      accumulator += dt;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < maxSteps) {
        onlineClient.stepRaidTick({ moveX: 0, moveZ: 0, aimYaw: 0, cmdMask: 0 });
        accumulator -= FIXED_DT;
        steps++;
      }
      return false;
    }
    accumulator = 0;
    return false;
  };

  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const frameDt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    advanceFixed(frameDt, 4);
    if (!manualStepMode) {
      // Online raids keep stepping while paused (desync review C5), so they keep interpolating too.
      const ticking = phase === 'playing' && (!paused || onlineMode) && !(!onlineMode && hud.isDeployHeld());
      const alpha = ticking ? Math.min(1, accumulator / FIXED_DT) : 1.0;
      // The Sanctuary's painted backdrop is opaque, so drawing the 3D world underneath it only
      // burns GPU time. Explicit renders (renderNow / stepTicks / map switches) still always draw.
      renderFrame(frameDt, alpha, phase === 'pick' && hud.isWorldCovered());
    }
  };

  // A hidden tab gets no animation frames, which silenced the raid link until the host dropped us. While hidden,
  // a timer (throttled by the browser to about 1 Hz at worst) catches the online session up instead.
  let hiddenPumpTimer: ReturnType<typeof setInterval> | null = null;
  let hiddenPumpLast = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenPumpLast = performance.now();
      hiddenPumpTimer ??= setInterval(() => {
        if (!onlineMode && !onlineClient.isInRaid()) return;
        const t = performance.now();
        const dt = Math.min(2, Math.max(0, (t - hiddenPumpLast) / 1000));
        hiddenPumpLast = t;
        advanceFixed(dt, 150);
      }, 200);
    } else {
      if (hiddenPumpTimer !== null) clearInterval(hiddenPumpTimer);
      hiddenPumpTimer = null;
      lastTime = performance.now();
    }
  });

  // Optional debug shortcut URL param: ?quickdive=player|z_archer|wizard (or sword/archer/mage)
  const qdParam = (urlParams.get('quickdive') ?? '').trim().toLowerCase();
  if (qdParam) {
    const qdClass: PlayerClassId | null =
      qdParam === 'player' || qdParam === 'sword' || qdParam === 'swordmaster'
        ? 'player'
        : qdParam === 'z_archer' || qdParam === 'archer' || qdParam === 'ranger'
          ? 'z_archer'
          : qdParam === 'wizard' || qdParam === 'mage'
            ? 'wizard'
            : null;
    if (qdClass) {
      void quickDive(qdClass, undefined, botConfig);
    }
  }

  // Initial render behind class picker so dungeon looks alive immediately
  renderFrame(FIXED_DT);
  requestAnimationFrame(loop);
}
