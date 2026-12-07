// The haul and how a descent ends (#198; docs/gdd-dungeon.md "Risk: falling
// and leaving", "Playing together", "A descent").
//
// A descent is a level with an exit; the court has none, so there nothing pays
// a haul and nothing ends. Each monster keeps the health each player's hits took
// off it, by player slot (ActorState::damage_from, hits.cpp: a killing hit
// counts only the health it took, so the last hit is worth nothing extra; a
// monster's hits earn nothing, #585). At its KO its haul,
// rules.json haul.per_kind of its kind times its spawn's haul_mult, rounded, is
// split among the players by their share of that damage: each share rounded
// down, the remainder to the largest share (a tie: the lowest id). A monster
// that heals at home after a leash forgets it (brain.cpp).
//
// After the hits of each tick the descent ends, at most once, the first that
// holds of: cleared (a live player inside the exit box, edges included), fell
// (every player down) and left (a live player sent LEAVE this tick). Every
// player then keeps all of its haul, or 1 - loss_on_fall, or 1 - loss_on_leave
// of it, rounded down; one descent_end each. From then on the sim keeps
// ticking but no brain runs and no input applies (world.cpp).
//
// A player here is an actor with a player_slot (#586), whatever its team: the
// raid's rules replace the haul and the descent later.
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

void World::award_haul(int victim, uint64_t t) {
	if (!data_.arena.has_exit || state_.descent != DESCENT_RUNNING) {
		return;
	}
	const ActorState &v = state_.actors[victim];
	const ActorKindDef &kd = data_.kinds[v.kind];
	if (v.player_slot >= 0) {
		return;
	}
	const std::vector<LevelSpawnDef> &spawns = data_.arena.spawns;
	const Real mult = (v.level_spawn >= 0 && v.level_spawn < static_cast<int>(spawns.size()))
			? spawns[v.level_spawn].haul_mult
			: Real(1);
	// per_kind <= 1e6 and haul_mult <= 1000 (data.cpp), so the haul fits an int32.
	const int64_t total = static_cast<int64_t>(std::floor(Real(data_.rules.haul.for_kind(kd.name)) * mult + Real(0.5)));
	// A player's damage sits at its player_slot (#585); the split still goes in actor id order.
	auto dealt = [&](int j) -> int32_t {
		const ActorState &p = state_.actors[j];
		return (p.active && p.player_slot >= 0) ? v.damage_from[p.player_slot] : 0;
	};
	int64_t sum = 0;
	for (int j = 0; j < state_.actor_count; ++j) {
		sum += dealt(j);
	}
	if (total <= 0 || sum <= 0) {
		return;
	}
	int64_t share[kMaxActors] = {};
	int64_t given = 0;
	int largest = -1;
	for (int j = 0; j < state_.actor_count; ++j) {
		if (dealt(j) <= 0) {
			continue;
		}
		share[j] = total * dealt(j) / sum;
		given += share[j];
		if (largest < 0 || share[j] > share[largest]) {
			largest = j;
		}
	}
	share[largest] += total - given;
	for (int j = 0; j < state_.actor_count; ++j) {
		if (share[j] <= 0) {
			continue;
		}
		ActorState &p = state_.actors[j];
		p.haul = static_cast<int32_t>(std::min<int64_t>(int64_t(p.haul) + share[j], INT32_MAX));
		emit(make_event(t, EV_HAUL, j, victim, -1, static_cast<int32_t>(share[j]), dealt(j)));
	}
}

void World::check_descent(uint64_t t) {
	if (!data_.arena.has_exit || state_.descent != DESCENT_RUNNING) {
		return;
	}
	const ArenaDef &arena = data_.arena;
	int players = 0;
	int down = 0;
	int in_exit = -1;
	int leaving = -1;
	for (int i = 0; i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (!s.active || s.player_slot < 0) {
			continue;
		}
		++players;
		if (s.ko) {
			++down;
			continue;
		}
		if (in_exit < 0 && s.pos.x >= arena.exit_min_x && s.pos.x <= arena.exit_max_x && s.pos.z >= arena.exit_min_z &&
				s.pos.z <= arena.exit_max_z) {
			in_exit = i;
		}
		const PendingInput &p = pending_[i][t % kInputRing];
		if (leaving < 0 && p.tick == t && (p.commands & bit(CMD_LEAVE))) {
			leaving = i;
		}
	}
	if (in_exit >= 0) {
		end_descent(DESCENT_CLEARED, in_exit, t);
	} else if (players > 0 && down == players) {
		end_descent(DESCENT_FELL, -1, t);
	} else if (leaving >= 0) {
		end_descent(DESCENT_LEFT, leaving, t);
	}
}

void World::end_descent(int outcome, int by, uint64_t t) {
	state_.descent = outcome;
	const HaulDef &haul = data_.rules.haul;
	const Real loss = outcome == DESCENT_FELL ? haul.loss_on_fall
			: outcome == DESCENT_LEFT         ? haul.loss_on_leave
											  : Real(0);
	for (int i = 0; i < state_.actor_count; ++i) {
		ActorState &s = state_.actors[i];
		if (!s.active) {
			continue;
		}
		// Every button lets go and nothing waits in a buffer: the descent is over.
		const ActorKindDef &kd = data_.kinds[s.kind];
		s.in_move_x = 0;
		s.in_move_z = 0;
		end_sprint(s, kd, false);
		s.held &= ~(HELD_GUARD | HELD_LIGHT | HELD_SPRINT | HELD_SPRINT_SPENT);
		for (BufferedCommand &b : s.buffer) {
			b = BufferedCommand{};
		}
		if (s.player_slot < 0) {
			continue;
		}
		const int32_t kept =
				std::clamp(static_cast<int32_t>(std::floor(Real(s.haul) * (Real(1) - loss))), int32_t(0), s.haul);
		s.haul_lost = s.haul - kept;
		s.haul = kept;
		emit(make_event(t, EV_DESCENT_END, i, by, -1, kept, s.haul_lost, -1, outcome));
	}
}

} // namespace combat
