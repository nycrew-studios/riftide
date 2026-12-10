// Death-Only Durability Lives & Gold scrapping (GDD v1.1): see net/durability.h.
#include "net/durability.h"

#include <algorithm>
#include <filesystem>
#include <fstream>

namespace net {

using nlohmann::json;

namespace {

bool whole(const json &o, const char *key, int64_t lo, int64_t hi, int32_t &out) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_integer() || it->get<int64_t>() < lo || it->get<int64_t>() > hi) {
		return false;
	}
	out = it->get<int32_t>();
	return true;
}

} // namespace

bool load_durability_rules(const std::string &poses_dir, DurabilityRules &out, std::string &err) {
	out = DurabilityRules{};
	const std::string path = poses_dir + "/durability.json";
	if (!std::filesystem::exists(path)) {
		return true;
	}
	std::ifstream file(path);
	const json doc = json::parse(file, nullptr, false);
	DurabilityRules r;
	if (!doc.is_object() || !whole(doc, "max", 1, 10000, r.max) ||
			!whole(doc, "wear_per_raid", 0, 10000, r.wear_per_raid) ||
			!whole(doc, "repair_permille_per_point", 0, 1000, r.repair_permille_per_point) ||
			!whole(doc, "max_loss_per_repair", 0, 10000, r.max_loss_per_repair) || !doc.contains("kinds") ||
			!doc["kinds"].is_array()) {
		err = "durability.json: max 1 to 10000, wear_per_raid, repair_permille_per_point (0 to 1000), "
			  "max_loss_per_repair, and kinds";
		return false;
	}
	for (const json &k : doc["kinds"]) {
		if (!k.is_string() || k.get<std::string>().empty()) {
			err = "durability.json: kinds are strings";
			return false;
		}
		r.kinds.insert(k.get<std::string>());
	}
	r.death_only_lives = doc.value("death_only_lives", true);
	r.default_lives = std::clamp(doc.value("default_lives", combat::phase1::kMinDurabilityLives),
			combat::phase1::kMinDurabilityLives, combat::phase1::kMaxDurabilityLives);
	r.high_tier_lives = std::clamp(doc.value("high_tier_lives", combat::phase1::kMaxDurabilityLives),
			combat::phase1::kMinDurabilityLives, combat::phase1::kMaxDurabilityLives);
	r.loaded = true;
	out = std::move(r);
	return true;
}

bool wears(const DurabilityRules &rules, const std::string &kind, int64_t value) {
	return rules.loaded && value > 0 && rules.kinds.count(kind) != 0;
}

int32_t initial_lives_for_rarity(const DurabilityRules &rules, int32_t rarity) {
	return rarity >= 4 ? rules.high_tier_lives : rules.default_lives;
}

std::pair<int32_t, int32_t> lives_of(const DurabilityRules &rules, const json &item, int32_t rarity) {
	if (item.is_object()) {
		if (item.contains("lives_remaining") && item["lives_remaining"].is_number_integer()) {
			const int32_t max_l = std::clamp(item.value("max_lives", initial_lives_for_rarity(rules, rarity)),
					combat::phase1::kMinDurabilityLives, combat::phase1::kMaxDurabilityLives);
			const int32_t rem = std::clamp(item["lives_remaining"].get<int32_t>(), 0, max_l);
			return {rem, max_l};
		}
		const auto dur = item.find("dur");
		if (dur != item.end() && durability_ok(*dur) && (*dur)[1].get<int32_t>() <= combat::phase1::kMaxDurabilityLives) {
			return {(*dur)[0].get<int32_t>(), (*dur)[1].get<int32_t>()};
		}
	}
	const int32_t max_l = initial_lives_for_rarity(rules, rarity);
	return {max_l, max_l};
}

void set_lives(json &item, int32_t lives_remaining, int32_t max_lives) {
	const int32_t max_l = std::clamp(max_lives, combat::phase1::kMinDurabilityLives, combat::phase1::kMaxDurabilityLives);
	const int32_t rem = std::clamp(lives_remaining, 0, max_l);
	item["lives_remaining"] = rem;
	item["max_lives"] = max_l;
	item["dur"] = json::array({rem, max_l});
}

bool apply_death_wear(const DurabilityRules &rules, json &item, int32_t rarity, int64_t item_value,
		int64_t &out_shatter_gold) {
	out_shatter_gold = 0;
	const auto [rem, max_l] = lives_of(rules, item, rarity);
	const int32_t next_lives = std::max<int32_t>(combat::phase1::kShatterLives, rem - combat::phase1::kDeathLifeLoss);
	set_lives(item, next_lives, max_l);
	if (next_lives <= combat::phase1::kShatterLives) {
		out_shatter_gold = std::max<int64_t>(1, (std::max<int64_t>(0, item_value) * 50) / 100);
		return false;
	}
	return true;
}

int64_t scrap_gold_value(int64_t base_value, int32_t lives_remaining, int32_t max_lives, int32_t armory_bench_tier) {
	if (base_value <= 0) {
		return 0;
	}
	const int32_t tier = std::clamp(armory_bench_tier, 1, 3);
	const int64_t rate_permille = tier == 3 ? 700 : (tier == 2 ? 600 : 500);
	const int32_t denom = std::max<int32_t>(1, max_lives);
	const int32_t num = std::clamp(lives_remaining, 1, denom);
	const int64_t scaled = (base_value * rate_permille * num) / (1000 * denom);
	return std::max<int64_t>(1, scaled);
}

std::pair<int32_t, int32_t> durability_of(const DurabilityRules &rules, const json &item) {
	if (item.is_object() && item.contains("lives_remaining")) {
		return lives_of(rules, item, item.value("rarity", 1));
	}
	const auto dur = item.is_object() ? item.find("dur") : item.end();
	if (dur == item.end() || !durability_ok(*dur)) {
		return lives_of(rules, item, item.is_object() ? item.value("rarity", 1) : 1);
	}
	return {(*dur)[0].get<int32_t>(), (*dur)[1].get<int32_t>()};
}

void set_durability(const DurabilityRules &rules, json &item, int32_t current, int32_t maximum) {
	if (maximum <= combat::phase1::kMaxDurabilityLives) {
		set_lives(item, current, std::max(combat::phase1::kMinDurabilityLives, maximum));
	} else if (current == rules.max && maximum == rules.max) {
		item.erase("dur");
	} else {
		item["dur"] = json::array({current, maximum});
	}
}

bool durability_ok(const json &v) {
	return v.is_array() && v.size() == 2 && v[0].is_number_integer() && v[1].is_number_integer() && v[0] >= 0 &&
			v[0] <= v[1] && v[1] <= 10000;
}

int64_t repair_cost(const DurabilityRules &rules, int64_t value, int32_t points) {
	const int64_t scaled = value * rules.repair_permille_per_point * points;
	return (scaled + 999) / 1000;
}

} // namespace net
