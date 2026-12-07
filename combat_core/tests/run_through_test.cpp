// Run Through (#1796, raid.h's RunThroughDef, World::run_through): an extraction under raid.json's time floor, or
// with under its XP floor earned while a floor counts XP, brings every home item unmarked; at or over both keeps the
// marks. The three replays are raid_xp.json's run with tuned floors; raid.json's block is checked as it loads.
#include "script_checks.h"
#include "test_util.h"

#include <string>

using namespace combat;
using namespace combat::test;

namespace {

// Player 0's home items: how many there are, and how many of them are found in raid.
std::pair<int, int> home_marks(const World &w) {
	ItemRef home[kHeldSlots];
	EXPECT_TRUE(w.raid_result(0, home));
	int items = 0;
	int marked = 0;
	for (const ItemRef &r : home) {
		items += r.def >= 0 ? 1 : 0;
		marked += r.def >= 0 && (r.flags & ITEM_FOUND_IN_RAID) != 0 ? 1 : 0;
	}
	return {items, marked};
}

std::string raid_json_with(const std::string &patch_key, const json &value) {
	json raid = json::parse(read_text(poses_path("raid.json")));
	raid["run_through"][patch_key] = value;
	return raid.dump();
}

} // namespace

// Under the time floor every item comes home unmarked; the empty slots and the out-of-range ones have no run-through.
SCRIPT_CHECK(RunThrough, UnderTheTimeFloorEveryItemComesHomeUnmarked, "raid_run_through_time.json") {
	r.run_to_end();
	const World &w = r.w;
	ASSERT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.run_through(0), RUN_THROUGH_TIME);
	const auto [items, marked] = home_marks(w);
	EXPECT_EQ(items, 2) << "the charter_sword and the foundry_blade";
	EXPECT_EQ(marked, 0);
	EXPECT_NE(w.raid_state().players[0].bag[1].flags & ITEM_FOUND_IN_RAID, 0) << "the raid's own state keeps the mark";
	EXPECT_EQ(w.run_through(1), RUN_THROUGH_NONE) << "an empty slot";
	EXPECT_EQ(w.run_through(-1), RUN_THROUGH_NONE);
	EXPECT_EQ(w.run_through(kMaxPlayers), RUN_THROUGH_NONE);
}

SCRIPT_CHECK(RunThrough, UnderTheXpFloorEveryItemComesHomeUnmarked, "raid_run_through_xp.json") {
	r.run_to_end();
	const World &w = r.w;
	EXPECT_EQ(w.xp_result(0).earned, 42);
	EXPECT_EQ(w.run_through(0), RUN_THROUGH_XP);
	EXPECT_EQ(home_marks(w).second, 0);
}

SCRIPT_CHECK(RunThrough, AtBothFloorsTheMarksStay, "raid_run_through_kept.json") {
	r.run_to_end();
	const World &w = r.w;
	EXPECT_EQ(w.run_through(0), RUN_THROUGH_NONE);
	EXPECT_EQ(home_marks(w).second, 2) << "the charter_sword and the foundry_blade, found in raid";
	EXPECT_EQ(run_through_name(RUN_THROUGH_TIME), std::string("time"));
	EXPECT_EQ(run_through_name(RUN_THROUGH_XP), std::string("xp"));
	EXPECT_EQ(run_through_name(RUN_THROUGH_NONE), std::string(""));
}

TEST(RunThrough, RaidJsonsBlockIsChecked) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_EQ(w.raid_data().rules.run_through.min_ticks, 360 * 60) << "poses/raid.json: 6 minutes";
	EXPECT_EQ(w.raid_data().rules.run_through.min_xp, 40);
	EXPECT_FALSE(w.load_raid(raid_json_with("min_raid_s", -1), err));
	EXPECT_FALSE(w.load_raid(raid_json_with("min_raid_xp", 1.5), err));
	EXPECT_FALSE(w.load_raid(raid_json_with("max", 3), err)) << err;
	json raid = json::parse(read_text(poses_path("raid.json")));
	raid.erase("run_through");
	EXPECT_FALSE(w.load_raid(raid.dump(), err));
	EXPECT_NE(err.find("run_through"), std::string::npos) << err;
}
