// The recording writer (#854): a played raid as a replay script (format in poses/README.md), the inverse of
// parse_script. One owner of the format: the raid host (netcode/) fills a Recording and calls write_recording, and
// the script it gets replays through combat_replay to the checksums it names.
#pragma once

#include "combat/command.h"
#include "combat/world.h"

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace combat {

// A spawn entry: the roster's player, in order (actor i is player i).
struct RecordingPlayer {
	std::string name; // only names the player in an error
	int team = 1;
	Loadout loadout;
	std::optional<SpawnSpot> spot; // none: the level's player start
	std::string kind = "player";   // its actor kind: its class's (#1003)
	int bot = -1;                  // a BotLevel: the spawn entry's "bot" (#1019); -1 for a person
	bool kit = false;              // with bot: the spawn entry's "kit" (#1193)
};

// An input as apply_script_tick pushes it: the values the world was given, not the wire's quantised ones.
struct RecordingInput {
	uint64_t tick = 0;
	int actor = 0;
	Real move_x = 0;
	Real move_z = 0;
	Real yaw = 0;
	Real pitch = 0;
	uint32_t commands = 0; // a bit per Command
	bool has_raid_action = false;
	RaidAction raid_action; // default-constructed when has_raid_action is false
	bool has_aim_yaw = false; // #1067: written as "aim_yaw" only when given (none: the aim is the yaw)
	Real aim_yaw = 0;
	bool has_order = false;
	int target = -1;
	bool has_point = false;
	Real point_x = 0;
	Real point_z = 0;
};

// A world command applied at a tick; a spawn names its kind by index into the world's linked kinds.
struct RecordingWorld {
	uint64_t tick = 0;
	int type = WCMD_SPAWN;
	int kind = 0; // WCMD_SPAWN
	WorldSpawn spawn;
	int actor = -1; // WCMD_DESPAWN
};

struct Recording {
	std::string title; // the start of "notes": what recorded it
	uint32_t seed = 0;
	std::string level; // the level file from the repo root, a script's "level"; required
	std::string xp_floor; // #1864: the floor XP was counted on (World::set_xp_floor), a script's "xp_floor"; "" none
	bool bots_external = false; // a culled raid: the server drove its bots, whose inputs are in `inputs`
	std::vector<RecordingPlayer> players;
	std::vector<RecordingInput> inputs;  // in the order applied
	std::vector<RecordingWorld> world;   // likewise
};

// `out` becomes the script's text, one entry a line: the recording, the world's tick count and its two checksums
// (World::checksum, raid_checksum) as the script's expectations. `world` is the one the raid was played in, stepped
// to its end. An input or world entry the world refused (a kind not linked, a raid action push_raid_action
// refuses) is left out, as the world never applied it. False, with err, for a recording the format cannot name: no
// level, an item or move the world does not hold, a bag with a gap.
bool write_recording(const World &world, const Recording &rec, std::string &out, std::string &err);

} // namespace combat
