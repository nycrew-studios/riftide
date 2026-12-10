// The account ops' shared helpers (#1889, #1891): a save's slots by location. Not part of the net library's interface.
#pragma once

#include "net/account.h"
#include "net/saves.h"

#include <nlohmann/json.hpp>
#include <optional>
#include <string>
#include <string_view>

namespace net::account_detail {

// A location of the save: a stash or bag slot by index, or a worn slot by name.
struct Location {
	enum class Kind : uint8_t { kStash,
		kBag,
		kWorn };
	Kind kind = Kind::kStash;
	size_t index = 0;
	std::string slot;
};

// "stash:3", "bag:0" or "worn:ring_2" as a slot of `rules`' save; nullopt for anything else.
std::optional<Location> parse_location(const SaveRules &rules, const nlohmann::json &save, std::string_view text);
// The item at `at` (null: empty).
nlohmann::json item_at(const SaveRules &rules, nlohmann::json &save, const Location &at);
// Puts `item` (null: empty) at `at`. A list grows with nulls to reach the slot and loses its trailing nulls after, so
// a save keeps the shape check_save gives it (at most capacity entries; a slot past the end is empty).
void put_at(const SaveRules &rules, nlohmann::json &save, const Location &at, const nlohmann::json &item);
// An item's count: 1 without a count key.
int32_t count_of(const nlohmann::json &item);
// The item as a journal row's {id, fir, count}.
nlohmann::json listed(const nlohmann::json &item);

// Why `item` may not sit at `at` ("" when it may): Stash._refusal (account.cpp).
std::string refusal(const SaveRules &rules, const nlohmann::json &save, const nlohmann::json &item, const Location &at);
// Stash.move from `from` to `to` (locations as text): a swap, or a merge when both hold the same stacking item.
std::string move(const SaveRules &rules, nlohmann::json &save, const std::string &from, const std::string &to,
		JournalRow &row);
// The stash's ops (account_stash.cpp, #1890): put, quick, sort and free_kit, with `op`'s args.
std::string stash_op(const SaveRules &rules, nlohmann::json &save, const std::string &op, const nlohmann::json &args,
		JournalRow &row);
// Stash.put: `want` (0: all) of the stack at `from` onto `to` (combat::stack_move's rule).
std::string put(const SaveRules &rules, nlohmann::json &save, const std::string &from, const std::string &to,
		int32_t want, JournalRow &row);
// Whether two entries are one item for a merge (the same id and found-in-raid mark); an item's stack (1: none).
bool same_item(const nlohmann::json &a, const nlohmann::json &b);
int32_t stack_of(const SaveRules &rules, const std::string &id);

// The trader's ops (account_trade.cpp, #1891): buy {vendor, id} and sell {vendor, from, id?}.
std::string buy(const SaveRules &rules, const AccountShared &shared, nlohmann::json &save, const nlohmann::json &args,
		JournalRow &row);
std::string sell(const SaveRules &rules, const AccountShared &shared, nlohmann::json &save, const nlohmann::json &args,
		JournalRow &row);
// #1995 / Epic 9 (account_repair.cpp): scrap {from} yields direct Gold; repair returns death-only lives notice.
std::string repair(const SaveRules &rules, nlohmann::json &save, const nlohmann::json &args, JournalRow &row);
std::string scrap(const SaveRules &rules, nlohmann::json &save, const nlohmann::json &args, JournalRow &row);
// #1997 (account_barter.cpp): barter {vendor, index}: the vendor's barter at `index` takes its items from the stash
// and gives its item, unmarked.
std::string barter(const SaveRules &rules, nlohmann::json &save, const nlohmann::json &args, JournalRow &row);
// #1998 (account_contracts.cpp): reroll {slot}: the daily contract at `slot` drawn again (net/contracts.h).
std::string reroll(const SaveRules &rules, int64_t now_s, nlohmann::json &save, const nlohmann::json &args,
		JournalRow &row);
// #1997 (account_barter.cpp): `takes` (id, count) out of the stash, found in raid or not, stacks first to last, each
// taken one a journal row tagged `tag`; with too few of one, its refusal in words and nothing taken.
std::string take_items(const SaveRules &rules, nlohmann::json &save,
		const std::vector<std::pair<std::string, int32_t>> &takes, const std::string &tag, JournalRow &row);
// #1999 (account_stash_upgrade.cpp): stash_upgrade {}: the next stash upgrade.
std::string stash_upgrade(const SaveRules &rules, nlohmann::json &save, const nlohmann::json &args, JournalRow &row);
// The market's ops (account_market.cpp, #1798): `op` with its args on `shared`'s market, expired first.
std::string market_op(const SaveRules &rules, AccountShared &shared, nlohmann::json &save, const std::string &op,
		const nlohmann::json &args, JournalRow &row);
// Why `save`'s character may not use the market ("" when they may): the level, a developer (#1798).
std::string market_refusal(const SaveRules &rules, const nlohmann::json &save);
// items.json's and merchants.json's trade facts into `out` (load_account_rules).
bool load_trade_rules(const std::string &poses_dir, AccountRules &out, std::string &err);

} // namespace net::account_detail
