// Trader loyalty and restocks (#1996): see net/loyalty.h.
#include "net/loyalty.h"
#include "net/save_rows.h"

#include <algorithm>

namespace net {

using nlohmann::json;

namespace {

constexpr int32_t kLevels = 4;
constexpr int32_t kTiers = 5;
constexpr int64_t kHourS = 3600;

bool whole(const json &o, const char *key, int64_t lo, int64_t hi, int64_t &out) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_integer() || it->get<int64_t>() < lo || it->get<int64_t>() > hi) {
		return false;
	}
	out = it->get<int64_t>();
	return true;
}

} // namespace

bool operator==(const Restock &a, const Restock &b) {
	return a.left == b.left && a.refill_s == b.refill_s;
}

bool read_loyalty(const json &merchants, LoyaltyRules &out, std::string &err) {
	out = LoyaltyRules{};
	const auto block = merchants.find("loyalty");
	if (block == merchants.end()) {
		return true;
	}
	const auto fail = [&err](const std::string &what) {
		err = "merchants.json: loyalty: " + what;
		return false;
	};
	const json &levels = block->value("levels", json());
	if (!levels.is_array() || levels.size() != static_cast<size_t>(kLevels)) {
		return fail("levels is a list of 4");
	}
	LoyaltyRules r;
	for (const json &l : levels) {
		int64_t char_level = 0;
		int64_t spent = 0;
		int64_t rate = 0;
		if (!l.is_object() || !whole(l, "char_level", 1, 1000, char_level) || !whole(l, "spent", 0, INT64_MAX / 2, spent) ||
				!whole(l, "sell_rate_permille", 0, 1000, rate)) {
			return fail("each level is {char_level 1 to 1000, spent 0 or more, sell_rate_permille 0 to 1000}");
		}
		if (!r.levels.empty() && (char_level < r.levels.back().char_level || spent < r.levels.back().spent)) {
			return fail("a level needs at least what the one before it needs");
		}
		int64_t rep = 0; // #1998: optional
		if (l.contains("rep") && !whole(l, "rep", 0, 100000, rep)) {
			return fail("a level's rep is 0 to 100000");
		}
		if (!r.levels.empty() && rep < r.levels.back().rep) {
			return fail("a level needs at least what the one before it needs");
		}
		r.levels.push_back({static_cast<int32_t>(char_level), spent, static_cast<int32_t>(rate), rep});
	}
	const json &unlock = block->value("unlock_tier", json());
	if (!unlock.is_array() || unlock.size() != static_cast<size_t>(kTiers)) {
		return fail("unlock_tier is the level each tier 1 to 5 needs");
	}
	for (const json &u : unlock) {
		if (!u.is_number_integer() || u.get<int64_t>() < 1 || u.get<int64_t>() > kLevels) {
			return fail("unlock_tier is the level each tier 1 to 5 needs");
		}
		r.unlock_tier.push_back(u.get<int32_t>());
	}
	const json &restock = block->value("restock", json());
	int64_t from_tier = 0;
	int64_t count = 0;
	if (!restock.is_object() || !whole(restock, "from_tier", 1, kTiers, from_tier) ||
			!whole(restock, "count", 1, 100000, count) || !whole(restock, "hours", 1, 24 * 365, r.restock_hours)) {
		return fail("restock is {from_tier 1 to 5, count 1 or more, hours 1 or more}");
	}
	r.restock_from_tier = static_cast<int32_t>(from_tier);
	r.restock_count = static_cast<int32_t>(count);
	r.loaded = true;
	out = std::move(r);
	return true;
}

std::string spent_field(const std::string &vendor) {
	return save_rows::kSpentPrefix + vendor;
}

int32_t loyalty_level(const LoyaltyRules &rules, const json &save, const std::string &vendor) {
	if (!rules.loaded) {
		return 1;
	}
	const int64_t level = save.value(save_rows::kLevel, int64_t{1});
	const int64_t spent = save.value(spent_field(vendor), int64_t{0});
	const int64_t rep = save.value(save_rows::kRepPrefix + vendor, int64_t{0}); // #1998
	int32_t out = 1;
	for (int32_t l = 0; l < static_cast<int32_t>(rules.levels.size()); ++l) {
		if (level >= rules.levels[l].char_level && spent >= rules.levels[l].spent && rep >= rules.levels[l].rep) {
			out = l + 1;
		}
	}
	return out;
}

int32_t unlock_level(const LoyaltyRules &rules, int32_t tier) {
	return rules.loaded && tier >= 1 && tier <= kTiers ? rules.unlock_tier[tier - 1] : 1;
}

int32_t stock_left(const LoyaltyRules &rules, std::map<std::string, Restock> &stock, const std::string &id,
		int32_t tier, int64_t now_s) {
	if (!rules.loaded || tier < rules.restock_from_tier) {
		return -1;
	}
	const auto it = stock.find(id);
	if (it == stock.end() || (it->second.refill_s > 0 && now_s >= it->second.refill_s)) {
		stock.erase(id); // never sold, or refilled: the whole count
		return rules.restock_count;
	}
	return it->second.left;
}

void sell_one(const LoyaltyRules &rules, std::map<std::string, Restock> &stock, const std::string &id, int32_t tier,
		int64_t now_s) {
	const int32_t left = stock_left(rules, stock, id, tier, now_s);
	if (left < 0) {
		return;
	}
	Restock &r = stock[id];
	r.left = std::max(left - 1, 0);
	if (left == rules.restock_count) {
		r.refill_s = now_s + rules.restock_hours * kHourS; // the first sale since a refill starts the clock
	}
}

} // namespace net
