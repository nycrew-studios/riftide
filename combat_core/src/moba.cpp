// Player orders are sampled every tick. A basic is never a buffered free swing:
// the current target, reach, visibility and attack clock must all agree.
#include "combat/world.h"
#include "combat/basic_attack.h"
#include "combat/perks.h"
#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {
using namespace detail;

namespace {
constexpr int kWeaveTicks = 5;
constexpr int kChainMemoryTicks = 120;
const uint32_t kSpells = bit(CMD_SKILL_Q) | bit(CMD_HEAVY) | bit(CMD_SKILL_E) | bit(CMD_SKILL_R);

Real bearing(const ActorState &s, Real x, Real z, Real fallback) {
	const Real dx = x - s.pos.x;
	const Real dz = z - s.pos.z;
	return dx * dx + dz * dz > kMoveDeadZone * kMoveDeadZone ? det_atan2(-dx, -dz) : fallback;
}
} // namespace

// An order may replace follow-through, never the tick that fires a shot, moves
// the last metre of a dash, creates a hazard, or resolves a melee contact.
bool World::in_follow_through(const ActorState &s) const {
	if (!s.cast_aim.mode || s.move < 0 || s.charging || s.pos.y > 0) return false;
	const MoveDef &md = data_.moves[s.move];
	if (s.basic_target) return s.move_frame > md.first_active();
	if (md.belt_slot >= 0 || md.jump.enabled || md.guard.enabled ||
			(md.kind != MoveKind::Attack && md.kind != MoveKind::Dodge)) return false;
	int through = md.first_active();
	for (const auto &h : md.hitboxes) through = std::max(through, h.frames.last);
	for (const auto &h : md.hazards) through = std::max(through, h.frame);
	for (const auto &p : md.projectiles) through = std::max(through, p.frame);
	for (const auto &r : md.root_motion) through = std::max(through, r.frames.last);
	if (md.heal.enabled) through = std::max(through, md.heal.frame);
	if (md.kind == MoveKind::Dodge) through = std::max(through, md.last_active());
	return s.move_frame > through;
}

// Follow authored light-to-light links rather than indexing the command's
// priority list, which also contains aerial attacks and is not in combo order.
void World::advance_basic_chain(ActorState &s, const MoveDef &md) {
	static_assert(kMaxMoves <= 255);
	s.basic_next = s.basic_grace = 0;
	for (const CancelDef &link : md.cancel) {
		for (const int next : data_.kinds[s.kind].commands[CMD_LIGHT].moves) {
			if (!(link.into_mask & move_bit(next)) || data_.moves[next].from_idle) continue;
			s.basic_next = static_cast<uint8_t>(next + 1);
			s.basic_grace = kChainMemoryTicks;
			return;
		}
	}
}

// Flashes communicate a normal hit. A hero that resisted the reaction must
// not lose control anyway to several overlapping projectiles' hit-stop.
void World::impact_pause(ActorState &s, int reaction, int detail, int hitstop) {
	if (data_.kinds[s.kind].player && !s.ko && (reaction < 0 || detail == HIT_ARMOR)) return;
	s.freeze = std::max(s.freeze, hitstop);
}

bool World::set_order_input(int actor, uint64_t tick, int target, bool has_point, Real x, Real z) {
	if (target < -1 || target >= kMaxActors ||
			(has_point && (!std::isfinite(x) || !std::isfinite(z) || std::fabs(x) > 32768 || std::fabs(z) > 32768))) {
		return false;
	}
	PendingInput *p = pending_for(actor, tick);
	if (!p) return false;
	p->has_order = true;
	p->order_target = target;
	p->cursor = has_point ? CastAim{2, 0, x, z} : CastAim{1, 0, 0, 0};
	return true;
}

void World::apply_order(int i, PendingInput &p, uint64_t t) {
	ActorState &s = state_.actors[i];
	const BasicProfile kit = basic_profile(data_.kinds[s.kind].name);
	// Keep tracking while the requested skill goes through its resource and
	// cooldown checks. An unavailable skill must not swallow a pending hit.
	const bool attacking = s.move >= 0 && s.basic_target != 0;
	const bool winding = attacking && s.move_frame < data_.moves[s.move].first_active();
	const bool spell = winding && (p.commands & kSpells);
	const int target = spell ? s.basic_target - 1 : p.order_target;
	// Target is continuous intent; a network tick can repeat a destination
	// without repeating the one-shot command bits.
	const bool basic = target >= 0 || (p.commands & bit(CMD_LIGHT)) != 0;
	p.commands &= ~(bit(CMD_LIGHT) | bit(CMD_LIGHT_HOLD) | bit(CMD_LIGHT_RELEASE) | bit(CMD_BACKSTEP_SLASH));
	s.held &= ~HELD_LIGHT;
	const bool casting = (p.commands & ~(bit(CMD_SKILL_RELEASE) | bit(CMD_GUARD_RELEASE) |
			bit(CMD_SPRINT_HOLD) | bit(CMD_SPRINT_RELEASE) | bit(CMD_WALK_TOGGLE))) != 0;
	const bool point = p.cursor.mode == 2;
	const Real yaw = p.has_aim_yaw ? p.aim_yaw : p.yaw;
	p.cursor.yaw = point ? bearing(s, p.cursor.x, p.cursor.z, yaw) : yaw;
	p.has_move = true;
	p.has_aim_yaw = true;
	p.aim_yaw = p.cursor.yaw;
	p.pitch = 0;
	p.basic_ready = false;

	// Stop, retarget and spell orders interrupt a wind-up. Once released, the
	// projectile and the attack clock belong to the old shot, even while kiting.
	const bool same = attacking && s.basic_target == target + 1 && valid_actor(target) &&
			s.basic_generation == state_.actors[target].generation;
	if ((!casting || spell) && basic && target != i && valid_actor(target)) {
		const ActorState &o = state_.actors[target];
		const Real dx = o.pos.x - s.pos.x;
		const Real dz = o.pos.z - s.pos.z;
		const Real reach = kit.reach + data_.kinds[o.kind].hurt_radius;
		const bool revealed = actor_revealed_by_flare(s.team, target);
		Vec3 blocked;
		const bool visible = !o.ko && !concealed(o) && o.team != s.team && relation(i, target).hits &&
				!rock_between(s.pos, o.pos) && (revealed ||
				(o.phantom_step_ticks <= kPhantomStepStealthCutoff && !camo_hides(i, target, Real(24)) &&
				(!raid_.gadgets_ever || sight_clear_with_gadgets(s.pos.x, ground_at(s.pos.x, s.pos.z) + s.pos.y + 1,
						s.pos.z, o.pos.x, ground_at(o.pos.x, o.pos.z) + o.pos.y + 1, o.pos.z, Real(0.05), blocked))));
		p.move_x = p.move_z = 0;
		if (visible) {
			p.aim_yaw = bearing(s, o.pos.x, o.pos.z, yaw);
			// Allow a running target one wind-up's travel. A dash or broken
			// vision still escapes; the extra reach cannot start a new attack.
			const Real limit = reach + (same && winding ? data_.kinds[o.kind].run_speed * kDt * kit.windup : 0);
			p.basic_ready = dx * dx + dz * dz <= limit * limit;
			if (!p.basic_ready) brain_walk_to(i, o.pos.x, o.pos.z);
		}
	} else if (!casting && point && !basic && (p.move_x || p.move_z)) {
		const Real dx = p.cursor.x - s.pos.x;
		const Real dz = p.cursor.z - s.pos.z;
		if (dx * dx + dz * dz <= Real(0.01)) {
			p.move_x = p.move_z = 0;
		} else {
			brain_walk_to(i, p.cursor.x, p.cursor.z);
		}
	} else if (basic && !casting) {
		p.move_x = p.move_z = 0;
	}
	if (attacking && (!same || !p.basic_ready)) {
		emit(make_event(t, EV_MOVE_CANCEL, i, -1, s.move, s.move_frame));
		if (winding) {
			s.basic_recovery = 0;
			s.cooldown[s.move] = 0;
		}
		s.move = -1;
		s.move_frame = s.frame_advanced = s.basic_target = 0;
		s.carry_mps = 0;
		s.vel = Vec3{};
	} else if (winding) {
		s.cast_aim.yaw = p.aim_yaw;
		yaw_forward(p.aim_yaw, s.face_x, s.face_z);
	}
	if (s.move >= 0 && s.cast_aim.mode) p.aim_yaw = s.cast_aim.yaw;
}

void World::ordered_basic(int i, const PendingInput &p, uint64_t t) {
	ActorState &s = state_.actors[i];
	// A belt action has its own attack-cancel window. Let try_command check it
	// so an explicit target order can interrupt a drink before it commits.
	if (!p.basic_ready || p.order_target < 0 ||
			(s.move >= 0 && data_.moves[s.move].belt_slot < 0 && !in_follow_through(s)) ||
			s.basic_recovery || s.buffer[0].cmd >= 0) return;
	const ActorState &o = state_.actors[p.order_target];
	bool started = false;
	const CastAim old = s.cast_aim;
	const Real yaw = s.in_aim_yaw;
	s.in_aim_yaw = bearing(s, o.pos.x, o.pos.z, p.aim_yaw);
	s.cast_aim = CastAim{1, s.in_aim_yaw, 0, 0};
	try_command(i, CMD_LIGHT, started, t);
	if (!started) {
		s.cast_aim = old;
		s.in_aim_yaw = yaw;
		return;
	}
	s.basic_target = p.order_target + 1;
	s.basic_generation = o.generation;
	s.basic_recovery = basic_profile(data_.kinds[s.kind].name).interval;
}

bool World::try_buffered(int i, const BufferedCommand &b, bool &started, uint64_t t, bool chord) {
	ActorState &s = state_.actors[i];
	const CastAim old = s.cast_aim;
	const Real yaw = s.in_aim_yaw;
	const int casts = s.casts;
	const int move = s.move;
	if (b.aim.mode && move >= 0 && (bit(b.cmd) & kSpells) && !in_follow_through(s)) {
		const MoveDef &md = data_.moves[move];
		if (s.basic_target) {
			// The clock already advanced this tick. A press with five or
			// fewer ticks left waits until the attack actually goes out.
			const BasicProfile kit = basic_profile(data_.kinds[s.kind].name);
			if (s.basic_recovery < kit.interval - kit.windup + kWeaveTicks) return false;
		} else if (!urgent_command(i, b.cmd) && !md.jump.enabled && md.belt_slot < 0) {
			return false;
		}
	}
	s.cast_aim = b.aim;
	// Resolve the stored world point from the actual launch position, e.g.
	// when the input arrived at the beginning of a dash or a moving channel.
	if (b.aim.mode == 2) s.cast_aim.yaw = bearing(s, b.aim.x, b.aim.z, b.aim.yaw);
	if (b.aim.mode) s.in_aim_yaw = s.cast_aim.yaw;
	const bool used = try_command(i, b.cmd, started, t, chord);
	if (casts == s.casts && move == s.move) {
		s.in_aim_yaw = yaw;
		s.cast_aim = old;
	}
	return used;
}

void World::heal_allies(int i, uint64_t t) {
	const ActorState &s = state_.actors[i];
	const MoveDef &md = data_.moves[s.move];
	if (md.name != "wz_nova" || md.hazards.empty() || s.team == 0) return;
	const Real radius = md.hazards.front().radius;
	for (int j = 0; j < state_.actor_count; ++j) {
		ActorState &other = state_.actors[j];
		if (i == j || !other.active || other.ko || other.team != s.team || !data_.kinds[other.kind].player ||
				is_down(j) || other.hp >= other.max_hp) continue;
		const Real dx = s.pos.x - other.pos.x;
		const Real dz = s.pos.z - other.pos.z;
		if (dx * dx + dz * dz > radius * radius || rock_between(s.pos, other.pos)) continue;
		const int amount = std::min(md.heal.amount, other.max_hp - other.hp);
		other.hp += amount;
		emit(make_event(t, EV_HEAL, j, i, s.move, amount, md.heal.amount));
	}
}
} // namespace combat
