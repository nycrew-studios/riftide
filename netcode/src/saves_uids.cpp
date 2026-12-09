// Item instance ids in the saves (#1994, net/saves.h's FileSaveStore::next_uid): every item a save holds has an account
// uid, 1 to combat::kRaidUid - 1, unique across the saves directory. An item without one (new: a merchant's sale, a
// starting kit, a split's part, a market part) or with a raid's (minted in a raid, kRaidUid and up) gets a fresh one
// when its save is written. The counter is the largest uid in the saves and the market, found the first time one is
// needed: the lobby is the only writer, and a uid handed out but never written is simply skipped.
#include "net/durability.h"
#include "net/market.h"
#include "net/saves.h"

#include "combat/raid.h"
#include "saves_detail.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <fstream>
#include <string>

namespace net {

namespace {

using json = nlohmann::json;

// The largest uid any object in `v` holds under "uid", below kRaidUid.
uint32_t max_uid(const json &v) {
	uint32_t best = 0;
	if (v.is_object()) {
		const auto uid = v.find("uid");
		if (uid != v.end() && save_detail::uid_ok(*uid)) {
			best = uid->get<uint32_t>();
		}
		for (const auto &[key, child] : v.items()) {
			best = std::max(best, max_uid(child));
		}
	} else if (v.is_array()) {
		for (const json &child : v) {
			best = std::max(best, max_uid(child));
		}
	}
	return best;
}

// Calls `f` on every item of a list (an object with an "id"; null slots skipped).
template <typename F>
void each_in_list(json &list, F &&f) {
	if (!list.is_array()) {
		return;
	}
	for (json &item : list) {
		if (item.is_object() && item.contains("id")) {
			f(item);
		}
	}
}

// Calls `f` on every item of a kit {worn: {slot: item}, bag: [item]}.
template <typename F>
void each_in_kit(json &kit, F &&f) {
	if (!kit.is_object()) {
		return;
	}
	if (kit.contains("worn") && kit["worn"].is_object()) {
		for (auto &[slot, item] : kit["worn"].items()) {
			if (item.is_object() && item.contains("id")) {
				f(item);
			}
		}
	}
	if (kit.contains("bag")) {
		each_in_list(kit["bag"], f);
	}
}

} // namespace

bool save_detail::item_extras_ok(const json &v) {
	if (v.size() != 2u + v.contains("count") + v.contains("uid") + v.contains("dur")) {
		return false;
	}
	return (!v.contains("uid") || uid_ok(v["uid"])) && (!v.contains("dur") || durability_ok(v["dur"]));
}

bool save_detail::uid_ok(const json &v) {
	return v.is_number_unsigned() && v.get<uint64_t>() >= 1 && v.get<uint64_t>() < combat::kRaidUid;
}

uint32_t FileSaveStore::next_uid() const {
	if (!uids_scanned_) {
		for (const std::string &name : save_detail::save_names(dir_)) {
			std::ifstream file(path_of(name));
			last_uid_ = std::max(last_uid_, max_uid(json::parse(file, nullptr, false)));
		}
		if (market_ != nullptr) {
			for (const Listing &l : market_->listings) {
				last_uid_ = std::max(last_uid_, l.uid < combat::kRaidUid ? l.uid : 0u);
			}
			for (const auto &[who, box] : market_->mail) {
				for (const MailEntry &e : box) {
					last_uid_ = std::max(last_uid_, e.uid < combat::kRaidUid ? e.uid : 0u);
				}
			}
		}
		uids_scanned_ = true;
	}
	last_uid_ = last_uid_ + 1 < combat::kRaidUid ? last_uid_ + 1 : 1; // 2^31 items a season before it wraps
	return last_uid_;
}

void save_detail::stamp_uids(const FileSaveStore &store, const SaveRules &rules, json &save) {
	const auto stamp = [&store](json &item) {
		if (!item.contains("uid") || !uid_ok(item["uid"])) {
			item["uid"] = store.next_uid();
		}
	};
	for (const SaveField &f : rules.fields) {
		if (!save.contains(f.name)) {
			continue;
		}
		if (f.kind == SaveField::Kind::kItemList) {
			each_in_list(save[f.name], stamp);
		} else if (f.kind == SaveField::Kind::kKit) {
			each_in_kit(save[f.name], stamp);
		}
	}
	if (save.contains("escrow") && save["escrow"].is_object() && save["escrow"].contains("kit")) {
		each_in_kit(save["escrow"]["kit"], stamp);
	}
}

bool save_detail::write(const FileSaveStore &store, json &save, std::string &err) {
	stamp_uids(store, store.rules(), save);
	return write_file(store, save, err);
}

} // namespace net
