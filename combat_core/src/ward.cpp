// The warded Bellwarden and the Sanctuary bell hold (#1215, epic #1208; docs/areas/dungeon-falls-objectives.md items 5
// and 9, its edge cases 13-18, 22, 31, 32 and 66, and the owner's D2: one shared meter, no freeze).
//
// The ward: the level's ward spawn (raid.objectives.ward.spawn, a grunt_elite stand-in) is warded while it is not
// awake. A hit, a hazard or a projectile on it lands as EV_WARDED and takes no damage (take_damage, hits.cpp), and
// it never wakes with its group (wake_group, brain.cpp), so it sleeps on until the bell.
//
// The hold, each tick, in step_objectives after the interact channel (#1213), which runs after every hit of the tick:
// (1) presence: a live player in the raid, not down and not KO'd, within hold_radius_m of the hold's centre, actors
// by id; monsters and down players never count; (2) the one shared meter steps +1 while anyone is present, else -1,
// never below 0; (3) at hold_ticks it rings: EV_HOLD_DONE and a hold_done toll. Ringing is final.
//
// The wake applies at the end of the tick the bell rang, after that tick's hits (so those were warded): awake for
// good, EV_WAKE and a wake toll from the boss, its group woken, and every live player-owned hazard cleared, so no
// damage stacked on it while it slept goes off afterwards. Its KO sets dead. Numbers: raid.json's objectives block.
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cstdint>

namespace combat {

using namespace detail;

namespace {

int32_t raid_tick(uint64_t t) {
	return static_cast<int32_t>(std::min<uint64_t>(t, INT32_MAX));
}

// A toll of the great bell with no place (value2 -1), heard from (x, z).
Event toll(uint64_t t, int kind, Real x, Real z) {
	Event e = make_event(t, EV_TOLL, -1, -1, -1, kind, -1);
	e.x = x;
	e.z = z;
	return e;
}

} // namespace

bool World::ward_boss(int actor) const {
	if (objectives_.on == 0 || objectives_level_.ward_spawn < 0 || actor < 0 || actor >= state_.actor_count) {
		return false;
	}
	const ActorState &s = state_.actors[actor];
	return s.active && s.level_spawn == objectives_level_.ward_spawn;
}

bool World::warded(int actor) const {
	return objectives_.ward.awake == 0 && ward_boss(actor);
}

void World::step_ward(uint64_t t) {
	if (objectives_.on == 0) {
		return;
	}
	ObjectiveWardState &ward = objectives_.ward;
	for (int i = 0; ward.actor < 0 && i < state_.actor_count; ++i) {
		if (ward_boss(i)) {
			ward.actor = i; // the lowest id: spawn_level adds it once
			ward.generation = state_.actors[i].generation;
		}
	}
	if (ward.actor >= 0 && ward.dead == 0) {
		const ActorState &b = state_.actors[ward.actor];
		if (b.active && b.generation == ward.generation && b.ko) {
			ward.dead = 1;
		}
	}
	ObjectiveHoldState &hold = objectives_.hold;
	if (!objectives_level_.has_hold || hold.rung != 0) {
		return;
	}
	const Real r = objectives_def_.hold_radius_m;
	bool present = false;
	for (int i = 0; !present && i < state_.actor_count; ++i) {
		const ActorState &s = state_.actors[i];
		if (!s.active || s.ko || !in_raid(s) || is_down(i)) {
			continue;
		}
		const Real dx = s.pos.x - objectives_level_.hold_x;
		const Real dz = s.pos.z - objectives_level_.hold_z;
		present = dx * dx + dz * dz <= r * r;
	}
	hold.progress_ticks = present ? hold.progress_ticks + 1 : std::max(0, hold.progress_ticks - 1);
	if (hold.progress_ticks < objectives_def_.hold_ticks) {
		return;
	}
	hold.rung = 1;
	hold.rung_tick = raid_tick(t);
	Event done = make_event(t, EV_HOLD_DONE, -1, -1, -1, hold.progress_ticks);
	done.x = objectives_level_.hold_x;
	done.z = objectives_level_.hold_z;
	emit(done);
	emit(toll(t, TOLL_HOLD_DONE, objectives_level_.hold_x, objectives_level_.hold_z));
	wake_ward(t);
}

// The end of the tick the bell rang: the boss wakes for good.
void World::wake_ward(uint64_t t) {
	ObjectiveWardState &ward = objectives_.ward;
	ward.awake = 1;
	const int spawn = objectives_level_.ward_spawn;
	if (spawn < 0 || spawn >= static_cast<int>(data_.arena.spawns.size())) {
		return; // a hold with no ward: the bell rings and nothing sleeps
	}
	const bool live = ward.actor >= 0 && state_.actors[ward.actor].active &&
			state_.actors[ward.actor].generation == ward.generation && !state_.actors[ward.actor].ko;
	const Real x = live ? state_.actors[ward.actor].pos.x : data_.arena.spawns[spawn].x;
	const Real z = live ? state_.actors[ward.actor].pos.z : data_.arena.spawns[spawn].z;
	emit(make_event(t, EV_WAKE, live ? ward.actor : -1));
	emit(toll(t, TOLL_WAKE, x, z));
	if (live) {
		wake_group(ward.actor, waking_player(ward.actor), t); // its pack with it; -1: nobody near, it stays home
	}
	for (HazardState &hz : state_.hazards) {
		if (hz.active && valid_actor(hz.owner) && data_.kinds[state_.actors[hz.owner].kind].player) {
			hz = HazardState{}; // edge case 32: nothing laid while it slept goes off on it now
		}
	}
}

} // namespace combat
