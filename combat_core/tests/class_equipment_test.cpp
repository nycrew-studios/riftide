// #811/#812: new items use existing equip rules; developer grants cannot change ordinary loot or old replays.
#include "repo_dir.h"
#include "test_util.h"
#include <algorithm>

using namespace combat;
using namespace combat::test;

TEST(ClassEquipment, BothSetsReplayEquipUnequipAndRestore) {
	uint64_t checksum = 0;
	for (int attempt = 0; attempt < 2; ++attempt) {
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/raid_loot.json"), err)) << err;
		Script script;
		ASSERT_TRUE(parse_script(read_text(repo_dir::repo() + "/game/tests/scripts/class_equipment.json"), script, err)) << err;
		ASSERT_TRUE(spawn_script(w, script, err)) << err;
		while (w.tick() < script.ticks) {
			apply_script_tick(w, script, w.tick() + 1);
			ASSERT_TRUE(w.step()) << w.last_error();
			for (const auto &event : w.drain_events()) {
				EXPECT_NE(event.type, EV_ITEM_REFUSED);
			}
		}
		const char *ids[2][3] = {{"wizard_staff", "wizard_headpiece", "wizard_robes"}, {"archer_bow", "archer_hood", "archer_outfit"}};
		for (int player = 0; player < 2; ++player) {
			for (int slot = 0; slot < 3; ++slot) {
				EXPECT_EQ(w.raid_state().players[player].worn[slot].def, w.raid_data().items.find(ids[player][slot]));
				EXPECT_EQ(w.raid_state().players[player].bag[slot].def, -1);
			}
			EXPECT_EQ(w.raid_state().players[player].worn[WORN_SHIELD].def, -1);
			EXPECT_EQ(actor(w, player).damage_permille, 1000);
			// #1335 (decisions.md 2026-11-18): real T3 light pieces, head 1.56 and body 3.12: 10000000 / 10468.
			EXPECT_EQ(actor(w, player).armour_permille, 955);
		}
		if (attempt == 0) {
			checksum = w.raid_checksum();
		} else {
			EXPECT_EQ(w.raid_checksum(), checksum);
		}
	}
}

TEST(ClassEquipment, EveryItemExclusionsAreOrderedAndDuplicateSafe) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json data = json::parse(read_text(repo_dir::poses() + "/items.json"));
	data["tables"]["all_items"]["exclude"].push_back("arming_sword");
	data["tables"]["all_items"]["exclude"].push_back("arming_sword");
	ASSERT_TRUE(w.load_items(data.dump(), err)) << err;
	ASSERT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/raid_loot.json"), err)) << err;
	ASSERT_GE(w.spawn("player"), 0);
	steps(w, 1);
	const auto &items = w.raid_data().items;
	const auto &table = items.tables[items.find_table("all_items")];
	EXPECT_EQ(table.eligible_count(items.items), 12);
	EXPECT_EQ(w.raid_state().chests[0].items[0].def, items.find("charter_sword"));
	EXPECT_EQ(w.raid_state().chests[0].items[1].def, items.find("foundry_blade"));
	EXPECT_EQ(w.raid_state().chests[0].items[11].def, items.find("foundry_shield"));
	EXPECT_EQ(w.raid_state().chests[0].items[12].def, -1);
}

TEST(ClassEquipment, EachCatalogItemEnforcesItsClassOnSpawnAndInBothHands) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/raid_loot.json"), err)) << err;
	const auto &items = w.raid_data().items.items;
	const auto initial_state = w.snapshot();
	const auto initial_raid = w.raid_snapshot();
	const json classes = json::parse(read_text(repo_dir::poses() + "/expedition/classes.json"))["classes"];
	for (const auto &cls : classes) {
		const std::string kind = cls.at("kind");
		const std::string key = cls.at("id");
		for (size_t i = 0; i < items.size(); ++i) {
			const auto &item = items[i];
			if (item.slot < 0) {
				continue;
			}
			const bool eligible = item.equipment_class == "any" || item.equipment_class == key;
			for (int slot = 0; slot < kWornSlots; ++slot) {
				if (!worn_fits(item.slot, slot)) {
					continue;
				}
				SCOPED_TRACE(key + "/" + item.id + "/" + std::to_string(slot));
				Loadout loadout;
				loadout.worn[slot] = static_cast<int>(i);
				const int actor = w.spawn(kind, -1, loadout);
				ASSERT_EQ(actor >= 0, eligible) << w.last_error();
				if (actor >= 0) {
					w.restore(initial_state);
					w.raid_restore(initial_raid);
					w.drain_events();
				}
			}
		}
	}
}
