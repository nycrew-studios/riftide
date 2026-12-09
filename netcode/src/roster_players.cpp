// The roster file's players (net/roster_players.h).
#include "net/roster_players.h"

#include "combat/replay.h"

#include <algorithm>
#include <cstdint>

namespace net {

using nlohmann::json;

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
