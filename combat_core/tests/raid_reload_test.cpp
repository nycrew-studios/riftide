#include "test_util.h"

using namespace combat;
using namespace combat::test;

TEST(RaidReload, FailureKeepsSourcesOverridesAndTuning) {
	World w = make_world();
	std::string err;
	const std::string items = read_text(poses_path("items.json"));
	const std::string rules = read_text(poses_path("raid.json"));
	const std::string override = R"({"raid":{"seam":{"channel_ticks":60}}})";
	ASSERT_TRUE(w.reload_raid(items, rules, override, err)) << err;
	const uint64_t state = w.raid_checksum();
	for (int invalid = 0; invalid < 3; ++invalid) {
		EXPECT_FALSE(w.reload_raid(invalid == 0 ? "{" : items, invalid == 1 ? "{" : rules,
				invalid == 2 ? "{" : "", err));
		EXPECT_EQ(w.raid_data().items_text, items);
		EXPECT_EQ(w.raid_data().raid_text, rules);
		EXPECT_EQ(w.raid_data().overrides_text, override);
		EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 60);
		EXPECT_EQ(w.raid_checksum(), state);
	}
}

TEST(RaidReload, SuccessReplacesAllInputsTogether) {
	World w = make_world();
	std::string err;
	json items = json::parse(read_text(poses_path("items.json")));
	json rules = json::parse(read_text(poses_path("raid.json")));
	items["items"][1]["value"] = 123;
	rules["timer_ticks"] = 600;
	ASSERT_TRUE(w.reload_raid(items.dump(), rules.dump(), R"({"raid":{"seam":{"channel_ticks":60}}})", err)) << err;
	EXPECT_EQ(w.raid_data().items.items[1].value, 123);
	EXPECT_EQ(w.raid_data().rules.timer_ticks, 600);
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 60);
	ASSERT_TRUE(w.reload_raid(items.dump(), rules.dump(), "", err)) << err;
	EXPECT_FALSE(w.raid_data().tuned);
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, rules["seam"]["channel_ticks"].get<int>());
}
