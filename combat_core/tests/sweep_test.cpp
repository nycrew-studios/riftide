// Fast moves against thin rock (#224): a move longer than the level's sweep
// step is replayed in sub-steps, so it stops on the near side of a wall or
// pillar; a move whose path comes near no rock is not touched.
#include "test_util.h"

#include "combat/data.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kWallX = Real(1.2);
constexpr Real kThin = Real(0.15); // a 0.3 m wall: 0.15 m either side of its line
constexpr Real kKnockMps = Real(90); // 1.5 m a tick at 60 Hz

json level(json walls, json pillars = json::array()) {
	return json{{"schema", 1}, {"gravity_mps2", 9.81}, {"walls", std::move(walls)}, {"pillars", std::move(pillars)}};
}

json thin_wall(Real x) {
	return json::array({json{{"points", {{x, -5}, {x, 5}}}, {"closed", false}, {"radius", kThin}, {"blocks_hits", true}}});
}

World level_world(const json &lvl) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(lvl.dump(), err)) << err;
	EXPECT_GE(w.spawn("player"), 0) << w.last_error();
	EXPECT_GE(w.spawn("dummy"), 0) << w.last_error();
	place(w, P, -8, 8);
	place(w, D, 0, 0);
	return w;
}

// Knocks the dummy down, then, once it flies, puts it back at the origin and
// sends it head-on at the rock: kKnockMps along +X.
void knock_toward_rock(World &w) {
	force(w, D, "knockdown");
	for (int k = 0; k < 30 && !(actor(w, D).react_phase == RP_KD_AIR && actor(w, D).freeze == 0); ++k) {
		steps(w, 1);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_KD_AIR);
	ASSERT_EQ(actor(w, D).freeze, 0);
	State s = w.snapshot();
	s.actors[D].pos.x = 0;
	s.actors[D].pos.z = 0;
	s.actors[D].vel.x = kKnockMps;
	s.actors[D].vel.z = 0;
	w.restore(s);
}

// Steps through the flight and the landing; the dummy never gets past `limit`
// and ends against it.
void expect_stops_at(World &w, Real limit) {
	for (int k = 0; k < 60; ++k) {
		steps(w, 1);
		ASSERT_LE(actor(w, D).pos.x, limit + Real(1e-4)) << "passed the rock on tick " << k;
	}
	EXPECT_NEAR(actor(w, D).pos.x, limit, Real(1e-4));
}

} // namespace

TEST(Sweep, AKnockbackAtOnePointFiveMetresATickStopsOnTheNearSideOfAThinWall) {
	World w = level_world(level(thin_wall(kWallX)));
	knock_toward_rock(w);
	expect_stops_at(w, kWallX - kThin - kind_of(w, D).push_radius);
}

TEST(Sweep, AKnockbackAtOnePointFiveMetresATickStopsOnTheNearSideOfAThinPillar) {
	World w = level_world(level(json::array(), json::array({json{{"x", kWallX}, {"z", 0}, {"radius", kThin}}})));
	knock_toward_rock(w);
	expect_stops_at(w, kWallX - kThin - kind_of(w, D).push_radius);
}

// Far from rock a fast move takes today's single step, bit for bit.
TEST(Sweep, AFastMoveThatComesNearNoRockIsNotSubStepped) {
	World w = level_world(level(thin_wall(50)));
	knock_toward_rock(w);
	const Vec3 from = actor(w, D).pos;
	const Real vx = actor(w, D).vel.x;
	steps(w, 1);
	ASSERT_EQ(actor(w, D).react_phase, RP_KD_AIR);
	EXPECT_EQ(actor(w, D).pos.x, from.x + vx * kDt);
	EXPECT_EQ(actor(w, D).pos.z, from.z);
}
