// Death-Only Durability Lives (Phase 1 Epic 9 / GDD v1.1) and direct Gold scrapping:
// Gear takes zero wear on combat or successful extraction. An item with rarity 1..3 starts with 3 lives; rarity 4..5
// starts with 4 lives. On wearer elimination, equipped items lose 1 life; reaching 0 lives shatters the item into clean
// Gold scrap rather than dropping as loot. Free starter gear (value 0) never wears.
#pragma once

#include "combat/phase1_contract.h"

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
	bool death_only_lives = true;
	int32_t default_lives = combat::phase1::kMinDurabilityLives; // 3
	int32_t high_tier_lives = combat::phase1::kMaxDurabilityLives; // 4
	std::set<std::string> kinds; // items.json kinds that wear
};

bool load_durability_rules(const std::string &poses_dir, DurabilityRules &out, std::string &err);
bool wears(const DurabilityRules &rules, const std::string &kind, int64_t value);

// Death-Only Durability Lives API (GDD v1.1)
int32_t initial_lives_for_rarity(const DurabilityRules &rules, int32_t rarity);
std::pair<int32_t, int32_t> lives_of(const DurabilityRules &rules, const nlohmann::json &item, int32_t rarity = 1);
void set_lives(nlohmann::json &item, int32_t lives_remaining, int32_t max_lives);
// Returns true if the item survives death wear with >0 lives remaining; returns false when shattered at 0 lives and sets out_shatter_gold.
bool apply_death_wear(const DurabilityRules &rules, nlohmann::json &item, int32_t rarity, int64_t item_value,
		int64_t &out_shatter_gold);
int64_t scrap_gold_value(int64_t base_value, int32_t lives_remaining, int32_t max_lives, int32_t armory_bench_tier = 1);

// Legacy compat wrappers used by market durability snapshot / item validation
std::pair<int32_t, int32_t> durability_of(const DurabilityRules &rules, const nlohmann::json &item);
void set_durability(const DurabilityRules &rules, nlohmann::json &item, int32_t current, int32_t maximum);
bool durability_ok(const nlohmann::json &v);
int64_t repair_cost(const DurabilityRules &rules, int64_t value, int32_t points);

} // namespace net
