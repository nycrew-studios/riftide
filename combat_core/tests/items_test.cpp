// The raid's items (items.cpp): chests filled on tick 1, a loadout's items given at spawn, take and drop, and the
// found-in-raid mark (#602), which change RaidState only; equip, unequip, the stats worn items give and potions as
// the belt (#603), whose stats and belt are ActorState's.
#include "combat/stacks.h"
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

#include <cstring>
#include <iterator>

using namespace combat;
using namespace combat::test;

namespace {

// A raid level: the player starts at (0, 0); chest 0 (all_items) at (1.5, 0), in loot_reach_m; then `common` chests
// with chest_common in a row from (-1.5, 0) west, 0.5 m apart.
json items_level(int common = 1) {
	json chests = json::array({json{{"x", 1.5}, {"z", 0}, {"table", "all_items"}}});
	for (int i = 0; i < common; ++i) {
		chests.push_back(json{{"x", -1.5 - 0.5 * i}, {"z", 0}, {"table", "chest_common"}});
	}
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -20}}, json{{"x", 20}, {"z", 0}}, json{{"x", -20}, {"z", 0}}})},
							{"chests", chests}}},
	};
}

// The level loaded, one player per loadout (player slots 0, 1, ... = actor ids 0, 1, ...), and tick 1 run (the
// chests fill).
World items_world(const std::vector<Loadout> &players = {Loadout{}}, uint32_t seed = 0, int common = 1) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(items_level(common).dump(), err)) << err;
	w.set_seed(seed);
	for (const Loadout &l : players) {
		EXPECT_GE(w.spawn("player", -1, l), 0) << w.last_error();
	}
	steps(w, 1);
	return w;
}

int def_of(const World &w, const char *id) {
	return w.raid_data().items.find(id);
}

RaidAction take(int place, int index, int slot = -1) {
	RaidAction a;
	a.op = RAID_TAKE;
	a.place = place;
	a.index = index;
	a.slot = slot;
	return a;
}

RaidAction drop(int place, int index) {
	RaidAction a;
	a.op = RAID_DROP;
	a.place = place;
	a.index = index;
	return a;
}

RaidAction equip(int bag_slot) {
	RaidAction a;
	a.op = RAID_EQUIP;
	a.place = PLACE_BAG;
	a.index = bag_slot;
	return a;
}

RaidAction unequip(int worn_slot) {
	RaidAction a;
	a.op = RAID_UNEQUIP;
	a.place = PLACE_WORN;
	a.index = worn_slot;
	return a;
}

// The raid level with the player (actor P, player slot 0) on `pl` and a second actor D of kind `other` (a second
// player goes on squad 2, so the two hit each other); tick 1 run (the chests fill), its events drained.
World duel_world(const Loadout &pl, const char *other = "dummy", const Loadout &ol = Loadout{}) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(items_level().dump(), err)) << err;
	EXPECT_EQ(w.spawn("player", -1, pl), P) << w.last_error();
	EXPECT_EQ(w.spawn(other, other == std::string("player") ? 2 : -1, ol), D) << w.last_error();
	steps(w, 1);
	w.drain_events();
	return w;
}

// `attacker`'s light_1 on `target` 1.5 m ahead: the hit's damage (-1 with no hit).
int light_hit(World &w, int attacker) {
	face_off(w, 1.5f); // P at the origin facing -Z, D 1.5 m ahead facing it
	press(w, attacker, CMD_LIGHT);
	const MoveDef &l1 = move_def(w, "light_1");
	const std::vector<Event> ev = steps(w, l1.startup + l1.active + 1); // its hit, whatever the moveset (#1056)
	const Event *hit = first(ev, EV_HIT, attacker);
	return hit != nullptr ? hit->value : -1;
}

// A hit of `damage` through the attacker's and the target's per mille, as hits.cpp scales it (#591).
int scaled(int damage, int permille) {
	return static_cast<int>((int64_t(damage) * permille + 500) / 1000);
}

// Runs one tick with `a` pushed for `actor`; returns that tick's events.
std::vector<Event> act(World &w, int actor, const RaidAction &a) {
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
	return steps(w, 1);
}

const Event *find_event(const std::vector<Event> &ev, int type) {
	for (const Event &e : ev) {
		if (e.type == type) {
			return &e;
		}
	}
	return nullptr;
}

void move_actor(World &w, int actor, Real x, Real z) {
	State s = w.snapshot();
	s.actors[actor].pos.x = x;
	s.actors[actor].pos.z = z;
	w.restore(s);
}

// A take that must be refused for `why` and change no raid state.
void expect_refused(World &w, int actor, const RaidAction &a, int why) {
	const RaidState before = w.raid_snapshot();
	const std::vector<Event> ev = act(w, actor, a);
	const Event *r = find_event(ev, EV_ITEM_REFUSED);
	ASSERT_NE(r, nullptr);
	EXPECT_EQ(r->detail, why) << item_refusal_name(r->detail);
	EXPECT_EQ(r->value, a.op);
	EXPECT_EQ(find_event(ev, EV_ITEM), nullptr);
	EXPECT_EQ(memcmp(&w.raid_state(), &before, sizeof(RaidState)), 0) << "a refusal changes nothing";
}

} // namespace

TEST(RaidItems, TheTestChestKeepsExistingItemsWithoutDeveloperSets) {
	const World w = items_world();
	const ContainerState &c = w.raid_state().chests[0];
	EXPECT_EQ(c.active, 1);
	EXPECT_FLOAT_EQ(c.x, 1.5f);
	EXPECT_FLOAT_EQ(c.z, 0.0f);
	const auto &items = w.raid_data().items;
	const int n = items.tables[items.find_table("all_items")].eligible_count(items.items);
	ASSERT_EQ(n, 13);
	for (int d = 0; d < kMaxContainerSlots; ++d) {
		SCOPED_TRACE(d);
		EXPECT_EQ(c.items[d].def, d < n ? d : -1);
		EXPECT_EQ(c.items[d].flags, 0) << "the raid made it: no mark until taken";
		EXPECT_EQ(c.items[d].owner, -1);
	}
	EXPECT_EQ(w.raid_state().chests[1].active, 1);
	EXPECT_EQ(w.raid_state().chests[2].active, 0) << "only the level's chests";
}

TEST(RaidItems, ALoadoutsItemsComeInUnmarkedAndOwned) {
	World probe = items_world();
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_of(probe, "arming_sword");
	lo.bag[0] = def_of(probe, "healing_potion");
	const World w = items_world({Loadout{}, lo});
	const RaidPlayerState &p = w.raid_state().players[1];
	EXPECT_EQ(p.worn[WORN_WEAPON].def, lo.worn[WORN_WEAPON]);
	EXPECT_EQ(p.worn[WORN_WEAPON].owner, 1);
	EXPECT_EQ(p.worn[WORN_WEAPON].flags, 0) << "brought in: never found in raid";
	EXPECT_EQ(p.worn[WORN_HEAD].def, -1);
	EXPECT_EQ(p.bag[0].def, lo.bag[0]);
	EXPECT_EQ(p.bag[0].owner, 1);
	EXPECT_EQ(p.bag[0].flags, 0);
	EXPECT_EQ(p.bag[1].def, -1);
	EXPECT_EQ(w.raid_state().players[0].bag[0].def, -1);

	World bad = items_world();
	Loadout wrong;
	wrong.worn[WORN_HEAD] = def_of(bad, "arming_sword");
	EXPECT_LT(bad.spawn("player", -1, wrong), 0) << "a sword is not worn on the head";
	Loadout unknown;
	unknown.bag[0] = 999;
	EXPECT_LT(bad.spawn("player", -1, unknown), 0);
}

TEST(RaidItems, ATakeFromTheChestIsMarked) {
	World w = items_world();
	World plain = items_world();
	search_all(w, P, PLACE_CHEST, 0); // #1010: every slot revealed first
	search_all(plain, P, PLACE_CHEST, 0);
	const std::vector<Event> ev = act(w, P, take(PLACE_CHEST, 0, 4));
	const Event *e = find_event(ev, EV_ITEM);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->actor, P);
	EXPECT_EQ(e->value, RAID_TAKE);
	EXPECT_EQ(e->value2, 4);
	EXPECT_EQ(e->detail, raid_item_detail(PLACE_CHEST, 0, PLACE_BAG, 1));
	const RaidState &rs = w.raid_state();
	EXPECT_EQ(rs.chests[0].items[4].def, -1);
	EXPECT_EQ(rs.players[0].bag[1].def, 4);
	EXPECT_EQ(rs.players[0].bag[1].flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(rs.players[0].bag[1].owner, -1);

	// No slot: the chest's first item, into the first free bag slot (#1999: never the safe slot, bag 0).
	act(w, P, take(PLACE_CHEST, 0));
	EXPECT_EQ(rs.players[0].bag[2].def, 0);
	EXPECT_EQ(rs.chests[0].items[0].def, -1);

	steps(plain, 2);
	EXPECT_EQ(w.checksum(), plain.checksum()) << "items move no combat checksum";
}

TEST(RaidItems, ATakeReachesTheChestsSlotsPastTheBagsSize) {
	// A chest has more slots than a bag (16 against 10): slot 11, the bell relic, is taken, not dropped unheard.
	World w = items_world();
	search_all(w, P, PLACE_CHEST, 0);
	ASSERT_NE(find_event(act(w, P, take(PLACE_CHEST, 0, 11)), EV_ITEM), nullptr);
	const RaidState &rs = w.raid_state();
	EXPECT_EQ(rs.chests[0].items[11].def, -1);
	EXPECT_EQ(rs.players[0].bag[1].def, 11);
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, P, take(PLACE_CHEST, 0, kMaxContainerSlots)));
}

namespace {

void raid_items_refused_takes_change_nothing() {
	World w = items_world();
	move_actor(w, P, 1.5f + 2.6f, 0);
	expect_refused(w, P, take(PLACE_CHEST, 0, 0), REFUSE_REACH);
	move_actor(w, P, 0, 0);
	search_all(w, P, PLACE_CHEST, 0);
	act(w, P, take(PLACE_CHEST, 0, 0));
	expect_refused(w, P, take(PLACE_CHEST, 0, 0), REFUSE_EMPTY);
	expect_refused(w, P, take(PLACE_PILE, 0), REFUSE_EMPTY); // no pile there

	World probe = items_world();
	Loadout full;
	for (int b = 0; b < kMaxBagSlots; ++b) {
		full.bag[b] = def_of(probe, "healing_potion");
	}
	World f = items_world({full});
	search_all(f, P, PLACE_CHEST, 0);
	expect_refused(f, P, take(PLACE_CHEST, 0, 0), REFUSE_FULL);

	World ko = items_world();
	State s = ko.snapshot();
	s.actors[P].ko = 1;
	ko.restore(s);
	// On the KO tick items run before the raid's death rule (#605): refused dead, then the death empties the bag.
	const std::vector<Event> ev = act(ko, P, take(PLACE_CHEST, 0, 0));
	const Event *r = find_event(ev, EV_ITEM_REFUSED);
	ASSERT_NE(r, nullptr);
	EXPECT_EQ(r->detail, REFUSE_DEAD);
	EXPECT_EQ(find_event(ev, EV_ITEM), nullptr);
	EXPECT_EQ(ko.raid_state().players[0].outcome, RAID_DIED);
	// From then on the player is out of the raid.
	expect_refused(ko, P, take(PLACE_CHEST, 0, 0), REFUSE_OVER);
	expect_refused(ko, P, drop(PLACE_BAG, 0), REFUSE_OVER);
}

void raid_worn_refused_equips_and_unequips_change_nothing() {
	World probe = duel_world(Loadout{});
	Loadout lo;
	lo.worn[WORN_HEAD] = def_of(probe, "ringmail_coif");
	lo.bag[0] = def_of(probe, "gilded_seal");
	lo.bag[1] = def_of(probe, "healing_potion");
	World w = duel_world(lo);
	expect_refused(w, P, equip(0), REFUSE_WRONG_SLOT); // a valuable
	RaidAction potion_on_head = equip(1);
	potion_on_head.slot = WORN_HEAD;
	expect_refused(w, P, potion_on_head, REFUSE_WRONG_SLOT); // a potion goes in a utility slot only
	expect_refused(w, P, equip(2), REFUSE_EMPTY);
	expect_refused(w, P, unequip(WORN_WEAPON), REFUSE_EMPTY);
	EXPECT_EQ(actor(w, P).armour_permille, 993);

	Loadout full = lo;
	for (int b = 0; b < probe.raid_data().rules.bag_slots; ++b) {
		full.bag[b] = def_of(probe, "marrow_shard");
	}
	World f = duel_world(full);
	expect_refused(f, P, unequip(WORN_HEAD), REFUSE_FULL);

	World ko = duel_world(lo);
	State s = ko.snapshot();
	s.actors[P].ko = 1;
	ko.restore(s);
	const std::vector<Event> ev = act(ko, P, unequip(WORN_HEAD));
	const Event *r = find_event(ev, EV_ITEM_REFUSED);
	ASSERT_NE(r, nullptr);
	EXPECT_EQ(r->value, RAID_UNEQUIP);
	EXPECT_EQ(r->detail, REFUSE_DEAD);
	expect_refused(ko, P, equip(0), REFUSE_OVER); // dead: out of the raid
}

} // namespace

// Refused takes, equips and unequips change nothing.
TEST(RaidItems, RefusedActionsChangeNothing) {
	{
		SCOPED_TRACE("RaidItems.RefusedTakesChangeNothing");
		raid_items_refused_takes_change_nothing();
	}
	{
		SCOPED_TRACE("RaidWorn.RefusedEquipsAndUnequipsChangeNothing");
		raid_worn_refused_equips_and_unequips_change_nothing();
	}
}

TEST(RaidItems, BroughtInKitStaysUnmarkedWhoeverTakesIt) {
	World probe = items_world();
	const int potion = def_of(probe, "healing_potion");
	Loadout lo;
	lo.bag[0] = potion;
	World w = items_world({lo, Loadout{}});
	const RaidState &rs = w.raid_state();

	const std::vector<Event> ev = act(w, P, drop(PLACE_BAG, 0));
	const Event *e = find_event(ev, EV_ITEM);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->value, RAID_DROP);
	EXPECT_EQ(e->value2, potion);
	EXPECT_EQ(e->detail, raid_item_detail(PLACE_BAG, 0, PLACE_PILE, 0));
	EXPECT_EQ(rs.players[0].bag[0].def, -1);
	EXPECT_EQ(rs.piles[0].active, 1);
	EXPECT_EQ(rs.piles[0].items[0].def, potion);
	EXPECT_EQ(rs.piles[0].items[0].owner, 0);

	act(w, P, take(PLACE_PILE, 0)); // #1999: into bag 1, past the safe slot
	EXPECT_EQ(rs.players[0].bag[1].def, potion);
	EXPECT_EQ(rs.players[0].bag[1].flags, 0) << "its owner took it back: no mark";
	EXPECT_EQ(rs.piles[0].active, 0) << "an emptied pile goes";

	act(w, P, drop(PLACE_BAG, 1));
	act(w, D, take(PLACE_PILE, 0));
	EXPECT_EQ(rs.players[1].bag[1].def, potion);
	EXPECT_EQ(rs.players[1].bag[1].flags, 0) << "#1795: another player's kit keeps its own mark, never laundered";
	EXPECT_EQ(rs.players[1].bag[1].owner, 0) << "the owner stays who brought it in";
}

// #1795, the FIR table: a chest item is found in raid once taken and stays so when it changes hands; a brought-in
// item stays unmarked whoever carries it; a stack split keeps the mark. Body loot keeps its own mark and owner
// (body_loot_test), a monster's drops are found in raid (monster_drops_test).
TEST(RaidItems, TheFoundInRaidTable) {
	World probe = items_world();
	const int sword = def_of(probe, "arming_sword");
	Loadout lo;
	lo.worn[WORN_WEAPON] = sword;
	World w = items_world({lo, Loadout{}});
	const RaidState &rs = w.raid_state();
	search_all(w, P, PLACE_CHEST, 0);
	act(w, P, take(PLACE_CHEST, 0, 4));
	ASSERT_EQ(rs.players[0].bag[1].flags, ITEM_FOUND_IN_RAID) << "a chest item is found in raid (#1999: bag 1)";
	act(w, P, drop(PLACE_BAG, 1));
	act(w, D, take(PLACE_PILE, 0));
	EXPECT_EQ(rs.players[1].bag[1].def, 4);
	EXPECT_EQ(rs.players[1].bag[1].flags, ITEM_FOUND_IN_RAID) << "handed over, a found item stays found";
	EXPECT_EQ(rs.players[1].bag[1].owner, -1);
	act(w, P, drop(PLACE_WORN, WORN_WEAPON));
	act(w, D, take(PLACE_PILE, 0));
	EXPECT_EQ(rs.players[1].bag[2].def, sword);
	EXPECT_EQ(rs.players[1].bag[2].flags, 0) << "the brought-in sword stays unmarked in another player's bag";
	EXPECT_EQ(rs.players[1].bag[2].owner, 0);
	act(w, D, drop(PLACE_BAG, 2));
	act(w, P, take(PLACE_PILE, 0));
	EXPECT_EQ(rs.players[0].bag[1].flags, 0) << "and back in its owner's";

	const ItemRef found{4, ITEM_FOUND_IN_RAID, -1};
	const ItemRef split = stacked(stacked(found, 3), 2);
	EXPECT_EQ(split.flags & ITEM_FOUND_IN_RAID, ITEM_FOUND_IN_RAID) << "a stack split keeps the mark";
	EXPECT_EQ(split.owner, -1);
	EXPECT_EQ(stacked(ItemRef{4, 0, 1, 0}, 2).flags & ITEM_FOUND_IN_RAID, 0) << "and an unmarked stack stays unmarked";
}

// #1994: every item has an instance id. A chest's items are minted on tick 1 in chest then slot order, the same for
// the same seed; a brought-in item keeps the save's uid; take and drop keep an item's uid whoever carries it.
TEST(RaidItems, EveryItemKeepsItsInstanceId) {
	World probe = items_world();
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_of(probe, "arming_sword");
	lo.worn_uid[WORN_WEAPON] = 77;
	lo.bag[0] = def_of(probe, "healing_potion");
	lo.bag_uid[0] = 78;
	World w = items_world({lo, Loadout{}});
	const RaidState &rs = w.raid_state();
	uint32_t n = 0;
	for (const ContainerState &c : rs.chests) {
		for (const ItemRef &r : c.items) {
			if (r.def >= 0) {
				EXPECT_EQ(r.uid, kRaidUid | ++n) << "minted in chest, then slot, order";
			} else {
				EXPECT_EQ(r.uid, 0u);
			}
		}
	}
	EXPECT_EQ(rs.next_uid, n);
	const World again = items_world({lo, Loadout{}});
	EXPECT_EQ(memcmp(&again.raid_state(), &rs, sizeof(RaidState)), 0) << "the same seed mints the same uids";
	EXPECT_EQ(rs.players[0].worn[WORN_WEAPON].uid, 77u) << "brought in: the save's uid";
	EXPECT_EQ(rs.players[0].bag[0].uid, 78u);
	EXPECT_EQ(rs.players[1].worn[WORN_WEAPON].uid, 0u);

	search_all(w, P, PLACE_CHEST, 0);
	act(w, P, take(PLACE_CHEST, 0, 4));
	EXPECT_EQ(rs.players[0].bag[1].uid, kRaidUid | 5u) << "a take keeps the chest's uid";
	act(w, P, drop(PLACE_WORN, WORN_WEAPON));
	act(w, D, take(PLACE_PILE, 0));
	EXPECT_EQ(rs.players[1].bag[1].uid, 77u) << "handed over, the sword keeps its uid";
	ItemRef home[kHeldSlots];
	auto out = w.raid_snapshot();
	out.players[1].outcome = RAID_EXTRACTED;
	out.players[1].outcome_tick = w.raid_data().rules.run_through.min_ticks;
	w.raid_restore(out);
	ASSERT_TRUE(w.raid_result(1, home));
	EXPECT_EQ(home[kWornSlots + 1].uid, 77u) << "and comes home with it";
}

TEST(RaidItems, DropsJoinANearPileElseStartANewOne) {
	World probe = items_world();
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_of(probe, "arming_sword");
	lo.bag[0] = def_of(probe, "healing_potion");
	lo.bag[1] = def_of(probe, "marrow_shard");
	World w = items_world({lo});
	const RaidState &rs = w.raid_state();
	act(w, P, drop(PLACE_WORN, WORN_WEAPON));
	EXPECT_EQ(rs.players[0].worn[WORN_WEAPON].def, -1);
	move_actor(w, P, 0.9f, 0); // within pile_merge_m (1.0) of pile 0
	act(w, P, drop(PLACE_BAG, 0));
	EXPECT_EQ(rs.piles[0].items[1].def, lo.bag[0]);
	EXPECT_EQ(rs.piles[1].active, 0);
	move_actor(w, P, 0, 3);
	act(w, P, drop(PLACE_BAG, 1));
	EXPECT_EQ(rs.piles[1].active, 1);
	EXPECT_FLOAT_EQ(rs.piles[1].z, 3.0f);
	EXPECT_EQ(rs.piles[1].items[0].def, lo.bag[1]);
	expect_refused(w, P, drop(PLACE_BAG, 1), REFUSE_EMPTY);
}

TEST(RaidItems, TheSeedRollsTheChests) {
	constexpr int kCommon = 8;
	const auto contents = [](const World &w) {
		std::vector<int> defs;
		for (int c = 1; c <= kCommon; ++c) {
			for (const ItemRef &it : w.raid_state().chests[c].items) {
				defs.push_back(it.def);
			}
		}
		return defs;
	};
	const World a = items_world({Loadout{}}, 7, kCommon);
	const World b = items_world({Loadout{}}, 7, kCommon);
	const World other = items_world({Loadout{}}, 8, kCommon);
	EXPECT_EQ(contents(a), contents(b)) << "the same seed rolls the same";
	EXPECT_NE(contents(a), contents(other)) << "another seed rolls others";
	const int charter = def_of(a, "charter_sword");
	const int rolls = a.raid_data().items.tables[a.raid_data().items.find_table("chest_common")].rolls;
	for (int c = 1; c <= kCommon; ++c) {
		const ContainerState &chest = a.raid_state().chests[c];
		for (int s = 0; s < kMaxContainerSlots; ++s) {
			EXPECT_EQ(chest.items[s].def >= 0, s < rolls) << "chest " << c << " slot " << s;
			EXPECT_NE(chest.items[s].def, charter) << "excluded";
		}
	}
	EXPECT_EQ(memcmp(&a.raid_state(), &b.raid_state(), sizeof(RaidState)), 0);
}

SCRIPT_CHECK(RaidItems, TheLootScriptReplays, "raid_loot.json") {
	const World &w = r.w;
	std::vector<Event> items;
	while (r.step()) {
		for (const Event &e : r.last) {
			if (e.type == EV_ITEM || e.type == EV_ITEM_REFUSED) {
				items.push_back(e);
			}
		}
	}
	struct Want {
		uint64_t tick;
		int type;
		int op;
		int detail;
	};
	const Want want[] = {
			{38, EV_ITEM, RAID_TAKE, raid_item_detail(PLACE_CHEST, 0, PLACE_BAG, 1)},
			{40, EV_ITEM_REFUSED, RAID_TAKE, REFUSE_UNREVEALED}, // #1010: slot 7 is revealed on 289
			{74, EV_ITEM, RAID_TAKE, raid_item_detail(PLACE_CHEST, 0, PLACE_BAG, 2)},
			{110, EV_ITEM, RAID_TAKE, raid_item_detail(PLACE_CHEST, 0, PLACE_BAG, 3)},
			{290, EV_ITEM, RAID_TAKE, raid_item_detail(PLACE_CHEST, 0, PLACE_BAG, 4)},
			{300, EV_ITEM, RAID_DROP, raid_item_detail(PLACE_BAG, 0, PLACE_PILE, 0)},
			{310, EV_ITEM, RAID_TAKE, raid_item_detail(PLACE_PILE, 0, PLACE_BAG, 5)}, // #1999: past the safe slot
			{320, EV_ITEM_REFUSED, RAID_TAKE, REFUSE_EMPTY},
			{321, EV_ITEM_REFUSED, RAID_TAKE, REFUSE_REACH},
	};
	ASSERT_EQ(items.size(), std::size(want));
	for (size_t i = 0; i < std::size(want); ++i) {
		SCOPED_TRACE(i);
		EXPECT_EQ(items[i].tick, want[i].tick);
		EXPECT_EQ(items[i].type, want[i].type);
		EXPECT_EQ(items[i].value, want[i].op);
		EXPECT_EQ(items[i].detail, want[i].detail);
	}
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "arming_sword"));
	EXPECT_EQ(p.worn[WORN_WEAPON].flags, 0);
	EXPECT_EQ(p.bag[5].def, def_of(w, "healing_potion"));
	EXPECT_EQ(p.bag[5].flags, 0) << "its own potion, dropped and taken back (#1999: past the safe slot)";
	const int found[] = {0, 1, 2, 7};
	for (int b = 1; b <= 4; ++b) {
		EXPECT_EQ(p.bag[b].def, found[b - 1]);
		EXPECT_EQ(p.bag[b].flags, ITEM_FOUND_IN_RAID);
	}
	// #603: the worn arming sword and the bag's two potions give its stats and its belt.
	EXPECT_EQ(actor(w, P).damage_permille, 1020);
	EXPECT_EQ(actor(w, P).armour_permille, 1000);
	EXPECT_EQ(actor(w, P).belt[0], 2);
}

// --- Worn slots, stats and the belt (#603) --------------------------------

TEST(RaidWorn, EquippingTheFoundryBladeDeals108OfA100Hit) {
	World w = duel_world(Loadout{});
	const int blade = def_of(w, "foundry_blade");
	search_all(w, P, PLACE_CHEST, 0);
	act(w, P, take(PLACE_CHEST, 0, blade)); // the test chest holds item d in slot d
	ASSERT_EQ(w.raid_state().players[0].bag[1].def, blade); // #1999: past the safe slot
	EXPECT_EQ(actor(w, P).damage_permille, 1000) << "in the bag it gives nothing";

	const std::vector<Event> ev = act(w, P, equip(1));
	const Event *e = find_event(ev, EV_ITEM);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->value, RAID_EQUIP);
	EXPECT_EQ(e->value2, blade);
	EXPECT_EQ(e->detail, raid_item_detail(PLACE_BAG, 1, PLACE_WORN, WORN_WEAPON));
	EXPECT_EQ(count(ev, EV_ITEM), 1) << "nothing was worn: no swap";
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.worn[WORN_WEAPON].def, blade);
	EXPECT_EQ(p.worn[WORN_WEAPON].flags, ITEM_FOUND_IN_RAID) << "the mark goes with the item";
	EXPECT_EQ(p.bag[1].def, -1);
	EXPECT_EQ(actor(w, P).damage_permille, 1080) << "#1335: tier 3's +8 %";
	EXPECT_EQ(scaled(100, actor(w, P).damage_permille), 108);
	EXPECT_EQ(light_hit(w, P), scaled(move_def(w, "light_1").damage, 1080));

	// Unequipped, into the first free bag slot: bare hands deal as the charter sword.
	World u = duel_world(Loadout{});
	search_all(u, P, PLACE_CHEST, 0);
	act(u, P, take(PLACE_CHEST, 0, blade));
	act(u, P, take(PLACE_CHEST, 0, def_of(u, "marrow_shard")));
	act(u, P, equip(1));
	const std::vector<Event> off = act(u, P, unequip(WORN_WEAPON));
	const Event *o = find_event(off, EV_ITEM);
	ASSERT_NE(o, nullptr);
	EXPECT_EQ(o->value, RAID_UNEQUIP);
	EXPECT_EQ(o->detail, raid_item_detail(PLACE_WORN, WORN_WEAPON, PLACE_BAG, 1));
	EXPECT_EQ(u.raid_state().players[0].worn[WORN_WEAPON].def, -1);
	EXPECT_EQ(u.raid_state().players[0].bag[1].def, blade);
	EXPECT_EQ(actor(u, P).damage_permille, 1000);
	EXPECT_EQ(light_hit(u, P), move_def(u, "light_1").damage);
}

TEST(RaidWorn, ShieldIsIndependentAndKeepsItsMarksAndSnapshot) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json defs = json::parse(read_text(poses_path("items.json")));
	defs["items"].push_back({{"id", "test_shield"}, {"name", "Test shield"}, {"class", "sword"}, {"kind", "armour"},
			{"slot", "shield"}, {"rarity", "common"}, {"value", 10}, {"mass_g", 4000}, {"stats", {{"armor", 0}}}, {"text", "Fixture"}});
	ASSERT_TRUE(w.load_items(defs.dump(), err)) << err;
	ASSERT_TRUE(w.load_arena(items_level().dump(), err)) << err;
	Loadout loadout;
	loadout.worn[WORN_WEAPON] = def_of(w, "foundry_blade");
	loadout.worn[WORN_BODY] = def_of(w, "wardens_brigandine");
	ASSERT_EQ(w.spawn("player", -1, loadout), P);
	steps(w, 1);
	const int before = actor(w, P).armour_permille;
	const int shield = def_of(w, "test_shield");
	int shield_slot = -1;
	for (int i = 0; i < kMaxContainerSlots; ++i) {
		if (w.raid_state().chests[0].items[i].def == shield) {
			shield_slot = i;
		}
	}
	ASSERT_GE(shield_slot, 0);
	search_all(w, P, PLACE_CHEST, 0);
	act(w, P, take(PLACE_CHEST, 0, shield_slot));
	act(w, P, equip(1)); // #1999: the take went past the safe slot
	const auto &p = w.raid_state().players[0];
	EXPECT_EQ(p.worn[WORN_SHIELD].def, shield);
	EXPECT_EQ(p.worn[WORN_SHIELD].flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(p.worn[WORN_WEAPON].def, loadout.worn[WORN_WEAPON]);
	EXPECT_EQ(p.worn[WORN_BODY].def, loadout.worn[WORN_BODY]);
	EXPECT_EQ(actor(w, P).armour_permille, before) << "#1335: a shield carries no armor (#1338 gives it its guard)";
	const auto saved = w.raid_snapshot();
	const auto checksum = w.raid_checksum();
	act(w, P, unequip(WORN_SHIELD));
	EXPECT_EQ(p.worn[WORN_SHIELD].def, -1);
	EXPECT_EQ(p.bag[1].def, shield);
	EXPECT_EQ(p.bag[1].flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(actor(w, P).armour_permille, before);
	w.raid_restore(saved);
	EXPECT_EQ(w.raid_checksum(), checksum);
	EXPECT_EQ(w.raid_state().players[0].worn[WORN_SHIELD].def, shield);
	auto extracted = saved;
	extracted.players[0].outcome = RAID_EXTRACTED;
	extracted.players[0].outcome_tick = w.raid_data().rules.run_through.min_ticks; // #1796: not a Run Through
	w.raid_restore(extracted);
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(0, home));
	EXPECT_EQ(home[WORN_SHIELD].def, shield);
	EXPECT_EQ(home[WORN_SHIELD].flags, ITEM_FOUND_IN_RAID);
	w.raid_restore(saved);
	ASSERT_TRUE(w.despawn(P));
	EXPECT_EQ(w.raid_state().players[0].worn[WORN_SHIELD].def, -1);
	EXPECT_EQ(w.raid_state().players[0].held[WORN_SHIELD].def, shield);
	EXPECT_EQ(w.raid_state().players[0].held[WORN_SHIELD].flags, ITEM_FOUND_IN_RAID);
}

TEST(RaidWorn, ShieldSlotRejectsWeaponsAndReplayNamesTheSlot) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json defs = json::parse(read_text(poses_path("items.json")));
	defs["items"][0]["slot"] = "shield";
	EXPECT_FALSE(w.load_items(defs.dump(), err));
	Script script;
	ASSERT_TRUE(parse_script(R"({"inputs":[],"raid":[{"tick":1,"actor":0,"op":"unequip","from":"worn:shield"}]})", script, err)) << err;
	ASSERT_EQ(script.raid.size(), 1u);
	EXPECT_EQ(script.raid[0].action.index, WORN_SHIELD);
}

TEST(RaidWorn, ShieldReplayEquipsTheShield) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json defs = json::parse(read_text(poses_path("items.json")));
	defs["items"].push_back({{"id", "test_shield"}, {"name", "Test shield"}, {"class", "sword"}, {"kind", "armour"},
			{"slot", "shield"}, {"rarity", "common"}, {"value", 10}, {"mass_g", 4000}, {"stats", {{"armor", 0}}}, {"text", "Fixture"}});
	ASSERT_TRUE(w.load_items(defs.dump(), err)) << err;
	ASSERT_TRUE(w.load_arena(items_level().dump(), err)) << err;
	Script script;
	ASSERT_TRUE(parse_script(read_text(repo_dir::repo() + "/combat_core/tests/fixtures/shield_replay.json"), script, err)) << err;
	ASSERT_TRUE(run_script(w, script, err)) << err;
	const auto &p = w.raid_state().players[0];
	EXPECT_EQ(p.worn[WORN_SHIELD].def, def_of(w, "test_shield"));
	EXPECT_EQ(p.worn[WORN_BODY].def, def_of(w, "wardens_brigandine"));
	EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "foundry_blade"));
	EXPECT_EQ(p.bag[0].def, -1);
}

TEST(RaidWorn, CapAndBrigandineAddTheirRatings) {
	World probe = duel_world(Loadout{});
	Loadout lo;
	lo.worn[WORN_HEAD] = def_of(probe, "ringmail_coif");
	lo.bag[0] = def_of(probe, "wardens_brigandine");
	World w = duel_world(lo, "player");
	EXPECT_EQ(actor(w, P).armour_permille, 993) << "the coif's 0.68, from the spawn: 10000000 / 10068, rounded down";
	act(w, P, equip(0));
	EXPECT_EQ(w.raid_state().players[0].worn[WORN_BODY].def, lo.bag[0]);
	EXPECT_EQ(actor(w, P).armour_permille, 948) << "#1335: 0.68 + 4.80 = 5.48, 10000000 / 10548 = 948, rounded down";
	EXPECT_EQ(actor(w, P).damage_permille, 1000);
	// #591 rounds a scaled hit to the nearest: 100 x 0.948 = 94.8 deals 95.
	EXPECT_EQ(scaled(100, actor(w, P).armour_permille), 95);
	EXPECT_EQ(light_hit(w, D), scaled(move_def(w, "light_1").damage, 948));
}

TEST(RaidWorn, EquipSwapsWithWhatIsWornAndNeedsNoFreeSlot) {
	World probe = duel_world(Loadout{});
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_of(probe, "arming_sword");
	lo.bag[0] = def_of(probe, "foundry_blade");
	for (int b = 1; b < probe.raid_data().rules.bag_slots; ++b) {
		lo.bag[b] = def_of(probe, "marrow_shard");
	}
	World w = duel_world(lo);
	EXPECT_EQ(actor(w, P).damage_permille, 1020) << "the arming sword, from the spawn";
	const std::vector<Event> ev = act(w, P, equip(0));
	const std::vector<Event> moved = of_type(ev, EV_ITEM);
	ASSERT_EQ(moved.size(), 2u);
	EXPECT_EQ(moved[0].value, RAID_EQUIP);
	EXPECT_EQ(moved[0].value2, lo.bag[0]);
	EXPECT_EQ(moved[1].value, RAID_UNEQUIP);
	EXPECT_EQ(moved[1].value2, lo.worn[WORN_WEAPON]);
	EXPECT_EQ(moved[1].detail, raid_item_detail(PLACE_WORN, WORN_WEAPON, PLACE_BAG, 0));
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.worn[WORN_WEAPON].def, lo.bag[0]);
	EXPECT_EQ(p.bag[0].def, lo.worn[WORN_WEAPON]);
	EXPECT_EQ(p.bag[0].owner, 0) << "owner and mark go with the item";
	EXPECT_EQ(actor(w, P).damage_permille, 1080);
}

TEST(RaidWorn, ThePotionsInTheBagAreTheBelt) {
	World probe = duel_world(Loadout{});
	const int potion = def_of(probe, "healing_potion");
	Loadout lo;
	lo.bag[0] = potion;
	lo.bag[3] = potion;
	lo.belt[0] = 5; // a raid level's belt is the bag's: the loadout's count does not stand
	World w = duel_world(lo);
	EXPECT_EQ(actor(w, P).belt[0], 2);
	set_hp(w, P, 100);
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 60);
	const Event *heal = first(ev, EV_HEAL, P);
	ASSERT_NE(heal, nullptr);
	EXPECT_EQ(heal->value2, probe.raid_data().items.items[potion].heal) << "the move's heal is the potion's";
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(actor(w, P).belt[0], 1);
	EXPECT_EQ(p.bag[3].def, -1) << "the higher slot is drunk";
	EXPECT_EQ(p.bag[0].def, potion);

	// A drop and a take recount it.
	act(w, P, drop(PLACE_BAG, 0));
	EXPECT_EQ(actor(w, P).belt[0], 0);
	act(w, P, take(PLACE_PILE, 0));
	EXPECT_EQ(actor(w, P).belt[0], 1);
	search_all(w, P, PLACE_CHEST, 0);
	act(w, P, take(PLACE_CHEST, 0, potion));
	EXPECT_EQ(actor(w, P).belt[0], 2);
}

TEST(RaidWorn, ThePotionHealsWhatTheTonicDoes) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(items_level().dump(), err)) << err;
	ASSERT_TRUE(w.load_raid_overrides(R"({"items": {"items": {"healing_potion": {"stats": {"heal": 250}}}}})", err))
			<< err;
	EXPECT_LT(w.spawn("player"), 0) << "items.json's potion and drink_tonic's heal disagree";
	EXPECT_NE(w.last_error().find("heals"), std::string::npos) << w.last_error();
	ASSERT_TRUE(w.load_raid_overrides("", err)) << err;
	EXPECT_GE(w.spawn("player"), 0) << w.last_error();
}

TEST(RaidWorn, OutsideARaidTheLoadoutsNumbersStand) {
	Loadout lo;
	lo.damage_permille = 1200;
	lo.armour_permille = 800;
	lo.belt[0] = 3;
	World court = make_real_world({});
	ASSERT_EQ(court.spawn("player", -1, lo), P) << court.last_error();
	EXPECT_EQ(actor(court, P).damage_permille, 1200);
	EXPECT_EQ(actor(court, P).armour_permille, 800);
	EXPECT_EQ(actor(court, P).belt[0], 3);
	// In a raid level the items give them: none worn and no potion is bare with an empty belt.
	World raid = duel_world(lo);
	EXPECT_EQ(actor(raid, P).damage_permille, 1000);
	EXPECT_EQ(actor(raid, P).armour_permille, 1000);
	EXPECT_EQ(actor(raid, P).belt[0], 0);
}

SCRIPT_CHECK(RaidWorn, TheEquipScriptReplays, "raid_equip.json") {
	const World &w = r.w;
	const Script &s = r.s;
	uint64_t equipped = 0;
	uint64_t healed = 0;
	int bare_hits = 0;
	int blade_hits = 0;
	std::vector<int> belt;
	while (r.step()) {
		for (const Event &e : r.last) {
			if (e.type == EV_ITEM_REFUSED && e.actor == P) {
				ADD_FAILURE() << "tick " << e.tick << ": refused " << item_refusal_name(e.detail);
			}
			if (e.type == EV_ITEM && e.value == RAID_EQUIP) {
				equipped = e.tick;
			}
			if (e.type == EV_HEAL && e.actor == P) {
				healed = e.tick;
			}
			if (e.type == EV_HIT && e.actor == P) {
				const int base = w.data().moves[e.move].damage;
				EXPECT_EQ(e.value, scaled(base, equipped != 0 ? 1080 : 1000)) << "tick " << e.tick;
				if (equipped != 0) {
					++blade_hits;
				} else {
					++bare_hits;
				}
			}
		}
		if (w.tick() == 292 || w.tick() == s.ticks) { // #1010: the takes on 290 and 291
			belt.push_back(actor(w, P).belt[0]);
		}
	}
	EXPECT_NE(equipped, 0u);
	EXPECT_GT(bare_hits, 0) << "a hit before equipping";
	EXPECT_GT(blade_hits, 0) << "a hit after";
	EXPECT_GT(healed, equipped);
	EXPECT_EQ(belt, (std::vector<int>{2, 1})) << "two potions after the takes, one after the drink";
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "foundry_blade"));
	EXPECT_EQ(p.bag[0].def, def_of(w, "healing_potion")) << "the lower potion stays";
	EXPECT_EQ(p.bag[1].def, -1) << "the blade left it";
	EXPECT_EQ(p.bag[2].def, -1) << "the higher potion was drunk";
}

TEST(RaidWorn, ProductionFoundryShieldReplaysIndependently) {
	uint64_t first = 0;
	for (int attempt = 0; attempt < 2; ++attempt) {
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.load_arena(items_level().dump(), err)) << err;
		json script_data = json::parse(read_text(repo_dir::repo() + "/combat_core/tests/fixtures/shield_replay.json"));
		script_data["spawn"][0]["loadout"]["items"]["bag"][0] = "foundry_shield";
		Script script;
		ASSERT_TRUE(parse_script(script_data.dump(), script, err)) << err;
		ASSERT_TRUE(spawn_script(w, script, err)) << err;
		while (w.tick() < script.ticks) {
			apply_script_tick(w, script, w.tick() + 1);
			ASSERT_TRUE(w.step()) << w.last_error();
			for (const auto &event : w.drain_events()) {
				EXPECT_NE(event.type, EV_ITEM_REFUSED);
			}
		}
		const auto &p = w.raid_state().players[0];
		EXPECT_EQ(p.worn[WORN_SHIELD].def, def_of(w, "foundry_shield"));
		EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "foundry_blade"));
		EXPECT_EQ(p.worn[WORN_BODY].def, def_of(w, "wardens_brigandine"));
		EXPECT_EQ(actor(w, P).armour_permille, 954) << "shield adds no passive armour in this visual validation";
		if (attempt == 0) {
			first = w.raid_checksum();
		} else {
			EXPECT_EQ(w.raid_checksum(), first);
		}
	}
}

// decisions.md, 2026-11-14: the worn slots as Dark and Darker lays them out.
TEST(RaidWorn, GroupsFillTheirSlotsAndEveryPieceCounts) {
	World probe = duel_world(Loadout{});
	const int ring = def_of(probe, "test_ring");
	const int potion = def_of(probe, "healing_potion");
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_of(probe, "arming_sword");
	lo.worn[WORN_HEAD] = def_of(probe, "ringmail_coif");
	lo.worn[WORN_LEGS] = def_of(probe, "wardens_greaves");
	lo.worn[WORN_UTILITY_6] = potion;
	lo.bag[0] = ring;
	lo.bag[1] = ring;
	lo.bag[2] = ring;
	lo.bag[3] = potion;
	lo.bag[4] = def_of(probe, "charter_sword");
	World w = duel_world(lo, "player");
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(actor(w, P).damage_permille, 1020) << "the arming sword's";
	EXPECT_EQ(actor(w, P).armour_permille, 975) << "the coif's 68 and the greaves' 180: 10000000 / 10248";
	EXPECT_EQ(actor(w, P).belt[0], 2) << "a potion in the bag and one in a utility slot";

	act(w, P, equip(0));
	act(w, P, equip(1));
	EXPECT_EQ(p.worn[WORN_RING].def, ring);
	EXPECT_EQ(p.worn[WORN_RING_2].def, ring) << "the second ring takes the free ring slot";
	act(w, P, equip(2));
	EXPECT_EQ(p.bag[2].def, ring) << "both full: the third swaps with the first ring slot's";
	act(w, P, equip(3));
	EXPECT_EQ(p.worn[WORN_UTILITY].def, potion);
	EXPECT_EQ(p.bag[3].def, -1);
	EXPECT_EQ(actor(w, P).belt[0], 2) << "moved, not made";

	RaidAction to_main = equip(4);
	to_main.slot = WORN_WEAPON;
	act(w, P, to_main);
	EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "charter_sword"));
	EXPECT_EQ(p.bag[4].def, def_of(w, "arming_sword")) << "a named slot swaps with what it holds";
	EXPECT_EQ(actor(w, P).damage_permille, 1000) << "the charter sword's";
	RaidAction sword_as_shield = equip(4);
	sword_as_shield.slot = WORN_SHIELD;
	expect_refused(w, P, sword_as_shield, REFUSE_WRONG_SLOT);
}

// #2263: a two-handed weapon leaves the secondary slot empty.
TEST(RaidWorn, ATwoHandedWeaponAndTheSecondarySlotExcludeEachOther) {
	World probe = duel_world(Loadout{});
	const int greatsword = def_of(probe, "fieldwork_greatsword");
	const int shield = def_of(probe, "foundry_shield");
	ASSERT_TRUE(probe.raid_data().items.items[greatsword].two_handed);
	Loadout lo;
	lo.worn[WORN_WEAPON] = greatsword;
	lo.bag[0] = shield;
	lo.bag[1] = def_of(probe, "charter_sword");
	World w = duel_world(lo, "player");
	const RaidPlayerState &p = w.raid_state().players[0];
	expect_refused(w, P, equip(0), REFUSE_WRONG_SLOT);
	EXPECT_EQ(p.worn[WORN_SHIELD].def, -1) << "no shield under a greatsword";
	act(w, P, equip(1));
	EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "charter_sword"));
	act(w, P, equip(0));
	EXPECT_EQ(p.worn[WORN_SHIELD].def, shield) << "a one-handed sword takes the shield";
	expect_refused(w, P, equip(1), REFUSE_WRONG_SLOT);
	EXPECT_EQ(p.worn[WORN_WEAPON].def, def_of(w, "charter_sword")) << "the greatsword waits for the shield to come off";
}

TEST(RaidWorn, TheLoadoutRefusesAnItemInAnotherGroupsSlot) {
	World probe = duel_world(Loadout{});
	Loadout ok;
	ok.worn[WORN_RING_2] = def_of(probe, "test_ring");
	ok.worn[WORN_UTILITY_3] = def_of(probe, "healing_potion");
	World w = duel_world(ok);
	EXPECT_EQ(w.raid_state().players[0].worn[WORN_RING_2].def, ok.worn[WORN_RING_2]);
	EXPECT_TRUE(worn_fits(WORN_UTILITY, WORN_UTILITY_6));
	EXPECT_FALSE(worn_fits(WORN_RING, WORN_NECKLACE));
	EXPECT_FALSE(worn_fits(WORN_NONE, WORN_UTILITY));
	for (int s = 0; s < kWornSlots; ++s) {
		EXPECT_EQ(worn_slot_from_name(worn_slot_name(s)), s);
	}
}
