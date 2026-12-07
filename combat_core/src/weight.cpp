// Carry weight (#1333, weight.h): the carried mass and raid.json's `weight` block.
#include "combat/weight.h"

#include "combat/raid.h"
#include "combat/stacks.h"
#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <iterator>
#include <limits>

namespace combat {

namespace {

constexpr int32_t kMaxCarryG = 1000000; // a bound on the limit and the cap (1 t), not a rule

struct WeightKey {
	const char *key;
	int32_t lo;
	int32_t hi;
};

const WeightKey kWeightKeys[] = {
		{"limit_g", 0, kMaxCarryG},
		{"cap_g", 1, kMaxCarryG},
		{"at_limit_permille", 1, 1000},
		{"at_cap_permille", 1, 1000},
};

// A `weight` block: only kWeightKeys and notes, each an integer within its bounds, the cap past the limit and the
// slowdown never easing towards the cap. `partial` (a preset's own block): keys may be missing.
bool parse_weight(const nlohmann::json &o, const std::string &where, bool partial, WeightDef &out, std::string &err) {
	if (!o.is_object()) {
		err = where + ": expected an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		const bool known = it.key() == "notes" ||
				std::any_of(std::begin(kWeightKeys), std::end(kWeightKeys), [&](const WeightKey &k) { return it.key() == k.key; });
		if (!known) {
			err = where + ": unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	int32_t v[std::size(kWeightKeys)] = {};
	for (size_t k = 0; k < std::size(kWeightKeys); ++k) {
		const WeightKey &wk = kWeightKeys[k];
		const auto f = o.find(wk.key);
		if (f == o.end()) {
			if (partial) {
				continue;
			}
			err = where + ": missing \"" + std::string(wk.key) + "\"";
			return false;
		}
		const double d = f->is_number() ? f->get<double>() : -1;
		if (!f->is_number() || !(d >= wk.lo && d <= wk.hi) || std::floor(d) != d) {
			err = where + "." + wk.key + ": must be an integer in [" + std::to_string(wk.lo) + ", " + std::to_string(wk.hi) + "]";
			return false;
		}
		v[k] = static_cast<int32_t>(d);
	}
	if (partial) {
		return true;
	}
	if (v[1] <= v[0]) {
		err = where + ".cap_g: must be above limit_g";
		return false;
	}
	if (v[3] > v[2]) {
		err = where + ".at_cap_permille: must be at most at_limit_permille";
		return false;
	}
	out.limit_g = v[0];
	out.cap_g = v[1];
	out.at_limit_permille = v[2];
	out.at_cap_permille = v[3];
	return true;
}

// A `bulk` block (#1334): body_points {light, medium, heavy}, shield_points, bands [{min_points, speed_permille,
// stamina_regen_permille, footstep_permille}] ascending.
bool parse_bulk(const nlohmann::json &o, BulkDef &out, std::string &err) {
	const std::string where = "raid.bulk";
	if (!o.is_object()) {
		err = where + ": expected an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (it.key() != "notes" && it.key() != "body_points" && it.key() != "shield_points" && it.key() != "bands") {
			err = where + ": unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	const auto whole = [&](const nlohmann::json &v, int32_t lo, int32_t hi, int32_t &to, const std::string &at) {
		const double d = v.is_number() ? v.get<double>() : -1;
		if (!v.is_number() || !(d >= lo && d <= hi) || std::floor(d) != d) {
			err = at + ": must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
			return false;
		}
		to = static_cast<int32_t>(d);
		return true;
	};
	BulkDef b;
	const auto body = o.find("body_points");
	if (body == o.end() || !body->is_object() || body->size() != 3) {
		err = where + ".body_points: expected light, medium and heavy";
		return false;
	}
	const char *const kClasses[3] = {"light", "medium", "heavy"};
	for (int c = 0; c < 3; ++c) {
		const auto f = body->find(kClasses[c]);
		if (f == body->end() || !whole(*f, 0, 100, b.body_points[c], where + ".body_points." + kClasses[c])) {
			if (f == body->end()) {
				err = where + ".body_points: missing \"" + std::string(kClasses[c]) + "\"";
			}
			return false;
		}
	}
	const auto shield = o.find("shield_points");
	if (shield == o.end() || !whole(*shield, 0, 100, b.shield_points, where + ".shield_points")) {
		if (shield == o.end()) {
			err = where + ": missing \"shield_points\"";
		}
		return false;
	}
	const auto bands = o.find("bands");
	if (bands == o.end() || !bands->is_array() || bands->size() > static_cast<size_t>(kMaxBulkBands)) {
		err = where + ".bands: expected a list of at most " + std::to_string(kMaxBulkBands) + " bands";
		return false;
	}
	for (size_t k = 0; k < bands->size(); ++k) {
		const nlohmann::json &e = (*bands)[k];
		const std::string at = where + ".bands[" + std::to_string(k) + "]";
		BulkBand &band = b.bands[k];
		if (!e.is_object() || e.size() != 4 || !e.contains("min_points") || !e.contains("speed_permille") ||
				!e.contains("stamina_regen_permille") || !e.contains("footstep_permille")) {
			err = at + ": expected min_points, speed_permille, stamina_regen_permille and footstep_permille";
			return false;
		}
		if (!whole(e["min_points"], 1, 1000, band.min_points, at + ".min_points") ||
				!whole(e["speed_permille"], 1, 1000, band.speed_permille, at + ".speed_permille") ||
				!whole(e["stamina_regen_permille"], 1, 1000, band.stamina_regen_permille, at + ".stamina_regen_permille") ||
				!whole(e["footstep_permille"], 1000, 10000, band.footstep_permille, at + ".footstep_permille")) {
			return false;
		}
		if (k > 0 && band.min_points <= b.bands[k - 1].min_points) {
			err = at + ".min_points: the bands go up";
			return false;
		}
	}
	b.band_count = static_cast<int32_t>(bands->size());
	out = b;
	return true;
}

} // namespace

int32_t overweight_permille(const WeightDef &w, int32_t grams) {
	if (grams <= w.limit_g || w.cap_g <= w.limit_g) {
		return 1000;
	}
	if (grams >= w.cap_g) {
		return w.at_cap_permille;
	}
	const int64_t drop = int64_t{w.at_limit_permille - w.at_cap_permille} * (grams - w.limit_g);
	const int64_t span = w.cap_g - w.limit_g;
	return static_cast<int32_t>(w.at_limit_permille - drop / span);
}

int32_t bulk_points(const ItemsDef &items, const BulkDef &bulk, const ItemRef *worn) {
	const auto def = [&](const ItemRef &r) -> const ItemDef * {
		return r.def >= 0 && r.def < static_cast<int>(items.items.size()) ? &items.items[r.def] : nullptr;
	};
	int32_t points = 0;
	const ItemDef *body = def(worn[WORN_BODY]);
	if (body != nullptr && body->armor_class >= 0 && body->armor_class < 3) {
		points += bulk.body_points[body->armor_class];
	}
	const ItemDef *shield = def(worn[WORN_SHIELD]);
	points += shield != nullptr && shield->slot == WORN_SHIELD && !shield->quiver ? bulk.shield_points : 0;
	return points;
}

CarryStats carry_stats(const RaidData &data, const ItemRef *worn, const ItemRef *bag) {
	CarryStats c;
	c.carried_g = carried_grams(data.items, worn, bag, data.rules.bag_slots);
	c.bulk_points = bulk_points(data.items, data.rules.bulk, worn);
	BulkBand band;
	for (int k = 0; k < data.rules.bulk.band_count && k < kMaxBulkBands; ++k) {
		if (c.bulk_points >= data.rules.bulk.bands[k].min_points) {
			band = data.rules.bulk.bands[k];
		}
	}
	const int32_t heavy = overweight_permille(data.rules.weight, c.carried_g);
	c.run_permille = static_cast<int32_t>(int64_t{band.speed_permille} * heavy / 1000);
	c.walk_permille = heavy;
	c.stamina_regen_permille = band.stamina_regen_permille;
	c.footstep_permille = band.footstep_permille;
	return c;
}

int32_t carried_grams(const ItemsDef &items, const ItemRef *worn, const ItemRef *bag, int bag_slots) {
	const auto mass = [&](const ItemRef &r) -> int64_t {
		return r.def >= 0 && r.def < static_cast<int>(items.items.size())
				? int64_t{items.items[r.def].mass_g} * item_count(r)
				: 0;
	};
	int64_t g = 0;
	for (int w = 0; w < kWornSlots; ++w) {
		g += mass(worn[w]);
	}
	for (int b = 0; b < bag_slots && b < kMaxBagSlots; ++b) {
		g += mass(bag[b]);
	}
	return static_cast<int32_t>(std::min<int64_t>(g, std::numeric_limits<int32_t>::max()));
}

bool load_weight_rules(RaidData &data, std::string &err) {
	if (data.raid_text.empty()) {
		return true;
	}
	const nlohmann::json root = nlohmann::json::parse(data.raid_text, nullptr, false);
	const auto weight = root.find("weight");
	if (weight == root.end()) {
		err = "raid: missing \"weight\"";
		return false;
	}
	WeightDef check;
	if (!parse_weight(*weight, "raid.weight", false, check, err)) {
		return false;
	}
	if (const auto presets = root.find("presets"); presets != root.end() && presets->is_object()) {
		for (auto it = presets->begin(); it != presets->end(); ++it) {
			const auto pw = it->find("weight");
			if (pw == it->end()) {
				continue;
			}
			const std::string where = "raid.presets." + it.key() + ".weight";
			if (!parse_weight(*pw, where, true, check, err)) {
				return false;
			}
			nlohmann::json merged = *weight;
			merged.update(*pw);
			if (!parse_weight(merged, where, false, check, err)) {
				return false;
			}
		}
	}
	nlohmann::json effect = nlohmann::json::object();
	for (const RaidTunable &t : data.tunables) {
		if (t.key.rfind("raid.weight.", 0) == 0) {
			effect[t.key.substr(12)] = t.value;
		}
	}
	return parse_weight(effect, "raid.weight", false, data.rules.weight, err);
}

bool load_bulk_rules(RaidData &data, std::string &err) {
	if (data.raid_text.empty()) {
		return true;
	}
	const nlohmann::json root = nlohmann::json::parse(data.raid_text, nullptr, false);
	const auto bulk = root.find("bulk");
	if (bulk == root.end()) {
		err = "raid: missing \"bulk\"";
		return false;
	}
	return parse_bulk(*bulk, data.rules.bulk, err);
}

// #1334: a raid player's run, sprint and walk under carry (and, #1226, the clapper carrier's slower speed); 1000
// outside a raid.
int World::carry_speed_permille(int actor) const {
	if (!valid_actor(actor) || !in_raid(state_.actors[actor])) {
		return 1000;
	}
	const ActorState &s = state_.actors[actor];
	const RaidPlayerState &p = raid_.players[s.player_slot];
	const CarryStats c = carry_stats(raid_data_, p.worn, p.bag);
	const bool walking = (s.held & HELD_WALK) != 0 && (s.held & HELD_SPRINTING) == 0;
	int32_t permille = walking ? c.walk_permille : c.run_permille;
	if (objectives_.carry.holder_slot == s.player_slot && objectives_def_.carry_speed_permille > 0) {
		permille = std::min(permille, objectives_def_.carry_speed_permille); // decisions.md 2026-11-18: the slower
	}
	return permille;
}

int World::carry_regen_permille(int actor) const {
	if (!valid_actor(actor) || !in_raid(state_.actors[actor])) {
		return 1000;
	}
	const RaidPlayerState &p = raid_.players[state_.actors[actor].player_slot];
	return carry_stats(raid_data_, p.worn, p.bag).stamina_regen_permille;
}

} // namespace combat
