// Frozen Phase 1 Shared Contract TypeScript mirror.
// Must remain 100% identical to combat_core/include/combat/phase1_contract.h and deploy/phase1-contract.mjs.

export const CANONICAL_CLASS_IDS = ['sword', 'archer', 'wizard'] as const;
export type CanonicalClassId = (typeof CANONICAL_CLASS_IDS)[number];

export const CANONICAL_CLASS_LABELS: Record<CanonicalClassId, string> = {
  sword: 'Swordmaster',
  archer: 'Ranger',
  wizard: 'Mage',
};

export const CANONICAL_WORN_SLOT_NAMES = [
  'weapon',
  'head',
  'body',
  'hands',
  'feet',
  'utility_1',
  'utility_2',
  'utility_3',
  'utility_4',
] as const;
export type CanonicalWornSlotName = (typeof CANONICAL_WORN_SLOT_NAMES)[number];

export const CANONICAL_WORN_SLOT = {
  NONE: -1,
  WEAPON: 0,
  HEAD: 1,
  BODY: 2,
  HANDS: 3,
  FEET: 4,
  UTILITY_1: 5,
  UTILITY_2: 6,
  UTILITY_3: 7,
  UTILITY_4: 8,
  COUNT: 9,
} as const;

export const CANONICAL_RARITY = {
  COMMON: 1,
  UNCOMMON: 2,
  MAGIC: 3,
  RARE: 4,
  MYTHIC: 5,
} as const;
export type CanonicalRarityId = 1 | 2 | 3 | 4 | 5;

export const RARITY_NAMES = ['common', 'uncommon', 'magic', 'rare', 'mythic'] as const;
export type CanonicalRarityName = (typeof RARITY_NAMES)[number];

export const RARITY_TIERS: Record<
  CanonicalRarityId,
  {
    id: CanonicalRarityId;
    name: CanonicalRarityName;
    label: string;
    basePermille: number;
    perkSlots: number;
    hasMythicPassive: boolean;
    colorHex: string;
  }
> = {
  1: { id: 1, name: 'common', label: 'Common', basePermille: 1000, perkSlots: 0, hasMythicPassive: false, colorHex: '#9aa3b2' },
  2: { id: 2, name: 'uncommon', label: 'Uncommon', basePermille: 1060, perkSlots: 1, hasMythicPassive: false, colorHex: '#4ec28c' },
  3: { id: 3, name: 'magic', label: 'Magic', basePermille: 1130, perkSlots: 2, hasMythicPassive: false, colorHex: '#5ca4ff' },
  4: { id: 4, name: 'rare', label: 'Rare', basePermille: 1210, perkSlots: 3, hasMythicPassive: false, colorHex: '#b474ff' },
  5: { id: 5, name: 'mythic', label: 'Mythic', basePermille: 1280, perkSlots: 3, hasMythicPassive: true, colorHex: '#f5b642' },
};

export const CORE_PERK_ID = {
  NONE: 0,
  MAX_HEALTH: 1,
  ARMOR_RATING: 2,
  MOVE_SPEED: 3,
  STAMINA_MAX: 4,
  STAMINA_REGEN: 5,
  SKILL_COOLDOWN_PCT: 6,
  LIGHT_ATTACK_DAMAGE_PCT: 7,
  HEAVY_ATTACK_DAMAGE_PCT: 8,
  LIFE_ON_KILL: 9,
  MOVE_SPEED_AFTER_DODGE: 10,
} as const;
export type CorePerkIdValue = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export const CORE_PERK_COUNT = 10;
export const MAX_PERKS_PER_ITEM = 3;
export const MAX_MOVE_SPEED_PERK_PERMILLE = 80;
export const MAX_POST_DODGE_SPEED_PERMILLE = 120;
export const MAX_POST_DODGE_SPEED_TICKS = 90;

export const CORE_PERKS: Record<
  CorePerkIdValue,
  { id: CorePerkIdValue; key: string; label: string; mobilityCapped: boolean }
> = {
  1: { id: 1, key: 'max_health', label: '+Max Health', mobilityCapped: false },
  2: { id: 2, key: 'armor_rating', label: '+Armor Rating', mobilityCapped: false },
  3: { id: 3, key: 'move_speed', label: '+Move Speed', mobilityCapped: true },
  4: { id: 4, key: 'stamina_max', label: '+Stamina Max', mobilityCapped: false },
  5: { id: 5, key: 'stamina_regen', label: '+Stamina Regen', mobilityCapped: false },
  6: { id: 6, key: 'skill_cooldown_pct', label: '-Skill Cooldown %', mobilityCapped: false },
  7: { id: 7, key: 'light_attack_damage_pct', label: '+Light Attack Damage %', mobilityCapped: false },
  8: { id: 8, key: 'heavy_attack_damage_pct', label: '+Heavy Attack Damage %', mobilityCapped: false },
  9: { id: 9, key: 'life_on_kill', label: '+Life on Kill', mobilityCapped: false },
  10: { id: 10, key: 'move_speed_after_dodge', label: '+Move Speed after Dodge', mobilityCapped: true },
};

export const MYTHIC_PASSIVE_ID = {
  NONE: 0,
  SPELLBLADE: 1,
  PHANTOM_STEP: 2,
  RIFT_EXECUTIONER: 3,
} as const;
export type MythicPassiveIdValue = 1 | 2 | 3;

export const MYTHIC_PASSIVES: Record<
  MythicPassiveIdValue,
  { id: MythicPassiveIdValue; key: string; label: string }
> = {
  1: { id: 1, key: 'spellblade', label: 'Spellblade' },
  2: { id: 2, key: 'phantom_step', label: 'Phantom Step' },
  3: { id: 3, key: 'rift_executioner', label: 'Rift Executioner' },
};

export const DURABILITY_RULES = {
  MIN_LIVES: 3,
  MAX_LIVES: 4,
  DEATH_LIFE_LOSS: 1,
  EXTRACT_LIFE_LOSS: 0,
  SHATTER_LIVES: 0,
} as const;

export const SAFE_POCKET_LIMITS = {
  MIN_SLOTS: 1,
  MAX_SLOTS: 3,
} as const;

export const ITEM_LOCATIONS = [
  'stash',
  'market',
  'mailbox',
  'class_worn',
  'class_bag',
  'safe_pocket',
  'escrow',
] as const;
export type InventoryItemLocation = (typeof ITEM_LOCATIONS)[number];

export const MACRO_RAID_LIMITS = {
  ENGINE_MAX_PLAYERS: 32,
  SOLOS_PLAYERS: 12,
  TRIOS_SQUAD_SIZE: 3,
  TRIOS_MIN_SQUADS: 4,
  TRIOS_MAX_SQUADS: 5,
  MIN_DURATION_S: 720,
  MAX_DURATION_S: 900,
} as const;

export function isValidClassId(value: string): value is CanonicalClassId {
  return (CANONICAL_CLASS_IDS as readonly string[]).includes(value);
}

export function isValidWornSlotIndex(slotIndex: number): boolean {
  return Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < CANONICAL_WORN_SLOT.COUNT;
}

export function isArmorSlotIndex(slotIndex: number): boolean {
  return slotIndex >= CANONICAL_WORN_SLOT.HEAD && slotIndex <= CANONICAL_WORN_SLOT.FEET;
}

export function isUtilitySlotIndex(slotIndex: number): boolean {
  return slotIndex >= CANONICAL_WORN_SLOT.UTILITY_1 && slotIndex <= CANONICAL_WORN_SLOT.UTILITY_4;
}

export function isSafePocketAllowedKind(kind: string): boolean {
  const k = kind.trim().toLowerCase();
  return k !== 'weapon' && k !== 'armour' && k !== 'armor' && k !== 'shield';
}

export function isValidItemLocation(location: string): location is InventoryItemLocation {
  return (ITEM_LOCATIONS as readonly string[]).includes(location);
}

export function canListItemOnMarket(params: {
  extracted: boolean;
  verifiedRaider: boolean;
  marketable?: boolean;
  location?: InventoryItemLocation;
}): { ok: boolean; reason?: string } {
  if (!params.verifiedRaider) {
    return { ok: false, reason: 'Verified Raider status required to list on Player Market.' };
  }
  if (!params.extracted) {
    return { ok: false, reason: 'Only Extracted (Found-in-Raid) items can be listed on Player Market.' };
  }
  if (params.marketable === false) {
    return { ok: false, reason: 'This item cannot be listed on the Player Market.' };
  }
  if (params.location && params.location !== 'stash' && params.location !== 'class_bag') {
    return { ok: false, reason: 'Item must be in Shared Vault or bag to list.' };
  }
  return { ok: true };
}

export function applyDeathDurabilityLife(params: {
  livesRemaining: number;
  survived: boolean;
}): { livesRemaining: number; shattered: boolean } {
  if (params.survived) {
    return { livesRemaining: Math.max(0, Math.trunc(params.livesRemaining)), shattered: false };
  }
  const next = Math.max(0, Math.trunc(params.livesRemaining) - DURABILITY_RULES.DEATH_LIFE_LOSS);
  return {
    livesRemaining: next,
    shattered: next <= DURABILITY_RULES.SHATTER_LIVES,
  };
}

export function resolveSharedItemExtractedFlag(params: {
  extractedAlive: boolean;
  savedInSafePocketOnDeath: boolean;
  broughtFromVaultAndDroppedToSquadmate: boolean;
  foundInSameRaidAndSharedWithSquadmate: boolean;
}): boolean {
  if (params.savedInSafePocketOnDeath) return false;
  if (params.broughtFromVaultAndDroppedToSquadmate) return false;
  if (!params.extractedAlive) return false;
  return params.foundInSameRaidAndSharedWithSquadmate || true;
}

export interface ContractItemRecord {
  uid: string | number;
  location: InventoryItemLocation;
  classId: CanonicalClassId | null;
  slotIndex: number;
  defId: string;
}

/**
 * On hero switch, `class_worn` (0..4) + `utility_1..4` (5..8) stay on the class;
 * `class_bag` items deposit into `'stash'`.
 */
export function applyHeroSwitchBackpackDeposit<T extends ContractItemRecord>(
  items: readonly T[],
  fromClassId: CanonicalClassId,
  firstFreeStashSlotStart = 0
): T[] {
  const occupiedStash = new Set<number>();
  for (const item of items) {
    if (item.location === 'stash') occupiedStash.add(item.slotIndex);
  }
  let nextSlot = Math.max(0, firstFreeStashSlotStart);
  const allocSlot = (): number => {
    while (occupiedStash.has(nextSlot)) nextSlot++;
    occupiedStash.add(nextSlot);
    return nextSlot++;
  };

  return items.map((item) => {
    if (item.location === 'class_bag' && item.classId === fromClassId) {
      return {
        ...item,
        location: 'stash',
        classId: null,
        slotIndex: allocSlot(),
      };
    }
    return { ...item };
  });
}
