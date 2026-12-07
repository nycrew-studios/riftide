// Own aggression (#2216, combat_core/include/combat/aggro.h, poses/dungeon/rules.json "aggro"): entering a room wakes
// nobody; a sleeper wakes when a player comes into its sight; a loose group wakes one by one and a clear pack together.
#include "test_util.h"

#include "combat/data.h"

#include <tuple>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

// One open room, the player at its south edge. Group 0, loose: three grunts 12 m apart across the room's north.
// Group 1, a clear pack: three grunts within 2 m of one another in the north-east.
json aggro_level() {
	json spawns = json::array();
	for (const auto &[x, z, g] : std::vector<std::tuple<double, double, int>>{
				 {-12, -10, 0}, {0, -12, 0}, {12, -10, 0}, {25, -30, 1}, {26.5, -30, 1}, {25.7, -31.3, 1}}) {
		spawns.push_back(json{{"kind", "grunt"}, {"x", x}, {"z", z}, {"yaw_deg", 180}, {"room", 0}, {"group", g}});
	}
	return json{{"schema", 1}, {"gravity_mps2", 9.81},
			{"rooms", json::array({json{{"id", 0}, {"role", "fight"}, {"min", {-40, -40}}, {"max", {40, 40}}}})},
			{"player_start", {{"x", 0}, {"z", 38}, {"yaw_deg", 0}}}, {"spawns", spawns}};
}

World aggro_world() {
	json rules = json::parse(read_text(poses_path("dungeon/rules.json")));
	rules.erase("pack_group"); // the level's packs as written
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(aggro_level().dump(), err)) << err;
	EXPECT_TRUE(w.load_rules(rules.dump(), err)) << err;
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	EXPECT_EQ(w.spawn_level(), 6) << w.last_error();
	set_hp(w, P, 1000000);
	return w;
}

bool awake(const World &w, int i) {
	return w.state().actors[i].wake == WAKE_AWAKE;
}

} // namespace

TEST(Aggro, OnlyTheTightGroupIsAPack) {
	World w = aggro_world();
	for (int i = 1; i <= 3; ++i) {
		EXPECT_EQ(w.state().actors[i].level_flags & LEVEL_PACK, 0) << i;
	}
	for (int i = 4; i <= 6; ++i) {
		EXPECT_NE(w.state().actors[i].level_flags & LEVEL_PACK, 0) << i;
	}
}

// In the room but out of everyone's sight: nobody wakes (the old rules woke the room on the first tick).
TEST(Aggro, EnteringTheRoomWakesNobody) {
	World w = aggro_world();
	steps(w, 60);
	for (int i = 1; i <= 6; ++i) {
		EXPECT_FALSE(awake(w, i)) << i;
	}
}

// Seen by the middle grunt alone, only it wakes; its loose group sleeps on.
TEST(Aggro, ALooseGroupWakesOneByOne) {
	World w = aggro_world();
	const Real sight = w.data().kinds[w.state().actors[2].kind].brain.sight_m;
	place(w, P, 0, -12 + sight - 1); // inside the middle grunt's sight, outside its neighbours'
	steps(w, 12);
	EXPECT_TRUE(awake(w, 2));
	EXPECT_FALSE(awake(w, 1));
	EXPECT_FALSE(awake(w, 3));
}

// Seen by one member of the clear pack, the whole pack wakes.
TEST(Aggro, AClearPackWakesTogether) {
	World w = aggro_world();
	const Real sight = w.data().kinds[w.state().actors[4].kind].brain.sight_m;
	place(w, P, 25, -30 + sight - Real(0.2)); // the nearest member alone sees the player
	steps(w, 12);
	for (int i = 4; i <= 6; ++i) {
		EXPECT_TRUE(awake(w, i)) << i;
	}
}
