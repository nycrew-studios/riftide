// The player market's numbers, state and pure rules (#1798): see net/market.h.
#include "net/market.h"

#include "combat/balance.h"
#include "combat/replay.h"
#include "saves_detail.h"

#include <algorithm>

namespace net {

using nlohmann::json;

namespace {

constexpr int64_t kHourS = 3600;
constexpr int64_t kDayS = 24 * kHourS;

// Before #81 the market stored only the uid and a separate durability record.
bool read_snapshot(const json &entry, const std::string &item, uint32_t uid, json &out) {
	const auto snapshot = entry.find("snapshot");
	if (snapshot == entry.end()) {
		return true;
	}
	if (item.empty() || !snapshot->is_object() || !snapshot->contains("id") || (*snapshot)["id"] != item ||
			!snapshot->contains("fir") || !(*snapshot)["fir"].is_boolean() || !save_detail::item_extras_ok(*snapshot) ||
			snapshot->value("uid", 0u) != uid) {
		return false;
	}
	out = *snapshot;
	return true;
}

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

bool whole(const json &doc, const char *key, int64_t low, int64_t &out, std::string &err) {
	const auto it = doc.find(key);
	if (it == doc.end() || !it->is_number_integer() || it->get<int64_t>() < low) {
		err = std::string("market.json: ") + key + " is a whole number at least " + std::to_string(low);
		return false;
	}
	out = it->get<int64_t>();
	return true;
}

} // namespace

bool load_market_rules(const std::string &poses_dir, MarketRules &out, std::string &err) {
	json market;
	json items;
	if (!read_doc(poses_dir, "market.json", market, err) || !read_doc(poses_dir, "items.json", items, err)) {
		return false;
	}
	MarketRules r;
	const bool numbers = whole(market, "min_level", 1, r.min_level, err) && whole(market, "min_price", 1, r.min_price, err) &&
			whole(market, "max_price", 1, r.max_price, err) && whole(market, "min_fee", 0, r.min_fee, err) &&
			whole(market, "fee_permille", 0, r.fee_permille, err) &&
			whole(market, "overprice_threshold", 0, r.overprice_threshold, err) &&
			whole(market, "overprice_fee_permille", 0, r.overprice_fee_permille, err) &&
			whole(market, "listing_slots", 1, r.listing_slots, err) && whole(market, "listing_hours", 1, r.listing_hours, err) &&
			whole(market, "mailbox_days", 1, r.mailbox_days, err) &&
			whole(market, "mailbox_warn_days", 0, r.mailbox_warn_days, err);
	if (!numbers) {
		return false;
	}
	if (r.min_price > r.max_price || r.mailbox_warn_days >= r.mailbox_days) {
		err = "market.json: min_price over max_price, or mailbox_warn_days not under mailbox_days";
		return false;
	}
	r.require_verified_raider = market.value("require_verified_raider", true);
	r.require_extracted = market.value("require_extracted", true);
	if (market.contains("trade_post_tiers") && market["trade_post_tiers"].is_array() &&
			!market["trade_post_tiers"].empty()) {
		r.trade_post_tiers.clear();
		for (const json &tp : market["trade_post_tiers"]) {
			if (!tp.is_object()) continue;
			TradePostTier t;
			t.tier = tp.value("tier", 1);
			t.listing_slots = std::max<int64_t>(1, tp.value("listing_slots", int64_t{2}));
			t.tax_bps = std::clamp<int64_t>(tp.value("tax_bps", int64_t{1500}), 0, 5000);
			r.trade_post_tiers.push_back(t);
		}
	}
	for (const json &item : items.value("items", json::array())) {
		if (item.is_object() && item.value("market", true) == false && item.contains("id")) {
			r.unlisted.insert(item["id"].get<std::string>());
		}
	}
	r.loaded = true;
	out = std::move(r);
	return true;
}

TradePostTier trade_post_for(const MarketRules &rules, int32_t tier) {
	const int32_t clamped = std::clamp(tier, 1, 3);
	for (const TradePostTier &t : rules.trade_post_tiers) {
		if (t.tier == clamped) return t;
	}
	return clamped == 3 ? TradePostTier{3, 10, 600} : (clamped == 2 ? TradePostTier{2, 5, 1000} : TradePostTier{1, 2, 1500});
}

int64_t trade_post_tax_gold(const MarketRules &rules, int64_t gross_gold, int32_t tier) {
	if (gross_gold <= 0) return 0;
	const int64_t bps = trade_post_for(rules, tier).tax_bps;
	return (gross_gold * bps) / 10000;
}

bool is_item_extracted(const json &item) {
	if (!item.is_object()) return false;
	if (item.contains("extracted")) {
		return item["extracted"] == true;
	}
	return item.value("fir", false);
}

bool operator==(const Listing &a, const Listing &b) {
	return a.id == b.id && a.seller == b.seller && a.item == b.item && a.count == b.count && a.price == b.price &&
			a.listed_s == b.listed_s && a.uid == b.uid && a.extracted == b.extracted && a.tax_bps == b.tax_bps &&
			a.snapshot == b.snapshot;
}

bool operator==(const MailEntry &a, const MailEntry &b) {
	return a.id == b.id && a.item == b.item && a.fir == b.fir && a.count == b.count && a.gold == b.gold &&
			a.at_s == b.at_s && a.why == b.why && a.uid == b.uid && a.snapshot == b.snapshot;
}

bool operator==(const MarketState &a, const MarketState &b) {
	return a.listings == b.listings && a.mail == b.mail && a.next_id == b.next_id && a.restock == b.restock &&
			a.durability == b.durability;
}

json market_json(const MarketState &state) {
	json listings = json::array();
	for (const Listing &l : state.listings) {
		listings.push_back({{"id", l.id}, {"seller", l.seller}, {"item", l.item}, {"count", l.count}, {"price", l.price},
				{"listed_s", l.listed_s}, {"uid", l.uid}, {"extracted", l.extracted}, {"tax_bps", l.tax_bps}});
		if (!l.snapshot.is_null()) {
			listings.back()["snapshot"] = l.snapshot;
		}
	}
	json mail = json::object();
	for (const auto &[name, entries] : state.mail) {
		json box = json::array();
		for (const MailEntry &e : entries) {
			box.push_back({{"id", e.id}, {"item", e.item}, {"fir", e.fir}, {"count", e.count}, {"gold", e.gold},
					{"at_s", e.at_s}, {"why", e.why}, {"uid", e.uid}});
			if (!e.snapshot.is_null()) {
				box.back()["snapshot"] = e.snapshot;
			}
		}
		mail[name] = std::move(box);
	}
	json restock = json::object(); // #1996
	for (const auto &[id, r] : state.restock) {
		restock[id] = json{{"left", r.left}, {"refill_s", r.refill_s}};
	}
	json durability = json::object(); // #1995
	for (const auto &[uid, dur] : state.durability) {
		durability[std::to_string(uid)] = dur;
	}
	return json{{"listings", std::move(listings)}, {"mail", std::move(mail)}, {"next_id", state.next_id},
			{"restock", std::move(restock)}, {"durability", std::move(durability)}};
}

bool read_market(const json &doc, MarketState &out) {
	if (!doc.is_object() || !doc.contains("listings") || !doc.contains("mail") || !doc.contains("next_id") ||
			!doc["listings"].is_array() || !doc["mail"].is_object() || !doc["next_id"].is_number_unsigned()) {
		return false;
	}
	MarketState s;
	s.next_id = doc["next_id"].get<uint64_t>();
	for (const json &l : doc["listings"]) {
		if (!l.is_object() || !l.contains("id") || !l.contains("seller") || !l.contains("item") || !l.contains("count") ||
				!l.contains("price") || !l.contains("listed_s") || !l["count"].is_number_integer() || l["count"] < 1) {
			return false;
		}
		s.listings.push_back({l["id"].get<uint64_t>(), l["seller"].get<std::string>(), l["item"].get<std::string>(),
				l["count"].get<int32_t>(), l["price"].get<int64_t>(), l["listed_s"].get<int64_t>(), l.value("uid", 0u),
				l.value("extracted", true), l.value("tax_bps", int64_t{1500})});
		Listing &listing = s.listings.back();
		if (!read_snapshot(l, listing.item, listing.uid, listing.snapshot)) {
			return false;
		}
	}
	for (const auto &[name, box] : doc["mail"].items()) {
		if (!box.is_array()) {
			return false;
		}
		for (const json &e : box) {
			if (!e.is_object() || !e.contains("id") || !e.contains("item") || !e.contains("count") || !e.contains("gold") ||
					!e.contains("at_s")) {
				return false;
			}
			s.mail[name].push_back({e["id"].get<uint64_t>(), e["item"].get<std::string>(), e.value("fir", false),
					e["count"].get<int32_t>(), e["gold"].get<int64_t>(), e["at_s"].get<int64_t>(), e.value("why", std::string()),
					e.value("uid", 0u)});
			MailEntry &entry = s.mail[name].back();
			if (!read_snapshot(e, entry.item, entry.uid, entry.snapshot)) {
				return false;
			}
		}
	}
	const json restock = doc.value("restock", json::object()); // #1996: a market file before it has none
	if (!restock.is_object()) {
		return false;
	}
	for (const auto &[id, r] : restock.items()) {
		if (!r.is_object() || !r.contains("left") || !r["left"].is_number_integer() || !r.contains("refill_s") ||
				!r["refill_s"].is_number_integer()) {
			return false;
		}
		s.restock[id] = Restock{r["left"].get<int32_t>(), r["refill_s"].get<int64_t>()};
	}
	const json durability = doc.value("durability", json::object()); // #1995
	for (const auto &[uid, dur] : durability.items()) {
		s.durability[static_cast<uint32_t>(std::strtoul(uid.c_str(), nullptr, 10))] = dur;
	}
	out = std::move(s);
	return true;
}

int64_t listing_fee(const MarketRules &rules, int64_t price, int32_t count, int64_t value) {
	const int64_t total = price * count;
	int64_t fee = std::max(rules.min_fee, total * rules.fee_permille / 1000);
	const int64_t threshold = rules.overprice_threshold * value * count;
	if (total > threshold) {
		fee += (total - threshold) * rules.overprice_fee_permille / 1000;
	}
	return fee;
}

bool expire(const MarketRules &rules, MarketState &state, int64_t now_s) {
	bool changed = false;
	for (auto it = state.listings.begin(); it != state.listings.end();) {
		if (now_s - it->listed_s >= rules.listing_hours * kHourS) {
			state.mail[it->seller].push_back({state.next_id++, it->item, true, it->count, 0, now_s, "expired", it->uid, it->snapshot});
			it = state.listings.erase(it);
			changed = true;
		} else {
			++it;
		}
	}
	for (auto &[name, box] : state.mail) {
		const size_t before = box.size();
		box.erase(std::remove_if(box.begin(), box.end(), [&](const MailEntry &e) {
			if (now_s - e.at_s < rules.mailbox_days * kDayS) {
				return false;
			}
			state.durability.erase(e.uid);
			return true;
		}), box.end());
		changed = changed || box.size() != before;
	}
	for (auto it = state.mail.begin(); it != state.mail.end();) {
		it = it->second.empty() ? state.mail.erase(it) : std::next(it);
	}
	return changed;
}

json market_view(const MarketRules &rules, const MarketState &state, const std::string &name, int64_t now_s) {
	json listings = json::array();
	int64_t used = 0;
	for (const Listing &l : state.listings) {
		const bool own = l.seller == name;
		used += own ? 1 : 0;
		listings.push_back({{"id", l.id}, {"seller", l.seller}, {"item", l.item}, {"count", l.count}, {"price", l.price},
				{"listed_s", l.listed_s}, {"ends_s", l.listed_s + rules.listing_hours * kHourS}, {"own", own},
				{"extracted", l.extracted}, {"tax_bps", l.tax_bps}});
	}
	json mail = json::array();
	const auto box = state.mail.find(name);
	for (const MailEntry &e : box != state.mail.end() ? box->second : std::vector<MailEntry>()) {
		const bool warn = now_s - e.at_s >= (rules.mailbox_days - rules.mailbox_warn_days) * kDayS;
		mail.push_back({{"id", e.id}, {"item", e.item}, {"fir", e.fir}, {"count", e.count}, {"gold", e.gold},
				{"at_s", e.at_s}, {"why", e.why}, {"warn", warn}});
	}
	return json{{"listings", std::move(listings)}, {"mail", std::move(mail)}, {"slots_used", used}};
}

} // namespace net
