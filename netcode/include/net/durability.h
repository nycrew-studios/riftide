// Durability and repairs (#1995; decided 2026-11-27, docs/gdd.md Durability, docs/design/economy-plan.md 4.3):
// poses/durability.json. An item of a wearing kind (weapon, armour) worth something has a pool, max (100) when new;
// a save item keeps it as "dur": [current, maximum], absent while it is new. Each extraction wears every worn piece
// that came home by wear_per_raid; a death loses the kit, so nothing wears. At 0 it is broken: a ready is refused
// until a merchant who deals in it repairs it, for ceil(value x repair_permille_per_point x points / 1000) gold,
// back to its maximum less max_loss_per_repair. The free kit (value 0) never wears.
#pragma once

#include <nlohmann/json.hpp>

#include <cstdint>
#include <set>
#include <string>
#include <utility>

namespace net {

struct DurabilityRules {
	bool loaded = false;
	int32_t max = 100;
	int32_t wear_per_raid = 10;
	int32_t repair_permille_per_point = 6;
	int32_t max_loss_per_repair = 2;
	std::set<std::string> kinds; // items.json kinds that wear
};

// `poses_dir`/durability.json into out; a missing file leaves out not loaded (nothing wears). False (err) on a bad
// file: a number out of range or kinds not a list of strings.
bool load_durability_rules(const std::string &poses_dir, DurabilityRules &out, std::string &err);

// Whether an item of `kind` worth `value` wears.
bool wears(const DurabilityRules &rules, const std::string &kind, int64_t value);
// An item's [current, maximum] ({max, max} while it has no "dur").
std::pair<int32_t, int32_t> durability_of(const DurabilityRules &rules, const nlohmann::json &item);
// Sets it; a new item's (current and maximum both the rules' max) is written as no "dur".
void set_durability(const DurabilityRules &rules, nlohmann::json &item, int32_t current, int32_t maximum);
// Whether `v` is a save item's "dur": [current, maximum], 0 <= current <= maximum <= 10000.
bool durability_ok(const nlohmann::json &v);
// What a repair of `points` costs for an item worth `value`.
int64_t repair_cost(const DurabilityRules &rules, int64_t value, int32_t points);

} // namespace net
