// Wandering monsters (terrain milestone 32, docs/research/terrain-m32.md): a level monster whose spawn carries a
// "wander" list of points walks its own random route through them while it sleeps, alone, instead of standing still
// until a player enters its room. Its spawn and its points come from the map's rules (tools/terrain/wander_spawns.py
// writes them into the joined floor's level), never from a hand.
//   Wander  (wake WAKE_ASLEEP, not hidden, a wander list): on free ticks it walks (its kind's walk speed, the walk
//           mode held) to its current point, round rock on a path (brain_walk_to, paths.cpp); within arrive_m of it,
//           it stands for a dwell drawn from [dwell_min_ticks, dwell_max_ticks], then draws its next point from the
//           others. A leg longer than leg_max_ticks, or one whose path parks it short of the point, ends early: the
//           next point is drawn. It never wakes for a player inside its room or wake box (the sleepers' rule); it
//           wakes, alone (its spawn is a group of one), when it sees one: within its kind's brain sight_m, on its
//           storey, no rock that blocks hits on the line (World::sees' test), tested every leash.sight_every_ticks
//           ticks per monster, or when a hit wakes it (hits.cpp). Awake, it chases and leashes as every level
//           monster does; back home it sleeps, and so wanders again.
// Every draw is the monster's own rng (ActorState::rng). The numbers are poses/dungeon/rules.json's "wander" block.
// Its state lives beside State (as PillState does) and joins raid_checksum() from the first tick a monster wanders,
// so every level without wanderers keeps its checksums.
#pragma once

#include "combat/types.h"

#include <cstdint>
#include <string>
#include <type_traits>
#include <vector>

namespace combat {

// rules.json "wander" (absent: no monster wanders, whatever its spawn says).
struct WanderRulesDef {
	bool enabled = false;
	int dwell_min_ticks = 0; // how long it stands at a point it reached, drawn in [min, max]
	int dwell_max_ticks = 0;
	Real arrive_m = 0;       // a point within this is reached
	int leg_max_ticks = 0;   // a leg still walking after this many ticks gives up on its point
};

// One point of a spawn's route: on the walkable floor, in the level's frame.
struct WanderPoint {
	Real x = 0;
	Real z = 0;
};

struct WanderActor {
	int32_t generation = -1; // the slot's generation it was set up for: a reused slot starts again
	int32_t point = -1;      // the point it walks to (an index into its spawn's wander list)
	int32_t dwell = 0;       // ticks left standing at the point it reached
	int32_t leg = 0;         // ticks spent on this leg
	int32_t legs = 0;        // points reached or given up on
	int32_t walking = 0;     // 1 while this module holds its walk mode (cleared when it wakes)
};
static_assert(std::is_trivially_copyable_v<WanderActor>, "WanderActor is checksummed as bytes");
static_assert(sizeof(WanderActor) == 24, "WanderActor is checksummed: change its layout on purpose");

struct WanderState {
	WanderActor actors[kMaxActors] = {};
	int32_t ever = 0; // 1 from the first tick a monster wanders: the state then joins raid_checksum()
	int32_t pad = 0;
};
static_assert(std::is_trivially_copyable_v<WanderState>, "WanderState is checksummed as bytes");
static_assert(sizeof(WanderState) == sizeof(WanderActor) * kMaxActors + 8, "WanderState has no padding");

// The "wander" rules block's JSON text into `out` (enabled on success); false with the reason in err.
bool parse_wander_rules_json(const std::string &text, WanderRulesDef &out, std::string &err);

// A spawn's "wander" list's JSON text ([[x, z], ...], at least two points) into `out`; false with the reason in err.
bool parse_wander_points_json(const std::string &text, std::vector<WanderPoint> &out, std::string &err);

} // namespace combat
