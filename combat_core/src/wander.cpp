// Wandering monsters (wander.h): the rules block and a spawn's points at load, and the Wander state's tick, sight and
// checksum. brain.cpp hands a sleeping monster here when it wanders (wake_and_leash for its waking, brain_tick for its
// walk); everything else about it is the level monster it always was.
#include "combat/wander.h"

#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <nlohmann/json.hpp>

namespace combat {
using namespace detail;

namespace {
bool wander_int(const nlohmann::json &o, const char *key, int &out, int lo, int hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_integer() || it->get<int64_t>() < lo || it->get<int64_t>() > hi) {
		err = std::string("wander.") + key + " is a whole number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = static_cast<int>(it->get<int64_t>());
	return true;
}

bool wander_real(const nlohmann::json &o, const char *key, Real &out, Real lo, Real hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number() || !std::isfinite(it->get<double>()) || it->get<double>() < lo ||
			it->get<double>() > hi) {
		err = std::string("wander.") + key + " is a number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = it->get<Real>();
	return true;
}

// A dwell drawn from [dwell_min_ticks, dwell_max_ticks] by the monster's own rng.
int wander_dwell(ActorState &s, const WanderRulesDef &wr) {
	const uint32_t span = static_cast<uint32_t>(wr.dwell_max_ticks - wr.dwell_min_ticks + 1);
	return wr.dwell_min_ticks + static_cast<int>(rng_next(s) % span);
}

constexpr int kMaxWanderPoints = 64; // a spawn's route: enough for a room's floor, small enough to stay data
constexpr Real kWanderCoordMax = 10000; // metres from the level's origin: a typo, not a map
} // namespace

bool parse_wander_rules_json(const std::string &text, WanderRulesDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(text, nullptr, false);
	if (o.is_discarded() || !o.is_object()) {
		err = "wander must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		const std::string &k = it.key();
		if (k != "dwell_min_ticks" && k != "dwell_max_ticks" && k != "arrive_m" && k != "leg_max_ticks" && k != "notes") {
			err = "wander: unknown key " + k;
			return false;
		}
	}
	WanderRulesDef d;
	if (!wander_int(o, "dwell_min_ticks", d.dwell_min_ticks, 0, 36000, err) ||
			!wander_int(o, "dwell_max_ticks", d.dwell_max_ticks, 0, 36000, err) ||
			!wander_real(o, "arrive_m", d.arrive_m, Real(0.1), 10, err) ||
			!wander_int(o, "leg_max_ticks", d.leg_max_ticks, 1, 36000, err)) {
		return false;
	}
	if (d.dwell_max_ticks < d.dwell_min_ticks) {
		err = "wander.dwell_max_ticks must be >= dwell_min_ticks";
		return false;
	}
	d.enabled = true;
	out = d;
	return true;
}

bool parse_wander_points_json(const std::string &text, std::vector<WanderPoint> &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(text, nullptr, false);
	if (o.is_discarded() || !o.is_array() || o.size() < 2 || o.size() > static_cast<size_t>(kMaxWanderPoints)) {
		err = "wander must be a list of 2 to " + std::to_string(kMaxWanderPoints) + " [x, z] points";
		return false;
	}
	std::vector<WanderPoint> points;
	for (const auto &p : o) {
		if (!p.is_array() || p.size() != 2 || !p[0].is_number() || !p[1].is_number() ||
				!std::isfinite(p[0].get<double>()) || !std::isfinite(p[1].get<double>()) ||
				std::fabs(p[0].get<double>()) > kWanderCoordMax || std::fabs(p[1].get<double>()) > kWanderCoordMax) {
			err = "wander: each point is [x, z], finite, within " + std::to_string(int(kWanderCoordMax)) + " m";
			return false;
		}
		points.push_back(WanderPoint{p[0].get<Real>(), p[1].get<Real>()});
	}
	out = std::move(points);
	return true;
}

// A sleeping level monster that wanders: the rules are loaded, its spawn has points and it is not hidden.
bool World::wanders(int i) const {
	const ActorState &s = state_.actors[i];
	if (!data_.rules.wander.enabled || s.wake != WAKE_ASLEEP || s.level_spawn < 0 ||
			s.level_spawn >= static_cast<int>(data_.arena.spawns.size())) {
		return false;
	}
	const LevelSpawnDef &sp = data_.arena.spawns[s.level_spawn];
	return !sp.hidden && sp.wander.size() >= 2;
}

// The lowest-id live actor the sides let it target that it sees (World::sees' line, its kind's sight_m), tested on
// the ticks where (tick + slot) % leash.sight_every_ticks is 0; -1 for none (and on every other tick).
int World::wander_sighted(int i, uint64_t t) const {
	const uint64_t every = static_cast<uint64_t>(std::max(1, data_.rules.leash.sight_every_ticks));
	if ((t + static_cast<uint64_t>(i)) % every != 0) {
		return -1;
	}
	const ActorState &s = state_.actors[i];
	const Real sight = data_.kinds[s.kind].brain.sight_m;
	const StoreysDef &storeys = traversal_def_.storeys;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		if (j == i || !o.active || o.ko || data_.kinds[o.kind].structure || is_down(j) ||
				!relation(i, j).brain_targets || camo_hides(i, j, sight) ||
				storeys.storey_at(s.pos.x) != storeys.storey_at(o.pos.x)) {
			continue;
		}
		const Real dx = o.pos.x - s.pos.x;
		const Real dz = o.pos.z - s.pos.z;
		if (dx * dx + dz * dz <= sight * sight && !rock_between(s.pos, o.pos)) {
			return j;
		}
	}
	return -1;
}

// Woken (by sight, a hit or its group): it lets go of the walk mode it held, so it runs at its target.
void World::wander_woke(int i) {
	WanderActor &w = wander_.actors[i];
	if (w.walking != 0 && w.generation == state_.actors[i].generation) {
		state_.actors[i].held &= ~HELD_WALK;
		w.walking = 0;
	}
}

// Its next point: drawn from the others by its own rng, the leg and its timer started again.
void World::wander_next(int i, WanderActor &w, int count) {
	ActorState &s = state_.actors[i];
	const int pick = static_cast<int>(rng_next(s) % static_cast<uint32_t>(w.point < 0 ? count : count - 1));
	w.point = (w.point >= 0 && pick >= w.point) ? pick + 1 : pick;
	w.leg = 0;
	++w.legs;
}

// One sleeping tick of a wandering monster (brain_tick's Wander state): stand out the dwell, or walk to the point.
void World::wander_tick(int i, PendingInput &in) {
	ActorState &s = state_.actors[i];
	const WanderRulesDef &wr = data_.rules.wander;
	const std::vector<WanderPoint> &points = data_.arena.spawns[s.level_spawn].wander;
	const int count = static_cast<int>(points.size());
	WanderActor &w = wander_.actors[i];
	wander_.ever = 1;
	s.brain_target = -1;
	s.brain_state = BRAIN_WANDER;
	if (w.generation != s.generation) {
		w = WanderActor{};
		w.generation = s.generation;
		// a first dwell, so the monsters of one level set off apart
		w.dwell = wander_dwell(s, wr);
	}
	if ((s.held & HELD_WALK) == 0) {
		s.held |= HELD_WALK;
		w.walking = 1;
	}
	if (!frees_this_tick(s)) {
		return;
	}
	// A grouped pack (#2216, pack_group.h) walks its leader's route: the others keep their spot on the ring round it.
	if (const int lead = pack_group_leader(i); lead >= 0 && lead != i) {
		const ActorState &l = state_.actors[lead];
		Real tx = l.pos.x + (s.home_x - l.home_x);
		Real tz = l.pos.z + (s.home_z - l.home_z);
		if (terrain_path_touches(l.pos, Vec3{tx, 0, tz}, data_.kinds[s.kind].push_radius)) {
			tx = l.pos.x;
			tz = l.pos.z;
		}
		const Real fx = tx - s.pos.x;
		const Real fz = tz - s.pos.z;
		if (fx * fx + fz * fz <= wr.arrive_m * wr.arrive_m) {
			clear_path(s);
			in.move_x = 0;
			in.move_z = 0;
			return;
		}
		brain_walk_to(i, tx, tz);
		return;
	}
	if (w.dwell > 0) {
		--w.dwell;
		clear_path(s);
		in.move_x = 0;
		in.move_z = 0;
		return;
	}
	if (w.point < 0 || w.point >= count) {
		wander_next(i, w, count);
	}
	const WanderPoint &p = points[w.point];
	const Real dx = p.x - s.pos.x;
	const Real dz = p.z - s.pos.z;
	++w.leg;
	if (dx * dx + dz * dz <= wr.arrive_m * wr.arrive_m || w.leg > wr.leg_max_ticks) {
		w.dwell = wander_dwell(s, wr);
		wander_next(i, w, count);
		clear_path(s);
		in.move_x = 0;
		in.move_z = 0;
		return;
	}
	brain_walk_to(i, p.x, p.z);
	if (s.brain_aux != 0) { // parked: its path cannot reach the point; give it up on the next tick
		w.leg = wr.leg_max_ticks;
	}
}

// The leader of its grouped pack while it wanders (#2216): the lowest live slot of the pack that wanders, or -1
// when it is in no grouped pack.
int World::pack_group_leader(int i) const {
	const ActorState &s = state_.actors[i];
	if ((s.level_flags & LEVEL_GROUPED) == 0) {
		return -1;
	}
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		if (o.active && !o.ko && (o.level_flags & LEVEL_GROUPED) != 0 && o.home_room == s.home_room &&
				o.level_group == s.level_group && wanders(j)) {
			return j;
		}
	}
	return -1;
}

uint64_t World::wander_checksum(uint64_t sum) const {
	return wander_.ever != 0 ? fnv1a(&wander_, sizeof(WanderState), sum) : sum;
}

} // namespace combat
