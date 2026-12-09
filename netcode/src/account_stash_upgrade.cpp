// Stash upgrades (#1999; docs/design/economy-plan.md 4.3, decided): poses/stash.json. The stash starts at raid.json's
// stash_slots (240: 20 rows of 12) and each upgrade, in order, adds its rows for its gold and its items (taken from
// the stash, found in raid or not, stacks first to last), to stash.json's max_slots. The save's stash_upgrades counts
// the upgrades made (a save without it reads as none). The op stash_upgrade {} makes the next one; gold row
// sink:stash_upgrade, item rows stash_upgrade.
#include "net/account.h"
#include "net/save_rows.h"
#include "net/saves.h"

#include "account_detail.h"
#include "saves_detail.h"

#include <nlohmann/json.hpp>

#include <fstream>

namespace net {

using nlohmann::json;

bool load_stash_rules(const std::string &poses_dir, const std::map<std::string, TradeItem> &items, StashRules &out,
		std::string &err) {
	out = StashRules{};
	std::ifstream in(poses_dir + "/stash.json");
	if (!in) {
		return true; // no upgrades: the stash stays raid.json's
	}
	const json doc = json::parse(in, nullptr, false);
	const json raid = json::parse(std::ifstream(poses_dir + "/raid.json"), nullptr, false);
	const auto fail = [&err](const std::string &what) {
		err = "stash.json: " + what;
		return false;
	};
	if (!doc.is_object() || !raid.is_object() || !raid.value("stash_slots", json()).is_number_unsigned()) {
		return fail("not JSON, or raid.json has no stash_slots");
	}
	const json columns = doc.value("columns", json());
	const json most = doc.value("max_slots", json());
	const json upgrades = doc.value("upgrades", json());
	if (!columns.is_number_unsigned() || columns < 1 || columns > 64 || !most.is_number_unsigned() ||
			!upgrades.is_array()) {
		return fail("is {columns 1 to 64, max_slots, upgrades: [{rows, gold, items: [{id, count}]}]}");
	}
	StashRules r;
	r.base = raid["stash_slots"].get<uint32_t>();
	r.columns = columns.get<uint32_t>();
	uint32_t slots = r.base;
	for (const json &u : upgrades) {
		StashUpgrade up;
		const json rows = u.is_object() ? u.value("rows", json()) : json();
		const json gold = u.is_object() ? u.value("gold", json()) : json();
		const json takes = u.is_object() ? u.value("items", json()) : json();
		if (!rows.is_number_unsigned() || rows < 1 || rows > 100 || !gold.is_number_unsigned() || !takes.is_array()) {
			return fail("an upgrade is {rows 1 to 100, gold 0 or more, items: [{id, count}]}");
		}
		up.rows = rows.get<uint32_t>();
		up.gold = gold.get<int64_t>();
		for (const json &t : takes) {
			const json id = t.is_object() ? t.value("id", json()) : json();
			const json count = t.is_object() ? t.value("count", json()) : json();
			if (!id.is_string() || items.count(id.get<std::string>()) == 0 || !count.is_number_unsigned() || count < 1) {
				return fail("an upgrade's item is {id of items.json, count 1 or more}");
			}
			up.items.emplace_back(id.get<std::string>(), count.get<int32_t>());
		}
		slots += up.rows * r.columns;
		r.upgrades.push_back(std::move(up));
	}
	if (slots != most.get<uint32_t>()) {
		return fail("max_slots is raid.json's stash_slots and every upgrade's rows of columns: " + std::to_string(slots));
	}
	r.max_slots = slots;
	r.loaded = true;
	out = std::move(r);
	return true;
}

uint32_t stash_capacity(const SaveRules &rules, const json &save) {
	const uint32_t field = rules.stash ? rules.fields[*rules.stash].capacity : 0;
	const StashRules &s = rules.account.stash;
	if (!s.loaded) {
		return field;
	}
	const json made = save.is_object() ? save.value(save_rows::kStashUpgrades, json()) : json();
	const size_t done = made.is_number_unsigned() ? std::min<size_t>(made.get<size_t>(), s.upgrades.size()) : 0;
	uint32_t slots = s.base;
	for (size_t i = 0; i < done; ++i) {
		slots += s.upgrades[i].rows * s.columns;
	}
	return std::min(slots, field);
}

std::string account_detail::stash_upgrade(const SaveRules &rules, json &save, const json &args, JournalRow &row) {
	if (!args.empty()) {
		return account::kBadArgs;
	}
	const StashRules &s = rules.account.stash;
	const json made = save.value(save_rows::kStashUpgrades, json(0));
	const size_t done = made.is_number_unsigned() ? made.get<size_t>() : 0;
	if (!s.loaded || done >= s.upgrades.size()) {
		return "The stash is as large as it gets.";
	}
	const StashUpgrade &up = s.upgrades[done];
	if (save[save_rows::kGold].get<int64_t>() < up.gold) {
		return "Not enough gold.";
	}
	if (const std::string refusal = take_items(rules, save, up.items, "stash_upgrade", row); !refusal.empty()) {
		return refusal;
	}
	save[save_rows::kGold] = save[save_rows::kGold].get<int64_t>() - up.gold;
	save[save_rows::kStashUpgrades] = done + 1;
	if (up.gold > 0) {
		row.gold.push_back({-up.gold, "sink:stash_upgrade"});
	}
	return {};
}

} // namespace net
