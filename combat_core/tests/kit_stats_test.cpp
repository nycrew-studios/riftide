// The loadout preview's rule (#1340, gear_tiers.h kit_stats): one calculation for the menu and the raid. The T3 heavy
// Swordmaster kit previews the numbers a raid player in it derives.
#include "test_util.h"

#include "combat/gear_tiers.h"

using namespace combat;
using namespace combat::test;

namespace {

json kit_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -60}}, json{{"x", 60}, {"z", 0}}, json{{"x", -60}, {"z", 0}}})}}},
	};
}

} // namespace

TEST(KitStats, ThePreviewIsWhatTheRaidDerives) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(kit_level().dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;
	Loadout lo;
	const std::pair<int, const char *> worn[] = {{WORN_WEAPON, "foundry_blade"}, {WORN_SHIELD, "foundry_shield"},
			{WORN_HEAD, "iron_barbute"}, {WORN_BODY, "wardens_brigandine"}, {WORN_LEGS, "wardens_greaves"},
			{WORN_HANDS, "wardens_gauntlets"}, {WORN_FEET, "wardens_sabatons"}, {WORN_BACK, "test_cloak"},
			{WORN_RING, "hale_band_t3"}};
	ItemRef worn_refs[kWornSlots];
	ItemRef bag_refs[kMaxBagSlots];
	for (const auto &[slot, id] : worn) {
		lo.worn[slot] = items.find(id);
		worn_refs[slot].def = static_cast<int16_t>(items.find(id));
	}
	const KitStats k = kit_stats(w.raid_data(), w.data().kinds[w.data().find_kind("player")], worn_refs, bag_refs);
	EXPECT_EQ(k.armor, 1140) << "the Warden's pieces; the shield and the cloak carry none";
	EXPECT_EQ(k.armour_permille, 897);
	EXPECT_EQ(k.damage_permille, 1080);
	EXPECT_EQ(k.powers, POWER_MELEE);
	EXPECT_EQ(k.guard_permille, 60);
	EXPECT_EQ(k.carry.carried_g, 20800 + 100) << "the design's 20.8 kg and the ring";
	EXPECT_EQ(k.carry.bulk_points, 7);
	EXPECT_NEAR(k.run_mps, 4.43f * 0.94f, 0.0001f) << "the 9CG run's 4.43 m/s (#2059)";
	EXPECT_EQ(k.max_hp, 1006) << "the T3 hale band's 6 per mille";

	ASSERT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	steps(w, 1);
	EXPECT_EQ(actor(w, P).armour_permille, k.armour_permille) << "the raid derives the preview's numbers";
	EXPECT_EQ(actor(w, P).damage_permille, k.damage_permille);
	EXPECT_EQ(actor(w, P).max_hp, k.max_hp);
	EXPECT_EQ(w.carry_speed_permille(P), k.carry.run_permille);
	EXPECT_EQ(w.guard_cost_permille(P), 1000 - k.guard_permille);
	EXPECT_EQ(w.stamina_max_of(P), k.stamina_max);
	EXPECT_EQ(w.stamina_regen_of(P) * (Real(w.carry_regen_permille(P)) * Real(0.001)), k.stamina_regen_per_s);
}
