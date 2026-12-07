// Own aggression (aggro.h, #2216): the rules block at load, which player wakes a sleeper, which sleepers wake with
// it, and spawn_level's marking of the clear packs.
#include "combat/aggro.h"

#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <nlohmann/json.hpp>

namespace combat {
using namespace detail;

bool parse_aggro_json(const std::string &text, AggroDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(text, nullptr, false);
	if (o.is_discarded() || !o.is_object()) {
		err = "aggro must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (it.key() != "pack_m" && it.key() != "notes") {
			err = "aggro: unknown key " + it.key();
			return false;
		}
	}
	const auto it = o.find("pack_m");
	if (it == o.end() || !it->is_number() || !std::isfinite(it->get<double>()) || it->get<double>() <= 0 ||
			it->get<double>() > 100) {
		err = "aggro.pack_m is a number in (0, 100]";
		return false;
	}
	out.pack_m = it->get<Real>();
	out.enabled = true;
	return true;
}

bool parse_room_wake_json(const std::string &text, bool &out, std::string &err) {
	const nlohmann::json v = nlohmann::json::parse(text, nullptr, false);
	if (v.is_discarded() || !v.is_boolean()) {
		err = "arena: room_wake must be true or false";
		return false;
	}
	out = v.get<bool>();
	return true;
}

// The rules apply: the block is loaded and the level is not one written for the room wake.
bool World::own_aggro() const {
	return data_.rules.aggro.enabled && !data_.arena.room_wake;
}

// The player that wakes the sleeping monster this tick, or -1: one in its sight, else one in its group's wake box.
int World::aggro_waker(int i, uint64_t t) const {
	const int seen = wander_sighted(i, t);
	if (seen >= 0) {
		return seen;
	}
	const ActorState &s = state_.actors[i];
	const std::vector<LevelSpawnDef> &spawns = data_.arena.spawns;
	const bool boxed = s.level_spawn >= 0 && s.level_spawn < static_cast<int>(spawns.size()) && spawns[s.level_spawn].has_wake;
	return boxed ? waking_player(i) : -1;
}

// Whether waking `actor` wakes the sleeper `k` of its room and group: always without the rules (the whole group),
// else only when both stand in its clear pack.
bool World::aggro_wakes_with(int actor, int k) const {
	if (!own_aggro() || k == actor) {
		return true;
	}
	return (state_.actors[actor].level_flags & LEVEL_PACK) != 0 && (state_.actors[k].level_flags & LEVEL_PACK) != 0;
}

// spawn_level's plan: each group of two or more whose placed spawns all stand within pack_m of one another is a
// clear pack (aggro.h).
void World::aggro_mark_packs(std::vector<LevelPlacement> &plan) const {
	const AggroDef &ag = data_.rules.aggro;
	if (!own_aggro()) {
		return;
	}
	const std::vector<LevelSpawnDef> &spawns = data_.arena.spawns;
	const auto same = [&](const LevelPlacement &a, const LevelPlacement &b) {
		return spawns[a.spawn].room == spawns[b.spawn].room && spawns[a.spawn].group == spawns[b.spawn].group;
	};
	for (LevelPlacement &p : plan) {
		int members = 0;
		bool close = true;
		for (const LevelPlacement &o : plan) {
			if (!same(p, o)) {
				continue;
			}
			++members;
			for (const LevelPlacement &q : plan) {
				const Real dx = o.x - q.x;
				const Real dz = o.z - q.z;
				close = close && (!same(p, q) || dx * dx + dz * dz <= ag.pack_m * ag.pack_m);
			}
		}
		p.pack = members >= 2 && close;
	}
}

} // namespace combat
