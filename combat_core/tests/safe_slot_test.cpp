// #1999, the safe slot (raid.h kSafeBagSlot): a take and an unequip never fill bag 0; a split into it takes only a
// valuable or a key (a potion is refused); a death leaves a valuable there (not in the body's held record) and raid_result gives it home
// with its own mark, while another kind in bag 0 goes with the rest. The replay is game/tests/scripts/raid_safe_slot.json.
#include "repo_dir.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// A raid level: the player at (0, 0), the test chest (all_items) 1.5 m east.
json safe_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -20}}, json{{"x", 20}, {"z", 0}}, json{{"x", -20}, {"z", 0}}})},
							{"chests", json::array({json{{"x", 1.5}, {"z", 0}, {"table", "all_items"}}})}}},
	};
}

int def_of(const World &w, const char *id) {
	return w.raid_data().items.find(id);
}

struct Safe {
	World w;
	explicit Safe(const std::vector<const char *> &bag, const char *worn_weapon = nullptr, int stack = 1) {
		std::string err;
		EXPECT_TRUE(load_real_poses(w, err)) << err;
		EXPECT_TRUE(w.load_arena(safe_level().dump(), err)) << err;
		Loadout lo;
		for (size_t b = 0; b < bag.size(); ++b) {
			lo.bag[b] = bag[b] != nullptr ? def_of(w, bag[b]) : -1;
			lo.bag_count[b] = bag[b] != nullptr ? stack : 0;
		}
		if (worn_weapon != nullptr) {
			lo.worn[WORN_WEAPON] = def_of(w, worn_weapon);
		}
		EXPECT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
		steps(w, 1);
		w.drain_events();
	}
	// One tick with `a` pushed for P: its EV_ITEM or EV_ITEM_REFUSED.
	Event act(const RaidAction &a) {
		EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, a));
		for (const Event &e : steps(w, 1)) {
			if (e.type == EV_ITEM || e.type == EV_ITEM_REFUSED) {
				return e;
			}
		}
		ADD_FAILURE() << "no item event";
		return Event{};
	}
	const RaidPlayerState &me() const { return w.raid_state().players[0]; }
};

RaidAction op(int what, int place, int index, int slot = -1, int count = 0) {
	RaidAction a;
	a.op = what;
	a.place = place;
	a.index = index;
	a.slot = slot;
	a.count = count;
	return a;
}

} // namespace

TEST(SafeSlot, AnUnequipNeverFillsIt) {
	Safe s({}, "arming_sword");
	const Event e = s.act(op(RAID_UNEQUIP, PLACE_WORN, WORN_WEAPON));
	EXPECT_EQ(e.type, EV_ITEM);
	EXPECT_LT(s.me().bag[kSafeBagSlot].def, 0) << "the safe slot stays empty";
	EXPECT_EQ(s.me().bag[1].def, def_of(s.w, "arming_sword"));
}

TEST(SafeSlot, ASplitNeverPutsAPotionInIt) {
	Safe s({nullptr, "healing_potion"}, nullptr, 3); // a stack of 3 in bag 1 (no valuable stacks today)
	ASSERT_EQ(item_count(s.me().bag[1]), 3);
	const Event potion = s.act(op(RAID_SPLIT, PLACE_BAG, 1, kSafeBagSlot, 1));
	EXPECT_EQ(potion.type, EV_ITEM_REFUSED);
	EXPECT_EQ(potion.detail, REFUSE_SAFE_SLOT) << item_refusal_name(potion.detail);
	const Event auto_split = s.act(op(RAID_SPLIT, PLACE_BAG, 1, -1, 1));
	EXPECT_EQ(auto_split.type, EV_ITEM);
	EXPECT_LT(s.me().bag[kSafeBagSlot].def, 0) << "a split with no target skips the safe slot";
}

TEST(SafeSlot, ADeathKeepsAValuableThereAndGivesItHome) {
	Safe s({"gilded_seal", "arming_sword"});
	ASSERT_TRUE(s.w.despawn(P));
	steps(s.w, 1);
	const RaidPlayerState &p = s.me();
	EXPECT_EQ(p.outcome, RAID_DIED);
	EXPECT_EQ(p.bag[kSafeBagSlot].def, def_of(s.w, "gilded_seal"));
	EXPECT_LT(p.held[kWornSlots + kSafeBagSlot].def, 0) << "the body does not hold it";
	EXPECT_EQ(p.held[kWornSlots + 1].def, def_of(s.w, "arming_sword"));
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(s.w.raid_result(0, home));
	EXPECT_EQ(home[kWornSlots + kSafeBagSlot].def, def_of(s.w, "gilded_seal"));
	EXPECT_EQ(home[kWornSlots + kSafeBagSlot].flags & ITEM_FOUND_IN_RAID, 0) << "its own mark: brought in";
	EXPECT_LT(home[kWornSlots + 1].def, 0) << "the sword stays on the body";
}

TEST(SafeSlot, AnotherKindInBagZeroGoesWithTheRest) {
	Safe s({"healing_potion"});
	ASSERT_TRUE(s.w.despawn(P));
	steps(s.w, 1);
	EXPECT_LT(s.me().bag[kSafeBagSlot].def, 0);
	EXPECT_EQ(s.me().held[kWornSlots + kSafeBagSlot].def, def_of(s.w, "healing_potion"));
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(s.w.raid_result(0, home));
	EXPECT_LT(home[kWornSlots + kSafeBagSlot].def, 0);
}
