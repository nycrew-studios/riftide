// Gear tiers and the armor rating (#1335, gear_tiers.h).
#include "combat/gear_tiers.h"

#include "combat/raid.h"
#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <iterator>

namespace combat {

namespace {

using nlohmann::json;

const char *const kArmorClassNames[ARMOR_CLASS_COUNT] = {"light", "medium", "heavy"};
const char *const kPowerTagNames[POWER_COUNT] = {"none", "melee", "arrow", "arcane"};

// The slots an armour piece's share of the heavy budget is split over: every other armour slot (shield, necklace,
// rings) carries no armor.
const int kSplitSlots[] = {WORN_BODY, WORN_HEAD, WORN_LEGS, WORN_HANDS, WORN_FEET, WORN_BACK};

// #1337: an accessory's stats, in ItemDef's order; the first is health, capped by hp_bonus_permille, the rest by t5_caps.
const char *const kAccessoryStats[5] = {"max_hp_permille", "max_stamina", "stamina_regen_centi", "max_mana_permille", "mana_regen_permille"};

int32_t *accessory_stat(ItemDef &it, int k) {
	int32_t *const stats[5] = {&it.max_hp_permille, &it.max_stamina, &it.stamina_regen_centi, &it.max_mana_permille,
			&it.mana_regen_permille};
	return stats[k];
}

struct GearTiers {
	int32_t weapon_bonus_permille[kGearTiers] = {};
	int32_t heavy_armor[kGearTiers] = {};
	int32_t hp_bonus_permille[kGearTiers] = {};
	int32_t guard_saving_permille[kGearTiers] = {};
	// #1337: accessories. A stat's T5 cap (kAccessoryStats order; health's is the tier's hp_bonus_permille), the tier's
	// share of it, and the necklace's and a ring's shares of a tier's budget.
	int32_t resource_scale_permille[kGearTiers] = {};
	int32_t t5_cap[5] = {};
	int32_t necklace_permille = 0;
	int32_t ring_permille = 0;
	int32_t split_permille[kWornSlots] = {}; // by worn slot; 0 for a slot without a split
	int32_t class_permille[ARMOR_CLASS_COUNT] = {};
};

bool whole(const json &v, int32_t lo, int32_t hi, int32_t &out) {
	if (!v.is_number()) {
		return false;
	}
	const double d = v.get<double>();
	if (!(d >= lo && d <= hi) || std::floor(d) != d) {
		return false;
	}
	out = static_cast<int32_t>(d);
	return true;
}

bool tier_list(const json &b, const char *key, int32_t hi, int32_t (&out)[kGearTiers], std::string &err) {
	const auto f = b.find(key);
	const std::string where = std::string("items.gear_tiers.") + key;
	if (f == b.end() || !f->is_array() || f->size() != static_cast<size_t>(kGearTiers)) {
		err = where + ": expected " + std::to_string(kGearTiers) + " integers, T1 to T5";
		return false;
	}
	for (int t = 0; t < kGearTiers; ++t) {
		if (!whole((*f)[t], 0, hi, out[t]) || (t > 0 && out[t] < out[t - 1])) {
			err = where + "[" + std::to_string(t) + "]: must be an integer in [0, " + std::to_string(hi) +
					"], never below the tier before";
			return false;
		}
	}
	return true;
}

// A stat's value in effect: the tunable's (an override) when the tunables list it, else `authored`.
int32_t in_effect(const RaidData &data, const std::string &key, int32_t authored) {
	for (const RaidTunable &t : data.tunables) {
		if (t.key == key) {
			return std::clamp(static_cast<int32_t>(t.value), 0, 100000);
		}
	}
	return authored;
}

bool parse_tiers(const json &root, GearTiers &out, std::string &err) {
	const auto b = root.find("gear_tiers");
	if (b == root.end() || !b->is_object()) {
		err = "items: missing \"gear_tiers\"";
		return false;
	}
	for (auto it = b->begin(); it != b->end(); ++it) {
		const std::string &k = it.key();
		if (k != "notes" && k != "weapon_bonus_permille" && k != "heavy_armor" && k != "hp_bonus_permille" && k != "guard_saving_permille" && k != "accessories" &&
				k != "slot_split_permille" && k != "armor_class_permille") {
			err = "items.gear_tiers: unknown key \"" + k + "\"";
			return false;
		}
	}
	if (!tier_list(*b, "weapon_bonus_permille", 1000, out.weapon_bonus_permille, err) ||
			!tier_list(*b, "heavy_armor", 100000, out.heavy_armor, err) ||
			!tier_list(*b, "hp_bonus_permille", 1000, out.hp_bonus_permille, err) ||
			!tier_list(*b, "guard_saving_permille", 1000, out.guard_saving_permille, err)) {
		return false;
	}
	const auto acc = b->find("accessories");
	if (acc == b->end() || !acc->is_object()) {
		err = "items.gear_tiers: missing \"accessories\"";
		return false;
	}
	if (!tier_list(*acc, "resource_scale_permille", 1000, out.resource_scale_permille, err)) {
		return false;
	}
	const auto caps = acc->find("t5_caps");
	const auto shares = acc->find("split_permille");
	if (caps == acc->end() || !caps->is_object() || shares == acc->end() || !shares->is_object() ||
			!shares->contains("necklace") || !shares->contains("ring") ||
			!whole((*shares)["necklace"], 0, 1000, out.necklace_permille) || !whole((*shares)["ring"], 0, 1000, out.ring_permille)) {
		err = "items.gear_tiers.accessories: expected t5_caps and split_permille {necklace, ring} in [0, 1000]";
		return false;
	}
	for (int k = 1; k < 5; ++k) {
		const auto f = caps->find(kAccessoryStats[k]);
		if (f == caps->end() || !whole(*f, 0, 100000, out.t5_cap[k])) {
			err = std::string("items.gear_tiers.accessories.t5_caps.") + kAccessoryStats[k] + ": must be an integer in [0, 100000]";
			return false;
		}
	}
	const auto split = b->find("slot_split_permille");
	if (split == b->end() || !split->is_object() || split->size() != std::size(kSplitSlots)) {
		err = "items.gear_tiers.slot_split_permille: expected body, head, legs, hands, feet and back";
		return false;
	}
	for (const int slot : kSplitSlots) {
		const auto f = split->find(worn_slot_name(slot));
		if (f == split->end() || !whole(*f, 0, 1000, out.split_permille[slot])) {
			err = std::string("items.gear_tiers.slot_split_permille.") + worn_slot_name(slot) + ": must be an integer in [0, 1000]";
			return false;
		}
	}
	const auto cls = b->find("armor_class_permille");
	if (cls == b->end() || !cls->is_object() || cls->size() != static_cast<size_t>(ARMOR_CLASS_COUNT)) {
		err = "items.gear_tiers.armor_class_permille: expected light, medium and heavy";
		return false;
	}
	for (int c = 0; c < ARMOR_CLASS_COUNT; ++c) {
		const auto f = cls->find(kArmorClassNames[c]);
		if (f == cls->end() || !whole(*f, 0, 1000, out.class_permille[c])) {
			err = std::string("items.gear_tiers.armor_class_permille.") + kArmorClassNames[c] + ": must be an integer in [0, 1000]";
			return false;
		}
	}
	return true;
}

// An armour piece's cap: heavy_armor[tier] x its slot's split x its class's share, rounded half up (0 for tier 0).
int32_t armor_cap(const GearTiers &g, const ItemDef &it) {
	if (it.tier < 1 || it.armor_class < 0 || it.slot < 0 || it.slot >= kWornSlots) {
		return 0;
	}
	const int64_t parts = int64_t{g.heavy_armor[it.tier - 1]} * g.split_permille[it.slot] * g.class_permille[it.armor_class];
	return static_cast<int32_t>((parts + 500000) / 1000000);
}

} // namespace

const char *armor_class_name(int armor_class) {
	return armor_class >= 0 && armor_class < ARMOR_CLASS_COUNT ? kArmorClassNames[armor_class] : "";
}

int armor_class_from_name(const std::string &name) {
	for (int c = 0; c < ARMOR_CLASS_COUNT; ++c) {
		if (name == kArmorClassNames[c]) {
			return c;
		}
	}
	return ARMOR_CLASS_NONE;
}

int World::guard_cost_permille(int actor) const {
	if (!valid_actor(actor) || !in_raid(state_.actors[actor])) {
		return 1000;
	}
	const ItemRef &shield = raid_.players[state_.actors[actor].player_slot].worn[WORN_SHIELD];
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	return shield.def >= 0 && shield.def < static_cast<int>(defs.size()) ? std::max(0, 1000 - defs[shield.def].guard_permille)
																		 : 1000;
}

int64_t worn_armor_rating(const ItemsDef &items, const ItemRef *worn) {
	int64_t rating = 0;
	for (int w = 0; w < kWornSlots; ++w) {
		const ItemRef &r = worn[w];
		if (worn_takes_armour(w) && r.def >= 0 && r.def < static_cast<int>(items.items.size())) {
			rating += items.items[r.def].armor;
		}
	}
	return rating;
}

int32_t worn_accessory_sum(const ItemsDef &items, const ItemRef *worn, int k) {
	int32_t sum = 0;
	for (const int slot : {WORN_NECKLACE, WORN_RING, WORN_RING_2}) {
		const ItemRef &r = worn[slot];
		if (k >= 0 && k < 5 && r.def >= 0 && r.def < static_cast<int>(items.items.size())) {
			const ItemDef &d = items.items[r.def];
			const int32_t stats[5] = {d.max_hp_permille, d.max_stamina, d.stamina_regen_centi, d.max_mana_permille,
					d.mana_regen_permille};
			sum += stats[k];
		}
	}
	return sum;
}

Real stamina_max_with(const ActorKindDef &kd, int32_t max_stamina) {
	return max_stamina != 0 ? kd.stamina_max + Real(max_stamina) : kd.stamina_max;
}

Real stamina_regen_with(const ActorKindDef &kd, int32_t regen_centi) {
	return regen_centi != 0 ? kd.stamina_regen_per_s + Real(regen_centi) * Real(0.01) : kd.stamina_regen_per_s;
}

Real mana_max_with(const ActorKindDef &kd, int32_t mana_permille) {
	return mana_permille != 0 ? kd.mana_max * (Real(1000 + mana_permille) * Real(0.001)) : kd.mana_max;
}

Real mana_regen_with(const ActorKindDef &kd, int32_t regen_permille) {
	return regen_permille != 0 ? kd.mana_regen_per_s * (Real(1000 + regen_permille) * Real(0.001)) : kd.mana_regen_per_s;
}

KitStats kit_stats(const RaidData &data, const ActorKindDef &kd, const ItemRef *worn, const ItemRef *bag) {
	const ItemsDef &items = data.items;
	const auto def = [&](const ItemRef &r) -> const ItemDef * {
		return r.def >= 0 && r.def < static_cast<int>(items.items.size()) ? &items.items[r.def] : nullptr;
	};
	KitStats k;
	if (const ItemDef *weapon = def(worn[WORN_WEAPON]); weapon != nullptr) {
		k.damage_permille = weapon->damage_permille;
		k.powers = weapon->powers;
	}
	k.armor = worn_armor_rating(items, worn);
	k.armour_permille = armour_permille_of(k.armor);
	k.max_hp = kd.max_hp + static_cast<int32_t>(int64_t{kd.max_hp} * worn_accessory_sum(items, worn, 0) / 1000);
	k.stamina_max = stamina_max_with(kd, worn_accessory_sum(items, worn, 1));
	k.carry = carry_stats(data, worn, bag);
	k.stamina_regen_per_s = stamina_regen_with(kd, worn_accessory_sum(items, worn, 2)) *
			(Real(k.carry.stamina_regen_permille) * Real(0.001));
	k.mana_max = mana_max_with(kd, worn_accessory_sum(items, worn, 3));
	k.mana_regen_per_s = mana_regen_with(kd, worn_accessory_sum(items, worn, 4));
	if (const ItemDef *shield = def(worn[WORN_SHIELD]); shield != nullptr) {
		k.guard_permille = shield->guard_permille;
	}
	k.walk_mps = kd.walk_speed * (Real(k.carry.walk_permille) * Real(0.001));
	k.run_mps = kd.run_speed * (Real(k.carry.run_permille) * Real(0.001));
	k.sprint_mps = kd.sprint_speed * (Real(k.carry.run_permille) * Real(0.001));
	return k;
}

Real World::stamina_max_of(int actor) const {
	const ActorKindDef &kd = data_.kinds[state_.actors[actor].kind];
	return valid_actor(actor) && in_raid(state_.actors[actor])
			? stamina_max_with(kd, worn_accessory_sum(raid_data_.items, raid_.players[state_.actors[actor].player_slot].worn, 1))
			: kd.stamina_max;
}

Real World::stamina_regen_of(int actor) const {
	const ActorKindDef &kd = data_.kinds[state_.actors[actor].kind];
	return valid_actor(actor) && in_raid(state_.actors[actor])
			? stamina_regen_with(kd, worn_accessory_sum(raid_data_.items, raid_.players[state_.actors[actor].player_slot].worn, 2))
			: kd.stamina_regen_per_s;
}

Real World::mana_max_of(int actor) const {
	const ActorKindDef &kd = data_.kinds[state_.actors[actor].kind];
	return valid_actor(actor) && in_raid(state_.actors[actor])
			? mana_max_with(kd, worn_accessory_sum(raid_data_.items, raid_.players[state_.actors[actor].player_slot].worn, 3))
			: kd.mana_max;
}

Real World::mana_regen_of(int actor) const {
	const ActorKindDef &kd = data_.kinds[state_.actors[actor].kind];
	return valid_actor(actor) && in_raid(state_.actors[actor])
			? mana_regen_with(kd, worn_accessory_sum(raid_data_.items, raid_.players[state_.actors[actor].player_slot].worn, 4))
			: kd.mana_regen_per_s;
}

void World::accessory_pools(int actor) {
	ActorState &s = state_.actors[actor];
	if (!valid_actor(actor) || !in_raid(s)) {
		return;
	}
	const int slot = s.player_slot;
	const int32_t permille = worn_accessory_sum(raid_data_.items, raid_.players[slot].worn, 0);
	const int32_t base = s.max_hp - raid_.hp_bonus[slot];
	const int32_t bonus = static_cast<int32_t>(int64_t{base} * permille / 1000);
	s.max_hp = base + bonus;
	raid_.hp_bonus[slot] = bonus;
	s.hp = std::min(s.hp, s.max_hp); // a smaller pool clamps; a larger one keeps the current value
	s.stamina = std::min(s.stamina, stamina_max_of(actor));
	s.mana = std::min(s.mana, mana_max_of(actor));
}

const char *power_tag_name(int tag) {
	return tag >= 0 && tag < POWER_COUNT ? kPowerTagNames[tag] : "";
}

int power_tag_from_name(const std::string &name) {
	for (int k = 0; k < POWER_COUNT; ++k) {
		if (name == kPowerTagNames[k]) {
			return k;
		}
	}
	return -1;
}

bool parse_scales_with(const std::string &name, MoveDef &m, std::string &err) {
	const int tag = power_tag_from_name(name);
	if (tag < 0) {
		err = "scales_with: expected none, melee, arrow or arcane";
		return false;
	}
	m.scales_with = tag;
	return true;
}

int World::power_permille(int actor, int move) const {
	if (!valid_actor(actor)) {
		return 1000;
	}
	const ActorState &s = state_.actors[actor];
	if (!in_raid(s)) {
		return s.damage_permille; // #591's loadouts and #589's spawns stand outside a raid
	}
	const ItemRef &weapon = raid_.players[s.player_slot].worn[WORN_WEAPON];
	const std::vector<ItemDef> &defs = raid_data_.items.items;
	const int powers = weapon.def >= 0 && weapon.def < static_cast<int>(defs.size()) ? defs[weapon.def].powers : POWER_NONE;
	const int scales = move >= 0 && move < static_cast<int>(data_.moves.size()) ? data_.moves[move].scales_with : POWER_NONE;
	return powers != POWER_NONE && powers == scales ? s.damage_permille : 1000;
}

int32_t armour_permille_of(int64_t rating) {
	return static_cast<int32_t>(int64_t{1000} * 10000 / (10000 + (rating > 0 ? rating : 0)));
}

bool load_gear_tiers(RaidData &data, std::string &err) {
	if (data.items_text.empty()) {
		return true;
	}
	const json root = json::parse(data.items_text, nullptr, false);
	GearTiers g;
	if (!parse_tiers(root, g, err)) {
		return false;
	}
	const auto list = root.find("items");
	if (list == root.end() || !list->is_array() || list->size() != data.items.items.size()) {
		err = "items: the item list changed under its tiers";
		return false;
	}
	for (size_t i = 0; i < data.items.items.size(); ++i) {
		ItemDef &it = data.items.items[i];
		const json &e = (*list)[i];
		const std::string where = "items.items." + it.id;
		it.tier = 0;
		if (const auto t = e.find("tier"); t != e.end() && !whole(*t, 0, kGearTiers, it.tier)) {
			err = where + ".tier: must be an integer in [0, " + std::to_string(kGearTiers) + "] (0: none)";
			return false;
		}
		const bool split = it.kind == ITEM_ARMOUR && it.slot >= 0 && it.slot < kWornSlots && g.split_permille[it.slot] > 0;
		const auto c = e.find("armor_class");
		it.armor_class = c != e.end() && c->is_string() ? armor_class_from_name(c->get<std::string>()) : ARMOR_CLASS_NONE;
		if (split && it.armor_class < 0) {
			err = where + ".armor_class: expected light, medium or heavy";
			return false;
		}
		if (!split && c != e.end()) {
			err = where + ".armor_class: only a body, head, legs, hands, feet or back piece has one";
			return false;
		}
		// The caps hold the data as authored in poses/: a tuning override (#623) may go past them, as a test's does.
		const json stats = e.contains("stats") && e["stats"].is_object() ? e["stats"] : json::object();
		// #1336: a weapon names what it powers; nothing else does.
		const auto pw = e.find("powers");
		it.powers = pw != e.end() && pw->is_string() ? power_tag_from_name(pw->get<std::string>()) : POWER_NONE;
		if (it.kind == ITEM_WEAPON && (it.powers <= POWER_NONE || pw == e.end())) {
			err = where + ".powers: expected melee, arrow or arcane";
			return false;
		}
		if (it.kind != ITEM_WEAPON && pw != e.end()) {
			err = where + ".powers: only a weapon powers moves";
			return false;
		}
		if (it.kind == ITEM_WEAPON) {
			const int32_t cap = 1000 + (it.tier > 0 ? g.weapon_bonus_permille[it.tier - 1] : 0);
			const int32_t damage = stats.value("damage", 1000);
			if (damage > cap) {
				err = where + ".stats.damage: " + std::to_string(damage) + " is above tier " +
						std::to_string(it.tier) + "'s cap of " + std::to_string(cap);
				return false;
			}
		}
		// #1338: a shield's guard, as authored within its tier's cap; in effect, the tunable's value (an override).
		const int32_t guard = stats.value("guard_permille", 0);
		if (guard != 0 && it.slot != WORN_SHIELD) {
			err = where + ".stats.guard_permille: only a shield guards";
			return false;
		}
		const int32_t guard_cap = it.tier > 0 ? g.guard_saving_permille[it.tier - 1] : 0;
		if (guard < 0 || guard > guard_cap) {
			err = where + ".stats.guard_permille: " + std::to_string(guard) + " is outside tier " + std::to_string(it.tier) +
					"'s [0, " + std::to_string(guard_cap) + "]";
			return false;
		}
		it.guard_permille = in_effect(data, where + ".stats.guard_permille", guard);
		// #1337: an accessory carries one stat, at most its share of its tier's budget.
		const bool jewel = it.slot == WORN_NECKLACE || it.slot == WORN_RING;
		int stats_set = 0;
		for (int k = 0; k < 5; ++k) {
			const int32_t v = stats.value(kAccessoryStats[k], 0);
			*accessory_stat(it, k) = in_effect(data, where + ".stats." + kAccessoryStats[k], v);
			if (v == 0) {
				continue;
			}
			++stats_set;
			const int32_t share = it.slot == WORN_NECKLACE ? g.necklace_permille : g.ring_permille;
			const int64_t budget = it.tier < 1 ? 0
					: k == 0                   ? int64_t{g.hp_bonus_permille[it.tier - 1]} * 1000
											   : int64_t{g.t5_cap[k]} * g.resource_scale_permille[it.tier - 1];
			const int32_t cap = static_cast<int32_t>((budget * share + 500000) / 1000000);
			if (!jewel) {
				err = where + ".stats." + kAccessoryStats[k] + ": only a necklace or a ring carries it";
				return false;
			}
			if (v < 0 || v > cap) {
				err = where + ".stats." + kAccessoryStats[k] + ": " + std::to_string(v) + " is outside tier " +
						std::to_string(it.tier) + "'s [0, " + std::to_string(cap) + "]";
				return false;
			}
		}
		if (stats_set > 1) {
			err = where + ".stats: an accessory carries one stat";
			return false;
		}
		if (it.kind == ITEM_ARMOUR) {
			const int32_t cap = armor_cap(g, it);
			const int32_t armor = stats.value("armor", 0);
			if (armor > cap) {
				err = where + ".stats.armor: " + std::to_string(armor) + " is above tier " + std::to_string(it.tier) +
						"'s cap of " + std::to_string(cap) + " for its slot and class";
				return false;
			}
		}
	}
	return true;
}

} // namespace combat
