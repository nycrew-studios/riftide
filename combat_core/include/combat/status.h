// Swordmaster statuses (skills_v2 P7). Statuses belong to the recipient's life and take effect on the tick
// after the qualifying hit or block. The live and pending slots are fixed and ordered by type.
#pragma once

#include "combat/types.h"

#include <cstddef>
#include <cstdint>
#include <type_traits>

namespace combat {

enum class StatusType : int32_t { Slow = 0,
	Fortify,
	Count };
constexpr int kStatusTypes = static_cast<int>(StatusType::Count);

struct StatusSlot {
	uint64_t expires = 0; // exclusive tick
	int32_t permille = 0; // magnitude of the reduction
	int32_t source = 0;
	int32_t source_generation = 0;
	int32_t pad = 0;
};

struct StatusActor {
	uint64_t pending_tick = 0;
	StatusSlot live[kStatusTypes] = {};
	StatusSlot pending[kStatusTypes] = {};
};

struct StatusState {
	int32_t ever = 0;
	int32_t pad = 0;
	StatusActor actors[kMaxActors] = {};
};

constexpr size_t kStatusStateSize = 13320;
static_assert(std::is_trivially_copyable_v<StatusState> && sizeof(StatusState) == kStatusStateSize);

class World;

// Queue an effect for a live, non-downed actor. The slot is cleared if its recipient leaves or starts another life.
bool queue_status(StatusState &state, const World &world, int target, int source,
		StatusType type, int permille, int duration_ticks, uint64_t event_tick);

} // namespace combat
