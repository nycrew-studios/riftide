// The pill's slide (pill.h, terrain milestone 2: a steep rock's top). A synthetic level: flat ground (z -10 to 0); a
// steep plane over x -5 to 5 (45 deg, from 1 m at z 0 up to 3 m at z 2: a rock top tilted down toward -z, a 1 m step at
// its low edge, walled there by a low wall a hair under it, as tools/terrain/walls.py walls a rock); and a gentle
// plane over x 6 to 16 (20 deg, from the ground at z 0 up). On the steep plane the pill slides down and off the low
// edge whatever it holds; on the gentle one it stands and walks.
#include "test_util.h"

#include "../src/internal.h"

#include "combat/traversal.h"

#include <algorithm>
#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kSteepLow = 1;
constexpr Real kGentle = Real(0.36397); // tan 20 deg

json slope_level() {
	json v = json::array({{-5, 0, -10}, {16, 0, -10}, {16, 0, 0}, {-5, 0, 0},     // the flat ground
			{-5, kSteepLow, 0}, {5, kSteepLow, 0}, {5, kSteepLow + 2, 2}, {-5, kSteepLow + 2, 2}, // the steep top
			{6, 0, 0}, {16, 0, 0}, {16, 4 * kGentle, 4}, {6, 4 * kGentle, 4}}); // the gentle slope
	json t = json::array({{0, 2, 1}, {0, 3, 2}, {4, 6, 5}, {4, 7, 6}, {8, 10, 9}, {8, 11, 10}});
	json wall = {{"points", {{-5, 0}, {5, 0}}}, {"closed", false}, {"radius", 0.15}, {"top_y", kSteepLow - Real(0.01)},
			{"blocks_hits", false}};
	return {{"schema", 1}, {"gravity_mps2", 9.81}, {"walls", json::array({wall})},
			{"ground_mesh", {{"cell_m", 2}, {"vertices", v}, {"triangles", t}}}};
}

World slope_world() {
	World w = make_world({"player"});
	std::string err;
	EXPECT_TRUE(w.load_arena(slope_level().dump(), err)) << err;
	json pill = {{"gravity_mps2", 18}, {"jump_mps", 8}, {"air_jump_mps", 7}, {"jumps", 2}, {"hop_mps", 3},
			{"air_accel_mps2", 25}, {"coyote_ticks", 6}, {"buffer_ticks", 8}, {"air_step_m", 0.01},
			{"slide_min_deg", 35}, {"slide_max_mps", 9}, {"slide_steer_mps2", 6}};
	json config = {{"realm", "dungeon"},
			{
					"storeys",
					{{"pitch_m", 100}, {"count", 2}, {"fall_step_m", 0.25}, {"climb_step_m", 0.25}, {"zones", json::array()}},
			},
			{"pill", pill}};
	EXPECT_TRUE(w.load_traversal(config.dump(), err)) << err;
	return w;
}

Real feet(const World &w) {
	const ActorState &s = actor(w, P);
	return s.pos.y + w.ground_at(s.pos.x, s.pos.z);
}

bool sliding(const World &w) {
	return w.pill_state().actors[P].sliding != 0;
}

} // namespace

TEST(PillSlide, TheGradientIsTheTrianglesSlope) {
	World w = slope_world();
	Real dx = 0;
	Real dz = 0;
	ASSERT_TRUE(ground_gradient(w.data().arena.ground_mesh, 0, 1, dx, dz));
	EXPECT_NEAR(dx, 0, 1e-5);
	EXPECT_NEAR(dz, 1, 1e-5);
	ASSERT_TRUE(ground_gradient(w.data().arena.ground_mesh, 10, 1, dx, dz));
	EXPECT_NEAR(dz, kGentle, 1e-5);
	EXPECT_FALSE(ground_gradient(w.data().arena.ground_mesh, 0, 30, dx, dz)) << "no mesh there";
}

TEST(PillSlide, OnASteepTopItSlidesDownAndOffTheLowEdge) {
	World w = slope_world();
	place(w, P, 0, Real(1.5), 0, 1);
	step1(w);
	ASSERT_NEAR(feet(w), kSteepLow + Real(1.5), 0.01) << "it stands on the steep top";
	steps(w, 5);
	EXPECT_TRUE(sliding(w));
	EXPECT_LT(actor(w, P).pos.z, Real(1.5)) << "downhill, toward -z";
	EXPECT_LT(actor(w, P).vel.z, 0);
	steps(w, 120);
	EXPECT_LT(actor(w, P).pos.z, Real(-0.5)) << "off the low edge, past the low wall";
	EXPECT_NEAR(feet(w), 0, 0.001) << "landed on the ground";
	EXPECT_FALSE(sliding(w));
}

TEST(PillSlide, WalkingUpASteepTopGetsNowhere) {
	World w = slope_world();
	place(w, P, 0, Real(1.5), 0, 1);
	hold(w, P, 0, 1, 0); // uphill, +z
	Real highest = 0;
	for (int k = 0; k < 120; ++k) {
		step1(w);
		highest = std::max(highest, actor(w, P).pos.z);
	}
	EXPECT_LT(highest, Real(1.51)) << "never a step uphill";
	EXPECT_LT(actor(w, P).pos.z, 0) << "slid off all the same";
}

TEST(PillSlide, ARunningLandingNeverCarriesItUpTheSlope) {
	World w = slope_world();
	place(w, P, 0, Real(0.6), 0, 1);
	State s = w.snapshot();
	s.actors[P].walk_mps = Real(5.5); // as if it landed at a sprint, uphill (+z)
	w.restore(s);
	const Real start = kSteepLow + Real(0.6);
	Real highest = start;
	for (int k = 0; k < 30; ++k) {
		step1(w);
		highest = std::max(highest, feet(w));
	}
	EXPECT_LE(highest, start + Real(0.001));
}

TEST(PillSlide, AHeldKeySteersItALittleAcrossTheSlope) {
	World left = slope_world();
	World none = slope_world();
	for (World *w : {&left, &none}) {
		place(*w, P, 0, Real(1.8), 0, -1);
	}
	hold(left, P, -1, 0, 0); // across the slope
	steps(left, 20);
	steps(none, 20);
	EXPECT_NEAR(actor(none, P).pos.x, 0, 1e-4) << "no key: straight down";
	EXPECT_GT(std::abs(actor(left, P).pos.x), Real(0.1)) << "steered across";
	EXPECT_LT(std::abs(actor(left, P).pos.x), Real(0.5)) << "a little: 6 m/s2 for a third of a second";
	EXPECT_NEAR(actor(left, P).pos.z, actor(none, P).pos.z, 0.01) << "the slide down is the same";
}

TEST(PillSlide, TheSlideSpeedsUpToItsTopSpeed) {
	World w = slope_world();
	place(w, P, 0, Real(1.99), 0, 1);
	steps(w, 2);
	const Real early = std::abs(actor(w, P).vel.z);
	steps(w, 10);
	const Real later = std::abs(actor(w, P).vel.z);
	EXPECT_GT(later, early);
	// g sin a cos a at 45 deg: 9 m/s2 horizontally, so 10 ticks add 1.5 m/s.
	EXPECT_NEAR(later - early, Real(9) * 10 * kDt, 0.01);
	EXPECT_LE(later, Real(9) / std::sqrt(Real(2)) + Real(1e-4)) << "at most slide_max_mps along the ground";
}

TEST(PillSlide, AGentleSlopeHoldsItAndItWalksUp) {
	World w = slope_world();
	place(w, P, 10, 2, 0, 1);
	steps(w, 30);
	EXPECT_FALSE(sliding(w));
	EXPECT_NEAR(actor(w, P).pos.z, 2, 1e-4) << "standing still on 20 deg";
	hold(w, P, 0, 1, 0);
	steps(w, 20); // 1.4 m at the 5.2 m/s run (#2039): still on the plane, which ends at z 4
	EXPECT_GT(actor(w, P).pos.z, Real(2.5)) << "and walking up it";
	EXPECT_NEAR(feet(w), actor(w, P).pos.z * kGentle, 0.01);
}

TEST(PillSlide, ItCanJumpWhileSliding) {
	World w = slope_world();
	place(w, P, 0, Real(1.5), 0, 1);
	steps(w, 6);
	ASSERT_TRUE(sliding(w));
	press(w, P, CMD_JUMP);
	step1(w);
	EXPECT_GT(actor(w, P).vel.y, Real(7));
	EXPECT_FALSE(sliding(w));
}

TEST(PillSlide, TheSlideNumbersAreNeeded) {
	World w = make_world({"player"});
	std::string err;
	json pill = {{"gravity_mps2", 18}, {"jump_mps", 8}, {"air_jump_mps", 7}, {"jumps", 2}, {"hop_mps", 3},
			{"air_accel_mps2", 25}, {"coyote_ticks", 6}, {"buffer_ticks", 8}, {"air_step_m", 0.01}, {"slide_max_mps", 9}, {"slide_steer_mps2", 6}};
	EXPECT_FALSE(w.load_traversal(json{{"realm", "dungeon"}, {"pill", pill}}.dump(), err));
	EXPECT_NE(err.find("slide_min_deg"), std::string::npos) << err;
	pill["slide_min_deg"] = 90;
	EXPECT_FALSE(w.load_traversal(json{{"realm", "dungeon"}, {"pill", pill}}.dump(), err));
}
