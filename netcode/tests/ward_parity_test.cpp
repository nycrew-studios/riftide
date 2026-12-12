// SPEC-0031 AC-1/2/4. Check Ward Shrine XP from account purchase through settlement and replay.
#include "raid_rig.h"
#include "combat/replay.h"
#include "combat/stacks.h"
#include "net/account.h"
#include "net/raid_log_file.h"
#include "net/roster_players.h"
#include "net/saves.h"

#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <unistd.h>
#include <utility>

namespace net {
namespace {
using nlohmann::json;
namespace fs = std::filesystem;

struct WardParity : ::testing::Test {
	const fs::path dir = fs::temp_directory_path() / ("combat_ward_" + std::to_string(getpid()));
	void TearDown() override { fs::remove_all(dir); }

	void check(int tier, bool death) {
		SCOPED_TRACE(testing::Message() << "tier=" << tier << ", death=" << death);
		std::string err;
		SaveRules rules;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		const auto root = dir / (death ? "death" : "extract") / std::to_string(tier);
		FileSaveStore store(root.string(), rules, [] { return int64_t{1794524400}; });
		store.open("ana");
		const auto read = [&] { return json::parse(std::ifstream(root / "ana.json"), nullptr, false); };
		json save = read();
		ASSERT_FALSE(save.is_discarded());
		save["gold"] = 2000;
		save["stash"] = json::array();
		save["kit"]["bag"] = json::array();
		for (int i = 0; i < 3; ++i) {
			save["kit"]["bag"].push_back({{"id", "gilded_seal"}, {"fir", false}});
		}
		std::ofstream(root / "ana.json") << save.dump();
		for (int i = 1; i < tier; ++i) {
			const AccountOp upgrade{"upgrade_station", R"({"station":"ward_shrine"})"};
			ASSERT_EQ(store.account("ana", read()["rev"].get<uint64_t>(), i, upgrade), "");
		}
		const auto upgraded = read();
		EXPECT_EQ(upgraded["hideout_ward_shrine"], tier);
		EXPECT_EQ(upgraded["safe_pocket_slots"], tier);
		EXPECT_EQ(upgraded["gold"], tier == 1 ? 2000 : tier == 2 ? 1500 : 0);

		SavedKit kit;
		ASSERT_TRUE(store.escrow("ana", 79, kit, err)) << err;
		EXPECT_EQ(kit.ward_tier, tier);
		auto world = std::make_unique<combat::World>();
		Roster roster;
		roster.seed = 101;
		roster.texts = testrig::pose_texts();
		ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_loot.json",
				roster.level, err)) << err;
		ASSERT_TRUE(load_raid_world(*world, roster.texts, roster.level, roster.seed, err)) << err;
		const auto loadout = roster_loadout(kit, rules.fields[rules.kit].worn);
		const auto players = json::array({json{{"name", "ana"}, {"ticket", 101u}, {"team", 1},
				{"at", {0, 0, 0}}, {"loadout", loadout}}});
		ASSERT_TRUE(read_roster_players(players, *world, roster, err)) << err;
		ASSERT_TRUE(start_raid_world(*world, roster, err)) << err;
		ASSERT_TRUE(world->step());
		EXPECT_EQ(world->raid_state().players[0].ward_tier, tier);
		EXPECT_EQ(world->xp_result(0).loot, 0);
		auto raid = world->raid_snapshot();
		const auto uid = raid.players[0].bag[0].uid;
		ASSERT_NE(uid, 0u);
		auto &chest = raid.chests[0].items;
		const int potion = world->raid_data().items.find("healing_potion");
		ASSERT_GE(potion, 0);
		for (auto &item : chest) {
			if (item.def == potion) {
				std::swap(chest[0], item);
				break;
			}
		}
		auto &stack = chest[0];
		ASSERT_EQ(stack.def, potion);
		combat::set_item_count(stack, 3);
		world->raid_restore(raid);
		const auto act = [&](combat::RaidAction action) {
			return world->push_raid_action(world->tick() + 1, 0, action) && world->step();
		};
		ASSERT_TRUE(act({combat::RAID_OPEN, combat::PLACE_CHEST, 0}));
		for (int i = 0; i < 300 && !world->search_revealed(0, combat::PLACE_CHEST, 0, 0); ++i) {
			ASSERT_TRUE(world->step());
		}
		ASSERT_TRUE(act({combat::RAID_TAKE, combat::PLACE_CHEST, 0, 0}));
		const auto &bag = world->raid_state().players[0].bag;
		ASSERT_EQ(combat::item_count(bag[3]), 3);
		EXPECT_EQ(world->xp_result(0).loot, 2);
		ASSERT_TRUE(act({combat::RAID_DROP, combat::PLACE_BAG, 3}));
		ASSERT_LT(bag[3].def, 0);
		ASSERT_TRUE(act({combat::RAID_TAKE, combat::PLACE_PILE, 0}));
		ASSERT_EQ(combat::item_count(bag[3]), 3);
		EXPECT_EQ(world->xp_result(0).loot, 2);

		// Hold the comparison at 100 raw XP. Exercise death via despawn. For the extraction
		// control, restore the outcome directly so the test does not depend on seam timing.
		auto progress = world->progression_snapshot();
		progress.players[0].kills = 98;
		world->progression_restore(progress);
		if (death) {
			combat::WorldCommand quit;
			quit.type = combat::WCMD_DESPAWN;
			quit.actor = 0;
			ASSERT_TRUE(world->push_world_command(world->tick() + 1, quit));
			ASSERT_TRUE(world->step());
			ASSERT_TRUE(world->step());
		} else {
			raid = world->raid_snapshot();
			raid.players[0].outcome = combat::RAID_EXTRACTED;
			raid.players[0].outcome_tick = static_cast<int32_t>(world->tick());
			world->raid_restore(raid);
		}
		constexpr int kept[] = {40, 48, 55};
		if (death) {
			// 99 XP rounds down below each boundary. 101 XP must not round up at tier 3.
			for (int earned : {99, 101, 100}) {
				progress.players[0].kills = earned - 2;
				world->progression_restore(progress);
				EXPECT_EQ(world->xp_result(0).earned, earned);
				EXPECT_EQ(world->xp_result(0).kept, kept[tier - 1] - (earned == 99 ? 1 : 0));
			}
		}
		const int expected = death ? kept[tier - 1] : 180;
		RaidFact fact;
		fact.player = 0;
		fact.name = "ana";
		fact.result.outcome = world->raid_state().players[0].outcome;
		ASSERT_EQ(fact.result.outcome, death ? combat::RAID_DIED : combat::RAID_EXTRACTED);
		fact.result.tick = world->tick();
		ASSERT_TRUE(world->raid_result(0, fact.result.home));
		fact.xp = world->xp_result(0);
		fact.run_through = world->run_through(0);
		EXPECT_EQ(fact.xp.earned, 100);
		ResultLine line;
		ASSERT_TRUE(read_result_line(raid_result_json(*world, fact).dump(), line));
		EXPECT_EQ(line.xp_kept, expected);
		if (death) {
			// TODO(SPEC-0031 AC-2): extend to each protected slot after the pocket rules land.
			ASSERT_EQ(line.home.size(), 1u);
			EXPECT_EQ(line.home[0].item.uid, uid);
		}
		SettledXp xp;
		ASSERT_TRUE(store.settle(79, line, xp, err)) << err;
		const auto settled = read();
		EXPECT_EQ(settled["last_raid"]["xp"]["gained"], expected);
		if (death) {
			ASSERT_EQ(settled["stash"].size(), 1u);
			EXPECT_EQ(settled["stash"][0]["uid"], uid);
			EXPECT_EQ(settled["stash"][0]["safe_pocket_recovered"], true);
			EXPECT_EQ(settled["stash"][0]["extracted"], false);
		}
	}
};

TEST_F(WardParity, DeathAndExtract) {
	for (int tier = 1; tier <= 3; ++tier) {
		check(tier, true);
		check(tier, false);
	}
}

// Keep tier order different from the spawn order. Each squad member carries a distinct seal.
constexpr int tiers[] = {2, 3, 1};
void mixed_roster(Roster &roster) {
	const char *names[] = {"ana", "bo", "cy"};
	roster.level_file = "netcode/tests/fixtures/levels/raid_test.json";
	roster.players.clear();
	roster.director.clear();
	json players = json::array();
	for (int i = 0; i < 3; ++i) {
		SavedKit kit;
		kit.ward_tier = tiers[i];
		kit.bag = {SavedItem{"gilded_seal", false, 1, 11u + static_cast<uint32_t>(i)}};
		players.push_back({{"name", names[i]}, {"ticket", 101u + static_cast<uint32_t>(i)}, {"team", 1},
				{"at", {i * 3, -12, 0}}, {"loadout", roster_loadout(kit, {})}});
		combat::ScriptWorldEntry leave;
		leave.tick = 700 + i;
		leave.cmd.type = combat::WCMD_DESPAWN;
		leave.cmd.actor = i;
		roster.director.push_back(leave);
	}
	auto world = std::make_unique<combat::World>();
	std::string err;
	ASSERT_TRUE(load_raid_world(*world, roster.texts, roster.level, roster.seed, err)) << err;
	ASSERT_TRUE(read_roster_players(players, *world, roster, err)) << err;
}

void check_members(const combat::World &world) {
	for (int i = 0; i < 3; ++i) {
		const auto &player = world.raid_state().players[i];
		EXPECT_EQ(player.ward_tier, tiers[i]);
		EXPECT_EQ(player.bag[0].uid, 11u + i);
	}
}

TEST_F(WardParity, MixedRoster) {
	Roster roster = testrig::test_roster();
	ASSERT_NO_FATAL_FAILURE(mixed_roster(roster));
	auto world = std::make_unique<combat::World>();
	std::string err;
	ASSERT_TRUE(start_raid_world(*world, roster, err)) << err;
	ASSERT_TRUE(world->step());
	check_members(*world);
	auto progress = world->progression_snapshot();
	for (int i = 0; i < 3; ++i) {
		progress.players[i].kills = 103;
		combat::WorldCommand quit;
		quit.type = combat::WCMD_DESPAWN;
		quit.actor = i;
		ASSERT_TRUE(world->push_world_command(world->tick() + 1, quit));
	}
	world->progression_restore(progress);
	ASSERT_TRUE(world->step());
	ASSERT_TRUE(world->step());
	EXPECT_EQ(world->xp_result(0).kept, 49);
	EXPECT_EQ(world->xp_result(1).kept, 56);
	EXPECT_EQ(world->xp_result(2).kept, 41);
}

TEST(RosterPlayers, WardReplay) {
	testrig::Rig rig("80", mixed_roster);
	ASSERT_FALSE(HasFatalFailure());
	const auto stand = [](uint64_t) { return LocalInput{}; };
	rig.add(101, stand, 0);
	rig.add(102, stand, 7000);
	rig.add(103, stand, 14000);
	rig.run_until_confirmed(240, 10000);
	const auto &host = rig.host.world();
	check_members(host);
	for (const auto &p : rig.players) {
		ASSERT_GE(p->session->confirmed_tick(), 240u);
		check_members(p->session->confirmed_world());
	}

	rig.cut(1);
	rig.run_until_host_at(400);
	std::string err;
	ASSERT_TRUE(rig.host.reissue("bo", 204, err)) << err;
	const auto &back = rig.add(204, stand, rig.clock.now_us());
	rig.run_until_confirmed(600, 10000);
	ASSERT_GE(back.session->confirmed_tick(), 600u);
	EXPECT_EQ(back.session->counters().mismatches, 0u);
	check_members(back.session->confirmed_world());
	EXPECT_GT(rig.compared, 0u);
	EXPECT_EQ(rig.differ, 0u);

	// Let the director remove each player after the reconnect. Verify the final returned UIDs.
	rig.run_until_host_at(702, 5000);
	std::string text;
	ASSERT_TRUE(rig.host.recording_script(text, err)) << err;
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto replay = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*replay, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*replay, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*replay, script, err)) << err;
	ASSERT_TRUE(combat::verify_script_checksums(*replay, script, err)) << err;
	EXPECT_EQ(replay->checksum(), host.checksum());
	EXPECT_EQ(replay->raid_checksum(), host.raid_checksum());
	check_members(*replay);
	for (int i = 0; i < 3; ++i) {
		ASSERT_EQ(host.raid_state().players[i].outcome, combat::RAID_DIED);
		combat::ItemRef original[combat::kHeldSlots], recorded[combat::kHeldSlots];
		ASSERT_TRUE(host.raid_result(i, original));
		ASSERT_TRUE(replay->raid_result(i, recorded));
		EXPECT_EQ(original[combat::kWornSlots].uid, 11u + i);
		for (int slot = 0; slot < combat::kHeldSlots; ++slot) {
			EXPECT_EQ(recorded[slot].uid, original[slot].uid);
		}
	}
}
} // namespace
} // namespace net
