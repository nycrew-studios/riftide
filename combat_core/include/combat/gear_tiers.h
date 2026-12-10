// Gear tiers and the armor rating (#1335, docs/areas/stats-and-weight.md): items.json's `gear_tiers` budget, each
// item's tier and armor class, and the rule that turns worn armor into the damage a hit deals. Armor is one additive
// rating: the worn pieces' items.json stats.armor (hundredths of a point: 480 = 4.80) add up, and health damage =
// incoming / (1 + rating / 100), carried as ActorState::armour_permille (armour_permille_of) so the hit code keeps its
// one multiply. A weapon's stats.damage is its per mille over a free starter's 1000. Load refuses an item above its
// tier's cap (load_gear_tiers).
#pragma once

#include "combat/types.h"
#include "combat/weight.h"

#include <cstdint>
#include <string>

namespace combat {

struct RaidData;
struct MoveDef;
struct ItemsDef;
struct ItemRef;
struct ActorKindDef;

// #1336: what a damaging move's power comes from (its poses/moves "scales_with"), and what a weapon powers (items.json
// "powers"). A hit takes its attacker's gear power only when the two match; a monster's moves are none.
enum PowerTag : int32_t {
	POWER_NONE = 0,
	POWER_MELEE,  // sword moves
	POWER_ARROW,  // bow moves
	POWER_ARCANE, // staff and spell moves: the Swordmaster's spells too, so a sword never powers them
	POWER_COUNT
};

// A power tag's name (none, melee, arrow, arcane; "" past the list) and the tag a name is (-1: none of them).
const char *power_tag_name(int tag);
int power_tag_from_name(const std::string &name);
// A move file's "scales_with" (#1336) into m.scales_with: "none" when absent; false with err on another name.
bool parse_scales_with(const std::string &name, MoveDef &m, std::string &err);

constexpr int kGearTiers = 5; // T1 Fieldwork to T5 Belfry relic

// An armour piece's construction: Phase 1 unifies armor across universal 4-slot equip (head, body, hands, feet),
// while retaining enum aliases so serialized metadata parses smoothly.
enum ArmorClass : int32_t {
	ARMOR_CLASS_NONE = -1,
	ARMOR_UNIVERSAL = 0,
	ARMOR_LIGHT = ARMOR_UNIVERSAL,
	ARMOR_MEDIUM = ARMOR_UNIVERSAL,
	ARMOR_HEAVY = ARMOR_UNIVERSAL,
	ARMOR_CLASS_COUNT = 1
};

// An armor class's name in items.json (light, medium, heavy; "" past the list) and the class a name is (-1: none).
const char *armor_class_name(int armor_class);
int armor_class_from_name(const std::string &name);

// The damage per mille a worn armor rating (hundredths of a point, 0 or more) lets through: 1000 x 10000 / (10000 +
// rating), rounded down. 0 lets 1000 through; the full T3 heavy kit's 1200 lets 892.
int32_t armour_permille_of(int64_t rating);

// items.json's `gear_tiers` block and every item's `tier` and `armor_class` (the last steps of build_raid_data): reads
// them into data.items (ItemDef::tier, ItemDef::armor_class) and refuses, with err, a missing or bad block, a tier
// outside 0-5, an armor class on a piece that takes none or none on one that must, and any item above its tier's
// cap: a weapon's damage over 1000 + weapon_bonus_permille[tier], an armour piece's armor over its slot's and class's
// share of heavy_armor[tier], as items.json authors it (a tuning override may pass a cap). Tier 0 (none) caps at a
// free starter's: damage 1000, armor 0. Nothing before items.json.
bool load_gear_tiers(RaidData &data, std::string &err);

// #1340: the numbers of a kit, the one calculation behind raid_stats, the live pools and the menu's loadout preview.
// The armor rating of `worn` (kWornSlots slots): every worn armour piece's, added up.
int64_t worn_armor_rating(const ItemsDef &items, const ItemRef *worn);
// Accessory stat k (0 health permille, 1 max stamina, 2 stamina regen centi, 3 mana permille, 4 mana regen permille)
// over `worn`'s necklace and rings.
int32_t worn_accessory_sum(const ItemsDef &items, const ItemRef *worn, int k);
// A kind's pools under accessory sums: max stamina, its regen a second (before bulk), max mana and its regen, each
// exactly the kind's when its sum is 0.
Real stamina_max_with(const ActorKindDef &kd, int32_t max_stamina);
Real stamina_regen_with(const ActorKindDef &kd, int32_t regen_centi);
Real mana_max_with(const ActorKindDef &kd, int32_t mana_permille);
Real mana_regen_with(const ActorKindDef &kd, int32_t regen_permille);

// What a kit makes of a kind (#1340): the weapon in hand's power and what it powers, the armor rating and the damage
// per mille it lets through, max health (the kind's base and the accessories'), the pools, the shield in hand's guard,
// carry (weight.h) and the ordinary speeds under it.
struct KitStats {
	int32_t damage_permille = 1000;
	int32_t powers = 0; // a PowerTag
	int64_t armor = 0;  // hundredths of a point
	int32_t armour_permille = 1000;
	int32_t max_hp = 0;
	Real stamina_max = 0;
	Real stamina_regen_per_s = 0; // after bulk
	Real mana_max = 0;
	Real mana_regen_per_s = 0;
	int32_t guard_permille = 0;
	CarryStats carry;
	Real walk_mps = 0;
	Real run_mps = 0;
	Real sprint_mps = 0;
	// Phase 1 Epic 12 stats
	int32_t rarity_damage_permille = 1000;
	int32_t rarity_armor_permille = 1000;
	int32_t move_speed_permille = 1000;
	int32_t mythic_mask = 0;
};
KitStats kit_stats(const RaidData &data, const ActorKindDef &kd, const ItemRef *worn, const ItemRef *bag);

} // namespace combat
