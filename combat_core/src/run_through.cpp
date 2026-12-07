// Run Through (#1796, raid.h's RunThroughDef): raid.json's `run_through` block, in effect, into the raid's rules. The
// rule itself is World::run_through (raid.cpp): an extraction under either floor brings its items home unmarked.
#include "combat/raid.h"
#include "combat/types.h"

#include <nlohmann/json.hpp>

#include <cmath>
#include <string>

namespace combat {

namespace {

constexpr int64_t kMaxRaidSeconds = 60 * 60 * 4; // four hours: a bound, as raid.json's timer_ticks has
constexpr int64_t kMaxRaidXp = 1000000;           // a bound on the XP floor, not a rule

// The tunable `key` (raid.run_through.<name>) as a whole number in [0, max]; false with err when it is missing, not
// whole or out of range.
bool whole_in(const RaidData &data, const std::string &name, int64_t max, int64_t &out, std::string &err) {
	const std::string key = "raid.run_through." + name;
	for (const RaidTunable &t : data.tunables) {
		if (t.key == key) {
			if (t.value != std::floor(t.value) || t.value < 0 || t.value > static_cast<double>(max)) {
				err = key + ": a whole number from 0 to " + std::to_string(max);
				return false;
			}
			out = static_cast<int64_t>(t.value);
			return true;
		}
	}
	err = key + ": missing";
	return false;
}

} // namespace

bool load_run_through(RaidData &data, std::string &err) {
	if (data.raid_text.empty()) {
		return true;
	}
	const nlohmann::json root = nlohmann::json::parse(data.raid_text, nullptr, false);
	const auto block = root.find("run_through");
	if (block == root.end() || !block->is_object()) {
		err = "raid: missing \"run_through\" ({min_raid_s, min_raid_xp})";
		return false;
	}
	for (auto it = block->begin(); it != block->end(); ++it) {
		if (it.key() != "min_raid_s" && it.key() != "min_raid_xp" && it.key() != "notes") {
			err = "raid.run_through: unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	int64_t s = 0;
	int64_t xp = 0;
	if (!whole_in(data, "min_raid_s", kMaxRaidSeconds, s, err) || !whole_in(data, "min_raid_xp", kMaxRaidXp, xp, err)) {
		return false;
	}
	data.rules.run_through.min_ticks = static_cast<int32_t>(s * kTickRate);
	data.rules.run_through.min_xp = static_cast<int32_t>(xp);
	return true;
}

} // namespace combat
