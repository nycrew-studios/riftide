#include "lobby_rig.h"

#include "net/raid_starter.h"
#include "net/saves.h"

#include "combat/phase1_contract.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

std::string pad_player_name(size_t index) {
	return index < 10 ? "p0" + std::to_string(index) : "p" + std::to_string(index);
}

TEST(QueuesConfig, LoadPosesNetJsonExposesSolosTriosAndPolicies) {
	LobbyConfig config;
	std::string error;
	ASSERT_TRUE(load_lobby_config(repo_dir::poses() + "/net.json", config, error)) << error;

	ASSERT_EQ(config.queues.count("macro_solos"), 1u);
	ASSERT_EQ(config.queues.count("macro_trios"), 1u);

	const QueueRule &solos = config.queues.at("macro_solos");
	EXPECT_EQ(solos.squad_size, 1u);
	EXPECT_EQ(solos.squads, static_cast<uint32_t>(combat::phase1::kSolosPlayers));
	EXPECT_EQ(solos.min_squads, static_cast<uint32_t>(combat::phase1::kSolosPlayers));
	EXPECT_GE(solos.raid_duration_s, static_cast<uint32_t>(combat::phase1::kRaidMinDurationS));
	EXPECT_LE(solos.raid_duration_s, static_cast<uint32_t>(combat::phase1::kRaidMaxDurationS));
	EXPECT_TRUE(solos.open_gear_entry);
	EXPECT_FALSE(solos.fill_squad);

	const QueueRule &trios = config.queues.at("macro_trios");
	EXPECT_EQ(trios.squad_size, static_cast<uint32_t>(combat::phase1::kTriosSquadSize));
	EXPECT_GE(trios.min_squads, static_cast<uint32_t>(combat::phase1::kTriosMinSquads));
	EXPECT_LE(trios.squads, static_cast<uint32_t>(combat::phase1::kTriosMaxSquads));
	EXPECT_GE(trios.raid_duration_s, static_cast<uint32_t>(combat::phase1::kRaidMinDurationS));
	EXPECT_LE(trios.raid_duration_s, static_cast<uint32_t>(combat::phase1::kRaidMaxDurationS));
	EXPECT_TRUE(trios.open_gear_entry);
	EXPECT_TRUE(trios.fill_squad);

	const LevelPolicy *frontier = resolve_level_policy(config, "rupture_valley_solos");
	ASSERT_NE(frontier, nullptr);
	EXPECT_EQ(frontier->tier, "frontier");
	EXPECT_TRUE(frontier->allow_bot_fill);
	EXPECT_FALSE(frontier->verified_raider_required);
	EXPECT_TRUE(preset_allows_bot_fill(config, "rupture_valley_solos"));
	EXPECT_TRUE(preset_uses_open_gear_entry(config, "rupture_valley_solos"));

	const LevelPolicy *high_risk = resolve_level_policy(config, "obsidian_citadel_trios");
	ASSERT_NE(high_risk, nullptr);
	EXPECT_EQ(high_risk->tier, "high_risk");
	EXPECT_FALSE(high_risk->allow_bot_fill);
	EXPECT_TRUE(high_risk->verified_raider_required);
	EXPECT_FALSE(preset_allows_bot_fill(config, "obsidian_citadel_trios"));
	EXPECT_TRUE(preset_uses_open_gear_entry(config, "obsidian_citadel_trios"));
}

TEST(QueuesConfig, RejectsHighRiskBotFillAndSupportsDisabledBrackets) {
	LobbyConfig config;
	std::string error;

	const std::string bad = R"({
		"lobby": {
			"squads": 5, "squad_size": 3, "queue_wait_s": 90,
			"bot_fill": {"enabled": true, "level": "normal"},
			"level_policies": {
				"obsidian_citadel": {"tier": "high_risk", "allow_bot_fill": true}
			}
		}
	})";
	EXPECT_FALSE(parse_lobby_config(bad, config, error));
	EXPECT_NE(error.find("high_risk"), std::string::npos);

	const std::string no_brackets = R"({
		"lobby": {
			"squads": 5, "squad_size": 3, "queue_wait_s": 90,
			"open_gear_entry": true,
			"brackets": null,
			"bot_fill": {"enabled": false, "level": "normal"}
		}
	})";
	EXPECT_TRUE(parse_lobby_config(no_brackets, config, error)) << error;
	EXPECT_TRUE(config.bracket_bounds.empty());
	EXPECT_TRUE(config.open_gear_entry);
}

TEST(QueuesLobby, SolosQueueStarts12PlayersWithOpenGearEntry) {
	Rig rig;
	std::vector<Client *> players;
	for (size_t i = 1; i <= static_cast<size_t>(combat::phase1::kSolosPlayers); ++i) {
		const std::string name = "solo" + pad_player_name(i);
		rig.saves.kits[name] = (i % 2 == 0) ? 9500 : 0; // Mix T1 free kit and T5 Mythic kit together
		players.push_back(&rig.login(name));
	}
	for (Client *c : players) {
		c->send(ready(true, false, "rupture_valley_solos"));
	}
	rig.run_ms(kSettleMs);

	ASSERT_EQ(rig.starter.started.size(), 1u);
	const RaidRequest &req = rig.starter.started[0].second;
	EXPECT_EQ(req.preset, "rupture_valley_solos");
	std::string qid;
	QueueRule qrule;
	EXPECT_TRUE(resolve_queue_rule(rig.config, req.preset, qid, qrule));
	EXPECT_EQ(qid, "macro_solos");
	EXPECT_EQ(req.squads.size(), static_cast<size_t>(combat::phase1::kSolosPlayers));
	EXPECT_EQ(req.bot_squads, 0u);
	for (const RaidSquad &sq : req.squads) {
		EXPECT_EQ(sq.names.size(), 1u);
	}
}

TEST(QueuesLobby, SolosRejectsTwoPlayerSquad) {
	Rig rig;
	Client &a = rig.login("soloa");
	Client &b = rig.login("solob");
	rig.squad(a, {&b});

	a.send(ready(true, false, "rupture_valley_solos"));
	rig.run_ms(kSettleMs);

	const LobbyMessage *refused = a.last(MessageId::kRefused);
	ASSERT_NE(refused, nullptr);
	EXPECT_EQ(refused->about, MessageId::kReady);
	EXPECT_EQ(refused->text, "squad_size");
	EXPECT_TRUE(rig.starter.started.empty());
}

TEST(QueuesLobby, PromotionCannotCarryFrontierReadinessIntoARestrictedMap) {
	Rig rig;
	Client &a = rig.login("ann");
	Client &b = rig.login("bob");
	Client &c = rig.login("cam");
	rig.saves.unverified = "cam";
	b.send(ready(false, false, "obsidian_citadel_trios"));
	rig.run_ms(kSettleMs);
	rig.squad(a, {&b, &c});
	a.send(ready(true, false, "rupture_valley_trios"));
	b.send(ready(true));
	c.send(ready(true));
	rig.run_ms(kSettleMs);
	ASSERT_NE(c.last(MessageId::kLobby), nullptr);
	ASSERT_EQ(c.last(MessageId::kLobby)->view.squad.size(), 3u);
	ASSERT_TRUE(c.last(MessageId::kLobby)->view.squad.back().ready);
	a.send(message(MessageId::kLeave));
	rig.run_ms(kSettleMs);
	const auto &view = c.last(MessageId::kLobby)->view;
	ASSERT_EQ(view.preset, "obsidian_citadel_trios");
	ASSERT_EQ(view.squad.size(), 2u);
	EXPECT_FALSE(view.squad[0].ready);
	EXPECT_FALSE(view.squad[1].ready);
}

TEST(QueuesLobby, TriosQueueSupports4To5SquadsWithFillAndOpenGearEntry) {
	Rig rig;
	// Trio 1 built via fill_squad from mixed T1 + T5 gear
	rig.saves.kits["fill01"] = 0;
	rig.saves.kits["fill02"] = 8000;
	rig.saves.kits["fill03"] = 50;
	Client &f1 = rig.login("fill01");
	Client &f2 = rig.login("fill02");
	Client &f3 = rig.login("fill03");
	rig.squad(f2, {&f3});

	// Trios 2..4 full 3-player squads with fill off
	std::vector<Client *> group2 = {&rig.login("tri04"), &rig.login("tri05"), &rig.login("tri06")};
	std::vector<Client *> group3 = {&rig.login("tri07"), &rig.login("tri08"), &rig.login("tri09")};
	std::vector<Client *> group4 = {&rig.login("tri10"), &rig.login("tri11"), &rig.login("tri12")};
	rig.squad(*group2[0], {group2[1], group2[2]});
	rig.squad(*group3[0], {group3[1], group3[2]});
	rig.squad(*group4[0], {group4[1], group4[2]});

	f1.send(ready(true, true, "obsidian_citadel_trios"));
	f2.send(ready(true, true, "obsidian_citadel_trios"));
	f3.send(ready(true, true, "obsidian_citadel_trios"));
	for (auto *grp : {&group2, &group3, &group4}) {
		for (Client *c : *grp) {
			c->send(ready(true, false, "obsidian_citadel_trios"));
		}
	}
	rig.run_ms(kSettleMs);
	// 4 Trios queued (12p); target max is 5 Trios (15p), so wait for 90s timer before starting
	EXPECT_TRUE(rig.starter.started.empty());

	rig.run_ms(90 * 1000);
	ASSERT_EQ(rig.starter.started.size(), 1u);
	const RaidRequest &req = rig.starter.started[0].second;
	EXPECT_EQ(req.preset, "obsidian_citadel_trios");
	std::string qid;
	QueueRule qrule;
	EXPECT_TRUE(resolve_queue_rule(rig.config, req.preset, qid, qrule));
	EXPECT_EQ(qid, "macro_trios");
	EXPECT_FALSE(preset_allows_bot_fill(rig.config, req.preset));
	EXPECT_EQ(req.squads.size(), 4u);
	EXPECT_EQ(req.bot_squads, 0u);
	const std::vector<std::vector<std::string>> teams = teams_of(req);
	EXPECT_EQ(teams[0].size(), 3u);
	EXPECT_EQ(teams[1].size(), 3u);
	EXPECT_EQ(teams[2].size(), 3u);
	EXPECT_EQ(teams[3].size(), 3u);
}

TEST(QueuesLobby, FrontierAllowsBotFillWhileHighRiskRefusesBots) {
	{
		Rig frontier_rig;
		Client &a = frontier_rig.login("front1");
		Client &b = frontier_rig.login("front2");
		Client &c = frontier_rig.login("front3");
		frontier_rig.squad(a, {&b, &c});
		a.send(ready(true, false, "rupture_valley_trios"));
		b.send(ready(true, false, "rupture_valley_trios"));
		c.send(ready(true, false, "rupture_valley_trios"));
		frontier_rig.run_ms(91 * 1000);

		ASSERT_EQ(frontier_rig.starter.started.size(), 1u);
		const RaidRequest &req = frontier_rig.starter.started[0].second;
		EXPECT_TRUE(preset_allows_bot_fill(frontier_rig.config, req.preset));
		EXPECT_EQ(req.squads.size(), 1u);
		EXPECT_EQ(req.bot_squads, 4u);
		EXPECT_EQ(req.bot_squad_size, 3u);
	}
	{
		Rig hr_rig;
		Client &a = hr_rig.login("risk1");
		Client &b = hr_rig.login("risk2");
		Client &c = hr_rig.login("risk3");
		hr_rig.squad(a, {&b, &c});
		a.send(ready(true, false, "obsidian_citadel_trios"));
		b.send(ready(true, false, "obsidian_citadel_trios"));
		c.send(ready(true, false, "obsidian_citadel_trios"));
		hr_rig.run_ms(320 * 1000);
		// Strictly refuses bot-fill on High-Risk when below min_squads (4)
		EXPECT_TRUE(hr_rig.starter.started.empty());
	}
}

TEST(QueuesStarter, NormalizesFloorPlaces12SolosAndBlocksHighRiskBots) {
	const fs::path dir = fs::temp_directory_path() /
			("combat_queues_starter_" + std::to_string(getpid()) + "_" +
					::testing::UnitTest::GetInstance()->current_test_info()->name());
	fs::remove_all(dir);
	fs::create_directories(dir);

	SaveRules rules;
	StarterConfig starter_cfg;
	std::string err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	ASSERT_TRUE(load_starter_config(repo_dir::poses() + "/net.json", starter_cfg, err)) << err;

	FileSaveStore saves((dir / "saves").string(), rules, [] { return int64_t{1794524500}; });
	for (size_t i = 1; i <= 12; ++i) {
		saves.open("solo" + pad_player_name(i));
	}

	std::vector<std::string> logs;
	StarterSetup setup;
	setup.command = {"/bin/sh", "-c", "exit 0", "raid"};
	setup.poses_dir = repo_dir::poses();
	setup.roster_dir = (dir / "rosters").string();
	int64_t now_s = 1794524500;
	setup.unix_now = [&now_s] { return now_s++; };
	setup.log = [&logs](const std::string &line) { logs.push_back(line); };

	ProcessRaidStarter starter(saves, starter_cfg, setup);

	// 1. 12 Solos placed onto rupture_valley with normalized floor name
	RaidRequest solos_req;
	solos_req.raid = 1;
	solos_req.preset = "rupture_valley_solos";
	for (size_t i = 1; i <= 12; ++i) {
		solos_req.squads.push_back(RaidSquad{static_cast<uint8_t>(i), {"solo" + pad_player_name(i)}});
	}
	starter.start(solos_req);
	const auto deadline1 = std::chrono::steady_clock::now() + std::chrono::seconds(5);
	std::vector<RaidReport> reports1;
	while (std::chrono::steady_clock::now() < deadline1 &&
			(starter.running() != 0 || reports1.empty() || reports1.back().kind != RaidReport::Kind::kEnd)) {
		starter.poll(reports1);
		std::this_thread::sleep_for(std::chrono::milliseconds(5));
	}
	ASSERT_FALSE(reports1.empty());
	const json r1 = json::parse(std::ifstream(dir / "rosters" / "1794524500.json"), nullptr, false);
	ASSERT_TRUE(r1.is_object()) << "log: " << (logs.empty() ? "" : logs.back());
	EXPECT_EQ(r1["floor"], "rupture_valley");
	EXPECT_EQ(r1["level"], "web/public/maps/rupture_valley.arena.json");
	ASSERT_EQ(r1["players"].size(), 12u);

	// 2. High-risk obsidian_citadel strictly strips injected bots in ProcessRaidStarter
	RaidRequest hr_req;
	hr_req.raid = 2;
	hr_req.preset = "obsidian_citadel_solos";
	hr_req.bot_squads = 3;
	hr_req.bot_squad_size = 1;
	hr_req.bot_level = 1;
	for (size_t i = 1; i <= 4; ++i) {
		hr_req.squads.push_back(RaidSquad{static_cast<uint8_t>(i), {"solo" + pad_player_name(i)}});
	}
	starter.start(hr_req);
	const auto deadline2 = std::chrono::steady_clock::now() + std::chrono::seconds(5);
	std::vector<RaidReport> reports2;
	while (std::chrono::steady_clock::now() < deadline2 &&
			(starter.running() != 0 || reports2.empty() || reports2.back().kind != RaidReport::Kind::kEnd)) {
		starter.poll(reports2);
		std::this_thread::sleep_for(std::chrono::milliseconds(5));
	}
	ASSERT_FALSE(reports2.empty());
	const json r2 = json::parse(std::ifstream(dir / "rosters" / "1794524501.json"), nullptr, false);
	ASSERT_TRUE(r2.is_object()) << "log: " << (logs.empty() ? "" : logs.back());
	EXPECT_EQ(r2["floor"], "obsidian_citadel");
	EXPECT_EQ(r2["players"].size(), 4u);
	for (const json &p : r2["players"]) {
		EXPECT_FALSE(p.contains("bot"));
	}

	fs::remove_all(dir);
}

} // namespace
} // namespace net
