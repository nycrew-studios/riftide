// Sight (#1068, sight.cpp): World::line_clear, the read-only query behind the camera's blocked-shot mark. A ball's
// line is blocked by rock that blocks hits and by ground (a raised storey) across it, clear in the open, stops
// where a bolt flying the same line stops, and changes no state.
#include "repo_dir.h"
#include "test_util.h"

namespace {

using namespace combat;
using namespace combat::test;

// One pillar that blocks hits, radius 1, 6 m ahead of the origin (-Z).
json pillar_level() {
	return json{{"schema", 1}, {"gravity_mps2", 9.81}, {"walls", json::array()},
			{"pillars", json::array({json{{"x", 0}, {"z", -6}, {"radius", 1.0}, {"blocks_hits", true}}})}};
}

World pillar_world(const std::vector<std::string> &kinds = {"player"}) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(pillar_level().dump(), err)) << err;
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

constexpr Real kChest = Real(1.2);
constexpr Real kBall = Real(0.3);

} // namespace

TEST(Sight, ARockStopsTheLineWhereItsBallTouches) {
	const World w = pillar_world();
	Vec3 at{};
	EXPECT_FALSE(w.line_clear(0, kChest, 0, 0, kChest, -12, kBall, at));
	EXPECT_NEAR(at.z, -6 + 1 + kBall, 1e-4) << "the ball's centre stops its radius off the pillar's face";
	EXPECT_NEAR(at.x, 0, 1e-5);
	EXPECT_NEAR(at.y, kChest, 1e-5);
	Vec3 thin{};
	EXPECT_FALSE(w.line_clear(0, kChest, 0, 0, kChest, -12, 0, thin));
	EXPECT_NEAR(thin.z, -5, 1e-4) << "a line with no radius stops on the face";
}

TEST(Sight, TheOpenIsClear) {
	const World w = pillar_world();
	Vec3 at{9, 9, 9};
	EXPECT_TRUE(w.line_clear(3, kChest, 0, 3, kChest, -12, kBall, at)) << "past the pillar's side";
	EXPECT_TRUE(w.line_clear(0, kChest, 0, 0, kChest, -4, kBall, at)) << "short of the pillar";
	EXPECT_FLOAT_EQ(at.x, 9) << "a clear line leaves `blocked` alone";
	const World court = make_world({"player"});
	EXPECT_TRUE(court.line_clear(0, kChest, 0, 0, kChest, -12, kBall, at)) << "the court's pillars block no hits";
}

TEST(Sight, ARaisedStoreyStopsTheLine) {
	World w = make_world({"player"});
	std::string err;
	ASSERT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/storeys.json"), err)) << err;
	Vec3 at{};
	// The upper storey: its drop's foot at y 0 (z -30 to -20), its flat at y 5 from z -20.
	EXPECT_FALSE(w.line_clear(100, kChest, -28, 100, kChest, -12, kBall, at));
	EXPECT_NEAR(at.z, -20, 0.3) << "stopped at the flat's edge, within a ground step";
	EXPECT_NEAR(at.y, kChest, 1e-5);
	// The lower storey: the block 3 m high from z 10, seen from its flat at y 0; over its top is clear.
	EXPECT_FALSE(w.line_clear(0, kChest, 2, 0, kChest, 13, kBall, at));
	EXPECT_NEAR(at.z, 10, 0.3);
	EXPECT_TRUE(w.line_clear(0, 4, 2, 0, 4, 13, kBall, at));
	EXPECT_FALSE(w.line_clear(0, kChest, 2, 0, -1, 9, kBall, at)) << "into the ground";
	EXPECT_LT(at.z, 9);
}

TEST(Sight, ABoltStopsWhereTheLineIsBlocked) {
	World w = pillar_world({"wizard"});
	const ProjectileDef &pd = move_def(w, "ember_bolt").projectiles[0]; // the wizard's SPELL_1 (actors.json; the sword player has no spells since #2062)
	place(w, P, 0, 0, 0, -1);
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, 0, 0, 0));
	press(w, P, CMD_SPELL_1);
	const Event *end = nullptr;
	std::vector<Event> all;
	for (int i = 0; i < 300 && end == nullptr; ++i) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
		end = first(all, EV_PROJECTILE_END);
	}
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, PROJ_END_ROCK);
	const Real scale = w.data().kinds[actor(w, P).kind].scale;
	const Real y = pd.from_height_m * scale;
	Vec3 at{};
	EXPECT_FALSE(w.line_clear(0, y, -pd.from_forward_m * scale, 0, y, -12, pd.radius, at));
	EXPECT_NEAR(end->z, at.z, 1e-3) << "the bolt ends where the line is blocked";
	EXPECT_NEAR(end->x, at.x, 1e-3);
}

TEST(Sight, TheQueryMovesNoChecksum) {
	World w = pillar_world({"player", "dummy"});
	steps(w, 5);
	const uint64_t before = w.checksum();
	const uint64_t tick = w.tick();
	Vec3 at{};
	for (int i = 0; i < 50; ++i) {
		w.line_clear(Real(i) * Real(0.1), kChest, 0, 0, kChest, -12, kBall, at);
	}
	EXPECT_EQ(w.checksum(), before);
	EXPECT_EQ(w.tick(), tick);
	World twin = pillar_world({"player", "dummy"});
	steps(twin, 5);
	steps(w, 30);
	steps(twin, 30);
	EXPECT_EQ(w.checksum(), twin.checksum()) << "a world that was asked runs on as one that was not";
}
