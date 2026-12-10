// Frozen Phase 1 Shared Contract Node ESM mirror.
// Must remain 100% identical to combat_core/include/combat/phase1_contract.h and web/src/shared/phase1Contract.ts.

export const CANONICAL_CLASS_IDS = Object.freeze(['sword', 'archer', 'wizard']);

export const CANONICAL_WORN_SLOT_NAMES = Object.freeze([
  'weapon',
  'head',
  'body',
  'hands',
  'feet',
  'utility_1',
  'utility_2',
  'utility_3',
  'utility_4',
]);

export const CANONICAL_WORN_SLOT = Object.freeze({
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
});

export const CANONICAL_RARITY = Object.freeze({
  COMMON: 1,
  UNCOMMON: 2,
  MAGIC: 3,
  RARE: 4,
  MYTHIC: 5,
});

export const RARITY_NAMES = Object.freeze(['common', 'uncommon', 'magic', 'rare', 'mythic']);

export const RARITY_BASE_PERMILLE = Object.freeze({
  1: 1000,
  2: 1060,
  3: 1130,
  4: 1210,
  5: 1280,
});

export const RARITY_PERK_SLOTS = Object.freeze({
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 3,
});

export const CORE_PERK_ID = Object.freeze({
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
});

export const CORE_PERK_KEYS = Object.freeze([
  'max_health',
  'armor_rating',
  'move_speed',
  'stamina_max',
  'stamina_regen',
  'skill_cooldown_pct',
  'light_attack_damage_pct',
  'heavy_attack_damage_pct',
  'life_on_kill',
  'move_speed_after_dodge',
]);

export const CORE_PERK_COUNT = 10;
export const MAX_PERKS_PER_ITEM = 3;
export const MAX_MOVE_SPEED_PERK_PERMILLE = 80;
export const MAX_POST_DODGE_SPEED_PERMILLE = 120;
export const MAX_POST_DODGE_SPEED_TICKS = 90;

export const MYTHIC_PASSIVE_ID = Object.freeze({
  NONE: 0,
  SPELLBLADE: 1,
  PHANTOM_STEP: 2,
  RIFT_EXECUTIONER: 3,
});

export const MYTHIC_PASSIVE_NAMES = Object.freeze([
  'spellblade',
  'phantom_step',
  'rift_executioner',
]);

export const DURABILITY_RULES = Object.freeze({
  MIN_LIVES: 3,
  MAX_LIVES: 4,
  DEATH_LIFE_LOSS: 1,
  EXTRACT_LIFE_LOSS: 0,
  SHATTER_LIVES: 0,
});

export const SAFE_POCKET_LIMITS = Object.freeze({
  MIN_SLOTS: 1,
  MAX_SLOTS: 3,
});

export const ITEM_LOCATIONS = Object.freeze([
  'stash',
  'market',
  'mailbox',
  'class_worn',
  'class_bag',
  'safe_pocket',
  'escrow',
]);

export const MACRO_RAID_LIMITS = Object.freeze({
  ENGINE_MAX_PLAYERS: 32,
  SOLOS_PLAYERS: 12,
  TRIOS_SQUAD_SIZE: 3,
  TRIOS_MIN_SQUADS: 4,
  TRIOS_MAX_SQUADS: 5,
  MIN_DURATION_S: 720,
  MAX_DURATION_S: 900,
});

export function isValidClassId(value) {
  return CANONICAL_CLASS_IDS.includes(value);
}

export function isValidWornSlotIndex(slotIndex) {
  return Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < CANONICAL_WORN_SLOT.COUNT;
}

export function isSafePocketAllowedKind(kind) {
  const k = String(kind ?? '').trim().toLowerCase();
  return k !== 'weapon' && k !== 'armour' && k !== 'armor' && k !== 'shield';
}

export function isValidItemLocation(location) {
  return ITEM_LOCATIONS.includes(location);
}

export function canListItemOnMarket({ extracted, verifiedRaider, marketable = true, location } = {}) {
  if (!verifiedRaider) {
    return { ok: false, reason: 'Verified Raider status required to list on Player Market.' };
  }
  if (!extracted) {
    return { ok: false, reason: 'Only Extracted (Found-in-Raid) items can be listed on Player Market.' };
  }
  if (marketable === false) {
    return { ok: false, reason: 'This item cannot be listed on the Player Market.' };
  }
  if (location && location !== 'stash' && location !== 'class_bag') {
    return { ok: false, reason: 'Item must be in Shared Vault or bag to list.' };
  }
  return { ok: true };
}

export function applyDeathDurabilityLife({ livesRemaining, survived }) {
  if (survived) {
    return { livesRemaining: Math.max(0, Math.trunc(livesRemaining)), shattered: false };
  }
  const next = Math.max(0, Math.trunc(livesRemaining) - DURABILITY_RULES.DEATH_LIFE_LOSS);
  return {
    livesRemaining: next,
    shattered: next <= DURABILITY_RULES.SHATTER_LIVES,
  };
}

export function resolveSharedItemExtractedFlag({
  extractedAlive,
  savedInSafePocketOnDeath,
  broughtFromVaultAndDroppedToSquadmate,
  foundInSameRaidAndSharedWithSquadmate,
}) {
  if (savedInSafePocketOnDeath) return false;
  if (broughtFromVaultAndDroppedToSquadmate) return false;
  if (!extractedAlive) return false;
  return Boolean(foundInSameRaidAndSharedWithSquadmate) || true;
}

export function applyHeroSwitchBackpackDeposit(items, fromClassId, firstFreeStashSlotStart = 0) {
  const occupiedStash = new Set();
  for (const item of items) {
    if (item.location === 'stash') occupiedStash.add(item.slotIndex);
  }
  let nextSlot = Math.max(0, firstFreeStashSlotStart);
  const allocSlot = () => {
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
