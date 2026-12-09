// The barter op (#1997; docs/design/economy-plan.md 4.7: from loyalty 2, goods for items, a buyer for every
// material): {vendor, index}. The vendor's barter at `index` (merchants.json "barter") takes its items from the stash,
// found in raid or not, stacks first to last, and gives its item, never found in raid, into the first free stash
// slot. Journal: the items out "barter", the item in "barter".
#include "net/account.h"
#include "net/loyalty.h"

#include "account_detail.h"
#include "saves_detail.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <string>

namespace net {

using nlohmann::json;

std::string account_detail::barter(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	const auto vendor_id = args.find("vendor");
	const auto index = args.find("index");
	if (args.size() != 2 || vendor_id == args.end() || index == args.end() || !vendor_id->is_string() ||
			!index->is_number_unsigned()) {
		return account::kBadArgs;
	}
	const AccountRules &trade = rules.account;
	const auto vendor = trade.vendors.find(vendor_id->get<std::string>());
	if (vendor == trade.vendors.end()) {
		return "There is no such merchant.";
	}
	const size_t i = index->get<size_t>();
	if (i >= vendor->second.barters.size()) {
		return "That trade is not offered.";
	}
	const Barter &b = vendor->second.barters[i];
	if (loyalty_level(trade.loyalty, save, vendor->first) < b.loyalty) {
		return "Loyalty " + std::to_string(b.loyalty) + " needed.";
	}
	if (const std::string refusal = take_items(rules, save, b.takes, "barter", row); !refusal.empty()) {
		return refusal;
	}
	const json &stash = save[rules.fields[*rules.stash].name];
	size_t free = 0;
	while (free < stash.size() && !stash[free].is_null()) {
		++free;
	}
	if (free >= stash_capacity(rules, save)) { // #1999
		return "Your inventory is full.";
	}
	const json given{{"id", b.gives}, {"fir", false}};
	put_at(rules, save, Location{Location::Kind::kStash, free, {}}, given);
	row.items.push_back(save_detail::journal_item(listed(given), 1, "barter"));
	return {};
}

std::string account_detail::take_items(const SaveRules &rules, json &save,
		const std::vector<std::pair<std::string, int32_t>> &takes, const std::string &tag, JournalRow &row) {
	json &stash = save[rules.fields[*rules.stash].name];
	for (const auto &[id, count] : takes) {
		int32_t held = 0;
		for (const json &e : stash) {
			held += e.is_object() && e["id"] == id ? count_of(e) : 0;
		}
		if (held < count) {
			const auto word = rules.account.item_names.find(id);
			return "Not enough " + (word != rules.account.item_names.end() ? word->second : id) + " in your stash.";
		}
	}
	for (const auto &[id, count] : takes) {
		int32_t left = count;
		for (json &e : stash) {
			if (left == 0 || !e.is_object() || e["id"] != id) {
				continue;
			}
			const int32_t n = count_of(e);
			const int32_t taken = std::min(n, left);
			row.items.push_back(save_detail::journal_item(json{{"id", id}, {"fir", e["fir"]}, {"count", taken}}, -1, tag));
			left -= taken;
			if (taken == n) {
				e = json();
			} else if (n - taken > 1) {
				e["count"] = n - taken;
			} else {
				e.erase("count");
			}
		}
	}
	return {};
}

} // namespace net
