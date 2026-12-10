// Frozen Phase 1 Shared Contract across combat_core, netcode, wasm, web, and deploy.
// Aligned 100% with docs/gdd.md v1.1 and docs/phase1-contract.md.
// DO NOT modify in individual Epic worktrees; edits require cross-stack contract sync.
#pragma once

#include <cstdint>
#include <string_view>

namespace combat::phase1 {

// ---------------------------------------------------------------------------
// 1. Canonical Classes (class_id)

enum CanonicalClassId : int32_t {
	CLASS_SWORD = 0,
	CLASS_ARCHER = 1,
	CLASS_WIZARD = 2,
	CANONICAL_CLASS_COUNT = 3
};

inline constexpr const char *kCanonicalClassIds[CANONICAL_CLASS_COUNT] = {
	"sword",
	"archer",
	"wizard",
};

constexpr std::string_view canonical_class_name(int32_t id) {
	return (id >= 0 && id < CANONICAL_CLASS_COUNT) ? std::string_view(kCanonicalClassIds[id]) : std::string_view();
}

constexpr int32_t canonical_class_from_name(std::string_view name) {
	for (int32_t i = 0; i < CANONICAL_CLASS_COUNT; ++i) {
		if (name == kCanonicalClassIds[i]) {
			return i;
		}
	}
	return -1;
}

// ---------------------------------------------------------------------------
// 2. Canonical Worn Loadout Slots (WornSlot / slot_index 0..8)

enum CanonicalWornSlot : int32_t {
	SLOT_NONE = -1,
	SLOT_WEAPON = 0,
	SLOT_HEAD = 1,
	SLOT_BODY = 2,
	SLOT_HANDS = 3,
	SLOT_FEET = 4,
	SLOT_UTILITY_1 = 5,
	SLOT_UTILITY_2 = 6,
	SLOT_UTILITY_3 = 7,
	SLOT_UTILITY_4 = 8,
	CANONICAL_WORN_SLOT_COUNT = 9
};

inline constexpr int32_t kCanonicalWornSlots = CANONICAL_WORN_SLOT_COUNT;
inline constexpr int32_t kCanonicalArmorSlotCount = 4;
inline constexpr int32_t kCanonicalUtilitySlotCount = 4;

inline constexpr const char *kCanonicalWornSlotNames[kCanonicalWornSlots] = {
	"weapon",
	"head",
	"body",
	"hands",
	"feet",
	"utility_1",
	"utility_2",
	"utility_3",
	"utility_4",
};

constexpr std::string_view canonical_worn_slot_name(int32_t slot) {
	return (slot >= 0 && slot < kCanonicalWornSlots) ? std::string_view(kCanonicalWornSlotNames[slot])
													 : std::string_view();
}

constexpr int32_t canonical_worn_slot_from_name(std::string_view name) {
	for (int32_t i = 0; i < kCanonicalWornSlots; ++i) {
		if (name == kCanonicalWornSlotNames[i]) {
			return i;
		}
	}
	return SLOT_NONE;
}

constexpr bool is_armor_slot(int32_t slot) {
	return slot >= SLOT_HEAD && slot <= SLOT_FEET;
}

constexpr bool is_utility_slot(int32_t slot) {
	return slot >= SLOT_UTILITY_1 && slot <= SLOT_UTILITY_4;
}

// Weapons and armor are strictly prohibited from Safe Pocket.
constexpr bool is_safe_pocket_allowed(bool is_weapon, bool is_armor) {
	return !is_weapon && !is_armor;
}

// ---------------------------------------------------------------------------
// 3. Five Rarity Tiers (rarity 1..5 in DB/JSON; RARITY_COMMON..RARITY_MYTHIC)

enum CanonicalRarity : int32_t {
	RARITY_COMMON = 1,
	RARITY_UNCOMMON = 2,
	RARITY_MAGIC = 3,
	RARITY_RARE = 4,
	RARITY_MYTHIC = 5
};

inline constexpr int32_t kRarityMin = RARITY_COMMON;
inline constexpr int32_t kRarityMax = RARITY_MYTHIC;
inline constexpr int32_t kRarityCount = 5;

inline constexpr const char *kRarityNames[kRarityCount] = {
	"common",
	"uncommon",
	"magic",
	"rare",
	"mythic",
};

constexpr bool is_valid_rarity(int32_t rarity) {
	return rarity >= kRarityMin && rarity <= kRarityMax;
}

constexpr std::string_view rarity_name(int32_t rarity) {
	return is_valid_rarity(rarity) ? std::string_view(kRarityNames[rarity - 1]) : std::string_view();
}

constexpr int32_t rarity_from_name(std::string_view name) {
	for (int32_t i = 0; i < kRarityCount; ++i) {
		if (name == kRarityNames[i]) {
			return i + 1;
		}
	}
	return 0;
}

constexpr int32_t rarity_base_permille(int32_t rarity) {
	switch (rarity) {
		case RARITY_COMMON:   return 1000;
		case RARITY_UNCOMMON: return 1060;
		case RARITY_MAGIC:    return 1130;
		case RARITY_RARE:     return 1210;
		case RARITY_MYTHIC:   return 1280;
		default:              return 1000;
	}
}

constexpr int32_t rarity_perk_slots(int32_t rarity) {
	switch (rarity) {
		case RARITY_COMMON:   return 0;
		case RARITY_UNCOMMON: return 1;
		case RARITY_MAGIC:    return 2;
		case RARITY_RARE:     return 3;
		case RARITY_MYTHIC:   return 3;
		default:              return 0;
	}
}

constexpr bool rarity_has_mythic_passive(int32_t rarity) {
	return rarity == RARITY_MYTHIC;
}

// ---------------------------------------------------------------------------
// 4. Deterministic Core Perks (perks int[], IDs 1..10)

enum CorePerkId : int32_t {
	PERK_NONE = 0,
	PERK_MAX_HEALTH = 1,
	PERK_ARMOR_RATING = 2,
	PERK_MOVE_SPEED = 3,
	PERK_STAMINA_MAX = 4,
	PERK_STAMINA_REGEN = 5,
	PERK_SKILL_COOLDOWN_PCT = 6,
	PERK_LIGHT_ATTACK_DAMAGE_PCT = 7,
	PERK_HEAVY_ATTACK_DAMAGE_PCT = 8,
	PERK_LIFE_ON_KILL = 9,
	PERK_MOVE_SPEED_AFTER_DODGE = 10
};

inline constexpr int32_t kCorePerkCount = 10;
inline constexpr int32_t kMaxPerksPerItem = 3;

// Strict per-character stacking caps for mobility perks so ranged kiting never invalidates no-block melee.
inline constexpr int32_t kMaxMoveSpeedPerkPermille = 80;
inline constexpr int32_t kMaxPostDodgeSpeedPermille = 120;
inline constexpr int32_t kMaxPostDodgeSpeedTicks = 90;

inline constexpr const char *kCorePerkKeys[kCorePerkCount] = {
	"max_health",
	"armor_rating",
	"move_speed",
	"stamina_max",
	"stamina_regen",
	"skill_cooldown_pct",
	"light_attack_damage_pct",
	"heavy_attack_damage_pct",
	"life_on_kill",
	"move_speed_after_dodge",
};

constexpr bool is_valid_core_perk(int32_t id) {
	return id >= PERK_MAX_HEALTH && id <= PERK_MOVE_SPEED_AFTER_DODGE;
}

constexpr std::string_view core_perk_key(int32_t id) {
	return is_valid_core_perk(id) ? std::string_view(kCorePerkKeys[id - 1]) : std::string_view();
}

constexpr int32_t core_perk_from_key(std::string_view key) {
	for (int32_t i = 0; i < kCorePerkCount; ++i) {
		if (key == kCorePerkKeys[i]) {
			return i + 1;
		}
	}
	return PERK_NONE;
}

constexpr bool is_mobility_perk(int32_t id) {
	return id == PERK_MOVE_SPEED || id == PERK_MOVE_SPEED_AFTER_DODGE;
}

// ---------------------------------------------------------------------------
// 5. Launch Mythic Signature Passives (mythic_passive_id int nullable, IDs 1..3)

enum MythicPassiveId : int32_t {
	MYTHIC_NONE = 0,
	MYTHIC_SPELLBLADE = 1,
	MYTHIC_PHANTOM_STEP = 2,
	MYTHIC_RIFT_EXECUTIONER = 3
};

inline constexpr int32_t kMythicPassiveCount = 3;

inline constexpr const char *kMythicPassiveNames[kMythicPassiveCount] = {
	"spellblade",
	"phantom_step",
	"rift_executioner",
};

constexpr bool is_valid_mythic_passive(int32_t id) {
	return id >= MYTHIC_SPELLBLADE && id <= MYTHIC_RIFT_EXECUTIONER;
}

constexpr std::string_view mythic_passive_name(int32_t id) {
	return is_valid_mythic_passive(id) ? std::string_view(kMythicPassiveNames[id - 1]) : std::string_view();
}

constexpr int32_t mythic_passive_from_name(std::string_view name) {
	for (int32_t i = 0; i < kMythicPassiveCount; ++i) {
		if (name == kMythicPassiveNames[i]) {
			return i + 1;
		}
	}
	return MYTHIC_NONE;
}

// ---------------------------------------------------------------------------
// 6. Death-Only Durability Lives & Safe Pocket / Extracted Rules

inline constexpr int32_t kMinDurabilityLives = 3;
inline constexpr int32_t kMaxDurabilityLives = 4;
inline constexpr int32_t kDeathLifeLoss = 1;
inline constexpr int32_t kExtractLifeLoss = 0;
inline constexpr int32_t kShatterLives = 0;

inline constexpr int32_t kMinSafePocketSlots = 1;
inline constexpr int32_t kMaxSafePocketSlots = 3;

// ---------------------------------------------------------------------------
// 7. Item Locations (inventory_items.location)

inline constexpr int32_t kItemLocationCount = 7;

inline constexpr const char *kItemLocations[kItemLocationCount] = {
	"stash",
	"market",
	"mailbox",
	"class_worn",
	"class_bag",
	"safe_pocket",
	"escrow",
};

constexpr bool is_valid_item_location(std::string_view loc) {
	for (int32_t i = 0; i < kItemLocationCount; ++i) {
		if (loc == kItemLocations[i]) {
			return true;
		}
	}
	return false;
}

// ---------------------------------------------------------------------------
// 8. Macro Raid Sizing & Queues (GDD v1.1 §§7.1, 10.1)

inline constexpr int32_t kEngineMaxPlayers = 32;
inline constexpr int32_t kSolosPlayers = 12;
inline constexpr int32_t kTriosSquadSize = 3;
inline constexpr int32_t kTriosMinSquads = 4;
inline constexpr int32_t kTriosMaxSquads = 5;
inline constexpr int32_t kRaidMinDurationS = 720;
inline constexpr int32_t kRaidMaxDurationS = 900;

} // namespace combat::phase1
