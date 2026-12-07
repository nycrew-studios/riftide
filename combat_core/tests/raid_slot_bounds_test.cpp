#include "test_util.h"

using namespace combat;
using namespace combat::test;

TEST(RaidActions, TakeUsesContainerCapacity) {
	World w = make_world();
	for (int place : {PLACE_CHEST, PLACE_PILE}) {
		RaidAction a;
		a.op = RAID_TAKE;
		a.place = place;
		a.slot = kMaxContainerSlots - 1;
		EXPECT_TRUE(w.push_raid_action(1, P, a));
		a.slot = 11;
		EXPECT_TRUE(w.push_raid_action(1, P, a)) << "bell relic in the all-items chest";
		a.slot = kMaxContainerSlots;
		EXPECT_FALSE(w.push_raid_action(1, P, a));
	}
	RaidAction bag;
	bag.op = RAID_EQUIP;
	bag.place = PLACE_BAG;
	bag.slot = kMaxBagSlots;
	EXPECT_FALSE(w.push_raid_action(1, P, bag)) << "bag operations retain their smaller bound";
}

TEST(RaidScript, ContainerSlotBoundaryMatchesCore) {
	for (const char *place : {"chest:0", "pile:0"}) {
		for (int slot : {-1, 9, 10, 11, kMaxContainerSlots - 1, kMaxContainerSlots}) {
			json input = {{"inputs", json::array()}, {"raid", json::array({json{{"tick", 1}, {"actor", 0}, {"op", "take"}, {"from", place}, {"slot", slot}}})}};
			Script s;
			std::string err;
			EXPECT_EQ(parse_script(input.dump(), s, err), slot < kMaxContainerSlots) << input << err;
		}
	}
}
