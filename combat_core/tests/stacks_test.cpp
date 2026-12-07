// Item stacks (#1353, stacks.h, stacks.cpp): the rule on counts, the bag's split and merge, a potion drunk one off a
// stack, the belt counting a stack's count, a stack dropping and dying as one slot, a loadout's "id*n", and the
// replay script game/tests/scripts/raid_stacks.json.
#include "script_checks.h"
#include "test_util.h"

#include <algorithm>
#include <cstring>
#include <iterator>

using namespace combat;
using namespace combat::test;

namespace {

// A raid level: the player at (0, 0), the test chest (all_items) 1.5 m east.
json stack_level() {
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

// The level, one player with `lo`, tick 1 run, its events drained.
World stack_world(const Loadout &lo) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(stack_level().dump(), err)) << err;
	EXPECT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	steps(w, 1);
	w.drain_events();
	return w;
}

int potion_def() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	return w.raid_data().items.find("healing_potion");
}

// A loadout with `n` single potions in bag slots 0 to n - 1.
Loadout singles(int n) {
	Loadout lo;
	const int potion = potion_def();
	for (int b = 0; b < n; ++b) {
		lo.bag[b] = potion;
	}
	return lo;
}

RaidAction stack_op(int op, int from, int to, int count) {
	RaidAction a;
	a.op = op;
	a.place = PLACE_BAG;
	a.index = from;
	a.slot = to;
	a.count = count;
	return a;
}

// One tick with `a` pushed for P: its EV_ITEM or EV_ITEM_REFUSED (nullptr: neither).
Event act(World &w, const RaidAction &a) {
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, a));
	for (const Event &e : steps(w, 1)) {
		if (e.type == EV_ITEM || e.type == EV_ITEM_REFUSED) {
			return e;
		}
	}
	ADD_FAILURE() << "no item event";
	return Event{};
}

int count_at(const World &w, int b) {
	return item_count(w.raid_state().players[0].bag[b]);
}

} // namespace

TEST(Stacks, TheCountRidesInTheFlagsAndKeepsTheMark) {
	ItemRef r{3, ITEM_FOUND_IN_RAID, 2};
	EXPECT_EQ(item_count(r), 1);
	set_item_count(r, 5);
	EXPECT_EQ(item_count(r), 5);
	EXPECT_EQ(r.flags & ITEM_FOUND_IN_RAID, ITEM_FOUND_IN_RAID);
	set_item_count(r, kMaxStack);
	EXPECT_EQ(item_count(r), kMaxStack);
	take_one(r);
	EXPECT_EQ(item_count(r), kMaxStack - 1);
	ItemRef one{3, 0, -1};
	take_one(one);
	EXPECT_EQ(one.def, -1) << "the last one empties the slot";
	EXPECT_EQ(item_count(ItemRef{}), 0);
	EXPECT_EQ(stacked(ItemRef{3, 0, -1, 0}, 0).flags, 0) << "a count of one hashes as before stacks";
	EXPECT_EQ(stacked(ItemRef{3, 0, -1, 0}, 1).flags, 0);
}

TEST(Stacks, ASplitOfNLeavesTheCountLessN) {
	for (int count = 2; count <= 5; ++count) {
		for (int n = 1; n < count; ++n) {
			EXPECT_EQ(stack_move(5, count, 0, n), n) << count << " split " << n;
		}
	}
	EXPECT_EQ(stack_move(5, 3, 0, 4), 0) << "more than the stack holds";
	EXPECT_EQ(stack_move(5, 0, 0, 1), 0) << "nothing to split";
}

TEST(Stacks, AMergeNeverPassesTheLimit) {
	for (int from = 1; from <= 5; ++from) {
		for (int to = 1; to <= 5; ++to) {
			const int moved = stack_move(5, from, to, 0);
			EXPECT_LE(to + moved, 5) << from << " onto " << to;
			EXPECT_EQ(moved, std::min(from, 5 - to)) << "what fits moves, the rest stays";
		}
	}
	EXPECT_EQ(stack_move(1, 1, 1, 0), 0) << "an item that does not stack never merges";
}

TEST(Stacks, PotionsStackFiveAndTheRestDoNot) {
	World w = stack_world(Loadout{});
	const ItemsDef &items = w.raid_data().items;
	EXPECT_EQ(stack_limit(items, items.find("healing_potion")), 5);
	EXPECT_EQ(stack_limit(items, items.find("arming_sword")), 1);
	EXPECT_EQ(stack_limit(items, -1), 1);
	std::string err;
	json defs = json::parse(read_text(poses_path("items.json")));
	defs["items"][0]["stack"] = kMaxStack + 1;
	EXPECT_FALSE(w.load_items(defs.dump(), err)) << "a stack past the layout's cap";
	defs["items"][0]["stack"] = 0;
	EXPECT_FALSE(w.load_items(defs.dump(), err));
}

TEST(Stacks, SplitTakeOneAndMergeInTheBag) {
	World w = stack_world(singles(6));
	EXPECT_EQ(actor(w, P).belt[0], 6);
	for (int b = 1; b <= 4; ++b) {
		const Event e = act(w, stack_op(RAID_MERGE, b, 0, 0));
		EXPECT_EQ(e.type, EV_ITEM);
		EXPECT_EQ(e.value, RAID_MERGE);
		EXPECT_EQ(e.detail, raid_item_detail(PLACE_BAG, b, PLACE_BAG, 0));
	}
	EXPECT_EQ(count_at(w, 0), 5);
	const Event full = act(w, stack_op(RAID_MERGE, 5, 0, 0));
	EXPECT_EQ(full.type, EV_ITEM_REFUSED);
	EXPECT_EQ(full.detail, REFUSE_FULL) << "the stack is at its limit";
	EXPECT_EQ(count_at(w, 5), 1);

	// Split 2 off into the first free slot (bag 1): 3 stay.
	EXPECT_EQ(act(w, stack_op(RAID_SPLIT, 0, -1, 2)).type, EV_ITEM);
	EXPECT_EQ(count_at(w, 0), 3);
	EXPECT_EQ(count_at(w, 1), 2);
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_GE(p.bag[1].uid, kRaidUid) << "#1994: a split's new stack is a new item, minted in the raid";
	EXPECT_NE(p.bag[1].uid, p.bag[0].uid);
	// Take one off bag 1 into bag 7.
	EXPECT_EQ(act(w, stack_op(RAID_SPLIT, 1, 7, 1)).type, EV_ITEM);
	EXPECT_EQ(count_at(w, 1), 1);
	EXPECT_EQ(count_at(w, 7), 1);
	// Merge bag 5 (1) and bag 1 (1) onto bag 0: 5; then bag 7 onto it is full and stays.
	act(w, stack_op(RAID_MERGE, 5, 0, 0));
	act(w, stack_op(RAID_MERGE, 1, 0, 0));
	EXPECT_EQ(count_at(w, 0), 5);
	EXPECT_EQ(count_at(w, 5), 0);
	// The rest stays: a stack of 3 merged onto a stack of 4 leaves 2 where it was.
	act(w, stack_op(RAID_SPLIT, 0, 2, 3));                 // bag 0: 2, bag 2: 3
	act(w, stack_op(RAID_MERGE, 7, 0, 0));                 // bag 0: 3
	act(w, stack_op(RAID_SPLIT, 2, 3, 1));                 // bag 2: 2, bag 3: 1
	act(w, stack_op(RAID_MERGE, 3, 0, 0));                 // bag 0: 4
	const Event part = act(w, stack_op(RAID_MERGE, 2, 0, 0)); // 1 of 2 fits
	EXPECT_EQ(part.type, EV_ITEM);
	EXPECT_EQ(count_at(w, 0), 5);
	EXPECT_EQ(count_at(w, 2), 1) << "the rest stays in the slot it came from";
	EXPECT_EQ(actor(w, P).belt[0], 6) << "the belt counts every potion, a stack its count";
}

TEST(Stacks, RefusalsChangeNothing) {
	World w = stack_world(singles(2));
	const RaidState before = w.raid_snapshot();
	struct Case {
		RaidAction a;
		int why;
	};
	const Case cases[] = {
			{stack_op(RAID_SPLIT, 0, 1, 1), REFUSE_FULL},  // the target is taken
			{stack_op(RAID_SPLIT, 0, 4, 2), REFUSE_STACK}, // more than the stack holds
			{stack_op(RAID_SPLIT, 9, 4, 1), REFUSE_EMPTY}, // nothing there
			{stack_op(RAID_MERGE, 0, 4, 0), REFUSE_STACK}, // onto an empty slot
			{stack_op(RAID_MERGE, 0, 0, 0), REFUSE_STACK}, // onto itself
	};
	for (const Case &c : cases) {
		const Event e = act(w, c.a);
		EXPECT_EQ(e.type, EV_ITEM_REFUSED);
		EXPECT_EQ(e.detail, c.why);
	}
	EXPECT_EQ(std::memcmp(&before, &w.raid_state(), sizeof(RaidState)), 0);
}

TEST(Stacks, OnlyTheSameItemWithTheSameMarkMerges) {
	World w = stack_world(singles(1));
	search_all(w, P, PLACE_CHEST, 0);
	const int potion = w.raid_data().items.find("healing_potion");
	RaidAction take;
	take.op = RAID_TAKE;
	take.place = PLACE_CHEST;
	take.index = 0;
	take.slot = potion; // the test chest holds item d in slot d
	EXPECT_EQ(act(w, take).type, EV_ITEM);
	ASSERT_EQ(w.raid_state().players[0].bag[1].def, potion);
	const Event e = act(w, stack_op(RAID_MERGE, 1, 0, 0));
	EXPECT_EQ(e.type, EV_ITEM_REFUSED) << "a found potion does not merge with a brought one";
	EXPECT_EQ(e.detail, REFUSE_STACK);
}

TEST(Stacks, APotionDrunkTakesOneOffItsStack) {
	Loadout lo;
	lo.bag[0] = potion_def();
	lo.bag_count[0] = 3;
	World w = stack_world(lo);
	EXPECT_EQ(actor(w, P).belt[0], 3);
	set_hp(w, P, 100);
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 60);
	ASSERT_NE(first(ev, EV_HEAL, P), nullptr);
	EXPECT_EQ(count_at(w, 0), 2);
	EXPECT_EQ(actor(w, P).belt[0], 2);
}

TEST(Stacks, AWornSlotHoldsOne) {
	Loadout lo;
	lo.bag[0] = potion_def();
	lo.bag_count[0] = 2;
	lo.bag[1] = potion_def();
	World w = stack_world(lo);
	RaidAction equip;
	equip.op = RAID_EQUIP;
	equip.place = PLACE_BAG;
	equip.index = 0;
	const Event e = act(w, equip);
	EXPECT_EQ(e.type, EV_ITEM_REFUSED);
	EXPECT_EQ(e.detail, REFUSE_WRONG_SLOT) << "a stack is split before it is worn";
	equip.index = 1;
	EXPECT_EQ(act(w, equip).type, EV_ITEM) << "a single potion goes in a utility slot";
	EXPECT_EQ(item_count(w.raid_state().players[0].worn[WORN_UTILITY]), 1);
	EXPECT_EQ(actor(w, P).belt[0], 3);
}

TEST(Stacks, AStackDropsAndDiesAsOneSlot) {
	Loadout lo;
	lo.bag[0] = potion_def();
	lo.bag_count[0] = 4;
	World w = stack_world(lo);
	RaidAction drop;
	drop.op = RAID_DROP;
	drop.place = PLACE_BAG;
	drop.index = 0;
	EXPECT_EQ(act(w, drop).type, EV_ITEM);
	const ContainerState &pile = w.raid_state().piles[0];
	EXPECT_EQ(item_count(pile.items[0]), 4);
	EXPECT_EQ(pile.items[1].def, -1) << "one pile slot";
	RaidAction take;
	take.op = RAID_TAKE;
	take.place = PLACE_PILE;
	take.index = 0;
	EXPECT_EQ(act(w, take).type, EV_ITEM);
	EXPECT_EQ(count_at(w, 1), 4) << "taken back whole (#1999: past the safe slot)";
	ASSERT_TRUE(w.despawn(P)); // quitting counts as dying (#605): the bag into held
	EXPECT_EQ(item_count(w.raid_state().players[0].held[kWornSlots + 1]), 4);
}

TEST(Stacks, ALoadoutStackIsChecked) {
	int32_t n = 0;
	EXPECT_EQ(stack_id("healing_potion*3", n), "healing_potion");
	EXPECT_EQ(n, 3);
	EXPECT_EQ(stack_id("healing_potion", n), "healing_potion");
	EXPECT_EQ(n, 1);
	EXPECT_EQ(stack_id("healing_potion*x", n), "healing_potion*x") << "names no item";
	EXPECT_EQ(stack_entry("healing_potion", 3), "healing_potion*3");
	EXPECT_EQ(stack_entry("healing_potion", 1), "healing_potion");
	Loadout lo;
	lo.bag[0] = potion_def();
	lo.bag_count[0] = 6;
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(stack_level().dump(), err)) << err;
	EXPECT_LT(w.spawn("player", -1, lo), 0) << "6 is past the potion's stack";
	lo.bag_count[0] = 5;
	EXPECT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
}

TEST(Stacks, SortGroupsKindsThenTiersAndKeepsStacksIntact) {
	World setup = stack_world(Loadout{});
	const ItemsDef &items = setup.raid_data().items;
	Loadout lo;
	const char *ids[] = {"healing_potion", "arming_sword", "ringmail_shirt", "charter_forged_sword", "foundry_blade",
			"deepwarden_longsword", "belfry_longsword", "healing_potion"};
	for (int i = 0; i < static_cast<int>(std::size(ids)); ++i) {
		lo.bag[i * 2] = items.find(ids[i]);
		ASSERT_GE(lo.bag[i * 2], 0);
	}
	lo.bag_count[0] = 3;
	lo.bag_count[14] = 2;
	World w = stack_world(lo);
	const auto before = w.raid_snapshot();
	RaidAction action;
	action.op = RAID_SORT;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, action));
	steps(w, 1);
	// #1999: the safe slot, bag 0 (the potion stack), stays; the rest packs from slot 1
	const int original_slots[] = {0, 12, 10, 8, 6, 2, 4, 14};
	const auto &bag = w.raid_state().players[0].bag;
	for (size_t i = 0; i < std::size(original_slots); ++i) {
		const auto &original = before.players[0].bag[original_slots[i]];
		EXPECT_EQ(bag[i].def, original.def);
		EXPECT_EQ(bag[i].owner, original.owner);
		EXPECT_EQ(bag[i].flags, original.flags);
	}
	EXPECT_TRUE(std::all_of(bag + std::size(original_slots), bag + w.raid_data().rules.bag_slots,
			[](const ItemRef &item) { return item.def < 0; }));
}

SCRIPT_CHECK(Stacks, TheStacksScriptReplays, "raid_stacks.json") {
	r.run_to_end();
	const World &w = r.w;
	// The script's notes: bag 0 5, bag 1 2, bag 6 1 (of the loadout's stack of 2), the rest empty; belt 8.
	const int want[] = {5, 2, 0, 0, 0, 0, 1, 0};
	for (int b = 0; b < static_cast<int>(std::size(want)); ++b) {
		EXPECT_EQ(count_at(w, b), want[b]) << "bag " << b;
	}
	EXPECT_EQ(actor(w, P).belt[0], 8);
}
