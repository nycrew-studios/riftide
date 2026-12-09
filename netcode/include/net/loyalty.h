// Trader loyalty and restocks (#1996; docs/design/economy-plan.md 4.7, decided 2026-11-27): poses/merchants.json's
// "loyalty" block. A vendor's loyalty level (1 to 4) is the highest level whose character level, gold spent with
// that vendor and reputation with it (#1998) the save all reach (save fields level, spent_<vendor>, rep_<vendor>); it unlocks stock by tier and sets the rate
// the vendor buys at. An item of restock.from_tier and up has restock.count in stock for everyone, refilled whole
// restock.hours after the first sale since the last refill (net/market.h's MarketState keeps it); below that tier,
// stock never runs out.
#pragma once

#include <nlohmann/json.hpp>

#include <cstdint>
#include <map>
#include <string>
#include <vector>

namespace net {

struct LoyaltyLevel {
	int32_t char_level = 1;      // the character level it needs
	int64_t spent = 0;           // the gold spent with the vendor it needs
	int32_t sell_rate_permille = 500; // what the vendor pays: floor(value x rate / 1000)
	int64_t rep = 0;             // #1998: the reputation with the vendor it needs (rep_<vendor>; 0 when not given)
};

struct LoyaltyRules {
	bool loaded = false;
	std::vector<LoyaltyLevel> levels;  // level 1 first
	std::vector<int32_t> unlock_tier;  // the level an item of tier t needs, t = 1 to 5 at index t - 1
	int32_t restock_from_tier = 3;
	int32_t restock_count = 5;
	int64_t restock_hours = 3;
};

// What is left of a restocked item: `left` units until `refill_s` (0: none sold since the last refill).
struct Restock {
	int32_t left = 0;
	int64_t refill_s = 0;
};
bool operator==(const Restock &a, const Restock &b);

// merchants.json's "loyalty" block into out; a file without it leaves out not loaded (every vendor at level 1 with
// items.json's sell_rate_permille, nothing restocked). False (err) on a bad block: levels not 1 to 4 entries rising
// in both needs, a rate outside 0 to 1000, unlock_tier not five levels 1 to 4, a restock number below 1.
bool read_loyalty(const nlohmann::json &merchants, LoyaltyRules &out, std::string &err);

// The save's loyalty level with `vendor` (1 when the rules are not loaded).
int32_t loyalty_level(const LoyaltyRules &rules, const nlohmann::json &save, const std::string &vendor);
// The level an item of `tier` needs (1 for a tier out of range or rules not loaded).
int32_t unlock_level(const LoyaltyRules &rules, int32_t tier);
// The save field holding the gold spent with `vendor`.
std::string spent_field(const std::string &vendor);

// Units of item `id` (of `tier`) for sale now: -1 for unlimited (below the restock tier, or no rules). Refills an
// entry whose refill_s has passed.
int32_t stock_left(const LoyaltyRules &rules, std::map<std::string, Restock> &stock, const std::string &id,
		int32_t tier, int64_t now_s);
// One unit of a restocked item sold at `now_s`: its left goes down and, at the first sale since a refill, its refill
// time is set.
void sell_one(const LoyaltyRules &rules, std::map<std::string, Restock> &stock, const std::string &id, int32_t tier,
		int64_t now_s);

} // namespace net
