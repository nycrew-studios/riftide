// The roster file's players (combat_server raid --roster, netcode/server/main.cpp): moved out of the server's main so a
// net test reads a roster the way the server does (P3a0, docs/research/skill-loadout.md 6.6).
#pragma once

#include "net/raid_host.h"

#include "combat/world.h"

#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace net {

struct SavedKit;

// SPEC-0030 AC-1. The lobby writes the same loadout format that the roster reader and replay parser consume.
nlohmann::json roster_loadout(const SavedKit &kit, const std::vector<std::string> &worn_slots);

// The roster's "players" list as a replay script's spawn list, parsed and resolved as spawn_script does
// (combat::resolve_script_loadout: locks, items and the skill bar): one loader for loadouts, whether a script or a
// roster names them. Fills roster.players (empty before), one per entry; false (with err) on a malformed entry or an
// unknown name.
bool read_roster_players(const nlohmann::json &players, const combat::World &world, Roster &roster, std::string &err);

} // namespace net
