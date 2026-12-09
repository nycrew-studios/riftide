// The repair op (#1995, net/durability.h): {vendor, from} where from is stash:n, bag:n or worn:<slot>. The vendor must
// deal in the item; it comes back to its maximum less max_loss_per_repair, for repair_cost of the points it was
// missing. Gold row sink:repair:<vendor>.
#include "net/account.h"
#include "net/durability.h"
#include "net/save_rows.h"

#include "account_detail.h"

#include <nlohmann/json.hpp>

namespace net {

using nlohmann::json;

std::string account_detail::repair(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	const auto vendor_id = args.find("vendor");
	const auto from = args.find("from");
	if (args.size() != 2 || vendor_id == args.end() || from == args.end() || !vendor_id->is_string() ||
			!from->is_string()) {
		return account::kBadArgs;
	}
	const AccountRules &trade = rules.account;
	const auto vendor = trade.vendors.find(vendor_id->get<std::string>());
	if (vendor == trade.vendors.end()) {
		return "There is no such merchant.";
	}
	const std::optional<Location> at = parse_location(rules, save, from->get<std::string>());
	json item = at ? item_at(rules, save, *at) : json();
	if (item.is_null()) {
		return "There is nothing there to repair.";
	}
	const std::string id = item["id"].get<std::string>();
	const auto facts = trade.items.find(id);
	if (facts == trade.items.end() || !wears(trade.durability, facts->second.kind, facts->second.value)) {
		return "That does not wear.";
	}
	if (vendor->second.deals.count(id) == 0) {
		return "This merchant does not deal in that.";
	}
	const auto [now, most] = durability_of(trade.durability, item);
	if (now == most) {
		return "It needs no repair.";
	}
	const int32_t top = most - trade.durability.max_loss_per_repair;
	if (top <= 0) {
		return "It is too worn to repair.";
	}
	const int64_t cost = repair_cost(trade.durability, facts->second.value, most - now);
	if (save[save_rows::kGold].get<int64_t>() < cost) {
		return "Not enough gold.";
	}
	save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() - cost;
	set_durability(trade.durability, item, top, top);
	put_at(rules, save, *at, item);
	if (cost > 0) {
		row.gold.push_back({-cost, "sink:repair:" + vendor->first});
	}
	return {};
}

} // namespace net
