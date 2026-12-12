// Gear tiers and the armor rating (#1335, gear_tiers.h).
#include "combat/gear_tiers.h"

#include "combat/item_access.h"
#include "combat/perks.h"
#include "combat/raid.h"
#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <iterator>

namespace combat {

namespace {

using nlohmann::json;

const char *const kArmorClassNames[ARMOR_CLASS_COUNT] = {"universal"};
const char *const kPowerTagNames[POWER_COUNT] = {"none", "melee", "arrow", "arcane"};

// Phase 1 canonical 4 universal armor slots: head, body, hands, feet.
const int kSplitSlots[] = {WORN_BODY, WORN_HEAD, WORN_HANDS, WORN_FEET};
const char *const kAccessoryStats[5] = {"max_hp_permille", "max_stamina", "stamina_regen_centi", "max_mana_permille", "mana_regen_permille"};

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
	if (split == b->end() || !split->is_object()) {
		err = "items.gear_tiers.slot_split_permille: expected object with body, head, hands and feet";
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
	if (cls == b->end() || !cls->is_object()) {
		err = "items.gear_tiers.armor_class_permille: expected object";
		return false;
	}
	if (const auto fu = cls->find("universal"); fu != cls->end()) {
		if (!whole(*fu, 0, 1000, out.class_permille[ARMOR_UNIVERSAL])) {
			err = "items.gear_tiers.armor_class_permille.universal: must be an integer in [0, 1000]";
			return false;
		}
	} else if (const auto fh = cls->find("heavy"); fh != cls->end()) {
		if (!whole(*fh, 0, 1000, out.class_permille[ARMOR_UNIVERSAL])) {
			err = "items.gear_tiers.armor_class_permille.heavy: must be an integer in [0, 1000]";
			return false;
		}
	} else {
		err = "items.gear_tiers.armor_class_permille: expected universal (or heavy)";
		return false;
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
	if (name == "universal") {
		return ARMOR_UNIVERSAL;
	}
	return ARMOR_CLASS_NONE;
}

int World::guard_cost_permille(int /*actor*/) const {
	// Retired in Epic 12 (GUARD blocking and shield slot removed).
	return 1000;
}

int64_t worn_armor_rating(const ItemsDef &items, const ItemRef *worn) {
	int64_t rating = 0;
	for (int w = 0; w < kWornSlots; ++w) {
		const ItemRef &r = worn[w];
		if (worn_takes_armour(w) && r.def >= 0 && r.def < static_cast<int>(items.items.size()) && !item_is_shattered(r)) {
			const ItemDef &def = items.items[r.def];
			int64_t piece = def.armor;
			if (r.rarity > 0 && def.default_rarity > 0 && r.rarity != def.default_rarity) {
				piece = piece * phase1::rarity_base_permille(item_effective_rarity(r, def)) /
						phase1::rarity_base_permille(def.default_rarity);
			}
			rating += piece;
		}
	}
	rating += compute_worn_perk_totals(items, worn, kWornSlots).armor_rating;
	return rating;
}

int32_t worn_accessory_sum(const ItemsDef & /*items*/, const ItemRef * /*worn*/, int /*k*/) {
	// Necklace/Ring accessory slots removed in Phase 1 Epic 12; perks on 4 armor + weapon replace them.
	return 0;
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
	const PerkTotals totals = compute_worn_perk_totals(items, worn, kWornSlots);
	KitStats k;
	if (const ItemDef *weapon = def(worn[WORN_WEAPON]); weapon != nullptr && !item_is_shattered(worn[WORN_WEAPON])) {
		const int32_t eff_r = item_effective_rarity(worn[WORN_WEAPON], *weapon);
		k.damage_permille = (worn[WORN_WEAPON].rarity > 0)
				? phase1::rarity_base_permille(eff_r)
				: (weapon->damage_permille != 1000 ? weapon->damage_permille : totals.rarity_weapon_permille);
		k.powers = weapon->powers;
	}
	k.armor = worn_armor_rating(items, worn);
	k.armour_permille = armour_permille_of(k.armor);
	k.max_hp = kd.max_hp + totals.max_health;
	k.stamina_max = stamina_max_with(kd, totals.stamina_max);
	k.carry = carry_stats(data, worn, bag);
	k.stamina_regen_per_s = stamina_regen_with(kd, totals.stamina_regen_centi) *
			(Real(k.carry.stamina_regen_permille) * Real(0.001));
	k.mana_max = kd.mana_max;
	k.mana_regen_per_s = kd.mana_regen_per_s;
	k.guard_permille = 0; // retired in Epic 12
	k.rarity_damage_permille = totals.rarity_weapon_permille;
	k.rarity_armor_permille = totals.rarity_armor_permille;
	k.move_speed_permille = 1000 + totals.move_speed_permille;
	k.mythic_mask = totals.mythic_mask;
	const Real spd = Real(k.move_speed_permille) * Real(0.001);
	k.walk_mps = kd.walk_speed * (Real(k.carry.walk_permille) * Real(0.001)) * spd;
	k.run_mps = kd.run_speed * (Real(k.carry.run_permille) * Real(0.001)) * spd;
	k.sprint_mps = kd.sprint_speed * (Real(k.carry.run_permille) * Real(0.001)) * spd;
	return k;
}

Real World::stamina_max_of(int actor) const {
	if (!valid_actor(actor)) {
		return 0;
	}
	const ActorState &s = state_.actors[actor];
	const ActorKindDef &kd = data_.kinds[s.kind];
	return stamina_max_with(kd, s.perk_stamina_max);
}

Real World::stamina_regen_of(int actor) const {
	if (!valid_actor(actor)) {
		return 0;
	}
	const ActorState &s = state_.actors[actor];
	const ActorKindDef &kd = data_.kinds[s.kind];
	return stamina_regen_with(kd, s.perk_stamina_regen_centi);
}

Real World::mana_max_of(int actor) const {
	return valid_actor(actor) ? data_.kinds[state_.actors[actor].kind].mana_max : 0;
}

Real World::mana_regen_of(int actor) const {
	return valid_actor(actor) ? data_.kinds[state_.actors[actor].kind].mana_regen_per_s : 0;
}

void World::accessory_pools(int actor) {
	ActorState &s = state_.actors[actor];
	if (!valid_actor(actor) || !in_raid(s)) {
		return;
	}
	const int slot = s.player_slot;
	const int32_t base = s.max_hp - raid_.hp_bonus[slot];
	const int32_t bonus = s.perk_max_health;
	s.max_hp = base + bonus;
	raid_.hp_bonus[slot] = bonus;
	s.hp = std::min(s.hp, s.max_hp);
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
			err = where + ".armor_class: expected universal";
			return false;
		}
		if (!split && c != e.end()) {
			err = where + ".armor_class: only a head, body, hands or feet armor piece has one";
			return false;
		}
		if (universal_armor(e)) {
			it.equipment_class = "any";
		}
		const json stats = e.contains("stats") && e["stats"].is_object() ? e["stats"] : json::object();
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
		it.guard_permille = 0; // retired in Epic 12
		if (it.kind == ITEM_ARMOUR) {
			const int32_t cap = armor_cap(g, it);
			const int32_t armor = stats.value("armor", 0);
			if (armor > cap) {
				err = where + ".stats.armor: " + std::to_string(armor) + " is above tier " + std::to_string(it.tier) +
						"'s cap of " + std::to_string(cap) + " for its slot";
				return false;
			}
		}
	}
	return true;
}

} // namespace combat
