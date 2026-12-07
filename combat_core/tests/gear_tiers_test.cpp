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
	EXPECT_EQ(armour_permille_of(1200), 892) << "the full T3 heavy kit: floor(1000 x 100 / 112)";
	EXPECT_EQ(armour_permille_of(2400), 806) << "T5's";
	EXPECT_EQ(armour_permille_of(-5), 1000) << "never more than incoming";
}

TEST(GearTiers, EveryItemHasItsTierAndClass) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const ItemsDef &items = w.raid_data().items;
	const auto def = [&](const char *id) -> const ItemDef & { return items.items[items.find(id)]; };
	EXPECT_EQ(def("arming_sword").tier, 1);
	EXPECT_EQ(def("charter_jack").tier, 2);
	EXPECT_EQ(def("wardens_brigandine").tier, 3);
	EXPECT_EQ(def("healing_potion").tier, 0);
	EXPECT_EQ(def("delvers_jack").armor_class, ARMOR_LIGHT);
	EXPECT_EQ(def("charter_jack").armor_class, ARMOR_MEDIUM);
	EXPECT_EQ(def("wardens_brigandine").armor_class, ARMOR_HEAVY);
	EXPECT_EQ(def("foundry_shield").armor_class, ARMOR_CLASS_NONE) << "a shield guards; it has no armor";
	EXPECT_EQ(def("wardens_brigandine").armor, 480);
	EXPECT_EQ(def("wizard_robes").armor, 312) << "decisions.md 2026-11-18: real T3 light gear";
	EXPECT_EQ(def("foundry_blade").damage_permille, 1080);
	EXPECT_STREQ(armor_class_name(ARMOR_MEDIUM), "medium");
	EXPECT_EQ(armor_class_from_name("plate"), ARMOR_CLASS_NONE);
}

TEST(GearTiers, AnItemAboveItsTiersCapIsRefusedAtLoad) {
	EXPECT_EQ(load_error(items_json()), "");
	json defs = items_json();
	item_in(defs, "leather_cap")["stats"]["armor"] = 53; // T1 light head: 400 x 200 x 650, rounded, is 52
	EXPECT_NE(load_error(defs).find("leather_cap.stats.armor"), std::string::npos);
	defs = items_json();
	item_in(defs, "arming_sword")["stats"]["damage"] = 1021; // T1: +2 %
	EXPECT_NE(load_error(defs).find("arming_sword.stats.damage"), std::string::npos);
	defs = items_json();
	item_in(defs, "arming_sword")["tier"] = 3; // the same sword at T3 may carry +8 %
	item_in(defs, "arming_sword")["stats"]["damage"] = 1080;
	EXPECT_EQ(load_error(defs), "");
	defs = items_json();
	item_in(defs, "foundry_shield")["stats"]["armor"] = 1; // no split for a shield: no armor
	EXPECT_NE(load_error(defs).find("foundry_shield.stats.armor"), std::string::npos);
	defs = items_json();
	item_in(defs, "healing_potion")["tier"] = 6;
	EXPECT_NE(load_error(defs).find("tier"), std::string::npos);
	defs = items_json();
	item_in(defs, "delvers_jack").erase("armor_class");
	EXPECT_NE(load_error(defs).find("delvers_jack.armor_class"), std::string::npos);
	defs = items_json();
	item_in(defs, "foundry_shield")["armor_class"] = "heavy";
	EXPECT_NE(load_error(defs).find("foundry_shield.armor_class"), std::string::npos);
	defs = items_json();
	defs["gear_tiers"]["heavy_armor"] = json::array({400, 700, 1200, 1700});
	EXPECT_NE(load_error(defs).find("heavy_armor"), std::string::npos);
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

TEST(GearTiers, TheFullT3HeavyKitTakes892) {
	std::string err;
	json defs = items_json();
	defs["items"].push_back({{"id", "test_t3_heavy_cloak"}, {"name", "Fixture"}, {"class", "sword"}, {"kind", "armour"}, {"slot", "back"},
			{"rarity", "rare"}, {"value", 0}, {"mass_g", 500}, {"tier", 3}, {"armor_class", "heavy"},
			{"stats", {{"armor", 60}}}, {"text", "Fixture"}});
	World w;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_items(defs.dump(), err)) << err;
	const json level{{"schema", 1}, {"gravity_mps2", 9.81}, {"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid", {{"preset", "normal"}, {"seams", json::array({json{{"x", 0}, {"z", -20}}, json{{"x", 20}, {"z", 0}}, json{{"x", -20}, {"z", 0}}})}}}};
	ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;
	Loadout lo;
	lo.worn[WORN_HEAD] = items.find("iron_barbute");
	lo.worn[WORN_BODY] = items.find("wardens_brigandine");
	lo.worn[WORN_LEGS] = items.find("wardens_greaves");
	lo.worn[WORN_HANDS] = items.find("wardens_gauntlets");
	lo.worn[WORN_FEET] = items.find("wardens_sabatons");
	lo.worn[WORN_BACK] = items.find("test_t3_heavy_cloak");
	lo.worn[WORN_SHIELD] = items.find("foundry_shield");
	ASSERT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	steps(w, 1);
	EXPECT_EQ(actor(w, P).armour_permille, 892) << "240 + 480 + 180 + 120 + 120 + 60 = 1200: 12.00";
}
