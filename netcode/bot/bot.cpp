// net::Bot (#682): see bot.h.
#include "bot.h"

#include "combat/command.h"
#include "combat/raid.h"
#include "combat/state.h"

#include <algorithm>
#include <cmath>
#include <utility>

namespace net {

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kWobbleStep = 0.04;   // the camera's turn a tick, at most, radians
constexpr double kWobbleMax = 0.3;     // and its reach either side of the heading
constexpr uint64_t kLightEveryTicks = 12;
constexpr double kDodgeChance = 1.0 / 120; // a tick, in range
constexpr double kBlockChance = 1.0 / 180;
constexpr uint64_t kBlockMinTicks = 30;
constexpr uint64_t kBlockSpanTicks = 30; // held kBlockMinTicks plus up to this many
constexpr int kDodges[4] = {combat::CMD_DODGE_LEFT, combat::CMD_DODGE_RIGHT, combat::CMD_DODGE_BACK,
		combat::CMD_DODGE_FORWARD};

constexpr uint32_t bit(int command) { return 1u << command; }

bool live(const combat::ActorState &a) { return a.active != 0 && a.ko == 0 && a.hp > 0; }

double wrap(double yaw) {
	while (yaw >= kPi) {
		yaw -= 2 * kPi;
	}
	while (yaw < -kPi) {
		yaw += 2 * kPi;
	}
	return yaw;
}

struct Target {
	bool found = false;
	int index = -1; // the actor, chest or seam
	double x = 0;
	double z = 0;
	double d2 = 0;
};

void consider(Target &best, int index, double x, double z, double from_x, double from_z) {
	const double d2 = (x - from_x) * (x - from_x) + (z - from_z) * (z - from_z);
	if (!best.found || d2 < best.d2) {
		best = Target{true, index, x, z, d2};
	}
}

} // namespace

Bot::Bot(Transport &transport, combat::PoseTexts texts, ClientConfig config, EventSink &sink, uint32_t seed) :
		session_(transport, std::move(texts), std::move(config), sink),
		rng_(seed != 0 ? seed : 0x9E3779B9u) {
	phase_ = next() % kCycleTicks;
	wander_yaw_ = (unit() * 2 - 1) * kPi;
}

uint32_t Bot::next() {
	rng_ ^= rng_ << 13;
	rng_ ^= rng_ >> 17;
	rng_ ^= rng_ << 5;
	return rng_;
}

int Bot::advance() {
	const int stepped = session_.advance(session_.ready() ? think() : LocalInput{});
	if (session_.ready()) {
		session_.loaded(); // once; false after the first
	}
	return stepped;
}

LocalInput Bot::think() {
	LocalInput in;
	in.order.enabled = true;
	const combat::World &world = session_.world();
	const combat::State &state = world.state();
	const int32_t me = session_.local_actor();
	if (me < 0 || me >= combat::kMaxActors || !live(state.actors[me])) {
		if (blocking_) { // let the guard go, so a revived actor does not stand guarding
			in.commands |= bit(combat::CMD_GUARD_RELEASE);
			blocking_ = false;
		}
		return in;
	}
	const combat::ActorState &self = state.actors[me];
	const double ax = double(self.pos.x);
	const double az = double(self.pos.z);
	const uint64_t t = session_.present_tick() + 1;
	const uint64_t cycle = (t + phase_) / kCycleTicks;
	const bool fighting = (t + phase_) % kCycleTicks < kFightTicks;
	wobble_ = std::clamp(wobble_ + (unit() - 0.5) * 2 * kWobbleStep, -kWobbleMax, kWobbleMax);

	Target target;
	const combat::RaidLevelDef &raid = world.raid_data().level;
	const bool to_seam = cycle % 2 == 1;
	if (fighting) {
		for (int i = 0; i < combat::kMaxActors; ++i) {
			const combat::ActorState &o = state.actors[i];
			if (i != me && live(o) && o.team != self.team) {
				consider(target, i, double(o.pos.x), double(o.pos.z), ax, az);
			}
		}
	} else if (raid.has_raid && to_seam) {
		for (int k = 0; k < combat::kSeams; ++k) {
			consider(target, k, double(raid.seams[k].x), double(raid.seams[k].z), ax, az);
		}
	} else if (raid.has_raid) {
		for (size_t k = 0; k < raid.chests.size(); ++k) {
			const combat::RaidSpotDef &c = raid.chests[k].spot;
			consider(target, static_cast<int>(k), double(c.x), double(c.z), ax, az);
		}
	}
	const double reach = fighting ? kSwingRangeM : kReachM;
	const bool close = target.found && target.d2 <= reach * reach;
	if (blocking_ && (t >= block_until_ || !fighting || !close)) {
		in.commands |= bit(combat::CMD_GUARD_RELEASE);
		blocking_ = false;
	}

	// The heading: toward the target (forward is (-sin, -cos) of the yaw), else a wander picked each cycle.
	if (!target.found && (t + phase_) % kCycleTicks == 0) {
		wander_yaw_ = (unit() * 2 - 1) * kPi;
	}
	const double heading = target.found ? std::atan2(-(target.x - ax), -(target.z - az)) : wander_yaw_;
	const double yaw = wrap(heading + wobble_);
	in.yaw = static_cast<combat::Real>(yaw);
	if (!close) {
		// The world direction turned back by the camera's yaw (the inverse of combat::rotate_by_yaw).
		const double dx = -std::sin(heading);
		const double dz = -std::cos(heading);
		const double c = std::cos(yaw);
		const double s = std::sin(yaw);
		in.move_x = static_cast<combat::Real>(dx * c - dz * s);
		in.move_z = static_cast<combat::Real>(dz * c + dx * s);
		return in;
	}
	if (fighting) {
		if (blocking_) {
			return in;
		}
		if (unit() < kBlockChance) {
			in.commands |= bit(combat::CMD_GUARD);
			block_until_ = t + kBlockMinTicks + next() % kBlockSpanTicks;
			blocking_ = true;
		} else if (unit() < kDodgeChance) {
			in.commands |= bit(kDodges[next() % 4]);
		} else {
			in.order.target = target.index;
			if (t % kLightEveryTicks == 0) in.commands |= bit(combat::CMD_LIGHT);
		}
		return in;
	}
	if (acted_cycle_ != cycle) {
		acted_cycle_ = cycle;
		combat::RaidAction action;
		if (to_seam) {
			action.op = combat::RAID_TEAR;
			action.seam = target.index;
			++tears_;
		} else {
			action.op = combat::RAID_TAKE;
			action.place = combat::PLACE_CHEST;
			action.index = target.index;
			action.slot = -1;
			++takes_;
		}
		in.raid_action = action;
	}
	return in;
}

} // namespace net
