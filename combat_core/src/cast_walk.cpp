// Movement while casting and move_cancel (#69, cast_walk_permille): separated from world.cpp to keep world.cpp
// below its size cap (docs/agents/standards.md).
#include "combat/world.h"

#include "combat/data.h"
#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

// Aligns heading with held WASD when a move that walked while aimed finishes, so walk() continues along the travel
// direction instead of braking along the aim axis; with no key held, clears walk_mps.
void World::finish_cast_walk(int i, const MoveDef &md) {
	if (md.cast_walk_permille <= 0) {
		return;
	}
	ActorState &s = state_.actors[i];
	Real dx = 0;
	Real dz = 0;
	if (held_facing(s, Facing::Input, dx, dz)) {
		s.face_x = dx;
		s.face_z = dz;
	} else {
		s.walk_mps = 0;
	}
}

namespace {

// A buffered command or held-light repeat that can still cancel this move (when move_cancel opens before the chain
// window) beats walking out, so holding WASD while tapping or holding LMB chains cleanly instead of aborting into a
// 1-tick walk and restarting light_1. bar is the actor's skill bar when it has one (P3a): its Q/E/R are judged by the
// bar's moves and its retired keys by nothing, as World::effective_binding resolves them. can_pay(m): whether the
// actor's stamina and mana pay move m's costs as World::stamina_cost_of and mana_cost_of give them (skills_v2 step 7).
template <typename CanPay>
bool has_pending_cancel(const GameData &data, const ActorState &s, const MoveDef &md, const SkillBarActor *bar,
		const CanPay &can_pay) {
	const ActorKindDef &kd = data.kinds[s.kind];
	const bool hold_light = kd.hold_to_repeat && (s.held & HELD_LIGHT) && s.buffer[0].cmd < 0;
	if (s.buffer[0].cmd < 0 && !hold_light) {
		return false;
	}
	MoveMask upcoming = 0;
	for (const CancelDef &c : md.cancel) {
		if (c.frames.last >= s.move_frame) {
			upcoming |= c.into_mask;
		}
	}
	if (upcoming == 0) {
		return false;
	}
	auto ready_move = [&](int m) {
		if (m < 0 || !(upcoming & move_bit(m))) {
			return false;
		}
		return s.cooldown[m] <= 0 && can_pay(m);
	};
	auto ready = [&](int cmd) {
		if (cmd < 0 || cmd >= CMD_COUNT || (bar != nullptr && is_retired_bar_cmd(cmd))) {
			return false;
		}
		const int slot = bar != nullptr ? skill_bar_slot_of(cmd) : -1;
		if (slot >= 0) {
			return ready_move(bar->moves[slot]);
		}
		for (int m : kd.commands[cmd].moves) {
			if (ready_move(m)) {
				return true;
			}
		}
		return false;
	};
	if (hold_light) {
		return ready(CMD_LIGHT);
	}
	for (int j = 0; j < kBufferSlots && s.buffer[j].cmd >= 0; ++j) {
		if (ready(s.buffer[j].cmd)) {
			return true;
		}
	}
	return false;
}

} // namespace

// Move cancel (#69): from the move's move_cancel frame a held movement key ends the move; walk() runs this tick.
bool World::move_cancel(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	const bool ordered = s.cast_aim.mode && !md.jump.enabled && md.belt_slot < 0 &&
			(md.kind == MoveKind::Attack || md.kind == MoveKind::Dodge);
	if (ordered ? !in_follow_through(s) :
			(md.move_cancel <= 0 || s.move_frame < md.move_cancel || s.charging || s.pos.y > 0)) {
		return false;
	}
	const auto can_pay = [this, i, &s](int m) { // H4-H5: the costs under the actor's passives
		const Real stamina = stamina_cost_of(i, m);
		const Real mana = mana_cost_of(i, m);
		return !(stamina > 0 && s.stamina < stamina) && !(mana > 0 && s.mana < mana);
	};
	if (!ordered && has_pending_cancel(data_, s, md, skill_bar_active(i) ? &skill_bar_.actors[i] : nullptr, can_pay)) {
		return false;
	}
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	if (wx * wx + wz * wz <= kMoveDeadZone * kMoveDeadZone) {
		return false;
	}
	emit(make_event(t, EV_MOVE_CANCEL, i, -1, s.move, s.move_frame));
	finish_cast_walk(i, md);
	s.move = -1;
	s.move_frame = 0;
	s.frame_advanced = 0;
	s.carry_mps = 0;
	s.vel = Vec3{};
	return true;
}

// Camera-relative locomotion during an attack with cast_walk_permille > 0: moves s.pos along held WASD while keeping
// the move's facing (so Facing::Aim strafes, walks and backpedals cleanly while aiming at the crosshair).
void World::cast_walk(int i) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	if (md.cast_walk_permille <= 0 || s.pos.y > 0) {
		return;
	}
	const ActorKindDef &kd = data_.kinds[s.kind];
	constexpr Real kSpeedEps = Real(0.001);
	const Real acc = kd.accel_mps2 * kDt;
	const Real dec = kd.decel_mps2 * kDt;
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	const Real l2 = wx * wx + wz * wz;
	if (l2 <= kMoveDeadZone * kMoveDeadZone) {
		s.walk_mps = s.walk_mps - dec > kSpeedEps ? s.walk_mps - dec : Real(0);
		return;
	}
	const Real l = std::sqrt(l2);
	const Real dx = wx / l;
	const Real dz = wz / l;
	const Real base = (s.held & HELD_WALK) ? kd.walk_speed : kd.run_speed;
	const Real haste = Real(move_speed_permille(i)) * Real(0.001) * (Real(carry_speed_permille(i)) * Real(0.001)); // #1334
	const Real target = base * haste * (Real(md.cast_walk_permille) * Real(0.001)) * (l > Real(1) ? Real(1) : l);
	Real v = s.walk_mps;
	if (s.cast_aim.mode) {
		v = target;
	} else if (v < target) {
		v = v + acc >= target - kSpeedEps ? target : v + acc;
	} else {
		v = v - dec <= target + kSpeedEps ? target : v - dec;
	}
	if (v <= 0) {
		return;
	}
	const Real step = v * kDt;
	Real step_x = dx * step;
	Real step_z = dz * step;
	// Avoid double-counting carried run speed along the facing axis on moves that have both carry and cast_walk.
	if (s.carry_mps > 0 && md.carry.enabled && s.move_frame <= md.carry.frames) {
		const Real carry_step =
				s.carry_mps * kDt * Real(md.carry.frames - s.move_frame + 1) / Real(md.carry.frames);
		const Real along = step_x * s.face_x + step_z * s.face_z;
		if (along > 0) {
			const Real overlap = std::min(along, carry_step);
			step_x -= s.face_x * overlap;
			step_z -= s.face_z * overlap;
		}
	}
	s.pos.x += step_x;
	s.pos.z += step_z;
	s.walk_mps = v;
	s.walking = 1;
	s.moved = 1;
}

// Held-guard tactical walk: moves along held WASD at cast_walk_permille while turning to aim when facing == Aim.
void World::guard_walk(int i) {
	ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	if (md.cast_walk_permille <= 0) {
		return;
	}
	if (md.facing == Facing::Aim) {
		yaw_forward(s.in_aim_yaw, s.face_x, s.face_z);
	}
	cast_walk(i);
}

} // namespace combat
