// Path counters (#622): what the monsters' path code did on this thread since the last reset, for combat_bench
// to say where a tick's time goes. The sim only adds to them: never read by it, not State, never hashed, so they
// change no result. One set per thread, like the searches' scratch (paths.cpp).
#pragma once

#include <cstdint>

namespace combat {

struct PathStats {
	uint64_t straight_lines = 0; // brain_walk_to's straight-line test to the target, one per walking monster a tick
	uint64_t searches = 0;       // plan_waypoint runs, by what asked for them (the first that holds, in this order):
	uint64_t by_no_plan = 0;     //   no waypoint kept (the line was clear last tick, or the last search gave none)
	uint64_t by_slot = 0;        //   the slot's periodic tick ((tick + slot) % replan_frames == 0)
	uint64_t by_reached = 0;     //   the waypoint reached
	uint64_t room_searches = 0;  // next_room's room-graph searches (a hunter whose target is in another room)
	uint64_t area_cells = 0;     // the search areas' cells, summed
	uint64_t cells_visited = 0;  // cells the floods took from their queue
	uint64_t unreached = 0;      // searches that never reached their goal (a full flood of what they can reach)
	uint64_t walk_lines = 0;     // straight-line tests in the waypoint walks
};

// This thread's counters. combat_bench resets them (= PathStats{}) and reads them round each step.
PathStats &path_stats();

} // namespace combat
