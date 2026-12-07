// The pill (pill.h, terrain milestone 2): a player on a floor whose traversal config has a "pill" block jumps by
// physics. A synthetic level: flat ground (z -10 to 0) and a sheer 1.5 m step (its top z 0 to 8, deep enough for a jump at the 5.2 m/s run, #2039), ringed on the near
// side by a low wall a hair under the top, as tools/terrain/walls.py walls a sheer feature. The player stands pressed
// at the wall, jumps where it stands and gets onto the top; a short hop falls back and slides down the face; a double
// jump goes higher than one; a jump pressed just before landing and one just after walking off an edge are kept.
#include "test_util.h"

#include "../src/internal.h"

#include "combat/traversal.h"

#include <algorithm>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kTop = Real(1.5);
constexpr Real kWallZ = 0;
constexpr Real kHoldM = Real(0.5); // the wall's radius 0.15 and the player's pushbox 0.35

json level() {
	json v = json::array({{-5, 0, -10}, {5, 0, -10}, {5, 0, 0}, {-5, 0, 0}, {-5, kTop, 0}, {5, kTop, 0}, {5, kTop, 8},
			{-5, kTop, 8}});
	json t = json::array({{0, 2, 1}, {0, 3, 2}, {4, 6, 5}, {4, 7, 6}});
	json wall = {{"points", {{-5, kWallZ}, {5, kWallZ}}}, {"closed", false}, {"radius", 0.15}, {"top_y", kTop - Real(0.01)},
			{"blocks_hits", false}};
	return {{"schema", 1}, {"gravity_mps2", 9.81}, {"walls", json::array({wall})},
			{"ground_mesh", {{"cell_m", 2}, {"vertices", v}, {"triangles", t}}}};
}

json pill() {
	return {{"gravity_mps2", 18}, {"jump_mps", 8}, {"air_jump_mps", 7}, {"jumps", 2}, {"hop_mps", 3},
			{"air_accel_mps2", 25}, {"coyote_ticks", 6}, {"buffer_ticks", 8}, {"air_step_m", 0.01}, {"slide_min_deg", 35},
			{"slide_max_mps", 9}, {"slide_steer_mps2", 6}};
}

World pill_world(bool with_pill = true) {
	World w = make_world({"player"});
	std::string err;
	EXPECT_TRUE(w.load_arena(level().dump(), err)) << err;
	json config = {{"realm", "dungeon"},
			{"storeys", {{"pitch_m", 100}, {"count", 2}, {"fall_step_m", 0.25}, {"climb_step_m", 0.25}, {"zones", json::array()}}}};
	if (with_pill) {
		config["pill"] = pill();
	}
	EXPECT_TRUE(w.load_traversal(config.dump(), err)) << err;
	return w;
}

Real feet(const World &w) {
	const ActorState &s = actor(w, P);
	return s.pos.y + w.ground_at(s.pos.x, s.pos.z);
}

// Walks the player at the wall from z -2 for a second: it stands held off it.
void press_at_wall(World &w) {
	place(w, P, 0, -2, 0, 1);
	hold(w, P, 0, 1, 0);
	steps(w, 60);
}

Real highest_feet(World &w, int ticks) {
	Real top = feet(w);
	for (int k = 0; k < ticks; ++k) {
		step1(w);
		top = std::max(top, feet(w));
	}
	return top;
}

} // namespace

TEST(Pill, TheWallHoldsAWalkerOffTheStep) {
	World w = pill_world();
	press_at_wall(w);
	EXPECT_NEAR(actor(w, P).pos.z, kWallZ - kHoldM, 0.01);
	EXPECT_NEAR(feet(w), 0, 0.001);
}

TEST(Pill, AStandingJumpAtTheEdgeLandsOnTheTop) {
	World w = pill_world();
	press_at_wall(w);
	press(w, P, CMD_JUMP);
	const Real top = highest_feet(w, 90);
	EXPECT_GT(top, kTop);
	EXPECT_GT(actor(w, P).pos.z, kWallZ) << "it is over the step";
	EXPECT_NEAR(feet(w), kTop, 0.001);
	EXPECT_LE(actor(w, P).pos.y, 0) << "standing on it";
}

TEST(Pill, AShortHopFallsBackAndSlidesDownTheFace) {
	World w = pill_world();
	press_at_wall(w);
	press(w, P, CMD_JUMP);
	step1(w);
	press(w, P, CMD_JUMP_RELEASE);
	const Real top = highest_feet(w, 90);
	EXPECT_LT(top, kTop - Real(0.5)) << "a hop is lower than a held jump";
	EXPECT_NEAR(feet(w), 0, 0.001) << "back on the ground";
	EXPECT_NEAR(actor(w, P).pos.z, kWallZ - kHoldM, 0.01) << "held off the face, never on it";
}

TEST(Pill, AJumpWhoseFeetDoNotClearTheTopNeverLandsOnIt) {
	World w = pill_world();
	press_at_wall(w);
	press(w, P, CMD_JUMP);
	step1(w);
	// Let go at 0.9 m: the cut leaves hop_mps (3 m/s), so the apex is about 1.15 m, under the top. The face holds it
	// off and it falls back down.
	for (int k = 0; k < 60 && feet(w) < Real(0.9); ++k) {
		step1(w);
	}
	press(w, P, CMD_JUMP_RELEASE);
	const Real top = highest_feet(w, 90);
	EXPECT_GT(top, Real(1)) << "a real jump, just not high enough";
	EXPECT_LT(top, kTop);
	EXPECT_LT(actor(w, P).pos.z, kWallZ);
	EXPECT_NEAR(feet(w), 0, 0.001);
}

TEST(Pill, ADoubleJumpGoesHigherThanOne) {
	World one = pill_world();
	place(one, P, 0, -6, 0, 1);
	press(one, P, CMD_JUMP);
	const Real single = highest_feet(one, 90);
	World two = pill_world();
	place(two, P, 0, -6, 0, 1);
	press(two, P, CMD_JUMP);
	steps(two, 20);
	press(two, P, CMD_JUMP);
	const Real twice = highest_feet(two, 120);
	EXPECT_NEAR(single, 8.0 * 8.0 / (2 * 18.0), 0.05) << "v^2 / 2g";
	EXPECT_GT(twice, single + Real(1));
	EXPECT_NEAR(feet(two), 0, 0.001);
	press(two, P, CMD_JUMP); // on the ground again: jumps are back
	EXPECT_GT(highest_feet(two, 30), Real(1));
}

TEST(Pill, AThirdJumpInTheAirDoesNothing) {
	World w = pill_world();
	place(w, P, 0, -6, 0, 1);
	press(w, P, CMD_JUMP);
	steps(w, 20);
	press(w, P, CMD_JUMP);
	steps(w, 20);
	const Real vy = actor(w, P).vel.y;
	press(w, P, CMD_JUMP);
	step1(w);
	EXPECT_LT(actor(w, P).vel.y, vy) << "still falling: no third jump";
}

TEST(Pill, AJumpPressedJustBeforeLandingIsKept) {
	World w = pill_world();
	place(w, P, 0, -6, 0, 1);
	press(w, P, CMD_JUMP);
	step1(w);
	while (actor(w, P).vel.y > 0 || actor(w, P).pos.y > Real(0.3)) {
		step1(w);
	}
	press(w, P, CMD_JUMP); // a few ticks before touching down
	int ground_ticks = 0;
	for (int k = 0; k < 20; ++k) {
		step1(w);
		ground_ticks += actor(w, P).pos.y <= 0 ? 1 : 0;
	}
	EXPECT_LE(ground_ticks, 1) << "it went straight back up";
	EXPECT_GT(feet(w), Real(0.5));
}

TEST(Pill, AJumpJustAfterWalkingOffAnEdgeIsAGroundJump) {
	World w = pill_world();
	place(w, P, 0, 2, 0, -1);
	step1(w);
	ASSERT_NEAR(feet(w), kTop, 0.001);
	hold(w, P, 0, -1, 0); // toward -z: off the edge
	int k = 0;
	while (actor(w, P).pos.y <= 0 && k++ < 120) {
		step1(w);
	}
	ASSERT_GT(actor(w, P).pos.y, 0) << "it walked off";
	steps(w, 2);
	press(w, P, CMD_JUMP);
	step1(w);
	EXPECT_GT(actor(w, P).vel.y, Real(7)) << "the ground jump's speed, within coyote_ticks";
	EXPECT_EQ(w.pill_state().actors[P].jumps_used, 1) << "and the double jump is still there";
}

TEST(Pill, WithoutThePillBlockThePlayerJumpsByItsMove) {
	World w = pill_world(false);
	place(w, P, 0, -6, 0, 1);
	press(w, P, CMD_JUMP);
	steps(w, 6);
	EXPECT_GE(actor(w, P).move, 0) << "the jump move";
}

TEST(Pill, ABadBlockIsRefused) {
	World w = make_world({"player"});
	std::string err;
	json bad = pill();
	bad["jumps"] = 0;
	EXPECT_FALSE(w.load_traversal(json{{"realm", "dungeon"}, {"pill", bad}}.dump(), err));
	EXPECT_NE(err.find("jumps"), std::string::npos) << err;
	bad = pill();
	bad["wings"] = 1;
	EXPECT_FALSE(w.load_traversal(json{{"realm", "dungeon"}, {"pill", bad}}.dump(), err));
}

// Terrain M32: on the ground a pill's attack, skill or dodge command starts the move, as off a pill floor (the
// terrain floors' traversal has a pill block, so before this a class could only walk and jump there); the jump stays
// the pill's, and in the air a move command is dropped as before.
TEST(Pill, OnTheGroundAMoveCommandStartsTheMove) {
	World w = pill_world();
	place(w, P, 0, -6, 0, 1);
	steps(w, 10);
	press(w, P, CMD_LIGHT);
	bool started = false;
	for (int k = 0; k < 6 && !started; ++k) {
		step1(w);
		started = actor(w, P).move >= 0;
	}
	EXPECT_TRUE(started) << "the light attack starts on a pill floor";
	steps(w, 240);
	ASSERT_LT(actor(w, P).move, 0);
	press(w, P, CMD_JUMP);
	step1(w);
	EXPECT_LT(actor(w, P).move, 0) << "the jump is the pill's, not a jump move";
	EXPECT_GT(actor(w, P).vel.y, 0);
	steps(w, 4);
	press(w, P, CMD_LIGHT);
	steps(w, 3);
	EXPECT_LT(actor(w, P).move, 0) << "in the air the pill drops a move command";
}

// Terrain M32: the spell keys and another class's light (the archer's bow) start their moves on a pill floor too.
// The spells are the wizard's since the sword player's clean slate (#2062).
TEST(Pill, SpellsAndTheBowStartOnAPillFloor) {
	for (const auto &[kind, cmd] : std::vector<std::pair<std::string, int>>{{"wizard", CMD_SPELL_1}, {"z_archer", CMD_LIGHT}}) {
		World w = make_world({kind});
		std::string err;
		ASSERT_TRUE(w.load_arena(level().dump(), err)) << err;
		json config = {{"realm", "dungeon"}, {"pill", pill()},
				{"storeys", {{"pitch_m", 100}, {"count", 2}, {"fall_step_m", 0.25}, {"climb_step_m", 0.25}, {"zones", json::array()}}}};
		ASSERT_TRUE(w.load_traversal(config.dump(), err)) << err;
		place(w, P, 0, -6, 0, 1);
		steps(w, 10);
		press(w, P, cmd);
		bool started = false;
		for (int k = 0; k < 6 && !started; ++k) {
			step1(w);
			started = actor(w, P).move >= 0;
		}
		EXPECT_TRUE(started) << kind << " command " << cmd;
	}
}
