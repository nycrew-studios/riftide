// SPEC-0003 AC-2/3/5. Check the gate and the state used during prediction and rollback.
#include "test_util.h"

namespace combat::test {
namespace {

class HealingStone : public ::testing::Test {
protected:
	World w;
	std::string err;
	int stone = -1;

	void SetUp() override {
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_down.json"), err)) << err;
		stone = w.raid_data().items.find("healing_stone");
		ASSERT_GE(stone, 0);
		ASSERT_EQ(w.raid_data().rules.down.stranger_revive_item, stone);
	}

	void start_rescue(int team, bool carry) {
		ASSERT_EQ(w.spawn("player", 1), P);
		ASSERT_EQ(w.spawn("player", team), D);
		const int rival = w.spawn("player", 2);
		ASSERT_GE(rival, 0);
		place(w, D, 8, 0);
		place(w, P, 0, 0);
		place(w, rival, 0, Real(-1.5), 0, 1);
		set_hp(w, P, 1);
		press(w, rival, CMD_LIGHT);
		steps(w, 75);
		ASSERT_TRUE(w.is_down(P));
		place(w, rival, -20, 0);
		place(w, P, 0, 0);
		place(w, D, Real(1.5), 0);
		if (carry) {
			auto raid = w.raid_snapshot();
			raid.players[D].bag[1].def = static_cast<int16_t>(stone);
			w.raid_restore(raid);
		}
		RaidAction action;
		action.op = RAID_REVIVE;
		action.index = P;
		ASSERT_TRUE(w.push_raid_action(w.tick() + 1, D, action));
	}
};

TEST_F(HealingStone, InvalidGateLeavesThePreviousRulesIntact) {
	json raid = json::parse(w.raid_data().raid_text);
	for (const char *id : {"missing_item", "healing_potion"}) {
		raid["down"]["stranger_revive_item"] = id;
		EXPECT_FALSE(w.load_raid(raid.dump(), err));
		EXPECT_NE(err.find("stranger_revive_item"), std::string::npos) << err;
		EXPECT_EQ(w.raid_data().rules.down.stranger_revive_item, stone);
	}
}

TEST_F(HealingStone, NullPresetGateAllowsAnUnassistedStrangerRevive) {
	json raid = json::parse(w.raid_data().raid_text);
	raid["presets"]["test"]["down"]["stranger_revive_item"] = nullptr;
	ASSERT_TRUE(w.load_raid(raid.dump(), err)) << err;
	ASSERT_EQ(w.raid_data().rules.down.stranger_revive_item, -1);
	ASSERT_NO_FATAL_FAILURE(start_rescue(3, false));
	const auto events = step1(w);
	const auto *start = first(events, EV_REVIVE, D);
	ASSERT_NE(start, nullptr);
	EXPECT_EQ(start->value, 300);
	EXPECT_EQ(start->value2, 0);
	EXPECT_EQ(count(steps(w, 299), EV_REVIVED, P), 1);
}

TEST_F(HealingStone, RestoringAChannelRestoresItsDurationAndConsumption) {
	ASSERT_NO_FATAL_FAILURE(start_rescue(1, true));
	const auto events = steps(w, 90);
	const auto *start = first(events, EV_REVIVE, D);
	ASSERT_NE(start, nullptr);
	ASSERT_EQ(start->value, 180);
	ASSERT_EQ(start->value2, 1);
	const auto saved = w.down_snapshot();
	const auto hash = w.raid_checksum();
	auto ordinary = saved;
	ordinary.stone_ticks[D] = 0;
	w.down_restore(ordinary);
	EXPECT_NE(w.raid_checksum(), hash);
	EXPECT_EQ(w.revive_duration_ticks(D), 300);
	w.down_restore(saved);
	EXPECT_EQ(w.raid_checksum(), hash);
	ASSERT_EQ(w.revive_duration_ticks(D), 180);
	steps(w, 89);
	ASSERT_TRUE(w.is_down(P));
	ASSERT_TRUE(carries_revive_item(w.raid_state().players[D], stone));
	EXPECT_EQ(count(step1(w), EV_REVIVED, P), 1);
	EXPECT_FALSE(carries_revive_item(w.raid_state().players[D], stone));
	EXPECT_EQ(w.revive_duration_ticks(D), 0);
	EXPECT_EQ(w.down_state().stone_ticks[D], 0);
}

} // namespace
} // namespace combat::test
