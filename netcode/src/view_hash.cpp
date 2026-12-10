#include "net/view_hash.h"

#include "combat/world.h"

#include <algorithm>
#include <cstring>

namespace net {

namespace {

uint32_t bits(combat::Real v) {
	uint32_t u = 0;
	std::memcpy(&u, &v, sizeof(u));
	return u;
}

} // namespace

uint32_t view_hash(const combat::State &state, const combat::ActorMask *only) {
	uint64_t h = 0xcbf29ce484222325ULL;
	const int limit = std::min(state.actor_count, combat::kMaxActors);
	for (int i = 0; i < limit; ++i) {
		const combat::ActorState &a = state.actors[i];
		if (a.active == 0 || (only != nullptr && !only->test(i))) {
			continue;
		}
		// What the sim makes of an actor, not what its brain thinks: the brain fields differ by design.
		const uint32_t fields[] = {static_cast<uint32_t>(i), static_cast<uint32_t>(a.generation),
				static_cast<uint32_t>(a.kind), static_cast<uint32_t>(a.team), static_cast<uint32_t>(a.player_slot),
				static_cast<uint32_t>(a.hp), static_cast<uint32_t>(a.ko), bits(a.pos.x), bits(a.pos.y), bits(a.pos.z),
				static_cast<uint32_t>(a.move), static_cast<uint32_t>(a.move_frame),
				static_cast<uint32_t>(a.react_phase)};
		h = combat::fnv1a(fields, sizeof(fields), h);
	}
	const uint32_t folded = static_cast<uint32_t>(h ^ (h >> 32));
	return folded != 0 ? folded : 1u;
}

} // namespace net
