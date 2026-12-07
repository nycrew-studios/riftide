// Carry weight (#1333, weight.h, weight.cpp): every item's mass_g, raid.json's weight block, and a raid player's carried
// grams, which every item change moves by the item's mass the same tick.
#include "test_util.h"

#include "combat/weight.h"
#include "repo_dir.h"

using namespace combat;
using namespace combat::test;

namespace {

// A raid level: the player at (0, 0), the test chest (all_items) 1.5 m east.
json weight_level() {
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

World weight_world(const std::vector<Loadout> &players) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(weight_level().dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	for (size_t i = 0; i < players.size(); ++i) {
		EXPECT_EQ(w.spawn("player", static_cast<int>(i) + 1, players[i]), static_cast<int>(i)) << w.last_error();
	}
	steps(w, 1);
	w.drain_events();
	return w;
}

// An item's def id, from a world of its own (a World is large: a test keeps one at a time on the stack).
int def_id(const char *id) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	const int d = w.raid_data().items.find(id);
	EXPECT_GE(d, 0) << id;
	return d;
}

int def_of(const World &w, const char *id) {
	const int d = w.raid_data().items.find(id);
	EXPECT_GE(d, 0) << id;
	return d;
}

int mass_of(const World &w, const char *id) {
	return w.raid_data().items.items[def_of(w, id)].mass_g;
}

int carried(const World &w, int player_slot) {
	const RaidPlayerState &p = w.raid_state().players[player_slot];
	return carried_grams(w.raid_data().items, p.worn, p.bag, w.raid_data().rules.bag_slots);
}

RaidAction op(int what, int place, int index, int slot = -1) {
	RaidAction a;
	a.op = what;
	a.place = place;
	a.index = index;
	a.slot = slot;
	return a;
}

// One tick with `a` pushed for `actor`: true when it made an EV_ITEM.
bool act(World &w, int actor, const RaidAction &a) {
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
	return first(steps(w, 1), EV_ITEM, actor) != nullptr;
}

json items_json() {
	return json::parse(read_text(poses_path("items.json")));
}

json raid_json() {
	return json::parse(read_text(poses_path("raid.json")));
}

} // namespace

TEST(Weight, EveryItemHasItsMass) {
	World w = weight_world({Loadout{}});
	for (const ItemDef &it : w.raid_data().items.items) {
		EXPECT_GT(it.mass_g, 0) << it.id;
	}
	// The design's starting values (docs/areas/stats-and-weight.md).
	EXPECT_EQ(mass_of(w, "healing_potion"), 300);
	EXPECT_EQ(mass_of(w, "arming_sword"), 1500);
	EXPECT_EQ(mass_of(w, "foundry_shield"), 4000);
	EXPECT_EQ(mass_of(w, "delvers_jack"), 3000);
	EXPECT_EQ(mass_of(w, "charter_jack"), 6000);
	EXPECT_EQ(mass_of(w, "wardens_brigandine"), 10000);
	EXPECT_EQ(mass_of(w, "bell_relic"), 4000);
	EXPECT_EQ(mass_of(w, "bell_sigil_castle"), 100);
	const WeightDef &wd = w.raid_data().rules.weight;
	EXPECT_EQ(wd.limit_g, 30000);
	EXPECT_EQ(wd.cap_g, 42000);
	EXPECT_EQ(wd.at_limit_permille, 750);
	EXPECT_EQ(wd.at_cap_permille, 550);
}

namespace {

void weight_a_missing_or_out_of_range_mass_is_refused_at_load() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json defs = items_json();
	defs["items"][0].erase("mass_g");
	EXPECT_FALSE(w.load_items(defs.dump(), err));
	EXPECT_NE(err.find("mass_g"), std::string::npos) << err;
	for (const int bad : {-1, 100001}) {
		defs = items_json();
		defs["items"][0]["mass_g"] = bad;
		EXPECT_FALSE(w.load_items(defs.dump(), err)) << bad;
	}
	defs = items_json();
	defs["items"][0]["mass_g"] = 0;
	EXPECT_TRUE(w.load_items(defs.dump(), err)) << err;
}

void weight_the_weight_block_is_checked_at_load() {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const auto refused = [&](const std::function<void(json &)> &patch, const char *why) {
		json r = raid_json();
		patch(r);
		EXPECT_FALSE(w.load_raid(r.dump(), err)) << why;
		EXPECT_NE(err.find("weight"), std::string::npos) << why << ": " << err;
	};
	refused([](json &r) { r.erase("weight"); }, "no block");
	refused([](json &r) { r["weight"].erase("cap_g"); }, "a missing key");
	refused([](json &r) { r["weight"]["heavy_g"] = 1; }, "an unknown key");
	refused([](json &r) { r["weight"]["cap_g"] = 30000; }, "the cap at the limit");
	refused([](json &r) { r["weight"]["at_cap_permille"] = 800; }, "easing towards the cap");
	refused([](json &r) { r["weight"]["at_limit_permille"] = 0; }, "a stop");
	refused([](json &r) { r["weight"]["limit_g"] = 1.5; }, "not an integer");
	refused([](json &r) { r["presets"]["test"]["weight"] = json{{"cap_g", 1000}}; }, "a preset's cap under the limit");
	json ok = raid_json();
	ok["presets"]["test"]["weight"] = json{{"limit_g", 20000}};
	EXPECT_TRUE(w.load_raid(ok.dump(), err)) << err;
}

} // namespace

// Masses and the weight block, each checked at load.
TEST(Weight, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Weight.AMissingOrOutOfRangeMassIsRefusedAtLoad");
		weight_a_missing_or_out_of_range_mass_is_refused_at_load();
	}
	{
		SCOPED_TRACE("Weight.TheWeightBlockIsCheckedAtLoad");
		weight_the_weight_block_is_checked_at_load();
	}
}

TEST(Weight, EveryItemChangeMovesTheTotalTheSameTick) {
	const int sword = def_id("arming_sword");
	const int potion = def_id("healing_potion");
	const int jack = def_id("charter_jack");
	Loadout lo;
	lo.worn[WORN_WEAPON] = sword;
	lo.bag[0] = potion;
	lo.bag[1] = jack;
	World w = weight_world({lo});
	const int sword_g = mass_of(w, "arming_sword");
	const int potion_g = mass_of(w, "healing_potion");
	const int jack_g = mass_of(w, "charter_jack");
	int total = sword_g + potion_g + jack_g;
	EXPECT_EQ(carried(w, 0), total);

	// Bag to worn slot and back: the total stays.
	ASSERT_TRUE(act(w, P, op(RAID_EQUIP, PLACE_BAG, 1)));
	EXPECT_EQ(w.raid_state().players[0].worn[WORN_BODY].def, jack);
	EXPECT_EQ(carried(w, 0), total);
	ASSERT_TRUE(act(w, P, op(RAID_UNEQUIP, PLACE_WORN, WORN_BODY)));
	EXPECT_EQ(carried(w, 0), total);

	// A take adds the item's mass, a drop takes it off, each the tick it happens.
	search_all(w, P, PLACE_CHEST, 0);
	ASSERT_TRUE(act(w, P, op(RAID_TAKE, PLACE_CHEST, 0, def_of(w, "bell_relic"))));
	total += mass_of(w, "bell_relic");
	EXPECT_EQ(carried(w, 0), total);
	ASSERT_TRUE(act(w, P, op(RAID_DROP, PLACE_WORN, WORN_WEAPON)));
	total -= sword_g;
	EXPECT_EQ(carried(w, 0), total);

	// A potion drunk takes its mass off.
	set_hp(w, P, 100);
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 60);
	ASSERT_NE(first(ev, EV_HEAL, P), nullptr);
	total -= potion_g;
	EXPECT_EQ(carried(w, 0), total);
}

TEST(Weight, BothWeaponsCountOnceAndAStackItsCount) {
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_id("arming_sword");
	lo.worn[WORN_SHIELD] = def_id("foundry_shield");
	lo.bag[0] = def_id("foundry_blade");
	lo.bag[1] = def_id("healing_potion");
	lo.bag_count[1] = 4;
	World w = weight_world({lo});
	EXPECT_EQ(carried(w, 0), mass_of(w, "arming_sword") + mass_of(w, "foundry_blade") + mass_of(w, "foundry_shield") + 4 * mass_of(w, "healing_potion"));
}

TEST(Weight, ABodyLootMovesTheMassFromOneToTheOther) {
	Loadout dead;
	dead.worn[WORN_BODY] = def_id("wardens_brigandine");
	World w = weight_world({dead, Loadout{}});
	place(w, 0, 0, 0);
	place(w, 1, 0, -2);
	const int brigandine_g = mass_of(w, "wardens_brigandine");
	EXPECT_EQ(carried(w, 0), brigandine_g);
	ASSERT_TRUE(w.despawn(0));
	w.drain_events();
	ASSERT_EQ(w.state().body_count, 1);
	search_all(w, 1, PLACE_BODY, 0);
	EXPECT_EQ(carried(w, 1), 0);
	ASSERT_TRUE(act(w, 1, op(RAID_TAKE, PLACE_BODY, 0)));
	EXPECT_EQ(carried(w, 1), brigandine_g) << "the looter carries what it took";
}
