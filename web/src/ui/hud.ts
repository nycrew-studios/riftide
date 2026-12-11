import {
  CLASS_META,
  CMD,
  RAID_PLACE,
  type ActorSnapshot,
  type BodyContainerInfo,
  type BotDifficulty,
  type BotRaidConfig,
  type ChestContainerInfo,
  type FloorPileInfo,
  type HeroInventoryInfo,
  type NetRaidStatus,
  type PlayerClassId,
  type PlayerRosterEntry,
  type RaidStatusInfo,
  type SeamInfo,
  SEAM_STATE,
} from '../sim/types';
import type { UnifiedInput } from '../sim/input';
import { buildConsumableBelt, CONSUMABLE_BELT_SIZE } from '../sim/consumables';
import { LootDrawer } from './lootDrawer';
import { OnlineLobbyPanel, type OnlinePanelActions } from './onlinePanel';
import type { OnlineLobbyState } from '../sim/onlineClient';
import type {
  ControlScheme,
  MetaBackend,
  MetaTabId,
  RaidSettlementReport,
  UserSettings,
} from '../meta/types';
import { readOnboardingDismissed, writeOnboardingDismissed } from '../meta/settingsStore';
import { playerClassToServer } from '../meta/catalog';
import { MetaHubShell } from './meta/metaShell';
import { SettlementOverlay } from './meta/settlementView';
import { UI_ICONS } from './icons';
import { ExtractionCompass } from './extractionCompass';
import { KillFeedController } from './killFeed';
import { OnboardingStrip } from './onboardingStrip';
import { mountFeedbackModal, type FeedbackModalController } from './feedbackModal';
import {
  heroPortraitUrl,
  itemArtImg,
  skillArtImg,
  slotSkillArtId,
  UI_ART,
  type SkillSlot,
} from './art';
import { getSkinById, resolveEquippedSkinId } from '../meta/skinsCatalog';
import type { HeroModelPack } from '../actors/gltfActors';
import { getMapTitle, type MapId } from '../world/mapSwitcher';
import { feelTrace, traceHud } from '../trace/feelTrace';
import {
  DRINK_INTERRUPT_FLASH_S,
  drinkProgress,
  regenCountdownText,
  regenGhost,
  smoothHpDisplay,
} from '../feedback/drinkFeedback';

export interface HudActions {
  onSelectClass: (classId: PlayerClassId) => void;
  onBotConfigChange?: (config: BotRaidConfig) => void;
  onDiveAgain: () => void;
  onRestartRaid: () => void;
  onReturnToMenu: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onToggleFog: () => void;
  onToggleControlScheme?: () => void;
  onUseConsumable?: (slotIndex: number) => void;
  onToggleCameraTuner?: () => void;
  onToggleBag: () => void;
  onInteract: () => void;
  onGiveUp?: () => void;
  onSpectateCycle?: (delta: number) => void;
  onLeaveSpectate?: () => void;
  onTakeChestItem: (chestIdx: number, slot: number) => void;
  onTakeBodyItem?: (bodyIdx: number, slot: number) => void;
  onTakePileItem?: (pileIdx: number, slot: number) => void;
  onEquipBagSlot: (bagSlot: number) => void;
  onUnequipWornSlot?: (wornSlotIdx: number) => void;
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
  onOpenMetaTab?: (tab: MetaTabId) => void;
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
  torchFog: boolean;
  controlScheme?: ControlScheme;
  fogButtonLabel?: string;
  cameraTunerOpen?: boolean;
  cooldowns: { q: number; e: number; r: number; tonic: number };
  inventory: HeroInventoryInfo | null;
  activeChest: ChestContainerInfo | null;
  activeBody?: BodyContainerInfo | null;
  activePile?: FloorPileInfo | null;
  bagOpen: boolean;
  interactPrompt: string | null;
  bannerText: string | null;
  seams: SeamInfo[];
  bossAlive: boolean;
  bossHp: number;
  bossMaxHp: number;
  settlement?: RaidSettlementReport | null;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export class RaidHud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;
  private readonly input: UnifiedInput;

  // Screens
  private readonly pickerScreen: HTMLElement;
  private readonly pickerEyebrow: HTMLElement | null = null;
  private readonly classModelTags: Partial<Record<PlayerClassId, HTMLElement>> = {};
  private readonly mapButtons: Array<{ id: MapId; btn: HTMLButtonElement }> = [];
  private readonly modelPackButtons: Array<{ pack: HeroModelPack; btn: HTMLButtonElement }> = [];
  private activeMapId: MapId;
  private activeModelPack: HeroModelPack;
  private readonly pauseScreen: HTMLElement;
  private readonly pauseMuteBtn: HTMLButtonElement;
  private readonly pauseCtrlBtn: HTMLButtonElement;
  private readonly pauseKeyGrid: HTMLElement;
  private lastPauseScheme = '';
  private muteKeyLabel = 'N';
  private readonly outcomeScreen: HTMLElement;
  private readonly outcomeTitle: HTMLElement;
  private readonly outcomeSub: HTMLElement;
  private readonly outcomeStats: HTMLElement;
  private readonly outcomeItems: HTMLElement;

  // Raid HUD elements
  private readonly raidLayer: HTMLElement;
  private readonly heroCrestEl: HTMLElement;
  private lastCrestSig = '';
  private readonly hpFill: HTMLElement;
  private readonly hpVal: HTMLElement;
  // SPEC-0002 (AC-8): the regen's ghost segment behind the fill, its countdown pill, the smoothed shown health
  private readonly hpGhost: HTMLElement;
  private readonly regenPill: HTMLElement;
  private shownHp = Number.NaN;
  private lastHpFrameMs = 0;
  private drinkFlashUntilMs = 0;
  private readonly stamFill: HTMLElement;
  private readonly stamVal: HTMLElement;
  private readonly manaRow: HTMLElement;
  private readonly manaFill: HTMLElement;
  private readonly manaVal: HTMLElement;
  private readonly classBadge: HTMLElement;
  private readonly roomBadge: HTMLElement;
  private readonly gearStrip: HTMLElement;
  private readonly squadPanel: HTMLElement;
  private readonly botConfigButtons: Array<{
    group: 'ally' | 'rival' | 'diff';
    value: string | number;
    btn: HTMLButtonElement;
  }> = [];
  private botConfig: BotRaidConfig = { allyCount: 1, rivalCount: 2, difficulty: 'normal' };

  private readonly killsVal: HTMLElement;
  private readonly raidersBox: HTMLElement;
  private readonly raidersVal: HTMLElement;
  private readonly haulVal: HTMLElement;
  private readonly timerVal: HTMLElement;
  private readonly fogBtn: HTMLButtonElement;
  private readonly ctrlBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;

  private readonly bossBar: HTMLElement;
  private readonly bossNameEl: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly bossHpText: HTMLElement;

  private readonly bannerEl: HTMLElement;
  private readonly promptEl: HTMLButtonElement;
  private readonly skillBar: HTMLElement;
  private readonly skillBarHint: HTMLElement;
  private readonly skillSlots: Record<
    'q' | 'w' | 'e' | 'r',
    { btn: HTMLElement; key: HTMLElement; ico: HTMLElement; cd: HTMLElement; name: HTMLElement }
  >;
  private lastSkillArtSig = '';
  private readonly consumableSlots: Array<{
    btn: HTMLElement;
    key: HTMLElement;
    ico: HTMLElement;
    name: HTMLElement;
    count: HTMLElement;
    cd: HTMLElement;
  }> = [];
  private readonly chargeBar: HTMLElement;
  private readonly chargeFill: HTMLElement;
  private readonly chargeLbl: HTMLElement;
  private readonly statusPills: HTMLElement;
  private readonly downedPanel: HTMLElement;
  private readonly downedFill: HTMLElement;
  private readonly downedTimer: HTMLElement;
  private readonly giveUpFill: HTMLElement;
  private readonly spectatorPanel: HTMLElement;
  private readonly spectatorName: HTMLElement;
  private readonly netBadge: HTMLElement;

  private readonly lootDrawer: LootDrawer;
  private readonly extractionCompass: ExtractionCompass;
  private readonly killFeed: KillFeedController;
  private readonly onboardingStrip: OnboardingStrip;
  private readonly feedbackModal: FeedbackModalController;
  private readonly onlinePanel: OnlineLobbyPanel | null;
  private readonly metaShell: MetaHubShell | null;
  private readonly settlementOverlay: SettlementOverlay | null;
  private readonly metaBackend: MetaBackend | null;
  private readonly touchLayer: HTMLElement;
  private readonly touchSkillArt: Partial<Record<SkillSlot, HTMLElement>> = {};

  private lastClassId: PlayerClassId = 'player';
  private lastGearSignature = '';
  private lastSquadSignature = '';
  private lastStatusSignature = '';

  constructor(container: HTMLElement, input: UnifiedInput, actions: HudActions) {
    this.root = container;
    this.input = input;
    this.actions = actions;
    this.metaBackend = actions.metaBackend ?? null;
    this.activeMapId = actions.initialMapId ?? 'citadel_grounds';
    this.activeModelPack = actions.initialModelPack ?? 'league';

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
      this.onlinePanel = null;
    } else {
      this.metaShell = null;
      // 1. Legacy Class Picker Overlay (fallback when metaBackend is not supplied)
      this.pickerScreen = el('div', 'screen show', '');
      this.pickerScreen.id = 'picker-screen';
      const pickerCard = el('div', 'modal-card picker-card');
      this.pickerEyebrow = el('div', 'eyebrow', `${getMapTitle(this.activeMapId)} · EXTRACTION SLICE`);
      pickerCard.append(
        this.pickerEyebrow,
        el('h1', 'brand-title', 'RIFTIDE'),
        el(
          'p',
          'subtitle',
          'Choose your arena, hero models, and class. Battle monsters and rival bot raiders, then tear an extraction rift.'
        )
      );

      const grid = el('div', 'class-grid');
      const modelTags: Partial<Record<PlayerClassId, HTMLElement>> = {};
      (['player', 'z_archer', 'wizard'] as PlayerClassId[]).forEach((cid, i) => {
        const meta = CLASS_META[cid];
        const card = el('button', 'class-card');
        card.type = 'button';
        card.dataset.classId = cid;
        card.style.setProperty('--cls-color', meta.colorHex);
        card.innerHTML = `
          <div class="class-key">${i + 1}</div>
          <div class="class-name">${meta.title}</div>
          <div class="class-sub">${meta.subtitle}</div>
          <div class="class-weapon">${meta.weaponLabel} · RMB ${meta.heavyLabel}</div>
          <div class="class-skills"><span>Q</span> ${meta.skills.q} · <span>E</span> ${meta.skills.e} · <span>R</span> ${meta.skills.r}</div>
        `;
        const tag = el('div', 'class-sub', '');
        tag.dataset.modelTag = cid;
        card.append(tag);
        modelTags[cid] = tag;
        card.addEventListener('click', () => this.actions.onSelectClass(cid));
        grid.append(card);
      });
      this.classModelTags = modelTags;
      pickerCard.append(grid);

      // Map & Character Model Pack selector bar
      const arenaModelBar = el('div', 'bot-config-bar');
      arenaModelBar.id = 'arena-model-bar';

      const mapWrap = el('div', 'bot-group');
      mapWrap.append(el('span', 'bot-group-lbl', 'Map'));
      const mapRow = el('div', 'bot-pill-row');
      const MAP_OPTIONS: Array<{ id: MapId; text: string }> = [
        { id: 'summoners_rift', text: "Summoner's Rift" },
        { id: 'citadel_grounds', text: 'Citadel Grounds' },
        { id: 'citadel_grounds_2', text: 'The Drowned Parish' },
        { id: 'sunken_vault', text: 'Sunken Vault' },
        { id: 'rupture_camp', text: 'Rupture Camp' },
      ];
      for (const opt of MAP_OPTIONS) {
        const b = el('button', 'pill-btn bot-opt-btn', opt.text);
        b.type = 'button';
        b.dataset.mapOption = opt.id;
        b.addEventListener('click', () => {
          if (this.activeMapId === opt.id) return;
          this.activeMapId = opt.id;
          this.syncArenaModelButtons();
          this.actions.onMapChange?.(opt.id);
        });
        this.mapButtons.push({ id: opt.id, btn: b });
        mapRow.append(b);
      }
      mapWrap.append(mapRow);
      arenaModelBar.append(mapWrap);

      const modelWrap = el('div', 'bot-group');
      modelWrap.append(el('span', 'bot-group-lbl', 'Models'));
      const modelRow = el('div', 'bot-pill-row');
      const MODEL_OPTIONS: Array<{ pack: HeroModelPack; text: string }> = [
        { pack: 'league', text: 'League (Riven · Caitlyn · Veigar)' },
        { pack: 'base', text: 'Base Heroes (3 Original)' },
      ];
      for (const opt of MODEL_OPTIONS) {
        const b = el('button', 'pill-btn bot-opt-btn', opt.text);
        b.type = 'button';
        b.dataset.modelPack = opt.pack;
        b.addEventListener('click', () => {
          if (this.activeModelPack === opt.pack) return;
          this.activeModelPack = opt.pack;
          this.syncArenaModelButtons();
          this.actions.onModelPackChange?.(opt.pack);
        });
        this.modelPackButtons.push({ pack: opt.pack, btn: b });
        modelRow.append(b);
      }
      modelWrap.append(modelRow);
      arenaModelBar.append(modelWrap);

      this.syncArenaModelButtons();
      pickerCard.append(arenaModelBar);

      const botBar = el('div', 'bot-config-bar');
      const addBotGroup = (
        label: string,
        group: 'ally' | 'rival' | 'diff',
        opts: Array<{ text: string; value: string | number }>
      ) => {
        const wrap = el('div', 'bot-group');
        wrap.append(el('span', 'bot-group-lbl', label));
        const row = el('div', 'bot-pill-row');
        for (const opt of opts) {
          const b = el('button', 'pill-btn bot-opt-btn', opt.text);
          b.type = 'button';
          b.dataset.botGroup = group;
          b.dataset.botVal = String(opt.value);
          b.addEventListener('click', () => {
            if (group === 'ally') this.botConfig = { ...this.botConfig, allyCount: Number(opt.value) };
            if (group === 'rival') this.botConfig = { ...this.botConfig, rivalCount: Number(opt.value) };
            if (group === 'diff') this.botConfig = { ...this.botConfig, difficulty: opt.value as BotDifficulty };
            this.syncBotConfigButtons();
            this.actions.onBotConfigChange?.({ ...this.botConfig });
          });
          this.botConfigButtons.push({ group, value: opt.value, btn: b });
          row.append(b);
        }
        wrap.append(row);
        botBar.append(wrap);
      };
      addBotGroup('Squadmates', 'ally', [
        { text: '0', value: 0 },
        { text: '1', value: 1 },
        { text: '2', value: 2 },
        { text: '3', value: 3 },
      ]);
      addBotGroup('Rival Bots', 'rival', [
        { text: '0', value: 0 },
        { text: '2', value: 2 },
        { text: '4', value: 4 },
        { text: '6', value: 6 },
      ]);
      addBotGroup('Bot Skill', 'diff', [
        { text: 'Easy', value: 'easy' },
        { text: 'Normal', value: 'normal' },
        { text: 'Hard', value: 'hard' },
      ]);
      this.syncBotConfigButtons();
      pickerCard.append(botBar);

      if (actions.online) {
        this.onlinePanel = new OnlineLobbyPanel(
          pickerCard,
          actions.defaultServerUrl ?? 'ws://localhost:8080/ws/lobby',
          Boolean(actions.autoOpenOnline),
          actions.online
        );
      } else {
        this.onlinePanel = null;
      }

      pickerCard.append(
        el(
          'div',
          'picker-hint',
          this.input.isTouchMode
            ? 'Touch twin-stick enabled · Tap a class to enter the dungeon'
            : 'WASD Move · Mouse Aim · LMB Light · RMB Heavy · Q/E/R Skills · Shift Dodge · F Loot/Extract · Tab Gear'
        )
      );
      this.pickerScreen.append(pickerCard);
    }

    // 2. Pause / Reset Menu Screen (Esc or Menu button)
    this.pauseScreen = el('div', 'screen');
    this.pauseScreen.id = 'pause-screen';
    const pauseCard = el('div', 'modal-card pause-card');
    const pauseEmblem = el('img', 'pause-emblem');
    pauseEmblem.src = UI_ART.emblem;
    pauseEmblem.alt = '';
    pauseEmblem.draggable = false;
    pauseCard.append(
      pauseEmblem,
      el('div', 'eyebrow', 'THE SUNKEN VAULT · PAUSED'),
      el('h1', 'brand-title', 'MENU'),
      el('p', 'subtitle', 'Resume your delve, restart fresh with the same class, or return to the main menu to switch classes.')
    );
    const pauseBtns = el('div', 'pause-actions');
    const resumeBtn = el('button', 'action-btn', 'Resume Raid (Esc)');
    resumeBtn.type = 'button';
    resumeBtn.id = 'pause-resume-btn';
    resumeBtn.addEventListener('click', () => this.actions.onTogglePause());

    const secondaryRow = el('div', 'pause-secondary-row');
    const restartBtn = el('button', 'action-btn secondary', 'Restart Raid');
    restartBtn.type = 'button';
    restartBtn.id = 'pause-restart-btn';
    restartBtn.addEventListener('click', () => this.actions.onRestartRaid());

    const menuBtn = el('button', 'action-btn secondary', 'Guildhall / Class');
    menuBtn.type = 'button';
    menuBtn.id = 'pause-mainmenu-btn';
    menuBtn.addEventListener('click', () => this.actions.onReturnToMenu());
    secondaryRow.append(restartBtn, menuBtn);

    const togglesRow = el('div', 'pause-toggles-row');
    this.pauseCtrlBtn = el('button', 'pill-btn pause-mute-btn active', 'Controls: MOBA');
    this.pauseCtrlBtn.type = 'button';
    this.pauseCtrlBtn.id = 'pause-ctrl-btn';
    this.pauseCtrlBtn.addEventListener('click', () => this.actions.onToggleControlScheme?.());

    this.pauseMuteBtn = el('button', 'pill-btn pause-mute-btn', 'Audio: ON (N)');
    this.pauseMuteBtn.type = 'button';
    this.pauseMuteBtn.addEventListener('click', () => this.actions.onToggleMute());
    togglesRow.append(this.pauseCtrlBtn, this.pauseMuteBtn);

    this.feedbackModal = mountFeedbackModal(this.root, {
      getContext: () => ({
        callsign: this.metaBackend?.getSnapshot().save.callsign,
        classId: playerClassToServer(this.lastClassId),
        mapId: this.metaBackend?.getSnapshot().activeMap,
      }),
    });
    const feedbackBtn = el('button', 'pill-btn pause-feedback-btn', 'Report Bug / Feedback');
    feedbackBtn.type = 'button';
    feedbackBtn.id = 'pause-feedback-btn';
    feedbackBtn.addEventListener('click', () => this.feedbackModal.open());

    this.pauseKeyGrid = el('div', 'pause-key-grid');

    pauseBtns.append(resumeBtn, secondaryRow, togglesRow, feedbackBtn);
    pauseCard.append(pauseBtns, this.pauseKeyGrid);
    this.pauseScreen.append(pauseCard);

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

    // 3. In-Raid HUD Layer
    this.raidLayer = el('div', `raid-hud${this.input.isTouchMode ? ' touch-mode' : ''}`);
    this.raidLayer.id = 'raid-hud';

    // Top-left vitals panel
    const topLeft = el('div', 'hud-panel hud-tl');
    const heroHead = el('div', 'hud-hero-head');
    this.heroCrestEl = el('div', 'hud-hero-crest');
    const heroMeta = el('div', 'hud-hero-meta');
    const badgeRow = el('div', 'badge-row');
    this.classBadge = el('span', 'badge class-badge', 'Swordmaster');
    this.roomBadge = el('span', 'badge room-badge', 'Entry Vestibule');
    badgeRow.append(this.classBadge, this.roomBadge);

    const hpRow = this.makeBar('HP', 'hp-fill');
    this.hpFill = hpRow.fill;
    this.hpVal = hpRow.val;
    this.hpGhost = el('div', 'hp-regen-ghost');
    this.hpFill.before(this.hpGhost);
    this.regenPill = el('span', 'regen-pill hidden');
    this.regenPill.title = 'Healing over time';
    hpRow.row.append(this.regenPill);

    const stamRow = this.makeBar('STM', 'stam-fill');
    this.stamFill = stamRow.fill;
    this.stamVal = stamRow.val;

    const manaRow = this.makeBar('MNA', 'mana-fill');
    this.manaRow = manaRow.row;
    this.manaFill = manaRow.fill;
    this.manaVal = manaRow.val;

    heroMeta.append(badgeRow, hpRow.row, stamRow.row, manaRow.row);
    heroHead.append(this.heroCrestEl, heroMeta);

    this.gearStrip = el('div', 'gear-strip');
    this.statusPills = el('div', 'status-pills hidden');
    this.squadPanel = el('div', 'squad-panel hidden');
    this.netBadge = el('div', 'net-badge hidden');
    topLeft.append(heroHead, this.gearStrip, this.statusPills, this.squadPanel, this.netBadge);

    // Top-right raid stats panel
    const topRight = el('div', 'hud-panel hud-tr');
    const statsRow = el('div', 'stats-row');
    this.killsVal = this.makeStat(statsRow, 'Slain', '0');
    const raidersStat = el('div', 'stat-box hidden');
    raidersStat.append(el('span', 'stat-k', 'Rivals'));
    this.raidersVal = el('span', 'stat-v', '0');
    raidersStat.append(this.raidersVal);
    statsRow.append(raidersStat);
    this.raidersBox = raidersStat;
    this.haulVal = this.makeStat(statsRow, 'Haul', '0g');
    this.timerVal = this.makeStat(statsRow, 'Time', '0:00');
    this.fogBtn = el('button', 'pill-btn active', 'Torch');
    this.fogBtn.type = 'button';
    this.fogBtn.id = 'fog-toggle-btn';
    this.fogBtn.addEventListener('click', () => this.actions.onToggleFog());
    this.ctrlBtn = el('button', 'pill-btn active', 'MOBA');
    this.ctrlBtn.type = 'button';
    this.ctrlBtn.id = 'ctrl-scheme-btn';
    this.ctrlBtn.title = 'Switch Control Scheme: MOBA Point-and-Click (RMB + QWER) vs Classic WASD';
    this.ctrlBtn.addEventListener('click', () => this.actions.onToggleControlScheme?.());
    this.camBtn = el('button', 'pill-btn', 'Cam');
    this.camBtn.type = 'button';
    this.camBtn.id = 'cam-tuner-btn';
    this.camBtn.title = 'Camera Tuner (C)';
    this.camBtn.addEventListener('click', () => this.actions.onToggleCameraTuner?.());
    const bagBtn = el('button', 'pill-btn', 'Gear');
    bagBtn.type = 'button';
    bagBtn.id = 'bag-toggle-btn';
    bagBtn.addEventListener('click', () => this.actions.onToggleBag());
    const hudMenuBtn = el('button', 'pill-btn', 'Menu');
    hudMenuBtn.type = 'button';
    hudMenuBtn.id = 'hud-menu-btn';
    hudMenuBtn.addEventListener('click', () => this.actions.onTogglePause());
    const btnCol = el('div', 'tr-btns');
    btnCol.append(this.ctrlBtn, this.fogBtn, this.camBtn, bagBtn, hudMenuBtn);
    topRight.append(statsRow, btnCol);

    // Boss bar (top center)
    this.bossBar = el('div', 'boss-bar hidden');
    const bossHeader = el('div', 'boss-header');
    this.bossNameEl = el('span', 'boss-name', 'BELLWARDEN · VAULT KEEPER');
    this.bossHpText = el('span', 'boss-hp', '6000/6000');
    bossHeader.append(this.bossNameEl, this.bossHpText);
    const bossTrack = el('div', 'boss-track');
    this.bossFill = el('div', 'boss-fill');
    bossTrack.append(this.bossFill);
    this.bossBar.append(bossHeader, bossTrack);

    // Banner & Interact prompt
    this.bannerEl = el('div', 'raid-banner');
    this.promptEl = el('button', 'interact-prompt hidden');
    this.promptEl.type = 'button';
    this.promptEl.addEventListener('click', () => this.actions.onInteract());

    // Bottom skill bar (Desktop Command Deck: Q W E R iconified skills + 1–5 consumable belt)
    this.skillBar = el('div', 'skill-bar');
    const deckRow = el('div', 'skill-bar-row');
    const makeSkill = (key: string, label: string, onClick: () => void) => {
      const btn = el('button', 'skill-slot');
      btn.type = 'button';
      const k = el('span', 'sk-key', key);
      const ico = el('span', 'sk-ico');
      const name = el('span', 'sk-name', label);
      const cd = el('span', 'sk-cd', '');
      btn.append(k, ico, name, cd);
      btn.addEventListener('click', () => {
        btn.blur(); // a focused button would swallow the next Space (dodge)
        onClick();
      });
      deckRow.append(btn);
      return { btn, key: k, ico, cd, name };
    };
    this.skillSlots = {
      q: makeSkill('Q', 'Skill Q', () => this.input.queueCmd(CMD.SKILL_Q)),
      w: makeSkill('W', 'Heavy', () => {
        this.input.queueCmd(CMD.HEAVY);
        this.input.queueCmd(CMD.HEAVY_RELEASE);
      }),
      e: makeSkill('E', 'Skill E', () => this.input.queueCmd(CMD.SKILL_E)),
      r: makeSkill('R', 'Skill R', () => this.input.queueCmd(CMD.SKILL_R)),
    };

    const beltSep = el('div', 'skill-bar-sep');
    deckRow.append(beltSep);

    const beltWrap = el('div', 'consumable-belt');
    beltWrap.id = 'consumable-belt';
    for (let i = 0; i < CONSUMABLE_BELT_SIZE; i++) {
      const btn = el('button', 'consumable-slot empty');
      btn.type = 'button';
      btn.dataset.slot = String(i);
      const key = el('span', 'cb-key', String(i + 1));
      const ico = el('span', 'cb-ico');
      ico.innerHTML = itemArtImg(null, 'potion', '', 30);
      const name = el('span', 'cb-name', '—');
      const count = el('span', 'cb-count', '');
      const cd = el('span', 'cb-cd', '');
      const flash = el('span', 'cb-flash', 'Interrupted (potion kept)'); // SPEC-0002
      btn.append(key, ico, name, count, cd, flash);
      btn.addEventListener('click', () => {
        if (this.actions.onUseConsumable) {
          this.actions.onUseConsumable(i);
        } else if (i === 0) {
          this.input.queueCmd(CMD.TONIC);
        }
      });
      beltWrap.append(btn);
      this.consumableSlots.push({ btn, key, ico, name, count, cd });
    }
    deckRow.append(beltWrap);
    this.skillBarHint = el('div', 'skill-bar-hint');
    this.skillBar.append(deckRow, this.skillBarHint);

    // Heavy charge gauge (above skill bar while holding RMB)
    this.chargeBar = el('div', 'charge-bar hidden');
    this.chargeLbl = el('span', 'charge-lbl', 'CHARGING HEAVY');
    const chargeTrack = el('div', 'charge-track');
    this.chargeFill = el('div', 'charge-fill');
    chargeTrack.append(this.chargeFill);
    this.chargeBar.append(this.chargeLbl, chargeTrack);

    // Downed / Crawl / Give-Up panel (Epic 3)
    this.downedPanel = el('div', 'hud-panel downed-panel hidden');
    this.downedPanel.id = 'downed-panel';
    const dHead = el('div', 'downed-head');
    dHead.append(el('span', 'downed-title', 'DOWNED · CRAWL TO COVER OR RIFT'));
    this.downedTimer = el('span', 'downed-timer', '60s');
    dHead.append(this.downedTimer);
    const dTrack = el('div', 'downed-track');
    this.downedFill = el('div', 'downed-fill');
    dTrack.append(this.downedFill);
    const dFoot = el('div', 'downed-foot');
    const giveUpWrap = el('div', 'giveup-wrap');
    const giveUpTrack = el('div', 'giveup-track');
    this.giveUpFill = el('div', 'giveup-fill');
    giveUpTrack.append(this.giveUpFill);
    giveUpWrap.append(el('span', 'downed-hint', 'Hold [F] to Give Up'), giveUpTrack);
    const giveUpBtn = el('button', 'pill-btn danger-btn', 'Give Up');
    giveUpBtn.type = 'button';
    giveUpBtn.id = 'give-up-btn';
    giveUpBtn.addEventListener('click', () => this.actions.onGiveUp?.());
    dFoot.append(giveUpWrap, giveUpBtn);
    this.downedPanel.append(dHead, dTrack, dFoot);

    // Squad Spectator bar on death (Epic 3)
    this.spectatorPanel = el('div', 'hud-panel spectator-panel hidden');
    this.spectatorPanel.id = 'spectator-panel';
    this.spectatorName = el('span', 'spectator-name', 'SPECTATING SQUADMATE');
    const specPrev = el('button', 'pill-btn', '← Prev');
    specPrev.type = 'button';
    specPrev.addEventListener('click', () => this.actions.onSpectateCycle?.(-1));
    const specNext = el('button', 'pill-btn', 'Next →');
    specNext.type = 'button';
    specNext.addEventListener('click', () => this.actions.onSpectateCycle?.(1));
    const specLeave = el('button', 'pill-btn danger-btn', 'Leave Raid');
    specLeave.type = 'button';
    specLeave.id = 'spectate-leave-btn';
    specLeave.addEventListener('click', () => this.actions.onLeaveSpectate?.());
    this.spectatorPanel.append(this.spectatorName, specPrev, specNext, specLeave);

    // Loot & Gear Drawer (Epic 5B upgraded shared grid component)
    this.lootDrawer = new LootDrawer(this.raidLayer, {
      onTakeChestItem: (c, slot) => this.actions.onTakeChestItem(c, slot),
      onTakeBodyItem: (b, slot) => this.actions.onTakeBodyItem?.(b, slot),
      onTakePileItem: (p, slot) => this.actions.onTakePileItem?.(p, slot),
      onEquipBagSlot: (slot) => this.actions.onEquipBagSlot(slot),
      onUnequipWornSlot: (w) => this.actions.onUnequipWornSlot?.(w),
      onDropBagSlot: (slot) => this.actions.onDropBagSlot?.(slot),
      onDropWornSlot: (w) => this.actions.onDropWornSlot?.(w),
      onSplitBagSlot: (s, t, c) => this.actions.onSplitBagSlot?.(s, t, c),
      onMergeBagSlot: (f, t, c) => this.actions.onMergeBagSlot?.(f, t, c),
      onSortBag: () => this.actions.onSortBag?.(),
      onClose: () => this.actions.onCloseChest(),
    });
    if (this.metaBackend) {
      this.lootDrawer.setCatalog(this.metaBackend.catalog);
    }

    this.killFeed = new KillFeedController(this.raidLayer);
    this.extractionCompass = new ExtractionCompass(this.raidLayer);
    this.onboardingStrip = new OnboardingStrip(this.raidLayer, {
      initialDismissed: readOnboardingDismissed(this.metaBackend?.getSnapshot().settings),
      onDismiss: () => {
        writeOnboardingDismissed(true);
        this.metaBackend?.updateSettings({ onboardingDismissed: true } as Partial<UserSettings>);
      },
    });

    // Touch controls layer
    this.touchLayer = this.buildTouchControls();

    this.raidLayer.prepend(this.killFeed.vignette);
    this.raidLayer.append(
      topLeft,
      topRight,
      this.bossBar,
      this.bannerEl,
      this.promptEl,
      this.chargeBar,
      this.downedPanel,
      this.spectatorPanel,
      this.skillBar,
      this.touchLayer
    );

    if (this.metaShell && this.settlementOverlay) {
      this.root.append(this.raidLayer, this.pauseScreen);
    } else {
      this.root.append(this.raidLayer, this.pickerScreen, this.pauseScreen, this.outcomeScreen);
    }
  }

  public openMetaTab(tab: MetaTabId): void {
    this.metaShell?.enterHub(tab);
  }

  public showClassPicker(): void {
    this.metaShell?.showClassPicker();
  }

  public isClassPickerOpen(): boolean {
    return this.metaShell?.isClassPickerOpen() ?? false;
  }

  /** True while the Guildhall shell's opaque painted backdrop hides the whole 3D canvas. */
  public isWorldCovered(): boolean {
    return this.metaShell?.isVisible() ?? false;
  }

  public toggleDebugQuickDive(): void {
    this.metaShell?.toggleDebugModal();
  }

  public handleMetaEscape(): boolean {
    return this.metaShell?.handleEscape() ?? false;
  }

  /** SPEC-0002 AC-8: the hero's HP bar fills smoothly toward the sim's health; a ghost segment shows the regen to come. */
  private renderHeroHp(hero: NonNullable<HudState['hero']>): void {
    const now = performance.now();
    const dt = this.lastHpFrameMs > 0 ? Math.min(0.25, (now - this.lastHpFrameMs) / 1000) : 0;
    this.lastHpFrameMs = now;
    this.shownHp = smoothHpDisplay(this.shownHp, hero.hp, dt);
    const regenHp = hero.regenHp ?? 0;
    const shown = regenGhost(this.shownHp, hero.maxHp, 0).fill;
    const ghost = Math.max(shown, regenGhost(hero.hp, hero.maxHp, regenHp).ghost);
    const hpW = `${(shown * 100).toFixed(1)}%`;
    if (this.hpFill.style.width !== hpW) this.hpFill.style.width = hpW;
    const ghostW = `${(ghost * 100).toFixed(1)}%`;
    if (this.hpGhost.style.width !== ghostW) this.hpGhost.style.width = ghostW;
    this.hpGhost.classList.toggle('active', regenHp > 0);
    setText(this.hpVal, `${Math.ceil(hero.hp)}/${Math.ceil(hero.maxHp)}`);
    const countdown = regenCountdownText(hero.regenTicks ?? 0);
    this.regenPill.classList.toggle('hidden', countdown === '');
    setText(this.regenPill, countdown ? `✚ ${countdown}` : '');
    if (feelTrace.on) traceHud('regen_icon', countdown ? 'shown' : null);
  }

  /** SPEC-0002 feel matrix: the drink slot's radial fill to the commit, and its red flash when a drink is interrupted. */
  private renderDrinkSlot(slotIdx: number, hero: HudState['hero']): void {
    const now = performance.now();
    for (let i = 0; i < this.consumableSlots.length; i++) {
      const btn = this.consumableSlots[i].btn;
      const p = i === slotIdx ? drinkProgress(hero) : null;
      btn.classList.toggle('drinking', p !== null);
      btn.style.setProperty('--drink', p === null ? '0' : p.toFixed(3));
      btn.classList.toggle('interrupted', i === slotIdx && now < this.drinkFlashUntilMs);
    }
    if (feelTrace.on && now >= this.drinkFlashUntilMs) traceHud('drink_slot', null);
  }

  /** SPEC-0002: the hero's drink ended before its commit; the potion was kept. */
  flashDrinkInterrupted(): void {
    this.drinkFlashUntilMs = performance.now() + DRINK_INTERRUPT_FLASH_S * 1000;
    if (feelTrace.on) traceHud('drink_slot', 'interrupted');
  }

  private makeBar(label: string, fillClass: string) {
    const row = el('div', 'bar-row');
    const lbl = el('span', 'bar-lbl', label);
    const track = el('div', 'bar-track');
    const fill = el('div', `bar-fill ${fillClass}`);
    track.append(fill);
    const val = el('span', 'bar-val', '100/100');
    row.append(lbl, track, val);
    return { row, fill, val };
  }

  private makeStat(parent: HTMLElement, label: string, initial: string): HTMLElement {
    const box = el('div', 'stat-box');
    const k = el('span', 'stat-k', label);
    const v = el('span', 'stat-v', initial);
    box.append(k, v);
    parent.append(box);
    return v;
  }

  private buildTouchControls(): HTMLElement {
    const layer = el('div', 'touch-layer');
    layer.id = 'touch-controls';
    if (!this.input.isTouchMode) {
      layer.classList.add('hidden');
      return layer;
    }

    // Left virtual move joystick
    const movePad = el('div', 'stick-pad stick-left');
    const moveKnob = el('div', 'stick-knob');
    movePad.append(moveKnob);
    this.wireStick(movePad, moveKnob, (nx, nz) => this.input.setTouchMove(nx, nz));

    // Right action arc + attack pad
    const rightGroup = el('div', 'touch-right-group');

    const aimPad = el('div', 'stick-pad stick-right');
    const aimKnob = el('div', 'stick-knob aim-knob');
    aimKnob.textContent = 'ATK';
    aimPad.append(aimKnob);
    this.wireStick(
      aimPad,
      aimKnob,
      (nx, nz, active) => {
        this.input.setTouchAim(nx, nz, active);
        this.input.setTouchAttack(active);
      }
    );

    const arc = el('div', 'touch-arc');
    const addTouchBtn = (
      label: string,
      cls: string,
      onDown: () => void,
      onUp?: () => void,
      artSlot?: SkillSlot
    ) => {
      const b = el('button', `touch-btn ${cls}`);
      b.type = 'button';
      if (artSlot) {
        // Painted ability art sits under the key label (filled in by the skill-art sync in render)
        b.classList.add('has-art');
        const art = el('span', 'tb-art');
        this.touchSkillArt[artSlot] = art;
        b.append(art, el('span', 'tb-lbl', label));
      } else {
        b.textContent = label;
      }
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('pressed');
        onDown();
      });
      b.addEventListener('pointerup', () => {
        b.classList.remove('pressed');
        onUp?.();
      });
      b.addEventListener('pointercancel', () => {
        b.classList.remove('pressed');
        onUp?.();
      });
      arc.append(b);
    };

    addTouchBtn('Q', 'tb-q', () => this.input.queueCmd(CMD.SKILL_Q), undefined, 'q');
    addTouchBtn('E', 'tb-e', () => this.input.queueCmd(CMD.SKILL_E), undefined, 'e');
    addTouchBtn('R', 'tb-r', () => this.input.queueCmd(CMD.SKILL_R), undefined, 'r');
    addTouchBtn('DASH', 'tb-dash', () => this.input.triggerDodge());
    addTouchBtn(
      'HVY',
      'tb-hvy',
      () => this.input.setTouchHeavy(true),
      () => this.input.setTouchHeavy(false),
      'w'
    );
    addTouchBtn(
      'USE',
      'tb-use',
      () => this.input.setTouchInteract(true),
      () => this.input.setTouchInteract(false)
    );

    rightGroup.append(arc, aimPad);
    layer.append(movePad, rightGroup);
    return layer;
  }

  private wireStick(
    pad: HTMLElement,
    knob: HTMLElement,
    cb: (nx: number, nz: number, active: boolean) => void
  ): void {
    let activeId: number | null = null;
    const maxR = 36;
    const update = (clientX: number, clientY: number) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      cb(dx / maxR, dy / maxR, true);
    };
    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activeId = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      update(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activeId) return;
      update(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== activeId) return;
      activeId = null;
      knob.style.transform = 'translate(0px, 0px)';
      cb(0, 0, false);
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
  }

  private syncArenaModelButtons(): void {
    if (this.pickerEyebrow) {
      setText(this.pickerEyebrow, `${getMapTitle(this.activeMapId)} · EXTRACTION SLICE`);
    }
    for (const item of this.mapButtons) {
      item.btn.classList.toggle('active', item.id === this.activeMapId);
    }
    for (const item of this.modelPackButtons) {
      item.btn.classList.toggle('active', item.pack === this.activeModelPack);
    }
    const isLeague = this.activeModelPack === 'league';
    if (this.classModelTags.player) {
      setText(this.classModelTags.player, isLeague ? 'Model: Sentinel Riven (LoL)' : 'Model: Base Knight (Original)');
    }
    if (this.classModelTags.z_archer) {
      setText(this.classModelTags.z_archer, isLeague ? 'Model: Caitlyn (LoL)' : 'Model: Base Ranger (Original)');
    }
    if (this.classModelTags.wizard) {
      setText(this.classModelTags.wizard, isLeague ? 'Model: Final Boss Veigar (LoL)' : 'Model: Base Mage (Original)');
    }
  }

  private syncBotConfigButtons(): void {
    for (const item of this.botConfigButtons) {
      const active =
        (item.group === 'ally' && item.value === this.botConfig.allyCount) ||
        (item.group === 'rival' && item.value === this.botConfig.rivalCount) ||
        (item.group === 'diff' && item.value === this.botConfig.difficulty);
      item.btn.classList.toggle('active', active);
    }
  }

  public setBotConfig(config: BotRaidConfig): void {
    this.botConfig = { ...config };
    this.syncBotConfigButtons();
  }

  render(s: HudState): void {
    this.lastClassId = s.classId;
    if (s.mapId && s.mapId !== this.activeMapId) {
      this.activeMapId = s.mapId;
      this.syncArenaModelButtons();
    }
    if (s.modelPack && s.modelPack !== this.activeModelPack) {
      this.activeModelPack = s.modelPack;
      this.syncArenaModelButtons();
    }
    if (s.botConfig) {
      const changed =
        s.botConfig.allyCount !== this.botConfig.allyCount ||
        s.botConfig.rivalCount !== this.botConfig.rivalCount ||
        s.botConfig.difficulty !== this.botConfig.difficulty;
      if (changed) {
        this.botConfig = { ...s.botConfig };
        this.syncBotConfigButtons();
      }
    }
    const showPick = s.phase === 'pick';
    const showOutcome = s.phase === 'extracted' || s.phase === 'fallen';
    const showPause = s.phase === 'playing' && s.paused;
    if (this.metaShell) {
      this.metaShell.setVisible(showPick);
    } else {
      this.pickerScreen.classList.toggle('show', showPick);
    }
    this.pauseScreen.classList.toggle('show', showPause);
    if (this.settlementOverlay && this.metaBackend) {
      this.settlementOverlay.render(showOutcome, s.settlement ?? null, this.metaBackend.catalog);
    } else {
      this.outcomeScreen.classList.toggle('show', showOutcome);
    }
    this.raidLayer.classList.toggle('hidden', showPick);
    this.pauseMuteBtn.textContent = s.muted ? `Audio: MUTED (${this.muteKeyLabel})` : `Audio: ON (${this.muteKeyLabel})`;
    this.pauseMuteBtn.classList.toggle('active', !s.muted);
    const scheme = s.controlScheme ?? this.input.getControlScheme();
    const isMoba = scheme === 'moba';
    setText(this.pauseCtrlBtn, isMoba ? 'Controls: MOBA' : 'Controls: WASD');
    this.pauseCtrlBtn.classList.toggle('active', isMoba);
    if (this.lastPauseScheme !== scheme) {
      this.lastPauseScheme = scheme;
      const rows = isMoba
        ? [
            ['RMB', 'Move / Target'],
            ['LMB', 'Attack (on cursor)'],
            ['A', 'Attack-Move on Cursor'],
            ['Q W E R', 'Combat Skills'],
            ['1–5', 'Consumables'],
            ['S', 'Stop Movement'],
            ['F', 'Open Chest / Loot'],
            ['SPACE', 'Dash'],
            ['TAB', 'Gear & Pack'],
          ]
        : [
            ['WASD', 'Move Hero'],
            ['LMB / RMB', 'Light / Heavy'],
            ['Q E R', 'Combat Skills'],
            ['1–5', 'Consumables'],
            ['SHIFT', 'Dodge Roll'],
            ['F', 'Open Chest / Loot'],
            ['V / C', 'Fog / Camera'],
            ['TAB', 'Gear & Pack'],
          ];
      this.pauseKeyGrid.innerHTML = rows
        .map(
          ([k, desc]) =>
            `<div class="pause-key-item"><span class="pause-kbd">${k}</span><span>${desc}</span></div>`
        )
        .join('');
      this.skillBarHint.innerHTML = isMoba
        ? `<strong>RMB</strong> Move · <strong>LMB</strong> Attack · <strong>A</strong> Attack-Move · <strong>S</strong> Stop · <strong>F</strong> Chests & Loot`
        : `<strong>WASD</strong> Move · <strong>LMB</strong> Light · <strong>RMB</strong> Heavy · <strong>F</strong> Chests & Loot`;
    }

    if (this.onlinePanel && s.onlineLobby) {
      this.onlinePanel.render(s.onlineLobby);
    }

    if (showPick) {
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
      this.onboardingStrip.update({
        phase: s.phase,
        elapsedSec: s.elapsedSec,
        paused: s.paused,
        drawerOpen: false,
      });
    }

    if (showOutcome) {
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
      this.onboardingStrip.update({
        phase: s.phase,
        elapsedSec: s.elapsedSec,
        paused: s.paused,
        drawerOpen: false,
      });
      if (this.settlementOverlay) return;
      const ok = s.phase === 'extracted';
      this.outcomeTitle.textContent = ok ? 'EXTRACTED' : 'FALLEN IN THE VAULT';
      this.outcomeTitle.className = `brand-title ${ok ? 'ok' : 'fail'}`;
      this.outcomeSub.textContent = ok
        ? 'You tore the rift and escaped with your haul.'
        : 'The dungeon claimed your delve. Any valuable in your Safe Pocket (Slot 0) was recovered.';
      const mins = Math.floor(s.elapsedSec / 60);
      const secs = Math.floor(s.elapsedSec % 60)
        .toString()
        .padStart(2, '0');
      const safeItem = s.inventory?.bag.find((it) => it.slot === (s.inventory?.safeSlot ?? 0));
      const safeVal = safeItem && (safeItem.kind === 'valuable') ? safeItem.value * safeItem.count : 0;
      this.outcomeStats.innerHTML = `
        <div><span>Class</span><strong>${CLASS_META[s.classId].title}</strong></div>
        <div><span>Haul Value</span><strong>${ok ? s.haulValue : safeVal}g</strong></div>
        <div><span>Slain</span><strong>${s.kills}</strong></div>
        <div><span>Time</span><strong>${mins}:${secs}</strong></div>
      `;
      const items = s.inventory?.bag ?? [];
      this.outcomeItems.innerHTML = ok
        ? items.length
          ? `<div class="haul-label">EXTRACTED LOOT</div>` +
            items.map((it) => `<span class="haul-chip">${it.displayName}${it.count > 1 ? ` ×${it.count}` : ''} (${it.value}g)</span>`).join('')
          : `<div class="haul-label">Escaped safely with equipped gear</div>`
        : safeItem && safeItem.kind === 'valuable'
          ? `<div class="haul-label meta-head-with-ico">${UI_ICONS.lock(12)} SAFE POCKET RECOVERED</div><span class="haul-chip">${safeItem.displayName} (${safeItem.value}g)</span>`
          : `<div class="haul-label">Unsecured bag lost in the dungeon</div>`;
      return;
    }

    const meta = CLASS_META[s.classId];
    setText(this.classBadge, meta.title);
    if (this.classBadge.style.borderColor !== meta.colorHex) {
      this.classBadge.style.borderColor = meta.colorHex;
    }
    setText(this.roomBadge, s.roomName);

    const srvCls = playerClassToServer(s.classId);
    const skinId = this.metaBackend
      ? resolveEquippedSkinId(srvCls, this.metaBackend.getSnapshot().save.equippedSkins)
      : '';
    const crestSig = `${srvCls}:${skinId}`;
    if (this.lastCrestSig !== crestSig) {
      this.lastCrestSig = crestSig;
      // Painted class portrait, ringed in the equipped cosmetic skin's accent colour
      this.heroCrestEl.innerHTML = `<img class="hud-hero-portrait" src="${heroPortraitUrl(srvCls)}" alt="" draggable="false" />`;
      const skinAccent = skinId ? getSkinById(skinId)?.palette.accent : undefined;
      this.heroCrestEl.style.setProperty('--hero-skin-accent', skinAccent ?? meta.colorHex);
    }

    if (s.hero) {
      this.renderHeroHp(s.hero);

      const stamPct = Math.max(0, Math.min(100, s.hero.stamina));
      const stW = `${stamPct.toFixed(1)}%`;
      if (this.stamFill.style.width !== stW) this.stamFill.style.width = stW;
      setText(this.stamVal, `${Math.round(s.hero.stamina)}`);

      const usesMana = s.classId === 'wizard' || s.classId === 'z_archer';
      this.manaRow.classList.toggle('hidden', !usesMana);
      if (usesMana) {
        const maxMana = s.classId === 'wizard' ? 160 : 120;
        const manaPct = Math.max(0, Math.min(100, (s.hero.mana / maxMana) * 100));
        const mnW = `${manaPct.toFixed(1)}%`;
        if (this.manaFill.style.width !== mnW) this.manaFill.style.width = mnW;
        setText(this.manaVal, `${Math.round(s.hero.mana)}`);
      }
    }

    // Equipped weapon, tonics & encumbrance cue
    if (s.inventory) {
      const w = s.inventory.worn;
      const enc = s.inventory.encumbrance ?? 'light';
      const kg = ((s.inventory.carriedGrams ?? 0) / 1000).toFixed(1);
      const sig = `${w.weapon ?? ''}|${s.inventory.potions}|${enc}|${kg}`;
      if (sig !== this.lastGearSignature) {
        this.lastGearSignature = sig;
        const pretty = (id?: string) => (id ? id.replace(/_/g, ' ') : '—');
        const weaponIco =
          s.classId === 'z_archer'
            ? UI_ICONS.bow(13)
            : s.classId === 'wizard'
              ? UI_ICONS.staff(13)
              : UI_ICONS.sword(13);
        const encBadge =
          enc === 'overweight'
            ? `<span class="gear-pill warn" title="Overweight: slowed movement">${UI_ICONS.weight(13)} ${kg}kg HEAVY</span>`
            : `<span class="gear-pill" title="Carry Weight">${UI_ICONS.weight(13)} ${kg}kg</span>`;
        this.gearStrip.innerHTML = `
          <span class="gear-pill" title="Equipped Weapon (Visible 3D)">${weaponIco} ${pretty(w.weapon)}</span>
          <span class="gear-pill" title="Tonics">${UI_ICONS.potion(13)} ×${s.inventory.potions}</span>
          ${encBadge}
        `;
      }
    }

    // Active class passives & statuses (Precision stacks, Camo, Fortify, Slow)
    const rs = s.raidStatus;
    if (rs) {
      const pills: string[] = [];
      if (rs.precisionStacks > 0) pills.push(`<span class="status-pill buff">PRECISION ×${rs.precisionStacks}</span>`);
      if (rs.camoTicks > 0) pills.push(`<span class="status-pill buff">CAMO ${(rs.camoTicks / 60).toFixed(1)}s</span>`);
      for (const st of rs.statuses) {
        const cls = st.type === 'slow' ? 'debuff' : 'buff';
        pills.push(`<span class="status-pill ${cls}">${st.type.toUpperCase()} ${(st.ticksLeft / 60).toFixed(1)}s</span>`);
      }
      const pSig = pills.join('');
      if (pSig !== this.lastStatusSignature) {
        this.lastStatusSignature = pSig;
        this.statusPills.innerHTML = pSig;
        this.statusPills.classList.toggle('hidden', pills.length === 0);
      }
    } else {
      this.statusPills.classList.add('hidden');
    }

    // Allied Squadmates panel + Rival Raiders alive counter (works both offline bots & online human squadmates)
    const heroTeam = s.heroTeam ?? 1;
    const heroId = s.hero?.id ?? -1;
    const players = s.players ?? [];
    const allies = players.filter((p) => p.team === heroTeam && p.actorId !== heroId);
    const rivals = players.filter((p) => p.team !== heroTeam);
    const rivalsAlive = rivals.filter((p) => p.alive && !p.extracted).length;
    this.raidersBox.classList.toggle('hidden', rivals.length === 0);
    if (rivals.length > 0) {
      this.raidersVal.textContent = `${rivalsAlive}/${rivals.length}`;
    }

    this.squadPanel.classList.toggle('hidden', allies.length === 0);
    if (allies.length > 0) {
      const squadSig = allies
        .map(
          (a) =>
            `${a.actorId}:${Math.ceil(a.hp)}:${a.alive ? 1 : 0}:${a.downed ? 1 : 0}:${a.extracted ? 1 : 0}:${a.lootingPlace ?? -1}`
        )
        .join('|');
      if (squadSig !== this.lastSquadSignature) {
        this.lastSquadSignature = squadSig;
        this.squadPanel.innerHTML = allies
          .map((a) => {
            const pct = a.maxHp > 0 ? Math.max(0, Math.min(100, (a.hp / a.maxHp) * 100)) : 0;
            const isLooting =
              a.alive &&
              !a.downed &&
              !a.extracted &&
              (a.lootingPlace === RAID_PLACE.CHEST || a.lootingPlace === RAID_PLACE.BODY);
            const status = a.extracted
              ? 'EXTRACTED'
              : !a.alive
                ? 'FALLEN'
                : a.downed
                  ? 'DOWNED'
                  : isLooting
                    ? 'LOOTING'
                    : `${Math.ceil(a.hp)} HP`;
            return `
              <div class="squad-row${!a.alive ? ' dead' : a.downed ? ' downed' : isLooting ? ' looting' : ''}">
                <span class="squad-name">${a.name}</span>
                <div class="squad-track"><div class="squad-fill" style="width:${pct.toFixed(1)}%"></div></div>
                <span class="squad-stat">${status}</span>
              </div>
            `;
          })
          .join('');
      }
    }

    // Online telemetry pill (Epic 4C)
    if (s.netStatus?.active) {
      this.netBadge.classList.remove('hidden');
      const warn = s.netStatus.stalled || s.netStatus.mismatches > 0;
      this.netBadge.classList.toggle('warn', warn);
      this.netBadge.textContent = s.netStatus.ready
        ? `ONLINE · ${s.netStatus.rttMs}ms · T${s.netStatus.confirmedTick}${s.netStatus.stalled ? ' (SYNC)' : ''}`
        : 'ONLINE · CONNECTING TO RAID…';
    } else {
      this.netBadge.classList.add('hidden');
    }

    setText(this.killsVal, String(s.kills));
    setText(this.haulVal, `${s.haulValue}g`);

    // Raid countdown timer with pressure styling (amber <= 60s, crimson <= 25s)
    const remainingSec =
      rs && rs.raidTickEnd > 0 ? Math.max(0, rs.raidTicksLeft / 60) : Math.max(0, 180 - s.elapsedSec);
    const mins = Math.floor(remainingSec / 60);
    const secs = Math.floor(remainingSec % 60)
      .toString()
      .padStart(2, '0');
    setText(this.timerVal, `${mins}:${secs}`);
    this.timerVal.classList.toggle('timer-warn', remainingSec <= 60 && remainingSec > 25);
    this.timerVal.classList.toggle('timer-crit', remainingSec <= 25);

    this.ctrlBtn.classList.toggle('active', isMoba);
    setText(this.ctrlBtn, isMoba ? 'MOBA' : 'WASD');
    this.fogBtn.classList.toggle('active', s.torchFog);
    setText(this.fogBtn, s.fogButtonLabel ?? (s.torchFog ? 'Torch: ON' : 'Torch: OFF'));
    this.camBtn.classList.toggle('active', Boolean(s.cameraTunerOpen));

    // Heavy charge gauge
    const showCharge = Boolean(rs?.charging && !rs.heroDowned);
    this.chargeBar.classList.toggle('hidden', !showCharge);
    if (showCharge && rs) {
      this.chargeFill.style.width = `${Math.round(rs.chargeProgress * 100)}%`;
      this.chargeLbl.textContent = rs.chargeLevel >= 2 ? 'MAX CHARGE!' : `CHARGING HEAVY · LV ${rs.chargeLevel + 1}`;
    }

    // Downed overlay bar
    const isDowned = Boolean(rs?.heroDowned && !s.spectateTarget && !s.spectating);
    this.downedPanel.classList.toggle('hidden', !isDowned);
    if (feelTrace.on) traceHud('downed_panel', isDowned ? 'shown' : null);
    if (isDowned && rs) {
      this.downedFill.style.width = `${Math.round(rs.heroBleedRatio * 100)}%`;
      this.downedTimer.textContent =
        rs.heroBeingRevivedProgress > 0
          ? `REVIVING ${Math.round(rs.heroBeingRevivedProgress * 100)}%`
          : `${Math.ceil(rs.heroBleedSeconds)}s`;
      this.giveUpFill.style.width = `${Math.round(Math.max(0, Math.min(1, s.giveUpProgress ?? 0)) * 100)}%`;
    }

    // Squad spectator HUD bar
    const spectating = Boolean(s.spectating || s.spectateTarget);
    this.spectatorPanel.classList.toggle('hidden', !spectating);
    if (s.spectateTarget) {
      this.spectatorName.textContent = `SPECTATING · ${s.spectateTarget.name} (${Math.ceil(s.spectateTarget.hp)} HP)`;
    } else if (spectating) {
      this.spectatorName.textContent = 'SPECTATING · WAITING FOR A LIVING SQUADMATE';
    }

    // Boss bar (supports Sunken Vault + Rupture Valley + Obsidian Citadel Boss Sanctums)
    const showBoss = s.bossAlive && (s.roomName === 'Vault Sanctum' || s.roomName.includes('Boss Sanctum'));
    this.bossBar.classList.toggle('hidden', !showBoss);
    if (showBoss) {
      const bossTitle = s.roomName.includes('Obsidian')
        ? 'BELLWARDEN · OBSIDIAN PINNACLE'
        : s.roomName.includes('Rupture')
          ? 'BELLWARDEN · RUPTURE HEART'
          : 'BELLWARDEN · VAULT KEEPER';
      setText(this.bossNameEl, bossTitle);
      const bpct = Math.max(0, Math.min(100, (s.bossHp / Math.max(1, s.bossMaxHp)) * 100));
      this.bossFill.style.width = `${bpct.toFixed(1)}%`;
      this.bossHpText.textContent = `${Math.ceil(s.bossHp)} / ${Math.ceil(s.bossMaxHp)}`;
    }

    // Skill bar labels & cooldowns (uses bound Skill Tree active names when configured in Meta Hub)
    let labelQ = meta.skills.q;
    let labelE = meta.skills.e;
    let labelR = meta.skills.r;
    let boundBar: readonly string[] = ['', '', ''];
    if (this.metaBackend) {
      const snap = this.metaBackend.getSnapshot();
      const srvCls = playerClassToServer(s.classId);
      if (snap.save.classId === srvCls) {
        const tree = this.metaBackend.catalog.skillTrees[srvCls];
        const nameOf = (id: string, fallback: string) =>
          (id && tree.nodes.find((n) => n.id === id)?.name) || fallback;
        boundBar = snap.save.skillBar;
        labelQ = nameOf(boundBar[0], labelQ);
        labelE = nameOf(boundBar[1], labelE);
        labelR = nameOf(boundBar[2], labelR);
      }
    }
    // Painted ability art follows the bound Skill Tree active so icon and label always agree
    const skillArtSig = `${s.classId}|${boundBar.join('|')}`;
    if (skillArtSig !== this.lastSkillArtSig) {
      this.lastSkillArtSig = skillArtSig;
      const paint = (slot: SkillSlot, bound?: string) =>
        skillArtImg(slotSkillArtId(s.classId, slot, bound), 46);
      this.skillSlots.q.ico.innerHTML = paint('q', boundBar[0]);
      this.skillSlots.w.ico.innerHTML = paint('w');
      this.skillSlots.e.ico.innerHTML = paint('e', boundBar[1]);
      this.skillSlots.r.ico.innerHTML = paint('r', boundBar[2]);
      // Mobile action buttons share the same art as the desktop command deck
      const bySlot: Record<SkillSlot, string | undefined> = {
        q: boundBar[0],
        w: undefined,
        e: boundBar[1],
        r: boundBar[2],
      };
      for (const slot of ['q', 'w', 'e', 'r'] as SkillSlot[]) {
        const host = this.touchSkillArt[slot];
        if (host) host.innerHTML = paint(slot, bySlot[slot]);
      }
    }
    setText(this.skillSlots.q.name, labelQ);
    setText(this.skillSlots.w.key, isMoba ? 'W' : 'RMB');
    setText(this.skillSlots.w.name, meta.heavyLabel);
    setText(this.skillSlots.e.name, labelE);
    setText(this.skillSlots.r.name, labelR);
    const setCd = (slot: { btn: HTMLElement; cd: HTMLElement }, ticks: number) => {
      const onCd = ticks > 0;
      slot.btn.classList.toggle('on-cd', onCd);
      setText(slot.cd, onCd ? `${(ticks / 60).toFixed(1)}s` : '');
    };
    setCd(this.skillSlots.q, s.cooldowns.q);
    setCd(this.skillSlots.w, 0);
    setCd(this.skillSlots.e, s.cooldowns.e);
    setCd(this.skillSlots.r, s.cooldowns.r);

    // 5-slot Consumable Belt (1–5 hotkeys)
    const belt = buildConsumableBelt(s.inventory);
    const tonicOnCd = s.cooldowns.tonic > 0;
    const tonicCdTxt = tonicOnCd ? `${(s.cooldowns.tonic / 60).toFixed(1)}s` : '';
    for (let i = 0; i < this.consumableSlots.length; i++) {
      const uiSlot = this.consumableSlots[i];
      const item = belt[i];
      const isEmpty = !item || item.kind === 'empty' || item.count <= 0;
      uiSlot.btn.classList.toggle('empty', isEmpty);
      uiSlot.btn.classList.toggle('on-cd', !isEmpty && item.kind === 'tonic' && tonicOnCd);
      uiSlot.btn.title = item ? `[${item.hotkey}] ${item.label}${item.count > 0 ? ` ×${item.count}` : ''}` : '';
      setText(uiSlot.name, item ? item.shortLabel : '—');
      setText(uiSlot.count, item && item.count > 0 ? `×${item.count}` : '');
      setText(uiSlot.cd, !isEmpty && item.kind === 'tonic' ? tonicCdTxt : '');
    }
    this.renderDrinkSlot(belt.findIndex((b) => b && (b.kind === 'tonic' || b.kind === 'consumable')), s.hero);

    // Banner
    if (s.bannerText) {
      this.bannerEl.textContent = s.bannerText;
      this.bannerEl.classList.add('show');
    } else {
      this.bannerEl.classList.remove('show');
    }

    // Active revive channel or extraction seam channel overrides prompt cleanly
    const channelingSeam = s.seams.find((sm) => sm.state === SEAM_STATE.CHANNELING);
    const chargingSeam = s.seams.find((sm) => sm.state === SEAM_STATE.CHARGING);
    const openSeam = s.seams.find((sm) => sm.state === SEAM_STATE.OPEN);
    let prompt = s.interactPrompt;
    if (rs && rs.heroRevivingSlot >= 0) {
      prompt = `REVIVING SQUADMATE… ${Math.round(rs.heroRevivingProgress * 100)}% (HOLD F)`;
    } else if (channelingSeam) {
      prompt = channelingSeam.twoStage
        ? `PORTING OUT… ${Math.round(channelingSeam.channelProgress * 100)}% (STAY INSIDE CIRCLE)`
        : `TEARING EXTRACTION RIFT… ${Math.round(channelingSeam.channelProgress * 100)}%`;
    } else if (openSeam && !prompt) {
      const secLeft = Math.ceil(openSeam.openTicksLeft / 60);
      prompt = openSeam.twoStage
        ? `PORTAL STABILIZED · TOUCH [F] FOR 5s TO EXTRACT (${secLeft}s)`
        : `EXTRACTION RIFT OPEN · STEP INSIDE (${secLeft}s)`;
    } else if (chargingSeam && !prompt) {
      const secLeft = Math.max(1, Math.ceil((chargingSeam.chargeTicksLeft ?? 0) / 60));
      prompt = `PORTAL CHARGING… ${secLeft}s TO STABILIZE`;
    }
    this.promptEl.classList.toggle('hidden', !prompt || isDowned || spectating);
    if (prompt) this.promptEl.textContent = prompt;
    if (feelTrace.on) traceHud('interact_prompt', !prompt || isDowned || spectating ? null : prompt, 'prompt');

    // Loot / Bag / Pile / Body drawer
    this.lootDrawer.setClassId(s.classId);
    const showDrawer = Boolean((s.activeChest || s.activeBody || s.activePile || s.bagOpen) && !isDowned && !spectating);
    this.lootDrawer.render(
      showDrawer,
      s.activeChest,
      s.activeBody ?? null,
      s.activePile ?? null,
      s.inventory
    );

    // Epic 11: Off-screen Extraction Rift compass, escalation alerts, kill feed, low-HP vignette, and 60s onboarding
    const totalDurationSec = rs && rs.raidTickEnd > 0 ? rs.raidTickEnd / 60 : 180;
    const compassObserver =
      spectating && s.spectateTarget ? { x: s.spectateTarget.x, z: s.spectateTarget.z } : s.hero;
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
      {
        phase: s.phase,
        elapsedSec: s.elapsedSec,
        kills: s.kills,
        bossAlive: s.bossAlive,
        players,
        seams: s.seams,
      },
      spectating
        ? {
            paused: s.paused,
            hp: 1,
            maxHp: 1,
            downed: false,
            bleedRatio: 1,
          }
        : {
            paused: s.paused,
            hp: s.hero?.hp ?? 0,
            maxHp: s.hero?.maxHp ?? 1,
            downed: Boolean(rs?.heroDowned),
            bleedRatio: rs?.heroBleedRatio ?? 1,
          }
    );
    this.onboardingStrip.update({
      phase: s.phase,
      elapsedSec: s.elapsedSec,
      paused: s.paused,
      drawerOpen: showDrawer,
      persistedDismissed: readOnboardingDismissed(this.metaBackend?.getSnapshot().settings),
    });
  }

  /** Q/E/R key caps and the pause menu's mute label follow the player's binds (W's cap and the belt's 1-5 are fixed). */
  syncKeybinds(kb: { skillQ: string; skillE: string; skillR: string; mute?: string }): void {
    const fmt = (code: string) =>
      code.startsWith('Key') ? code.slice(3) : code.startsWith('Digit') ? code.slice(5) : code;
    this.skillSlots.q.key.textContent = fmt(kb.skillQ);
    this.skillSlots.e.key.textContent = fmt(kb.skillE);
    this.skillSlots.r.key.textContent = fmt(kb.skillR);
    if (kb.mute) this.muteKeyLabel = fmt(kb.mute);
  }
}
