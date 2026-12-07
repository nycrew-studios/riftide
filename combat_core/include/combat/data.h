// JSON loaders for poses/ files. Each parses and validates one file's text
// into GameData, replacing the matching part; names are resolved later by
// GameData::link(). On failure they fill err, return false and leave data
// untouched. nlohmann/json stays inside data.cpp.
#pragma once

#include "combat/defs.h"

#include <string>
#include <string_view>

namespace combat {

constexpr int kSchemaVersion = 1;

// Accepts one move object, an array of move objects, or {"moves": [...]}.
// Moves are merged by name (a later load replaces an earlier one).
bool load_moves_json(GameData &data, std::string_view text, std::string &err);
bool load_reactions_json(GameData &data, std::string_view text, std::string &err);
bool load_actors_json(GameData &data, std::string_view text, std::string &err);
bool load_arena_json(GameData &data, std::string_view text, std::string &err);
bool load_rules_json(GameData &data, std::string_view text, std::string &err);
bool load_sides_json(GameData &data, std::string_view text, std::string &err); // #586: poses/sides.json

} // namespace combat
