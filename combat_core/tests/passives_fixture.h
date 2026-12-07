// Fixtures for the passive module's tests (skills_v2 step 7, combat/passives.h): a world with the test tree
// (combat_core/tests/data/skills/test_tree.json) loaded for the player kind, learned sets and skill bars by name, and
// the small measurements the tests set side by side (a world with a learned set against one without, stepped alike).
#pragma once

#include "test_util.h"

#include "combat/passives.h"

#include <cstdint>
#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace combat::test {

// The test tree, repo-relative, as the replay scripts name it in "skill_tree".
constexpr const char *kTestTreePath = "combat_core/tests/data/skills/test_tree.json";

inline const std::string &test_tree_text() {
	static const std::string text = read_text(repo_dir::repo() + "/" + kTestTreePath);
	return text;
}

inline int player_kind(const World &w) {
	return w.data().find_kind("player");
}

// The table the player kind plays with (the test tree once tree_world loaded it).
inline const PassiveTable &player_table(const World &w) {
	static const PassiveTable none;
	const int t = w.passive_data().table_of(player_kind(w));
	EXPECT_GE(t, 0) << "the player kind has no passive table";
	return t >= 0 ? w.passive_data().tables[static_cast<size_t>(t)] : none;
}

inline int node_index(const World &w, const std::string &id) {
	const int n = w.passive_node(player_kind(w), id);
	EXPECT_GE(n, 0) << "no node \"" << id << "\" in the player's tree";
	return n;
}

inline int counter_index(const World &w, const std::string &id) {
	const PassiveTable &t = player_table(w);
	for (size_t c = 0; c < t.counters.size(); ++c) {
		if (t.counters[c].id == id) {
			return static_cast<int>(c);
		}
	}
	ADD_FAILURE() << "no counter \"" << id << "\" in the player's tree";
	return -1;
}

// A learned set (node ids, actives included, as a save holds them) and a skill bar (move names for Q, E, R).
// `learned` false is today's spawn: no learned set at all (Loadout::has_passives off).
struct Kit {
	std::vector<std::string> nodes;
	std::vector<std::string> bar;
	bool learned = true;
};

inline Kit no_passives(std::vector<std::string> bar = {}) {
	return Kit{{}, std::move(bar), false};
}

inline Loadout kit_loadout(const World &w, const Kit &k, int kind) {
	Loadout l;
	if (!k.bar.empty()) {
		l.has_skill_bar = true;
		for (size_t s = 0; s < k.bar.size() && s < static_cast<size_t>(kSkillBarSlots); ++s) {
			l.skill_bar[s] = k.bar[s].empty() ? -1 : w.data().find_move(k.bar[s]);
			EXPECT_TRUE(k.bar[s].empty() || l.skill_bar[s] >= 0) << "no move \"" << k.bar[s] << "\"";
		}
	}
	if (k.learned) {
		l.has_passives = true;
		for (const std::string &id : k.nodes) {
			const int n = w.passive_node(kind, id);
			EXPECT_GE(n, 0) << "no node \"" << id << "\"";
			if (l.passive_count < kMaxPassiveNodes) {
				l.passives[l.passive_count++] = n;
			}
		}
	}
	return l;
}

// The game's data at tempo 1 (authored_actors, then `patch`), `extra_moves` over it, `level` when given, linked, then
// the test tree as the player kind's table. No actor yet.
inline World tree_world(const std::vector<json> &extra_moves = {}, const std::function<void(json &)> &patch = nullptr,
		const json &level = json()) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	for (const json &m : extra_moves) {
		EXPECT_TRUE(w.load_moves(m.dump(), err)) << err;
	}
	json actors = authored_actors();
	players_stagger(actors); // the passives that read or swap a reaction need the player to take one (2026-12-01)
	if (patch) {
		patch(actors);
	}
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	if (!level.is_null()) {
		EXPECT_TRUE(w.load_arena(level.dump(), err)) << err;
	}
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_TRUE(w.load_passive_tree("player", kTestTreePath, test_tree_text(), err)) << err;
	return w;
}

// Spawns `kind` on `team` with the kit; its spawn events are drained. Returns its id.
inline int add(World &w, const char *kind, int team, const Kit &kit = no_passives()) {
	const int id = w.spawn(kind, team, kit_loadout(w, kit, w.data().find_kind(kind)));
	EXPECT_GE(id, 0) << kind << ": " << w.last_error();
	w.drain_events();
	return id;
}

// The player P (squad 1) with `p` at the origin facing -Z, a second player D (squad 2) with `d` `dist` ahead facing it.
inline World duel(const Kit &p, const Kit &d = no_passives(), Real dist = Real(1.6)) {
	World w = tree_world();
	EXPECT_EQ(add(w, "player", 1, p), P);
	EXPECT_EQ(add(w, "player", 2, d), D);
	face_off(w, dist);
	return w;
}

// scale_permille's rounding (combat_core/src/internal.h): what a damage becomes at `permille`.
inline int scaled(int damage, int permille) {
	return static_cast<int>((int64_t(damage) * int64_t(permille) + 500) / 1000);
}

inline uint32_t fired_bit(int effect) {
	return 1u << static_cast<uint32_t>(effect);
}

inline std::vector<Event> hits_by(const std::vector<Event> &ev, int attacker) {
	std::vector<Event> out;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.actor == attacker) {
			out.push_back(e);
		}
	}
	return out;
}

inline std::vector<Event> passive_events(const std::vector<Event> &ev, int actor) {
	std::vector<Event> out;
	for (const Event &e : ev) {
		if (e.type == EV_PASSIVE && e.actor == actor) {
			out.push_back(e);
		}
	}
	return out;
}

// Steps until `attacker` lands a hit (at most max_ticks); its damage, -1 when none landed.
inline int first_hit(World &w, int attacker, int max_ticks = 90) {
	for (int n = 0; n < max_ticks; ++n) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == attacker) {
				return e.value;
			}
		}
	}
	ADD_FAILURE() << "actor " << attacker << " landed no hit in " << max_ticks << " ticks";
	return -1;
}

// Steps until an event of `type` for `actor` (at most max_ticks); the events of that tick (the world stands on it).
inline std::vector<Event> step_until(World &w, int type, int actor, int max_ticks = 120) {
	for (int n = 0; n < max_ticks; ++n) {
		std::vector<Event> ev = step1(w);
		if (first(ev, type, actor) != nullptr) {
			return ev;
		}
	}
	ADD_FAILURE() << "no " << event_name(type) << " for actor " << actor << " in " << max_ticks << " ticks";
	return {};
}

// Presses LIGHT for `a` every 5 ticks until it has started light_3, stepping `ticks` in all; the events. Two worlds
// that play alike press alike.
inline std::vector<Event> light_chain(World &w, int a, int ticks) {
	const int light_3 = w.data().find_move("light_3");
	std::vector<Event> all;
	bool third = false;
	for (int n = 0; n < ticks; ++n) {
		if (!third && n % 5 == 0) {
			press(w, a, CMD_LIGHT);
		}
		for (const Event &e : step1(w)) {
			third = third || (e.type == EV_MOVE_START && e.actor == a && e.move == light_3);
			all.push_back(e);
		}
	}
	return all;
}

} // namespace combat::test
