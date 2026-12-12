#pragma once

#include "combat/types.h"

#include <string_view>

namespace combat {

// Reach to the target's hurtbox, minimum start-to-start interval and wind-up
// in simulation ticks. These are also the range previews shown by the client.
struct BasicProfile {
	Real reach;
	int interval;
	int windup;
};

constexpr BasicProfile basic_profile(std::string_view kind) {
	if (kind == "z_archer") return {11, 49, 11};
	if (kind == "wizard") return {10, 63, 15};
	return {Real(2.25), 60, 14};
}

} // namespace combat
