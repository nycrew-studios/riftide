// The reroll op (#1998, net/contracts.h): {slot}, a daily contract not done drawn again, once a UTC day, for
// contracts.json's daily.reroll_gold. Gold row sink:reroll.
#include "net/account.h"
#include "net/contracts.h"
#include "net/saves.h"

#include "account_detail.h"

#include <nlohmann/json.hpp>

namespace net {

using nlohmann::json;

std::string account_detail::reroll(const SaveRules &rules, int64_t now_s, json &save, const json &args, JournalRow &row) {
	const auto slot = args.find("slot");
	if (args.size() != 1 || slot == args.end() || !slot->is_number_integer()) {
		return account::kBadArgs;
	}
	const ContractRules &contracts = rules.account.contracts;
	if (!contracts.loaded || contracts.daily.empty()) {
		return "There are no contracts on this server.";
	}
	const std::string refusal =
			reroll_contract(contracts, save.value("name", std::string()), now_s, slot->get<int64_t>(), save);
	if (refusal.empty() && contracts.reroll_gold > 0) {
		row.gold.push_back({-contracts.reroll_gold, "sink:reroll"});
	}
	return refusal;
}

} // namespace net
