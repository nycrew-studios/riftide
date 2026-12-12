// A raid's end in the save (saves.h; docs/architecture-progression.md sections 1.4 and 1.5): the settle (#1864,
// #1886), rev, last_raid and what the lobby reads of it, and the start's repair from the raid log. saves.cpp is past
// its size limit, so they are here.
#include "net/contracts.h"
#include "net/durability.h"
#include "net/save_rows.h"
#include "net/saves.h"

#include "net/raid_log_file.h"
#include "saves_detail.h"

#include "combat/stacks.h"

#include <algorithm>
#include <functional>
#include <nlohmann/json.hpp>

namespace net {

using namespace save_detail;
using nlohmann::json;

namespace {

constexpr const char *kRevKey = save_rows::kRev;
constexpr const char *kLastRaidKey = save_rows::kLastRaid;

json field(const json &object, const char *key) {
	return object.is_object() && object.contains(key) ? object[key] : json();
}

json item_json(const SavedItem &item) {
	json out{{"id", item.id}, {"fir", item.fir}};
	if (item.uid != 0 && item.uid < combat::kRaidUid) {
		out["uid"] = item.uid; // #1994: an account uid stays; a raid's is replaced when the save is written
	}
	if (item.count > 1) {
		out["count"] = item.count;
	}
	if (item.rarity >= 1 && item.rarity <= 5) {
		out["rarity"] = item.rarity;
	}
	if (item.max_lives >= 3 && item.max_lives <= 4) {
		out["lives_remaining"] = std::min<uint8_t>(item.lives_remaining, 4);
		out["max_lives"] = item.max_lives;
	}
	if (item.mythic_passive_id > 0) {
		out["mythic_passive_id"] = item.mythic_passive_id;
	}
	if (item.perks[0] != 0 || item.perks[1] != 0 || item.perks[2] != 0) {
		out["perks"] = json::array({item.perks[0], item.perks[1], item.perks[2]});
	}
	if (item.has_extracted) {
		out["extracted"] = item.extracted;
	}
	return out;
}

// A save's item as last_raid lists it: {id, fir, count}, count always there.
json listed(const json &item, const std::string &where) {
	json out{{"id", item["id"]}, {"fir", item["fir"]}, {"count", item.value("count", 1)}};
	if (!where.empty()) {
		out["where"] = where;
	}
	return out;
}

// The settle's journal row (#1888; saves.h, set_journal): the escrowed kit back in, then what the raid took out and
// what it brought in, an escrowed item and one home matched by id, fir and count.
JournalRow settle_row(uint32_t raid_id, const json &escrowed, const json &home, int64_t xp) {
	JournalRow row;
	row.op = "settle";
	row.raid = raid_id;
	row.xp = xp;
	const auto add = [&row](const json &item, int32_t d, const char *tag) {
		row.items.push_back(journal_item(item, d, tag));
	};
	std::vector<bool> matched(home.size(), false);
	for (const json &item : escrowed) {
		add(item, 1, "escrow");
	}
	for (const json &item : escrowed) {
		size_t i = 0;
		while (i < home.size() && (matched[i] || home[i]["id"] != item["id"] || home[i]["fir"] != item["fir"] || home[i]["count"] != item["count"])) {
			++i;
		}
		if (i < home.size()) {
			matched[i] = true;
		} else {
			add(item, -1, "raid_lost");
		}
	}
	for (size_t i = 0; i < home.size(); ++i) {
		if (!matched[i]) {
			add(home[i], 1, "raid_home");
		}
	}
	return row;
}

// The stash's first free slot (a null, else one past its end while under capacity); -1 when it is full.
int64_t free_stash_slot(uint32_t capacity, const json &stash) {
	for (size_t i = 0; i < stash.size(); ++i) {
		if (stash[i].is_null()) {
			return static_cast<int64_t>(i);
		}
	}
	return stash.size() < capacity ? static_cast<int64_t>(stash.size()) : -1;
}

// What came home on an extraction, into the save: worn to worn, then the bag in slot order to the stash's first free
// slots while it has room, the rest packed into the bag from slot 0 (Stash.take_home). The kit as it came home is
// checked first, so the stash takes only items the kit's rules allow. Each item in `items` with where it went. False
// (err) for a count, slot or item settle refuses.
// #1995: the item `uid` in a kit {worn, bag}; null when it is not there.
json in_kit(const json &kit, uint32_t uid) {
	if (!kit.is_object()) {
		return json();
	}
	const json worn_1 = kit.value("worn", json::object());
	for (const auto &[slot, item] : worn_1.items()) {
		if (item.is_object() && item.value("uid", 0u) == uid) {
			return item;
		}
	}
	for (const json &item : kit.value("bag", json::array())) {
		if (item.is_object() && item.value("uid", 0u) == uid) {
			return item;
		}
	}
	return json();
}

bool bring_home(const SaveRules &rules, const std::vector<HomeItem> &home, json &save, json &items, std::string &err,
		const std::function<void(json &, bool)> &age) {
	const SaveField &f = kit_field(rules);
	json kit = empty_kit(f);
	for (const HomeItem &h : home) {
		if (h.item.count < 1 || h.slot >= f.worn.size() + f.capacity) {
			err = "invalid home count or slot";
			return false;
		}
		json item = item_json(h.item);
		age(item, h.slot < f.worn.size()); // #1995
		if (h.slot < f.worn.size()) {
			kit["worn"][f.worn[h.slot]] = item;
			continue;
		}
		json &bag = kit["bag"];
		const size_t at = h.slot - f.worn.size();
		while (bag.size() <= at) {
			bag.push_back(nullptr);
		}
		bag[at] = item;
	}
	if (!check_kit(f, kit, err)) {
		err = "what came home: " + err;
		return false;
	}
	for (const std::string &slot : f.worn) {
		if (!kit["worn"][slot].is_null()) {
			items.push_back(listed(kit["worn"][slot], "worn:" + slot));
		}
	}
	json *stash = rules.stash ? &save[rules.fields[*rules.stash].name] : nullptr;
	json kept = json::array();
	for (const json &item : kit["bag"]) {
		const int64_t at = item.is_null() || stash == nullptr ? -1 : free_stash_slot(stash_capacity(rules, save), *stash);
		if (item.is_null()) {
			continue;
		}
		if (at >= 0) {
			while (stash->size() <= static_cast<size_t>(at)) {
				stash->push_back(nullptr);
			}
			(*stash)[static_cast<size_t>(at)] = item;
			items.push_back(listed(item, "stash:" + std::to_string(at)));
		} else {
			items.push_back(listed(item, "bag:" + std::to_string(kept.size())));
			kept.push_back(item);
		}
	}
	kit["bag"] = kept;
	save[f.name] = kit;
	return true;
}

// #1998: the raid's progress on the contracts and tasks (net/contracts.h), paid into `save` with their rows; what
// was done, each {title, gold, rep, vendor, task, item?}, for last_raid.
json settle_goals(const SaveRules &rules, const ResultLine &r, const json &home, int64_t now_s, json &save, JournalRow &row) {
	RaidDone raid;
	raid.counts = r.counts;
	raid.extracted = r.outcome == "extracted" && r.run_through.empty();
	for (const json &item : home) {
		const auto facts = rules.account.items.find(item["id"].get<std::string>());
		if (item["fir"] == true && facts != rules.account.items.end()) {
			raid.fir_kinds.push_back(facts->second.kind);
		}
	}
	const auto give = [&](const std::string &id) {
		json *stash = rules.stash ? &save[rules.fields[*rules.stash].name] : nullptr;
		const int64_t at = stash != nullptr ? free_stash_slot(stash_capacity(rules, save), *stash) : -1;
		if (at < 0) {
			return false;
		}
		while (stash->size() <= static_cast<size_t>(at)) {
			stash->push_back(nullptr);
		}
		(*stash)[static_cast<size_t>(at)] = json{{"id", id}, {"fir", false}};
		row.items.push_back(journal_item(json{{"id", id}, {"fir", false}, {"count", 1}}, 1, "task"));
		return true;
	};
	json done = json::array();
	for (const Paid &p : settle_contracts(rules.account.contracts, r.name, now_s, raid, save, give)) {
		if (p.goal.gold > 0) {
			row.gold.push_back({p.goal.gold, p.task ? "source:task" : "source:contract"});
		}
		done.push_back(json{{"title", p.goal.title}, {"gold", p.goal.gold}, {"rep", p.goal.rep}, {"vendor", p.goal.vendor},
				{"task", p.task}});
		if (!p.goal.item.empty()) {
			done.back()["item"] = p.goal.item;
		}
	}
	return done;
}

// The raid_result text of a last_raid: last_raid without shown, with "home" as the raid process prints it
// ({item, found_in_raid, count?}, and where), which today's client reads (game/net/result_items.gd).
std::string result_text(const json &last_raid) {
	json text = last_raid;
	text.erase("shown");
	json home = json::array();
	for (const json &item : field(last_raid, "items").is_array() ? last_raid["items"] : json::array()) {
		home.push_back(json{{"item", field(item, "id")}, {"found_in_raid", field(item, "fir")}, {"where", field(item, "where")}});
		if (field(item, "count").is_number_integer() && item["count"] > 1) {
			home.back()["count"] = item["count"];
		}
	}
	text["home"] = home;
	return text.dump();
}

} // namespace

json save_detail::kit_items(const SaveField &f, const json &kit) {
	json out = json::array();
	for (const std::string &slot : f.worn) {
		if (kit["worn"].contains(slot) && !kit["worn"][slot].is_null()) {
			out.push_back(listed(kit["worn"][slot], ""));
		}
	}
	for (const json &item : kit["bag"]) {
		if (!item.is_null()) {
			out.push_back(listed(item, ""));
		}
	}
	return out;
}

uint64_t save_detail::save_rev(const json &save) {
	const json rev = field(save, kRevKey);
	return rev.is_number_unsigned() ? rev.get<uint64_t>() : 0;
}

bool read_result_line(std::string_view json_text, ResultLine &out) {
	const json result = json::parse(json_text, nullptr, false);
	if (!field(result, "name").is_string()) {
		return false;
	}
	ResultLine r;
	r.name = result["name"].get<std::string>();
	r.outcome = field(result, "outcome").is_string() ? result["outcome"].get<std::string>() : "";
	r.tick = field(result, "tick").is_number_unsigned() ? result["tick"].get<uint64_t>() : 0;
	for (const json &h : field(result, "home").is_array() ? result["home"] : json::array()) {
		if (field(h, "slot").is_number_unsigned() && field(h, "item").is_string()) {
			int32_t count = 1;
			if (h.contains("count")) {
				const json &value = h["count"];
				count = value.is_number_unsigned() && value >= 1 && value <= combat::kMaxStack ? value.get<int32_t>() : 0;
			}
			SavedItem item{h["item"].get<std::string>(), field(h, "found_in_raid") == true, count,
					field(h, "uid").is_number_unsigned() && h["uid"] <= UINT32_MAX ? h["uid"].get<uint32_t>() : 0u};
			if (const json rar = field(h, "rarity"); rar.is_number_integer() && rar >= 1 && rar <= 5) {
				item.rarity = static_cast<uint8_t>(rar.get<int>());
			}
			if (const json ml = field(h, "max_lives"); ml.is_number_integer() && ml >= 3 && ml <= 4) {
				const json lr = field(h, "lives_remaining");
				if (lr.is_number_integer() && lr >= 0 && lr <= ml) {
					item.max_lives = static_cast<uint8_t>(ml.get<int>());
					item.lives_remaining = static_cast<uint8_t>(lr.get<int>());
				}
			}
			if (const json mp = field(h, "mythic_passive_id"); mp.is_number_integer() && mp > 0 && mp <= 255) {
				item.mythic_passive_id = static_cast<uint8_t>(mp.get<int>());
			}
			if (const json pk = field(h, "perks"); pk.is_array()) {
				for (size_t pi = 0; pi < 3 && pi < pk.size(); ++pi) {
					if (pk[pi].is_number_integer() && pk[pi] >= 0 && pk[pi] <= 255) {
						item.perks[pi] = static_cast<uint8_t>(pk[pi].get<int>());
					}
				}
			}
			if (const json ex = field(h, "extracted"); ex.is_boolean()) {
				item.has_extracted = true;
				item.extracted = ex.get<bool>();
			}
			r.home.push_back({static_cast<uint32_t>(h["slot"].get<uint64_t>()), std::move(item)});
		}
	}
	const json kept = field(field(result, "xp"), "kept"); // #1864: the sim's, its death rule applied
	r.xp_kept = kept.is_number_integer() && kept >= 0 && kept <= kMaxRaidXp ? kept.get<int64_t>() : 0;
	const json why = field(result, "run_through"); // #1796
	r.run_through = why == "time" || why == "xp" ? why.get<std::string>() : "";
	r.counts = field(result, "counts"); // #1998
	if (result.contains("scrap_gold")) {
		const auto &scrap = result["scrap_gold"];
		if (!scrap.is_number_unsigned() || scrap > INT32_MAX) return false;
		r.scrap_gold = scrap.get<int32_t>();
	}
	out = std::move(r);
	return true;
}

// #1999: a death's home (the safe slot's item) brought home as an extraction's would be, and taken off `lost`.
bool FileSaveStore::keep_safe(const ResultLine &r, json &save, json &items, json &lost, std::string &err) const {
	std::vector<HomeItem> safe; // only the safe slot's entry comes home from a death, whatever the line lists
	for (const HomeItem &h : r.home) {
		if (h.slot == kit_field(rules_).worn.size() + combat::kSafeBagSlot) {
			safe.push_back(h);
		}
	}
	if (safe.empty()) {
		return true;
	}
	if (!bring_home(rules_, safe, save, items, err, [&](json &item, bool) {
			item["extracted"] = false;
			item["safe_pocket_recovered"] = true;
			item["origin"] = "safe_pocket";
		})) {
		return false;
	}
	for (const json &home : items) {
		const std::string where = home.value("where", std::string());
		if (where.starts_with("stash:") && rules_.stash) {
			const size_t idx = static_cast<size_t>(std::strtoull(where.c_str() + 6, nullptr, 10));
			json &stash = save[rules_.fields[*rules_.stash].name];
			if (idx < stash.size() && stash[idx].is_object()) {
				stash[idx]["extracted"] = false;
				stash[idx]["safe_pocket_recovered"] = true;
				stash[idx]["origin"] = "safe_pocket";
			}
		} else if (where.starts_with("bag:")) {
			const size_t idx = static_cast<size_t>(std::strtoull(where.c_str() + 4, nullptr, 10));
			json &bag = save[kit_field(rules_).name]["bag"];
			if (idx < bag.size() && bag[idx].is_object()) {
				bag[idx]["extracted"] = false;
				bag[idx]["safe_pocket_recovered"] = true;
				bag[idx]["origin"] = "safe_pocket";
			}
		}
		for (auto it = lost.begin(); it != lost.end(); ++it) {
			if ((*it)["id"] == home["id"] && (*it)["fir"] == home["fir"] && (*it)["count"] == home["count"]) {
				lost.erase(it);
				break;
			}
		}
	}
	return true;
}

bool FileSaveStore::settle(uint32_t raid_id, const ResultLine &r, SettledXp &xp, std::string &err) {
	json save;
	if (load(*this, r.name, unix_now_(), save) != Loaded::kOk || !save["escrow"].is_object() ||
			save["escrow"]["raid_id"] != raid_id) {
		err = r.name + ": no escrow for raid " + std::to_string(raid_id);
		return false;
	}
	const SaveField &f = kit_field(rules_);
	json items = json::array();
	json lost = json::array();
	const DurabilityRules &wear = rules_.account.durability;
	json lost_dur = json::object(); // Recovery ceiling. The extracted item carries its actual remaining lives.
	int64_t shatter_gold_total = 0;
	if (r.outcome == "extracted") {
		const auto age = [&](json &item, bool) {
			const uint32_t uid = item.value("uid", 0u);
			const json before = uid != 0 ? raid_durability(raid_id, uid, save) : json();
			if (durability_ok(before) && before[1] >= combat::phase1::kMinDurabilityLives &&
					before[1] <= combat::phase1::kMaxDurabilityLives) {
				// #80: the first owner's escrow or death record can predate a later wearer's death.
				// Both counts already include any losses they observed. Never subtract a loss again.
				const auto recorded = before[0].get<int32_t>();
				set_lives(item, std::min(recorded, item.value("lives_remaining", recorded)), before[1].get<int32_t>());
			} else if (before.is_array()) {
				item["dur"] = before; // Legacy durability points are not lives.
			}
			// GDD v1.1 §4.2: zero durability wear on survival/extraction; preserve Extracted/FIR tag (false on run_through).
			if (!r.run_through.empty()) {
				item["fir"] = false;
				if (item.contains("extracted")) {
					item["extracted"] = false;
				}
			}
		};
		if (!bring_home(rules_, r.home, save, items, err, age)) {
			err = r.name + ": " + err;
			return false;
		}
	} else {
		lost = kit_items(f, save["escrow"]["kit"]);
		save[f.name] = empty_kit(f);
		if (!r.home.empty() && !keep_safe(r, save, items, lost, err)) { // #1999: the safe slot came home
			err = r.name + ": " + err;
			return false;
		}
		const json &kit = save["escrow"]["kit"];
		// #80: only legacy logs need an estimate from the starting kit. A player can
		// remove, equip or transfer gear before death. The sim already charged the wearer.
		shatter_gold_total = r.scrap_gold.value_or(0);
		const auto death_wear = [&](json item, bool worn_slot) {
			if (!item.is_object()) return;
			const uint32_t uid = item.value("uid", 0u);
			const std::string id = item.value("id", std::string());
			const auto facts = rules_.account.items.find(id);
			if (!r.scrap_gold && worn_slot && facts != rules_.account.items.end() &&
					wears(wear, facts->second.kind, facts->second.value)) {
				int64_t shatter_gold = 0;
				const int32_t rarity = item.value("rarity", std::max<int32_t>(1, facts->second.tier));
				apply_death_wear(wear, item, rarity, facts->second.value, shatter_gold);
				shatter_gold_total += shatter_gold;
				if (uid != 0) {
					lost_dur[std::to_string(uid)] = item["dur"];
				}
			} else if (item.contains("dur") && uid != 0) {
				lost_dur[std::to_string(uid)] = item["dur"];
			}
		};
		const json worn_2 = kit.value("worn", json::object());
		for (const auto &[slot, item] : worn_2.items()) {
			death_wear(item, true);
		}
		for (const json &item : kit.value("bag", json::array())) {
			death_wear(item, false);
		}
	}
	JournalRow row = settle_row(raid_id, kit_items(f, save["escrow"]["kit"]), items, r.xp_kept); // #1888
	if (shatter_gold_total > 0) {
		save[save_rows::kGold] = save.value(save_rows::kGold, int64_t{0}) + shatter_gold_total;
		row.gold.push_back({shatter_gold_total, "source:shatter_scrap"});
	}
	const json done = settle_goals(rules_, r, items, unix_now_(), save, row); // #1998
	save["escrow"] = nullptr;
	fit_class(rules_, save, false);
	const SettledXp settled = add_xp(rules_, save, r.xp_kept, developer()); // every outcome: the sim applied the death rule (#1864)
	save[kLastRaidKey] = json{{"raid_id", raid_id}, {"outcome", r.outcome}, {"tick", r.tick},
			{"xp", {{"gained", r.xp_kept}, {"level_before", settled.level_before}, {"level", settled.level}, {"total", settled.total}}},
			{"items", items}, {"lost", lost}, {"shown", false}};
	if (shatter_gold_total > 0) {
		save[kLastRaidKey]["shatter_gold"] = shatter_gold_total;
	}
	if (!r.run_through.empty()) {
		save[kLastRaidKey]["run_through"] = r.run_through; // #1796: the result panel says why nothing came home marked
	}
	if (!lost_dur.empty()) {
		save[kLastRaidKey]["lost_dur"] = lost_dur; // #1995
	}
	if (!done.empty()) {
		save[kLastRaidKey]["contracts"] = done; // #1998: the result panel's "Contract done" lines
	}
	if (!write(*this, save, err, std::move(row))) {
		return false;
	}
	xp = settled;
	return true;
}

json FileSaveStore::raid_durability(uint32_t raid_id, uint32_t uid, const json &save) const {
	const json mine = in_kit(save["escrow"]["kit"], uid);
	if (mine.is_object()) {
		return mine.value("dur", json());
	}
	const std::string key = std::to_string(uid);
	for (const std::string &name : save_names(dir_)) {
		json other;
		if (name == save.value("name", std::string()) || load(*this, name, unix_now_(), other) != Loaded::kOk) {
			continue;
		}
		const json &escrow = other["escrow"];
		if (escrow.is_object() && escrow["raid_id"] == raid_id) {
			const json theirs = in_kit(escrow["kit"], uid);
			if (theirs.is_object()) {
				return theirs.value("dur", json());
			}
		}
		const json last = field(other, kLastRaidKey);
		if (field(last, "raid_id") == raid_id && field(field(last, "lost_dur"), key.c_str()).is_array()) {
			return last["lost_dur"][key];
		}
	}
	return json();
}

bool FileSaveStore::verified_raider(std::string_view name) {
	json save;
	return load(*this, std::string(name), unix_now_(), save) == Loaded::kOk &&
			field(save, save_rows::kVerifiedRaider) == 1;
}

std::string FileSaveStore::ready_refusal(std::string_view name_view) {
	json save;
	if (load(*this, std::string(name_view), unix_now_(), save) != Loaded::kOk) {
		return {};
	}
	const SaveField &f = kit_field(rules_);
	const json worn_3 = save[f.name].value("worn", json::object());
	for (const auto &[slot, item] : worn_3.items()) {
		if (item.is_object() && durability_of(rules_.account.durability, item).first == 0) {
			const auto word = rules_.account.item_names.find(item["id"].get<std::string>());
			return (word != rules_.account.item_names.end() ? word->second : item["id"].get<std::string>()) +
					" is shattered (0 lives): scrap or replace it.";
		}
	}
	return {};
}

std::string FileSaveStore::take_result(std::string_view name) {
	std::string text;
	edit(name, [&text](std::string &save_text) {
		json save = json::parse(save_text);
		json &last = save[kLastRaidKey];
		if (last.is_object() && field(last, "shown") == false) {
			text = result_text(last);
			last["shown"] = true;
			save_text = save.dump();
		}
		return std::string();
	});
	return text;
}

bool FileSaveStore::save_text(std::string_view name, uint64_t &rev, std::string &text) {
	json save;
	if (load(*this, std::string(name), unix_now_(), save) != Loaded::kOk) {
		return false;
	}
	rev = save_rev(save);
	text = sent_text(*this, std::move(save));
	return true;
}

std::vector<Repaired> FileSaveStore::repair(const std::string &raid_log_dir) {
	std::vector<Repaired> out;
	for (const std::string &name : save_names(dir_)) { // a list, so the writes below move no directory iterator
		json save;
		if (load(*this, name, unix_now_(), save) != Loaded::kOk || !save["escrow"].is_object()) {
			continue;
		}
		Repaired done;
		done.name = name;
		done.raid_id = save["escrow"]["raid_id"].get<uint32_t>();
		std::vector<json> results;
		read_raid_results(raid_log_path(raid_log_dir, done.raid_id), results);
		for (const json &result : results) {
			ResultLine line;
			SettledXp xp;
			if (field(result, "name") == name && read_result_line(result.dump(), line)) {
				done.settled = settle(done.raid_id, line, xp, done.note);
				break;
			}
		}
		std::string err;
		if (done.settled || give_back(name, done.raid_id, err)) {
			out.push_back(std::move(done));
		}
	}
	return out;
}

} // namespace net
