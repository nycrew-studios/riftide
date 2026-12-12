import type { BotRaidConfig, PlayerClassId } from '../sim/types';
import type {
  ClassSkillTreeDef,
  HeroClassProfile,
  HideoutStationId,
  HideoutStations,
  ScoutDispatchState,
  SkillRulesDef,
  TradePostTierDef,
  VaultTierDef,
  WeaponRequisitionDef,
} from './rosterTypes';

export * from './rosterTypes';

/** The eight hub tabs (SPEC-0015 §3.2). Old ids ('hall', 'skills', 'skins') are aliases: see `normalizeMetaTab()`. */
export type MetaTabId = 'dive' | 'inventory' | 'class' | 'sanctuary' | 'merchants' | 'market' | 'store' | 'settings';
/** Dive sub-view and step a deep link can name (SPEC-0015 §3.2). */
export type MetaDiveStep = 'party' | 'map' | 'dive';
export type MetaDiveSub = 'kit' | 'contracts';
/**
 * A deep link into the hub: a tab id, an old alias, or a tab with an optional sub-target.
 * `classId` and `skinId` are accepted but ignored in SPEC-0015. SPEC-0016 (Phase 3, Class screen) consumes them.
 */
export type MetaTabTarget =
  | MetaTabId
  | 'hall'
  | 'skills'
  | 'skins'
  | { tab: MetaTabId | 'hall' | 'skills' | 'skins'; step?: MetaDiveStep; sub?: MetaDiveSub; classId?: ServerClassId; skinId?: string };
export type ServerClassId = 'sword' | 'archer' | 'wizard';
export type QueueModeId = 'solos' | 'trios';
export type MapId =
  | 'summoners_rift'
  | 'citadel_grounds'
  | 'citadel_grounds_2'
  | 'sunken_vault'
  | 'rupture_camp'
  | 'rupture_valley'
  | 'rupture_reaches'
  | 'obsidian_citadel'
  | (string & {});

export type WornSlotName =
  | 'weapon'
  | 'head'
  | 'body'
  | 'hands'
  | 'feet'
  | 'utility_1'
  | 'utility_2'
  | 'utility_3'
  | 'utility_4';

export const WORN_SLOT_ORDER: WornSlotName[] = [
  'weapon',
  'head',
  'body',
  'hands',
  'feet',
  'utility_1',
  'utility_2',
  'utility_3',
  'utility_4',
];

export const WORN_SLOT_LABELS: Record<WornSlotName, string> = {
  weapon: 'Weapon',
  head: 'Head',
  body: 'Body',
  hands: 'Hands',
  feet: 'Feet',
  utility_1: 'Belt 1',
  utility_2: 'Belt 2',
  utility_3: 'Belt 3',
  utility_4: 'Belt 4',
};

export interface MetaItemInstance {
  id: string;
  count: number;
  fir?: boolean;
  dur?: [number, number];
  uid?: number;
  livesRemaining?: number;
  maxLives?: number;
  extracted?: boolean;
  rarity?: number;
  perks?: number[];
  mythicPassiveId?: number | null;
  origin?: 'raid' | 'vault' | 'safe_pocket' | 'market' | 'merchant' | 'charter';
}

export interface ItemStatsDef {
  damage?: number;
  armor?: number;
  heal?: number;
  guard_permille?: number;
  max_hp_permille?: number;
  max_stamina?: number;
  stamina_regen_centi?: number;
  max_mana_permille?: number;
  mana_regen_permille?: number;
}

export interface ItemDef {
  id: string;
  name: string;
  kind: 'weapon' | 'armour' | 'potion' | 'valuable' | 'key' | string;
  slot: string;
  rarity: string;
  tier: number;
  value: number;
  massG: number;
  stack: number;
  ownerClass: string; // 'sword' | 'archer' | 'wizard' | 'any' | ''
  powers: string;
  twoHanded: boolean;
  quiver: boolean;
  armorClass: string; // 'light' | 'medium' | 'heavy' | ''
  marketable: boolean;
  text: string;
  stats: ItemStatsDef;
}

export interface BarterDef {
  gives: string;
  takes: Array<{ id: string; count: number }>;
  loyalty: number;
}

export interface LoyaltyLevelDef {
  level: number;
  charLevel: number;
  spent: number;
  rep: number;
  sellRatePermille: number;
}

export interface MerchantDef {
  id: string;
  name: string;
  title: string;
  line: string;
  buys?: string;
  specialty: string;
  sellsTiers: number[];
  stock: string[];
  deals: string[];
  barter: BarterDef[];
  requisitions?: WeaponRequisitionDef[];
}

export interface ContractDef {
  id: string;
  title: string;
  kind: 'kill' | 'players' | 'seams' | 'extract' | 'extract_fir';
  what?: string;
  n: number;
  vendor: string;
  gold: number;
  rep: number;
  cadence: 'daily' | 'weekly';
}

export interface ContractStateEntry {
  def: ContractDef;
  slot: number;
  accepted: boolean;
  progress: number;
  completed: boolean;
  claimed: boolean;
}

export interface VendorTaskDef {
  id: string;
  vendor: string;
  index: number;
  title: string;
  kind: 'kill' | 'players' | 'seams' | 'extract' | 'extract_fir';
  what?: string;
  n: number;
  rep: number;
  item: string;
}

export interface VendorTaskStateEntry {
  def: VendorTaskDef;
  unlocked: boolean;
  accepted: boolean;
  progress: number;
  completed: boolean;
  claimed: boolean;
}

export interface StashUpgradeDef {
  rows: number;
  gold: number;
  items: Array<{ id: string; count: number }>;
}

export interface StashRulesDef {
  baseSlots: number;
  columns: number;
  maxSlots: number;
  upgrades: StashUpgradeDef[];
  vaultTiers?: VaultTierDef[];
}

export interface MarketRulesDef {
  minLevel: number;
  minPrice: number;
  maxPrice: number;
  feePermille: number;
  minFee: number;
  overpriceThreshold: number;
  overpriceFeePermille: number;
  listingSlots: number;
  listingHours: number;
  mailboxDays: number;
  mailboxWarnDays: number;
  requireVerifiedRaider?: boolean;
  requireExtracted?: boolean;
  tradePostTiers?: TradePostTierDef[];
}

export interface DurabilityRulesDef {
  max: number;
  wearPerRaid: number;
  repairPermillePerPoint: number;
  maxLossPerRepair: number;
  kinds: string[];
}

export interface ProgressionRulesDef {
  maxLevel: number;
  levelXp: number[];
  pointsPerLevel: number;
  xpKill: Record<string, number>;
  xpKillDefault: number;
  xpLootCommon: number;
  xpLootRare: number;
  xpPlayer: number;
  xpExtract: number;
  xpExtractBonusPermille: number;
  xpKeptOnDeathPermille: number;
  wardDeathPermille: number[];
}

export interface ClassMetaDef {
  id: ServerClassId;
  playerClassId: PlayerClassId;
  label: string;
  tagline: string;
  blurb: string;
  startingKit: string[];
  fullKit: string[];
  secondary: '' | 'quiver';
}

export interface MetaCatalog {
  items: Map<string, ItemDef>;
  itemList: ItemDef[];
  traderStock: Set<string>;
  startingGold: number;
  sellRatePermille: number;
  bagSlots: number;
  weightLimitG: number;
  weightCapG: number;
  merchants: MerchantDef[];
  merchantById: Map<string, MerchantDef>;
  loyaltyLevels: LoyaltyLevelDef[];
  loyaltyUnlockTier: number[];
  dailyContracts: ContractDef[];
  dailyCount: number;
  dailyRerollGold: number;
  weeklyContracts: ContractDef[];
  weeklyCount: number;
  vendorTasks: Record<string, VendorTaskDef[]>;
  stash: StashRulesDef;
  market: MarketRulesDef;
  durability: DurabilityRulesDef;
  progression: ProgressionRulesDef;
  skillRules: SkillRulesDef;
  skillTrees: Record<ServerClassId, ClassSkillTreeDef>;
  classes: Record<ServerClassId, ClassMetaDef>;
}

export interface MarketListing {
  id: number;
  seller: string;
  itemId: string;
  count: number;
  unitPrice: number;
  dur?: [number, number];
  livesRemaining?: number;
  maxLives?: number;
  extracted?: boolean;
  rarity?: number;
  perks?: number[];
  mythicPassiveId?: number | null;
  taxBps?: number;
  createdAtMs: number;
  expiresAtMs: number;
  isMine: boolean;
}

export interface MarketMailboxEntry {
  id: number;
  kind: 'gold' | 'item';
  gold?: number;
  item?: MetaItemInstance;
  note: string;
  createdAtMs: number;
}

export interface MarketView {
  listings: MarketListing[];
  mailbox: MarketMailboxEntry[];
  sandboxUnlocked: boolean;
}

export interface FriendEntry {
  name: string;
  online: boolean;
  inRaid: boolean;
}

export interface SquadMemberView {
  name: string;
  ready: boolean;
  leader: boolean;
  classId?: ServerClassId;
}

export type ControlScheme = 'moba' | 'wasd';

export interface KeybindMap {
  moveUp: string;
  moveDown: string;
  moveLeft: string;
  moveRight: string;
  skillQ: string;
  skillW: string;
  skillE: string;
  skillR: string;
  attackMove: string;
  stopMove: string;
  tonic: string;
  dodge: string;
  interact: string;
  reviveStranger: string;
  bag: string;
  camera: string;
  /** Opens the full tactical map (playtest item 9). */
  map: string;
  mute: string;
}

export interface UserSettings {
  controlScheme: ControlScheme;
  keybinds: KeybindMap;
  audio: {
    masterVolume: number; // 0..100
    sfxVolume: number; // 0..100
    muted: boolean;
  };
  graphics: {
    theme: 'chiaroscuro' | 'vaultbreakers';
    bloom: boolean;
    shadows: 'low' | 'medium' | 'high';
    cameraPreset: 'tactical' | 'close' | 'wide';
  };
  accessibility: {
    reducedMotion: boolean;
    highContrastHud: boolean;
    showDamageNumbers: boolean;
  };
  onboardingDismissed?: boolean;
}

export interface MetaSaveState {
  callsign: string;
  classId: ServerClassId;
  activeClassId: ServerClassId;
  verifiedRaider: boolean;
  gold: number;
  xp: number;
  level: number;
  skillPoints: number;
  skills: string[];
  skillBar: [string, string, string];
  worn: Partial<Record<WornSlotName, MetaItemInstance | null>>;
  bag: Array<MetaItemInstance | null>;
  stash: Array<MetaItemInstance | null>;
  stashUpgrades: number;
  safePocketSlots: number;
  hideoutStations: HideoutStations;
  scoutDispatch?: ScoutDispatchState;
  classes: Record<ServerClassId, HeroClassProfile>;
  prestigeRank: number;
  seasonId: string;
  spent: Record<string, number>;
  rep: Record<string, number>;
  equippedSkins: Record<ServerClassId, string>;
  unlockedSkins: string[];
  rev: number;
}

export interface GearStatsSummary {
  damagePct: number;
  armorRating: number;
  armorMitigationPct: number;
  carriedGrams: number;
  weightLimitGrams: number;
  encumbrance: 'light' | 'medium' | 'heavy' | 'overweight';
  speedPct: number;
  bulkPoints: number;
  gearScore: number;
  riskGold: number;
  riskBracket: 'Charter' | 'Bronze' | 'Silver' | 'Gold';
  brokenSlots: WornSlotName[];
}

export interface RaidSettlementInput {
  outcome: 'extracted' | 'fallen';
  mapId: MapId;
  classId: PlayerClassId;
  elapsedSec: number;
  kills: number;
  playerKills: number;
  monsterKillsByKind?: Record<string, number>;
  damageDealt: number;
  seamsTorn: number;
  wornAfter: Partial<Record<WornSlotName, MetaItemInstance | null>>;
  bagAfter: Array<MetaItemInstance | null>;
  /** Local simulation record after death wear. Shattered entries are item IDs. */
  localLoss?: { dropped: MetaItemInstance[]; shattered: string[]; scrapGold: number };
  haulValue: number;
}

/** A link to a claim screen. The title is display text and need not be unique. */
export type RewardTarget =
  | { kind: 'task'; id: string; vendor: string }
  | { kind: 'contract'; id: string; cadence: 'daily' | 'weekly' };

export interface RaidSettlementReport {
  /** The online lobby confirms XP separately from the last raid frame. */
  serverResult?: 'pending' | 'confirmed' | 'unconfirmed';
  /** Presentation estimates from the last inventory. Found items can also be equipped. */
  itemValues?: { pack: number; equipped: number; found: number };
  outcome: 'extracted' | 'fallen';
  mapId: MapId;
  classId: ServerClassId;
  elapsedSec: number;
  kills: number;
  playerKills: number;
  damageDealt: number;
  xpEarned: number;
  xpBefore: number;
  xpAfter: number;
  levelBefore: number;
  levelAfter: number;
  skillPointsGained: number;
  keptItems: MetaItemInstance[];
  safePocketItems: MetaItemInstance[];
  lostItems: MetaItemInstance[];
  /** True even when the local simulation recorded no dropped or shattered items. */
  lossRecorded?: boolean;
  shatterGold?: number;
  shatteredItems?: string[];
  goldValueKept: number;
  durabilityWorn: boolean;
  contractUpdates: Array<{
    title: string; before: number; after: number; target: number; completedNow: boolean;
    destination?: RewardTarget;
  }>;
}

export interface MapDef {
  id: MapId;
  name: string;
  subtitle: string;
  tierLabel: string;
  recommendedGear: string;
  extractNote: string;
  description: string;
  highRisk?: boolean;
  verifiedRaiderRequired?: boolean;
  allowBotFill?: boolean;
}

export { MAP_DEFS } from './catalog';

export interface MetaSnapshot {
  localSaveStatus?: import('./localSave').LocalSaveStatus;
  mode: 'offline' | 'online';
  connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'in_raid' | 'reconnecting_raid';
  serverUrl: string;
  save: MetaSaveState;
  stashCapacity: number;
  stats: GearStatsSummary;
  activeMap: MapId;
  squadPreset?: string;
  fillSquad: boolean;
  botConfig: BotRaidConfig;
  squad: SquadMemberView[];
  invites: string[];
  onlineRaiders: string[];
  friends: FriendEntry[];
  friendRequestsIn: string[];
  friendRequestsOut: string[];
  queueSquads: number;
  queueSecondsLeft: number;
  contracts: ContractStateEntry[];
  tasks: Record<string, VendorTaskStateEntry[]>;
  rerollUsedToday: boolean;
  market: MarketView;
  settings: UserSettings;
  lastError: string;
  lastToast: string;
  lastSettlement: RaidSettlementReport | null;
}

export interface MetaActionResult {
  ok: boolean;
  error?: string;
  message?: string;
}

export interface MetaBackend {
  readonly catalog: MetaCatalog;
  getSnapshot(): MetaSnapshot;
  subscribe(listener: (snap: MetaSnapshot) => void): () => void;

  // Profile / Hall / Dive
  setCallsign(callsign: string): MetaActionResult;
  setActiveMap(mapId: MapId): void;
  setFillSquad(fill: boolean): void;
  setBotConfig(cfg: BotRaidConfig): void;

  // Online / Squad / Friends
  connectOnline(serverUrl: string, callsign: string, joinCode?: string, lobbyToken?: string): void;
  disconnectOnline(): void;
  inviteToSquad(name: string): MetaActionResult;
  acceptSquadInvite(from: string): MetaActionResult;
  declineSquadInvite(from: string): MetaActionResult;
  leaveSquad(): MetaActionResult;
  setQueueReady(ready: boolean, presetOverride?: string): MetaActionResult;
  sendFriendRequest(name: string): MetaActionResult;
  acceptFriendRequest(name: string): MetaActionResult;
  declineFriendRequest(name: string): MetaActionResult;
  removeFriend(name: string): MetaActionResult;

  // 5B: Inventory & Stash & Sanctuary
  moveSlot(fromLoc: string, toLoc: string): MetaActionResult;
  splitOrPutSlot(fromLoc: string, toLoc: string, count: number): MetaActionResult;
  quickMove(loc: string): MetaActionResult;
  sortContainer(container: 'stash' | 'bag'): MetaActionResult;
  takeFreeKit(): MetaActionResult;
  ensureCharterStarterKit(): MetaActionResult;
  scrapItem(loc: string): MetaActionResult;
  upgradeStash(): MetaActionResult;
  upgradeHideoutStation(stationId: HideoutStationId): MetaActionResult;
  dispatchScoutMission(durationHours: 2 | 8): MetaActionResult;
  claimScoutMission(): MetaActionResult;
  setVerifiedRaider(verified: boolean): void;

  // 5C: 1 Class = 1 Hero Switcher & Legacy Skills compat
  setClass(classId: ServerClassId): MetaActionResult;
  switchHeroClass(classId: ServerClassId): MetaActionResult;
  learnSkill(nodeId: string): MetaActionResult;
  unlearnSkill(nodeId: string): MetaActionResult;
  resetSkills(): MetaActionResult;
  bindSkillBar(slotIndex: 0 | 1 | 2, nodeId: string): MetaActionResult;

  // 7A: Cosmetic Skins Locker (zero gameplay stats)
  equipSkin(skinId: string): MetaActionResult;
  /** Cosmetic Store (SPEC-0016). Never touches `save.gold`; mastery and prestige skins are earn-only. */
  purchaseCosmetic(cosmeticId: string): MetaActionResult;

  // 5D: Merchants & Contracts
  buyFromMerchant(vendorId: string, itemId: string): MetaActionResult;
  sellToMerchant(vendorId: string, fromLoc: string): MetaActionResult;
  barterWithMerchant(vendorId: string, barterIndex: number): MetaActionResult;
  repairWithMerchant(vendorId: string, loc: string): MetaActionResult;
  acceptContract(contractId: string): MetaActionResult;
  rerollDailyContract(slotIndex: number): MetaActionResult;
  claimContract(contractId: string): MetaActionResult;
  acceptVendorTask(taskId: string): MetaActionResult;
  claimVendorTask(taskId: string): MetaActionResult;

  // 5E: Market
  unlockOfflineMarketSandbox(): void;
  refreshMarket(query?: string): void;
  buyMarketListing(listingId: number, count: number): MetaActionResult;
  listStashItem(fromLoc: string, unitPrice: number, count: number): MetaActionResult;
  cancelMarketListing(listingId: number): MetaActionResult;
  claimMarketMailbox(): MetaActionResult;

  // 5F: Settlement & Settings
  settleRaid(input: RaidSettlementInput): RaidSettlementReport;
  clearSettlement(): void;
  updateSettings(patch: Partial<UserSettings>): void;
  resetSettings(): void;
}
