// Lunges stop at weapon range (#1585; poses/actors.json, a kind's "lunge_stop"; null or absent = off).
// While the kind runs a move with hitboxes, the forward part of its root motion and carry is cut so it gets no
// nearer to a body it can hit, in front of it within half_angle_deg of its facing, than reach_share of the move's
// longest hitbox reach (measured along the facing, centre to centre). It never steps back, and a body further away
// does not shorten the step. Stateless: it reads positions, so it adds no state and no checksum of its own.
#pragma once

#include "combat/types.h"

#include <string>
#include <string_view>

namespace combat {

struct LungeStopDef {
	bool enabled = false;
	Real reach_share = 0;
	Real half_angle_deg = 0;
	Real cos_half = 1; // derived: det_cos(half_angle_deg)
};

// "null" is off.
bool parse_lunge_stop_json(std::string_view json_text, LungeStopDef &out, std::string &err);

} // namespace combat
