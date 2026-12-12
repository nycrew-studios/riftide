// The raid starter's level (#1479, Pablo 2026-11-18: a preset-to-level table): poses/net.json's levels maps a raid
// preset to the level file the server loads. A request with a preset writes that preset's level and its floor into
// the roster; a preset the table does not know is refused before anyone's kit goes to escrow; a request with no
// preset (a normal lobby's) plays net.json's level, its floor the preset naming that file. The raid processes are
// /bin/sh scripts that exit at once: only the roster is read.
#include "net/raid_log_file.h"
#include "net/raid_starter.h"
#include "net/saves.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <chrono>
#include <csignal>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kNow = 1794524400; // 2026-11-12T23:00:00Z

struct RaidStarterLevels : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_raid_starter_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		fs::create_directories(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(load_starter_config(repo_dir::poses() + "/net.json", starter, err)) << err;
	}
	void TearDown() override { fs::remove_all(dir); }

	// Starts `preset`'s raid for ana and bo, its process `script` (sh -c), and polls until the starter reports its end;
	// the reports.
	std::vector<RaidReport> start(const std::string &preset, const std::string &script = "exit 0") {
		FileSaveStore saves((dir / "saves").string(), rules, [] { return kNow; });
		saves.open("ana");
		saves.open("bo");
		StarterSetup setup;
		setup.command = {"/bin/sh", "-c", script, "raid"};
		setup.poses_dir = repo_dir::poses();
		setup.roster_dir = (dir / "rosters").string();
		setup.unix_now = [] { return kNow; };
		setup.log = [this](const std::string &line) { log.push_back(line); };
		ProcessRaidStarter raids(saves, starter, setup);
		RaidRequest request;
		request.raid = 1;
		request.squads.push_back(RaidSquad{1, {"ana", "bo"}});
		request.preset = preset;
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
	json roster() const { return json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")), nullptr, false); }
	json save(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}

	fs::path dir;
	SaveRules rules;
	StarterConfig starter;
	std::vector<std::string> log;
};

TEST_F(RaidStarterLevels, NetJsonNamesALevelForRiftidePresets) {
	ASSERT_EQ(starter.levels.count("citadel_grounds"), 1u);
	ASSERT_EQ(starter.levels.count("rupture_camp"), 1u);
	ASSERT_EQ(starter.levels.count("sunken_vault"), 1u);
	ASSERT_EQ(starter.levels.count("test"), 0u);
	EXPECT_NE(starter.levels.at("sunken_vault"), starter.level);
}

TEST_F(RaidStarterLevels, APresetWritesItsLevelAndFloorIntoTheRoster) {
	const std::vector<RaidReport> reports = start("sunken_vault");
	ASSERT_FALSE(reports.empty());
	const json r = roster();
	ASSERT_TRUE(r.is_object()) << "no roster; log: " << (log.empty() ? "" : log.back());
	EXPECT_EQ(r["level"], starter.levels.at("sunken_vault"));
	EXPECT_EQ(r["floor"], "sunken_vault");
	ASSERT_EQ(r["players"].size(), 2u);
	EXPECT_NE(r["players"][0]["at"], r["players"][1]["at"]);
	EXPECT_TRUE(save("ana")["escrow"].is_null()); // the process exited without a result: the kit came back
}

TEST_F(RaidStarterLevels, AnUnknownPresetIsRefusedBeforeAnyEscrow) {
	const std::vector<RaidReport> reports = start("test");
	ASSERT_EQ(reports.size(), 1u);
	EXPECT_EQ(reports[0].kind, RaidReport::Kind::kEnd);
	EXPECT_EQ(reports[0].raid, 1u);
	EXPECT_EQ(json::parse(reports[0].text)["refused"], "no server level for preset test");
	EXPECT_FALSE(fs::exists(dir / "rosters"));
	EXPECT_TRUE(save("ana")["escrow"].is_null());
	EXPECT_TRUE(save("bo")["escrow"].is_null());
}

TEST_F(RaidStarterLevels, AnUnverifiedTeammateBlocksHighRiskBeforeAnyEscrow) {
	FileSaveStore saves((dir / "saves").string(), rules, [] { return kNow; });
	saves.open("bo");
	json bo = save("bo");
	bo["verified_raider"] = 0;
	std::ofstream(dir / "saves" / "bo.json") << bo.dump();

	const auto reports = start("obsidian_citadel_trios");
	ASSERT_EQ(reports.size(), 1u);
	EXPECT_EQ(reports[0].kind, RaidReport::Kind::kEnd);
	EXPECT_EQ(json::parse(reports[0].text)["refused"], "Verified Raider status required for this map.");
	EXPECT_FALSE(fs::exists(dir / "rosters"));
	EXPECT_EQ(save("ana")["rev"], 1u); // Only open() wrote the save. Escrow and a refund would add two writes.
	EXPECT_TRUE(save("bo")["escrow"].is_null());

	starter.level = starter.levels.at("obsidian_citadel");
	const auto fallback = start("");
	ASSERT_EQ(fallback.size(), 1u);
	EXPECT_EQ(json::parse(fallback[0].text)["refused"], "Verified Raider status required for this map.");

	start("citadel_grounds_trios");
	EXPECT_EQ(roster()["players"].size(), 2u);
}

TEST_F(RaidStarterLevels, VerifiedTeammatesCanStartHighRiskOnTheDefaultFloor) {
	starter.level = starter.levels.at("obsidian_citadel");
	start("");
	EXPECT_EQ(roster()["floor"], "obsidian_citadel");
	EXPECT_EQ(roster()["players"].size(), 2u);
}

TEST_F(RaidStarterLevels, NoPresetPlaysNetJsonsLevelOnTheFloorNamingIt) {
	start("");
	const json r = roster();
	ASSERT_TRUE(r.is_object());
	EXPECT_EQ(r["level"], starter.level);
	EXPECT_EQ(r["floor"], "citadel_grounds"); // levels names net.json's level
	starter.levels.erase("citadel_grounds");
	fs::remove_all(dir / "rosters");
	start("");
	EXPECT_FALSE(roster().contains("floor")); // a level no preset names: no floor
}

TEST_F(RaidStarterLevels, ABadLevelsTableIsRefusedAtLoad) {
	std::string text;
	std::string err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::poses() + "/net.json", text, err));
	const json doc = json::parse(text);
	const auto refused = [this](json d, const char *what) {
		const fs::path path = dir / "net.json";
		std::ofstream(path) << d.dump();
		StarterConfig out;
		std::string why;
		EXPECT_FALSE(load_starter_config(path.string(), out, why)) << what;
		EXPECT_NE(why.find("levels"), std::string::npos) << what << ": " << why;
	};
	json d = doc;
	d.erase("levels");
	refused(d, "no levels");
	d = doc;
	d["levels"]["Bad-Preset"] = "poses/x.json";
	refused(d, "a preset id with capitals and a dash");
	d = doc;
	d["levels"]["empty_path"] = "";
	refused(d, "an empty path");
}

// #1864: a result line's xp.kept is settled into the save, and the report the lobby sends on carries the save's
// level before and after, its XP total and what was gained; a negative kept adds nothing.
TEST_F(RaidStarterLevels, AResultsKeptXpIsSettledAndReported) {
	const std::string script = R"(printf '%s\n' '{"ready":27016}' \
 '{"result":{"name":"ana","outcome":"extracted","tick":400,"home":[],"xp":{"kills":20,"players":50,"loot":0,"earned":70,"extract":20,"bonus":45,"kept":135}}}' \
 '{"result":{"name":"bo","outcome":"died","tick":500,"home":[],"xp":{"kept":-5}}}' '{"end":{"ticks":500}}')";
	const std::vector<RaidReport> reports = start("", script);
	ASSERT_EQ(reports.size(), 4u);
	ASSERT_EQ(reports[1].kind, RaidReport::Kind::kResult);
	const json ana = json::parse(reports[1].text, nullptr, false);
	EXPECT_EQ(ana["xp"]["kills"], 20); // the raid's own keys pass through
	EXPECT_EQ(ana["xp"]["gained"], 135);
	EXPECT_EQ(ana["xp"]["level_before"], 1);
	EXPECT_EQ(ana["xp"]["level"], 2);
	EXPECT_EQ(ana["xp"]["total"], 135);
	EXPECT_EQ(save("ana")["xp"], 135);
	EXPECT_EQ(save("ana")["level"], 2);
	const json bo = json::parse(reports[2].text, nullptr, false);
	EXPECT_EQ(bo["xp"]["gained"], 0);
	EXPECT_EQ(bo["xp"]["total"], 0);
	EXPECT_EQ(save("bo")["xp"], 0);
	EXPECT_TRUE(save("bo")["escrow"].is_null());
}

// #1886: the lobby dies while a raid runs. The raid process logged and printed ana's death (bag gone, 30 XP kept) and
// is then killed; the lobby never read the line. A new store's repair on the same directory settles ana from the raid
// log as she died (kit empty, XP added, last_raid set, not shown), and gives bob (names of 3 or more: canonical_name), with no result, his kit back.
TEST_F(RaidStarterLevels, ALobbyRestartSettlesAPrintedResultFromTheRaidLogAndGivesTheRestBack) {
	const fs::path saves_dir = dir / "saves";
	const fs::path raids_dir = dir / "raids";
	const std::string pid_file = (dir / "raid.pid").string();
	json bob_kit;
	{
		FileSaveStore saves(saves_dir.string(), rules, [] { return kNow; });
		saves.open("ana");
		saves.open("bob");
		bob_kit = save("bob")["kit"];
		const json result = json::parse(R"({"actor": 0, "name": "ana", "outcome": "died", "tick": 812, "home": [],
				"xp": {"kept": 30}})");
		// As combat_server raid: the header, then the result on the disk before it is printed; then it hangs.
		const std::string script = "echo $$ > " + pid_file + "; id=$(basename \"$2\" .json); mkdir -p " +
				raids_dir.string() + "; printf '%s\\n' '{\"raid_log\": 0}' '" + raid_result_line(result).dump() +
				"' >> " + raids_dir.string() + "/$id.jsonl; echo '" + json{{"result", result}}.dump() + "'; exec sleep 30";
		StarterSetup setup;
		setup.command = {"/bin/sh", "-c", script, "raid"};
		setup.poses_dir = repo_dir::poses();
		setup.roster_dir = (dir / "rosters").string();
		setup.unix_now = [] { return kNow; };
		setup.log = [this](const std::string &line) { log.push_back(line); };
		ProcessRaidStarter raids(saves, starter, setup);
		RaidRequest request;
		request.raid = 1;
		request.squads.push_back(RaidSquad{1, {"ana", "bob"}});
		raids.start(request); // never polled: the lobby is gone before it reads a line
		const fs::path log_path = raid_log_path(raids_dir.string(), static_cast<uint32_t>(kNow));
		std::vector<json> results;
		const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
		while (std::chrono::steady_clock::now() < deadline && (!read_raid_results(log_path.string(), results) || results.empty())) {
			std::this_thread::sleep_for(std::chrono::milliseconds(5));
		}
		ASSERT_EQ(results.size(), 1u);
		EXPECT_EQ(results[0], result);
		std::string pid_text;
		std::string err;
		ASSERT_TRUE(combat::read_text_file(pid_file, pid_text, err)) << err;
		const pid_t pid = static_cast<pid_t>(std::stol(pid_text));
		ASSERT_EQ(kill(pid, SIGKILL), 0);
		waitpid(pid, nullptr, 0);
		EXPECT_TRUE(save("ana")["escrow"].is_object());
		EXPECT_TRUE(save("bob")["escrow"].is_object());
	}

	FileSaveStore restarted(saves_dir.string(), rules, [] { return kNow; });
	const std::vector<Repaired> repaired = restarted.repair(raids_dir.string());
	ASSERT_EQ(repaired.size(), 2u);
	const json ana = save("ana");
	EXPECT_TRUE(ana["escrow"].is_null());
	EXPECT_EQ(ana["kit"]["bag"], json::array());
	for (const auto &[slot, item] : ana["kit"]["worn"].items()) {
		EXPECT_TRUE(item.is_null()) << slot;
	}
	EXPECT_EQ(ana["xp"], 30);
	EXPECT_EQ(ana["last_raid"]["raid_id"], kNow);
	EXPECT_EQ(ana["last_raid"]["outcome"], "died");
	EXPECT_EQ(ana["last_raid"]["tick"], 812);
	EXPECT_EQ(ana["last_raid"]["xp"]["gained"], 30);
	EXPECT_FALSE(ana["last_raid"]["lost"].empty());
	EXPECT_EQ(ana["last_raid"]["shown"], false);
	const json bob = save("bob");
	EXPECT_TRUE(bob["escrow"].is_null());
	EXPECT_EQ(bob["kit"], bob_kit);
	EXPECT_FALSE(bob.contains("last_raid"));
	for (const Repaired &r : repaired) {
		EXPECT_EQ(r.raid_id, static_cast<uint32_t>(kNow));
		EXPECT_EQ(r.settled, r.name == "ana") << r.name;
		EXPECT_EQ(r.note, "") << r.name;
	}
	EXPECT_TRUE(restarted.repair(raids_dir.string()).empty());
}

} // namespace
} // namespace net
