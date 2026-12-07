#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {
// Two storeys 100 m apart along x, 8 m wide (game/tests/levels/storeys.json is the same level). The lower one: a
// block 3 m high (z 10 to 14), a flat at y 0 (z 0 to 10), a ramp up to y 5 at z -10 and the foot of a drop at y 0
// (z -30 to -20). The upper one: the ramp from z -10 down to y 1 at z -2, a flat at y 5 (z -20 to -10) and the
// lower storey's ground under its edge (z -30 to -20), which is the drop. Zones: the ramp's top on the lower
// storey hands up, its foot on the upper storey hands down, and so does the ground under the upper storey's edge.
json quad(json &vertices, Real x0, Real x1, Real z0, Real y0, Real z1, Real y1) {
	const int base = static_cast<int>(vertices.size());
	vertices.push_back({x0, y0, z0});
	vertices.push_back({x1, y0, z0});
	vertices.push_back({x1, y1, z1});
	vertices.push_back({x0, y1, z1});
	return json::array({json::array({base, base + 1, base + 2}), json::array({base, base + 2, base + 3})});
}

json level() {
	json vertices = json::array();
	json triangles = json::array();
	const auto add = [&](Real x, Real z0, Real y0, Real z1, Real y1) {
		for (const auto &t : quad(vertices, x - 4, x + 4, z0, y0, z1, y1)) {
			triangles.push_back(t);
		}
	};
	add(0, 10, 3, 14, 3);
	add(0, 0, 0, 10, 0);
	add(0, -10, 5, 0, 0);
	add(0, -30, 0, -20, 0);
	add(100, -10, 5, -2, 1);
	add(100, -20, 5, -10, 5);
	add(100, -30, 0, -20, 0);
	return {{"schema", 1}, {"gravity_mps2", 9.81}, {"ground_mesh", {{"cell_m", 2}, {"vertices", vertices}, {"triangles", triangles}}}};
}

const char *config = R"({"realm":"dungeon","storeys":{"pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,
	"zones":[[-4,-10,4,-6,1],[96,-4.5,104,-2,0],[96,-30,104,-20,0]]}})";

World storey_world(const std::vector<std::string> &kinds = {"player"}) {
	World w = make_world(kinds);
	std::string err;
	EXPECT_TRUE(w.load_arena(level().dump(), err)) << err;
	EXPECT_TRUE(w.load_traversal(config, err)) << err;
	return w;
}

Real world_height(const World &w, int a) {
	const ActorState &s = actor(w, a);
	return s.pos.y + w.ground_at(s.pos.x, s.pos.z);
}
} // namespace

TEST(Storeys, ARampHandsThePlayerUpAndDownAtTheSameWorldSpot) {
	World w = storey_world();
	place(w, P, 0, -5); // below the zone on the ramp
	EXPECT_EQ(count(step1(w), EV_STOREY), 0);
	EXPECT_NEAR(actor(w, P).pos.x, 0, 0.001);
	place(w, P, 0, -6.2); // in the zone that hands up
	const std::vector<Event> up = step1(w);
	ASSERT_EQ(count(up, EV_STOREY, P), 1);
	EXPECT_EQ(first(up, EV_STOREY)->value, 1);
	EXPECT_NEAR(actor(w, P).pos.x, 100, 0.001);
	EXPECT_NEAR(actor(w, P).pos.z, -6.2, 0.001);
	EXPECT_NEAR(world_height(w, P), 3.1, 0.001);
	EXPECT_EQ(w.storey_state().actors[P].falling, 0) << "a hand-over is not a drop";
	EXPECT_EQ(count(step1(w), EV_STOREY), 0) << "the same spot on the upper storey is in no zone";
	place(w, P, 100, -5);
	EXPECT_EQ(count(step1(w), EV_STOREY), 0);
	place(w, P, 100, -4.2); // in the zone that hands down
	const std::vector<Event> down = step1(w);
	ASSERT_EQ(count(down, EV_STOREY, P), 1);
	EXPECT_EQ(first(down, EV_STOREY)->value, 0);
	EXPECT_NEAR(actor(w, P).pos.x, 0, 0.001);
	EXPECT_NEAR(world_height(w, P), 2.1, 0.001);
}

SCRIPT_CHECK(Storeys, TheGeneratedHiveRampIsWalkableInBothDirections, "beehive_ramp_round_trip.json") {
	const World &w = r.w;

	std::vector<int> destinations;
	while (r.step()) {
		ASSERT_EQ(w.storey_state().actors[P].falling, 0) << "tick " << w.tick();
		for (const Event &event : r.last) {
			if (event.type == EV_STOREY && event.actor == P) {
				destinations.push_back(event.value);
			}
		}
	}
	EXPECT_EQ(destinations, (std::vector<int>{1, 0}));
}

TEST(Storeys, ADropKeepsTheWorldHeightThenFallsToTheStoreyBelow) {
	World w = storey_world();
	place(w, P, 100, -19.9);
	step1(w);
	EXPECT_NEAR(world_height(w, P), 5, 0.001);
	place(w, P, 100, -20.5); // off the edge: the ground is 5 m lower, and the storey below's
	const std::vector<Event> off = step1(w);
	EXPECT_EQ(count(off, EV_STOREY, P), 1);
	EXPECT_NEAR(actor(w, P).pos.x, 0, 0.001);
	EXPECT_GT(actor(w, P).pos.y, Real(4.9));
	EXPECT_EQ(w.storey_state().actors[P].falling, 1);
	int ticks = 0;
	while (actor(w, P).pos.y > 0 && ticks < 200) {
		step1(w);
		++ticks;
	}
	EXPECT_NEAR(ticks, 60, 3) << "5 m under 9.81 m/s2 is about a second";
	EXPECT_EQ(w.storey_state().actors[P].falling, 0);
}

TEST(Storeys, ALedgeStopsAnActorAndLetsItSlideAlong) {
	World w = storey_world({"player", "dummy"});
	place(w, P, 0, 9.5);
	place(w, D, 2, 9.5);
	step1(w);
	place(w, P, 0, 10.5); // onto the block: 3 m over the feet
	place(w, D, 3, 10.5);
	step1(w);
	EXPECT_NEAR(actor(w, P).pos.z, 9.5, 0.001);
	EXPECT_NEAR(actor(w, D).pos.z, 9.5, 0.001) << "monsters are stopped too";
	EXPECT_NEAR(actor(w, D).pos.x, 3, 0.001) << "the move along the ledge is kept";
	EXPECT_NEAR(world_height(w, P), 0, 0.001);
}

TEST(Storeys, SteppingOffALedgeOnOneStoreyIsADrop) {
	World w = storey_world();
	place(w, P, 0, 12); // set on the block before its first tick: a spot it did not walk to is not a climb
	step1(w);
	EXPECT_NEAR(world_height(w, P), 3, 0.001);
	place(w, P, 0, 9.5); // off it: 3 m down
	step1(w);
	EXPECT_NEAR(actor(w, P).pos.z, 9.5, 0.001);
	EXPECT_GT(actor(w, P).pos.y, Real(2.9));
	EXPECT_EQ(w.storey_state().actors[P].falling, 1);
}

TEST(Storeys, MonstersKeepToTheirStorey) {
	World w = storey_world({"player", "dummy"});
	place(w, P, 0, 5);
	place(w, D, 0, -8);
	EXPECT_EQ(count(steps(w, 3), EV_STOREY), 0);
	EXPECT_NEAR(actor(w, D).pos.x, 0, 0.001);
}

TEST(Storeys, ALevelWithoutStoreysKeepsItsChecksums) {
	World plain = make_world({"player"});
	World with = make_world({"player"});
	std::string err;
	ASSERT_TRUE(plain.load_arena(level().dump(), err)) << err;
	ASSERT_TRUE(with.load_arena(level().dump(), err)) << err;
	ASSERT_TRUE(plain.load_traversal(R"({"realm":"dungeon"})", err)) << err;
	ASSERT_TRUE(with.load_traversal(config, err)) << err;
	place(plain, P, 0, 5);
	place(with, P, 0, 5);
	steps(plain, 30);
	steps(with, 30);
	EXPECT_EQ(plain.checksum(), with.checksum()) << "on level ground outside every zone nobody is moved";
	EXPECT_NE(plain.traversal_checksum(), with.traversal_checksum());
	World bare = make_world({"player"});
	ASSERT_TRUE(bare.load_arena(level().dump(), err)) << err;
	place(bare, P, 0, 5);
	steps(bare, 30);
	EXPECT_EQ(plain.checksum(), bare.checksum());
}

TEST(Storeys, BadConfigsAreRefusedAndKeepTheLastOne) {
	World w = storey_world();
	std::string err;
	const std::string head = R"({"realm":"dungeon","storeys":{)";
	for (const char *bad : {
				 R"("pitch_m":0,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"zones":[]}})",
				 R"("pitch_m":100,"count":1,"fall_step_m":0.6,"climb_step_m":0.6,"zones":[]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"zones":[]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"zones":[[-4,-10,4,-6,2]]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"zones":[[-4,-10,4,-6,0]]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"zones":[[40,-10,60,-6,1]]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"zones":[[4,-10,-4,-6,1]]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"lift":1,"zones":[]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"rescue_below_m":0,"zones":[]}})",
				 R"("pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,"rescue_below_m":-1,"zones":[]}})"}) {
		EXPECT_FALSE(w.load_traversal(head + bad, err)) << bad;
		EXPECT_EQ(w.traversal_data().storeys.zones.size(), 3u);
		EXPECT_FLOAT_EQ(w.traversal_data().storeys.pitch_m, 100);
	}
}

TEST(Storeys, SnapshotRestoresAndRefusesBadState) {
	World w = storey_world();
	place(w, P, 100, -19.9);
	step1(w);
	place(w, P, 100, -20.5);
	step1(w);
	const StoreyState falling = w.storey_state();
	const uint64_t sum = w.traversal_checksum();
	steps(w, 5);
	EXPECT_NE(w.traversal_checksum(), sum);
	ASSERT_TRUE(w.storey_restore(falling));
	EXPECT_EQ(w.traversal_checksum(), sum);
	StoreyState bad = falling;
	bad.actors[P].falling = 7;
	EXPECT_FALSE(w.storey_restore(bad));
	EXPECT_EQ(w.traversal_checksum(), sum);
}

TEST(Storeys, BotApproachesMustMatchTheSourceOfEveryZone) {
	World w = storey_world();
	std::string err;
	const std::string head = R"({"realm":"dungeon","storeys":{"pitch_m":100,"count":2,"fall_step_m":0.6,
		"climb_step_m":0.6,"zones":[[-4,-10,4,-6,1]],"bot_approaches":)";
	EXPECT_FALSE(w.load_traversal(head + "[]}}", err));
	EXPECT_FALSE(w.load_traversal(head + "[[100,-5]]}}", err));
	ASSERT_TRUE(w.load_traversal(head + "[[0,-5]]}}", err)) << err;
	ASSERT_EQ(w.traversal_data().storeys.bot_approaches.size(), 1u);
	EXPECT_EQ(w.traversal_data().storeys.bot_approaches[0].z, -5);
}

// #1277: a zone hands a player over only onto the other storey's mesh, never onto ground over its head. Two zones on
// the lower flat (y 0): one over the upper storey's 3 m shelf (z 4 to 8), one where the upper storey has no ground.
TEST(Storeys, AHandOverNeedsFootingThere) {
	World w = make_world({"player"});
	json lvl = level();
	for (const auto &t : quad(lvl["ground_mesh"]["vertices"], 96, 104, 4, 3, 8, 3)) {
		lvl["ground_mesh"]["triangles"].push_back(t);
	}
	std::string err;
	ASSERT_TRUE(w.load_arena(lvl.dump(), err)) << err;
	ASSERT_TRUE(w.load_traversal(R"({"realm":"dungeon","storeys":{"pitch_m":100,"count":2,"fall_step_m":0.6,
		"climb_step_m":0.6,"zones":[[-4,4,4,8,1],[-4,1,4,2,1]]}})",
			err))
			<< err;
	for (const Real z : {Real(5), Real(1.5)}) {
		place(w, P, 0, z);
		EXPECT_EQ(count(steps(w, 3), EV_STOREY), 0) << "z " << z;
		EXPECT_NEAR(actor(w, P).pos.x, 0, 0.001) << "z " << z;
		EXPECT_NEAR(world_height(w, P), 0, 0.001) << "z " << z;
	}
}

namespace {
const char *rescue_config = R"({"realm":"dungeon","storeys":{"pitch_m":100,"count":2,"fall_step_m":0.6,"climb_step_m":0.6,
	"rescue_below_m":1.0,"zones":[[-4,-10,4,-6,1],[96,-4.5,104,-2,0],[96,-30,104,-20,0]]}})";

// The player walks off the 3 m block's far edge (z 14), where the mesh ends: the ground there is 0.
std::vector<Event> walk_off_the_block(World &w) {
	place(w, P, 0, 13.6);
	step1(w);
	EXPECT_NEAR(world_height(w, P), 3, 0.001);
	place(w, P, 0, 14.4);
	return steps(w, 60);
}
} // namespace

// #1277: the safety net. Off the ground mesh and more than rescue_below_m under the ground it last stood on, an actor
// is put back on that spot; the event says where it fell. Without the number the fall runs to the ground as before.
TEST(Storeys, TheSafetyNetPutsAFallOffTheMeshBackOnItsLastGround) {
	World w = make_world({"player"});
	std::string err;
	ASSERT_TRUE(w.load_arena(level().dump(), err)) << err;
	ASSERT_TRUE(w.load_traversal(rescue_config, err)) << err;
	const std::vector<Event> ev = walk_off_the_block(w);
	ASSERT_EQ(count(ev, EV_GROUND_RESCUE, P), 1);
	const Event &e = *first(ev, EV_GROUND_RESCUE, P);
	EXPECT_NEAR(e.x, 0, 0.001);
	EXPECT_NEAR(e.z, 14.4, 0.001);
	EXPECT_EQ(e.value, 0);
	EXPECT_EQ(e.value2, 0);
	EXPECT_NEAR(actor(w, P).pos.z, 13.6, 0.001) << "back on the last spot it stood on";
	EXPECT_NEAR(world_height(w, P), 3, 0.001);
	EXPECT_EQ(w.storey_state().actors[P].falling, 0);

	World off = storey_world();
	EXPECT_EQ(count(walk_off_the_block(off), EV_GROUND_RESCUE), 0);
	EXPECT_NEAR(world_height(off, P), 0, 0.001) << "no rescue_below_m: no net";
}
