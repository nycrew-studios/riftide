// A participant record outlives its actor in a raid (#655).
#include "repo_dir.h"
#include "test_util.h"

#include <cstring>

using namespace combat;
using namespace combat::test;

namespace {

World slots_world(bool raid = true) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	if (raid) {
		EXPECT_TRUE(w.load_arena(R"({"schema":1,"gravity_mps2":9.81,"raid":{"preset":"test",
			"seams":[{"x":0,"z":0},{"x":20,"z":0},{"x":-20,"z":0}]}})",
				err))
				<< err;
	}
	return w;
}

} // namespace

TEST(RaidSlots, CompletedResultsSurviveActorReuse) {
	for (int outcome : {RAID_EXTRACTED, RAID_DIED, RAID_TIMED_OUT}) {
		SCOPED_TRACE(outcome);
		World w = slots_world();
		ASSERT_EQ(w.spawn("player"), 0);
		RaidState rs = w.raid_snapshot();
		rs.players[0].outcome = outcome;
		rs.players[0].outcome_tick = 42;
		rs.players[0].bag[0] = ItemRef{8, ITEM_FOUND_IN_RAID, -1, 0};
		rs.players[0].held[0] = ItemRef{1, 0, 0, 0};
		w.raid_restore(rs);
		ASSERT_TRUE(w.despawn(0));
		const RaidPlayerState saved = w.raid_state().players[0];
		ASSERT_EQ(w.spawn("player"), 0) << "the combat actor slot is still reusable";
		EXPECT_EQ(w.state().actors[0].player_slot, 1);
		EXPECT_EQ(w.raid_state().players[1].outcome, RAID_RUNNING);
		EXPECT_EQ(std::memcmp(&saved, &w.raid_state().players[0], sizeof(saved)), 0)
				<< "result, items, owners and body association survive";
	}
}

TEST(RaidSlots, CompletedRecordsCannotBeOverwrittenWhenFull) {
	World w = slots_world();
	for (int p = 0; p < kMaxPlayers; ++p) {
		ASSERT_EQ(w.spawn("player"), 0);
		ASSERT_EQ(w.state().actors[0].player_slot, p);
		RaidState rs = w.raid_snapshot();
		rs.players[p].outcome = RAID_EXTRACTED;
		rs.players[p].bag[0] = ItemRef{8, ITEM_FOUND_IN_RAID, -1, 0};
		w.raid_restore(rs);
		ASSERT_TRUE(w.despawn(0));
	}
	const uint64_t saved = w.raid_checksum();
	EXPECT_EQ(w.spawn("player"), -1);
	EXPECT_EQ(w.raid_checksum(), saved);
}

TEST(RaidSlots, NonRaidPlayerSlotsStillReuse) {
	World w = slots_world(false);
	ASSERT_EQ(w.spawn("player"), 0);
	RaidState rs = w.raid_snapshot();
	rs.players[0].outcome = RAID_EXTRACTED;
	w.raid_restore(rs);
	ASSERT_TRUE(w.despawn(0));
	ASSERT_EQ(w.spawn("player"), 0);
	EXPECT_EQ(w.state().actors[0].player_slot, 0);
}
