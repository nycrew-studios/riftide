// The player market (#1798, epic #1794; docs/areas/items-market.md, docs/architecture-progression.md Part 3): its
// numbers (poses/market.json), its shared state (the listings and every character's mailbox) and the pure rules over
// them. The market's requests are account ops (net/account.h: market_list, market_buy, market_cancel, market_claim,
// src/account_market.cpp) on the one pipeline and the one journal (decided 2026-11-27: no market log of its own);
// FileSaveStore keeps the state in state/market.json beside saves/ (src/saves_account.cpp).
//
// The rules (decided 2026-11-21 and 2026-11-22): from min_level, never a developer character; list from the stash
// only, a found-in-raid item worth more than 0 and not market: false, at a price per unit in [min_price, max_price],
// in one of listing_slots slots, for a fee paid up front and never refunded (listing_fee). A buyer takes all or part
// of a listing at the price they saw; the item reaches their mailbox unmarked, the gold the seller's. A listing
// cancelled or past listing_hours goes back to the seller's mailbox with its mark. A claim takes the gold always and
// the items while the stash has a free slot; the rest waits. A mailbox entry older than mailbox_days is removed.
#pragma once

#include "net/loyalty.h"

#include <cstdint>
#include <map>
#include <nlohmann/json.hpp>
#include <set>
#include <string>
#include <vector>

namespace net {

// poses/market.json (#1797 + GDD v1.1 Trade Post): every key required, as tools/econ/market_check.py checks it.
struct TradePostTier {
	int32_t tier = 1;
	int64_t listing_slots = 2;
	int64_t tax_bps = 1500;
};

struct MarketRules {
	bool loaded = false; // false: no market on this server, every market op refused
	bool require_verified_raider = true;
	bool require_extracted = true;
	int64_t min_level = 0;
	int64_t min_price = 0;
	int64_t max_price = 0;
	int64_t min_fee = 0;
	int64_t fee_permille = 0;
	int64_t overprice_threshold = 0;
	int64_t overprice_fee_permille = 0;
	int64_t listing_slots = 0;
	int64_t listing_hours = 0;
	int64_t mailbox_days = 0;
	int64_t mailbox_warn_days = 0;
	std::vector<TradePostTier> trade_post_tiers{{1, 2, 1500}, {2, 5, 1000}, {3, 10, 600}};
	std::set<std::string> unlisted; // items.json's market: false
};
// Reads poses/market.json and items.json's market flags from `poses_dir`; false (err) for a missing file or key, or a
// number out of range.
bool load_market_rules(const std::string &poses_dir, MarketRules &out, std::string &err);
TradePostTier trade_post_for(const MarketRules &rules, int32_t tier);
int64_t trade_post_tax_gold(const MarketRules &rules, int64_t gross_gold, int32_t tier);
bool is_item_extracted(const nlohmann::json &item);

struct Listing {
	uint64_t id = 0;
	std::string seller;
	std::string item;
	int32_t count = 1; // what is left of it
	int64_t price = 0; // gold a unit
	int64_t listed_s = 0;
	uint32_t uid = 0; // #1994: the item's uid when the whole stack was listed; 0 a part (a new item when claimed)
	bool extracted = true;
	int64_t tax_bps = 1500;
	// The saved item travels with its uid. Keep it here so even a legacy item without a uid keeps its rolls.
	nlohmann::json snapshot = nullptr; // null for a split stack or a listing from before #81
};

// What waits in a mailbox: an item ({item, fir, count}) or gold (gold > 0), with when it arrived and why.
struct MailEntry {
	uint64_t id = 0;
	std::string item; // "" for gold
	bool fir = false;
	int32_t count = 0;
	int64_t gold = 0;
	int64_t at_s = 0;
	std::string why; // bought, sold, cancelled, expired
	uint32_t uid = 0; // #1994: the item's uid when it is a listing's whole stack; 0 a part or gold
	nlohmann::json snapshot = nullptr; // only the final portion of a listing inherits the original item
};

struct MarketState {
	std::vector<Listing> listings; // oldest first
	std::map<std::string, std::vector<MailEntry>> mail;
	uint64_t next_id = 1;
	std::map<std::string, Restock> restock; // #1996: the vendors' restocked items by id (net/loyalty.h)
	std::map<uint32_t, nlohmann::json> durability; // #1995: legacy listings and mail without snapshots
};
bool operator==(const Listing &a, const Listing &b);
bool operator==(const MailEntry &a, const MailEntry &b);
bool operator==(const MarketState &a, const MarketState &b);

nlohmann::json market_json(const MarketState &state);
// False for text that is not market_json's shape (a listing or entry without its keys, a count under 1).
bool read_market(const nlohmann::json &doc, MarketState &out);

// The listing fee for `count` at `price` a unit of an item worth `value` a unit: max(min_fee, floor(price x count x
// fee_permille / 1000)), plus floor(excess x overprice_fee_permille / 1000) on the part of price x count above
// overprice_threshold x value x count.
int64_t listing_fee(const MarketRules &rules, int64_t price, int32_t count, int64_t value);

// Listings past listing_hours go to their seller's mailbox with their mark; entries past mailbox_days are removed.
// True when anything changed.
bool expire(const MarketRules &rules, MarketState &state, int64_t now_s);

// What a character sees (#1799's query): {listings: [{id, seller, item, count, price, listed_s, ends_s, own}],
// mail: [{id, item, fir, count, gold, at_s, why, warn}], slots_used}. `warn`: the entry is removed within
// mailbox_warn_days.
nlohmann::json market_view(const MarketRules &rules, const MarketState &state, const std::string &name, int64_t now_s);

} // namespace net
