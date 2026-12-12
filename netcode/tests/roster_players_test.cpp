// SPEC-0030 AC-1/3. Exercise both ends of the lobby roster and the real raid snapshot.
#include "raid_rig.h"

#include "net/roster_players.h"
#include "net/saves.h"

#include "combat/replay.h"
#include "combat/stacks.h"
#include "repo_dir.h"

namespace net {
namespace {

using nlohmann::json;

void rolled_kit(Roster &roster) {
	SavedKit kit;
	// Explicit false overrides the old found flag. The packed item has only the old flag.
	kit.worn = {SavedItem{"fieldwork_longsword", true, 1, 31, 5, 1, 3, 3, {1, 2, 7}, true, false}};
	kit.bag = {std::nullopt, SavedItem{"fieldwork_longsword", true, 1, 32, 4, 2, 4, 0, {3, 5, 6}},
			std::nullopt, SavedItem{"healing_potion", false, 2, 33}, std::nullopt};
	const json loadout = roster_loadout(kit, {"weapon"});
	const auto &items = loadout.at("items");
	EXPECT_EQ(items.at("bag"), json::array({nullptr, "fieldwork_longsword", nullptr, "healing_potion*2"}));
	EXPECT_EQ(items.at("uids").at("bag"), json::array({0, 32, 0, 33}));
	const auto &meta = items.at("meta").at("bag");
	ASSERT_EQ(meta.size(), 4u);
	EXPECT_EQ(meta[0], json::object());
	EXPECT_EQ(meta[2], json::object());
	EXPECT_EQ(meta[3], json::object());

	const auto players = json::array({
			json{{"name", "ana"}, {"ticket", 101u}, {"team", 1}, {"at", {0, -12, 0}}, {"loadout", loadout}},
			json{{"name", "bo"}, {"ticket", 202u}, {"team", 2}, {"at", {6, -12, 0}}},
	});
	roster.level_file = "netcode/tests/fixtures/levels/raid_test.json";
	roster.director.clear();
	roster.players.clear();
	auto world = std::make_unique<combat::World>();
	std::string err;
	ASSERT_TRUE(load_raid_world(*world, roster.texts, roster.level, roster.seed, err)) << err;
	ASSERT_TRUE(read_roster_players(players, *world, roster, err)) << err;
}

void expect_kit(const combat::World &world) {
	const auto &kit = world.raid_state().players[0];
	const auto &weapon = kit.worn[combat::WORN_WEAPON];
	const auto &packed = kit.bag[1];
	EXPECT_EQ(weapon.def, world.raid_data().items.find("fieldwork_longsword"));
	EXPECT_EQ(weapon.uid, 31u);
	EXPECT_EQ(weapon.rarity, 5);
	EXPECT_EQ(weapon.lives_remaining, 1);
	EXPECT_EQ(weapon.max_lives, 3);
	EXPECT_EQ(weapon.mythic_passive_id, 3);
	EXPECT_EQ(weapon.perks[0], 1);
	EXPECT_EQ(weapon.perks[1], 2);
	EXPECT_EQ(weapon.perks[2], 7);
	EXPECT_FALSE(combat::item_extracted(weapon));
	EXPECT_LT(kit.bag[combat::kSafeBagSlot].def, 0);
	EXPECT_EQ(packed.def, weapon.def);
	EXPECT_EQ(packed.uid, 32u);
	EXPECT_EQ(packed.rarity, 4);
	EXPECT_EQ(packed.lives_remaining, 2);
	EXPECT_EQ(packed.max_lives, 4);
	EXPECT_EQ(packed.mythic_passive_id, 0);
	EXPECT_EQ(packed.perks[0], 3);
	EXPECT_EQ(packed.perks[1], 5);
	EXPECT_EQ(packed.perks[2], 6);
	EXPECT_TRUE(combat::item_extracted(packed));
	EXPECT_EQ(packed.flags & combat::ITEM_FOUND_IN_RAID, 0);
	EXPECT_LT(kit.bag[2].def, 0);
	EXPECT_EQ(kit.bag[3].uid, 33u);
	EXPECT_EQ(combat::item_count(kit.bag[3]), 2);
}

TEST(RosterPlayers, RolledEquipmentKeepsSlotsThroughSpawnRejoinAndReplay) {
	testrig::Rig rig("80", rolled_kit);
	ASSERT_FALSE(HasFatalFailure());
	const auto stand = [](uint64_t) { return LocalInput{}; };
	auto &first = rig.add(101, stand, 0);
	rig.add(202, stand, 7000);
	rig.run_until_host_at(300);
	ASSERT_TRUE(first.session->ready());
	expect_kit(rig.host.world());
	expect_kit(first.session->confirmed_world());

	rig.cut(0);
	rig.run_until_host_at(900);
	std::string err;
	ASSERT_TRUE(rig.host.reissue("ana", 303, err)) << err;
	auto &back = rig.add(303, stand, rig.clock.now_us());
	rig.run_until_confirmed(1200, 20000);
	ASSERT_GE(back.session->confirmed_tick(), 1200u);
	EXPECT_EQ(back.session->counters().mismatches, 0u);
	expect_kit(back.session->confirmed_world());

	std::string text;
	ASSERT_TRUE(rig.host.recording_script(text, err)) << err;
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto replay = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*replay, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*replay, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*replay, script, err)) << err;
	ASSERT_TRUE(combat::verify_script_checksums(*replay, script, err)) << err;
	EXPECT_EQ(replay->raid_checksum(), rig.host.world().raid_checksum());
	expect_kit(*replay);
}

} // namespace
} // namespace net
