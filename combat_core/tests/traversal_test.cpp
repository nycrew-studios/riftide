#include "test_util.h"
using namespace combat;
using namespace combat::test;
namespace {
const char *markers = R"({"realm":"dungeon","checkpoints":[{"id":"midpoint","x":0,"z":0,"radius":2.5}]})";
}
TEST(Traversal, CheckpointActivationDoesNotHealAndEmitsOnce) {
	World w = make_world({"player"});
	place(w, P, 0, 0);
	set_hp(w, P, 333);
	std::string err;
	ASSERT_TRUE(w.load_traversal(markers, err)) << err;
	ASSERT_TRUE(w.step());
	EXPECT_EQ(w.traversal_state().actors[P].checkpoint, 0);
	EXPECT_EQ(w.state().actors[P].hp, 333);
	bool activated = false;
	for (const auto &e : w.drain_events()) {
		activated = activated || e.type == EV_CHECKPOINT;
	}
	EXPECT_TRUE(activated);
	ASSERT_TRUE(w.step());
	for (const auto &e : w.drain_events()) {
		EXPECT_NE(e.type, EV_CHECKPOINT);
	}
}
TEST(Traversal, RetiredFieldAndMountConfigsAreRejectedAtomically) {
	World w = make_world({"player"});
	std::string err;
	ASSERT_TRUE(w.load_traversal(markers, err));
	for (const auto *bad : {R"({"realm":"field"})", R"({"realm":"dungeon","mount_speed_mps":9})", R"({"realm":"town"})", R"({"realm":"dungeon","no_mount":[]})", R"({"realm":"dungeon","checkpoints":[{"id":"x","x":0,"z":0,"radius":0}]})"}) {
		EXPECT_FALSE(w.load_traversal(bad, err));
		EXPECT_EQ(w.traversal_data().checkpoints.size(), 1u);
	}
}
TEST(Traversal, SnapshotRestoresAndRejectsInvalidMarkerIndices) {
	World w = make_world({"player"});
	place(w, P, 0, 0);
	std::string err;
	ASSERT_TRUE(w.load_traversal(markers, err));
	const auto before = w.traversal_state();
	ASSERT_TRUE(w.step());
	const auto hash = w.traversal_checksum();
	const auto saved = w.traversal_state();
	ASSERT_TRUE(w.traversal_restore(before));
	EXPECT_NE(w.traversal_checksum(), hash);
	ASSERT_TRUE(w.traversal_restore(saved));
	EXPECT_EQ(w.traversal_checksum(), hash);
	auto bad = saved;
	bad.actors[P].checkpoint = 1;
	EXPECT_FALSE(w.traversal_restore(bad));
	EXPECT_EQ(w.traversal_checksum(), hash);
}
TEST(Traversal, LoadingANewLevelClearsCheckpointState) {
	World w = make_world({"player"});
	place(w, P, 0, 0);
	std::string err;
	ASSERT_TRUE(w.load_traversal(markers, err));
	ASSERT_TRUE(w.step());
	ASSERT_TRUE(w.load_arena(read_text(poses_path("arena.json")), err));
	EXPECT_TRUE(w.traversal_data().realm.empty());
	EXPECT_EQ(w.traversal_state().actors[P].checkpoint, -1);
}
