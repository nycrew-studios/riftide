// Armour bulk and overweight movement (#1334, weight.h, weight.cpp): the carry rule's per mille, the speeds a raid
// player reaches under it, its stamina recovery, and what it leaves alone (dodges, a light's root motion, levels
// without a raid).
#include "script_checks.h"
#include "test_util.h"

#include "combat/weight.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

json carry_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -60}}, json{{"x", 60}, {"z", 0}}, json{{"x", -60}, {"z", 0}}})}}},
	};
}

// items.json with a 1 g pebble at the end, so a kit can weigh any gram.
std::string items_with_pebble() {
	json defs = json::parse(read_text(poses_path("items.json")));
	defs["items"].push_back({{"id", "test_pebble"}, {"name", "Pebble"}, {"kind", "valuable"}, {"slot", "none"},
			{"rarity", "common"}, {"value", 0}, {"mass_g", 1}, {"stats", json::object()}, {"text", "Fixture"}});
	return defs.dump();
}

// One player on `lo` in the raid level (actor P), tick 1 run.
World carry_world(const Loadout &lo) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_items(items_with_pebble(), err)) << err;
	EXPECT_TRUE(w.load_arena(carry_level().dump(), err)) << err;
	EXPECT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	steps(w, 1);
	w.drain_events();
	return w;
}

int def_id(const char *id) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_items(items_with_pebble(), err)) << err;
	return w.raid_data().items.find(id);
}

// A kit of `relics` bell relics (4 kg each), `chalices` silver chalices (1 kg) and `pebbles` pebbles (1 g, one stack
// each slot is one pebble), from bag slot 0, on top of `lo`'s worn items.
Loadout kit(Loadout lo, int relics, int chalices, int pebbles = 0) {
	const int relic = def_id("bell_relic");
	const int chalice = def_id("silver_chalice");
	const int pebble = def_id("test_pebble");
	int b = 0;
	for (int k = 0; k < relics; ++k) {
		lo.bag[b++] = relic;
	}
	for (int k = 0; k < chalices; ++k) {
		lo.bag[b++] = chalice;
	}
	for (int k = 0; k < pebbles; ++k) {
		lo.bag[b++] = pebble;
	}
	return lo;
}

Loadout heavy_swordmaster() {
	Loadout lo;
	lo.worn[WORN_BODY] = def_id("wardens_brigandine"); // heavy: 5 points, 10 kg
	lo.worn[WORN_SHIELD] = def_id("foundry_shield");   // 2 points, 4 kg: bulk 7, the 5+ band
	return lo;
}

int carried(const World &w) {
	const RaidPlayerState &p = w.raid_state().players[0];
	return carried_grams(w.raid_data().items, p.worn, p.bag, w.raid_data().rules.bag_slots);
}

// The speed P settles at holding forward for 2 s (the run, or the walk with `walk`).
Real settled_speed(World &w, bool walk = false) {
	if (walk) {
		press(w, P, CMD_WALK_TOGGLE);
		steps(w, 1);
	}
	hold(w, P, 0, 1);
	steps(w, 120);
	return actor(w, P).walk_mps;
}

} // namespace

TEST(Carry, OverweightFallsFrom750To550) {
	WeightDef wd;
	wd.limit_g = 30000;
	wd.cap_g = 42000;
	wd.at_limit_permille = 750;
	wd.at_cap_permille = 550;
	EXPECT_EQ(overweight_permille(wd, 0), 1000);
	EXPECT_EQ(overweight_permille(wd, 30000), 1000) << "up to and including the limit";
	EXPECT_EQ(overweight_permille(wd, 30001), 750) << "at once";
	EXPECT_EQ(overweight_permille(wd, 36000), 650) << "half way";
	EXPECT_EQ(overweight_permille(wd, 42000), 550);
	EXPECT_EQ(overweight_permille(wd, 45000), 550) << "and no further";
}

TEST(Carry, TheSpeedsTheDesignNames) {
	// The sword player's run (#2059: the 9CG run's planted feet); the design's names are its fractions.
	const Real run = 4.43f;
	struct Case {
		Loadout lo;
		Real want;
		const char *what;
	};
	const Case cases[] = {
			{kit(Loadout{}, 7, 2), run, "30.000 kg: no slowdown"},
			{kit(Loadout{}, 7, 2, 1), run * 0.75f, "30.001 kg: 3.32"},
			{kit(Loadout{}, 10, 2), run * 0.55f, "42 kg: 2.44"},
			{kit(Loadout{}, 11, 1), run * 0.55f, "45 kg: 2.44"},
			{heavy_swordmaster(), run * 0.94f, "the heavy Swordmaster: 4.16"},
			{kit(heavy_swordmaster(), 4, 0, 1), run * 0.705f, "just over 30 kg: 3.12"},
			{kit(heavy_swordmaster(), 7, 0), run * 0.517f, "42 kg: 2.29"},
	};
	for (const Case &c : cases) {
		SCOPED_TRACE(c.what);
		World w = carry_world(c.lo);
		EXPECT_NEAR(settled_speed(w), c.want, 0.005f);
	}
}

TEST(Carry, TheWalkFeelsWeightButNotBulk) {
	World light = carry_world(heavy_swordmaster());
	EXPECT_NEAR(settled_speed(light, true), 2.2f, 0.005f) << "bulk slows run and sprint only (the 2.2 m/s walk, #2039)";
	World loaded = carry_world(kit(Loadout{}, 10, 2));
	EXPECT_NEAR(settled_speed(loaded, true), 2.2f * 0.55f, 0.005f);
}

TEST(Carry, BulkCountsTheChestPieceAndTheShieldNotAQuiver) {
	World w = carry_world(Loadout{});
	const ItemsDef &items = w.raid_data().items;
	const BulkDef &bulk = w.raid_data().rules.bulk;
	ItemRef worn[kWornSlots] = {};
	for (ItemRef &r : worn) {
		r.def = -1;
	}
	EXPECT_EQ(bulk_points(items, bulk, worn), 0);
	worn[WORN_HEAD].def = static_cast<int16_t>(items.find("iron_barbute"));
	EXPECT_EQ(bulk_points(items, bulk, worn), 0) << "a heavy helm adds none: only the chest piece counts";
	worn[WORN_BODY].def = static_cast<int16_t>(items.find("charter_jack"));
	EXPECT_EQ(bulk_points(items, bulk, worn), 3);
	const CarryStats medium = carry_stats(w.raid_data(), worn, w.raid_state().players[0].bag);
	EXPECT_EQ(medium.run_permille, 970);
	EXPECT_EQ(medium.stamina_regen_permille, 950);
	EXPECT_EQ(medium.footstep_permille, 1100);
	worn[WORN_SHIELD].def = static_cast<int16_t>(items.find("charter_quiver"));
	EXPECT_EQ(bulk_points(items, bulk, worn), 3) << "#2263: a quiver is not a shield";
	worn[WORN_SHIELD].def = static_cast<int16_t>(items.find("foundry_shield"));
	EXPECT_EQ(bulk_points(items, bulk, worn), 5);
	const CarryStats c = carry_stats(w.raid_data(), worn, w.raid_state().players[0].bag);
	EXPECT_EQ(c.run_permille, 940);
	EXPECT_EQ(c.stamina_regen_permille, 900);
	EXPECT_EQ(c.footstep_permille, 1200);
}

TEST(Carry, HeavyBulkRecoversStaminaAt36) {
	World w = carry_world(heavy_swordmaster());
	set_stamina(w, P, 10);
	steps(w, 60 + 60); // past any regen pause, then a second of recovery at the most
	World bare = carry_world(Loadout{});
	set_stamina(bare, P, 10);
	steps(bare, 60 + 60);
	const Real heavy = actor(w, P).stamina - 10;
	const Real plain = actor(bare, P).stamina - 10;
	ASSERT_GT(plain, 0);
	EXPECT_NEAR(heavy / plain, 0.9f, 0.01f) << "the 5+ band recovers at 900 per mille";
}

TEST(Carry, DroppingTheRelicRestoresFullSpeedTheSameTick) {
	World w = carry_world(kit(Loadout{}, 7, 3)); // 31 kg
	EXPECT_EQ(carried(w), 31000);
	EXPECT_EQ(w.carry_speed_permille(P), 734) << "1 kg over: 750 - 200 x 1000 / 12000";
	RaidAction a;
	a.op = RAID_DROP;
	a.place = PLACE_BAG;
	a.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, a));
	steps(w, 1);
	EXPECT_EQ(carried(w), 27000);
	EXPECT_EQ(w.carry_speed_permille(P), 1000) << "the tick of the drop";
}

TEST(Carry, DodgesAndRootMotionKeepTheirDistance) {
	const auto travel = [](const Loadout &lo, int cmd, int ticks) {
		World w = carry_world(lo);
		const Vec3 from = actor(w, P).pos;
		press(w, P, cmd);
		steps(w, ticks);
		return dist_xz(actor(w, P).pos, from);
	};
	const Loadout heavy = kit(Loadout{}, 10, 2);
	EXPECT_FLOAT_EQ(travel(Loadout{}, CMD_DODGE_BACK, 40), travel(heavy, CMD_DODGE_BACK, 40)) << "0 kg and 42 kg";
	EXPECT_FLOAT_EQ(travel(Loadout{}, CMD_LIGHT, 40), travel(heavy, CMD_LIGHT, 40));
}

TEST(Carry, BulkBlockIsCheckedAtLoad) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json raid = json::parse(read_text(poses_path("raid.json")));
	raid["bulk"]["bands"][1]["min_points"] = 2;
	EXPECT_FALSE(w.load_raid(raid.dump(), err));
	EXPECT_NE(err.find("bulk.bands[1].min_points"), std::string::npos) << err;
	raid = json::parse(read_text(poses_path("raid.json")));
	raid["bulk"]["bands"][0]["footstep_permille"] = 900;
	EXPECT_FALSE(w.load_raid(raid.dump(), err)) << "footsteps never get quieter";
	raid = json::parse(read_text(poses_path("raid.json")));
	raid["bulk"].erase("shield_points");
	EXPECT_FALSE(w.load_raid(raid.dump(), err));
	raid = json::parse(read_text(poses_path("raid.json")));
	raid.erase("bulk");
	EXPECT_FALSE(w.load_raid(raid.dump(), err));
}

TEST(Carry, OutsideARaidNothingChanges) {
	World w = make_real_world({"player", "dummy"});
	EXPECT_EQ(w.carry_speed_permille(P), 1000);
	EXPECT_EQ(w.carry_regen_permille(P), 1000);
}

SCRIPT_CHECK(Carry, TheHeavyWeightScriptReplays, "raid_weight_heavy.json") {
	const World &w = r.w;
	Real loaded = 0;
	Real lighter = 0;
	while (r.step()) {
		if (w.tick() == 129) {
			loaded = actor(w, P).walk_mps;
		} else if (w.tick() == 249) {
			lighter = actor(w, P).walk_mps;
		}
	}
	// The sword player's 4.43 m/s run (#2059).
	EXPECT_NEAR(loaded, 4.43f * 0.689f, 0.005f) << "31 kg in heavy bulk: 940 x 734 / 1000 = 689";
	EXPECT_NEAR(lighter, 4.43f * 0.94f, 0.005f) << "27 kg after the drop: the bulk band only";
}
