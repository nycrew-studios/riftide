// What each player did in the raid, for the missions (#1902; docs/architecture-progression.md section 1.9). The raid
// host feeds RaidCounter every stepped tick's events, in emit order, where it already drains them; the result line
// carries a player's RaidCounts as "counts". It decides nothing and writes no sim state: it reads the world after
// the step through a const reference, so no checksum moves and the recording replays without it.
//
// Per player slot, while that player's raid still runs (its own EV_KO earlier in the same tick ends the counting; any
// outcome but running closes the slot for the ticks after):
// - kills: a count per monster kind name, from an EV_KO whose `other` (the last hit, as XP's kill rule: not shared)
//   is the player's actor and whose `actor` is not a player;
// - players: an EV_KO of a player of another team whose `other` (a down player's downer since #981) is this player;
//   a KO with no `other` (a quit or the raid's timer while down) goes to its downer from EV_DOWN or EV_DOWN_OUT, as
//   XP pays it;
// - seams: an EV_SEAM_OPEN whose `actor` is the player.
#pragma once

#include "combat/events.h"
#include "combat/types.h"
#include "combat/world.h"

#include <array>
#include <cstdint>
#include <map>
#include <string>
#include <vector>

namespace net {

struct RaidCounts {
	std::map<std::string, uint32_t> kills; // monster kind name -> kills; a kind with none is absent
	uint32_t players = 0;                  // players of another team it killed
	uint32_t seams = 0;                    // seams it tore open
	bool operator==(const RaidCounts &) const = default;
};

// The result line's "counts" object (JSON text): {"kills": {kind: n}, "players": n, "seams": n}, every count of 0
// left out ("kills" too when it holds none), so a player who did nothing has {}.
std::string counts_json(const RaidCounts &counts);

class RaidCounter {
public:
	// One stepped tick's events, as World::drain_events returned them, read against `world` after that step.
	void observe(const combat::World &world, const std::vector<combat::Event> &events);
	// A player slot's counts so far; empty for a slot out of range.
	RaidCounts counts(int player_slot) const;

private:
	struct Seat {
		int32_t slot = -1; // a player's slot; -1: not a player
		int32_t team = 0;
	};
	// The player behind `actor`: the live actor's, else, for one the step freed (an extract, a quit) before its
	// events are read, the player it was at the end of the last tick; slot -1 for anyone else.
	Seat seat_of(const combat::World &world, int actor) const;

	std::array<RaidCounts, combat::kMaxPlayers> counts_;
	std::array<bool, combat::kMaxPlayers> out_{}; // its raid has ended: nothing more counts
	std::array<Seat, combat::kMaxPlayers> downer_; // a down player's downer, until it stands or dies
	std::array<Seat, combat::kMaxActors> seats_;   // each actor's player as of the last observe
};

} // namespace net
