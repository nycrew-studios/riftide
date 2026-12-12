// The raid HUD facade. `RaidHud` owns the screens (class picker, pause, outcome, meta hub) and the in-raid HUD layer, and
// keeps one `render(state)` entry. The in-raid pieces live in `ui/hud/`: frame, squad, stats, feed, kit bar, belt, touch.
import { CLASS_META, CMD, type BotRaidConfig, type PlayerClassId } from '../sim/types';
import type { ActorSnapshot, BodyContainerInfo, ChestContainerInfo, FloorPileInfo, HeroInventoryInfo, NetRaidStatus, PlayerRosterEntry, RaidStatusInfo, SeamInfo } from '../sim/types';
import type { UnifiedInput } from '../sim/input';
import { LootDrawer } from './loot/lootPanels';
import type { HudActions } from './hud/hudActions';
export type { HudActions } from './hud/hudActions';
import type { OnlineLobbyState } from '../sim/onlineClient';
import type { ControlScheme, KeybindMap, MetaBackend, MetaTabTarget, RaidSettlementReport, UserSettings } from '../meta/types';
import { DEFAULT_KEYBINDS, readOnboardingDismissed, writeOnboardingDismissed } from '../meta/settingsStore';
import { MAP_DEFS, playerClassToServer } from '../meta/catalog';
import { MetaHubShell } from './meta/metaShell';
import { SettlementOverlay } from './meta/settlementView';
import { ExtractionCompass } from './extractionCompass';
import { KillFeedController } from './killFeed';
import { DeployVeil } from './deployVeil';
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
import { raidValues } from './raidValues';
import { HudFeed, derivePrompt } from './hud/feed';
import { KitBar } from './hud/kitBar';
import { RaidActions } from './hud/raidActions';
import { renderLegacyOutcome } from './hud/legacyOutcome';
import type { ActionTuning } from './hud/actionModel';
import { TacticalBelt } from './hud/belt';
import { buildTouchControls } from './hud/touch';
import { heavyCharge, formatKeyCode, type KitRole } from './hud/kitModel';
import { moveKeys } from './deploy/briefData';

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
  cooldowns: { q: number; e: number; r: number; tonic: number };
  inventory: HeroInventoryInfo | null;
  activeChest: ChestContainerInfo | null;
  reliquary?: import('../sim/types').ReliquaryInfo | null;
  activeBody?: BodyContainerInfo | null;
  activePile?: FloorPileInfo | null;
  bagOpen: boolean;
  interactPrompt: string | null;
  strangerName?: string | null;
  /** What the hero is searching, for the action bar: the chest's label or the body's owner. */
  searchPlace?: string | null;
  bannerText: string | null;
  seams: SeamInfo[];
  bossAlive: boolean;
  bossBarRoom: string | null;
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
  private binds = DEFAULT_KEYBINDS;
  private seamChannelTicks?: number;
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
        heroLibrary: actions.heroLibrary,
        defaultServerUrl: actions.defaultServerUrl ?? 'ws://localhost:8080/ws/lobby',
        autoOpenOnline: Boolean(actions.autoOpenOnline),
        onLaunchClass: (cid, bots) => this.actions.onSelectClass(cid, bots),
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

    this.pauseScreen = new PauseScreen(this.root, actions, () => ({ callsign: this.metaBackend?.getSnapshot().save.callsign, classId: playerClassToServer(this.lastClassId), mapId: this.metaBackend?.getSnapshot().activeMap }), this.input.isTouchMode);

    // 3. Outcome Screen (Extracted / Fallen) — upgraded SettlementOverlay when metaBackend is present
    if (this.metaBackend) {
      this.settlementOverlay = new SettlementOverlay(this.root, {
        onOpenReward: (target) => {
          this.metaShell?.openReward(target);
          this.actions.onReturnToMenu();
        },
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
      onInteractHeld: held => this.input.setTouchInteract(held),
      onStrangerHeld: held => this.input.setStrangerHeld(held),
      touch: this.input.isTouchMode,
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
      onHelp: this.actions.onHelp,
      onRefusalCue: () => this.actions.onRefusalCue?.(),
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
      interactCode: () => this.binds.interact,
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
    const leftColumn = el('div', 'hud-left-column');
    leftColumn.append(this.frame.element, topLeft);
    this.raidLayer.append(
      leftColumn,
      this.stats.element,
      ...this.feed.elements(),
      this.feed.promptEl,
      this.feed.strangerEl,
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

  public setMapNotice(text: string, failed: boolean): void { this.metaShell?.setMapNotice(text, failed); }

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

  get interactControl(): string { return this.input.isTouchMode ? 'USE' : formatKeyCode(this.binds.interact); }

  /** The pinned refusal toasts (SPEC-0017 §3.2): `pin(controlEl, reason)` shakes the control and pins the reason above it. */
  get refusals(): RaidActions['toasts'] { return this.raidActions.toasts; }

  /** The channel lengths for the action bar's time text (`parseActionTuning`); the bar stays empty until set. */
  setActionTuning(t: ActionTuning): void {
    this.seamChannelTicks = t.seamChannelTicks;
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
    const heroId = s.hero?.id ?? -1;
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
    // SPEC-0021 AC-87. A replacement socket can open before the raid snapshot arrives.
    const reconnecting = lobby?.status === 'reconnecting_raid' || lobby?.rejoining === true;
    const onlineRaid = lobby?.status === 'in_raid' || s.netStatus?.active;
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
    const scheme = s.controlScheme ?? this.input.getControlScheme();
    const isMoba = scheme === 'moba';
    this.pauseScreen.render(showPause, s.muted, isMoba, reconnecting ? 'reconnecting' : onlineRaid ? 'online' : 'local');
    const twoStage = s.seams[0]?.twoStage ?? true;
    const hintKey = scheme + '/' + s.classId + '/' + twoStage;
    if (this.lastHintScheme !== hintKey) {
      this.lastHintScheme = hintKey;
      const kb = this.binds;
      this.deploy.configureBrief(s.classId, scheme, kb, twoStage);
      const hints = isMoba
        ? [['RMB', 'Move'], ['LMB', 'Attack'], [formatKeyCode(kb.attackMove), 'Attack-Move'], [formatKeyCode(kb.stopMove), 'Stop']]
        : [[moveKeys(kb), 'Move'], ['LMB', 'Light'], ['RMB', 'Heavy']];
      hints.push([this.interactControl, 'Chests & Loot']);
      this.hintEl.replaceChildren();
      for (const [key, action] of hints) {
        if (this.hintEl.firstChild) this.hintEl.append(' · ');
        this.hintEl.append(el('strong', undefined, key), ' ' + action);
      }
    }

    if (showPick || showOutcome) {
      this.killFeed.update(
        { phase: s.phase, elapsedSec: s.elapsedSec, kills: s.kills, bossAlive: s.bossAlive, players: s.players ?? [], seams: s.seams },
        { paused: s.paused, hp: s.hero?.hp ?? 0, maxHp: s.hero?.maxHp ?? 1, downed: false, bleedRatio: 1 }
      );
      this.extractionCompass.reset();
    }

    if (showOutcome) {
      if (this.settlementOverlay) return;
      renderLegacyOutcome({ title: this.outcomeTitle, sub: this.outcomeSub, stats: this.outcomeStats, items: this.outcomeItems }, s);
      return;
    }

    const rs = s.raidStatus;
    const meta = CLASS_META[s.classId];
    const snap = this.metaBackend?.getSnapshot();
    const spectating = Boolean(s.spectating || s.spectateTarget);
    this.frame.render({
      spectating,
      classId: s.classId,
      roomName: s.roomName,
      hero: s.hero,
      inventory: s.inventory,
      raidStatus: rs,
      equippedSkins: snap?.save.equippedSkins,
    });

    // Allied squadmates + the rival raiders alive counter (offline bots and online human squadmates alike)
    const allies = players.filter((p) => p.team === heroTeam && p.actorId !== heroId);
    const rivals = players.filter((p) => p.team !== heroTeam);
    this.squad.render(allies);
    this.squad.renderNet(s.netStatus, reconnecting);

    // Raid countdown (amber <= 60 s, coral <= 25 s)
    const remainingSec = rs && rs.raidTickEnd > 0 ? Math.max(0, rs.raidTicksLeft / 60) : Math.max(0, 180 - s.elapsedSec);
    this.stats.render({
      kills: s.kills,
      itemValues: raidValues(s.inventory),
      remainingSec,
      rivals: rivals.length > 0 ? { alive: rivals.filter((p) => p.alive && !p.extracted).length, total: rivals.length } : null,
      isMoba,
      cameraTunerOpen: Boolean(s.cameraTunerOpen),
      mode: this.deploy.modeParts({ players, heroId, heroTeam, mapName }),
    });

    // Downed: the portrait greys, kit + belt stay in place dimmed and inert (SPEC-0013 AC-4); the panel is Phase 5's to replace
    const isDowned = Boolean(rs?.heroDowned && !s.spectateTarget && !s.spectating);
    this.frame.setDowned(isDowned);
    this.kit.setDowned(isDowned);
    this.belt.setDowned(isDowned);
    this.feed.renderSpectator(spectating, s.spectateTarget);
    this.feed.renderBoss(s.bossBarRoom, s.bossHp, s.bossMaxHp);

    // Kit bar: skill names follow the bound Skill Tree actives when set in the Meta Hub
    let nameQ = meta.skills.q;
    let nameE = meta.skills.e;
    let nameR = meta.skills.r;
    let boundBar: readonly string[] = ['', '', ''];
    if (this.metaBackend && snap) {
      const srvCls = playerClassToServer(s.classId);
      if (snap.save.classId === srvCls) {
        const tree = this.metaBackend.catalog.skillTrees[srvCls];
        const nameOf = (id: string, fallback: string) => (id && tree.nodes.find((n) => n.id === id)?.name) || fallback;
        boundBar = snap.save.skillBar;
        nameQ = nameOf(boundBar[0], nameQ);
        nameE = nameOf(boundBar[1], nameE);
        nameR = nameOf(boundBar[2], nameR);
      }
    }
    this.kit.setControls(scheme);
    this.kit.render({
      classId: s.classId,
      names: { light: meta.weaponLabel, heavy: meta.heavyLabel, mobility: 'Dodge', q: nameQ, e: nameE, r: nameR },
      boundArt: boundBar,
      cooldowns: s.cooldowns,
      charge: heavyCharge(rs),
    });
    this.belt.render(s.inventory, s.cooldowns.tonic, s.hero);

    // Action bar (SPEC-0017): every action in progress, above the kit; refusals pin above their control (`refusals`)
    const strangerControl = this.input.isTouchMode ? 'REVIVE' : formatKeyCode(this.binds.reviveStranger);
    const target = rs && rs.heroRevivingSlot >= 0 ? players.find(p => p.playerSlot === rs.heroRevivingSlot) : null;
    const helpingStranger = !!target && target.team !== heroTeam;
    this.raidActions.render({
      reviveControl: helpingStranger ? strangerControl : this.interactControl,
      playing: s.phase === 'playing',
      spectating,
      hero: s.hero,
      heroTeam,
      inventory: s.inventory,
      raid: rs ?? null,
      roster: players,
      seams: s.seams,
      activeChest: s.activeChest,
      reliquary: s.reliquary,
      activeBody: s.activeBody ?? null,
      searchPlace: s.searchPlace ?? '',
      giveUpProgress: s.giveUpProgress ?? 0,
    });

    // Banner, and the interact / channel prompt (an active revive or seam channel overrides the plain prompt)
    this.feed.renderBanner(s.bannerText);
    const prompt = derivePrompt(s.interactPrompt, rs, s.seams, s.players, s.hero?.id ?? -1,
      this.interactControl, strangerControl, heroTeam);
    const busy = target || (rs?.heroExecutingSlot ?? -1) >= 0 || (s.interactPrompt && !prompt);
    const stranger = helpingStranger ? target.name : busy ? null : s.strangerName ?? null;
    this.feed.renderStranger(spectating ? null : stranger, strangerControl, this.input.isTouchMode);
    // A downed raider can still use a rift. Main limits downed prompts to that action.
    this.feed.renderPrompt(prompt, spectating);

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
      raidStatus: rs,
      channelTicks: this.seamChannelTicks,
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

  /** Keycaps follow the player's binds: the kit plates (Light/Heavy/Mobility/Q/E/R) and the pause menu's mute label. */
  syncKeybinds(kb: Partial<KeybindMap>): void {
    this.binds = { ...this.binds, ...kb };
    this.lastHintScheme = '';
    this.pauseScreen.setKeybinds(this.binds);
    this.raidActions.bar.syncKeybinds(kb);
    this.kit.setControls(this.input.getControlScheme(), kb);
    if (kb.mute) this.pauseScreen.setMuteKey(formatKeyCode(kb.mute));
  }
}
