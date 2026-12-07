// Wandering monsters (terrain milestone 32, combat_core/include/combat/wander.h, poses/dungeon/rules.json "wander"):
// a sleeping level monster whose spawn has a route walks it alone, never wakes for a player in its room, wakes alone
// when it sees one, and wanders again once it leashed home. On game/tests/levels/wander.json (the replay script
// game/tests/scripts/wander.json plays the same level).
#include "test_util.h"

#include "combat/data.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int A = 1; // grunt 1: north of the wall, group 0
constexpr int B = 2; // grunt 2: the south-east, group 1

json wander_level() {
	return json::parse(read_text(repo_dir::repo() + "/game/tests/levels/wander.json"));
}

// The real data on wander_level with the committed rules, or `rules` when given; the player at its start.
World wander_world(const json *rules = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(wander_level().dump(), err)) << err;
	const std::string text = rules != nullptr ? rules->dump() : read_text(poses_path("dungeon/rules.json"));
	EXPECT_TRUE(w.load_rules(text, err)) << err;
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	EXPECT_EQ(w.spawn_level(), 2) << w.last_error();
	set_hp(w, P, 1000000);
	return w;
}

Real dist(const World &w, int a, Real x, Real z) {
	const ActorState &s = w.state().actors[a];
	return std::hypot(s.pos.x - x, s.pos.z - z);
}

} // namespace

// The player stands in their room the whole time: they never wake, and each walks its own route at its walk speed.
TEST(Wander, MonstersWalkTheirRoutesAloneAndNeverWakeForTheRoom) {
	World w = wander_world();
	ASSERT_TRUE(w.data().rules.wander.enabled);
	const std::vector<Event> ev = steps(w, 3000);
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	for (int m : {A, B}) {
		const ActorState &s = w.state().actors[m];
		EXPECT_EQ(s.wake, WAKE_ASLEEP) << m;
		EXPECT_EQ(s.brain_state, BRAIN_WANDER) << m;
		EXPECT_NE(s.held & HELD_WALK, 0) << m;
		EXPECT_GE(w.wander_state().actors[m].legs, 3) << m; // the first point and at least two after it
		EXPECT_LE(std::fabs(s.pos.x), 24.0f);
		EXPECT_LE(std::fabs(s.pos.z), 24.0f);
	}
	EXPECT_LT(w.state().actors[A].pos.z, 0.0f); // the wall keeps grunt 1 in the north half: its route is there
	EXPECT_NE(w.wander_state().ever, 0);
}

// The same level without the wander rules: both are plain sleepers and wake on the first tick (the player is in the
// room), so the routes alone change nothing.
TEST(Wander, WithoutTheRulesTheyAreSleepersAsBefore) {
	json rules = json::parse(authored_rules_text());
	rules.erase("wander");
	World w = wander_world(&rules);
	EXPECT_EQ(count(step1(w), EV_PACK_WOKE), 2);
	EXPECT_EQ(w.wander_state().ever, 0);
}

// Seen within its sight with a clear line, a wanderer wakes alone, at that player, and lets go of its walk; the other
// keeps wandering behind the wall.
TEST(Wander, AWandererWakesAloneWhenItSeesAPlayer) {
	World w = wander_world();
	steps(w, 600);
	const ActorState &b = w.state().actors[B];
	place(w, P, b.pos.x - 6, b.pos.z);
	const std::vector<Event> ev = steps(w, 12);
	ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
	EXPECT_EQ(first(ev, EV_PACK_WOKE)->actor, B);
	EXPECT_EQ(w.state().actors[B].wake, WAKE_AWAKE);
	EXPECT_EQ(w.state().actors[B].leash_target, P);
	EXPECT_EQ(w.state().actors[B].held & HELD_WALK, 0);
	EXPECT_EQ(w.state().actors[A].wake, WAKE_ASLEEP);
	EXPECT_EQ(w.state().actors[A].brain_state, BRAIN_WANDER);
}

// Rock on the line hides the player: grunt 1, just set off from its spawn north of the wall, does not wake for a player
// 14 m from it just south of the wall's middle (the line crosses the wall).
TEST(Wander, RockOnTheLineHidesThePlayer) {
	World w = wander_world();
	place(w, P, 6, 1.5f);
	set_hp(w, P, 1000000);
	int woke = 0;
	for (int k = 0; k < 120; ++k) {
		woke += count(step1(w), EV_PACK_WOKE, A);
		ASSERT_LT(dist(w, A, 6, 1.5f), 15.0f); // within its sight all along: only the rock hides the player
	}
	EXPECT_EQ(woke, 0);
	EXPECT_EQ(w.state().actors[A].brain_state, BRAIN_WANDER);
}

// Out of sight, it leashes home and, back there, wanders again rather than standing asleep.
TEST(Wander, BackHomeAfterTheLeashItWandersAgain) {
	World w = wander_world();
	steps(w, 600);
	const ActorState &b = w.state().actors[B];
	place(w, P, b.pos.x - 6, b.pos.z);
	ASSERT_EQ(count(steps(w, 12), EV_PACK_WOKE), 1);
	place(w, P, -20, -20); // over 30 m away, past the leash's sight
	int leashed = 0;
	bool wandering = false;
	for (int k = 0; k < 3000 && !wandering; ++k) {
		leashed += count(step1(w), EV_LEASHED, B);
		wandering = w.state().actors[B].brain_state == BRAIN_WANDER;
	}
	EXPECT_EQ(leashed, 1);
	EXPECT_TRUE(wandering);
	EXPECT_LT(dist(w, B, 14, 14), 1.0f); // it set off again from its spawn point
}

TEST(Wander, BadDataIsRefused) {
	std::vector<WanderPoint> points;
	std::string err;
	EXPECT_FALSE(parse_wander_points_json("[[1, 2]]", points, err)); // one point is no route
	EXPECT_FALSE(parse_wander_points_json("[[1, 2], [3]]", points, err));
	EXPECT_TRUE(parse_wander_points_json("[[1, 2], [3, 4]]", points, err)) << err;
	EXPECT_EQ(points.size(), 2u);
	WanderRulesDef rules;
	EXPECT_FALSE(parse_wander_rules_json(R"({"dwell_min_ticks": 9, "dwell_max_ticks": 3, "arrive_m": 1, "leg_max_ticks": 10})", rules, err));
	EXPECT_FALSE(parse_wander_rules_json(R"({"dwell_min_ticks": 1, "dwell_max_ticks": 3, "arrive_m": 1, "leg_max_ticks": 10, "speed": 2})", rules, err));
	EXPECT_TRUE(parse_wander_rules_json(R"({"dwell_min_ticks": 1, "dwell_max_ticks": 3, "arrive_m": 1, "leg_max_ticks": 10})", rules, err)) << err;
	json level = wander_level();
	level["spawns"][0]["wander"] = json::array({json::array({1, 2})});
	World w;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_FALSE(w.load_arena(level.dump(), err));
	EXPECT_NE(err.find("wander"), std::string::npos) << err;
}

// The joined terrain floor (falls_joined_17, tools/terrain/wander_spawns.py's spawns): with the player out of sight,
// every wanderer walks its route on the real ground and walls, none stuck at its spawn, none woken.
TEST(Wander, EveryWandererOnTheJoinedTerrainFloorWalksItsRoute) {
	json level = json::parse(read_text(poses_path("terrain/generated/falls_joined_17_level.json")));
	level.erase("camera_walls"); // the drawn floor's, not the sim's (room_raid_plan.gd drops it the same way)
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
	ASSERT_TRUE(w.load_rules(read_text(poses_path("dungeon/rules.json")), err)) << err;
	ASSERT_EQ(w.spawn("player"), P) << w.last_error();
	const int monsters = static_cast<int>(level["spawns"].size());
	ASSERT_GE(monsters, 12);
	ASSERT_GE(w.spawn_level(), monsters) << w.last_error(); // #2216: a grouped pack's followers come after the spawns
	place(w, P, 0, 400); // far off the floor: nobody sees the player, so nobody stops wandering
	set_hp(w, P, 1000000);
	std::vector<Real> walked(static_cast<size_t>(monsters) + 1, 0);
	for (int k = 0; k < 3600; ++k) {
		std::vector<Vec3> before;
		for (int m = 1; m <= monsters; ++m) {
			before.push_back(w.state().actors[m].pos);
		}
		ASSERT_EQ(count(step1(w), EV_PACK_WOKE), 0) << "tick " << w.tick();
		for (int m = 1; m <= monsters; ++m) {
			const Vec3 &p = w.state().actors[m].pos;
			walked[m] += std::hypot(p.x - before[m - 1].x, p.z - before[m - 1].z);
		}
	}
	for (int m = 1; m <= monsters; ++m) {
		const ActorState &s = w.state().actors[m];
		EXPECT_EQ(s.brain_state, BRAIN_WANDER) << "monster " << m;
		EXPECT_GE(w.wander_state().actors[m].legs, 2) << "monster " << m;
		EXPECT_GE(walked[m], 15.0f) << "monster " << m << " walked " << walked[m] << " m in a minute";
	}
}
