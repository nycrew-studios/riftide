import type { BotRaidConfig, PlayerClassId } from '../sim/types';

export type MetaTabId = 'hall' | 'dive' | 'inventory' | 'skills' | 'skins' | 'merchants' | 'market' | 'settings';
export type ServerClassId = 'sword' | 'archer' | 'wizard';
export type MapId = 'citadel_grounds' | 'sunken_vault' | 'rupture_camp' | (string & {});

export type WornSlotName =
  | 'weapon'
  | 'head'
  | 'body'
  | 'shield'
  | 'legs'
  | 'hands'
  | 'feet'
  | 'back'
  | 'necklace'
  | 'ring'
  | 'ring_2';

export const WORN_SLOT_ORDER: WornSlotName[] = [
  'weapon',
  'head',
  'body',
  'shield',
  'legs',
  'hands',
  'feet',
  'back',
  'necklace',
  'ring',
  'ring_2',
];

export const WORN_SLOT_LABELS: Record<WornSlotName, string> = {
  weapon: 'Weapon',
  head: 'Head',
  body: 'Body',
  shield: 'Quiver',
  legs: 'Legs',
  hands: 'Hands',
  feet: 'Feet',
  back: 'Back',
  necklace: 'Necklace',
  ring: 'Ring I',
  ring_2: 'Ring II',
};

export interface MetaItemInstance {
  id: string;
  count: number;
  fir?: boolean;
  dur?: [number, number];
  uid?: number;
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

export interface SkillModWhen {
  if: string;
  value?: number | string;
  counter?: string;
}

export interface SkillModDef {
  effect: string;
  value?: number;
  status?: string;
  duration_ticks?: number;
  counter?: string;
  moves?: string | string[];
  scope?: string;
  source?: string;
  frames?: string;
  reaction?: string;
  on?: string;
  when?: SkillModWhen[];
  per_stack?: boolean;
  consume?: number;
  once_per_use?: boolean;
  once_per_target?: boolean;
}

export interface SkillNodeDef {
  id: string;
  name: string;
  tree: string;
  type: 'active' | 'upgrade' | 'passive' | 'ultimate';
  role?: string;
  move?: string;
  parent?: string;
  row: number;
  col: number;
  icon?: string;
  cdProposed?: number;
  text: string;
  mods: SkillModDef[];
}

export interface SkillSubTreeDef {
  id: string;
  name: string;
  identity: string;
}

export interface SkillCounterDef {
  id: string;
  cap: number;
  duration_ticks: number;
}

export interface ClassSkillTreeDef {
  classId: ServerClassId;
  id: string;
  name: string;
  weapon: string;
  summary: string;
  root: {
    id: string;
    name: string;
    text: string;
    baseMoves: string[];
    moves: Array<{ key: string; name: string; text: string }>;
  };
  trees: SkillSubTreeDef[];
  counters: SkillCounterDef[];
  nodes: SkillNodeDef[];
}

export interface SkillRulesDef {
  nodePoints: number;
  rowGate: string;
  ultimateGatePoints: number;
  skillsEpoch: number;
  phrases: Record<string, string>;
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

export interface KeybindMap {
  moveUp: string;
  moveDown: string;
  moveLeft: string;
  moveRight: string;
  skillQ: string;
  skillE: string;
  skillR: string;
  tonic: string;
  dodge: string;
  interact: string;
  bag: string;
  fog: string;
  camera: string;
  mute: string;
}

export interface UserSettings {
  keybinds: KeybindMap;
  audio: {
    masterVolume: number; // 0..100
    sfxVolume: number; // 0..100
    muted: boolean;
  };
  graphics: {
    theme: 'chiaroscuro' | 'vaultbreakers';
    fogOfWar: boolean;
    bloom: boolean;
    shadows: 'low' | 'medium' | 'high';
    cameraPreset: 'tactical' | 'close' | 'wide';
  };
  accessibility: {
    reducedMotion: boolean;
    highContrastHud: boolean;
    showDamageNumbers: boolean;
  };
}

export interface MetaSaveState {
  callsign: string;
  classId: ServerClassId;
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
  haulValue: number;
}

export interface RaidSettlementReport {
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
  goldValueKept: number;
  durabilityWorn: boolean;
  contractUpdates: Array<{ title: string; before: number; after: number; target: number; completedNow: boolean }>;
}

export interface MapDef {
  id: MapId;
  name: string;
  subtitle: string;
  tierLabel: string;
  recommendedGear: string;
  extractNote: string;
  description: string;
}

export { MAP_DEFS } from './catalog';

export interface MetaSnapshot {
  mode: 'offline' | 'online';
  connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'in_raid';
  serverUrl: string;
  save: MetaSaveState;
  stashCapacity: number;
  stats: GearStatsSummary;
  activeMap: MapId;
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
  connectOnline(serverUrl: string, callsign: string, joinCode?: string): void;
  disconnectOnline(): void;
  inviteToSquad(name: string): MetaActionResult;
  acceptSquadInvite(from: string): MetaActionResult;
  declineSquadInvite(from: string): MetaActionResult;
  leaveSquad(): MetaActionResult;
  setQueueReady(ready: boolean): MetaActionResult;
  sendFriendRequest(name: string): MetaActionResult;
  acceptFriendRequest(name: string): MetaActionResult;
  declineFriendRequest(name: string): MetaActionResult;
  removeFriend(name: string): MetaActionResult;

  // 5B: Inventory & Stash
  moveSlot(fromLoc: string, toLoc: string): MetaActionResult;
  splitOrPutSlot(fromLoc: string, toLoc: string, count: number): MetaActionResult;
  quickMove(loc: string): MetaActionResult;
  sortContainer(container: 'stash' | 'bag'): MetaActionResult;
  takeFreeKit(): MetaActionResult;
  upgradeStash(): MetaActionResult;

  // 5C: Class & Skills
  setClass(classId: ServerClassId): MetaActionResult;
  learnSkill(nodeId: string): MetaActionResult;
  unlearnSkill(nodeId: string): MetaActionResult;
  resetSkills(): MetaActionResult;
  bindSkillBar(slotIndex: 0 | 1 | 2, nodeId: string): MetaActionResult;

  // 7A: Cosmetic Skins Locker (zero gameplay stats)
  equipSkin(skinId: string): MetaActionResult;
  unlockSkin(skinId: string): MetaActionResult;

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
