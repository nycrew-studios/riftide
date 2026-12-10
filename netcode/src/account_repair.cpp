// Direct Gold scrapping (GDD v1.1: crafting-free scrap replacing legacy repair decay).
#include "net/account.h"
#include "net/durability.h"
#include "net/save_rows.h"

#include "account_detail.h"
#include "saves_detail.h"

#include <nlohmann/json.hpp>

namespace net {

using nlohmann::json;

std::string account_detail::repair(const SaveRules &, json &, const json &, JournalRow &) {
	return "Gear has no repair decay — scrap unwanted gear for Gold.";
}

std::string account_detail::scrap(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	const auto from = args.find("from");
	if (args.size() != 1 || from == args.end() || !from->is_string()) {
		return account::kBadArgs;
	}
	const std::optional<Location> at = parse_location(rules, save, from->get<std::string>());
	const json item = at ? item_at(rules, save, *at) : json();
	if (item.is_null()) {
		return "There is nothing there to scrap.";
	}
	const std::string id = item["id"].get<std::string>();
	const AccountRules &trade = rules.account;
	const auto facts = trade.items.find(id);
	if (facts == trade.items.end() || facts->second.value <= 0) {
		return "Starter and worthless items yield no Gold scrap.";
	}
	const auto [lives, max_lives] = lives_of(trade.durability, item, item.value("rarity", 1));
	const int32_t armory_tier = static_cast<int32_t>(save.value(save_rows::kHideoutArmoryBench, int64_t{1}));
	const int32_t count = count_of(item);
	const int64_t unit_gold = scrap_gold_value(facts->second.value, std::max(1, lives), max_lives, armory_tier);
	const int64_t total_gold = unit_gold * count;

	put_at(rules, save, *at, json());
	save[save_rows::kGold] = save.value(save_rows::kGold, int64_t{0}) + total_gold;
	row.gold.push_back({total_gold, "source:scrap"});
	row.items.push_back(save_detail::journal_item(listed(item), -1, "scrap"));
	return {};
}

} // namespace net
