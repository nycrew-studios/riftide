// The raid's data and state (#601, raid.h): poses/items.json and poses/raid.json load with #600's accepted numbers,
// a level's raid block and its preset, the override file and the tunables (#623), the raid's own state and checksum,
// and the raid input in replay scripts. No rule reads any of it yet, so no combat checksum moves (the committed
// scripts' checksums are checked by replay_test's every-script test).
#include "repo_dir.h"
#include "test_util.h"

#include <algorithm>
#include <cstring>
#include <iterator>

using namespace combat;
using namespace combat::test;

namespace {

World raid_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	return w;
}

// A small level with a raid block: three seams and a chest per table.
json raid_level(const std::string &preset = "test") {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", preset},
							{"seams", json::array({json{{"x", 0}, {"z", -10}}, json{{"x", 10}, {"z", 0}, {"yaw_deg", 90}}, json{{"x", -10}, {"z", 0}}})},
							{"chests", json::array({json{{"x", 2}, {"z", 2}, {"table", "all_items"}}, json{{"x", -2}, {"z", 2}, {"yaw_deg", 180}, {"table", "chest_common"}}})}}},
	};
}

const RaidTunable *tunable(const World &w, const std::string &key) {
	for (const RaidTunable &t : w.raid_tunables()) {
		if (t.key == key) {
			return &t;
		}
	}
	return nullptr;
}

// Every number in a poses/ file, as build_raid_data lists them (schema and presets aside; items by id).
int count_numbers(const json &j) {
	if (j.is_number()) {
		return 1;
	}
	int n = 0;
	if (j.is_object()) {
		for (auto it = j.begin(); it != j.end(); ++it) {
			if (it.key() != "schema" && it.key() != "presets") {
				n += count_numbers(it.value());
			}
		}
	} else if (j.is_array()) {
		for (const json &e : j) {
			n += count_numbers(e);
		}
	}
	return n;
}

} // namespace

TEST(RaidData, TheItemCatalog) {
	const World w = raid_world();
	const RaidData &rd = w.raid_data();
	ASSERT_TRUE(rd.ready);
	struct Want {
		const char *id;
		int kind;
		int slot;
		int rarity;
		int damage;
		int armor; // #1335: the rating in hundredths
		int heal;
		int value;
	};
	const Want want[] = {
			{"charter_sword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1000, 0, 0, 0},
			{"arming_sword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"foundry_blade", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450},
			{"leather_cap", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 52, 0, 60},
			{"iron_barbute", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 240, 0, 350},
			{"delvers_jack", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 104, 0, 90},
			{"wardens_brigandine", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 480, 0, 500},
			{"healing_potion", ITEM_POTION, WORN_UTILITY, RARITY_COMMON, 1000, 0, 300, 35},
			{"marrow_shard", ITEM_VALUABLE, WORN_NONE, RARITY_COMMON, 1000, 0, 0, 60},
			{"silver_chalice", ITEM_VALUABLE, WORN_NONE, RARITY_COMMON, 1000, 0, 0, 120},
			{"gilded_seal", ITEM_VALUABLE, WORN_NONE, RARITY_RARE, 1000, 0, 0, 250},
			{"bell_relic", ITEM_VALUABLE, WORN_NONE, RARITY_RARE, 1000, 0, 0, 500},
			{"foundry_shield", ITEM_ARMOUR, WORN_SHIELD, RARITY_RARE, 1000, 0, 0, 400},
			{"wizard_staff", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1000, 0, 0, 0},
			{"wizard_headpiece", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 156, 0, 350},
			{"wizard_robes", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 312, 0, 500},
			{"archer_bow", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1000, 0, 0, 0}, // #1339: the Huntress's free starter
			{"archer_hood", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 156, 0, 350},
			{"archer_outfit", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 312, 0, 500},
			{"wardens_greaves", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 180, 0, 300},
			{"wardens_gauntlets", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 120, 0, 250},
			{"wardens_sabatons", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 120, 0, 250},
			{"wizard_trousers", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 117, 0, 300},
			{"wizard_cuffs", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 78, 0, 250},
			{"wizard_boots", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 78, 0, 250},
			{"archer_breeches", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 117, 0, 300},
			{"archer_bracers", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 78, 0, 250},
			{"archer_boots", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 78, 0, 250},
			{"test_cloak", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 0, 0, 0},
			{"test_necklace", ITEM_ARMOUR, WORN_NECKLACE, RARITY_COMMON, 1000, 0, 0, 0},
			{"test_ring", ITEM_ARMOUR, WORN_RING, RARITY_COMMON, 1000, 0, 0, 0},
			{"charter_forged_sword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"charter_helm", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 119, 0, 180},
			{"charter_jack", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 238, 0, 260},
			{"bell_sigil_castle", ITEM_KEY, WORN_NONE, RARITY_RARE, 1000, 0, 0, 0}, // #1217
			{"bell_sigil_north", ITEM_KEY, WORN_NONE, RARITY_RARE, 1000, 0, 0, 0},
			{"bell_sigil_pool", ITEM_KEY, WORN_NONE, RARITY_RARE, 1000, 0, 0, 0},
			{"verdant_warbow", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450}, // #1339: earned T3
			{"amethyst_rod", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450},
			// #1337: the T2 and T3 accessories, one stat each (accessories_test.cpp)
			{"hale_pendant_t2", ITEM_ARMOUR, WORN_NECKLACE, RARITY_COMMON, 1000, 0, 0, 200},
			{"hale_band_t2", ITEM_ARMOUR, WORN_RING, RARITY_COMMON, 1000, 0, 0, 150},
			{"wind_pendant_t2", ITEM_ARMOUR, WORN_NECKLACE, RARITY_COMMON, 1000, 0, 0, 200},
			{"wind_band_t2", ITEM_ARMOUR, WORN_RING, RARITY_COMMON, 1000, 0, 0, 150},
			{"lamp_pendant_t2", ITEM_ARMOUR, WORN_NECKLACE, RARITY_COMMON, 1000, 0, 0, 200},
			{"lamp_band_t2", ITEM_ARMOUR, WORN_RING, RARITY_COMMON, 1000, 0, 0, 150},
			{"hale_pendant_t3", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 400},
			{"hale_band_t3", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 300},
			{"wind_pendant_t3", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 400},
			{"wind_band_t3", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 300},
			{"lamp_pendant_t3", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 400},
			{"lamp_band_t3", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 300},
			// #1343: the first class kits (light, medium and heavy lines, shields, bows and staffs)
			{"delvers_breeches", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 39, 0, 50},
			{"delvers_wraps", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 26, 0, 40},
			{"delvers_boots", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 26, 0, 40},
			{"scout_hood", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 91, 0, 180},
			{"scout_jerkin", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 182, 0, 260},
			{"scout_leggings", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 68, 0, 150},
			{"scout_gloves", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 46, 0, 120},
			{"scout_boots", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 46, 0, 120},
			{"ringmail_coif", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 68, 0, 60},
			{"ringmail_shirt", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 136, 0, 90},
			{"ringmail_chausses", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 51, 0, 50},
			{"ringmail_mitts", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 34, 0, 40},
			{"ringmail_boots", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 34, 0, 40},
			{"charter_chausses", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 89, 0, 150},
			{"charter_mitts", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 60, 0, 120},
			{"charter_boots", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 60, 0, 120},
			{"duelist_sallet", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 204, 0, 350},
			{"duelist_coat", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 408, 0, 500},
			{"duelist_leggings", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 153, 0, 300},
			{"duelist_gloves", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 102, 0, 250},
			{"duelist_boots", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 102, 0, 250},
			{"pot_helm", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 80, 0, 60},
			{"scale_hauberk", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 160, 0, 130},
			{"scale_tassets", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 60, 0, 50},
			{"plated_gauntlets", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 40, 0, 40},
			{"plated_sabatons", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 40, 0, 40},
			{"charter_great_helm", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 140, 0, 180},
			{"charter_cuirass", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 280, 0, 280},
			{"charter_cuisses", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 105, 0, 150},
			{"charter_gauntlets", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 70, 0, 120},
			{"charter_sabatons", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 70, 0, 120},
			{"wardens_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 60, 0, 200},
			{"delvers_buckler", ITEM_ARMOUR, WORN_SHIELD, RARITY_COMMON, 1000, 0, 0, 90},
			{"charter_heater", ITEM_ARMOUR, WORN_SHIELD, RARITY_COMMON, 1000, 0, 0, 200},
			{"delvers_shortbow", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"charter_longbow", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"lampwood_staff", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"charter_staff", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"wayfarer_mage_head", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 52, 0, 116},
			{"wayfarer_mage_body", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 104, 0, 166},
			{"wayfarer_mage_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 39, 0, 100},
			{"wayfarer_mage_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 26, 0, 83},
			{"wayfarer_mage_feet", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 26, 0, 83},
			{"charter_mage_head", ITEM_ARMOUR, WORN_HEAD, RARITY_COMMON, 1000, 91, 0, 233},
			{"charter_mage_body", ITEM_ARMOUR, WORN_BODY, RARITY_COMMON, 1000, 182, 0, 333},
			{"charter_mage_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_COMMON, 1000, 68, 0, 200},
			{"charter_mage_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_COMMON, 1000, 46, 0, 166},
			{"charter_mage_feet", ITEM_ARMOUR, WORN_FEET, RARITY_COMMON, 1000, 46, 0, 166},
			{"deepwarden_plate_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 340, 0, 466},
			{"deepwarden_plate_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 680, 0, 666},
			{"deepwarden_plate_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 255, 0, 400},
			{"deepwarden_plate_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 170, 0, 333},
			{"deepwarden_plate_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 170, 0, 333},
			{"deepwarden_mail_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 289, 0, 466},
			{"deepwarden_mail_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 578, 0, 666},
			{"deepwarden_mail_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 217, 0, 400},
			{"deepwarden_mail_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 145, 0, 333},
			{"deepwarden_mail_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 145, 0, 333},
			{"deepwarden_mage_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 221, 0, 466},
			{"deepwarden_mage_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 442, 0, 666},
			{"deepwarden_mage_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 166, 0, 400},
			{"deepwarden_mage_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 111, 0, 333},
			{"deepwarden_mage_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 111, 0, 333},
			{"deepwarden_ranger_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 221, 0, 466},
			{"deepwarden_ranger_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 442, 0, 666},
			{"deepwarden_ranger_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 166, 0, 400},
			{"deepwarden_ranger_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 111, 0, 333},
			{"deepwarden_ranger_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 111, 0, 333},
			{"deepwarden_longsword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"deepwarden_shield", ITEM_ARMOUR, WORN_SHIELD, RARITY_RARE, 1000, 0, 0, 533},
			{"deepwarden_warbow", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"deepwarden_staff", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"belfry_plate_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 480, 0, 583},
			{"belfry_plate_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 960, 0, 833},
			{"belfry_plate_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 360, 0, 500},
			{"belfry_plate_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 240, 0, 416},
			{"belfry_plate_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 240, 0, 416},
			{"belfry_mail_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 408, 0, 583},
			{"belfry_mail_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 816, 0, 833},
			{"belfry_mail_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 306, 0, 500},
			{"belfry_mail_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 204, 0, 416},
			{"belfry_mail_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 204, 0, 416},
			{"belfry_mage_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 312, 0, 583},
			{"belfry_mage_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 624, 0, 833},
			{"belfry_mage_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 234, 0, 500},
			{"belfry_mage_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 156, 0, 416},
			{"belfry_mage_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 156, 0, 416},
			{"belfry_ranger_head", ITEM_ARMOUR, WORN_HEAD, RARITY_RARE, 1000, 312, 0, 583},
			{"belfry_ranger_body", ITEM_ARMOUR, WORN_BODY, RARITY_RARE, 1000, 624, 0, 833},
			{"belfry_ranger_legs", ITEM_ARMOUR, WORN_LEGS, RARITY_RARE, 1000, 234, 0, 500},
			{"belfry_ranger_hands", ITEM_ARMOUR, WORN_HANDS, RARITY_RARE, 1000, 156, 0, 416},
			{"belfry_ranger_feet", ITEM_ARMOUR, WORN_FEET, RARITY_RARE, 1000, 156, 0, 416},
			{"belfry_longsword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"belfry_shield", ITEM_ARMOUR, WORN_SHIELD, RARITY_RARE, 1000, 0, 0, 666},
			{"belfry_warbow", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"belfry_staff", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"fieldwork_plate_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 20, 0, 55},
			{"fieldwork_mail_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 17, 0, 55},
			{"fieldwork_ranger_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 13, 0, 55},
			{"fieldwork_mage_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 13, 0, 55},
			{"charter_plate_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 35, 0, 120},
			{"charter_mail_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 30, 0, 120},
			{"charter_ranger_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 23, 0, 120},
			{"charter_mage_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_COMMON, 1000, 23, 0, 120},
			{"deepwarden_plate_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 85, 0, 270},
			{"deepwarden_mail_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 72, 0, 270},
			{"deepwarden_ranger_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 55, 0, 270},
			{"deepwarden_mage_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 55, 0, 270},
			{"hale_pendant_t4", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 400},
			{"hale_band_t4", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 300},
			{"wind_pendant_t4", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 400},
			{"wind_band_t4", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 300},
			{"lamp_pendant_t4", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 400},
			{"lamp_band_t4", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 300},
			{"belfry_plate_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 120, 0, 335},
			{"belfry_mail_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 102, 0, 335},
			{"belfry_ranger_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 78, 0, 335},
			{"belfry_mage_mantle", ITEM_ARMOUR, WORN_BACK, RARITY_RARE, 1000, 78, 0, 335},
			{"hale_pendant_t5", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 500},
			{"hale_band_t5", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 375},
			{"wind_pendant_t5", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 500},
			{"wind_band_t5", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 375},
			{"lamp_pendant_t5", ITEM_ARMOUR, WORN_NECKLACE, RARITY_RARE, 1000, 0, 0, 500},
			{"lamp_band_t5", ITEM_ARMOUR, WORN_RING, RARITY_RARE, 1000, 0, 0, 375},
			{"fieldwork_longsword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"fieldwork_greatsword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"charter_longsword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"charter_greatsword", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"foundry_arming_sword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450},
			{"foundry_greatsword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450},
			{"deepwarden_arming_sword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"deepwarden_greatsword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"belfry_arming_sword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"belfry_greatsword", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"assassin_dagger", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1000, 0, 0, 0},
			{"fieldwork_dagger", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"charter_stiletto", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"foundry_dagger", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450},
			{"deepwarden_dagger", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"belfry_dagger", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"spear_warrior_spear", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1000, 0, 0, 0},
			{"fieldwork_spear", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1020, 0, 0, 100},
			{"charter_partisan", ITEM_WEAPON, WORN_WEAPON, RARITY_COMMON, 1050, 0, 0, 240},
			{"foundry_spear", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1080, 0, 0, 450},
			{"deepwarden_spear", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1120, 0, 0, 600},
			{"belfry_spear", ITEM_WEAPON, WORN_WEAPON, RARITY_RARE, 1150, 0, 0, 750},
			{"issue_quiver", ITEM_ARMOUR, WORN_SHIELD, RARITY_COMMON, 1000, 0, 0, 0}, // #2263: the Ranger's quivers
			{"fieldwork_quiver", ITEM_ARMOUR, WORN_SHIELD, RARITY_COMMON, 1000, 0, 0, 55},
			{"charter_quiver", ITEM_ARMOUR, WORN_SHIELD, RARITY_COMMON, 1000, 0, 0, 120},
			{"foundry_quiver", ITEM_ARMOUR, WORN_SHIELD, RARITY_RARE, 1000, 0, 0, 200},
			{"deepwarden_quiver", ITEM_ARMOUR, WORN_SHIELD, RARITY_RARE, 1000, 0, 0, 270},
			{"belfry_quiver", ITEM_ARMOUR, WORN_SHIELD, RARITY_RARE, 1000, 0, 0, 335},
	};
	ASSERT_EQ(rd.items.items.size(), std::size(want));
	for (size_t i = 0; i < std::size(want); ++i) {
		const ItemDef &it = rd.items.items[i];
		SCOPED_TRACE(want[i].id);
		EXPECT_EQ(it.id, want[i].id) << "file order is def order";
		EXPECT_EQ(it.kind, want[i].kind);
		EXPECT_EQ(it.slot, want[i].slot);
		EXPECT_EQ(it.rarity, want[i].rarity);
		EXPECT_EQ(it.damage_permille, want[i].damage);
		EXPECT_EQ(it.armor, want[i].armor);
		EXPECT_EQ(it.heal, want[i].heal);
		EXPECT_EQ(it.value, want[i].value);
	}
	// #1335: the full T3 kit (the Foundry blade, the barbute, the brigandine and the Warden's limbs) against the free
	// starter: weapon x (1 + rating / 100), about 1.23x (docs/areas/stats-and-weight.md), under T5's 1.5x.
	const ItemsDef &items = rd.items;
	int rating = 0;
	for (const char *id : {"iron_barbute", "wardens_brigandine", "wardens_greaves", "wardens_gauntlets", "wardens_sabatons"}) {
		rating += items.items[items.find(id)].armor;
	}
	EXPECT_EQ(rating, 1140);
	const double edge = items.items[items.find("foundry_blade")].damage_permille / 1000.0 * (1 + rating / 10000.0);
	EXPECT_NEAR(edge, 1.203, 0.001);
	EXPECT_LT(edge, 1.5);
}

TEST(RaidData, TablesAndTheTrader) {
	const World w = raid_world();
	const ItemsDef &items = w.raid_data().items;
	const int common = items.find_table("chest_common");
	const int all = items.find_table("all_items");
	ASSERT_GE(common, 0);
	ASSERT_GE(all, 0);
	const LootTableDef &c = items.tables[common];
	EXPECT_FALSE(c.every_item);
	EXPECT_EQ(c.rolls, 2);
	EXPECT_EQ(c.weight[RARITY_COMMON], 10);
	EXPECT_EQ(c.weight[RARITY_RARE], 2);
	std::vector<int> excluded{items.find("charter_sword"), items.find("foundry_shield")};
	for (const char *id : {"wizard_staff", "wizard_headpiece", "wizard_robes", "archer_bow", "archer_hood", "archer_outfit",
				 "wardens_greaves", "wardens_gauntlets", "wardens_sabatons",
				 "wizard_trousers", "wizard_cuffs", "wizard_boots",
				 "archer_breeches", "archer_bracers", "archer_boots",
				 "test_cloak", "test_necklace", "test_ring",
				 "charter_forged_sword", "charter_helm", "charter_jack", "verdant_warbow", "amethyst_rod", "hale_pendant_t2", "hale_band_t2", "wind_pendant_t2", "wind_band_t2", "lamp_pendant_t2", "lamp_band_t2", "hale_pendant_t3", "hale_band_t3", "wind_pendant_t3", "wind_band_t3", "lamp_pendant_t3", "lamp_band_t3", "delvers_breeches", "delvers_wraps", "delvers_boots", "scout_hood", "scout_jerkin", "scout_leggings", "scout_gloves", "scout_boots", "ringmail_coif", "ringmail_shirt", "ringmail_chausses", "ringmail_mitts", "ringmail_boots", "charter_chausses", "charter_mitts", "charter_boots", "duelist_sallet", "duelist_coat", "duelist_leggings", "duelist_gloves", "duelist_boots", "pot_helm", "scale_hauberk", "scale_tassets", "plated_gauntlets", "plated_sabatons", "charter_great_helm", "charter_cuirass", "charter_cuisses", "charter_gauntlets", "charter_sabatons", "wardens_mantle", "delvers_buckler", "charter_heater", "delvers_shortbow", "charter_longbow", "lampwood_staff", "charter_staff"}) {
		excluded.push_back(items.find(id));
	}
	// The additional mage stock, upper-tier raid drops, the Assassin's daggers, the Spear Warrior's spears and the
	// Ranger's quivers (#2263) are outside the common chest pool.
	for (int def = items.find("wayfarer_mage_head"); def <= items.find("belfry_quiver"); ++def) {
		excluded.push_back(def);
	}
	EXPECT_EQ(c.exclude, excluded);
	EXPECT_TRUE(items.tables[all].every_item);
	EXPECT_EQ(items.sell_rate_permille, 500);
	EXPECT_EQ(items.starting_gold, 300);
	std::vector<std::string> stock;
	for (int d : items.trader_stock) {
		stock.push_back(items.items[d].id);
	}
	EXPECT_EQ(stock, (std::vector<std::string>{"arming_sword", "leather_cap", "delvers_jack", "healing_potion", "charter_forged_sword", "charter_helm", "charter_jack", "foundry_blade", "foundry_shield", "iron_barbute", "wardens_brigandine", "wardens_gauntlets", "wardens_greaves", "wardens_sabatons", "wizard_headpiece", "wizard_robes", "wizard_cuffs", "wizard_trousers", "wizard_boots", "verdant_warbow", "amethyst_rod", "archer_hood", "archer_outfit", "archer_bracers", "archer_breeches", "archer_boots", "delvers_breeches", "delvers_wraps", "delvers_boots", "scout_hood", "scout_jerkin", "scout_leggings", "scout_gloves", "scout_boots", "ringmail_coif", "ringmail_shirt", "ringmail_chausses", "ringmail_mitts", "ringmail_boots", "charter_chausses", "charter_mitts", "charter_boots", "duelist_sallet", "duelist_coat", "duelist_leggings", "duelist_gloves", "duelist_boots", "pot_helm", "scale_hauberk", "scale_tassets", "plated_gauntlets", "plated_sabatons", "charter_great_helm", "charter_cuirass", "charter_cuisses", "charter_gauntlets", "charter_sabatons", "wardens_mantle", "delvers_buckler", "charter_heater", "delvers_shortbow", "charter_longbow", "lampwood_staff", "charter_staff", "wayfarer_mage_head", "wayfarer_mage_body", "wayfarer_mage_legs", "wayfarer_mage_hands", "wayfarer_mage_feet", "charter_mage_head", "charter_mage_body", "charter_mage_legs", "charter_mage_hands", "charter_mage_feet", "fieldwork_plate_mantle", "fieldwork_mail_mantle", "charter_plate_mantle", "charter_mail_mantle", "fieldwork_ranger_mantle", "charter_ranger_mantle", "fieldwork_mage_mantle", "charter_mage_mantle", "fieldwork_longsword", "fieldwork_greatsword", "charter_longsword", "charter_greatsword", "foundry_arming_sword", "foundry_greatsword"})); // #1339, #1343
}

TEST(RaidData, TheRules) {
	const World w = raid_world();
	const RaidRulesDef &r = w.raid_data().rules;
	EXPECT_EQ(r.bag_slots, 50);
	EXPECT_EQ(r.stash_slots, 240);
	EXPECT_EQ(r.container_slots, 16);
	EXPECT_FLOAT_EQ(r.loot_reach_m, 2.5f);
	EXPECT_EQ(r.timer_ticks, 72000) << "a level without a raid block uses no preset";
	EXPECT_EQ(r.seam.channel_ticks, 300);
	EXPECT_EQ(r.seam.open_ticks, 1200);
	EXPECT_EQ(r.seam.shut_ticks, 7200);
	EXPECT_EQ(r.seam.first_tear_tick, 18000);
	EXPECT_FLOAT_EQ(r.seam.reach_m, 2.5f);
	EXPECT_FLOAT_EQ(r.seam.extract_radius_m, 1.5f);
	EXPECT_FLOAT_EQ(r.seam.sound_m, 150.0f);
	EXPECT_FLOAT_EQ(r.seam.light_m, 0.0f);
	EXPECT_EQ(r.presets, (std::vector<std::string>{"loop_short", "loop_test", "normal", "test"}));
	EXPECT_FALSE(w.raid_data().level.has_raid);
	EXPECT_FALSE(w.raid_data().tuned);
}

TEST(RaidData, ALevelsRaidBlockAndItsPreset) {
	World w = raid_world();
	std::string err;
	ASSERT_TRUE(w.load_arena(raid_level("test").dump(), err)) << err;
	const RaidData &rd = w.raid_data();
	ASSERT_TRUE(rd.level.has_raid);
	EXPECT_FLOAT_EQ(rd.level.seams[1].x, 10.0f);
	EXPECT_FLOAT_EQ(rd.level.seams[1].yaw_deg, 90.0f);
	ASSERT_EQ(rd.level.chests.size(), 2u);
	EXPECT_EQ(rd.level.chests[0].table_id, rd.items.find_table("all_items"));
	EXPECT_EQ(rd.level.chests[1].table_id, rd.items.find_table("chest_common"));
	EXPECT_EQ(rd.rules.timer_ticks, 10800) << "the test preset: a 3-minute raid";
	EXPECT_EQ(rd.rules.seam.first_tear_tick, 0) << "the test preset: seams from second 0";
	EXPECT_EQ(rd.rules.seam.channel_ticks, 300) << "what the preset leaves stays";
	ASSERT_NE(tunable(w, "raid.timer_ticks"), nullptr);
	EXPECT_EQ(tunable(w, "raid.timer_ticks")->def, 10800) << "the default is poses/ with the level's preset";
	EXPECT_FALSE(rd.tuned);
	EXPECT_FALSE(w.data().arena.has_exit);

	// #1854: the loop's playtest raids, 8 minutes with the first tear at minute 2 and 12 with it at minute 3.
	ASSERT_TRUE(w.load_arena(raid_level("loop_short").dump(), err)) << err;
	EXPECT_EQ(w.raid_data().rules.timer_ticks, 28800);
	EXPECT_EQ(w.raid_data().rules.seam.first_tear_tick, 7200);
	ASSERT_TRUE(w.load_arena(raid_level("loop_test").dump(), err)) << err;
	EXPECT_EQ(w.raid_data().rules.timer_ticks, 43200);
	EXPECT_EQ(w.raid_data().rules.seam.first_tear_tick, 10800);
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 300) << "every other number normal's";

	// The normal preset, then a level without a raid block: the rules come back.
	ASSERT_TRUE(w.load_arena(raid_level("normal").dump(), err)) << err;
	EXPECT_EQ(w.raid_data().rules.timer_ticks, 72000);
	ASSERT_TRUE(w.load_arena(read_text(poses_path("arena.json")), err)) << err;
	EXPECT_FALSE(w.raid_data().level.has_raid);
	EXPECT_EQ(w.raid_data().rules.seam.first_tear_tick, 18000);
}

TEST(RaidData, ALevelWithRaidAndExitIsRefused) {
	World w = raid_world();
	std::string err;
	ASSERT_TRUE(w.load_arena(raid_level().dump(), err)) << err;
	json both = raid_level();
	both["exit"] = json{{"min", {-2, -2}}, {"max", {2, 2}}};
	EXPECT_FALSE(w.load_arena(both.dump(), err));
	EXPECT_NE(err.find("exit"), std::string::npos) << err;
	EXPECT_TRUE(w.raid_data().level.has_raid) << "the old level stays";
	EXPECT_EQ(w.raid_data().level.chests.size(), 2u);

	json two_seams = raid_level();
	two_seams["raid"]["seams"].erase(2);
	EXPECT_FALSE(w.load_arena(two_seams.dump(), err));
	json bad_table = raid_level();
	bad_table["raid"]["chests"][0]["table"] = "no_such_table";
	EXPECT_FALSE(w.load_arena(bad_table.dump(), err));
	EXPECT_NE(err.find("no_such_table"), std::string::npos) << err;
	json bad_preset = raid_level("no_such_preset");
	EXPECT_FALSE(w.load_arena(bad_preset.dump(), err));
	json bad_key = raid_level();
	bad_key["raid"]["timer"] = 5;
	EXPECT_FALSE(w.load_arena(bad_key.dump(), err));
	json too_many = raid_level();
	for (int i = 0; i < kMaxChests; ++i) {
		too_many["raid"]["chests"].push_back(json{{"x", 0}, {"z", 0}, {"table", "chest_common"}});
	}
	EXPECT_FALSE(w.load_arena(too_many.dump(), err));
}

TEST(RaidData, PosesValuesAreProgrammable) {
	World w = raid_world();
	std::string err;
	json raid = json::parse(read_text(poses_path("raid.json")));
	raid["seam"]["channel_ticks"] = 120;
	raid["bag_slots"] = 8;
	ASSERT_TRUE(w.load_raid(raid.dump(), err)) << err;
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 120);
	EXPECT_EQ(w.raid_data().rules.bag_slots, 8);
	EXPECT_EQ(tunable(w, "raid.seam.channel_ticks")->def, 120);

	json items = json::parse(read_text(poses_path("items.json")));
	items["items"][1]["value"] = 130;
	items["items"][2]["stats"]["damage"] = 1070; // #1335: within tier 3's cap of 1080
	ASSERT_TRUE(w.load_items(items.dump(), err)) << err;
	EXPECT_EQ(w.raid_data().items.items[1].value, 130);
	EXPECT_EQ(w.raid_data().items.items[2].damage_permille, 1070);

	// Past the layout, or a kind in the wrong slot: refused, the old data stays.
	raid["bag_slots"] = kMaxBagSlots + 1;
	EXPECT_FALSE(w.load_raid(raid.dump(), err));
	EXPECT_EQ(w.raid_data().rules.bag_slots, 8);
	items["items"][0]["slot"] = "head";
	EXPECT_FALSE(w.load_items(items.dump(), err));
	items["items"][0]["slot"] = "weapon";
	items["items"][0]["stats"] = json{{"armor", 90}};
	EXPECT_FALSE(w.load_items(items.dump(), err));
	json bad_preset = json::parse(read_text(poses_path("raid.json")));
	bad_preset["presets"]["test"]["seam"]["channel_ticks"] = 0;
	EXPECT_FALSE(w.load_raid(bad_preset.dump(), err)) << "every preset is checked, not only the level's";
}

TEST(RaidData, OverridesAndTunables) {
	World w = raid_world();
	std::string err;
	// Every number in both files is a tunable, with its default, but items.json's drops (#928): their chances sit in
	// lists, which are not tunables.
	json items_file = json::parse(read_text(poses_path("items.json")));
	items_file.erase("drops");
	for (const char *list : {"weapon_bonus_permille", "heavy_armor", "hp_bonus_permille", "guard_saving_permille"}) {
		items_file["gear_tiers"].erase(list); // #1335: the tier budgets are lists too
	}
	items_file["gear_tiers"]["accessories"].erase("resource_scale_permille"); // #1337: a list too
	json raid_file = json::parse(read_text(poses_path("raid.json")));
	raid_file["bulk"].erase("bands"); // #1334: the bulk bands are a list too
	const int numbers = count_numbers(raid_file) + count_numbers(items_file);
	EXPECT_EQ(static_cast<int>(w.raid_tunables().size()), numbers);
	for (const char *key : {"raid.seam.channel_ticks", "raid.seam.sound_m", "raid.timer_ticks", "raid.bag_slots",
				 "items.items.arming_sword.value", "items.items.foundry_blade.stats.damage",
				 "items.items.healing_potion.stats.heal", "items.sell_rate_permille", "items.starting_gold",
				 "items.tables.chest_common.weights.rare"}) {
		EXPECT_NE(tunable(w, key), nullptr) << key;
	}
	EXPECT_EQ(w.raid_tunables().front().key.rfind("raid.", 0), 0u) << "raid.json's first, then items.json's";

	ASSERT_TRUE(w.load_raid_overrides(
			R"({"raid": {"seam": {"channel_ticks": 60.0}}, "items": {"items": {"arming_sword": {"value": 150}},
			    "sell_rate_permille": 400}})",
			err))
			<< err;
	EXPECT_TRUE(w.raid_data().tuned);
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 60) << "60.0 stays an integer";
	EXPECT_EQ(w.raid_data().items.items[1].value, 150);
	EXPECT_EQ(w.raid_data().items.sell_rate_permille, 400);
	const RaidTunable *ch = tunable(w, "raid.seam.channel_ticks");
	ASSERT_NE(ch, nullptr);
	EXPECT_EQ(ch->value, 60);
	EXPECT_EQ(ch->def, 300);
	EXPECT_EQ(tunable(w, "items.items.arming_sword.value")->value, 150);

	// A reload of poses/ keeps the override over the new values; a bad override changes nothing.
	ASSERT_TRUE(load_pose_dir(w, repo_dir::poses(), err)) << err;
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 60);
	for (const char *bad : {R"({"raid": {"seam": {"chanel_ticks": 60}}})", R"({"raid": {"seam": {"channel_ticks": 0}}})",
				 R"({"raid": {"seam": {"channel_ticks": 1.5}}})", R"({"raid": {"worn_slots": ["head"]}})",
				 R"({"items": {"items": {"no_such_item": {"value": 1}}}})", R"({"items": {"items": {"bell_relic": {"kind": "weapon"}}}})",
				 R"({"raid": {"presets": {"test": {"timer_ticks": 1}}}})", R"({"other": {}})", R"([1])"}) {
		EXPECT_FALSE(w.load_raid_overrides(bad, err)) << bad;
		EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 60) << bad;
	}
	ASSERT_TRUE(w.load_raid_overrides("", err)) << err;
	EXPECT_FALSE(w.raid_data().tuned);
	EXPECT_EQ(w.raid_data().rules.seam.channel_ticks, 300);
	EXPECT_EQ(w.raid_data().items.items[1].value, 100);
}

TEST(RaidData, OverflowedAnchorCoordinatesKeepPreviousLevel) {
	World w = raid_world();
	std::string err;
	const json valid = raid_level();
	ASSERT_TRUE(w.load_arena(valid.dump(), err)) << err;
	for (const char *kind : {"seams", "chests"}) {
		for (const char *field : {"x", "z", "yaw_deg"}) {
			for (double value : {1e100, -1e100}) {
				json bad = valid;
				bad["raid"][kind][0][field] = value;
				EXPECT_FALSE(w.load_arena(bad.dump(), err)) << kind << field << value;
				EXPECT_NE(err.find("finite"), std::string::npos) << err;
				EXPECT_EQ(w.raid_data().level.seams[0].z, -10);
				EXPECT_EQ(w.raid_data().level.chests[0].spot.x, 2);
			}
		}
	}
}

TEST(RaidState, ItsOwnStateAndChecksum) {
	World w = make_world();
	const RaidState &rs = w.raid_state();
	EXPECT_EQ(sizeof(RaidState), kRaidStateSize);
	EXPECT_EQ(rs.players[0].worn[WORN_WEAPON].def, -1) << "every slot starts empty";
	EXPECT_EQ(rs.players[kMaxPlayers - 1].bag[kMaxBagSlots - 1].owner, -1);
	EXPECT_EQ(rs.players[3].channel_seam, -1);
	EXPECT_EQ(rs.seams[2].phase, SEAM_DORMANT);
	EXPECT_EQ(rs.chests[0].active, 0);

	const uint64_t combat = w.checksum();
	const uint64_t raid = w.raid_checksum();
	RaidState changed = w.raid_snapshot();
	changed.chests[0].items[0] = ItemRef{3, ITEM_FOUND_IN_RAID, -1, 0};
	w.raid_restore(changed);
	EXPECT_NE(w.raid_checksum(), raid);
	EXPECT_EQ(w.checksum(), combat) << "the raid's state is not in the combat checksum";
	steps(w, 30);
	EXPECT_EQ(w.raid_state().chests[0].items[0].def, 3) << "no rule touches it yet";
	EXPECT_EQ(memcmp(&w.raid_state(), &changed, sizeof(RaidState)), 0);
}

TEST(RaidState, RaidActionsAreCheckedAndDropped) {
	World w = make_world();
	const uint64_t t = w.tick() + 1;
	RaidAction take;
	take.op = RAID_TAKE;
	take.place = PLACE_CHEST;
	take.index = 0;
	take.slot = 3;
	EXPECT_TRUE(w.push_raid_action(t, P, take));
	EXPECT_FALSE(w.push_raid_action(w.tick(), P, take)) << "a tick already run";
	EXPECT_FALSE(w.push_raid_action(w.tick() + kInputRing, P, take)) << "past the input window";
	EXPECT_FALSE(w.push_raid_action(t, kMaxActors, take));
	RaidAction bad = take;
	bad.op = RAID_OP_COUNT;
	EXPECT_FALSE(w.push_raid_action(t, P, bad));
	bad = take;
	bad.index = kMaxChests;
	EXPECT_FALSE(w.push_raid_action(t, P, bad));
	bad = take;
	bad.place = PLACE_WORN;
	bad.index = kWornSlots;
	EXPECT_FALSE(w.push_raid_action(t, P, bad));
	bad = take;
	bad.slot = std::max(kMaxBagSlots, kMaxContainerSlots); // past a chest's slots (take reads a container slot)
	EXPECT_FALSE(w.push_raid_action(t, P, bad));
	RaidAction tear;
	tear.op = RAID_TEAR;
	tear.seam = kSeams;
	EXPECT_FALSE(w.push_raid_action(t, P, tear));
	tear.seam = 1;
	EXPECT_TRUE(w.push_raid_action(t, P, tear));

	// The ring holds kRaidActionRing; after the tick they are dropped and the ring is free again.
	int pushed = 2;
	while (w.push_raid_action(t + 1, D, take)) {
		++pushed;
	}
	EXPECT_EQ(pushed, kRaidActionRing);
	steps(w, 2);
	int again = 0;
	while (w.push_raid_action(w.tick() + 1, D, take)) {
		++again;
	}
	EXPECT_EQ(again, kRaidActionRing);
	World plain = make_world();
	steps(plain, 2);
	EXPECT_EQ(w.checksum(), plain.checksum()) << "raid actions move no combat checksum";
}

TEST(RaidState, EventNames) {
	for (int e = 0; e < EV_COUNT; ++e) {
		ASSERT_NE(event_name(e), nullptr) << e;
		EXPECT_STRNE(event_name(e), "") << e;
	}
	EXPECT_STREQ(event_name(EV_ITEM), "item");
	EXPECT_STREQ(event_name(EV_RAID_END), "raid_end");
	EXPECT_STREQ(item_refusal_name(REFUSE_OVER), "over");
	EXPECT_STREQ(item_refusal_name(REFUSE_EARLY), "early");
	EXPECT_STREQ(item_refusal_name(REFUSE_BUSY), "busy");
	EXPECT_STREQ(item_refusal_name(REFUSE_SHUT), "shut");
	EXPECT_STREQ(item_refusal_name(REFUSE_DOWNED), "downed");     // #836
	EXPECT_STREQ(item_refusal_name(REFUSE_NOT_DOWN), "not_down"); // #836
	EXPECT_STREQ(item_refusal_name(REFUSE_UNREVEALED), "unrevealed"); // #1010
	EXPECT_STREQ(item_refusal_name(REFUSE_ONE_SIGIL), "one_sigil");   // #1209
	EXPECT_STREQ(item_refusal_name(REFUSE_STACK), "stack");           // #1353
	EXPECT_STREQ(item_refusal_name(REFUSE_WRONG_CLASS), "wrong_class");
	EXPECT_STREQ(item_refusal_name(REFUSE_SAFE_SLOT), "safe_slot"); // #1999
	for (int reason = REFUSE_REACH; reason <= REFUSE_SAFE_SLOT; ++reason) {
		EXPECT_STRNE(item_refusal_name(reason), "");
	}
	EXPECT_STREQ(item_refusal_name(-1), "");
	EXPECT_STREQ(item_refusal_name(REFUSE_SAFE_SLOT + 1), "");
	EXPECT_STREQ(channel_end_name(CHANNEL_KO), "ko");
	EXPECT_EQ(raid_item_detail(PLACE_CHEST, 2, PLACE_BAG, 5), (PLACE_CHEST << 24) | (2 << 16) | (PLACE_BAG << 8) | 5);
}

TEST(RaidScript, TheRaidListAndTuningParse) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"spawn": ["player"], "inputs": [],
		"raid": [{"tick": 9, "actor": 0, "op": "tear", "seam": 2},
		         {"tick": 4, "actor": 0, "op": "take", "from": "chest:1", "slot": 3, "notes": "first"},
		         {"tick": 5, "actor": 0, "op": "equip", "from": "bag:3"},
		         {"tick": 6, "actor": 0, "op": "drop", "from": "worn:head"}],
		"tuning": {"raid": {"seam": {"channel_ticks": 60}}}})",
			s, err))
			<< err;
	ASSERT_EQ(s.raid.size(), 4u);
	EXPECT_EQ(s.raid[0].tick, 4u) << "sorted by tick";
	EXPECT_EQ(s.raid[0].action.op, RAID_TAKE);
	EXPECT_EQ(s.raid[0].action.place, PLACE_CHEST);
	EXPECT_EQ(s.raid[0].action.index, 1);
	EXPECT_EQ(s.raid[0].action.slot, 3);
	EXPECT_EQ(s.raid[1].action.slot, -1) << "no slot: the first free one";
	EXPECT_EQ(s.raid[2].action.place, PLACE_WORN);
	EXPECT_EQ(s.raid[2].action.index, WORN_HEAD);
	EXPECT_EQ(s.raid[3].action.op, RAID_TEAR);
	EXPECT_EQ(s.raid[3].action.seam, 2);
	EXPECT_EQ(s.ticks, 9u + 120u) << "the last raid tick counts toward the default length";
	EXPECT_EQ(json::parse(s.tuning), json::parse(R"({"raid": {"seam": {"channel_ticks": 60}}})"));

	for (const char *bad : {R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "loot", "from": "chest:0"}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "take"}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "take", "from": "chest:32"}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "take", "from": "chest:-1"}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "take", "from": "worn:tail"}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "take", "from": "bag:1", "seam": 0}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "tear"}]})",
				 R"({"inputs": [], "raid": [{"tick": 3, "actor": 0, "op": "tear", "seam": 3}]})",
				 R"({"inputs": [], "raid": [{"tick": 0, "actor": 0, "op": "tear", "seam": 0}]})",
				 R"({"inputs": [], "raid": [{"actor": 0, "op": "tear", "seam": 0, "x": 1}]})",
				 R"({"inputs": [], "tuning": [1]})"}) {
		EXPECT_FALSE(parse_script(bad, s, err)) << bad;
	}
}

// Done when (#601): a script with a raid list, on a raid level, prints the same checksum as without it; the
// raid's own checksum is the same too, since no rule acts on the list yet. A tuning loads before the spawn.
TEST(RaidScript, ARaidListMovesNoChecksum) {
	const char *base = R"({"spawn": ["player", "dummy"], "ticks": 240, "inputs": [
		{"tick": 10, "actor": 0, "move": [0, -1]},
		{"tick": 40, "actor": 0, "move": [0, 0], "commands": ["LIGHT"]},
		{"tick": 70, "actor": 0, "commands": ["LIGHT"]},
		{"tick": 100, "actor": 0, "commands": ["GUARD", "GUARD_RELEASE"]}])";
	const std::string plain_text = std::string(base) + "}";
	const std::string raid_text = std::string(base) + R"(,
		"raid": [{"tick": 1, "actor": 0, "op": "open", "from": "chest:0"},
		         {"tick": 20, "actor": 0, "op": "take", "from": "chest:0"},
		         {"tick": 20, "actor": 1, "op": "tear", "seam": 0},
		         {"tick": 50, "actor": 0, "op": "equip", "from": "bag:0"},
		         {"tick": 80, "actor": 0, "op": "drop", "from": "worn:weapon"}],
		"tuning": {"raid": {"seam": {"channel_ticks": 60}}}})";
	Script plain;
	Script raid;
	std::string err;
	ASSERT_TRUE(parse_script(plain_text, plain, err)) << err;
	ASSERT_TRUE(parse_script(raid_text, raid, err)) << err;

	const auto run = [&](const Script &s, bool raid_level_on, uint64_t &combat, uint64_t &raid_sum, std::string &stats) {
		World w;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		if (raid_level_on) {
			json level = json::parse(read_text(poses_path("arena.json")));
			level["raid"] = raid_level()["raid"];
			ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
		}
		ASSERT_TRUE(run_script(w, s, err)) << err;
		combat = w.checksum();
		raid_sum = w.raid_checksum();
		stats = stats_json(w);
		EXPECT_EQ(w.raid_data().tuned, !s.tuning.empty());
	};
	uint64_t c_plain = 0, r_plain = 0, c_raid = 0, r_raid = 0, c_court = 0, r_court = 0, c_court_raid = 0,
			 r_court_raid = 0;
	std::string st_plain, st_raid, st_court, st_court_raid;
	run(plain, true, c_plain, r_plain, st_plain);
	run(raid, true, c_raid, r_raid, st_raid);
	run(plain, false, c_court, r_court, st_court);
	run(raid, false, c_court_raid, r_court_raid, st_court_raid);
	EXPECT_EQ(c_raid, c_plain) << "the raid list moves no combat checksum";
	EXPECT_NE(r_raid, r_plain) << "the raid's rules act on the raid list (#602's take): only the raid checksum moves";
	EXPECT_EQ(c_court, c_plain) << "the raid block (court plus seams and chests) moves no combat checksum";
	EXPECT_EQ(c_court_raid, c_court);
	EXPECT_TRUE(json::parse(st_plain).contains("raid_checksum")) << "a raid level's stats";
	EXPECT_FALSE(json::parse(st_court).contains("raid_checksum"))
			<< "no raid block: the stats line is the same as before #601";
}
