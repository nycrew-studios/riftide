// #1796, Run Through online: the raid process's result line for a Run Through extraction (raid_result_json, from the
// sim's World::raid_result and run_through) has every home item unmarked and the reason; the lobby reads it
// (read_result_line), settles it out of escrow into the save with the items unmarked, and last_raid, then the
// raid_result the client is shown (take_result), carry the reason for the result panel.
#include "net/raid_host.h"
#include "net/raid_log_file.h"
#include "net/saves.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

// combat_core's raid_run_through_time.json run whole: player 0 extracts on tick 740 with two found items under a
// 10-minute time floor.
std::unique_ptr<combat::World> run_time_floor_script() {
	std::string text;
	std::string err;
	EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/scripts/raid_run_through_time.json", text, err))
			<< err;
	combat::Script script;
	EXPECT_TRUE(combat::parse_script(text, script, err)) << err;
	auto world = std::make_unique<combat::World>();
	EXPECT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	EXPECT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
	EXPECT_TRUE(combat::run_script(*world, script, err)) << err;
	return world;
}

TEST(RunThroughOnline, TheResultLineTheSettleAndTheShownResultCarryIt) {
	const std::unique_ptr<combat::World> world = run_time_floor_script();
	ASSERT_EQ(world->raid_state().players[0].outcome, combat::RAID_EXTRACTED);
	RaidFact f;
	f.player = 0;
	f.name = "ana";
	f.result.outcome = combat::RAID_EXTRACTED;
	f.result.tick = static_cast<uint64_t>(world->raid_state().players[0].outcome_tick);
	world->raid_result(0, f.result.home);
	f.xp = world->xp_result(0);
	f.run_through = world->run_through(0);
	const json line = raid_result_json(*world, f);
	EXPECT_EQ(line["run_through"], "time");
	ASSERT_EQ(line["home"].size(), 2u) << line.dump();
	for (const json &h : line["home"]) {
		EXPECT_EQ(h["found_in_raid"], false) << h.dump();
	}

	ResultLine r;
	ASSERT_TRUE(read_result_line(line.dump(), r));
	EXPECT_EQ(r.run_through, "time");
	ResultLine plain;
	json no_reason = line;
	no_reason["run_through"] = "fast";
	ASSERT_TRUE(read_result_line(no_reason.dump(), plain));
	EXPECT_EQ(plain.run_through, "") << "an unknown reason is none";

	const fs::path dir = fs::temp_directory_path() / ("combat_run_through_test_" + std::to_string(getpid()));
	fs::remove_all(dir);
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	FileSaveStore saves((dir / "saves").string(), rules, [] { return int64_t{1794524400}; });
	saves.open("ana");
	SavedKit kit;
	ASSERT_TRUE(saves.escrow("ana", 9, kit, err)) << err;
	SettledXp xp;
	ASSERT_TRUE(saves.settle(9, r, xp, err)) << err;
	std::ifstream file(dir / "saves" / "ana.json");
	const json ana = json::parse(file, nullptr, false);
	file.close(); // settlement rewrites this save; Windows locks open handles
	EXPECT_EQ(ana["last_raid"]["run_through"], "time");
	ASSERT_EQ(ana["last_raid"]["items"].size(), 2u);
	for (const json &item : ana["last_raid"]["items"]) {
		EXPECT_EQ(item["fir"], false) << item.dump();
	}
	const json shown = json::parse(saves.take_result("ana"));
	EXPECT_EQ(shown["run_through"], "time");
	fs::remove_all(dir);
}

} // namespace
} // namespace net
