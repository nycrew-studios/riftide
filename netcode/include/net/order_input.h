#pragma once

#include "combat/types.h"

#include <cstdint>

namespace net {

// Match World::set_order_input's bound in world metres, before narrowing the pair to Real.
constexpr combat::Real kMaxOrderCoordinate = 32768;

struct OrderInput {
	bool enabled = false; // false: legacy raw input. An enabled order can explicitly have no target.
	int32_t target = -1;
	bool has_point = false;
	combat::Real x = 0;
	combat::Real z = 0;

	bool operator==(const OrderInput &) const = default;

	static bool in_bounds(double value) {
		return value >= -kMaxOrderCoordinate && value <= kMaxOrderCoordinate;
	}

	bool valid() const {
		return target >= -1 && target < combat::kMaxActors && (enabled || (target == -1 && !has_point)) &&
				(has_point ? in_bounds(x) && in_bounds(z) : x == 0 && z == 0);
	}

	// Validate JS numbers before narrowing. Bad targets become explicit no-target, never legacy or actor zero.
	static OrderInput from_frame(bool enabled, double target, bool has_point, double x, double z) {
		OrderInput order;
		if (enabled) {
			order.enabled = true;
			if (target >= 0 && target < combat::kMaxActors && target == static_cast<int32_t>(target)) {
				order.target = static_cast<int32_t>(target);
			}
			if (has_point && in_bounds(x) && in_bounds(z)) {
				order.has_point = true;
				order.x = static_cast<combat::Real>(x);
				order.z = static_cast<combat::Real>(z);
			}
		}
		return order;
	}
};

// A tick has only one order. Preserve a delayed command's cast point when folding it into a newer frame;
// prefer the on-time frame when both commands carry points or neither does.
inline OrderInput merged_order(const OrderInput &current, uint32_t commands,
		const OrderInput &delayed, uint32_t delayed_commands) {
	return delayed_commands && (!commands || (delayed.has_point && !current.has_point)) ? delayed : current;
}

} // namespace net
