// Account requests (#1889): see net/account.h. The trader's ops are in account_trade.cpp (#1891).
#include "net/account.h"
#include "net/save_rows.h"

#include "account_detail.h"
#include "saves_detail.h"

#include "combat/phase1_contract.h"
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

// #1999 / GDD v1.1: Safe Pocket (slots 0..safe_pocket_slots-1) prohibits weapons & armor; stash takes anything;
// worn slots take matching class gear.
std::string refusal_in(const SaveRules &rules, const json &save, const json &item, const Location &at) {
	const size_t safe_slots = static_cast<size_t>(
			std::max<int64_t>(1, std::min<int64_t>(combat::phase1::kMaxSafePocketSlots,
										 save.value(save_rows::kSafePocketSlots, int64_t{1}))));
	if (!item.is_null() && at.kind == Location::Kind::kBag && at.index < safe_slots) {
		const auto facts = rules.account.items.find(item["id"].get<std::string>());
		const std::string kind = facts != rules.account.items.end() ? facts->second.kind : "";
		const bool allowed = kind == "valuable" || kind == "key" ||
				(at.index > 0 && (kind == "potion" || kind == "consumable" || kind == "utility"));
		return allowed ? std::string() : "Only a valuable or a key goes in the safe slot.";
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

std::string canonical_cid(std::string_view raw) {
	if (raw == "player" || raw == "sword" || raw == "swordmaster") return "sword";
	if (raw == "z_archer" || raw == "archer" || raw == "ranger") return "archer";
	if (raw == "wizard" || raw == "mage") return "wizard";
	return {};
}

std::string switch_hero_op(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	const auto cls_it = args.find("class");
	if (args.size() != 1 || cls_it == args.end() || !cls_it->is_string()) {
		return account::kBadArgs;
	}
	const std::string target = canonical_cid(cls_it->get<std::string>());
	if (target.empty()) {
		return "Unknown Hero class.";
	}
	const std::string cls_field = rules.classes ? rules.fields[*rules.classes].name : std::string("class");
	const std::string old_cls = canonical_cid(save.value(save_rows::kActiveClassId, save.value(cls_field, std::string("sword"))));
	const std::string old = old_cls.empty() ? std::string("sword") : old_cls;
	const SaveField &kit = save_detail::kit_field(rules);
	json &active_kit = save[kit.name];

	if (!save.contains(save_rows::kClasses) || !save[save_rows::kClasses].is_object()) {
		save[save_rows::kClasses] = json::object();
	}
	json &classes = save[save_rows::kClasses];
	// Persist outgoing class mannequin (worn + belt + mastery).
	const int64_t cur_xp = save.value(save_rows::kXp, int64_t{0});
	const int64_t prev_mastery = classes.value(old, json::object()).value("mastery_xp", int64_t{0});
	classes[old] = json{
			{"level", save.value(save_rows::kLevel, int64_t{1})},
			{"xp", cur_xp},
			{"mastery_xp", std::max(prev_mastery, cur_xp)},
			{"skin_id", classes.value(old, json::object()).value("skin_id", std::string())},
			{"worn", active_kit.value("worn", json::object())},
			{"belt", active_kit.value("belt", json::array())},
	};
	if (old == target) {
		save[cls_field] = target;
		save[save_rows::kActiveClassId] = target;
		return {};
	}

	// Auto-deposit class_bag items (past Safe Pocket slots) into Shared Vault on hero switch.
	if (rules.stash) {
		const size_t safe_slots = static_cast<size_t>(
				std::max<int64_t>(1, std::min<int64_t>(combat::phase1::kMaxSafePocketSlots,
											 save.value(save_rows::kSafePocketSlots, int64_t{1}))));
		json &bag = active_kit["bag"];
		json &stash = save[rules.fields[*rules.stash].name];
		const size_t cap = stash_capacity(rules, save);
		for (size_t i = safe_slots; i < bag.size(); ++i) {
			if (bag[i].is_null()) continue;
			size_t free = 0;
			while (free < stash.size() && !stash[free].is_null()) ++free;
			if (free >= cap) {
				return "Your Shared Vault is full: clear a slot before switching heroes.";
			}
			while (stash.size() <= free) stash.push_back(nullptr);
			stash[free] = bag[i];
			row.items.push_back(save_detail::journal_item(account_detail::listed(bag[i]), -1, "hero_switch_stash"));
			row.items.push_back(save_detail::journal_item(account_detail::listed(bag[i]), 1, "hero_switch_stash"));
			bag[i] = nullptr;
		}
		while (!bag.empty() && bag.back().is_null()) bag.erase(bag.size() - 1);
	}

	// Load target class mannequin (preserving Safe Pocket on bag).
	const json target_cls = classes.value(target, json::object());
	json next_kit = save_detail::empty_kit(kit);
	next_kit["bag"] = active_kit.value("bag", json::array());
	if (target_cls.contains("worn") && target_cls["worn"].is_object()) {
		for (const std::string &slot : kit.worn) {
			next_kit["worn"][slot] = target_cls["worn"].value(slot, json());
		}
	}
	if (target_cls.contains("belt") && target_cls["belt"].is_array()) {
		next_kit["belt"] = target_cls["belt"];
	}
	active_kit = std::move(next_kit);
	save[save_rows::kLevel] = std::max<int64_t>(1, std::min<int64_t>(20, target_cls.value("level", int64_t{1})));
	save[save_rows::kXp] = std::max<int64_t>(0, target_cls.value("xp", int64_t{0}));
	save[cls_field] = target;
	save[save_rows::kActiveClassId] = target;
	if (!classes.contains(target)) {
		classes[target] = json{{"level", 1}, {"xp", 0}, {"mastery_xp", 0}, {"worn", active_kit["worn"]},
				{"belt", active_kit["belt"]}};
	}
	return {};
}

std::string upgrade_station_op(json &save, const json &args, JournalRow &row) {
	const auto st = args.find("station");
	if (args.size() != 1 || st == args.end() || !st->is_string()) {
		return account::kBadArgs;
	}
	const std::string id = st->get<std::string>();
	const char *key = nullptr;
	if (id == "vault") key = save_rows::kHideoutVault;
	else if (id == "ward_shrine") key = save_rows::kHideoutWardShrine;
	else if (id == "armory_bench") key = save_rows::kHideoutArmoryBench;
	else if (id == "trade_post") key = save_rows::kHideoutTradePost;
	else if (id == "apothecary") key = save_rows::kHideoutApothecary;
	else if (id == "scout_roost") key = save_rows::kHideoutScoutRoost;
	else return "Unknown Sanctuary station.";

	const int64_t cur = save.value(key, int64_t{1});
	if (cur >= 3) {
		return "That Sanctuary station is already at max tier.";
	}
	const int64_t cost = cur == 1 ? 500 : 1500;
	if (save.value(save_rows::kGold, int64_t{0}) < cost) {
		return "Not enough gold.";
	}
	save[save_rows::kGold] = save.value(save_rows::kGold, int64_t{0}) - cost;
	save[key] = cur + 1;
	if (id == "ward_shrine") {
		save[save_rows::kSafePocketSlots] = std::min<int64_t>(combat::phase1::kMaxSafePocketSlots, cur + 1);
	}
	row.gold.push_back({-cost, "sink:hideout:" + id});
	return {};
}

std::string charter_kit_op(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	if (!args.empty()) {
		return account::kBadArgs;
	}
	const SaveField &kit = save_detail::kit_field(rules);
	json &worn = save[kit.name]["worn"];
	bool added = false;
	const std::string cls = rules.classes ? save.value(rules.fields[*rules.classes].name, std::string("sword")) : "sword";
	if (worn["weapon"].is_null()) {
		const std::string wid = cls == "archer" ? "delvers_shortbow" : (cls == "wizard" ? "lampwood_staff" : "charter_sword");
		if (rules.account.items.count(wid) != 0) {
			const json item{{"id", wid}, {"fir", false}, {"extracted", false}, {"origin", "charter"}};
			worn["weapon"] = item;
			row.items.push_back(save_detail::journal_item(account_detail::listed(item), 1, "source:charter_kit"));
			added = true;
		}
	}
	if (worn.contains("body") && worn["body"].is_null()) {
		const std::string cid = cls == "archer" ? "delvers_jack" : (cls == "wizard" ? "wayfarer_mage_body" : "charter_jack");
		if (rules.account.items.count(cid) != 0) {
			const json item{{"id", cid}, {"fir", false}, {"extracted", false}, {"origin", "charter"}};
			worn["body"] = item;
			row.items.push_back(save_detail::journal_item(account_detail::listed(item), 1, "source:charter_kit"));
			added = true;
		}
	}
	return added ? std::string() : std::string("Charter weapon and chest are already equipped.");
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
	} else if (op.op == "charter_kit") {
		refusal = charter_kit_op(rules, changed, args, rows);
	} else if (op.op == "switch_hero") {
		refusal = switch_hero_op(rules, changed, args, rows);
	} else if (op.op == "upgrade_station") {
		refusal = upgrade_station_op(changed, args, rows);
	} else if (op.op == "buy") {
		refusal = account_detail::buy(rules, trial, changed, args, rows); // #1996: a restock is committed with the save
	} else if (op.op == "repair") { // #1995
		refusal = account_detail::repair(rules, changed, args, rows);
	} else if (op.op == "scrap") {
		refusal = account_detail::scrap(rules, changed, args, rows);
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
