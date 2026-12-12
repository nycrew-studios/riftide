// Account requests (#1889; docs/architecture-progression.md sections 1.2, 1.6 and Part 3): the between-raid changes a
// player asks of their save, as pure rules over it, the shape skills.cpp proved (#1575). No time, no file, no engine:
// the lobby loads the save, apply() changes it or says why not, and FileSaveStore::account journals and writes it.
//
// The ops, each with the offline game's rules and refusal words (game/raid/stash.gd), which stay offline's until #1895:
//   move {from, to}  the item at `from` goes to `to`, and what was there to `from` (a swap). A location is stash:n,
//                    bag:n (0 <= n < the field's capacity) or worn:<slot> (raid.json's worn slots). A worn slot takes
//                    one item made for it (combat::worn_fits, the sim's slot groups: a ring either ring slot) that the
//                    save's class wields (items.json "class": the class or "any"); an empty slot always fits. Two
//                    equal stacking items merge (put, #1890).
//   buy {vendor, id}         (#1891, src/account_trade.cpp) Trader.buy's rules (game/menu/trader.gd, why_not_in): the
//                    vendor sells what its merchants.json stock lists, its specialty takes and items.json's
//                    trader_stock names, of a tier its sells_tiers names; the save's class must wield it unless it is
//                    a valuable; it costs quote().buy gold and lands unmarked in the stash's first free slot.
//   sell {vendor, from, id?} Trader.sell's: the item at stash:n or bag:n, which the vendor deals in, for quote().sell
//                    gold a piece (a stack sells whole); `id`, when given, is the item the seller saw there.
//   put {from, to, count}   (#1890, src/account_stash.cpp) Stash.put: `count` (0: all) of a stack onto an empty slot
//                    (a split) or the same item with the same mark (a merge of what fits; combat::stack_move). A move
//                    onto the same stacking item is this merge.
//   quick {loc}      Stash.quick_move: a stash item to the slot it is worn in (a free one of its group first), else
//                    the bag's first free slot; a kit item to the stash's first free slot.
//   sort {container} Stash.sort_container: "stash" or "bag" packed by kind (weapon, armour, potion, valuable, key),
//                    then descending tier, then id, then the order they were in.
//   free_kit {}      Stash.free_kit: the class's starter weapon into an empty weapon slot, as often as asked.
//   market_list {from, price, count?}, market_buy {listing, count, price_seen}, market_cancel {listing},
//   reroll {slot}    (#1998, src/account_contracts.cpp) daily contract `slot` drawn again, once a UTC day, for
//                    contracts.json's daily.reroll_gold (gold row sink:reroll).
//   stash_upgrade {} (#1999, src/account_stash_upgrade.cpp) the next stash upgrade (poses/stash.json): its gold and
//                    items (from the stash, found in raid or not) for its rows; gold row sink:stash_upgrade.
//   market_claim {}           (#1798, src/account_market.cpp; net/market.h's rules) the player market, on
//                    AccountShared's market.
// Each trade writes its gold to the row, tagged sink:buy:<vendor> or source:sale:<vendor>, and its item, tagged buy or
// sale. More ops join this pipeline (#1890 stacks and the free kit); AccountShared is where vendor stock and the
// market's listings will sit (Part 3), empty today.
#pragma once

#include "net/contracts.h"
#include "net/durability.h"
#include "net/journal.h"
#include "net/lobby.h"
#include "net/loyalty.h"
#include "net/market.h"

#include <map>
#include <nlohmann/json.hpp>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace net {

struct SaveRules;

// What the account ops know of an item (items.json): its value in gold, tier (0: none), class ("" none, "any"), slot
// ("none": a valuable) and kind (weapon, armour, potion, valuable, key: the sort's order, #1890).
struct TradeItem {
	int64_t value = 0;
	int32_t tier = 0;
	std::string owner;
	std::string slot;
	std::string kind;
};

// A vendor as Trader._row builds it from merchants.json: listed (its stock of items its specialty takes, in order),
// stock (what of it is for sale: in trader_stock, priced, of a tier it sells), deals (what it buys: its deals of
// items its specialty takes, and what it lists), sells_tiers (empty: every tier).
// #1997: a barter: the vendor gives one `gives` for the items `takes` (id and count), from loyalty level `loyalty`.
struct Barter {
	std::string gives;
	std::vector<std::pair<std::string, int32_t>> takes;
	int32_t loyalty = 2;
};

// #1999: a stash upgrade (poses/stash.json): `rows` more rows of the stash for `gold` and `items` (id, count).
struct StashUpgrade {
	uint32_t rows = 0;
	int64_t gold = 0;
	std::vector<std::pair<std::string, int32_t>> items;
};
struct StashRules {
	bool loaded = false;    // without stash.json the stash is raid.json's stash_slots for every save
	uint32_t base = 0;      // raid.json's stash_slots
	uint32_t columns = 12;  // a row's slots
	uint32_t max_slots = 0; // base and every upgrade
	std::vector<StashUpgrade> upgrades; // in the order they are made
};

struct Vendor {
	std::vector<std::string> listed;
	std::vector<std::string> stock;
	std::set<std::string> deals;
	std::vector<int32_t> sells_tiers;
	std::vector<Barter> barters; // #1997: merchants.json's "barter", in order
	std::map<std::string, int32_t> requisition_levels; // Weapon ID to minimum class level.
};

// The words the refusals name things by (items.json's "name" by id, expedition/classes.json's "label" by class id),
// and the trader's facts (#1891): the items, items.json's sell_rate_permille and the vendors by id.
struct AccountRules {
	std::map<std::string, std::string> item_names;
	std::map<std::string, std::string> class_labels;
	std::map<std::string, TradeItem> items;
	int32_t sell_rate_permille = 0;
	std::map<std::string, Vendor> vendors;
	MarketRules market; // #1798: poses/market.json (not loaded: no market on this server)
	LoyaltyRules loyalty; // #1996: merchants.json's loyalty block (net/loyalty.h)
	DurabilityRules durability; // #1995: poses/durability.json (net/durability.h)
	ContractRules contracts; // #1998: poses/contracts.json and tasks.json (net/contracts.h)
	StashRules stash; // #1999: poses/stash.json (src/account_stash_upgrade.cpp)
};
// #1999: stash.json and raid.json's stash_slots into out; no stash.json leaves it not loaded. False (err) on a bad
// upgrade, an unknown item, or a max_slots that is not the base and every upgrade's rows.
bool load_stash_rules(const std::string &poses_dir, const std::map<std::string, TradeItem> &items, StashRules &out,
		std::string &err);
// #1999: the stash slots `save` may use: raid.json's stash_slots and each upgrade made (its stash_upgrades), at most
// the stash field's capacity; the field's capacity without stash.json.
uint32_t stash_capacity(const SaveRules &rules, const nlohmann::json &save);
// Reads them from `poses_dir` (items.json, expedition/classes.json, merchants.json); false (err) when a file is
// missing, an entry lacks its id or its word, a vendor has no string id or is listed twice, or a number is out of
// range.
bool load_account_rules(const std::string &poses_dir, AccountRules &out, std::string &err);

// The state the saves share (Part 3), and the time: the market's listings and mailboxes (#1798; null without a
// market), vendor restocks later. A market op changes `market`; apply() commits it only with the save.
struct AccountShared {
	MarketState *market = nullptr;
	int64_t now_s = 0;
};

// The one price function (#1891, docs/architecture-progression.md Part 3): what vendor `vendor` asks for item `item`
// (buy: its items.json value) and pays for one (sell: floor(value x sell_rate_permille / 1000)); 0 is "not traded".
// Nothing else in netcode/ computes a price: loyalty and restock limits (docs/design/economy-plan.md) change this
// function only.
struct Quote {
	int64_t buy = 0;
	int64_t sell = 0;
};
Quote quote(const AccountRules &rules, const nlohmann::json &save, const AccountShared &shared, const std::string &vendor,
		const std::string &item);

namespace account {

// The refusals that are not an op's own.
inline constexpr const char *kUnknownOp = "That cannot be done here.";
inline constexpr const char *kBadArgs = "That request is not understood.";

// Applies `op` to `save` (a save that passed check_save): "" and `save` changed (a swap of two slots, or nothing for
// a move onto itself), the items it moved added to `row` (each a pair of deltas, out then in, tagged "move"); else
// the refusal in words with `save` and `row` untouched.
std::string apply(const SaveRules &rules, AccountShared &shared, nlohmann::json &save, const AccountOp &op,
		JournalRow &row);

} // namespace account

} // namespace net
