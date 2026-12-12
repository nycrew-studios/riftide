// The raid HUD facade. `RaidHud` owns the screens (class picker, pause, outcome, meta hub) and the in-raid HUD layer, and
// keeps one `render(state)` entry. The in-raid pieces live in `ui/hud/`: frame, squad, stats, feed, kit bar, belt, touch.
import { CLASS_META, CMD, type BotRaidConfig, type PlayerClassId } from '../sim/types';
import type { ActorSnapshot, BodyContainerInfo, ChestContainerInfo, FloorPileInfo, HeroInventoryInfo, NetRaidStatus, PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../sim/types';
import type { UnifiedInput } from '../sim/input';
import { LootDrawer } from './loot/lootPanels';
import type { OnlinePanelActions } from './onlinePanel';
import type { OnlineLobbyState } from '../sim/onlineClient';
import type {
  ControlScheme,
  MetaBackend,
  MetaTabTarget,
  RaidSettlementReport,
  UserSettings,
} from '../meta/types';
import { readOnboardingDismissed, writeOnboardingDismissed } from '../meta/settingsStore';
import { MAP_DEFS, playerClassToServer } from '../meta/catalog';
import { MetaHubShell } from './meta/metaShell';
import { SettlementOverlay } from './meta/settlementView';
import { ExtractionCompass } from './extractionCompass';
import { KillFeedController } from './killFeed';
import { DeployVeil, allyEntries } from './deployVeil';
import { mapArtUrl } from './art';
import type { HeroModelPack } from '../actors/gltfActors';
import { normalizeMapId, type MapId } from '../world/mapSwitcher';
import './hud/hud.css';
import './hud/kit.css';
import './hud/actions.css';
import { el } from './hud/dom';
import { LegacyPicker } from './hud/legacyPicker';
import { PauseScreen } from './hud/pauseScreen';
import { HudFrame } from './hud/frame';
import { HudSquad } from './hud/squad';
import { HudStats } from './hud/stats';
import { HudFeed, derivePrompt, showsBoss } from './hud/feed';
import { KitBar } from './hud/kitBar';
import { kitSkillNames } from './hud/kitModel';
import { RaidActions } from './hud/raidActions';
import { renderLegacyOutcome } from './hud/legacyOutcome';
import type { ActionTuning } from './hud/actionModel';
import { TacticalBelt } from './hud/belt';
import { buildTouchControls } from './hud/touch';
import type { StrangerOffer } from './hud/reviveOffer';
import { heavyCharge, formatKeyCode, type KitBinds, type KitRole } from './hud/kitModel';
import { setBriefKitKeys } from './deploy/briefCard';

export interface HudActions {
  onSelectClass: (classId: PlayerClassId) => void;
  onBotConfigChange?: (config: BotRaidConfig) => void;
  onDiveAgain: () => void;
  onRestartRaid: () => void;
  onReturnToMenu: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onToggleControlScheme?: () => void;
  onUseConsumable?: (slotIndex: number) => void;
  onToggleCameraTuner?: () => void;
  onToggleBag: () => void;
  onInteract: () => void;
  /** The Give up button is held or released (pointer); the hold counts against the sim's `giveUpHoldTicks` in main. */
  onGiveUpHold?: (held: boolean) => void;
  /** The "nope" cue, once per pinned refusal toast. */
  onRefusalCue?: () => void;
  onSpectateCycle?: (delta: number) => void;
  onLeaveSpectate?: () => void;
  onTakeChestItem: (chestIdx: number, slot: number) => void;
  onTakeBodyItem?: (bodyIdx: number, slot: number) => void;
  onTakePileItem?: (pileIdx: number, slot: number) => void;
  onEquipBagSlot: (bagSlot: number, targetWornSlot?: number) => void;
  onUnequipWornSlot?: (wornSlotIdx: number, targetBagSlot?: number) => void;
  onDropBagSlot?: (bagSlot: number) => void;
  onDropWornSlot?: (wornSlotIdx: number) => void;
  onSplitBagSlot?: (bagSlot: number, targetSlot: number, count: number) => void;
  onMergeBagSlot?: (fromSlot: number, toSlot: number, count: number) => void;
  onSortBag?: () => void;
  onCloseChest: () => void;
  onMapChange?: (mapId: MapId) => void;
  onModelPackChange?: (pack: HeroModelPack) => void;
  initialMapId?: MapId;
  initialModelPack?: HeroModelPack;
  online?: OnlinePanelActions;
  defaultServerUrl?: string;
  autoOpenOnline?: boolean;
  metaBackend?: MetaBackend;
  onQuickDive?: (cid: PlayerClassId, mapId: MapId, bots: BotRaidConfig) => void;
  onToggleColliders?: () => void;
  onOpenMetaTab?: (tab: MetaTabTarget) => void;
  onTestAudio?: () => void;
}

export interface HudState {
  phase: 'pick' | 'playing' | 'extracted' | 'fallen';
  paused: boolean;
  muted: boolean;
  classId: PlayerClassId;
  mapId?: MapId;
  modelPack?: HeroModelPack;
  botConfig?: BotRaidConfig;
  players?: PlayerRosterEntry[];
  hero: ActorSnapshot | null;
  /** The local player's actor id, kept while the hero is downed, eliminated or spectating (#65). */
  localActorId?: number;
  heroTeam?: number;
  roomName: string;
  kills: number;
  haulValue: number;
  elapsedSec: number;
  raidStatus?: RaidStatusInfo | null;
  giveUpProgress?: number;
  spectateTarget?: PlayerRosterEntry | null;
  /** The local hero is out (dead) or watching a squadmate: the switcher stays up even with no target resolved. */
  spectating?: boolean;
  netStatus?: NetRaidStatus | null;
  onlineLobby?: OnlineLobbyState | null;
  controlScheme?: ControlScheme;
  cameraTunerOpen?: boolean;
  cooldowns: { q: number; w?: number; e: number; r: number; tonic: number };
  inventory: HeroInventoryInfo | null;
  activeChest: ChestContainerInfo | null;
  activeBody?: BodyContainerInfo | null;
  activePile?: FloorPileInfo | null;
  bagOpen: boolean;
  interactPrompt: string | null;
  strangerPrompt?: StrangerOffer; // SPEC-0003: the V prompt on a downed stranger
  /** What the hero is searching, for the action bar: the chest's label or the body's owner. */
  searchPlace?: string | null;
  bannerText: string | null;
  seams: SeamInfo[];
  bossAlive: boolean;
  bossTitle?: string;
  bossHp: number;
  bossMaxHp: number;
  settlement?: RaidSettlementReport | null;
}

export class RaidHud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;
  private readonly input: UnifiedInput;

  // Screens
  private readonly pickerScreen: HTMLElement;
  private readonly legacyPicker: LegacyPicker | null;
  private readonly pauseScreen: PauseScreen;
  private readonly outcomeScreen: HTMLElement;
  private readonly outcomeTitle: HTMLElement;
  private readonly outcomeSub: HTMLElement;
  private readonly outcomeStats: HTMLElement;
  private readonly outcomeItems: HTMLElement;

  // Raid HUD
  private readonly raidLayer: HTMLElement;
  private readonly frame = new HudFrame();
  private readonly squad = new HudSquad();
  private readonly stats: HudStats;
  private readonly feed: HudFeed;
  private readonly kit: KitBar;
  private readonly belt: TacticalBelt;
  private readonly bottomCluster: HTMLElement;
  private readonly actionsMount: HTMLElement;
  private readonly raidActions: RaidActions;
  private readonly hintEl: HTMLElement;
  private lastHintScheme = '';
  private readonly lootDrawer: LootDrawer;
  private readonly extractionCompass: ExtractionCompass;
  private readonly killFeed: KillFeedController;
  private readonly deploy: DeployVeil;
  private lastClassId: PlayerClassId = 'player';
  private readonly metaShell: MetaHubShell | null;
  private readonly settlementOverlay: SettlementOverlay | null;
  private readonly metaBackend: MetaBackend | null;
  private readonly touchLayer: HTMLElement;

  constructor(container: HTMLElement, input: UnifiedInput, actions: HudActions) {
    this.root = container;
    this.input = input;
    this.actions = actions;
    this.metaBackend = actions.metaBackend ?? null;
    const initialMap = actions.initialMapId ?? 'citadel_grounds';
    const initialPack = actions.initialModelPack ?? 'league';

    if (this.metaBackend) {
      this.metaShell = new MetaHubShell(this.root, this.metaBackend, {
        defaultServerUrl: actions.defaultServerUrl ?? 'ws://localhost:8080/ws/lobby',
        autoOpenOnline: Boolean(actions.autoOpenOnline),
        onLaunchClass: (cid) => this.actions.onSelectClass(cid),
        onQuickDive: (cid, mapId, bots) => {
          if (this.actions.onQuickDive) {
            this.actions.onQuickDive(cid, mapId, bots);
          } else {
            this.actions.onSelectClass(cid);
          }
        },
        onMapChange: (mapId) => this.actions.onMapChange?.(mapId),
        onToggleColliders: actions.onToggleColliders,
        onTestAudio: actions.onTestAudio,
      });
      this.pickerScreen = this.metaShell.element;
      this.legacyPicker = null;
    } else {
      this.metaShell = null;
      this.legacyPicker = new LegacyPicker(actions, input, initialMap, initialPack);
      this.pickerScreen = this.legacyPicker.pickerScreen;
    }

    this.pauseScreen = new PauseScreen(this.root, actions, () => ({ callsign: this.metaBackend?.getSnapshot().save.callsign, classId: playerClassToServer(this.lastClassId), mapId: this.metaBackend?.getSnapshot().activeMap }));

    // 3. Outcome Screen (Extracted / Fallen) — upgraded SettlementOverlay when metaBackend is present
    if (this.metaBackend) {
      this.settlementOverlay = new SettlementOverlay(this.root, {
        onReturnToHall: () => {
          this.metaShell?.enterHub('dive');
          this.actions.onReturnToMenu();
        },
        onOpenInventory: () => {
          this.metaShell?.enterHub('inventory');
          this.actions.onReturnToMenu();
        },
        onDiveAgain: () => this.actions.onRestartRaid(),
      });
      this.outcomeScreen = this.settlementOverlay.element;
      this.outcomeTitle = el('h1', 'brand-title', '');
      this.outcomeSub = el('p', 'subtitle', '');
      this.outcomeStats = el('div', 'outcome-stats');
      this.outcomeItems = el('div', 'outcome-items');
    } else {
      this.settlementOverlay = null;
      this.outcomeScreen = el('div', 'screen');
      this.outcomeScreen.id = 'outcome-screen';
      const outCard = el('div', 'modal-card outcome-card');
      this.outcomeTitle = el('h1', 'brand-title', 'EXTRACTED');
      this.outcomeSub = el('p', 'subtitle', '');
      this.outcomeStats = el('div', 'outcome-stats');
      this.outcomeItems = el('div', 'outcome-items');
      const diveBtn = el('button', 'action-btn', 'Dive Again');
      diveBtn.type = 'button';
      diveBtn.id = 'dive-again-btn';
      diveBtn.addEventListener('click', () => this.actions.onDiveAgain());
      outCard.append(this.outcomeTitle, this.outcomeSub, this.outcomeStats, this.outcomeItems, diveBtn);
      this.outcomeScreen.append(outCard);
    }

    // 3. In-Raid HUD Layer. `rc-raid`: smaller, see-through chrome, solid on hover or focus (SPEC-0018 §3.2).
    this.raidLayer = el('div', `raid-hud rc-raid${this.input.isTouchMode ? ' touch-mode' : ''}`);
    this.raidLayer.id = 'raid-hud';

    // Top-left: squad rows and the online pill. The player frame (`.hud-bl`) is bottom-left, top-left on touch.
    this.deploy = new DeployVeil({
      input: this.input,
      touch: this.input.isTouchMode,
      isDismissed: () => readOnboardingDismissed(this.metaBackend?.getSnapshot().settings),
      onDismiss: () => { writeOnboardingDismissed(true); this.metaBackend?.updateSettings({ onboardingDismissed: true } as Partial<UserSettings>); },
    });
    this.deploy.element.classList.toggle('touch-mode', this.input.isTouchMode);
    const topLeft = el('div', 'hud-tl');
    topLeft.append(this.squad.element, this.squad.netBadge, this.deploy.brief.element);

    this.stats = new HudStats({
      onToggleControlScheme: () => this.actions.onToggleControlScheme?.(),
      onToggleCameraTuner: () => this.actions.onToggleCameraTuner?.(),
      onToggleBag: () => this.actions.onToggleBag(),
      onTogglePause: () => this.actions.onTogglePause(),
    });
    this.feed = new HudFeed({
      onInteract: () => this.actions.onInteract(),
      onSpectateCycle: (d) => this.actions.onSpectateCycle?.(d),
      onLeaveSpectate: () => this.actions.onLeaveSpectate?.(),
    });

    // Bottom centre: kit bar + Tactical Belt, with the action bar's mount (`#raid-actions`, filled by SPEC-0017) above them.
    this.kit = new KitBar(this.input);
    this.belt = new TacticalBelt((i) => {
      if (this.actions.onUseConsumable) this.actions.onUseConsumable(i);
      else if (i === 0) this.input.queueCmd(CMD.TONIC);
    });
    this.actionsMount = el('div', 'hud-actions');
    this.actionsMount.id = 'raid-actions';
    this.raidActions = new RaidActions(this.raidLayer, this.actionsMount, {
      touch: this.input.isTouchMode,
      onGiveUpHold: (held) => this.actions.onGiveUpHold?.(held),
      onRefusalCue: () => this.actions.onRefusalCue?.(),
      input: this.input,
    });
    this.bottomCluster = el('div', 'hud-bc skill-bar-hold');
    const kitWrap = el('div', 'hud-kitwrap'); // the action bar centres on the kit bar, not on the kit + belt cluster
    kitWrap.append(this.actionsMount, this.kit.element);
    this.bottomCluster.append(kitWrap, this.belt.element);
    this.hintEl = el('div', 'hud-br hud-hint');

    // Loot & Gear Drawer (Epic 5B upgraded shared grid component)
    this.lootDrawer = new LootDrawer(this.raidLayer, {
      onTakeChestItem: (c, slot) => this.actions.onTakeChestItem(c, slot),
      onTakeBodyItem: (b, slot) => this.actions.onTakeBodyItem?.(b, slot),
      onTakePileItem: (p, slot) => this.actions.onTakePileItem?.(p, slot),
      onEquipBagSlot: (slot, to) => this.actions.onEquipBagSlot(slot, to),
      onUnequipWornSlot: (w, to) => this.actions.onUnequipWornSlot?.(w, to),
      onDropBagSlot: (slot) => this.actions.onDropBagSlot?.(slot),
      onDropWornSlot: (w) => this.actions.onDropWornSlot?.(w),
      onSplitBagSlot: (s, t, c) => this.actions.onSplitBagSlot?.(s, t, c),
      onMergeBagSlot: (f, t, c) => this.actions.onMergeBagSlot?.(f, t, c),
      onSortBag: () => this.actions.onSortBag?.(),
      onClose: () => this.actions.onCloseChest(),
      onNotice: (anchor, text) => this.refusals.pin(anchor, text), // "Satchel full · N left in the coffer" beside Take all (SPEC-0018)
      interactCode: () => this.metaBackend?.getSnapshot().settings.keybinds.interact ?? 'KeyF',
      onRelayout: () => this.refusals.relayout(),
    });
    if (this.metaBackend) {
      this.lootDrawer.setCatalog(this.metaBackend.catalog);
    }

    this.killFeed = new KillFeedController(this.raidLayer);
    this.extractionCompass = new ExtractionCompass(this.raidLayer);

    // Touch controls layer (the thumb arc is the kit bar itself)
    this.touchLayer = buildTouchControls(this.input, this.kit);

    this.raidLayer.prepend(this.killFeed.vignette);
    this.adoptMinimap(this.root.querySelector<HTMLElement>('#tactical-minimap'));
    this.raidLayer.append(
      this.frame.element,
      topLeft,
      this.stats.element,
      ...this.feed.elements(),
      this.feed.promptEl,
      this.bottomCluster,
      this.hintEl,
      this.touchLayer,
    );

    if (this.metaShell && this.settlementOverlay) {
      this.root.append(this.raidLayer, this.pauseScreen.element);
    } else {
      this.root.append(this.raidLayer, this.pickerScreen, this.pauseScreen.element, this.outcomeScreen);
    }
    this.root.append(this.deploy.element);
  }

  public openMetaTab(tab: MetaTabTarget): void { this.metaShell?.enterHub(tab); }

  public showClassPicker(): void { this.metaShell?.showClassPicker(); }

  public isClassPickerOpen(): boolean { return this.metaShell?.isClassPickerOpen() ?? false; }

  /** SPEC-0014: a local raid is held (sim paused, input off) while the deploy veil counts down. Online raids are never held. */
  public isDeployHeld(): boolean { return this.deploy.held; }

  /** SPEC-0014: `startRaid` calls this once per local raid. `skip`: QA entry points start with no veil. */
  public deployRaidStart(skip: boolean): void { this.deploy.raidStarting({ skip }); }

  /** True while the Sanctuary shell's opaque painted backdrop hides the whole 3D canvas. */
  public isWorldCovered(): boolean { return this.metaShell?.isVisible() ?? false; }

  public toggleDebugQuickDive(): void {
    this.metaShell?.toggleDebugModal();
  }

  /** A refused take of a Take all batch: the loot panel's one "Satchel full · N left" summary collects it (SPEC-0018). */
  absorbTakeRefusal(detail: number, slot: number): boolean {
    return this.lootDrawer.absorbTakeRefusal(detail, slot);
  }

  public handleMetaEscape(): boolean {
    return this.metaShell?.handleEscape() ?? false;
  }

  /** SPEC-0002: the hero's drink ended before its commit; the potion was kept. */
  flashDrinkInterrupted(): void {
    this.belt.flashInterrupted();
    this.raidActions.stack.noteEnd('drink', { kind: 'interrupted', label: 'Drink cancelled', what: 'potion kept' });
  }

  /** The tactical minimap lives inside the raid HUD so it shares its size table (`--hud-*`) and `.rc-raid` density. */
  adoptMinimap(minimap: HTMLElement | null): void {
    if (minimap && minimap.parentElement !== this.raidLayer) this.raidLayer.append(minimap);
  }

  /** The kit bar, for Phase 5 (pinned refusal toasts read `cellEl(role)`). */
  get kitBar(): KitBar { return this.kit; }

  /** The Tactical Belt (pinned refusal toasts read `cellEl(i)`). */
  get tacticalBelt(): TacticalBelt { return this.belt; }

  /** `#raid-actions`: the empty mount directly above the kit bar where SPEC-0017's action bar renders. */
  get actionBarMount(): HTMLElement { return this.actionsMount; }

  /** The action bar's stack model: the event router notes how an action ended (interrupted, done) so the bar can hold it. */
  get actionStack(): RaidActions['stack'] { return this.raidActions.stack; }

  /** The interact prompt (`.interact-prompt`): a refusal of F (reach, locked, tear) pins its toast above it. */
  get promptEl(): HTMLElement { return this.feed.promptEl; }

  /** The pinned refusal toasts (SPEC-0017 §3.2): `pin(controlEl, reason)` shakes the control and pins the reason above it. */
  get refusals(): RaidActions['toasts'] { return this.raidActions.toasts; }

  /** The channel lengths for the action bar's time text (`parseActionTuning`); the bar stays empty until set. */
  setActionTuning(t: ActionTuning): void {
    this.raidActions.setTuning(t);
  }

  /** The refusal look (coral outline, 2×4 px shake, 160 ms) on a kit plate (a `KitRole`) or a belt slot (0-3). */
  flashRefused(control: KitRole | number): void {
    if (typeof control === 'number') this.belt.flashRefused(control);
    else this.kit.flashRefused(control);
  }

  setBotConfig(config: BotRaidConfig): void {
    this.legacyPicker?.setBotConfig(config);
  }

  render(s: HudState): void {
    this.lastClassId = s.classId;
    const lobby = s.onlineLobby ?? null;
    // While finding a raid the rendered map can still be the Sanctuary preview.
    // raidFloor can also refer to the previous raid until the new snapshot binds.
    const pendingPreset = s.phase === 'pick' && lobby?.status === 'in_raid' && !lobby.rejoining && lobby.squadPreset;
    const deployMap = pendingPreset ? normalizeMapId(pendingPreset) : s.mapId;
    const map = MAP_DEFS.find(m => m.id === deployMap);
    const mapName = map?.name ?? s.roomName;
    const heroTeam = s.heroTeam ?? 1;
    const heroId = s.localActorId !== undefined && s.localActorId >= 0 ? s.localActorId : (s.hero?.id ?? -1);
    const players = s.players ?? [];
    this.deploy.update({
      phase: s.phase,
      paused: s.paused,
      elapsedSec: s.elapsedSec,
      mapName,
      mapArt: map ? mapArtUrl(map.id) : undefined,
      heroId,
      heroTeam,
      players,
      lobbyStatus: lobby?.status,
      lobbySquad: lobby ? lobby.squad.map((m) => m.name).filter((n) => n !== lobby.you) : undefined,
      rejoining: lobby?.rejoining,
    });
    const showPick = s.phase === 'pick';
    const showOutcome = s.phase === 'extracted' || s.phase === 'fallen';
    const showPause = s.phase === 'playing' && s.paused;
    if (this.metaShell) {
      this.metaShell.setVisible(showPick);
    } else {
      this.legacyPicker?.render(s, showPick);
    }
    if (this.settlementOverlay && this.metaBackend) {
      this.settlementOverlay.render(showOutcome, s.settlement ?? null, this.metaBackend.catalog);
    } else {
      this.outcomeScreen.classList.toggle('show', showOutcome);
    }
    this.raidLayer.classList.toggle('hidden', showPick);
    if (this.raidLayer.dataset.map !== (s.mapId ?? '')) this.raidLayer.dataset.map = s.mapId ?? '';
    const scheme = s.controlScheme ?? this.input.getControlScheme();
    const isMoba = scheme === 'moba';
    this.pauseScreen.render(showPause, s.muted, isMoba);
    if (this.lastHintScheme !== scheme) {
      this.lastHintScheme = scheme;
      this.kit.setControls(scheme);
      setBriefKitKeys([this.deploy.element, this.deploy.brief.element], this.kit.keycaps(), this.input.isTouchMode ? 'touch' : scheme);
      this.hintEl.innerHTML = isMoba
        ? `<strong>RMB</strong> Move / Attack · <strong>LMB</strong> Attack · <strong>A</strong> Attack-Move · <strong>S</strong> Stop · <strong>F</strong> Loot`
        : `<strong>WASD</strong> Move · <strong>LMB</strong> Attack Enemy · <strong>RMB</strong> Heavy · <strong>F</strong> Loot`;
    }

    if (showPick || showOutcome) {
      this.killFeed.update(
        { phase: s.phase, elapsedSec: s.elapsedSec, kills: s.kills, bossAlive: s.bossAlive, players: s.players ?? [], seams: s.seams },
        { paused: s.paused, hp: s.hero?.hp ?? 0, maxHp: s.hero?.maxHp ?? 1, downed: false, bleedRatio: 1 }
      );
      this.extractionCompass.update({
        phase: s.phase,
        paused: s.paused,
        drawerOpen: false,
        hero: s.hero,
        seams: s.seams,
        remainingSec: 0,
        elapsedSec: s.elapsedSec,
      });
    }

    if (showOutcome) {
      if (this.settlementOverlay) return;
      this.renderLegacyOutcome(s);
      return;
    }

    const rs = s.raidStatus;
    const meta = CLASS_META[s.classId];
    this.frame.render({
      classId: s.classId,
      roomName: s.roomName,
      hero: s.hero,
      inventory: s.inventory,
      raidStatus: rs,
      equippedSkins: this.metaBackend?.getSnapshot().save.equippedSkins,
    });

    // Allied squadmates + the rival raiders alive counter (offline bots and online human squadmates alike)
    const allies = allyEntries(players, heroId, heroTeam);
    const rivals = players.filter((p) => p.team !== heroTeam);
    this.squad.render(allies);
    this.squad.renderNet(s.netStatus);

    // Raid countdown (amber <= 60 s, coral <= 25 s)
    const remainingSec = rs && rs.raidTickEnd > 0 ? Math.max(0, rs.raidTicksLeft / 60) : Math.max(0, 180 - s.elapsedSec);
    this.stats.render({
      kills: s.kills,
      haulValue: s.haulValue,
      remainingSec,
      rivals: rivals.length > 0 ? { alive: rivals.filter((p) => p.alive && !p.extracted).length, total: rivals.length } : null,
      isMoba,
      cameraTunerOpen: Boolean(s.cameraTunerOpen),
      mode: this.deploy.modeParts({ players, heroId, heroTeam, mapName }),
    });

    // Downed: the portrait greys, kit + belt stay in place dimmed and inert (SPEC-0013 AC-4); the panel is Phase 5's to replace
    const spectating = Boolean(s.spectating || s.spectateTarget);
    const isDowned = Boolean(rs?.heroDowned && !s.spectateTarget && !s.spectating);
    this.frame.setDowned(isDowned);
    this.kit.setDowned(isDowned);
    this.belt.setDowned(isDowned);
    this.feed.renderSpectator(spectating, s.spectateTarget);
    this.feed.renderBoss(showsBoss(s.bossAlive, s.roomName, s.bossTitle), s.roomName, s.bossHp, s.bossMaxHp, s.bossTitle);

    // Kit bar: the Q, E and R names and icons are the class's fixed moves (GDD §3.2). A saved skill bar does not change them (#64).
    this.kit.render({
      classId: s.classId,
      names: { light: meta.weaponLabel, heavy: meta.heavyLabel, mobility: 'Dodge', ...kitSkillNames(s.classId) },
      cooldowns: s.cooldowns,
      charge: heavyCharge(rs),
      chargeRole: s.hero?.moveName === meta.skillTips.q.move ? 'q' : 'heavy',
    });
    this.belt.render(s.inventory, s.cooldowns.tonic, s.hero);

    // Action bar (SPEC-0017): every action in progress, above the kit; refusals pin above their control (`refusals`)
    this.raidActions.render({
      playing: s.phase === 'playing',
      spectating,
      hero: s.hero,
      heroTeam,
      inventory: s.inventory,
      raid: rs ?? null,
      roster: players,
      seams: s.seams,
      activeChest: s.activeChest,
      activeBody: s.activeBody ?? null,
      searchPlace: s.searchPlace ?? '',
      giveUpProgress: s.giveUpProgress ?? 0,
      strangerPrompt: s.strangerPrompt,
    });

    // Banner, and the interact / channel prompt (an active revive or seam channel overrides the plain prompt)
    this.feed.renderBanner(s.bannerText);
    // #65: a downed, eliminated or spectating player gets no action instruction (prompt or hint).
    const canAct = Boolean(s.hero) && !rs?.heroDowned && !spectating;
    const prompt = derivePrompt(s.interactPrompt, rs, s.seams, s.players, heroId, canAct, this.raidActions.strangerKey);
    this.feed.renderPrompt(prompt, isDowned || spectating);
    this.hintEl.classList.toggle('is-off', s.phase === 'playing' && !canAct);

    // Loot / Bag / Pile / Body drawer
    this.lootDrawer.setClassId(s.classId);
    const showDrawer = Boolean((s.activeChest || s.activeBody || s.activePile || s.bagOpen) && !isDowned && !spectating);
    this.lootDrawer.render(showDrawer, s.activeChest, s.activeBody ?? null, s.activePile ?? null, s.inventory, s.searchPlace);

    // Epic 11: off-screen extraction rift compass, escalation alerts, kill feed, low-HP vignette.
    const totalDurationSec = rs && rs.raidTickEnd > 0 ? rs.raidTickEnd / 60 : 180;
    const compassObserver = spectating && s.spectateTarget ? { x: s.spectateTarget.x, z: s.spectateTarget.z } : s.hero;
    this.extractionCompass.update({
      phase: s.phase,
      paused: s.paused,
      drawerOpen: showDrawer,
      hero: compassObserver,
      seams: s.seams,
      remainingSec,
      elapsedSec: s.elapsedSec,
      totalDurationSec,
    });
    this.killFeed.update(
      { phase: s.phase, elapsedSec: s.elapsedSec, kills: s.kills, bossAlive: s.bossAlive, players, seams: s.seams },
      spectating
        ? { paused: s.paused, hp: 1, maxHp: 1, downed: false, bleedRatio: 1 }
        : { paused: s.paused, hp: s.hero?.hp ?? 0, maxHp: s.hero?.maxHp ?? 1, downed: Boolean(rs?.heroDowned), bleedRatio: rs?.heroBleedRatio ?? 1 }
    );
  }

  /** The plain Extracted / Fallen card used when no `MetaBackend` supplies the settlement overlay. */
  private renderLegacyOutcome(s: HudState): void {
    renderLegacyOutcome({ title: this.outcomeTitle, sub: this.outcomeSub, stats: this.outcomeStats, items: this.outcomeItems }, s);
  }

  /** Keycaps follow the player's binds: the kit plates (Light/Heavy/Mobility/Q/E/R) and the pause menu's mute label. */
  syncKeybinds(kb: Partial<KitBinds> & { mute?: string; reviveStranger?: string }): void {
    if (kb.reviveStranger) this.raidActions.strangerKey = formatKeyCode(kb.reviveStranger);
    this.kit.setControls(this.input.getControlScheme(), kb);
    this.lastHintScheme = '';
    if (kb.mute) this.pauseScreen.setMuteKey(formatKeyCode(kb.mute));
  }
}
