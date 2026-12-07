// Helpers for the core tests. Worlds load the real poses/ data; tests that need
// a synthetic move (a 1-frame probe, an armored move) patch it in on top.
#pragma once

#include "combat/balance.h"
#include "combat/replay.h"
#include "combat/world.h"
#include "repo_dir.h"

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include <cmath>
#include <fstream>
#include <functional>
#include <sstream>
#include <string>
#include <vector>

namespace combat::test {

using nlohmann::json;

constexpr int P = 0; // player
constexpr int D = 1; // second actor (dummy, or a second player)

// A file's text; a file in poses/ comes with balance.json's numbers in it (#2078), as the game loads it.
inline std::string read_text(const std::string &path) {
	const std::string poses = repo_dir::poses() + "/";
	if (path.rfind(poses, 0) == 0) {
		std::string out;
		std::string err;
		EXPECT_TRUE(read_pose_file(repo_dir::poses(), path.substr(poses.size()), out, err)) << err;
		return out;
	}
	std::ifstream f(path, std::ios::binary);
	std::ostringstream ss;
	ss << f.rdbuf();
	return ss.str();
}

inline std::string poses_path(const std::string &rel) {
	return repo_dir::poses() + "/" + rel;
}

// A committed replay script, game/tests/scripts/<name>.
inline Script load_script(const std::string &name) {
	Script s;
	std::string err;
	EXPECT_TRUE(parse_script(read_text(repo_dir::scripts() + "/" + name), s, err)) << err;
	return s;
}

// A world with poses/ loaded, built once per test process and copied by every helper below: a load parses every
// poses/ file, and the statistical and table tests build a world per sample. A copy is the world the load leaves.
struct LoadedPoses {
	World world;
	bool ok = false;
	std::string err;
};

// actors.json at tempo 1 (#495): the tests check the frame data as the move and
// reaction files author it; tempo_test checks the scaling, and the committed
// replay scripts' checksums run at the real tempo (load_pose_dir).
inline const json &authored_actors_json() {
	static const json actors = [] {
		json a = json::parse(read_text(poses_path("actors.json")));
		a["tempo"] = 1.0;
		return a;
	}();
	return actors;
}

// A copy to patch.
inline json authored_actors() {
	return authored_actors_json();
}

// load_pose_dir of the game's poses/, at its real tempo, unlinked.
inline const LoadedPoses &real_poses() {
	static const LoadedPoses loaded = [] {
		LoadedPoses l;
		l.ok = load_pose_dir(l.world, repo_dir::poses(), l.err);
		return l;
	}();
	return loaded;
}

// rules.json without "pack_group" and "aggro" (#2216): the tests' levels keep their packs and the room wake as
// written; pack_group_test, aggro_test and the committed replay scripts (load_pose_dir) play the shipped rules.
inline std::string authored_rules_text() {
	json r = json::parse(read_text(poses_path("dungeon/rules.json")));
	r.erase("pack_group");
	r.erase("aggro"); // #2216: the room wake and the whole group, which the tests' levels are written for
	return r.dump();
}

// load_pose_dir at tempo 1 (see authored_actors) and with authored_rules_text, linked.
inline const LoadedPoses &authored_poses() {
	static const LoadedPoses loaded = [] {
		LoadedPoses l{real_poses().world, real_poses().ok, real_poses().err};
		l.ok = l.ok && l.world.load_actors(authored_actors_json().dump(), l.err) &&
				l.world.load_rules(authored_rules_text(), l.err) && l.world.ensure_linked(l.err);
		return l;
	}();
	return loaded;
}

inline bool copy_loaded(const LoadedPoses &l, World &w, std::string &err) {
	w = l.world;
	err = l.err;
	return l.ok;
}

// `w` becomes a world with the game's poses/ loaded, as load_pose_dir(w, repo_dir::poses(), err) on a new World.
inline bool load_real_poses(World &w, std::string &err) {
	return copy_loaded(real_poses(), w, err);
}

// `w` becomes a world with poses/ loaded at tempo 1 (see authored_actors), linked.
inline bool load_authored_poses(World &w, std::string &err) {
	return copy_loaded(authored_poses(), w, err);
}

inline World make_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	w.drain_events(); // the setup's spawn events (#589)
	return w;
}

// The game's own data at its real tempo (load_pose_dir): for the committed
// replay scripts, whose expect_checksum is the game's (replay-all, Godot).
inline World make_real_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	w.drain_events(); // the setup's spawn events (#589)
	return w;
}

// Real data (at tempo 1) plus extra move objects; patch edits actors.json before loading.
inline World make_custom_world(const std::vector<json> &extra_moves, const std::function<void(json &)> &patch_actors,
		const std::vector<std::string> &kinds) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	for (const json &m : extra_moves) {
		EXPECT_TRUE(w.load_moves(m.dump(), err)) << err;
	}
	json actors = authored_actors();
	if (patch_actors) {
		patch_actors(actors);
	}
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	w.drain_events(); // the setup's spawn events (#589)
	return w;
}

// A player move facing the held keys and steering toward them at `max_deg` a frame on frames 1 to `last`, as the
// sword attacks did before they faced the camera (#1585): the monsters' moves still face and steer this way, and
// these tests measure it on the player's.
inline json input_faced(const std::string &move, int last, Real max_deg) {
	json m = json::parse(read_text(poses_path("moves/" + move + ".json")));
	m["facing"] = "input";
	m.erase("aim_frames");
	m["steer"] = json{{"frames", {1, last}}, {"max_deg_per_frame", max_deg}};
	return m;
}

// The parked sword heavy as a test fixture (P1a, #1940). No kit binds a heavy since 2026-11-26
// (docs/research/skill-loadout.md 7) and its old command is GUARD since P2a, so the tests that measured the buffer, the
// queue, charge levels, armour and steering on the heavy bind its move file to the player's Q (in place of its
// guard_break since P3a), charging while Q is held (hold_on_skill): CMD_SKILL_Q presses it, CMD_SKILL_RELEASE lets it go. A
// custom world takes
// heavy_on_q_move() among its moves and heavy_on_q in its patch; make_heavy_world is both on the real data.
inline json heavy_on_q_move(json m = json::parse(read_text(poses_path("moves/heavy.json")))) {
	m["charge"]["hold_on_skill"] = true;
	return m;
}

// The dodge cancelling into the parked heavy on its late window, as before P2a (#1942) took the heavies out of every
// cancel list: for the tests that punish from a dodge with the heavy fixture.
inline json dodge_into_heavy() {
	json m = json::parse(read_text(poses_path("moves/dodge.json")));
	for (json &c : m["cancel"]) {
		if (c["into"].size() > 1) {
			c["into"].push_back("heavy");
		}
	}
	return m;
}

inline void heavy_on_q(json &actors) {
	actors["kinds"]["player"]["commands"]["SKILL_Q"] = json{{"moves", json::array({"heavy"})}};
}

inline World make_heavy_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({heavy_on_q_move()}, heavy_on_q, kinds);
}

// make_world with light_1, the heavy (on Q: heavy_on_q) and the gap closer facing the keys and steering (input_faced).
inline World make_steered_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world(
			{input_faced("light_1", 7, 6), heavy_on_q_move(input_faced("heavy", 6, 6)), input_faced("gap_closer", 6, 10)},
			heavy_on_q, kinds);
}

// The player kind taking every reaction of the table (the kinds whose base is the player inherit it): its
// stagger_permille at 1000 and no shrug list. The game's player shrugs flinch and heavy flinch since 2026-12-01
// (poses/actors.json "shrug", #2146: the hit only deals damage); the tests of the reaction mechanism on a player
// (blocks, guard breaks, control loss, PvP locks) take that out so they keep testing that mechanism.
inline void players_stagger(json &actors) {
	actors["kinds"]["player"]["stagger_permille"] = 1000;
	actors["kinds"]["player"].erase("shrug");
}

// make_world with the player taking the table's reactions (players_stagger).
inline World make_player_stagger_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({}, players_stagger, kinds);
}

// The player and a brainless grunt: the grunt stands where it is put and never attacks.
inline World grunt_world() {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"player", "grunt"});
}

// A grunt spawn entry for a level's "spawns".
inline json grunt_at(Real x, Real z, int room = 1, int group = 0) {
	return json{{"kind", "grunt"}, {"x", x}, {"z", z}, {"yaw_deg", 180}, {"room", room}, {"group", group}};
}

// Ability queuing off (#135, poses/actors.json input.queue_abilities): the
// plain buffer_frames buffer, as before the queue.
inline void unqueue(json &a) {
	for (auto it = a["kinds"].begin(); it != a["kinds"].end(); ++it) {
		if (it->contains("base")) {
			continue; // #214: it inherits its base kind's input
		}
		(*it)["input"]["queue_abilities"] = false;
	}
}

inline World make_unqueued_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({}, unqueue, kinds);
}

// make_unqueued_world with the heavy on Q (make_heavy_world).
inline World make_unqueued_heavy_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({heavy_on_q_move()}, [](json &a) {
		unqueue(a);
		heavy_on_q(a); }, kinds);
}

// A move that is active on its first frame and hits anything within 20 m.
inline json probe_move(const std::string &name, const std::string &reaction, int hitstop, int active = 1) {
	return json{
			{"schema", 1},
			{"move", name},
			{"kind", "attack"},
			{"phases", {{"startup", 0}, {"active", active}, {"recovery", 0}}},
			{"from_idle", true},
			{"damage", 1},
			{"reaction", reaction},
			{"hitstop", hitstop},
			{"cooldown_frames", 0},
			{"hitboxes", json::array({json{{"frames", {1, active}}, {"shape", "sphere"}, {"center", {0, 1, 0}}, {"radius", 20}}})},
			{"root_motion", json::array()},
			{"cancel", json::array()},
			{"armor", json::array()},
			{"charge", nullptr},
	};
}

// Binds a command of the player kind to a single move.
inline std::function<void(json &)> bind(const std::string &command, const std::string &move) {
	return [=](json &actors) { actors["kinds"]["player"]["commands"][command] = json{{"moves", json::array({move})}}; };
}

// Binds several commands of the player kind, one move each.
inline std::function<void(json &)> binds(const std::vector<std::pair<std::string, std::string>> &pairs) {
	return [=](json &actors) {
		for (const auto &[command, move] : pairs) {
			actors["kinds"]["player"]["commands"][command] = json{{"moves", json::array({move})}};
		}
	};
}

// A Shift + E chord on the player: Shift + E pressed within chord_frames of the gap closer, a dodge or a roll
// upgrades it into the spinning attack, as the wizard's Shift chords upgrade its skills. The sword player has no
// chords since its clean slate (#2062); the upgrade stays an engine feature, measured with this.
inline void shift_e_chord(json &a) {
	a["kinds"]["player"]["commands"]["SKILL_SE"] =
			json{{"moves", json::array({"spinning_attack"})}, {"upgrades", json::array({"gap_closer", "dodge", "roll"})}};
}

inline const ActorState &actor(const World &w, int i) {
	return w.state().actors[i];
}

inline int move_id(const World &w, const char *name) {
	return w.data().find_move(name);
}

inline int reaction_id(const World &w, const char *name) {
	return w.data().find_reaction(name);
}

inline const MoveDef &move_def(const World &w, const char *name) {
	return w.data().moves[w.data().find_move(name)];
}

inline const ReactionDef &reaction_def(const World &w, const char *name) {
	return w.data().reactions.reactions[w.data().find_reaction(name)];
}

// The index of the heavy's charge level `name`, -1 if it has none.
inline int level_index(const World &w, const char *name) {
	const ChargeDef &c = move_def(w, "heavy").charge;
	for (size_t k = 0; k < c.levels.size(); ++k) {
		if (c.levels[k].name == name) {
			return static_cast<int>(k);
		}
	}
	return -1;
}

// Distance on the floor (XZ).
inline Real dist_xz(Real ax, Real az, Real bx, Real bz) {
	return std::sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
}

inline Real dist_xz(const Vec3 &a, const Vec3 &b) {
	return dist_xz(a.x, a.z, b.x, b.z);
}

inline Real dist_xz(const ActorState &a, Real x, Real z) {
	return dist_xz(a.pos.x, a.pos.z, x, z);
}

inline Real dist_xz(const ActorState &a, const ActorState &b) {
	return dist_xz(a.pos, b.pos);
}

inline Real dist_xz(const World &w, int a, int b) {
	return dist_xz(actor(w, a), actor(w, b));
}

inline void press(World &w, int a, int cmd) {
	ASSERT_TRUE(w.push_command(a, w.tick() + 1, cmd));
}

inline void hold(World &w, int a, Real x, Real z, Real yaw = 0) {
	ASSERT_TRUE(w.set_move_input(a, w.tick() + 1, x, z, yaw));
}

inline void force(World &w, int a, const char *reaction) {
	ASSERT_TRUE(w.push_forced_reaction(a, w.tick() + 1, reaction_id(w, reaction)));
}

inline std::vector<Event> steps(World &w, int n) {
	std::vector<Event> all;
	for (int i = 0; i < n; ++i) {
		w.step();
		std::vector<Event> e = w.drain_events();
		all.insert(all.end(), e.begin(), e.end());
	}
	return all;
}

inline std::vector<Event> step1(World &w) {
	return steps(w, 1);
}

// A straight walk from standing (#155): the speed eases up by accel_mps2 per
// second to the held speed, as World::walk does it. Returns the distance after
// `ticks` ticks held; `speed` gets the last tick's speed.
inline Real straight_walk_m(const ActorKindDef &kd, int ticks, Real mag = 1, Real *speed = nullptr) {
	const Real target = kd.run_speed * mag;
	const Real acc = kd.accel_mps2 * kDt;
	Real v = 0;
	Real d = 0;
	for (int t = 0; t < ticks; ++t) {
		v = v + acc >= target - Real(0.001) ? target : v + acc;
		d += v * kDt;
	}
	if (speed != nullptr) {
		*speed = v;
	}
	return d;
}

inline const ActorKindDef &kind_of(const World &w, int a) {
	return w.data().kinds[w.state().actors[a].kind];
}

// Moves an actor and sets its facing (unit XZ) without touching anything else.
// The camera and the aim look along the facing too: the sword attacks face the camera's yaw (#1585).
inline void place(World &w, int a, Real x, Real z, Real fx = 0, Real fz = -1) {
	State s = w.snapshot();
	s.actors[a].pos = Vec3{x, 0, z};
	s.actors[a].face_x = fx;
	s.actors[a].face_z = fz;
	s.actors[a].in_yaw = std::atan2(-fx, -fz);
	s.actors[a].in_aim_yaw = s.actors[a].in_yaw;
	w.restore(s);
}

// Player at the origin facing -Z, the other actor `dist` metres ahead facing it.
inline void face_off(World &w, Real dist) {
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, -dist, 0, 1);
}

// Puts actor `a` on squad `team` (#586). Two players spawned without one are squadmates, who never hit or block
// each other; a duel puts the second on squad 2.
inline void set_team(World &w, int a, int team) {
	State s = w.snapshot();
	s.actors[a].team = team;
	w.restore(s);
}
inline void set_hp(World &w, int a, int hp) {
	State s = w.snapshot();
	s.actors[a].hp = hp;
	w.restore(s);
}

inline void set_stamina(World &w, int a, Real stamina) {
	State s = w.snapshot();
	s.actors[a].stamina = stamina;
	w.restore(s);
}

inline int count(const std::vector<Event> &ev, int type, int actor = -1) {
	int n = 0;
	for (const Event &e : ev) {
		if (e.type == type && (actor < 0 || e.actor == actor)) {
			++n;
		}
	}
	return n;
}

inline const Event *first(const std::vector<Event> &ev, int type, int actor = -1) {
	for (const Event &e : ev) {
		if (e.type == type && (actor < 0 || e.actor == actor)) {
			return &e;
		}
	}
	return nullptr;
}

inline std::vector<Event> of_type(const std::vector<Event> &ev, int type) {
	std::vector<Event> out;
	for (const Event &e : ev) {
		if (e.type == type) {
			out.push_back(e);
		}
	}
	return out;
}

// #1010: `actor` opens a chest or a body (search.cpp) and the world steps until its search has revealed every slot,
// or the place closed, or max_ticks ran; returns those ticks' events. The place stays open.
inline std::vector<Event> search_all(World &w, int actor, int place, int index, int max_ticks = 2400) {
	RaidAction a;
	a.op = RAID_OPEN;
	a.place = place;
	a.index = index;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
	const int slot = w.state().actors[actor].player_slot;
	std::vector<Event> all;
	for (int t = 0; t < max_ticks; ++t) {
		const std::vector<Event> e = steps(w, 1);
		all.insert(all.end(), e.begin(), e.end());
		const SearchState &s = w.search_state();
		const uint8_t cursor = place == PLACE_CHEST ? s.chest[slot][index] : s.body[slot][index];
		if (cursor == kSearchDone || s.open[slot].place == PLACE_NONE) {
			break;
		}
	}
	return all;
}

} // namespace combat::test
