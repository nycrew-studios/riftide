// Account requests (#1889): see net/account.h. The trader's ops are in account_trade.cpp (#1891).
#include "net/account.h"

#include "account_detail.h"
#include "saves_detail.h"

#include "combat/raid.h"
#include "combat/replay.h"

#include <cstdio>

namespace net {

using account_detail::Location;
using nlohmann::json;

namespace {

bool read_list(const std::string &path, const char *list, const char *word, std::map<std::string, std::string> &out,
		std::string &err) {
	std::string text;
	if (!combat::read_text_file(path, text, err)) {
		return false;
	}
	const json doc = json::parse(text, nullptr, false);
	const auto entries = doc.is_object() ? doc.find(list) : doc.end();
	if (entries == doc.end() || !entries->is_array()) {
		err = path + ": no " + list + " list";
		return false;
	}
	for (const json &e : *entries) {
		const auto id = e.is_object() ? e.find("id") : e.end();
		const auto value = e.is_object() ? e.find(word) : e.end();
		if (id == e.end() || !id->is_string() || value == e.end() || !value->is_string()) {
			err = path + ": an entry of " + list + " without a string id and " + word;
			return false;
		}
		out[id->get<std::string>()] = value->get<std::string>();
	}
	return true;
}

// The list a stash or bag location indexes.
json &list_of(const SaveRules &rules, json &save, const Location &at) {
	return at.kind == Location::Kind::kStash ? save[rules.fields[*rules.stash].name]
											 : save[save_detail::kit_field(rules).name]["bag"];
}

std::string word_or(const std::map<std::string, std::string> &words, const std::string &key) {
	const auto it = words.find(key);
	return it != words.end() ? it->second : key;
}

// Why `item` may not sit at `at` ("" when it may), as Stash._refusal: the stash takes anything, the bag anything but
// its safe slot (#1999, bag 0: a valuable or a key only); a worn slot one item made for its group, which the save's
// class wields (null always fits).
std::string refusal_in(const SaveRules &rules, const json &save, const json &item, const Location &at) {
	if (!item.is_null() && at.kind == Location::Kind::kBag && at.index == combat::kSafeBagSlot) {
		const auto facts = rules.account.items.find(item["id"].get<std::string>());
		const std::string kind = facts != rules.account.items.end() ? facts->second.kind : "";
		return kind == "valuable" || kind == "key" ? std::string() : "Only a valuable or a key goes in the safe slot.";
	}
	if (item.is_null() || at.kind != Location::Kind::kWorn) {
		return {};
	}
	if (account_detail::count_of(item) > 1) {
		return "A worn slot holds one: split the stack first.";
	}
	const SaveField &kit = save_detail::kit_field(rules);
	const std::string id = item["id"].get<std::string>();
	const auto made_for = kit.slot_of.find(id);
	if (made_for == kit.slot_of.end() ||
			!combat::worn_fits(combat::worn_slot_from_name(made_for->second), combat::worn_slot_from_name(at.slot))) {
		return "That does not go in the " + at.slot + " slot.";
	}
	const std::string played = rules.classes ? save.value(rules.fields[*rules.classes].name, std::string()) : "";
	const auto of = kit.class_of.find(id);
	if (of == kit.class_of.end() || (of->second != "any" && of->second != played)) {
		char text[256];
		std::snprintf(text, sizeof text, "A %s cannot wield the %s.", word_or(rules.account.class_labels, played).c_str(),
				rules.account.item_names.count(id) != 0 ? rules.account.item_names.at(id).c_str() : "");
		return text;
	}
	return {};
}

std::string move_op(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	const auto from_text = args.find("from");
	const auto to_text = args.find("to");
	if (args.size() != 2 || from_text == args.end() || to_text == args.end() || !from_text->is_string() ||
			!to_text->is_string()) {
		return account::kBadArgs;
	}
	return account_detail::move(rules, save, from_text->get<std::string>(), to_text->get<std::string>(), row);
}

} // namespace

std::string account_detail::refusal(const SaveRules &rules, const json &save, const json &item, const Location &at) {
	return refusal_in(rules, save, item, at);
}

std::string account_detail::move(const SaveRules &rules, json &save, const std::string &from_text,
		const std::string &to_text, JournalRow &row) {
	const std::optional<Location> from = account_detail::parse_location(rules, save, from_text);
	const std::optional<Location> to = account_detail::parse_location(rules, save, to_text);
	if (!from || !to) {
		return "There is no such slot.";
	}
	if (from_text == to_text) {
		return {};
	}
	const json a = account_detail::item_at(rules, save, *from);
	const json b = account_detail::item_at(rules, save, *to);
	if (a.is_null()) {
		return "There is nothing there to move.";
	}
	if (same_item(a, b) && stack_of(rules, a["id"].get<std::string>()) > 1) { // Stash.move: a merge (#1890)
		return put(rules, save, from_text, to_text, 0, row);
	}
	std::string why = refusal_in(rules, save, a, *to);
	if (!why.empty()) {
		return why;
	}
	if (!refusal_in(rules, save, b, *from).empty()) {
		return "The item there does not go in the " + from->slot + " slot.";
	}
	account_detail::put_at(rules, save, *to, a);
	account_detail::put_at(rules, save, *from, b);
	for (const json *item : {&a, &b}) {
		if (!item->is_null()) {
			row.items.push_back(save_detail::journal_item(account_detail::listed(*item), -1, "move"));
			row.items.push_back(save_detail::journal_item(account_detail::listed(*item), 1, "move"));
		}
	}
	return {};
}

std::optional<Location> account_detail::parse_location(const SaveRules &rules, const json &save, std::string_view text) {
	const size_t colon = text.find(':');
	if (colon == std::string_view::npos) {
		return std::nullopt;
	}
	const std::string_view kind = text.substr(0, colon);
	const std::string_view which = text.substr(colon + 1);
	const SaveField &kit = save_detail::kit_field(rules);
	Location out;
	if (kind == "worn") {
		for (const std::string &slot : kit.worn) {
			if (slot == which) {
				out.kind = Location::Kind::kWorn;
				out.slot = slot;
				return out;
			}
		}
		return std::nullopt;
	}
	if ((kind != "stash" && kind != "bag") || (kind == "stash" && !rules.stash) || which.empty() || which.size() > 9) {
		return std::nullopt;
	}
	for (const char c : which) {
		if (c < '0' || c > '9') {
			return std::nullopt;
		}
		out.index = out.index * 10 + static_cast<size_t>(c - '0');
	}
	out.kind = kind == "stash" ? Location::Kind::kStash : Location::Kind::kBag;
	const uint32_t capacity = kind == "stash" ? stash_capacity(rules, save) : kit.capacity; // #1999
	return out.index < capacity ? std::optional<Location>(out) : std::nullopt;
}

json account_detail::item_at(const SaveRules &rules, json &save, const Location &at) {
	if (at.kind == Location::Kind::kWorn) {
		return save[save_detail::kit_field(rules).name]["worn"][at.slot];
	}
	const json &list = list_of(rules, save, at);
	return at.index < list.size() ? list[at.index] : json();
}

void account_detail::put_at(const SaveRules &rules, json &save, const Location &at, const json &item) {
	if (at.kind == Location::Kind::kWorn) {
		save[save_detail::kit_field(rules).name]["worn"][at.slot] = item;
		return;
	}
	json &list = list_of(rules, save, at);
	while (list.size() <= at.index) {
		list.push_back(nullptr);
	}
	list[at.index] = item;
	while (!list.empty() && list.back().is_null()) {
		list.erase(list.size() - 1);
	}
}

int32_t account_detail::count_of(const json &item) {
	return item.is_object() && item.contains("count") ? item["count"].get<int32_t>() : 1;
}

json account_detail::listed(const json &item) {
	return json{{"id", item["id"]}, {"fir", item["fir"]}, {"count", count_of(item)}};
}

bool load_account_rules(const std::string &poses_dir, AccountRules &out, std::string &err) {
	AccountRules rules;
	if (!read_list(poses_dir + "/items.json", "items", "name", rules.item_names, err) ||
			!read_list(poses_dir + "/expedition/classes.json", "classes", "label", rules.class_labels, err) ||
			!account_detail::load_trade_rules(poses_dir, rules, err) ||
			!load_market_rules(poses_dir, rules.market, err) || // #1798
			!load_durability_rules(poses_dir, rules.durability, err) || // #1995
			!load_stash_rules(poses_dir, rules.items, rules.stash, err)) { // #1999
		return false;
	}
	std::set<std::string> vendors; // #1998
	std::set<std::string> items;
	for (const auto &[id, v] : rules.vendors) {
		vendors.insert(id);
	}
	for (const auto &[id, item] : rules.items) {
		items.insert(id);
	}
	if (!load_contract_rules(poses_dir, vendors, items, rules.contracts, err)) {
		return false;
	}
	out = std::move(rules);
	return true;
}

std::string account::apply(const SaveRules &rules, AccountShared &shared, json &save, const AccountOp &op,
		JournalRow &row) {
	const json args = json::parse(op.args, nullptr, false);
	if (!args.is_object()) {
		return kBadArgs;
	}
	json changed = save;
	JournalRow rows = row;
	MarketState market = shared.market != nullptr ? *shared.market : MarketState(); // #1798: committed with the save
	AccountShared trial{shared.market != nullptr ? &market : nullptr, shared.now_s};
	std::string refusal;
	if (op.op == "move") {
		refusal = move_op(rules, changed, args, rows);
	} else if (op.op == "put" || op.op == "quick" || op.op == "sort" || op.op == "free_kit") { // #1890
		refusal = account_detail::stash_op(rules, changed, op.op, args, rows);
	} else if (op.op == "buy") {
		refusal = account_detail::buy(rules, trial, changed, args, rows); // #1996: a restock is committed with the save
	} else if (op.op == "repair") { // #1995
		refusal = account_detail::repair(rules, changed, args, rows);
	} else if (op.op == "barter") { // #1997
		refusal = account_detail::barter(rules, changed, args, rows);
	} else if (op.op == "reroll") { // #1998
		refusal = account_detail::reroll(rules, shared.now_s, changed, args, rows);
	} else if (op.op == "stash_upgrade") { // #1999
		refusal = account_detail::stash_upgrade(rules, changed, args, rows);
	} else if (op.op == "sell") {
		refusal = account_detail::sell(rules, shared, changed, args, rows);
	} else if (op.op.starts_with("market_")) {
		refusal = account_detail::market_op(rules, trial, changed, op.op, args, rows);
	} else {
		return kUnknownOp;
	}
	if (refusal.empty()) {
		save = std::move(changed);
		row = std::move(rows);
		if (shared.market != nullptr) {
			*shared.market = std::move(market);
		}
	}
	return refusal;
}

} // namespace net
