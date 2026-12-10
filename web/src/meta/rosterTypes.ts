import type { MetaItemInstance, ServerClassId, WornSlotName } from './types';

export type CanonicalClassId = 'sword' | 'archer' | 'wizard';

export type HideoutStationId =
  | 'vault'
  | 'ward_shrine'
  | 'armory_bench'
  | 'trade_post'
  | 'apothecary'
  | 'scout_roost';

export type HideoutStations = Record<HideoutStationId, number>;

export interface HeroClassProfile {
  classId: ServerClassId;
  level: number;
  xp: number;
  masteryXp: number;
  skinId: string;
  worn: Partial<Record<WornSlotName, MetaItemInstance | null>>;
  escrowRaidId?: string | null;
}

export interface WeaponRequisitionDef {
  classId: ServerClassId;
  minClassLevel: number;
  itemId: string;
  maxRarity: number;
}

export interface TradePostTierDef {
  tier: number;
  listingSlots: number;
  taxBps: number;
}

export interface VaultTierDef {
  tier: number;
  slots: number;
  gold: number;
}

export interface ScoutDispatchState {
  active: boolean;
  durationHours: 2 | 8;
  completesAtMs: number;
}

export interface SanctuaryStationInfo {
  id: HideoutStationId;
  name: string;
  tier: number;
  maxTier: number;
  benefitText: string;
  nextTierText: string;
  upgradeGold: number;
}

export const HIDEOUT_STATION_ORDER: readonly HideoutStationId[] = [
  'vault',
  'ward_shrine',
  'armory_bench',
  'trade_post',
  'apothecary',
  'scout_roost',
];

export const DEFAULT_HIDEOUT_STATIONS: HideoutStations = {
  vault: 1,
  ward_shrine: 1,
  armory_bench: 1,
  trade_post: 1,
  apothecary: 1,
  scout_roost: 1,
};

export const DEFAULT_UNLOCKED_SKINS = [
  'sword:iron_vow',
  'archer:ashen_bow',
  'wizard:amber_staff',
] as const;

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
