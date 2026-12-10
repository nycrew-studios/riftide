// The view hash (culling hardening): the desync check of a culled raid, where the full state hash cannot match
// because a peer's world lacks what its player cannot see. It covers what both sides hold: the live actors a peer
// sees. The host hashes the live actors in the peer's visibility, the client every live actor in its confirmed world;
// a ghost, a missing actor or one that drifted (a hit from something unseen) differs, and the client asks for a
// snapshot as it does on a full-hash mismatch. Brain fields are left out: a bot's brain runs on the server only.
#pragma once

#include "combat/state.h"

#include <cstdint>

namespace net {

// Never 0: a culled tick packet's 0 means "no hash this tick" (the view is changing, a snapshot is on its way).
// `only` = nullptr: every live actor.
uint32_t view_hash(const combat::State &state, const combat::ActorMask *only = nullptr);

} // namespace net
