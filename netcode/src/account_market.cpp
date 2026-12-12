// Player Market account ops (#1798 + Epic 9 GDD v1.1): verified_raider, extracted=true, Trade Post caps/tax, Mailbox claim.
#include "net/account.h"
#include "net/durability.h"
#include "net/save_rows.h"

#include "account_detail.h"
#include "saves_detail.h"

#include <algorithm>

namespace net {

using account_detail::Location;
using nlohmann::json;

namespace {

constexpr const char *kDeveloper = "dev-mode";

} // namespace

std::string account_detail::market_refusal(const SaveRules &rules, const json &save) {
	if (save.value("name", std::string()) == kDeveloper) {
		return "Developer characters cannot use the market.";
	}
	if (rules.account.market.require_verified_raider && save.value(save_rows::kVerifiedRaider, int64_t{1}) == 0) {
		return "Verified Raider status required to use the Player Market.";
	}
	if (save.value(save_rows::kLevel, int64_t{1}) < rules.account.market.min_level) {
		return "The market opens at level " + std::to_string(rules.account.market.min_level) + ".";
	}
	return {};
}

namespace {

std::vector<Listing>::iterator find_listing(MarketState &m, const json &args) {
	const auto id = args.find("listing");
	if (id == args.end() || !id->is_number_unsigned()) {
		return m.listings.end();
	}
	return std::find_if(m.listings.begin(), m.listings.end(), [&](const Listing &l) { return l.id == id->get<uint64_t>(); });
}

std::string list_item(const SaveRules &rules, const AccountShared &shared, json &save, const json &args, JournalRow &row) {
	const MarketRules &mr = rules.account.market;
	const auto from = args.find("from");
	const auto price_json = args.find("price");
	const auto count_json = args.find("count");
	if (args.size() != (count_json == args.end() ? 2u : 3u) || from == args.end() || !from->is_string() ||
			price_json == args.end() || !price_json->is_number_integer() ||
			(count_json != args.end() && !count_json->is_number_integer())) {
		return account::kBadArgs;
	}
	const std::optional<Location> at = account_detail::parse_location(rules, save, from->get<std::string>());
	if (!at || at->kind != Location::Kind::kStash) {
		return "List from your stash.";
	}
	const json item = account_detail::item_at(rules, save, *at);
	if (item.is_null()) {
		return "There is nothing there to list.";
	}
	const std::string id = item["id"].get<std::string>();
	if (mr.require_extracted && !is_item_extracted(item)) {
		return "Only Extracted (Found-in-Raid) items can be listed on Player Market.";
	}
	const auto facts = rules.account.items.find(id);
	const int64_t value = facts != rules.account.items.end() ? facts->second.value : 0;
	if (value <= 0 || mr.unlisted.count(id) != 0) {
		return "That cannot be listed.";
	}
	if (facts != rules.account.items.end() && wears(rules.account.durability, facts->second.kind, value) &&
			lives_of(rules.account.durability, item, item.value("rarity", 1)).first <= 0) {
		return "Shattered gear cannot be listed.";
	}
	const int32_t held = account_detail::count_of(item);
	const int64_t count = count_json != args.end() ? count_json->get<int64_t>() : held;
	if (count < 1 || count > held) {
		return "There are not that many.";
	}
	const int64_t price = price_json->get<int64_t>();
	if (price < mr.min_price || price > mr.max_price) {
		return "Price it between " + std::to_string(mr.min_price) + " and " + std::to_string(mr.max_price) + " gold.";
	}
	const int32_t trade_post_tier = static_cast<int32_t>(save.value(save_rows::kHideoutTradePost, int64_t{1}));
	const TradePostTier tp = trade_post_for(mr, trade_post_tier);
	const std::string name = save.value("name", std::string());
	const auto own = std::count_if(shared.market->listings.begin(), shared.market->listings.end(),
			[&](const Listing &l) { return l.seller == name; });
	if (own >= tp.listing_slots) {
		return "All your listing slots are in use.";
	}

	json left = item;
	left.erase("count");
	if (held - count > 1) {
		left["count"] = held - count;
	}
	account_detail::put_at(rules, save, *at, held == count ? json() : left);
	shared.market->listings.push_back(
			{shared.market->next_id++, name, id, static_cast<int32_t>(count), price, shared.now_s,
					held == count ? item.value("uid", 0u) : 0u, true, tp.tax_bps, held == count ? item : json()});
	json listed = account_detail::listed(item);
	listed["count"] = count;
	row.items.push_back(save_detail::journal_item(listed, -1, "market_list"));
	return {};
}

std::string buy_listing(const AccountShared &shared, json &save, const json &args, JournalRow &row) {
	MarketState &m = *shared.market;
	const auto count_json = args.find("count");
	const auto seen = args.find("price_seen");
	if (args.size() != 3 || count_json == args.end() || !count_json->is_number_integer() || seen == args.end() ||
			!seen->is_number_integer() || !args.contains("listing")) {
		return account::kBadArgs;
	}
	const auto it = find_listing(m, args);
	if (it == m.listings.end()) {
		return "That listing is gone.";
	}
	const std::string name = save.value("name", std::string());
	if (it->seller == name) {
		return "That is your own listing.";
	}
	const int64_t count = count_json->get<int64_t>();
	if (count < 1 || count > it->count) {
		return "There are not that many.";
	}
	if (seen->get<int64_t>() != it->price) {
		return "The price changed.";
	}
	const int64_t cost = it->price * count;
	if (save[save_rows::kGold].get<int64_t>() < cost) {
		return "Not enough gold.";
	}
	const int64_t tax = (cost * it->tax_bps) / 10000;
	const int64_t seller_net = std::max<int64_t>(0, cost - tax);
	save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() - cost;
	// Buyer receives item as non-Extracted (`fir = false`) in mailbox so items cannot be flipped on Market.
	m.mail[name].push_back({m.next_id++, it->item, false, static_cast<int32_t>(count), 0, shared.now_s, "bought",
			count == it->count ? it->uid : 0u, count == it->count ? it->snapshot : json()});
	m.mail[it->seller].push_back({m.next_id++, "", false, 0, seller_net, shared.now_s, "sold", 0u});
	row.gold.push_back({-cost, "sink:market_purchase"});
	it->count -= static_cast<int32_t>(count);
	if (it->count == 0) {
		m.listings.erase(it);
	}
	return {};
}

std::string cancel_listing(const AccountShared &shared, const json &save, const json &args) {
	MarketState &m = *shared.market;
	if (args.size() != 1) {
		return account::kBadArgs;
	}
	const auto it = find_listing(m, args);
	if (it == m.listings.end()) {
		return "That listing is gone.";
	}
	if (it->seller != save.value("name", std::string())) {
		return "That is not your listing.";
	}
	m.mail[it->seller].push_back({m.next_id++, it->item, true, it->count, 0, shared.now_s, "cancelled", it->uid, it->snapshot});
	m.listings.erase(it);
	return {};
}

std::string claim_mail(const SaveRules &rules, const AccountShared &shared, json &save, const json &args, JournalRow &row) {
	if (!args.empty()) {
		return account::kBadArgs;
	}
	auto box = shared.market->mail.find(save.value("name", std::string()));
	if (box == shared.market->mail.end() || box->second.empty()) {
		return "Your mailbox is empty.";
	}
	const SaveField &stash = rules.fields[*rules.stash];
	std::vector<MailEntry> kept;
	for (const MailEntry &e : box->second) {
		if (e.gold > 0) {
			save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() + e.gold;
			row.gold.push_back({e.gold, "source:market_proceeds"});
			continue;
		}
		const json &list = save[stash.name];
		size_t free = 0;
		while (free < list.size() && !list[free].is_null()) {
			++free;
		}
		if (free >= stash_capacity(rules, save)) {
			kept.push_back(e);
			continue;
		}
		// A partial sale may have reduced the stack. A purchase always clears both market marks.
		json item = e.snapshot.is_null() ? json::object() : e.snapshot;
		item["id"] = e.item;
		item["fir"] = e.fir;
		item["extracted"] = e.fir;
		item.erase("count");
		if (e.count > 1) {
			item["count"] = e.count;
		}
		if (e.uid != 0) {
			item["uid"] = e.uid;
			const auto dur = shared.market->durability.find(e.uid);
			if (dur != shared.market->durability.end()) {
				if (e.snapshot.is_null()) {
					item["dur"] = dur->second;
				}
				shared.market->durability.erase(dur);
			}
		}
		account_detail::put_at(rules, save, Location{Location::Kind::kStash, free, {}}, item);
		row.items.push_back(save_detail::journal_item(account_detail::listed(item), 1, "market_" + e.why));
	}
	box->second = std::move(kept);
	if (box->second.empty()) {
		shared.market->mail.erase(box);
	}
	return {};
}

} // namespace

std::string account_detail::market_op(const SaveRules &rules, AccountShared &shared, json &save, const std::string &op,
		const json &args, JournalRow &row) {
	if (!rules.account.market.loaded || shared.market == nullptr) {
		return "The market is closed.";
	}
	if (const std::string refused = market_refusal(rules, save); !refused.empty()) {
		return refused;
	}
	if (op == "market_list") {
		return list_item(rules, shared, save, args, row);
	}
	if (op == "market_buy") {
		return buy_listing(shared, save, args, row);
	}
	if (op == "market_cancel") {
		return cancel_listing(shared, save, args);
	}
	if (op == "market_claim") {
		return claim_mail(rules, shared, save, args, row);
	}
	return account::kUnknownOp;
}

} // namespace net
