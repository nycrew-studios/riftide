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

