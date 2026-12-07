#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {
json level() {
	return {{"schema", 1}, {"gravity_mps2", 9.81}, {"ground_mesh", {{"cell_m", 2}, {"vertices", {{-10, 0, -10}, {10, 2, -10}, {10, 4, 10}, {-10, 2, 10}}}, {"triangles", {{0, 1, 2}, {0, 2, 3}}}}}};
}
} //namespace

TEST(GroundMesh, IndexedSurfaceMatchesBarycentricHeightsAndEdges) {
	World w = make_world({"player"});
	std::string error;
	ASSERT_TRUE(w.load_arena(level().dump(), error)) << error;
	for (int x = -10; x <= 10; ++x) {
		for (int z = -10; z <= 10; ++z) {
			EXPECT_NEAR(w.ground_at(x, z), 2 + 0.1 * x + 0.1 * z, 0.00001);
		}
	}
	EXPECT_FLOAT_EQ(w.ground_at(11, 0), 0);
	EXPECT_FLOAT_EQ(w.ground_at(-11, 0), 0);
}

TEST(GroundMesh, MalformedLoadIsAtomicAndKeepsThePreviousSurface) {
	World w = make_world({"player"});
	std::string error;
	const auto valid = level();
	ASSERT_TRUE(w.load_arena(valid.dump(), error));
	for (int variant = 0; variant < 5; ++variant) {
		auto bad = valid;
		auto &mesh = bad["ground_mesh"];
		if (variant == 0) {
			mesh["triangles"][0][0] = 999;
		}
		if (variant == 1) {
			mesh["vertices"][0][1] = 1e100;
		}
		if (variant == 2) {
			mesh["triangles"][0] = {0, 0, 1};
		}
		if (variant == 3) {
			mesh["cell_m"] = 0;
		}
		if (variant == 4) {
			mesh["cell_m"] = 1e-20;
		}
		EXPECT_FALSE(w.load_arena(bad.dump(), error)) << variant;
		EXPECT_FLOAT_EQ(w.ground_at(0, 0), 2);
	}
}

TEST(GroundMesh, WalkingUsesTheSameSurfaceWithoutChangingRelativeActorHeight) {
	World w = make_world({"player"});
	std::string error;
	ASSERT_TRUE(w.load_arena(level().dump(), error));
	place(w, P, 0, 0);
	ASSERT_TRUE(w.set_move_input(P, 1, 1, 0, 0));
	steps(w, 60);
	const auto &actor = w.state().actors[P];
	EXPECT_GT(actor.pos.x, 2);
	EXPECT_FLOAT_EQ(actor.pos.y, 0);
	EXPECT_NEAR(w.ground_at(actor.pos.x, actor.pos.z), 2 + 0.1 * actor.pos.x + 0.1 * actor.pos.z, 0.00001);
}

// Terrain milestone 27 (docs/research/terrain-m27.md): two terrain rooms joined on one floor carry both rooms' ground
// (about 180,000 vertices and 240,000 triangles), past the old caps of 100,000 and 200,000; the new caps (400,000 and
// 600,000) still refuse a larger mesh.
TEST(GroundMesh, TwoJoinedRoomsFitAndTheCapsStillRefuseMore) {
	World w = make_world({"player"});
	std::string error;
	const int n = 330; // 331 x 331 = 109,561 vertices and 217,800 triangles, a 0.25 m grid
	json vertices = json::array(), triangles = json::array();
	for (int j = 0; j <= n; ++j) {
		for (int i = 0; i <= n; ++i) {
			vertices.push_back({-41.25 + 0.25 * i, 0.01 * i, -41.25 + 0.25 * j});
		}
	}
	for (int j = 0; j < n; ++j) {
		for (int i = 0; i < n; ++i) {
			const int a = j * (n + 1) + i;
			triangles.push_back({a, a + 1, a + n + 2});
			triangles.push_back({a, a + n + 2, a + n + 1});
		}
	}
	json big = level();
	big["ground_mesh"] = {{"cell_m", 1}, {"vertices", vertices}, {"triangles", triangles}};
	ASSERT_TRUE(w.load_arena(big.dump(), error)) << error;
	EXPECT_NEAR(w.ground_at(0.1, 3.0), 0.01 * (0.1 + 41.25) / 0.25, 0.0001);
	json over = level();
	over["ground_mesh"]["vertices"] = json::array();
	for (int k = 0; k < 400001; ++k) {
		over["ground_mesh"]["vertices"].push_back({k % 7, 0, k % 11});
	}
	EXPECT_FALSE(w.load_arena(over.dump(), error));
	EXPECT_NEAR(w.ground_at(0.1, 3.0), 0.01 * (0.1 + 41.25) / 0.25, 0.0001);
}
