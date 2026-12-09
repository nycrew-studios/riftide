// The soak's raid (#682): combat_bench's 15-room floor (combat_core/cli/bench_level.h) with 105 grunts and a raid
// block, and the roster of 20 players in 5 squads of 4 that plays it (M34: squads of 1 to 4, docs/decisions.md
// 2026-11-22; 15 in 5 squads of 3 and 110 grunts before, and 20 players and 110 grunts are past kMaxActors). The level
// is committed as game/tests/levels/net_raid_20.json (combat_net_soak --write-level), so the soak's recording replays
// from it.
//
// The raid block: the test preset (seams from tick 0, a 3-minute raid: poses/raid.json), a chest a room 3.5 m from
// its centre, and the three seams 12 m east of the centres of the first, third and fifth squad's rooms. Each squad
// starts in a row through its room's centre, 1.5 m apart, among that room's grunts.
#pragma once

#include "bench_level.h"

#include "net/raid_host.h"

#include <nlohmann/json.hpp>

#include <array>
#include <string>

namespace net::soak {

constexpr int kRooms = 15;
constexpr int kPlayers = 20;
constexpr int kSquadSize = 4;
constexpr int kGrunts = 105; // 7 a room: 125 actors of kMaxActors' 128
constexpr uint32_t kLevelSeed = 1; // combat_bench's default
constexpr std::array<int, kPlayers / kSquadSize> kSquadRooms = {0, 3, 6, 9, 12};
constexpr std::array<int, 3> kSeamRooms = {0, 6, 12};
constexpr double kSeamEastM = 12.0;
constexpr double kChestOffsetM = 2.5; // west and north of the centre: 3.5 m away
constexpr double kSquadSpacingM = 1.5;
constexpr uint64_t kTicketBase = 1000; // player i's ticket is kTicketBase + i
constexpr const char *kLevelFile = "game/tests/levels/net_raid_20.json";

inline std::string raid_level_json(double gravity) {
	using bench_level::room_centre;
	const bench_level::Level lv = bench_level::make_level(kRooms, kPlayers, kGrunts, kLevelSeed);
	nlohmann::json level = nlohmann::json::parse(bench_level::level_json(lv, kRooms, gravity), nullptr, false);
	nlohmann::json chests = nlohmann::json::array();
	for (int r = 0; r < kRooms; ++r) {
		const bench_level::Point c = room_centre(lv, r);
		chests.push_back({{"x", c.x - kChestOffsetM}, {"z", c.z - kChestOffsetM}, {"yaw_deg", 0}, {"table", "all_items"}});
	}
	nlohmann::json seams = nlohmann::json::array();
	for (int r : kSeamRooms) {
		const bench_level::Point c = room_centre(lv, r);
		seams.push_back({{"x", c.x + kSeamEastM}, {"z", c.z}, {"yaw_deg", 0}});
	}
	level["notes"] = "The soak's raid (#682, netcode/soak/raid_level.h; generated: combat_net_soak --write-level, never "
					 "edited by hand): combat_bench's 15-room floor at seed 1 with 105 grunts, a chest a room and three "
					 "seams, the test preset.";
	level["raid"] = {{"preset", "test"}, {"seams", seams}, {"chests", chests}};
	return level.dump() + "\n";
}

// The 20 players, squad s on team s + 1 in room kSquadRooms[s]; no loadout.
inline void add_players(Roster &roster) {
	const bench_level::Level lv = bench_level::make_level(kRooms, kPlayers, 0, kLevelSeed);
	for (int p = 0; p < kPlayers; ++p) {
		const int squad = p / kSquadSize;
		const bench_level::Point c = bench_level::room_centre(lv, kSquadRooms[static_cast<size_t>(squad)]);
		RosterPlayer player;
		player.name = std::string("bot") + (p < 9 ? "0" : "") + std::to_string(p + 1);
		player.team = squad + 1;
		player.ticket = kTicketBase + static_cast<uint64_t>(p);
		const double row = p % kSquadSize - (kSquadSize - 1) / 2.0; // -1.5 .. 1.5: the row centred on the room's centre
		player.spot = combat::SpawnSpot{static_cast<combat::Real>(c.x + kSquadSpacingM * row),
				static_cast<combat::Real>(c.z), 0};
		roster.players.push_back(player);
	}
}

} // namespace net::soak
