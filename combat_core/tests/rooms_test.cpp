// Rooms wake, monsters leash (#191): level spawns sleep until a player enters
// their room (or their group's wake box), wake as a pack, give up and walk home
// when they lose sight of the player (#1275; leash_test.cpp), and never respawn.
#include "test_util.h"

#include "combat/data.h"
#include "repo_dir.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

// Room 0 (start) z -10 .. 30, room 1 (fight) z -30 .. -10, both x -8 .. 8;
// room 2 (side) x 8 .. 30 beside room 1. Shared edges belong to the lower id.
// The player starts in room 0 at (0, 20).
json rooms_level(const json &spawns) {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "start"}, {"min", {-8, -10}}, {"max", {8, 30}}},
							  json{{"id", 1}, {"role", "fight"}, {"min", {-8, -30}}, {"max", {8, -10}}},
							  json{{"id", 2}, {"role", "side"}, {"min", {8, -30}}, {"max", {30, -10}}},
					  })},
			{"player_start", {{"x", 0}, {"z", 20}, {"yaw_deg", 0}}},
			{"spawns", spawns},
	};
}

json box(Real x0, Real z0, Real x1, Real z1) {
	return json{{"min", {x0, z0}}, {"max", {x1, z1}}};
}

json rules(Real radius_m) {
	return json{{"schema", 1}, {"leash", {{"lost_sight_frames", 180}, {"sight_m", 30}, {"sight_every_ticks", 6}, {"radius_m", radius_m}, {"arrive_m", 0.5}}}};
}

// The real data on rooms_level: the player (actor 0, SKILL_SE starts a probe
// that hits anything within 20 m for 1 damage), then the level's spawns (1, 2, ...).
World rooms_world(const json &spawns, const json *rules_json = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_moves(probe_move("probe", "flinch", 0).dump(), err)) << err;
	json actors = authored_actors();
	actors["kinds"]["player"]["commands"]["SKILL_SE"] = json{{"moves", json::array({"probe"})}};
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	EXPECT_TRUE(w.load_arena(rooms_level(spawns).dump(), err)) << err;
	if (rules_json != nullptr) {
		EXPECT_TRUE(w.load_rules(rules_json->dump(), err)) << err;
	}
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	EXPECT_EQ(w.spawn_level(), static_cast<int>(spawns.size())) << w.last_error();
	return w;
}

int hits_on(const std::vector<Event> &ev, int target) {
	int n = 0;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.other == target) {
			++n;
		}
	}
	return n;
}

// Wakes actor 1's pack from (0, -12) in room 1, then puts the player at (0, 25)
// in room 0, 45 m from a spawn at (0, -20): out of leash.sight_m (30 m), so the
// pack's next sight test misses it.
void wake_then_leave(World &w) {
	place(w, P, 0, -12);
	ASSERT_EQ(count(step1(w), EV_PACK_WOKE), 1);
	place(w, P, 0, 25);
}

} // namespace

TEST(Rooms, SpawnLevelPlacesEachMonsterAsleepAtItsSpot) {
	World w = rooms_world(json::array({grunt_at(-2, -20, 1), grunt_at(20, -20, 2, 3)}));
	ASSERT_EQ(w.state().actor_count, 3);
	const ActorState &a = actor(w, 1);
	EXPECT_EQ(a.pos.x, -2);
	EXPECT_EQ(a.pos.z, -20);
	EXPECT_NEAR(a.face_z, 1, 1e-5); // yaw 180 faces +Z
	EXPECT_EQ(a.wake, WAKE_ASLEEP);
	EXPECT_EQ(a.home_room, 1);
	EXPECT_EQ(a.level_group, 0);
	EXPECT_EQ(a.level_spawn, 0);
	EXPECT_EQ(actor(w, 2).home_room, 2);
	EXPECT_EQ(actor(w, 2).level_group, 3);
	// The player is no level monster.
	EXPECT_EQ(actor(w, P).wake, WAKE_NONE);
	EXPECT_EQ(actor(w, P).home_room, -1);
	EXPECT_EQ(actor(w, P).max_hp, kind_of(w, P).max_hp);
}

TEST(Rooms, ASleepingPackStaysUntilAPlayerEntersItsRoomThenWakesWhole) {
	World w = rooms_world(json::array({grunt_at(-2, -20, 1), grunt_at(2, -20, 1), grunt_at(20, -20, 2)}));
	// The player in room 0: nothing moves for two seconds.
	std::vector<Event> ev = steps(w, 120);
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	for (int g = 1; g <= 3; ++g) {
		EXPECT_EQ(actor(w, g).wake, WAKE_ASLEEP) << g;
		EXPECT_EQ(actor(w, g).brain_state, BRAIN_SLEEP) << g;
		EXPECT_EQ(actor(w, g).brain_target, -1) << g;
		EXPECT_EQ(actor(w, g).pos.x, g == 1 ? -2 : (g == 2 ? 2 : 20)) << g;
		EXPECT_EQ(actor(w, g).pos.z, -20) << g;
	}
	// Into room 1: its pack wakes on the next tick, one event; room 2's grunt sleeps on.
	place(w, P, 0, -12);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
	const Event *e = first(ev, EV_PACK_WOKE);
	EXPECT_EQ(e->actor, 1);
	EXPECT_EQ(e->other, P);
	EXPECT_EQ(e->value, 1);  // the room
	EXPECT_EQ(e->value2, 0); // the group
	EXPECT_EQ(actor(w, 1).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, 2).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, 1).leash_target, P);
	EXPECT_EQ(actor(w, 2).leash_target, P);
	EXPECT_EQ(actor(w, 3).wake, WAKE_ASLEEP);
	// The pack runs at the player; room 2's grunt has not moved.
	steps(w, 30);
	EXPECT_GT(actor(w, 1).pos.z, Real(-19));
	EXPECT_GT(actor(w, 2).pos.z, Real(-19));
	EXPECT_EQ(actor(w, 3).pos.x, 20);
	EXPECT_EQ(actor(w, 3).pos.z, -20);
	EXPECT_EQ(actor(w, 3).brain_state, BRAIN_SLEEP);
}

TEST(Rooms, AWakeBoxWakesItsGroupWhenEnteredAndNotBefore) {
	json first_grunt = grunt_at(0, -20, 1);
	first_grunt["wake"] = box(-4, -30, 4, -26);
	World w = rooms_world(json::array({first_grunt, grunt_at(3, -20, 1)}));
	// The group's one box: the second spawn, which sets none, shares it.
	ASSERT_EQ(w.data().arena.spawns.size(), 2u);
	EXPECT_TRUE(w.data().arena.spawns[1].has_wake);
	EXPECT_EQ(w.data().arena.spawns[1].wake_min_z, -30);
	// In the room but outside the box: both sleep.
	place(w, P, 0, -12);
	std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	EXPECT_EQ(actor(w, 1).wake, WAKE_ASLEEP);
	EXPECT_EQ(actor(w, 2).wake, WAKE_ASLEEP);
	EXPECT_EQ(actor(w, 1).pos.z, -20);
	// Into the box: the group wakes.
	place(w, P, 0, -28);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
	EXPECT_EQ(actor(w, 1).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, 2).wake, WAKE_AWAKE);
}

TEST(Rooms, AHiddenMonsterCannotBeHitOrPushedUntilItWakes) {
	json g = grunt_at(0, -20, 1);
	g["hidden"] = true;
	g["wake"] = box(-4, -30, 4, -26);
	World w = rooms_world(json::array({g}));
	EXPECT_TRUE(w.hidden(1));
	EXPECT_FALSE(w.hurtbox(1).active);
	// Overlapping pushboxes (0.4 m apart, 0.7 m of radii): nothing separates them.
	place(w, P, 0, Real(-19.6));
	step1(w);
	EXPECT_EQ(actor(w, P).pos.z, Real(-19.6));
	EXPECT_EQ(actor(w, P).pos.x, 0);
	EXPECT_EQ(actor(w, 1).pos.z, -20);
	EXPECT_EQ(actor(w, 1).pos.x, 0);
	// The probe reaches 20 m and finds nothing.
	press(w, P, CMD_SKILL_SE);
	std::vector<Event> ev = steps(w, 3);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 1);
	EXPECT_EQ(hits_on(ev, 1), 0);
	EXPECT_EQ(actor(w, 1).hp, actor(w, 1).max_hp);
	EXPECT_EQ(actor(w, 1).wake, WAKE_ASLEEP);
	// Into the wake box: awake, it shows, takes hits and is pushed.
	place(w, P, 0, -28);
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
	EXPECT_FALSE(w.hidden(1));
	EXPECT_TRUE(w.hurtbox(1).active);
	press(w, P, CMD_SKILL_SE);
	ev = steps(w, 2);
	EXPECT_EQ(hits_on(ev, 1), 1);
	EXPECT_EQ(actor(w, 1).hp, actor(w, 1).max_hp - 1);
	const ActorState g1 = actor(w, 1);
	place(w, P, g1.pos.x, g1.pos.z + Real(0.4));
	step1(w);
	const Real dx = actor(w, P).pos.x - actor(w, 1).pos.x;
	const Real dz = actor(w, P).pos.z - actor(w, 1).pos.z;
	EXPECT_GE(std::sqrt(dx * dx + dz * dz), Real(0.69));
}

// #226: a player's hit on a sleeping level monster wakes its whole group on
// that tick, with the attacker as the target and one pack_woke, so a pack
// cannot be picked off from the next room; another group in the room sleeps on.
// Room 1: group 0 at (0, -20) and (-7, -29), group 1 at (7, -29). From (0, -9),
// in room 0, the probe (20 m) reaches only the first.
TEST(Rooms, AHitFromTheNextRoomWakesTheSleepingMonstersGroup) {
	World w = rooms_world(json::array({grunt_at(0, -20, 1), grunt_at(-7, -29, 1), grunt_at(7, -29, 1, 1)}));
	place(w, P, 0, -9);
	std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0) << "the player stays in room 0";
	press(w, P, CMD_SKILL_SE);
	ev = steps(w, 2);
	ASSERT_EQ(hits_on(ev, 1), 1);
	EXPECT_EQ(hits_on(ev, 2), 0);
	EXPECT_EQ(hits_on(ev, 3), 0);
	ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
	const Event *e = first(ev, EV_PACK_WOKE);
	EXPECT_EQ(e->tick, first(ev, EV_HIT, P)->tick) << "on the tick the hit lands";
	EXPECT_EQ(e->actor, 1);
	EXPECT_EQ(e->other, P);
	EXPECT_EQ(e->value, 1);  // the room
	EXPECT_EQ(e->value2, 0); // the group
	EXPECT_EQ(w.room_at(actor(w, P).pos.x, actor(w, P).pos.z), 0) << "the player never entered room 1";
	// The next tick: the group is awake and after the attacker; group 1 sleeps on.
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	for (int g : {1, 2}) {
		EXPECT_EQ(actor(w, g).wake, WAKE_AWAKE) << g;
		EXPECT_EQ(actor(w, g).leash_target, P) << g;
		EXPECT_EQ(actor(w, g).brain_target, P) << g;
	}
	EXPECT_EQ(actor(w, 3).wake, WAKE_ASLEEP);
	EXPECT_EQ(actor(w, 3).brain_state, BRAIN_SLEEP);
}

// #226: a hit that KOs a lone sleeper wakes nobody and sends no pack_woke; one
// that KOs a pack member wakes the rest.
TEST(Rooms, AKnockOutHitOnASleeperWakesTheRestOfItsGroupOnly) {
	World lone = rooms_world(json::array({grunt_at(0, -20, 1)}));
	set_hp(lone, 1, 1);
	place(lone, P, 0, -9);
	press(lone, P, CMD_SKILL_SE);
	std::vector<Event> ev = steps(lone, 2);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	World pack = rooms_world(json::array({grunt_at(0, -20, 1), grunt_at(-7, -29, 1)}));
	set_hp(pack, 1, 1);
	place(pack, P, 0, -9);
	press(pack, P, CMD_SKILL_SE);
	ev = steps(pack, 2);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
	EXPECT_EQ(actor(pack, 2).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(pack, 2).leash_target, P);
}

TEST(Rooms, WithThePlayerOutOfSightFor180FramesItWalksHomeHealsAndSleeps) {
	World w = rooms_world(json::array({grunt_at(0, -20, 1)}));
	const int full = kind_of(w, 1).max_hp;
	set_hp(w, 1, full / 2);
	wake_then_leave(w);
	const uint64_t left = w.tick();
	uint64_t leashed = 0;
	const Event *e = nullptr;
	std::vector<Event> ev;
	while (w.tick() < left + 400 && leashed == 0) {
		ev = step1(w);
		e = first(ev, EV_LEASHED, 1);
		if (e != nullptr) {
			leashed = w.tick();
			EXPECT_EQ(e->detail, LEASH_LOST_SIGHT);
			EXPECT_EQ(e->value, 1);
		}
	}
	// Counted from the first sight test after the move: (tick + slot) % sight_every_ticks.
	EXPECT_GE(leashed, left + 180);
	EXPECT_LT(leashed, left + 180 + static_cast<uint64_t>(w.data().rules.leash.sight_every_ticks));
	EXPECT_EQ(actor(w, 1).wake, WAKE_HOME);
	EXPECT_EQ(actor(w, 1).brain_state, BRAIN_HOME);
	EXPECT_EQ(actor(w, 1).leash_target, -1);
	const Real away = dist_xz(actor(w, 1), 0, -20);
	EXPECT_GT(away, Real(5)); // it chased for three seconds first
	EXPECT_LT(away, Real(30));
	// Home: it walks back, heals to full and sleeps, without a command.
	int commands = 0;
	while (w.tick() < leashed + 900 && actor(w, 1).wake != WAKE_ASLEEP) {
		ev = step1(w);
		commands += count(ev, EV_MOVE_START, 1);
		EXPECT_EQ(actor(w, 1).hp, actor(w, 1).wake == WAKE_ASLEEP ? full : full / 2);
	}
	EXPECT_EQ(commands, 0);
	ASSERT_EQ(actor(w, 1).wake, WAKE_ASLEEP);
	EXPECT_EQ(actor(w, 1).brain_state, BRAIN_SLEEP);
	EXPECT_EQ(actor(w, 1).hp, full);
	EXPECT_LE(dist_xz(actor(w, 1), 0, -20), Real(0.5));
	// Asleep again: it brakes to a stop by its spawn point and stays.
	steps(w, 60);
	const Vec3 rest = actor(w, 1).pos;
	EXPECT_LE(dist_xz(actor(w, 1), 0, -20), Real(0.7));
	steps(w, 60);
	EXPECT_EQ(actor(w, 1).pos.x, rest.x);
	EXPECT_EQ(actor(w, 1).pos.z, rest.z);
	EXPECT_EQ(actor(w, 1).wake, WAKE_ASLEEP);
}

TEST(Rooms, AKnockedOutTargetInsideTheRoomCountsAsGone) {
	World w = rooms_world(json::array({grunt_at(0, -20, 1)}));
	place(w, P, 0, -12);
	ASSERT_EQ(count(step1(w), EV_PACK_WOKE), 1);
	// The player goes down inside room 1 and stays there (it respawns after 240 frames).
	State s = w.snapshot();
	s.actors[P].ko = 1;
	s.actors[P].hp = 0;
	s.actors[P].ko_frames = 0;
	w.restore(s);
	const uint64_t down = w.tick();
	uint64_t leashed = 0;
	while (w.tick() < down + 230 && leashed == 0) {
		if (first(step1(w), EV_LEASHED, 1) != nullptr) {
			leashed = w.tick();
		}
	}
	EXPECT_EQ(leashed, down + 180);
	EXPECT_NE(actor(w, 1).wake, WAKE_AWAKE); // home, or asleep at once: it never left its spot
}

TEST(Rooms, MoreThanTheRadiusFromItsSpawnItGivesUp) {
	const json r = rules(5);
	World w = rooms_world(json::array({grunt_at(0, -20, 1)}), &r);
	place(w, P, 0, -12); // in the room, 8 m away: it runs at the player
	const Event *e = nullptr;
	std::vector<Event> ev;
	for (int k = 0; k < 300 && e == nullptr; ++k) {
		ev = step1(w);
		e = first(ev, EV_LEASHED, 1);
	}
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, LEASH_RADIUS);
	EXPECT_EQ(actor(w, 1).wake, WAKE_HOME);
}

TEST(Rooms, ANoLeashMonsterKeepsChasingOutOfItsRoom) {
	json g = grunt_at(0, -20, 1);
	g["no_leash"] = true;
	World w = rooms_world(json::array({g}));
	wake_then_leave(w);
	const std::vector<Event> ev = steps(w, 400);
	EXPECT_EQ(count(ev, EV_LEASHED), 0);
	EXPECT_EQ(actor(w, 1).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, 1).brain_target, P);
	EXPECT_EQ(w.room_at(actor(w, 1).pos.x, actor(w, 1).pos.z), 0); // it left room 1
}

TEST(Rooms, HpMultScalesHealth) {
	json twice = grunt_at(0, -20, 1);
	twice["hp_mult"] = 2.0;
	json half_again = grunt_at(3, -20, 1);
	half_again["hp_mult"] = 1.5;
	World w = rooms_world(json::array({twice, half_again, grunt_at(-3, -20, 1)}));
	const int base = kind_of(w, 3).max_hp;
	EXPECT_EQ(actor(w, 1).hp, 2 * base);
	EXPECT_EQ(actor(w, 1).max_hp, 2 * base);
	EXPECT_EQ(actor(w, 2).hp, base * 3 / 2);
	EXPECT_EQ(actor(w, 3).hp, base);
	EXPECT_EQ(actor(w, 3).max_hp, base);
}

// It never respawns; settle_frames after its KO it becomes a body and its slot stays free (#589).
TEST(Rooms, AKnockedOutLevelGruntNeverRespawnsAndBecomesABody) {
	World w = rooms_world(json::array({grunt_at(0, -20, 1)}));
	ASSERT_GT(kind_of(w, 1).respawn_frames, 0); // the court's grunt comes back; this one must not
	set_hp(w, 1, 1);
	place(w, P, 0, -9); // room 0, 11 m away: the probe reaches, the pack sleeps on
	press(w, P, CMD_SKILL_SE);
	std::vector<Event> ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	ev = steps(w, 2000);
	EXPECT_EQ(count(ev, EV_RESPAWN), 0);
	EXPECT_EQ(count(ev, EV_BODY, 1), 1);
	EXPECT_FALSE(w.valid_actor(1));
	EXPECT_EQ(w.state().body_count, 1);
	EXPECT_FALSE(w.hurtbox(1).active);
}

TEST(Rooms, SnapshotAndRestoreMidChaseReproduceTheChecksum) {
	World w = rooms_world(json::array({grunt_at(-2, -20, 1), grunt_at(2, -20, 1)}));
	wake_then_leave(w);
	steps(w, 60);
	const State mid = w.snapshot();
	steps(w, 240); // through the leash and part of the walk home
	const uint64_t a = w.checksum();
	w.restore(mid);
	steps(w, 240);
	EXPECT_EQ(w.checksum(), a);
}

TEST(Rooms, TheLevelFormatAndTheRulesRefuseWhatTheyDoNotKnow) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	auto refused = [&](const json &spawns) {
		std::string e;
		return !w.load_arena(rooms_level(spawns).dump(), e) && !e.empty();
	};
	json unknown = grunt_at(0, -20, 1);
	unknown["sleepy"] = true;
	EXPECT_TRUE(refused(json::array({unknown})));
	EXPECT_TRUE(refused(json::array({grunt_at(0, -20, 3)}))); // no room 3
	json no_hp = grunt_at(0, -20, 1);
	no_hp["hp_mult"] = 0;
	EXPECT_TRUE(refused(json::array({no_hp})));
	json a = grunt_at(0, -20, 1);
	a["wake"] = box(-4, -30, 4, -26);
	json b = grunt_at(2, -20, 1);
	b["wake"] = box(-4, -30, 4, -25);
	EXPECT_TRUE(refused(json::array({a, b}))); // one wake box per group
	// Godot's JSON writes every number as a float: an integral 1.0 is room 1.
	json godot = grunt_at(0, -20, 1);
	godot["room"] = 1.0;
	godot["group"] = 2.0;
	ASSERT_TRUE(w.load_arena(rooms_level(json::array({godot})).dump(), err)) << err;
	EXPECT_EQ(w.data().arena.spawns[0].room, 1);
	EXPECT_EQ(w.data().arena.spawns[0].group, 2);
	godot["room"] = 1.5;
	EXPECT_TRUE(refused(json::array({godot})));
	// A run plan holds the level under "level".
	const json plan{{"schema", 1}, {"mood", "quiet"}, {"level", rooms_level(json::array({grunt_at(0, -20, 1)}))}};
	ASSERT_TRUE(load_level(w, plan.dump(), err)) << err;
	EXPECT_EQ(w.data().arena.spawns.size(), 1u);
	// The rules.
	json bad = rules(30);
	bad["leash"]["speed"] = 1;
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	bad = rules(30);
	bad["leash"].erase("arrive_m");
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	json extra = rules(30);
	extra["paths"] = json::object();
	EXPECT_FALSE(w.load_rules(extra.dump(), err));
	// The committed file holds the issue's numbers (the radius doubled with the room kit's cell, 2026-11-10).
	EXPECT_EQ(w.data().rules.leash.lost_sight_frames, 180);
	EXPECT_EQ(w.data().rules.leash.radius_m, 60);
	// A player kind is no level monster.
	json player = grunt_at(0, -20, 1);
	player["kind"] = "player";
	ASSERT_TRUE(w.load_arena(rooms_level(json::array({player})).dump(), err)) << err;
	EXPECT_EQ(w.spawn_level(), -1);
	EXPECT_EQ(w.state().actor_count, 0);
}

TEST(Rooms, TheD1RoomsScriptWakesThePackAndItFollowsThePlayerOutOfItsRoom) {
	const Script s = load_script("rooms_wake.json");
	std::string err;
	ASSERT_EQ(s.level, "game/tests/levels/rooms_wake.json");
	World w;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	ASSERT_TRUE(load_script_level(w, s, repo_dir::poses() + "/..", err)) << err;
	for (const std::string &k : s.spawn) {
		ASSERT_GE(w.spawn(k), 0) << w.last_error();
	}
	ASSERT_EQ(w.spawn_level(), 2) << w.last_error();
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		ASSERT_TRUE(w.step()) << w.last_error();
		std::vector<Event> e = w.drain_events();
		ev.insert(ev.end(), e.begin(), e.end());
	}
	const std::vector<Event> woke = of_type(ev, EV_PACK_WOKE);
	ASSERT_EQ(woke.size(), 1u);
	EXPECT_EQ(woke[0].other, P);
	EXPECT_EQ(woke[0].value, 1);
	EXPECT_EQ(woke[0].value2, 0);
	EXPECT_GE(woke[0].tick, 100u); // 113 at the 9CG run's 4.43 m/s (#2059; 97 at the Rig v2 sandbox's 5.2, #2039)
	EXPECT_LE(woke[0].tick, 120u);
	// #1275: it sees the player in room 0 (no walls, well inside leash.sight_m), so it follows it there and fights.
	EXPECT_EQ(count(ev, EV_LEASHED), 0);
	EXPECT_GT(count(ev, EV_HIT), 0);
	for (int g = 1; g <= 2; ++g) {
		EXPECT_EQ(actor(w, g).wake, WAKE_AWAKE) << g;
		EXPECT_EQ(actor(w, g).leash_target, P) << g;
		EXPECT_EQ(w.room_at(actor(w, g).pos.x, actor(w, g).pos.z), 0) << g;
	}
}
