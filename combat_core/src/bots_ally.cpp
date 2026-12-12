// SPEC-0023. Squad decisions use the same inputs and perception as the ordinary raid brain.
#include "combat/world.h"
#include "combat/command.h"
#include "internal.h"

#include <algorithm>
#include <cstdint>

namespace combat {
using namespace detail;
namespace {
Real distance2(const ActorState &a, const ActorState &b) {
	const Real dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z;
	return dx * dx + dz * dz;
}
bool hurt(const ActorState &a, int threshold) {
	return int64_t(a.hp) * 1000 < int64_t(a.max_hp) * threshold;
}
} // namespace

bool World::bot_has_squad(int i) const {
	const ActorState &self = state_.actors[i];
	if (!bots_def_.ally.enabled || !in_raid(self)) return false;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &mate = state_.actors[j];
		if (j != i && mate.active && !mate.ko && mate.team == self.team && in_raid(mate) &&
				(bots_def_.ally.rival_squads || !is_bot(j))) return true;
	}
	return false;
}

// Remember only the squad health change, never the attacker's identity or position.
// A hit on a downed teammate drains the bleed pool instead of changing HP.
void World::bot_note_squad_hit(const Event &e) {
	if (!valid_actor(e.other) || e.value <= 0) return;
	const ActorState &mate = state_.actors[e.other];
	if (!in_raid(mate)) return;
	for (int j = 0; j < state_.actor_count; ++j) {
		if (j != e.other && state_.actors[j].team == mate.team && is_bot(j) && bot_has_squad(j)) {
			bots_.raid_ever = 1;
			bots_.raid[mate.player_slot].hit_tick = static_cast<int32_t>(std::min<uint64_t>(e.tick, INT32_MAX));
			return;
		}
	}
}

// Return false to continue through the existing fight or raid loop.
bool World::bot_support(int i, BotPlayer &b, BotRaid &r, PendingInput &in, uint64_t t, bool &seen) {
	const BotAllyDef &d = bots_def_.ally;
	ActorState &self = state_.actors[i];
	const DownPlayer &me = down_.players[self.player_slot];
	const Real reach = raid_data_.rules.down.revive_reach_m;
	const int previous = r.goal;
	bots_.raid_ever = 1;
	r.goal = BOT_GOAL_NONE;
	auto pause = [&](int goal) {
		if (previous == BOT_GOAL_LOOT || previous == BOT_GOAL_ROAM || previous == BOT_GOAL_LEAVE)
			b.saved_goal = previous;
		r.resume_ticks = d.resume_after_ticks;
		r.goal = goal;
	};
	auto approach = [&](int j, Real stand) {
		const ActorState &mate = state_.actors[j];
		if (distance2(self, mate) > stand * stand) {
			bot_raid_walk_to(i, mate.pos.x, mate.pos.z);
			return false;
		}
		clear_path(self);
		return true;
	};
	auto recent = [&](int slot, int ticks) {
		const int last = bots_.raid[slot].hit_tick;
		return last > 0 && int64_t(t) - last <= ticks;
	};
	auto nearer = [&](int j, int best) {
		return best < 0 || distance2(self, state_.actors[j]) < distance2(self, state_.actors[best]);
	};
	// Scope danger to the protected player. Never rank unperceived opponents by distance.
	auto threat = [&](int j, Real radius) {
		int best = -1;
		Real nearest = radius * radius;
		for (int k = 0; k < state_.actor_count; ++k) {
			if (!bot_may_target(i, k, bots_def_.levels[b.level]) || is_down(k) || !bot_perceives(i, k)) continue;
			const Real dist = distance2(state_.actors[j], state_.actors[k]);
			if (dist <= nearest && (best < 0 || dist < nearest)) {
				best = k;
				nearest = dist;
			}
		}
		return best;
	};
	auto fight = [&](int k) {
		if (b.target != k || b.target_generation != state_.actors[k].generation) {
			b.target = k;
			b.target_generation = state_.actors[k].generation;
			b.noted_move = -1;
			b.answer = BOT_ANSWER_NONE;
		}
		b.last_x = state_.actors[k].pos.x;
		b.last_z = state_.actors[k].pos.z;
		b.seen_tick = static_cast<int32_t>(t);
		seen = true;
		return false;
	};

	int standing = -1, human = -1, rescue = -1, protect = -1, channel = -1;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &mate = state_.actors[j];
		if (j == i || !mate.active || mate.ko || mate.team != self.team || !in_raid(mate)) continue;
		const Real dist = distance2(self, mate);
		if (!is_down(j)) {
			if (nearer(j, standing)) standing = j;
			if (!is_bot(j) && nearer(j, human)) human = j;
		}
		if (me.down) continue;
		if (me.reviving == mate.player_slot) channel = j;
		if (is_down(j) && dist <= d.revive_seek_m * d.revive_seek_m) {
			const DownPlayer &target = down_.players[mate.player_slot];
			if (target.reviver < 0 && !recent(self.player_slot, d.revive_clear_ticks) &&
					!recent(mate.player_slot, d.revive_clear_ticks) &&
					int64_t(t) - target.down_tick > d.revive_clear_ticks && threat(j, d.revive_safe_m) < 0) {
				if (nearer(j, rescue)) rescue = j;
			} else if (nearer(j, protect)) protect = j;
		} else if (dist <= d.protect_m * d.protect_m && nearer(j, protect) &&
				(recent(mate.player_slot, d.protect_recent_ticks) ||
				 (hurt(mate, d.protect_below_permille) && threat(j, d.protect_radius_m) >= 0))) {
			protect = j;
		}
	}
	if (me.down) {
		if (standing < 0 || distance2(self, state_.actors[standing]) > d.revive_seek_m * d.revive_seek_m)
			return false;
		pause(BOT_GOAL_CRAWL);
		approach(standing, reach);
		return true;
	}
	if (channel >= 0) {
		const int enemy = threat(channel, d.revive_abort_m);
		if (enemy < 0) {
			pause(BOT_GOAL_REVIVE);
			clear_path(self);
			return true;
		}
		RaidAction stop;
		stop.op = RAID_REVIVE_STOP;
		bot_raid_action(t, i, stop);
		pause(BOT_GOAL_PROTECT);
		return fight(enemy);
	}
	if (bot_drink(i, r, in, t)) return true;
	if (seen && hurt(self, d.retreat_below_permille)) {
		pause(BOT_GOAL_RETREAT);
		if (standing < 0) {
			const int seam = bot_nearest_seam(self, true);
			if (seam >= 0) {
				const auto &spot = raid_data_.level.seams[seam];
				bot_raid_walk_to(i, spot.x, spot.z);
			}
		} else {
			const Vec3 &enemy = state_.actors[b.target].pos;
			const Vec3 &mate = state_.actors[standing].pos;
			const Real dx = self.pos.x - enemy.x, dz = self.pos.z - enemy.z;
			if ((mate.x - self.pos.x) * dx + (mate.z - self.pos.z) * dz > 0)
				bot_raid_walk_to(i, mate.x, mate.z);
			else
				steer_toward(i, self.pos.x + dx, self.pos.z + dz);
		}
		return true;
	}
	if (rescue >= 0) {
		pause(BOT_GOAL_REVIVE);
		if (approach(rescue, reach) && self.move < 0 && self.react_phase == RP_NONE &&
				me.executing < 0 && raid_.players[self.player_slot].channel_seam < 0) {
			RaidAction revive;
			revive.op = RAID_REVIVE;
			revive.index = rescue;
			bot_raid_action(t, i, revive);
		}
		return true;
	}
	if (protect >= 0) {
		pause(BOT_GOAL_PROTECT);
		const int enemy = threat(protect, is_down(protect) ? d.revive_safe_m : d.protect_radius_m);
		if (enemy >= 0) return fight(enemy);
		approach(protect, reach);
		return true;
	}
	if (seen) {
		pause(BOT_GOAL_NONE);
		return false;
	}
	if (human >= 0 && distance2(self, state_.actors[human]) > d.follow_max_m * d.follow_max_m) {
		pause(BOT_GOAL_FOLLOW);
		approach(human, d.follow_max_m);
		return true;
	}
	if (r.resume_ticks > 0 && --r.resume_ticks > 0) {
		if (b.target >= 0) return false; // normal last-seen search
		clear_path(self);
		return true;
	}
	if (b.saved_goal != BOT_GOAL_NONE) {
		const int task = b.saved_goal;
		if (r.act_timer > 0) --r.act_timer;
		// Keep the target on every step back. Release it on the first take or if invalid.
		if (task == BOT_GOAL_LOOT && bot_loot(i, r, in, t)) return true;
		if (task == BOT_GOAL_LEAVE && bot_leaving(i, t)) {
			bot_leave(i, r, t);
			return true;
		}
		b.saved_goal = BOT_GOAL_NONE;
		if (task == BOT_GOAL_ROAM) {
			bot_roam(i, b, r);
			return true;
		}
	}
	return false;
}
} // namespace combat
