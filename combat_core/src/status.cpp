#include "combat/status.h"

#include "combat/world.h"
#include "internal.h"

#include <algorithm>

namespace combat {
namespace {

// A stronger application takes over the status magnitude and source. Either application can refresh expiry.
void refresh(StatusSlot &slot, const StatusSlot &next) {
	const uint64_t expires = std::max(slot.expires, next.expires);
	if (next.permille > slot.permille) {
		slot = next;
	}
	slot.expires = expires;
}

} // namespace

bool queue_status(StatusState &state, const World &world, int target, int source,
		StatusType type, int permille, int duration_ticks, uint64_t event_tick) {
	if (!world.valid_actor(target) || !world.valid_actor(source) ||
			world.state().actors[target].ko || world.is_down(target)) {
		return false;
	}
	state.ever = 1;
	StatusActor &actor = state.actors[target];
	const uint64_t next_tick = event_tick + 1;
	actor.pending_tick = next_tick;
	const StatusSlot next{next_tick + static_cast<uint64_t>(duration_ticks), permille,
			source, world.state().actors[source].generation, 0};
	refresh(actor.pending[static_cast<int>(type)], next);
	return true;
}

void World::step_statuses(uint64_t tick) {
	if (statuses_.ever == 0) {
		return;
	}
	for (int id = 0; id < state_.actor_count; ++id) {
		StatusActor &actor = statuses_.actors[id];
		const bool ready = actor.pending_tick == tick;
		for (int type = 0; type < kStatusTypes; ++type) {
			StatusSlot &live = actor.live[type];
			if (live.expires <= tick) {
				live = StatusSlot{};
			}
			if (ready) {
				refresh(live, actor.pending[type]);
				actor.pending[type] = StatusSlot{};
			}
		}
		if (ready) {
			actor.pending_tick = 0;
		}
	}
}

int World::status_permille(int actor, StatusType type) const {
	if (statuses_.ever == 0 || !valid_actor(actor)) {
		return 1000;
	}
	return 1000 - statuses_.actors[actor].live[static_cast<int>(type)].permille;
}

} // namespace combat
