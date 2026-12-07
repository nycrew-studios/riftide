// A replay script's "world" list (#589, #674), parsed apart from replay.cpp, which is past its size limit
// (docs/agents/standards.md). Not installed.
#pragma once

#include "combat/replay.h"

#include <nlohmann/json.hpp>

#include <cstdint>
#include <string>
#include <vector>

namespace combat {
// A spawn loadout's "items" block into out's item ids and #1994's uids (script_loadout.cpp); false with err.
bool parse_loadout_items(const nlohmann::json &o, const std::string &where, ScriptLoadout &out, std::string &err);
} // namespace combat

namespace combat::detail {

// [{"tick", "spawn": {...} | "despawn": actor, "notes"}], one command per entry, into out sorted by tick (then file
// order); last_tick grows to the latest tick. False (with err naming the entry) on anything else.
bool parse_script_world(const nlohmann::json &world, std::vector<ScriptWorldEntry> &out, uint64_t &last_tick,
		std::string &err);

} // namespace combat::detail
