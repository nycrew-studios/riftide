// Opt-in traversal state lives beside combat State; legacy combat snapshots keep their layout.
#pragma once

#include "combat/pill.h"
#include "combat/types.h"

#include <cstdint>
#include <string>
#include <vector>

namespace combat {

constexpr int kMaxStoreys = 64;

struct CheckpointDef {
	std::string id;
	Real x = 0, z = 0, radius = 0;
};

// Storeys (#739): floors that lie over one another in the world are laid side by side in the sim's plane, storey k
// shifted k * pitch_m along x, so every flat rule (walls, bodies, hits, paths, reach) keeps them apart unchanged.
// A storey's ground runs a little past each seam with another storey, onto that storey's ground: that strip is a
// hand-over zone, and a player standing in one is handed to the zone's storey at the same world spot (x shifted by
// whole pitches) and height. A ground that falls away by more than fall_step_m in one tick is a drop: the actor
// keeps its world height and falls under the level's gravity. Ground more than climb_step_m over the actor's feet
// is a ledge it cannot walk up: the actor stays where it was.
struct StoreyZone {
	Real min_x = 0, min_z = 0, max_x = 0, max_z = 0; // sim plane, edges included
	int to = 0;                                      // the storey it hands to
};

struct StoreysDef {
	Real pitch_m = 0; // 0 = no storeys
	int count = 0;
	Real fall_step_m = 0;
	Real climb_step_m = 0;
	// The safety net (#1277): an actor over no ground mesh, more than this under the ground it last stood on, is put
	// back on that ground (EV_GROUND_RESCUE). 0 (no "rescue_below_m"): off.
	Real rescue_below_m = 0;
	std::vector<StoreyZone> zones; // in file order: the first zone holding the player hands it over
	std::vector<Vec3> bot_approaches; // optional, one walk-in point per zone, in the same sim strip

	// The storey whose strip of the plane holds x (storey 0 is centred on x = 0); -1 outside every strip.
	int storey_at(Real x) const;
};

struct TraversalDef {
	std::string realm; // dungeon (the town realm went with the town, 2026-11-30); no travel or mount state
	std::vector<CheckpointDef> checkpoints;
	StoreysDef storeys;
	PillDef pill; // the "pill" block (pill.h): its players move as pills
};

struct TraversalActor {
	int32_t generation = 0;
	int32_t checkpoint = -1;
};

struct TraversalState {
	TraversalActor actors[kMaxActors];
};

// An actor's storey bookkeeping, beside TraversalState so a level without storeys keeps its checksum.
struct StoreyActor {
	int32_t generation = 0;
	int32_t known = 0;   // 1 once x, z and ground_m hold last tick's spot and the ground under it
	int32_t falling = 0; // 1 while a drop's fall is being run here
	Real ground_m = 0;
	Real fall_mps = 0; // downward
	Real x = 0, z = 0;
	int32_t stood = 0;         // 1 once stood_x, stood_z hold the last spot it stood on over the ground mesh (#1277)
	Real stood_x = 0, stood_z = 0;
};
static_assert(sizeof(StoreyActor) == 40, "StoreyActor is checksummed: change its layout on purpose");

struct StoreyState {
	StoreyActor actors[kMaxActors];
};

} // namespace combat
