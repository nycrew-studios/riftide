// Reactions: authored knockback, launch with apex hold, knockdown arc with one
// bounce, juggle lift and gravity, down and get-up. All scripted displacement
// with exact constant-acceleration steps, never free physics (GDD). Launches,
// juggles and falls use the arena's one gravity, as jumps do (#96). A
// knockdown on an airborne target slams it down from where it is (#433).
#include "combat/world.h"

#include "internal.h"

#include <algorithm>

namespace combat {

using namespace detail;

namespace {

// Ticks to fall from rest at height h (m) under g to the first ground contact,
// with the sim's integrator, the contact tick included; 0 if it never lands.
int fall_ticks(Real h, Real g) {
	if (h <= 0 || g <= 0) {
		return 0;
	}
	ActorState s;
	s.pos.y = h;
	for (int n = 1; n < 100000; ++n) {
		integrate_vertical(s, g);
		if (touched_ground(s)) {
			return n;
		}
	}
	return 0;
}

} // namespace

// The reaction a hit starts on `target`: -1 (damage and hit-stop only, detail normal) for a reaction in the kind's
// shrug list (2026-12-01, #2146) or a slide reaction on a kind whose stagger_permille is 0 (2026-11-30), else
// `reaction`.
int World::kind_reaction(int target, int reaction) const {
	if (reaction < 0) {
		return reaction;
	}
	const ActorKindDef &kd = data_.kinds[state_.actors[target].kind];
	if ((kd.shrug_mask & bit(reaction)) != 0) {
		return -1;
	}
	if (data_.reactions.reactions[reaction].type != ReactionType::Slide) {
		return reaction;
	}
	return kd.stagger_permille == 0 ? -1 : reaction;
}

// A slide's frames (control lost, the push) scaled by the kind's stagger_permille, never under one.
static int stagger_frames(int frames, int permille) {
	return permille == 1000 || frames <= 0 ? frames : std::max(1, (frames * permille + 500) / 1000);
}

// A slide's distance scaled by the kind's stagger_permille (exact at 1000).
static Real stagger_m(Real m, int permille) {
	return permille == 1000 ? m : m * Real(permille) / Real(1000);
}

void World::begin_reaction(int target, int reaction, Real dir_x, Real dir_z) {
	ActorState &s = state_.actors[target];
	if (data_.kinds[s.kind].structure) {
		return; // forced reactions bypass kind_reaction()
	}
	const ReactionDef &rd = data_.reactions.reactions[reaction];
	// Any reaction interrupts the current move; a charge is lost (GDD), and so is the sprint (#175),
	// which a Shift + W held through the reaction resumes once the actor is free (#217).
	end_sprint(s, data_.kinds[s.kind], false);
	if (s.basic_target && s.move >= 0 && s.move_frame < data_.moves[s.move].first_active()) {
		s.basic_recovery = 0;
		s.cooldown[s.move] = 0;
	}
	s.basic_target = s.basic_generation = 0;
	s.move = -1;
	s.move_frame = 0;
	s.frame_advanced = 0;
	s.carry_mps = 0;
	s.charging = 0;
	s.charge_frames = 0;
	s.charge_released = 1;

	s.reaction = reaction;
	s.react_frame = 0;
	s.kb_dir_x = dir_x;
	s.kb_dir_z = dir_z;
	s.kb_frame = 0;
	s.kb_dist = 0;
	s.kb_len = 0;
	// A slide taken in the air (a jump) keeps falling; anything else starts its own flight.
	const Real fall_vy = (rd.type == ReactionType::Slide && s.pos.y > 0) ? s.vel.y : Real(0);
	s.vel = Vec3{0, fall_vy, 0};
	s.apex_hold = 0;
	s.apex_pending = 0;
	s.juggle_hits = 0;
	s.bounces_left = 0;
	s.down_len = rd.down_frames;
	s.getup_len = rd.getup_frames;

	switch (rd.type) {
		case ReactionType::Slide:
			s.react_phase = RP_SLIDE;
			s.react_len = stagger_frames(rd.control_lost, data_.kinds[s.kind].stagger_permille);
			s.kb_dist = stagger_m(rd.knockback_m, data_.kinds[s.kind].stagger_permille);
			// #296: the push may take fewer frames than the control loss (front-loaded).
			s.kb_len = rd.knockback_frames > 0 ? std::min(rd.knockback_frames, s.react_len) : s.react_len;
			break;
		case ReactionType::Launch: {
			// Up to height_m under the one gravity, pushed along (dir_x, dir_z) at the
			// speed that covers knockback_m over a whole flight from the ground; the
			// push is kept until landing, so the body flies a diagonal arc.
			s.react_phase = RP_AIR;
			s.react_len = 0;
			s.air_gravity = data_.arena.gravity;
			s.vel.y = std::sqrt(Real(2) * s.air_gravity * rd.launch_height_m);
			const Real flight = Real(2) * s.vel.y / s.air_gravity;
			s.vel.x = dir_x * rd.knockback_m / flight;
			s.vel.z = dir_z * rd.knockback_m / flight;
			s.apex_pending = rd.apex_hold_frames > 0 ? 1 : 0;
			break;
		}
		case ReactionType::Knockdown: {
			s.react_phase = RP_KD_AIR;
			s.react_len = 0;
			const Real arc = Real(rd.arc_frames) * kDt;
			s.air_gravity = Real(8) * rd.arc_height_m / (arc * arc);
			s.vel.y = s.air_gravity * arc * Real(0.5);
			s.vel.x = dir_x * rd.knockback_m / arc;
			s.vel.z = dir_z * rd.knockback_m / arc;
			s.bounces_left = rd.bounces;
			break;
		}
	}
}

// #2212: the second cast in crowd control's diminishing returns holds `permille` as long: a slide's control (its push
// kept, finished within it), a launch's or knockdown's time down. Called right after begin_reaction.
void World::shorten_reaction(int target, int permille) {
	ActorState &s = state_.actors[target];
	if (permille >= 1000) {
		return;
	}
	if (s.react_phase == RP_SLIDE) {
		s.react_len = std::max(1, (s.react_len * permille + 500) / 1000);
		s.kb_len = std::min(s.kb_len, s.react_len);
	} else {
		s.down_len = (s.down_len * permille + 500) / 1000;
	}
}

void World::juggle_hit(int target, int reaction, Real dir_x, Real dir_z) {
	ActorState &s = state_.actors[target];
	if (reaction >= 0 && data_.reactions.reactions[reaction].type == ReactionType::Knockdown) {
		// #433: a knockdown ends the juggle. The target slams down from where it is:
		// the knockdown's reaction, down and get-up, from rest at its height, under a
		// gravity that lands it within the knockdown's arc frames (the ground
		// knockdown's when that is enough), pushed knockback_m over the fall, then
		// the same bounce. A target still at the ground takes the ground knockdown.
		const ReactionDef &rd = data_.reactions.reactions[reaction];
		const Real h = s.pos.y;
		begin_reaction(target, reaction, dir_x, dir_z);
		if (h <= kLandEps) {
			return;
		}
		const Real arc = Real(rd.arc_frames) * kDt;
		const Real g = std::max(s.air_gravity, Real(2) * h / (arc * arc));
		const int ticks = fall_ticks(h, g);
		if (ticks > 0) {
			s.air_gravity = g;
			const Real fall = Real(ticks) * kDt;
			s.vel = Vec3{dir_x * rd.knockback_m / fall, 0, dir_z * rd.knockback_m / fall};
		}
		return;
	}
	const JuggleDef &j = data_.reactions.juggle;
	++s.juggle_hits;
	if (s.juggle_hits <= j.max_lift_hits) {
		// A hit pops a falling target back up rather than only slowing its fall.
		s.vel.y = std::max(s.vel.y, Real(0)) + j.lift_mps;
	}
	if (reaction >= 0) {
		const ReactionDef &rd = data_.reactions.reactions[reaction];
		int len = stagger_frames(rd.control_lost, data_.kinds[s.kind].stagger_permille);
		if (rd.type == ReactionType::Launch) {
			// A launch on an airborne target renews the push; the lift above does the rest.
			const Real flight = Real(2) * std::sqrt(Real(2) * s.air_gravity * rd.launch_height_m) / s.air_gravity;
			s.vel.x = dir_x * rd.knockback_m / flight;
			s.vel.z = dir_z * rd.knockback_m / flight;
			s.kb_len = 0;
			s.kb_frame = 0;
			return;
		}
		if (rd.knockback_frames > 0) {
			len = std::min(rd.knockback_frames, len);
		}
		s.kb_dir_x = dir_x;
		s.kb_dir_z = dir_z;
		s.kb_dist = stagger_m(rd.knockback_m, data_.kinds[s.kind].stagger_permille);
		s.kb_len = s.kb_dist > 0 ? len : 0;
		s.kb_frame = 0;
	}
}

void World::slide_knockback(ActorState &s) {
	if (s.kb_frame >= s.kb_len) {
		return;
	}
	++s.kb_frame;
	const Real d = s.kb_dist * ease_step(Ease::Out, s.kb_frame, s.kb_len);
	s.pos.x += s.kb_dir_x * d;
	s.pos.z += s.kb_dir_z * d;
	s.moved = 1;
}

void World::end_reaction(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const int reaction = s.reaction;
	s.react_phase = RP_NONE;
	s.reaction = -1;
	s.react_frame = 0;
	s.react_len = 0;
	s.kb_frame = 0;
	s.kb_len = 0;
	s.kb_dist = 0;
	s.vel = Vec3{};
	s.juggle_hits = 0;
	s.combo = 0;
	emit(make_event(t, EV_REACTION_END, i, -1, -1, 0, 0, reaction));
}

void World::advance_reaction(int i, uint64_t t) {
	ActorState &s = state_.actors[i];
	const int event = step_reaction(s);
	if (event == EV_REACTION_END) {
		end_reaction(i, t);
	} else if (event >= 0) {
		emit(make_event(t, event, i, -1, -1, 0, 0, s.reaction));
	}
}

// SPEC-0022 AC-11. Forecast only the current reaction. A later hit can replace it or change its duration.
int World::reaction_ticks_left(int actor) const {
	if (!valid_actor(actor)) {
		return 0;
	}
	const ActorState &a = state_.actors[actor];
	if (a.react_phase == RP_NONE || a.ko || is_down(actor)) {
		return 0;
	}
	// Only airborne phases need integration. Reuse the live step for apex holds, landings and bounces.
	// The bound matches flight_ticks in internal.h and prevents a non-landing state from hanging a viewer.
	const auto grounded = [](const ActorState &s) {
		// Control returns on the next tick after the last frame. Down falls through to get-up in the same tick.
		return std::max(0, s.react_len - s.react_frame) + (s.react_phase == RP_DOWN ? s.getup_len : 0) + 1;
	};
	if (a.react_phase == RP_AIR || a.react_phase == RP_KD_AIR || (a.react_phase == RP_SLIDE && a.pos.y > 0)) {
		ActorState projected = a;
		for (int n = 1; n < 100000; ++n) {
			if (step_reaction(projected) == EV_LAND) {
				return a.freeze + n + grounded(projected);
			}
		}
		return 0;
	}
	return a.freeze + grounded(a);
}

// Advance the supplied actor only. The live caller publishes the event. A forecast operates on a copy.
int World::step_reaction(ActorState &s) const {
	const ReactionDef &rd = data_.reactions.reactions[s.reaction];
	int event = -1;
	auto land = [&]() {
		s.pos.y = 0;
		s.vel = Vec3{};
		event = EV_LAND;
	};
	switch (s.react_phase) {
		case RP_SLIDE: {
			// Hit in the air (a jump): fall under the one gravity while sliding; control
			// returns no earlier than the landing.
			const bool airborne = s.pos.y > 0;
			if (airborne) {
				integrate_vertical(s, data_.arena.gravity);
				s.moved = 1;
				if (touched_ground(s)) {
					land();
				}
			}
			if (s.react_frame < s.react_len) {
				++s.react_frame;
				slide_knockback(s);
			} else if (!airborne) {
				return EV_REACTION_END;
			}
			return event;
		}

		case RP_AIR: {
			++s.react_frame;
			slide_knockback(s);
			if (s.vel.x != 0 || s.vel.z != 0) {
				s.pos.x += s.vel.x * kDt;
				s.pos.z += s.vel.z * kDt;
				s.moved = 1;
			}
			if (s.apex_hold > 0) {
				--s.apex_hold;
				return event;
			}
			const JuggleDef &j = data_.reactions.juggle;
			integrate_vertical(s, s.air_gravity * (Real(1) + j.gravity_per_hit * Real(s.juggle_hits)));
			if (s.apex_pending && s.vel.y <= kApexEps) {
				s.apex_pending = 0;
				s.apex_hold = rd.apex_hold_frames;
				s.vel.y = 0;
				return event;
			}
			if (touched_ground(s)) {
				land();
				s.juggle_hits = 0;
				s.react_phase = RP_DOWN;
				s.react_frame = 0;
				s.react_len = s.down_len;
			}
			return event;
		}

		case RP_KD_AIR:
			++s.react_frame;
			s.pos.x += s.vel.x * kDt;
			s.pos.z += s.vel.z * kDt;
			s.moved = 1;
			integrate_vertical(s, s.air_gravity);
			if (touched_ground(s)) {
				if (s.bounces_left > 0) {
					--s.bounces_left;
					const Vec3 v = s.vel;
					s.pos.y = 0;
					s.vel = Vec3{v.x * rd.restitution, -v.y * rd.restitution, v.z * rd.restitution};
					return EV_BOUNCE;
				} else {
					land();
					s.react_phase = RP_DOWN;
					s.react_frame = 0;
					s.react_len = s.down_len;
				}
			}
			return event;

		case RP_DOWN:
			if (s.react_frame < s.react_len) {
				++s.react_frame;
				return event;
			}
			if (s.ko) {
				return event; // KO'd (#208): it never gets up; a respawn resets it
			}
			s.react_phase = RP_GETUP;
			s.react_frame = 0;
			s.react_len = s.getup_len;
			[[fallthrough]];

		case RP_GETUP:
			if (s.react_frame < s.react_len) {
				++s.react_frame;
				return event;
			}
			return EV_REACTION_END;

		default:
			return event;
	}
}

} // namespace combat
