// The trader on the server (#1891): buy, sell and the one price function, quote. See net/account.h; the rules and words
// are game/menu/trader.gd's, which stays offline's until #1895.
#include "net/account.h"
#include "net/save_rows.h"

#include "account_detail.h"
#include "saves_detail.h"

#include "combat/balance.h"
#include "combat/replay.h"

#include <algorithm>

namespace net {

using account_detail::Location;
using nlohmann::json;

namespace {

// trader.gd's refusals, word for word.
constexpr const char *kShort = "Not enough gold.";
constexpr const char *kFull = "Your inventory is full.";
constexpr const char *kNotSold = "This merchant does not sell that.";
constexpr const char *kWrongTier = "This merchant does not sell equipment of that tier.";
constexpr const char *kNoVendor = "There is no such merchant.";
constexpr const char *kNotDealt = "This merchant does not deal in that.";
constexpr const char *kNoPrice = "That has no price yet.";
constexpr const char *kNothing = "There is nothing there to sell.";
constexpr const char *kChanged = "That item is no longer there.";
constexpr const char *kWorn = "Take it off before you sell it.";
constexpr const char *kCannotEquip = "Your class cannot equip this item.";

// poses_dir/rel with poses/balance.json's numbers in it (#2078).
bool read_doc(const std::string &poses_dir, const std::string &rel, json &out, std::string &err) {
	std::string text;
	if (!combat::read_pose_file(poses_dir, rel, text, err)) {
		return false;
	}
	out = json::parse(text, nullptr, false);
	if (!out.is_object()) {
		err = poses_dir + "/" + rel + ": not a JSON object";
		return false;
	}
	return true;
}

// A non-negative integer of `doc` at `key`, `fallback` when absent; false for any other value.
bool whole(const json &doc, const char *key, int64_t fallback, int64_t high, int64_t &out) {
	const auto it = doc.find(key);
	if (it == doc.end()) {
		out = fallback;
		return true;
	}
	if (!it->is_number_integer() || it->get<int64_t>() < 0 || it->get<int64_t>() > high) {
		return false;
	}
	out = it->get<int64_t>();
	return true;
}

// `list`'s ids the items know, each once, in order (Trader._ids).
std::vector<std::string> known_ids(const AccountRules &rules, const json &list) {
	std::vector<std::string> out;
	for (const json &v : list.is_array() ? list : json::array()) {
		if (v.is_string() && rules.items.count(v.get<std::string>()) != 0 &&
				std::find(out.begin(), out.end(), v.get<std::string>()) == out.end()) {
			out.push_back(v.get<std::string>());
		}
	}
	return out;
}

bool tier_sold(const Vendor &v, const std::string &id, const AccountRules &rules) {
	return v.requisition_levels.count(id) != 0 || v.sells_tiers.empty() ||
			std::find(v.sells_tiers.begin(), v.sells_tiers.end(), rules.items.at(id).tier) != v.sells_tiers.end();
}

// SPEC-0033: only a validated requisition can add a weapon outside ordinary vendor tiers.
bool read_requisitions(const AccountRules &rules, const json &list, const std::string &specialty, Vendor &out) {
	if (!list.is_array()) {
		return false;
	}
	for (const auto &req : list) {
		int64_t level = 0, cap = 0;
		if (!req.is_object() || !req.contains("item_id") || !req["item_id"].is_string() ||
				!req.contains("class_id") || req["class_id"] != specialty ||
				!whole(req, "min_class_level", 0, 20, level) || level == 0 ||
				!whole(req, "max_rarity", 4, 4, cap) || cap == 0) {
			return false;
		}
		const auto item = rules.items.find(req["item_id"].get<std::string>());
		if (item == rules.items.end() || item->second.kind != "weapon" || item->second.slot != "weapon" ||
				item->second.owner != specialty ||
				item->second.value <= 0 || item->second.tier < 1 || item->second.tier > cap ||
				!out.requisition_levels.emplace(item->first, static_cast<int32_t>(level)).second) {
			return false;
		}
	}
	return true;
}

// One vendor as Trader._row builds it, from its merchants.json entry; `sold` is items.json's trader_stock.
bool read_vendor(const AccountRules &rules, const json &entry, const std::set<std::string> &sold, Vendor &out) {
	for (const json &t : entry.value("sells_tiers", json::array())) {
		if (!t.is_number_integer() || t.get<int64_t>() < 1 || t.get<int64_t>() > 5) {
			return false;
		}
		out.sells_tiers.push_back(t.get<int32_t>());
	}
	const json specialty_json = entry.value("specialty", json(""));
	const std::string specialty = specialty_json.is_string() ? specialty_json.get<std::string>() : "";
	if (entry.contains("requisitions") && !read_requisitions(rules, entry["requisitions"], specialty, out)) {
		return false;
	}
	const auto accepts = [&rules, &specialty](const std::string &id) {
		const TradeItem &item = rules.items.at(id);
		if (specialty == "provisions") {
			return item.owner == "any" || item.slot == "none";
		}
		return !specialty.empty() && item.owner == specialty;
	};
	for (const std::string &id : known_ids(rules, entry.value("stock", json::array()))) {
		if (accepts(id)) {
			out.listed.push_back(id);
			out.deals.insert(id);
		}
	}
	for (const auto &[id, level] : out.requisition_levels) {
		if (out.deals.insert(id).second) {
			out.listed.push_back(id);
		}
	}
	for (const std::string &id : out.listed) {
		if (out.requisition_levels.count(id) != 0 ||
				(sold.count(id) != 0 && rules.items.at(id).value > 0 && tier_sold(out, id, rules))) {
			out.stock.push_back(id);
		}
	}
	for (const std::string &id : known_ids(rules, entry.value("deals", json::array()))) {
		if (accepts(id)) {
			out.deals.insert(id);
		}
	}
	for (const json &b : entry.value("barter", json::array())) { // #1997
		Barter barter;
		if (!b.is_object() || !b.contains("gives") || !b["gives"].is_string() ||
				rules.items.count(b["gives"].get<std::string>()) == 0 || !b.contains("takes") || !b["takes"].is_array() ||
				b["takes"].empty() || !b.value("loyalty", json(2)).is_number_integer()) {
			return false;
		}
		barter.gives = b["gives"].get<std::string>();
		barter.loyalty = b.value("loyalty", 2);
		for (const json &t : b["takes"]) {
			if (!t.is_object() || !t.contains("id") || !t["id"].is_string() || rules.items.count(t["id"].get<std::string>()) == 0 ||
					!t.value("count", json(1)).is_number_integer() || t.value("count", 1) < 1) {
				return false;
			}
			barter.takes.push_back({t["id"].get<std::string>(), t.value("count", 1)});
		}
		out.barters.push_back(std::move(barter));
	}
	return true;
}

// The stash's first free slot within its capacity; nullopt when it is full.
std::optional<size_t> first_free(const SaveRules &rules, const json &save) {
	const SaveField &f = rules.fields[*rules.stash];
	const json &stash = save[f.name];
	for (size_t i = 0; i < stash_capacity(rules, save); ++i) { // #1999
		if (i >= stash.size() || stash[i].is_null()) {
			return i;
		}
	}
	return std::nullopt;
}

int64_t mastery_level(const json &save, const std::string &hero) {
	const auto profiles = save.find(save_rows::kClasses);
	if (profiles == save.end() || profiles->empty()) {
		return save.value(save_rows::kLevel, int64_t{1}); // Legacy saves only contain the active level.
	}
	const auto profile = profiles->find(hero);
	if (profile == profiles->end() || !profile->is_object()) {
		return 1;
	}
	const auto level = profile->find("level");
	return level != profile->end() && level->is_number_integer() ? level->get<int64_t>() : 1;
}

bool wields(const SaveRules &rules, const json &save, const std::string &id) {
	const std::string played = rules.classes ? save.value(rules.fields[*rules.classes].name, std::string()) : "";
	// The kit knows equip permissions. TradeItem::owner determines merchant stock.
	const auto &classes = save_detail::kit_field(rules).class_of;
	const auto it = classes.find(id);
	return it != classes.end() && !it->second.empty() && (it->second == "any" || it->second == played);
}

} // namespace

bool account_detail::load_trade_rules(const std::string &poses_dir, AccountRules &out, std::string &err) {
	json items;
	json merchants;
	if (!read_doc(poses_dir, "items.json", items, err) || !read_doc(poses_dir, "merchants.json", merchants, err)) {
		return false;
	}
	for (const json &e : items.value("items", json::array())) {
		TradeItem item;
		int64_t tier = 0;
		if (!e.is_object() || !e.contains("id") || !e["id"].is_string() || !whole(e, "value", 0, INT32_MAX, item.value) ||
				!whole(e, "tier", 0, 5, tier)) {
			err = "items.json: an item without a string id, or with a value or tier out of range";
			return false;
		}
		item.tier = static_cast<int32_t>(tier);
		item.owner = e.value("class", json("")).is_string() ? e.value("class", std::string()) : "";
		item.slot = e.value("slot", json("")).is_string() ? e.value("slot", std::string()) : "";
		item.kind = e.value("kind", json("")).is_string() ? e.value("kind", std::string()) : ""; // #1890: the sort
		out.items[e["id"].get<std::string>()] = std::move(item);
	}
	int64_t rate = 0;
	if (!whole(items, "sell_rate_permille", 0, 1000, rate)) {
		err = "items.json: sell_rate_permille is an integer 0 to 1000";
		return false;
	}
	out.sell_rate_permille = static_cast<int32_t>(rate);
	if (!read_loyalty(merchants, out.loyalty, err)) { // #1996
		return false;
	}
	const std::vector<std::string> stocked = known_ids(out, items.value("trader_stock", json::array()));
	const std::set<std::string> sold(stocked.begin(), stocked.end());
	const auto list = merchants.find("merchants");
	if (list == merchants.end() || !list->is_array()) {
		err = "merchants.json: no merchants list";
		return false;
	}
	for (const json &entry : *list) {
		Vendor vendor;
		if (!entry.is_object() || !entry.contains("id") || !entry["id"].is_string() ||
				out.vendors.count(entry["id"].get<std::string>()) != 0 || !read_vendor(out, entry, sold, vendor)) {
			err = "merchants.json: invalid merchant id, tiers, requisitions or barter";
			return false;
		}
		out.vendors[entry["id"].get<std::string>()] = std::move(vendor);
	}
	return true;
}

Quote quote(const AccountRules &rules, const json &save, const AccountShared &, const std::string &vendor,
		const std::string &item) {
	const auto it = rules.items.find(item);
	if (it == rules.items.end() || rules.vendors.count(vendor) == 0) {
		return {};
	}
	// #1996: the vendor buys at its loyalty level's rate
	const int32_t rate = rules.loyalty.loaded
			? rules.loyalty.levels[static_cast<size_t>(loyalty_level(rules.loyalty, save, vendor) - 1)].sell_rate_permille
			: rules.sell_rate_permille;
	return {it->second.value, it->second.value * rate / 1000};
}

std::string account_detail::buy(const SaveRules &rules, const AccountShared &shared, json &save, const json &args,
		JournalRow &row) {
	const auto vendor_id = args.find("vendor");
	const auto id_json = args.find("id");
	if (args.size() != 2 || vendor_id == args.end() || id_json == args.end() || !vendor_id->is_string() ||
			!id_json->is_string()) {
		return account::kBadArgs;
	}
	const AccountRules &trade = rules.account;
	const auto vendor = trade.vendors.find(vendor_id->get<std::string>());
	if (vendor == trade.vendors.end()) {
		return kNoVendor;
	}
	const Vendor &v = vendor->second;
	const std::string id = id_json->get<std::string>();
	if (std::find(v.listed.begin(), v.listed.end(), id) == v.listed.end()) {
		return kNotSold;
	}
	if (!tier_sold(v, id, trade)) {
		return kWrongTier;
	}
	const int64_t price = quote(trade, save, shared, vendor->first, id).buy;
	if (price <= 0) {
		return kNoPrice;
	}
	if (std::find(v.stock.begin(), v.stock.end(), id) == v.stock.end()) {
		return kNotSold;
	}
	const TradeItem &item = trade.items.at(id);
	const auto req = v.requisition_levels.find(id);
	if (req != v.requisition_levels.end()) {
		if (!wields(rules, save, id)) {
			return kCannotEquip;
		}
		if (mastery_level(save, item.owner) < req->second) {
			return "Requires " + item.owner + " Mastery Lv " + std::to_string(req->second) + ".";
		}
	} else {
		const int32_t needs = unlock_level(trade.loyalty, item.tier); // #1996
		if (loyalty_level(trade.loyalty, save, vendor->first) < needs) {
			return "Loyalty " + std::to_string(needs) + " needed.";
		}
	}
	if (shared.market != nullptr && stock_left(trade.loyalty, shared.market->restock, id, item.tier, shared.now_s) == 0) {
		const int64_t left_s = std::max<int64_t>(shared.market->restock.at(id).refill_s - shared.now_s, 0);
		return "Sold out: back in " + std::to_string(left_s / 3600) + " h " + std::to_string(left_s % 3600 / 60) + " m.";
	}
	if (req == v.requisition_levels.end() && item.slot != "none" && !wields(rules, save, id)) {
		return kCannotEquip;
	}
	if (save[save_rows::kGold].get<int64_t>() < price) {
		return kShort;
	}
	const std::optional<size_t> slot = first_free(rules, save);
	if (!slot) {
		return kFull;
	}
	const json bought{{"id", id}, {"fir", false}};
	save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() - price;
	put_at(rules, save, Location{Location::Kind::kStash, *slot, {}}, bought);
	if (save.contains(spent_field(vendor->first))) { // #1996: spending is loyalty
		save[spent_field(vendor->first)] = save[spent_field(vendor->first)].get<int64_t>() + price;
	}
	if (shared.market != nullptr) {
		sell_one(trade.loyalty, shared.market->restock, id, item.tier, shared.now_s);
	}
	row.gold.push_back({-price, "sink:buy:" + vendor->first});
	row.items.push_back(save_detail::journal_item(listed(bought), 1, "buy"));
	return {};
}

std::string account_detail::sell(const SaveRules &rules, const AccountShared &shared, json &save, const json &args,
		JournalRow &row) {
	const auto vendor_id = args.find("vendor");
	const auto from_text = args.find("from");
	const auto id_json = args.find("id");
	if (args.size() != (id_json == args.end() ? 2u : 3u) || vendor_id == args.end() || from_text == args.end() ||
			!vendor_id->is_string() || !from_text->is_string() || (id_json != args.end() && !id_json->is_string())) {
		return account::kBadArgs;
	}
	const AccountRules &trade = rules.account;
	const auto vendor = trade.vendors.find(vendor_id->get<std::string>());
	if (vendor == trade.vendors.end()) {
		return kNoVendor;
	}
	const std::string from = from_text->get<std::string>();
	if (from.starts_with("worn:")) {
		return kWorn;
	}
	const std::optional<Location> at = parse_location(rules, save, from);
	const json held = at ? item_at(rules, save, *at) : json();
	if (held.is_null()) {
		return kNothing;
	}
	const std::string id = held["id"].get<std::string>();
	if (id_json != args.end() && id_json->get<std::string>() != id) {
		return kChanged;
	}
	if (vendor->second.deals.count(id) == 0) {
		return kNotDealt;
	}
	const int64_t each = quote(trade, save, shared, vendor->first, id).sell;
	if (each <= 0) {
		return kNoPrice;
	}
	const int64_t gain = each * count_of(held); // #1353: a stack sells whole
	put_at(rules, save, *at, json());
	save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() + gain;
	row.gold.push_back({gain, "source:sale:" + vendor->first});
	row.items.push_back(save_detail::journal_item(listed(held), -1, "sale"));
	return {};
}

} // namespace net
