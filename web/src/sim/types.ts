import {
  CANONICAL_RARITY,
  CANONICAL_WORN_SLOT,
  CORE_PERKS,
  MYTHIC_PASSIVES,
  RARITY_NAMES,
} from '../shared/phase1Contract';

export { CANONICAL_RARITY, CANONICAL_WORN_SLOT, CORE_PERKS, MYTHIC_PASSIVES, RARITY_NAMES };

export type PlayerClassId = 'player' | 'z_archer' | 'wizard';

export const CLASS_META: Record<
  PlayerClassId,
  {
    id: PlayerClassId;
    title: string;
    subtitle: string;
    blurb: string;
    weaponLabel: string;
    heavyLabel: string;
    colorHex: string;
    accentHex: string;
    starterWeapon: string;
    starterShield: string;
    starterHead: string;
    starterBody: string;
    skills: { q: string; e: string; r: string };
    skillTips: Record<'q' | 'w' | 'e' | 'r', { move: string; cooldown: number; text: string }>;
  }
> = {
  player: {
    id: 'player',
    title: 'Swordmaster',
    subtitle: '1,200 HP · Armoured engage & control',
    blurb: 'Take the front line. Staggers are shorter and push you less. Rush into a pack, knock it down, then spin through the survivors.',
    weaponLabel: 'Heavy Longsword (2H)',
    heavyLabel: 'Tidecleave',
    colorHex: '#d4a656',
    accentHex: '#e6c278',
    starterWeapon: 'charter_longsword',
    starterShield: '',
    starterHead: 'iron_barbute',
    starterBody: 'wardens_brigandine',
    skills: { q: 'Iron Rush', e: 'Fault Crown', r: 'Riptide' },
    skillTips: {
      q: { move: 'gap_closer', cooldown: 7, text: 'Rush up to 5 m toward your aim. Resist stagger and shove foes ahead for 95 damage.' },
      w: { move: 'heavy', cooldown: 5, text: 'Sweep a 2.8 m arc for 120 damage. Charge for 168 and a stagger, or 216 and a knockdown at full charge.' },
      e: { move: 'zzz_sw_judgement', cooldown: 10, text: 'Slam ahead for 45. A 2.3 m pulse staggers for 50, then a 3.8 m aftershock knocks foes down for 45.' },
      r: { move: 'spinning_attack', cooldown: 40, text: 'Move while spinning. Resist stagger and deal 70 damage per sweep within 3.5 m. The fourth sweep staggers enemies.' },
    },
  },
  z_archer: {
    id: 'z_archer',
    title: 'Ranger',
    subtitle: '800 HP · Single-target damage & escape',
    blurb: 'Keep your distance. Hit a foe to mark them, then focus your shots for extra damage. Aim at a pursuer and vault backwards to reopen the gap.',
    weaponLabel: 'Huntress Bow',
    heavyLabel: 'Heartseeker',
    colorHex: '#4ec28c',
    accentHex: '#7de0ae',
    starterWeapon: 'archer_bow',
    starterShield: '',
    starterHead: 'archer_hood',
    starterBody: 'archer_outfit',
    skills: { q: 'Threadshot', e: 'Wind Vault', r: 'Last Quiver' },
    skillTips: {
      q: { move: 'zz_bow_pierce', cooldown: 8, text: 'Strafe while firing five arrows up to 15 m. Each stops at the first foe. A full charge staggers and deals 270 total if all five hit. 22 mana.' },
      w: { move: 'zz_bow_heavy', cooldown: 5, text: 'Hit the first foe in an 18 m line for 130 damage. Charge for 182, or 234 and a stagger at full charge. 16 stamina.' },
      e: { move: 'zz_bow_leap', cooldown: 9, text: 'Vault up to 5.5 m away from your aim. Briefly evade incoming hits. 20 stamina.' },
      r: { move: 'zz_bow_barrage', cooldown: 40, text: 'Strafe while firing four arrows up to 18 m. Each stops at the first foe. The first three deal 55 each; the last staggers for 115. 45 mana.' },
    },
  },
  wizard: {
    id: 'wizard',
    title: 'Mage',
    subtitle: '900 HP · Area damage & squad healing',
    blurb: 'Drop a meteor on a group and send pulses through the line. Stay near wounded allies to heal them and launch nearby enemies.',
    weaponLabel: 'Wizard Staff',
    heavyLabel: 'Prism Wake',
    colorHex: '#7d8eff',
    accentHex: '#ff8a4c',
    starterWeapon: 'wizard_staff',
    starterShield: '',
    starterHead: 'wizard_headpiece',
    starterBody: 'wizard_robes',
    skills: { q: 'Starfall', e: 'Echo Step', r: 'Haven Nova' },
    skillTips: {
      q: { move: 'wz_meteor', cooldown: 9, text: 'Mark the ground under your cursor up to 14 m away. After a 0.4 s warning, a meteor knocks down foes within 3 m for 180 damage. 35 mana.' },
      w: { move: 'staff_heavy', cooldown: 5, text: 'Move while sending four pulses up to 13 m. Each deals 40 damage to up to three enemies. 25 mana.' },
      e: { move: 'zzz_wz_step', cooldown: 10, text: 'Evade backwards up to 4 m. A delayed blast where you started staggers foes within 2.8 m for 100 damage. 20 mana, 10 stamina.' },
      r: { move: 'wz_nova', cooldown: 40, text: 'Heal yourself and standing allies in sight within 4.5 m for 150 HP. Launch enemies in the circle for 160 damage. 40 mana.' },
    },
  },
};

export function skillTooltip(classId: PlayerClassId, slot: 'q' | 'w' | 'e' | 'r'): string {
  const meta = CLASS_META[classId];
  const name = slot === 'w' ? meta.heavyLabel : meta.skills[slot];
  const tip = meta.skillTips[slot];
  return `${name} · ${tip.cooldown}s cooldown\n${tip.text}`;
}

/** Mirrors combat_core/include/combat/command.h */
export const CMD = {
  LIGHT: 0,
  /** RMB Heavy Attack (reclaimed from legacy GUARD slot 1 — no blocking in Riftide) */
  HEAVY: 1,
  HEAVY_RELEASE: 2,
  /** Legacy numeric aliases kept for replay/test compatibility */
  GUARD: 1,
  GUARD_RELEASE: 2,
  SKILL_Q: 3,
  SKILL_E: 4,
  SKILL_R: 5,
  SKILL_SQ: 6,
  SKILL_SE: 7,
  SKILL_SR: 8,
  DODGE_LEFT: 9,
  DODGE_RIGHT: 10,
  DODGE_BACK: 11,
  DODGE_FORWARD: 12,
  BACKSTEP_SLASH: 13,
  JUMP: 14,
  LIGHT_HOLD: 15,
  LIGHT_RELEASE: 16,
  WALK_TOGGLE: 17,
  SPRINT_HOLD: 18,
  SPRINT_RELEASE: 19,
  LEAVE: 20,
  SKILL_RELEASE: 21,
  TONIC: 22,
  SPELL_1: 23,
  SPELL_2: 24,
  SPELL_3: 25,
  ROLL_LEFT: 26,
  ROLL_RIGHT: 27,
  ROLL_BACK: 28,
  ROLL_FORWARD: 29,
  JUMP_RELEASE: 30,
} as const;

export const HELD = {
  GUARD: 1 << 0,
  LIGHT: 1 << 1,
  WALK: 1 << 2,
  SPRINT: 1 << 3,
  SPRINTING: 1 << 4,
  SPRINT_SPENT: 1 << 5,
  SKILL: 1 << 6,
} as const;

/** Mirrors combat_core/include/combat/raid.h */
export const RAID_OP = {
  TAKE: 0,
  DROP: 1,
  EQUIP: 2,
  UNEQUIP: 3,
  TEAR: 4,
  REVIVE: 5,
  REVIVE_STOP: 6,
  OPEN: 7,
  CLOSE: 8,
  INTERACT: 9,
  SPLIT: 10,
  MERGE: 11,
  GIVE_UP: 12,
  SORT: 13,
  USE_UTILITY: 14,
  /** SPEC-0001 AC-7: start finishing a down rival (index: its actor); REVIVE_STOP ends it. */
  EXECUTE: 15,
} as const;

export const RAID_PLACE = {
  CHEST: 0,
  PILE: 1,
  BAG: 2,
  WORN: 3,
  BODY: 4,
} as const;

export const WORN_SLOT = {
  WEAPON: CANONICAL_WORN_SLOT.WEAPON,
  HEAD: CANONICAL_WORN_SLOT.HEAD,
  BODY: CANONICAL_WORN_SLOT.BODY,
  HANDS: CANONICAL_WORN_SLOT.HANDS,
  FEET: CANONICAL_WORN_SLOT.FEET,
  UTILITY_1: CANONICAL_WORN_SLOT.UTILITY_1,
  UTILITY_2: CANONICAL_WORN_SLOT.UTILITY_2,
  UTILITY_3: CANONICAL_WORN_SLOT.UTILITY_3,
  UTILITY_4: CANONICAL_WORN_SLOT.UTILITY_4,
  COUNT: CANONICAL_WORN_SLOT.COUNT,
  /** @deprecated Legacy aliases retained only for pre-Phase-1 UI compilation compatibility */
  SHIELD: -1,
  LEGS: -1,
  BACK: -1,
} as const;

/** Mirrors combat_core/include/combat/events.h EventType */
export const EV = {
  MOVE_START: 0,
  HIT: 1,
  EVADE: 2,
  DODGE_FAILED: 3,
  COOLDOWN_BLOCKED: 4,
  KO: 5,
  BLOCKED: 6,
  GUARD_BREAK: 7,
  HEAL: 8,
  PHASE: 9,
  HAZARD: 10,
  HAZARD_BURST: 11,
  MANA_BLOCKED: 12,
  SPAWN: 13,
  DESPAWN: 14,
  BODY: 15,
  ITEM: 16,
  ITEM_REFUSED: 17,
  SEAM_CHANNEL: 18,
  SEAM_CHANNEL_END: 19,
  SEAM_OPEN: 20,
  SEAM_SHUT: 21,
  SEAM_READY: 22,
  EXTRACT: 23,
  RAID_END: 24,
  PROJECTILE: 25,
  PROJECTILE_END: 26,
  DOWN: 27,
  REVIVE: 28,
  REVIVED: 29,
  DOWN_OUT: 30,
  SEARCH_OPEN: 31,
  SEARCH_REVEAL: 32,
  SEARCH_CLOSE: 33,
  REVIVE_END: 34,
  PASSIVE: 35,
  GADGET: 36,
  ITEM_SHATTER: 37,
  SEAM_CHARGE: 38,
  REGEN_TICK: 39, // SPEC-0002: once a second of a drink's heal over time
  EXECUTE: 40, // SPEC-0001 AC-7: a finisher's channel on a down rival starts (value: its ticks)
  EXECUTE_END: 41, // SPEC-0001 AC-7: it ended (detail ReviveEnd; done: DOWN_OUT finished follows)
  /** SPEC-0017: a refused press. actor; other: the newer command (DROP_SUPERSEDED) or -1; move: the running move or -1;
   * value: the command (CMD); value2: the move frame; reaction; detail: DROP_DETAIL (sim/refusalCodes.ts). */
  COMMAND_DROPPED: 42,
  INTERACT_END: 43,
  // SPEC-0022 AC-2. Offline only. actor owns the mark on other. value gives the remaining ticks.
  MARK: 44,
  MARK_END: 45, // detail gives the end reason.
} as const;

export const GADGET_KIND = {
  FLARE: 1,
  SMOKE: 2,
} as const;

export const SEAM_STATE = {
  DORMANT: 0,
  CHANNELING: 1,
  OPEN: 2,
  SHUT: 3,
  CHARGING: 4,
} as const;

export const ACTOR_STRIDE = 35;
export const PROJ_STRIDE = 10;
export const HAZARD_STRIDE = 9;
export const NOVA_STRIDE = 5;
export const GADGET_STRIDE = 9;
export const EVENT_STRIDE = 13;
export const HIT_SOURCES = [undefined, 'hitbox', 'projectile', 'hazard'] as const;
export const SHAPE_STRIDE = 14;

export interface ActorSnapshot {
  id: number;
  kindId: number;
  kind: string;
  active: boolean;
  team: number;
  hp: number;
  maxHp: number;
  ko: boolean;
  x: number;
  y: number;
  z: number;
  faceX: number;
  faceZ: number;
  moveId: number;
  moveName: string;
  moveFrame: number;
  moveDuration: number;
  moveActiveStart: number;
  moveActiveEnd: number;
  heldMask: number;
  stamina: number;
  mana: number;
  reactPhase: number;
  reactFrame: number;
  /** SPEC-0022 AC-11. Ticks until EV_REACTION_END, including hit-stop and get-up. Zero outside a reaction. */
  reactionTicksLeft?: number;
  wakeState: number;
  walkSpeed: number;
  weaponRarity?: number;
  gearRarityMax?: number;
  /** SPEC-0002: a drink's heal over time, its health still to come and ticks left (0 when none). */
  regenHp?: number;
  regenTicks?: number;
  hurtRadius?: number;
  hurtHeight?: number;
  basicReach?: number;
  /** Authoritative attack clock in simulation ticks; a zero windup means free to kite. */
  basicRecovery?: number;
  basicInterval?: number;
  basicWindupLeft?: number;
}

export interface GadgetSnapshot {
  id: number;
  owner: number;
  team: number;
  kind: number; // GADGET_KIND.FLARE (1) | GADGET_KIND.SMOKE (2)
  x: number;
  z: number;
  radius: number;
  ticksLeft: number;
  durationTicks: number;
}

export interface ProjectileSnapshot {
  id: number;
  owner: number;
  team: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
  kind: number;
}

export interface HazardSnapshot {
  id: number;
  owner: number;
  team: number;
  x: number;
  z: number;
  radius: number;
  active: boolean;
  progress: number;
  nova: boolean;
}

/** SPEC-0022 AC-11. The simulation supplies the effective boundary before and after hazard creation. */
export interface NovaCircle {
  owner: number;
  x: number;
  z: number;
  radius: number;
  phase: 'cast' | 'fuse';
}

export interface SimEvent {
  hitSource?: (typeof HIT_SOURCES)[number];
  tick: number;
  type: number;
  actor: number;
  other: number;
  move: number;
  value: number;
  value2: number;
  reaction: number;
  detail: number;
  x: number;
  z: number;
  damage: number;
}

export type ShapeKind = 0 | 1 | 2; // 0=Capsule, 1=Sphere, 2=Arc

export interface DebugShape {
  actorId: number;
  isHurtbox: boolean;
  kind: ShapeKind;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
  inner: number;
  angleFrom: number;
  angleTo: number;
  active: boolean;
}

export interface ItemSlotInfo {
  slot: number;
  itemId: number;
  name: string;
  displayName: string;
  kind: string; // weapon | armor | shield | consumable | valuable | key | unknown
  wornSlot: string;
  tier: number;
  rarity?: number;
  rarityName?: string;
  livesRemaining?: number;
  maxLives?: number;
  extracted?: boolean;
  perks?: number[];
  mythicPassiveId?: number;
  value: number;
  count: number;
  maxStack?: number;
  massG?: number;
  foundInRaid?: boolean;
  uid?: number;
  revealed: boolean;
}

export interface SeamInfo {
  index: number;
  x: number;
  z: number;
  state: number;
  channelProgress: number;
  openTicksLeft: number;
  channeler: number;
  chargeTicksLeft?: number;
  chargeTicksTotal?: number;
  extractRadiusM?: number;
  twoStage?: boolean;
}

export interface ChestContainerInfo {
  index: number;
  x: number;
  z: number;
  opened: boolean;
  scanning: boolean;
  scanningSlot?: number;
  scanProgress?: number;
  slots: ItemSlotInfo[];
}

export interface BodyContainerInfo {
  index: number;
  ownerSlot: number;
  ownerName: string;
  isMonster?: boolean;
  team: number;
  x: number;
  z: number;
  opened: boolean;
  scanning: boolean;
  scanningSlot?: number;
  scanProgress?: number;
  slots: ItemSlotInfo[];
}

export interface FloorPileInfo {
  index: number;
  x: number;
  z: number;
  slots: ItemSlotInfo[];
}

export interface ActiveStatusInfo {
  type: string;
  permille: number;
  ticksLeft: number;
}

export interface RaidStatusInfo {
  tick: number;
  raidTickEnd: number;
  raidTicksLeft: number;
  firstTearTick: number;
  raidOver: boolean;
  heroDowned: boolean;
  heroBleedRatio: number;
  heroBleedSeconds: number;
  heroBeingRevivedProgress: number;
  heroRevivingSlot: number;
  heroReviveTicksTotal?: number;
  heroBeingRevivedTicksTotal?: number;
  heroHasHealingStone?: boolean;
  heroRevivingWithStone?: boolean;
  heroBeingRevivedWithStone?: boolean;
  heroRevivingProgress: number;
  /** SPEC-0001 AC-7: the player slot the hero is executing, -1 = none. */
  heroExecutingSlot?: number;
  heroExecutingProgress?: number;
  giveUpHoldTicks: number;
  charging: boolean;
  chargeLevel: number;
  chargeProgress: number;
  precisionStacks: number;
  camoTicks: number;
  innateStacks?: number;
  markTarget?: number;
  markTicks?: number;
  /** SPEC-0022. Per-viewer marks, with no owner identity or coordinates. */
  marks?: { marked: boolean; targets: Array<{ slot: number; expires: number }> };
  /** SPEC-0022 AC-11. Only visible targets of the viewer's squad. Ticks include get-up. */
  openings?: Array<{ slot: number; start: number; expires: number }>;
  bleedTicks?: number;
  spellbladeTicks?: number;
  phantomStepTicks?: number;
  stimHasteTicks?: number;
  statuses: ActiveStatusInfo[];
}

export type BotDifficulty = 'easy' | 'normal' | 'hard';

export interface BotSpawnSpec {
  kind: PlayerClassId;
  team: number;
  level: BotDifficulty;
  name: string;
  x: number;
  z: number;
  yawDeg: number;
}

export interface BotRaidConfig {
  /** Offline Dive mode. Custom practice and URL launches infer size from the ally count. */
  squadSize?: 1 | 3;
  allyCount: number;
  rivalCount: number;
  difficulty: BotDifficulty;
}

export interface PlayerRosterEntry {
  actorId: number;
  playerSlot: number;
  name: string;
  team: number;
  isBot: boolean;
  botLevel: string;
  kind: string;
  weaponId: string;
  weaponRarity?: number;
  gearRarityMax?: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  downed: boolean;
  bleedRatio?: number;
  reviveProgress?: number;
  reviveWithStone?: boolean;
  /** SPEC-0001 AC-7: a rival's execute channel on this down player, 0..1 (0 = none). */
  executeProgress?: number;
  extracted: boolean;
  botGoal: string;
  /** RAID_PLACE.CHEST (0) or RAID_PLACE.BODY (4) while actively searching/looting, else -1 */
  lootingPlace?: number;
  /** Index of chest or body currently being searched/looted, else -1 */
  lootingIndex?: number;
  x: number;
  z: number;
}

export interface HeroInventoryInfo {
  /** Owner-only receipt at local death. Held slots use worn indices followed by bag indices. */
  localLoss?: { dropped: ItemSlotInfo[]; shattered: string[] };
  worn: Record<string, string>; // slotName -> itemName
  wornItems?: Record<string, ItemSlotInfo>;
  bag: ItemSlotInfo[];
  bagSlots?: number;
  safeSlot?: number;
  potions: number;
  scrapGold?: number;
  damagePermille: number;
  armourPermille: number;
  haulValue: number;
  carriedGrams?: number;
  weightLimitGrams?: number;
  weightCapGrams?: number;
  bulkPoints?: number;
  runPermille?: number;
  walkPermille?: number;
  staminaRegenPermille?: number;
  encumbrance?: 'light' | 'medium' | 'heavy' | 'overweight';
}

export interface NetCorrection {
  actor: number;
  dx: number;
  dy: number;
  dz: number;
  dyaw: number;
}

/** A teammate's map ping (playtest item 9), relayed by the raid host. */
export interface NetTeamPing {
  actor: number;
  x: number;
  z: number;
}

export interface NetRaidStatus {
  active: boolean;
  ready: boolean;
  dropped: boolean;
  stalled: boolean;
  localActor: number;
  presentTick: number;
  confirmedTick: number;
  floor: string;
  rttMs: number;
  mismatches: number;
  resyncs: number;
  snapshots: number;
  retracts: number;
  corrections: NetCorrection[];
  players: Array<{ actor: number; slot: number; team: number; name: string }>;
}

export interface NetOutboundFrame {
  peer: number;
  channel: number;
  disconnect: boolean;
  bytes: Uint8Array;
}

export interface FrameInput {
  moveX: number;
  moveZ: number;
  aimYaw: number;
  cmdMask: number;
  /** Locked hostile actor. Omission or -1 means no target, even with LIGHT held. */
  targetId?: number;
  /** Optional ground destination or cast point in world metres. Supply both coordinates. */
  aimX?: number;
  aimZ?: number;
}

export interface SimBridge {
  ready: boolean;
  init(posesBundleJson: string): void;
  loadLevel(arenaJson: string): void;
  startRaid(classKind: PlayerClassId, seed?: number, bots?: BotSpawnSpec[]): number;
  startRaidWithLoadout?(
    classKind: PlayerClassId,
    seed?: number,
    bots?: BotSpawnSpec[],
    loadoutJson?: string
  ): number;
  setInputAndStep(heroId: number, input: FrameInput): void;
  pushRaidAction(
    actorId: number,
    op: number,
    place: number,
    index: number,
    slot: number,
    seam: number,
    count?: number
  ): void;
  teleportActor?(actorId: number, x: number, z: number): void;
  getTick(): number;
  getChecksumHex(): string;
  getActors(): ActorSnapshot[];
  getProjectiles(): ProjectileSnapshot[];
  getHazards(): HazardSnapshot[];
  getNovaCircles(): NovaCircle[];
  getGadgets?(): GadgetSnapshot[];
  getEvents(): SimEvent[];
  getDebugShapes(): DebugShape[];
  getActorHitboxes(actorId: number): DebugShape[];
  lineClear(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r?: number): boolean;
  sightClearWithGadgets?(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r?: number): boolean;
  isActorRevealedByFlare?(actorId: number, observerTeam?: number): boolean;
  signalSight?(viewer: number, target: number): boolean;
  /** SPEC-0003 AC-11. Query the same refusal checks as the next raid action. */
  canStartDownAction?(actor: number, target: number, op: number): boolean;
  useUtilitySlot?(heroId: number, beltSlotIndex: number, throwDistCm?: number): void;
  reliquary(heroId: number): ReliquaryInfo | null;
  getSeams(): SeamInfo[];
  getChestInfo(heroId: number, chestIdx: number): ChestContainerInfo;
  getBodies(heroId: number): BodyContainerInfo[];
  getPiles(): FloorPileInfo[];
  getRaidStatus(heroId: number): RaidStatusInfo;
  getPlayers(): PlayerRosterEntry[];
  getHeroInventory(heroId: number): HeroInventoryInfo;
  getCooldowns(actorId: number): { q: number; w: number; e: number; r: number; tonic: number; utility?: number };
  getRaidOutcome(heroId: number): 'playing' | 'extracted' | 'fallen';
  getMoveName(moveId: number): string;
  getKindName(kindId: number): string;
  runReplayScript(scriptJson: string): {
    tick: number; checksum: string; ok: boolean; error: string;
    actors?: Array<{ hp: number; maxHp: number; damageDealt: number }>;
    rewards?: Array<{ slot: number; earnedXp: number; keptXp: number }>;
  };
  // Epic 4C: Netcode WASM hooks (ClientSession, EventLedger, Lobby/Account codecs)
  netSetTimeUs?(nowUs: number): void;
  netOnConnected?(peerId: number): void;
  netOnDisconnected?(peerId: number): void;
  netOnPacket?(peerId: number, channel: number, bytes: Uint8Array): void;
  netSetRttMs?(peerId: number, rttMs: number): void;
  netPopOutbound?(): NetOutboundFrame | null;
  netEncodeHello?(name: string, joinCode: string): Uint8Array;
  netEncodeLobbyRequest?(req: Record<string, unknown>): Uint8Array;
  netDecodeLobbyMessage?(bytes: Uint8Array): Record<string, unknown>;
  netRaidJoin?(host: string, port: number, ticket: string): number;
  netRaidLoaded?(): boolean;
  netRaidQuit?(): boolean;
  netRaidClose?(): void;
  netRaidAdvance?(
    input: FrameInput,
    raidAction?: { op: number; place: number; index: number; slot: number; seam: number; count: number } | null
  ): number;
  netRaidStatus?(): NetRaidStatus;
  /** Marks a map spot (metres) for the squad; the raid host relays it to teammates only. */
  netRaidTeamPing?(x: number, z: number): boolean;
  /** Teammates' pings since the last call, oldest first. */
  netRaidTakeTeamPings?(): NetTeamPing[];
  /** Test-only scenario ABI (scenarioAbi.ts, docs/testing/feel-harness.md); null on a binary without it. */
  scenarioAbi?(): import('./scenarioAbi').ScenarioAbi | null;
}

/** SPEC-0034. Public cache state and the requesting player's key flag. */
export interface ReliquaryInfo {
  chest: number;
  place: number;
  x: number;
  z: number;
  bossDefeated: number;
  hasKey: number;
  done: number;
  channeller: number;
  progressTicks: number;
  durationTicks: number;
  pauseTicks: number;
  markerTicks: number;
  tollTick: number;
  reach: number;
}
