// A bot's kit (#1193): raid.json's bots.kits, and World::give_bot_kit. The rule is in combat/bot_kit.h's header.
#include "combat/bot_kit.h"

#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <string>
#include <vector>

namespace combat {

namespace {

using nlohmann::json;

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = where + ": " + what;
	return false;
}

// An item id of data's items into its def id, or -1 (with err) for a missing or unknown one.
int item_of(const RaidData &data, const json &v, const std::string &where, std::string &err) {
	const int def = v.is_string() ? data.items.find(v.get<std::string>()) : -1;
	if (def < 0) {
		fail(err, where, "must be an item id of items.json");
	}
	return def;
}

bool parse_kit(const RaidData &data, const json &o, const std::string &where, BotKitDef &out, std::string &err) {
	if (!o.is_object()) {
		return fail(err, where, "must be {\"worn\": {slot: item id}, \"bag\": [item ids]}");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (it.key() != "worn" && it.key() != "bag" && it.key() != "notes") {
			return fail(err, where, "unknown key \"" + it.key() + "\"");
		}
	}
	std::fill(std::begin(out.worn), std::end(out.worn), -1);
	if (const auto worn = o.find("worn"); worn != o.end()) {
		if (!worn->is_object()) {
			return fail(err, where + ".worn", "must be an object of worn slot names");
		}
		for (auto it = worn->begin(); it != worn->end(); ++it) {
			const int slot = worn_slot_from_name(it.key());
			if (slot < 0) {
				return fail(err, where + ".worn", "unknown slot \"" + it.key() + "\"");
			}
			const int def = item_of(data, it.value(), where + ".worn." + it.key(), err);
			if (def < 0) {
				return false;
			}
			if (!worn_fits(data.items.items[static_cast<size_t>(def)].slot, slot)) {
				return fail(err, where + ".worn." + it.key(), "item \"" + it.value().get<std::string>() + "\" is not worn there");
			}
			out.worn[slot] = def;
		}
	}
	if (const auto bag = o.find("bag"); bag != o.end()) {
		if (!bag->is_array() || static_cast<int>(bag->size()) > data.rules.bag_slots) {
			return fail(err, where + ".bag", "must be a list of at most bag_slots (" + std::to_string(data.rules.bag_slots) + ") item ids");
		}
		for (size_t k = 0; k < bag->size(); ++k) {
			const int def = item_of(data, (*bag)[k], where + ".bag[" + std::to_string(k) + "]", err);
			if (def < 0) {
				return false;
			}
			out.bag.push_back(def);
		}
	}
	return true;
}

} // namespace

const BotKitDef *BotKitsDef::find(std::string_view kind) const {
	const auto it = std::lower_bound(kits.begin(), kits.end(), kind,
			[](const BotKitDef &k, std::string_view name) { return k.kind < name; });
	return it != kits.end() && it->kind == kind ? &*it : nullptr;
}

bool load_bot_kits(const RaidData &data, BotKitsDef &out, std::string &err) {
	out = BotKitsDef{};
	if (data.raid_text.empty() || data.items_text.empty()) {
		return true;
	}
	const json root = json::parse(data.raid_text, nullptr, false);
	const auto bots = root.is_object() ? root.find("bots") : root.end();
	const auto kits = bots != root.end() && bots->is_object() ? bots->find("kits") : root.end();
	if (bots == root.end() || kits == bots->end()) {
		return true;
	}
	if (!kits->is_object()) {
		return fail(err, "raid.bots.kits", "must be an object of actor kind names");
	}
	BotKitsDef next;
	for (auto it = kits->begin(); it != kits->end(); ++it) {
		if (it.key() == "notes") {
			continue;
		}
		BotKitDef kit;
		kit.kind = it.key();
		if (!parse_kit(data, it.value(), "raid.bots.kits." + it.key(), kit, err)) {
			return false;
		}
		next.kits.push_back(std::move(kit));
	}
	std::sort(next.kits.begin(), next.kits.end(), [](const BotKitDef &a, const BotKitDef &b) { return a.kind < b.kind; });
	out = std::move(next);
	return true;
}

// The bot's kit replaces whatever it held, before the first tick only: once the raid runs, items come and go by its
// rules alone (a take, a drop, a death).
bool World::give_bot_kit(int actor) {
	if (state_.tick != 0) {
		last_error_ = "bot kit: given before the first tick";
		return false;
	}
	if (!is_bot(actor) || !in_raid(state_.actors[actor])) {
		last_error_ = "bot kit: actor " + std::to_string(actor) + " is not a bot in a raid level";
		return false;
	}
	const ActorState &s = state_.actors[actor];
	const BotKitDef *kit = bot_kits_.find(data_.kinds[s.kind].name);
	if (kit == nullptr) {
		last_error_ = "bot kit: raid.json's bots.kits has no kit for kind \"" + data_.kinds[s.kind].name + "\"";
		return false;
	}
	Loadout loadout;
	std::copy(std::begin(kit->worn), std::end(kit->worn), std::begin(loadout.worn));
	std::copy(kit->bag.begin(), kit->bag.end(), std::begin(loadout.bag));
	give_loadout_items(s.player_slot, loadout);
	return true;
}

} // namespace combat
