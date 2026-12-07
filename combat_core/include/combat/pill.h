// The pill (terrain milestone 2, docs/research/terrain-plan.md): a basic movement body for traversal maps, switched on
// by a traversal config's "pill" block (poses/raid/floors/<floor>.json traversal.pill). A player on such a floor moves
// as a pill instead of through its moves while it is free (on the ground a buffered move command, an attack, a skill,
// a spell or a dodge, still starts its move: terrain M32): it walks and sprints as its kind does, and jumps by
// physics, not by a jump move: no take-off frames, no landing lock, steering in the air, a double jump, a short hop when JUMP_RELEASE comes
// while it rises, a jump pressed a little before landing kept (buffer_ticks) and one pressed a little after walking off
// an edge allowed (coyote_ticks). With storeys, a pill in the air gets onto higher ground only once its feet are over
// it (air_step_m), and low walls hold it off by its real height in the air (storeys.cpp). On ground at least
// slide_min_deg steep (a steep rock's top, tools/terrain/rocks.py) it slides: the walk is not read, the uphill part of
// its speed is dropped (a running landing never carries it up and over), and it speeds up downhill as a body on a
// frictionless slope does (horizontally g sin a cos a, up to slide_max_mps); a held key steers it a little across the
// slope (slide_steer_mps2), and it can still jump.
// Its state lives beside State (as ArcherState does), so every level without a pill keeps its checksums.
#pragma once

#include "combat/types.h"

#include <cstdint>
#include <string>
#include <type_traits>

namespace combat {

struct PillDef {
	bool enabled = false;
	Real gravity_mps2 = 0;   // the pill's own fall, apart from the level's
	Real jump_mps = 0;       // the take-off speed from the ground (or within coyote_ticks of leaving it)
	Real air_jump_mps = 0;   // each jump in the air
	int jumps = 0;           // jumps before landing again, the ground's included (2: a double jump)
	Real hop_mps = 0;        // JUMP_RELEASE while rising faster than this cuts the rise to it (a short hop)
	Real air_accel_mps2 = 0; // steering in the air, toward the held direction at the walk's full speed
	int coyote_ticks = 0;    // a ground jump still allowed this many ticks after walking off an edge
	int buffer_ticks = 0;    // a jump pressed this many ticks before it can happen is kept
	Real air_step_m = 0;     // with storeys: in the air, ground more than this over the feet stops it (a face)
	Real slide_slope = 0;    // tan(slide_min_deg), to 1e-6: ground steeper than this slides it
	Real slide_max_mps = 0;  // the slide's top speed along the ground
	Real slide_steer_mps2 = 0; // a held key's steering across the slope while it slides, toward the run's speed
};

struct PillActor {
	int32_t generation = -1;
	int32_t jumps_used = 0;
	int32_t coyote = 0;
	int32_t buffer = 0;
	int32_t held = 0;     // 1 from JUMP to JUMP_RELEASE
	int32_t rising = 0;   // 1 from a jump's take-off until it lands or the hop cut it
	int32_t airborne = 0; // 1 while last tick ended off the ground
	int32_t sliding = 0;  // 1 while it slides on steep ground
};
static_assert(std::is_trivially_copyable_v<PillActor>, "PillActor is checksummed as bytes");
static_assert(sizeof(PillActor) == 32, "PillActor is checksummed: change its layout on purpose");

struct PillState {
	PillActor actors[kMaxActors] = {};
};

struct GroundMesh;

// The "pill" block's JSON text into `out` (enabled on success); false with the reason in err.
bool parse_pill_def_json(const std::string &text, PillDef &out, std::string &err);

// The ground mesh's slope at (x, z): the gradient (dh/dx, dh/dz) of the triangle GroundMesh::height_at reads there;
// false where there is no mesh.
bool ground_gradient(const GroundMesh &mesh, Real x, Real z, Real &dx, Real &dz);

} // namespace combat
