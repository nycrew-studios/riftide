// The roster file's players (net/roster_players.h).
#include "net/roster_players.h"
#include "net/saves.h"

#include "combat/loadout_meta.h"
#include "combat/replay.h"

#include <algorithm>
#include <cstdint>
#include <utility>

namespace net {

using nlohmann::json;

namespace {

json saved_meta(const SavedItem &item) {
	combat::ItemMetaOverride meta{};
	meta.rarity = item.rarity;
	meta.lives_remaining = item.lives_remaining;
	meta.max_lives = item.max_lives;
	meta.mythic_passive_id = item.mythic_passive_id;
	std::copy(item.perks.begin(), item.perks.end(), meta.perks);
	meta.extracted = item.has_extracted ? item.extracted : item.fir;
	return combat::loadout_meta_json(meta);
}

std::string stack_name(const SavedItem &item) {
	return item.count > 1 ? item.id + "*" + std::to_string(item.count) : item.id;
}

} // namespace

json roster_loadout(const SavedKit &kit, const std::vector<std::string> &worn_slots) {
	json worn = json::object(), worn_uids = json::object(), worn_meta = json::object();
	for (size_t i = 0; i < kit.worn.size() && i < worn_slots.size(); ++i) {
		if (!kit.worn[i]) {
			continue;
		}
		const auto &item = *kit.worn[i];
		const auto &slot = worn_slots[i];
		worn[slot] = stack_name(item);
		if (item.uid != 0) {
			worn_uids[slot] = item.uid;
		}
		if (auto meta = saved_meta(item); !meta.empty()) {
			worn_meta[slot] = std::move(meta);
		}
	}
	// Trim only trailing holes. Moving a weapon to slot zero would put it in the Safe Pocket.
	json bag = json::array(), bag_uids = json::array(), bag_meta = json::array();
	bool has_bag_meta = false;
	size_t length = kit.bag.size();
	while (length > 0 && !kit.bag[length - 1]) {
		--length;
	}
	for (size_t i = 0; i < length; ++i) {
		const auto &item = kit.bag[i];
		if (item) {
			bag.push_back(stack_name(*item));
			bag_uids.push_back(item->uid);
			bag_meta.push_back(saved_meta(*item));
			has_bag_meta |= !bag_meta.back().empty();
		} else {
			bag.push_back(nullptr);
			bag_uids.push_back(0);
			bag_meta.push_back(json::object());
		}
	}
	json items{{"worn", worn}, {"bag", bag}, {"uids", {{"worn", worn_uids}, {"bag", bag_uids}}}};
	if (!worn_meta.empty()) {
		items["meta"]["worn"] = std::move(worn_meta);
	}
	if (has_bag_meta) {
		items["meta"]["bag"] = std::move(bag_meta);
	}
	json loadout{{"items", std::move(items)}};
	if (kit.ward_tier != 0) {
		loadout["ward_tier"] = kit.ward_tier;
	}
	if (!kit.belt.empty()) {
		loadout["belt"] = kit.belt;
	}
	return loadout;
}

bool read_roster_players(const json &players, const combat::World &world, Roster &roster, std::string &err) {
	json spawn = json::array();
	for (size_t i = 0; i < players.size(); ++i) {
		const json &p = players[i];
		const std::string where = "roster: players[" + std::to_string(i) + "]";
		const auto name = p.is_object() ? p.find("name") : p.end();
		const auto ticket = p.is_object() ? p.find("ticket") : p.end();
		const auto team = p.is_object() ? p.find("team") : p.end();
		if (!p.is_object() || name == p.end() || !name->is_string() || ticket == p.end() ||
				!ticket->is_number_unsigned() || team == p.end() || !team->is_number_integer()) {
			err = where + " needs \"name\", \"ticket\" (an unsigned integer) and \"team\"";
			return false;
		}
		json entry{{"kind", "player"}, {"team", *team}};
		for (auto it = p.begin(); it != p.end(); ++it) {
			if (it.key() == "loadout" || it.key() == "at" || it.key() == "kind" || it.key() == "bot" || it.key() == "kit") {
				entry[it.key()] = it.value();
			} else if (it.key() != "name" && it.key() != "ticket" && it.key() != "team") {
				err = where + ": unknown key \"" + it.key() + "\"";
				return false;
			}
		}
		spawn.push_back(entry);
		RosterPlayer player;
		player.name = name->get<std::string>();
		player.ticket = ticket->get<uint64_t>();
		player.team = static_cast<int32_t>(std::clamp<int64_t>(team->get<int64_t>(), -1, 255)); // start() checks it
		roster.players.push_back(player);
	}
	combat::Script script;
	if (!combat::parse_script(json{{"spawn", spawn}, {"inputs", json::array()}}.dump(), script, err)) {
		return false;
	}
	for (size_t i = 0; i < roster.players.size(); ++i) {
		RosterPlayer &player = roster.players[i];
		player.kind = script.spawn[i]; // #1003: the roster's kind, else "player"
		player.spot = script.spawn_at[i];
		player.bot = script.spawn_bot[i]; // #1019: the lobby's bot fill, "bot": level and "kit": true
		player.kit = script.spawn_kit[i] != 0;
		// P3a0: the bar too; skills_v2 step 7: the learned set ("passives") against the kind's tree
		if (!combat::resolve_script_loadout(world, player.kind, script.spawn_loadout[i], player.loadout, err)) {
			err = "roster: player " + player.name + ": " + err;
			return false;
		}
	}
	return true;
}

} // namespace net
