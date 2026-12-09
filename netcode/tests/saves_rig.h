// The saves tests' rig (saves_test.cpp, saves_skills_test.cpp): a FileSaveStore in a fresh temp directory with the
// real poses/save.json rules, the raid starter's config, and helpers to read and write a save, run a raid process
// (a /bin/sh script printing what combat_server raid prints) and read a roster's loadout.
#pragma once

#include "net/raid_host.h"
#include "net/raid_starter.h"
#include "net/saves.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <chrono>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <string>
#include <thread>
#include <unistd.h>
#include <vector>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kNow = 1794524400; // 2026-11-12T23:00:00Z

struct Saves : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_saves_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		fs::create_directories(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		rules.account.contracts = ContractRules{}; // #1998: these settles are not about contracts (contracts_test.cpp)
		ASSERT_TRUE(load_starter_config(repo_dir::poses() + "/net.json", starter, err)) << err;
	}
	void TearDown() override { fs::remove_all(dir); }

	FileSaveStore store(SaveRules r) const {
		return FileSaveStore((dir / "saves").string(), std::move(r), [this] { return now; });
	}
	// #1994: the save without its items' uids, so a test names items as before (uid_test.cpp checks the uids).
	static json no_uids(json v) {
		if (v.is_object()) {
			v.erase("uid");
			for (auto &[key, child] : v.items()) {
				child = no_uids(child);
			}
		} else if (v.is_array()) {
			for (json &child : v) {
				child = no_uids(child);
			}
		}
		return v;
	}
	json read(const std::string &name) const {
		std::ifstream file(dir / "saves" / (name + ".json"));
		return no_uids(json::parse(file, nullptr, false));
	}
	void write(const std::string &name, const json &save) const {
		fs::create_directories(dir / "saves");
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	static json item(const std::string &id, bool fir) { return json{{"id", id}, {"fir", fir}}; }
	static ResultLine line_of(const std::string &name, const std::string &outcome, std::vector<HomeItem> home,
			int64_t xp_kept, uint64_t tick = 400) {
		return ResultLine{name, outcome, tick, std::move(home), xp_kept, "", {}};
	}
	// #1886: the start's repair with the raid logs in <dir>/raids; the names it repaired.
	std::vector<std::string> repaired(FileSaveStore &saves) const {
		std::vector<std::string> names;
		for (const Repaired &r : saves.repair((dir / "raids").string())) {
			names.push_back(r.name);
		}
		return names;
	}

	// A starter whose raid process is `script` (sh -c), run to its exit; the reports it gave.
	std::vector<RaidReport> run_raid(FileSaveStore &saves, const std::string &script, const RaidRequest &request) {
		StarterSetup setup;
		setup.command = {"/bin/sh", "-c", script, "raid"};
		setup.poses_dir = repo_dir::poses();
		setup.roster_dir = (dir / "rosters").string();
		setup.keep_rosters = true;
		setup.unix_now = [this] { return now; };
		setup.log = [this](const std::string &line) { log.push_back(line); };
		ProcessRaidStarter raids(saves, starter, setup);
		raids.start(request);
		std::vector<RaidReport> reports;
		const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
		while (std::chrono::steady_clock::now() < deadline &&
				(raids.running() != 0 || reports.empty() || reports.back().kind != RaidReport::Kind::kEnd)) {
			raids.poll(reports);
			std::this_thread::sleep_for(std::chrono::milliseconds(5));
		}
		return reports;
	}

	// #1575: ana's loadout in the roster of a raid started for her alone.
	json roster_loadout(FileSaveStore &saves) {
		run_raid(saves, "exit 0", RaidRequest{1, {RaidSquad{1, {"ana"}}}, {}, 0, 0, -1});
		const json roster = json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")), nullptr, false);
		EXPECT_EQ(roster["players"].size(), 1u) << roster.dump();
		return roster["players"][0]["loadout"];
	}
	// #1575: a player spawned with `loadout` beside the dummy presses the skill bar's first slot (SKILL_Q since P3a);
	// the move it is in a few ticks later (-1: none).
	static int32_t press_first_slot(const json &loadout) {
		const json script{{"spawn", json::array({json{{"kind", "player"}, {"loadout", loadout}}, "dummy"})},
				{"ticks", 6}, {"inputs", json::array({json{{"tick", 2}, {"actor", 0}, {"commands", json::array({"SKILL_Q"})}}})}};
		combat::World world;
		combat::Script parsed;
		std::string err;
		EXPECT_TRUE(combat::load_pose_dir(world, repo_dir::poses(), err)) << err;
		EXPECT_TRUE(combat::parse_script(script.dump(), parsed, err)) << err;
		EXPECT_TRUE(combat::run_script(world, parsed, err)) << err;
		return world.state().actors[0].move;
	}

	fs::path dir;
	SaveRules rules;
	StarterConfig starter;
	int64_t now = kNow;
	std::vector<std::string> log;
};

} // namespace
} // namespace net
