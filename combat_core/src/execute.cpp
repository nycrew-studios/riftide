// The execute finisher (SPEC-0001 §3.3, §4, AC-7; GDD §3.3; decided by Pablo 2026-12-11): a standing player of the
// raid within down.revive_reach_m of a down rival (another team's player) sends `execute` (F pressed) and channels
// down.execute_ticks standing still, as a revive does (downed.cpp): a channel of N ticks finishes on its start tick
// + N - 1. On done the rival's down ends finished (down_out finished), then its KO, then raid_death in this tick's
// step_raid, the kill its downer's (#981) as for a hit that empties the pool. The channel ends early, the rival still
// down, on revive_stop (F released), a hit on the executor, a movement input, a command on raid.json's
// channel_interrupts, leaving the reach, the executor down or KO'd, or the rival gone (revived, extracted, dead).
// The rival's bleed runs on and it may crawl away (out of reach ends it): Apex's "stylish but costly" finisher.
//
// Refusals, the first that holds: over, dead (KO'd), downed, not_down (itself or not down), squadmate (same team:
// a squadmate is revived, never executed), reach, busy (the actor revives, executes or tears already, is in a move
// or a reaction, or the rival has an executor or a reviver: Pablo 2026-12-11, no finisher while a revive runs; a
// revive started on a rival under a running finisher is still allowed). State: DownPlayer::executing, counted by channel_ticks (a player
// revives or executes, never both). Distances squared on the ground plane; no rng.
#include "combat/world.h"

#include "internal.h"

namespace combat {

using namespace detail;

namespace {

bool in_reach(const ActorState &a, const ActorState &b, Real r) {
	const Real dx = a.pos.x - b.pos.x;
	const Real dz = a.pos.z - b.pos.z;
	return dx * dx + dz * dz <= r * r;
}

} // namespace

// One `execute` action of actor i on actor ti, in revive_actions' push order.
void World::execute_action(int i, int ti, uint64_t t) {
	const ActorState &s = state_.actors[i];
	const int slot = s.player_slot;
	const bool player = s.active && slot >= 0 && slot < kMaxPlayers;
	int refusal = -1;
	if (!player || raid_.raid_over || raid_.players[slot].outcome != RAID_RUNNING) {
		refusal = REFUSE_OVER;
	} else if (s.ko) {
		refusal = REFUSE_DEAD;
	} else if (is_down(i)) {
		refusal = REFUSE_DOWNED;
	} else if (ti == i || !is_down(ti)) {
		refusal = REFUSE_NOT_DOWN;
	} else if (state_.actors[ti].team == s.team) {
		refusal = REFUSE_SQUADMATE;
	} else if (!in_reach(s, state_.actors[ti], raid_data_.rules.down.revive_reach_m)) {
		refusal = REFUSE_REACH;
	} else {
		const int tslot = state_.actors[ti].player_slot;
		bool taken = false;
		for (int k = 0; k < kMaxPlayers && !taken; ++k) {
			taken = down_.players[k].executing == tslot;
		}
		const bool revived = down_.players[tslot].reviver >= 0; // Pablo 2026-12-11: no finisher while a revive runs
		if (taken || revived || down_.players[slot].reviving >= 0 || down_.players[slot].executing >= 0 ||
				raid_.players[slot].channel_seam >= 0 || s.move >= 0 || s.react_phase != RP_NONE) {
			refusal = REFUSE_BUSY;
		}
	}
	if (refusal >= 0) {
		emit(make_event(t, EV_ITEM_REFUSED, i, -1, -1, RAID_EXECUTE, -1, -1, refusal));
		return;
	}
	down_.players[slot].executing = state_.actors[ti].player_slot;
	down_.players[slot].channel_ticks = 0;
	emit(make_event(t, EV_EXECUTE, i, ti, -1, raid_data_.rules.down.execute_ticks));
}

// Ends slot's execute with event execute_end (actor -1: the executor left, nothing to tell); on done its target's
// down ends finished and it is KO'd, the kill its downer's.
void World::end_execute(int slot, int actor, int end, uint64_t t) {
	DownPlayer &r = down_.players[slot];
	const int tslot = r.executing;
	int target = -1;
	for (int j = 0; j < state_.actor_count && target < 0; ++j) {
		if (state_.actors[j].active && state_.actors[j].player_slot == tslot) {
			target = j;
		}
	}
	r.executing = -1;
	r.channel_ticks = 0;
	if (actor >= 0) {
		emit(make_event(t, EV_EXECUTE_END, actor, target, -1, 0, 0, -1, end));
	}
	if (end != REVIVE_DONE || target < 0) {
		return;
	}
	const int killer = down_killer(target, actor); // #981: the downer, as for a finishing hit
	end_down(target, DOWN_OUT_FINISHED, killer, t);
	raid_ko(target, t, killer);
}

// (2b) The execute channels, by the executor's slot, after the revives' (a revive done this tick ends it gone). A hit
// is any EV_HIT on the executor this tick: the tail of events_.
void World::step_execute(uint64_t t) {
	const DownDef &dd = raid_data_.rules.down;
	for (int slot = 0; slot < kMaxPlayers; ++slot) {
		DownPlayer &r = down_.players[slot];
		if (r.executing < 0) {
			continue;
		}
		int i = -1;
		int ti = -1;
		for (int j = 0; j < state_.actor_count; ++j) {
			const ActorState &o = state_.actors[j];
			i = (o.active && o.player_slot == slot) ? j : i;
			ti = (o.active && o.player_slot == r.executing) ? j : ti;
		}
		if (i < 0) {
			end_execute(slot, -1, REVIVE_GONE, t);
			continue;
		}
		const ActorState &s = state_.actors[i];
		bool hit = false;
		for (auto e = events_.rbegin(); e != events_.rend() && e->tick == t && !hit; ++e) {
			hit = e->type == EV_HIT && e->other == i;
		}
		const PendingInput &in = pending_[i][t % kInputRing];
		int end = -1;
		if (s.ko || is_down(i)) {
			end = REVIVE_DOWN;
		} else if (ti < 0 || !is_down(ti)) {
			end = REVIVE_GONE;
		} else if (hit) {
			end = REVIVE_HIT;
		} else if (s.in_move_x != 0 || s.in_move_z != 0) {
			end = REVIVE_MOVED;
		} else if (in.tick == t && (in.commands & raid_data_.rules.channel_interrupts) != 0) {
			end = REVIVE_COMMAND;
		} else if (!in_reach(s, state_.actors[ti], dd.revive_reach_m)) {
			end = REVIVE_REACH;
		}
		if (end < 0 && ++r.channel_ticks < dd.execute_ticks) {
			continue;
		}
		end_execute(slot, i, end < 0 ? REVIVE_DONE : end, t);
	}
}

} // namespace combat
