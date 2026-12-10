// Gear tiers and the armor rating (#1335, gear_tiers.h, gear_tiers.cpp): the additive rating and its per mille, every
// item's tier and armor class, and load refusing an item above its tier's cap.
#include "test_util.h"

#include "combat/gear_tiers.h"
#include "repo_dir.h"

using namespace combat;
using namespace combat::test;

namespace {

json items_json() {
	return json::parse(read_text(poses_path("items.json")));
}

json &item_in(json &defs, const char *id) {
	for (json &e : defs["items"]) {
		if (e["id"] == id) {
			return e;
		}
	}
	ADD_FAILURE() << id;
	return defs["items"][0];
}

// Loads `defs` into a world with poses/: the error, "" when it loads.
std::string load_error(const json &defs) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	return w.load_items(defs.dump(), err) ? "" : err;
}

} // namespace

TEST(GearTiers, TheRatingIsOneAdditiveNumber) {
	EXPECT_EQ(armour_permille_of(0), 1000) << "no armor";
	EXPECT_EQ(armour_permille_of(900), 917) << "T3 universal kit rating 900: floor(1000 x 100 / 109)";
	EXPECT_EQ(armour_permille_of(1500), 869) << "T5 universal kit rating 1500";
	EXPECT_EQ(armour_permille_of(-5), 1000) << "never more than incoming";
}

TEST(GearTiers, EveryItemHasItsTierAndUniversalClass) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const ItemsDef &items = w.raid_data().items;
	const auto def = [&](const char *id) -> const ItemDef & { return items.items[items.find(id)]; };
	EXPECT_EQ(def("arming_sword").tier, 1);
	EXPECT_EQ(def("charter_jack").tier, 2);
	EXPECT_EQ(def("wardens_brigandine").tier, 3);
	EXPECT_EQ(def("healing_potion").tier, 0);
	EXPECT_EQ(def("delvers_jack").armor_class, ARMOR_UNIVERSAL);
	EXPECT_EQ(def("charter_jack").armor_class, ARMOR_UNIVERSAL);
	EXPECT_EQ(def("wardens_brigandine").armor_class, ARMOR_UNIVERSAL);
	EXPECT_EQ(def("foundry_shield").kind, ITEM_VALUABLE) << "legacy shield retired to valuable";
	EXPECT_EQ(def("wardens_brigandine").armor, 360);
	EXPECT_EQ(def("wizard_robes").armor, 360) << "universal armor tier scaling (T3 body)";
	EXPECT_EQ(def("foundry_blade").damage_permille, 1130);
	EXPECT_STREQ(armor_class_name(ARMOR_UNIVERSAL), "universal");
	EXPECT_EQ(armor_class_from_name("plate"), ARMOR_CLASS_NONE);
}

TEST(GearTiers, AnItemAboveItsTiersCapIsRefusedAtLoad) {
	EXPECT_EQ(load_error(items_json()), "");
	json defs = items_json();
	item_in(defs, "leather_cap")["stats"]["armor"] = 101; // T1 universal head: 400 x 250 / 1000 = 100
	EXPECT_NE(load_error(defs).find("leather_cap.stats.armor"), std::string::npos);
	defs = items_json();
	item_in(defs, "arming_sword")["stats"]["damage"] = 1021; // T1 cap check
	// balance.json sets weapon_bonus_permille T1=0 (cap 1000) -> 1001 fails
	item_in(defs, "arming_sword")["stats"]["damage"] = 1001;
	EXPECT_NE(load_error(defs).find("arming_sword.stats.damage"), std::string::npos);
	defs = items_json();
	item_in(defs, "arming_sword")["tier"] = 3; // T3 cap is 1130
	item_in(defs, "arming_sword")["stats"]["damage"] = 1130;
	EXPECT_EQ(load_error(defs), "");
	defs = items_json();
	item_in(defs, "healing_potion")["tier"] = 6;
	EXPECT_NE(load_error(defs).find("tier"), std::string::npos);
	defs = items_json();
	item_in(defs, "delvers_jack").erase("armor_class");
	EXPECT_NE(load_error(defs).find("delvers_jack.armor_class"), std::string::npos);
	defs = items_json();
	item_in(defs, "foundry_shield")["armor_class"] = "universal";
	EXPECT_NE(load_error(defs).find("foundry_shield.armor_class"), std::string::npos);
	defs = items_json();
	defs["gear_tiers"].erase("slot_split_permille");
	EXPECT_NE(load_error(defs).find("slot_split_permille"), std::string::npos);
	defs = items_json();
	defs.erase("gear_tiers");
	EXPECT_NE(load_error(defs).find("gear_tiers"), std::string::npos);
}

TEST(GearTiers, ATuningOverrideMayPassACap) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_raid_overrides(R"({"items": {"items": {"foundry_blade": {"stats": {"damage": 5000}}}}})", err))
			<< err;
	EXPECT_EQ(w.raid_data().items.items[w.raid_data().items.find("foundry_blade")].damage_permille, 5000);
}

TEST(GearTiers, TheFullT3UniversalKitCombinesAllFourSlots) {
	std::string err;
	World w;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const json level{{"schema", 1}, {"gravity_mps2", 9.81}, {"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid", {{"preset", "normal"}, {"seams", json::array({json{{"x", 0}, {"z", -20}}, json{{"x", 20}, {"z", 0}}, json{{"x", -20}, {"z", 0}}})}}}};
	ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;
	Loadout lo;
	lo.worn[WORN_HEAD] = items.find("iron_barbute");          // 225
	lo.worn[WORN_BODY] = items.find("wardens_brigandine");    // 360
	lo.worn[WORN_HANDS] = items.find("wardens_gauntlets");    // 157
	lo.worn[WORN_FEET] = items.find("wardens_sabatons");      // 157 -> total 899 -> 917
	ASSERT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	steps(w, 1);
	EXPECT_EQ(actor(w, P).armour_permille, 917) << "225 + 360 + 157 + 157 = 899: 10000000 / 10899";
}
