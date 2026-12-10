// The saves and the raid starter (#684): poses/save.json's fields as data (a field added later, a field the list
// does not name), the starting save, a round trip, a corrupt file moved aside, escrow through a raid's result lines
// (an extraction, a death), a raid process that exits without a result, a save left in escrow at start-up, and the
// body (#874: a choice field the profile message sets and the roster reads), the class (#1003: its kit's weapon and the
// roster's kind), the journal's rows (#1888); the skills are in saves_skills_test.cpp. The raid processes are /bin/sh
// scripts that print what combat_server raid prints (saves_rig.h).
#include "saves_rig.h"

#include "combat/balance.h"
#include "combat/bots.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <nlohmann/json.hpp>
#include <set>
#include <thread>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

RaidRequest request_of(std::vector<std::string> names) {
	RaidRequest request;
	request.raid = 1;
	request.squads.push_back(RaidSquad{1, std::move(names)});
	return request;
}

TEST_F(Saves, ANewNameGetsTheStartingSave) {
	FileSaveStore saves = store(rules);
	const json summary = no_uids(json::parse(saves.open("ana"), nullptr, false));
	std::string items_text;
	std::string items_err;
	ASSERT_TRUE(combat::read_pose_file(repo_dir::poses(), "items.json", items_text, items_err)) << items_err; // #2078
	const json items = json::parse(items_text, nullptr, false);
	const json classes = json::parse(std::ifstream(repo_dir::poses() + "/expedition/classes.json"), nullptr, false);
	EXPECT_EQ(summary, read("ana"));
	EXPECT_EQ(summary["version"], rules.version);
	EXPECT_EQ(summary["name"], "ana");
	EXPECT_EQ(summary["created"], "2026-11-12T23:00:00Z");
	EXPECT_EQ(summary["gold"], items["starting_gold"]);
	EXPECT_EQ(summary["stash"], json::array());
	EXPECT_TRUE(summary["escrow"].is_null());
	EXPECT_EQ(summary["class"], classes["classes"][0]["id"]); // the first class: the sword
	ASSERT_EQ(classes["classes"][0]["starting_kit"], json::array({"charter_sword"})); // worn in the weapon slot
	EXPECT_EQ(summary["kit"]["worn"]["weapon"], item("charter_sword", false));
	EXPECT_EQ(summary["kit"]["bag"], json::array());
	for (const char *field : {"level", "xp", "skill_points", "skills"}) {
		EXPECT_TRUE(summary.contains(field)) << field;
	}
}

TEST_F(Saves, ASaveRoundTripsAndKeepsAFieldTheListDoesNotName) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana"), nullptr, false));
	save["gold"] = 1234;
	save["stash"] = json::array({item("silver_chalice", true), nullptr, item("arming_sword", false)});
	save["kit"]["worn"]["head"] = item("iron_barbute", true);
	save["kit"]["bag"] = json::array({nullptr, item("healing_potion", false)});
	save["skills"] = json::array({"leaping_strike"}); // a node id (step 5: an unknown one is dropped at load)
	save["from_a_newer_server"] = json{{"anything", json::array({1, 2})}};
	write("ana", save);
	now += 60;
	const json loaded = no_uids(json::parse(saves.open("ana"), nullptr, false));
	EXPECT_EQ(loaded["last_seen"], "2026-11-12T23:01:00Z");
	save["last_seen"] = loaded["last_seen"];
	save["rev"] = save["rev"].get<uint64_t>() + 1; // #1886: the open is a write
	EXPECT_EQ(loaded, save);
	EXPECT_EQ(read("ana"), save);
}

TEST_F(Saves, AFieldAddedToTheListAppearsWithItsDefaultAndRoundTrips) {
	store(rules).open("ana"); // written before renown existed
	std::string text;
	std::string err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::poses() + "/save.json", text, err));
	json doc = json::parse(text);
	doc["fields"].push_back(json{{"name", "renown"}, {"kind", "int"}, {"default", 5}});
	SaveRules more;
	ASSERT_TRUE(parse_save_rules(doc.dump(), repo_dir::poses(), more, err)) << err;
	FileSaveStore saves = store(more);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["renown"], 5);
	EXPECT_EQ(read("ana")["renown"], 5);
	json save = read("ana");
	save["renown"] = 9;
	write("ana", save);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["renown"], 9);
	EXPECT_EQ(read("ana")["version"], rules.version); // no version change
}

TEST_F(Saves, ACorruptFileIsMovedAsideNeverOverwritten) {
	fs::create_directories(dir / "saves");
	std::ofstream(dir / "saves" / "ana.json") << "{\"version\": 1, \"name\": \"ana\""; // cut short
	FileSaveStore saves = store(rules);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["created"], "2026-11-12T23:00:00Z"); // started again
	EXPECT_TRUE(fs::exists(dir / "saves" / "ana.bad-20261112T230000Z"));
	std::ifstream aside(dir / "saves" / "ana.bad-20261112T230000Z");
	EXPECT_EQ(std::string(std::istreambuf_iterator<char>(aside), {}), "{\"version\": 1, \"name\": \"ana\"");
	json bad = read("ana");
	bad["stash"] = json::array({item("no_such_item", false)});
	write("ana", bad);
	saves.open("ana");
	EXPECT_TRUE(fs::exists(dir / "saves" / "ana.bad-20261112T230000Z-2"));
}

TEST_F(Saves, AnExtractionBringsItsFoundItemsHomeAndADeathLeavesNothing) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	saves.open("bo");
	const json home = json::array({
			{{"slot", combat::WORN_WEAPON}, {"item", "charter_sword"}, {"found_in_raid", false}, {"owner", 0}},
			{{"slot", combat::kWornSlots}, {"item", "marrow_shard"}, {"found_in_raid", true}, {"owner", 0}},
			{{"slot", combat::kWornSlots + 1}, {"item", "silver_chalice"}, {"found_in_raid", true}, {"owner", 0}},
	});
	const json counts = {{"kills", {{"grunt", 2}}}, {"seams", 1}}; // #1902: passed through untouched
	const json result = {
			{"result", {{"name", "ana"}, {"outcome", "extracted"}, {"tick", 403}, {"home", home}, {"counts", counts}}}};
	const std::string script = "printf '%s\\n' '{\"ready\":27016}' '" + result.dump() + R"(' \
 '{"result":{"name":"bo","outcome":"died","tick":803,"home":[]}}' \
 '{"end":{"recording":"recordings/1.json","ticks":803}}')";
	const std::vector<RaidReport> reports = run_raid(saves, script, request_of({"ana", "bo"}));
	ASSERT_EQ(reports.size(), 4u);
	EXPECT_EQ(reports[0].kind, RaidReport::Kind::kReady);
	EXPECT_EQ(reports[0].port, 27016);
	ASSERT_EQ(reports[0].tickets.size(), 2u);
	EXPECT_EQ(reports[1].kind, RaidReport::Kind::kResult);
	EXPECT_EQ(reports[1].name, "ana");
	EXPECT_EQ(json::parse(reports[1].text)["counts"], counts);
	EXPECT_EQ(reports[2].name, "bo");
	EXPECT_EQ(reports[3].kind, RaidReport::Kind::kEnd);

	const json ana = read("ana");
	EXPECT_TRUE(ana["escrow"].is_null());
	EXPECT_EQ(ana["kit"]["worn"]["weapon"], item("charter_sword", false));
	EXPECT_EQ(ana["kit"]["bag"], json::array()); // #1886: the bag went to the stash, which had room
	EXPECT_EQ(ana["stash"], json::array({item("marrow_shard", true), item("silver_chalice", true)}));
	EXPECT_EQ(ana["xp"], 0); // #1864: a result line without xp adds nothing
	EXPECT_EQ(ana["level"], 1);
	const json bo = read("bo");
	EXPECT_TRUE(bo["escrow"].is_null());
	for (int slot = 0; slot < combat::kWornSlots; ++slot) {
		EXPECT_EQ(bo.at("kit").at("worn").at(combat::worn_slot_name(slot)), nullptr);
	}
	EXPECT_EQ(bo["kit"]["bag"], json::array());

	// The roster the process was given: both players, their kits as loadouts, distinct squad seats.
	const fs::path roster_path = dir / "rosters" / (std::to_string(kNow) + ".json");
	const json roster = json::parse(std::ifstream(roster_path), nullptr, false);
	ASSERT_TRUE(roster.is_object()) << roster_path;
	EXPECT_EQ(roster["raid_id"], kNow);
	EXPECT_EQ(roster["level"], starter.level);
	ASSERT_EQ(roster["players"].size(), 2u);
	EXPECT_EQ(roster["players"][0]["loadout"]["items"]["worn"]["weapon"], "charter_sword");
	EXPECT_EQ(roster["players"][0]["ticket"], reports[0].tickets[0].ticket);
	EXPECT_NE(roster["players"][0]["at"], roster["players"][1]["at"]);
}

// #1019's bot fill: a request's bot squads go into the roster after the people's team as in-sim bots ("bot", "kit")
// named "[BOT] <name>", each a class's kind; the ready report hands out the people's tickets only, and a
// bot's result is dropped (no save, no report). The roster starts a raid world with every bot set and named within a
// raid hello's limits, each bot squad in a room far from the start, every bot on its own spot.
TEST_F(Saves, ABotFillPutsBotSquadsInTheRosterAndSavesNothingOfThem) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	RaidRequest request = request_of({"ana"});
	request.bot_squads = 4;
	request.bot_squad_size = 4;
	request.bot_level = combat::BOT_NORMAL;
	const std::string script = R"(printf '%s\n' '{"ready":27016}' \
 '{"result":{"name":"[BOT] Garrick","outcome":"died","tick":500,"home":[],"xp":{"kept":40}}}' \
 '{"result":{"name":"ana","outcome":"extracted","tick":600,"home":[]}}' '{"end":{"ticks":600}}')";
	const std::vector<RaidReport> reports = run_raid(saves, script, request);
	ASSERT_EQ(reports.size(), 3u);
	EXPECT_EQ(reports[0].kind, RaidReport::Kind::kReady);
	ASSERT_EQ(reports[0].tickets.size(), 1u);
	EXPECT_EQ(reports[0].tickets[0].name, "ana");
	EXPECT_EQ(reports[1].kind, RaidReport::Kind::kResult);
	EXPECT_EQ(reports[1].name, "ana");
	EXPECT_EQ(reports[2].kind, RaidReport::Kind::kEnd);
	EXPECT_TRUE(read("ana")["escrow"].is_null());
	EXPECT_FALSE(fs::exists(dir / "saves" / "[BOT] Garrick.json")); // #1864: its XP goes nowhere either

	const json roster = json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")), nullptr, false);
	ASSERT_EQ(roster["players"].size(), 17u) << roster.dump();
	EXPECT_FALSE(roster["players"][0].contains("bot"));
	std::set<std::string> names;
	Roster world_roster;
	world_roster.seed = roster["seed"].get<uint32_t>();
	std::string err;
	ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), world_roster.texts, err)) << err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::poses() + "/../" + starter.level, world_roster.level, err)) << err;
	RaidHello hello;
	for (size_t i = 0; i < roster["players"].size(); ++i) {
		const json &p = roster["players"][i];
		RosterPlayer player{p["name"], p["team"].get<int32_t>(), p["ticket"].get<uint64_t>(), {}, std::nullopt, p["kind"]};
		ASSERT_TRUE(p.contains("at"));
		player.spot = combat::SpawnSpot{p["at"][0].get<float>(), p["at"][1].get<float>(), p["at"][2].get<float>()};
		if (i != 0) {
			const std::string name = p["name"];
			EXPECT_EQ(name.rfind("[BOT] ", 0), 0u) << name;
			EXPECT_LE(name.size(), kMaxNameBytes) << name;
			EXPECT_FALSE(fs::exists(dir / "saves" / (name + ".json"))) << name;
			names.insert(name);
			EXPECT_EQ(p["team"], 2 + (i - 1) / 4);
			EXPECT_EQ(p["bot"], "normal");
			EXPECT_EQ(p["kit"], true);
			EXPECT_TRUE(p["kind"] == "player" || p["kind"] == "wizard" || p["kind"] == "z_archer" ||
					p["kind"] == "z_assassin" || p["kind"] == "z_spear")
					<< p["kind"];
			player.bot = combat::bot_level_from_name(p["bot"].get<std::string>());
			player.kit = true;
		}
		hello.players.push_back(RaidPlayer{static_cast<int32_t>(i), static_cast<int32_t>(i), player.team, player.name});
		world_roster.players.push_back(player);
	}
	EXPECT_EQ(names.size(), 16u) << "every bot has its own name";
	ByteWriter w;
	EXPECT_TRUE(encode_raid_hello(hello, w)) << "a bot's name fits the raid's roster";
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(start_raid_world(*world, world_roster, err)) << err;
	EXPECT_FALSE(world->is_bot(0));
	const combat::Vec3 ana = world->state().actors[0].pos;
	std::set<std::pair<float, float>> spots;
	for (int i = 1; i < 17; ++i) {
		EXPECT_TRUE(world->is_bot(i)) << i;
		const combat::Vec3 at = world->state().actors[i].pos;
		spots.insert({at.x, at.z});
		EXPECT_GT(std::hypot(at.x - ana.x, at.z - ana.z), 20.0f) << "bot " << i << " stands far from the start";
	}
	EXPECT_EQ(spots.size(), 16u) << "every bot has its own spot";
}

TEST_F(Saves, RivalHumanSquadsUseSeparateAuthoredEntries) {
	FileSaveStore saves = store(rules);
	RaidRequest request;
	request.raid = 1;
	for (uint8_t team = 1; team <= 5; ++team) {
		RaidSquad squad{team, {}};
		for (int seat = 0; seat < 4; ++seat) {
			const std::string name = "delver" + std::to_string(team) + std::to_string(seat);
			saves.open(name);
			squad.names.push_back(name);
		}
		request.squads.push_back(squad);
	}
	run_raid(saves, "exit 0", request);
	const json roster = json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")));
	const json level = json::parse(std::ifstream(fs::path(repo_dir::poses()).parent_path() / starter.level));
	const json &root = level.contains("level") ? level.at("level") : level;
	const json &starts = root.at("raid").at("squad_starts");
	ASSERT_EQ(roster.at("players").size(), 20u);
	std::set<std::pair<double, double>> occupied;
	for (size_t i = 0; i < 20; ++i) {
		const json &at = roster.at("players").at(i).at("at");
		const json &seat = starts.at(i / 4).at(i % 4);
		EXPECT_EQ(at, json::array({seat.at("x"), seat.at("z"), seat.at("yaw_deg")}));
		occupied.emplace(at.at(0).get<double>(), at.at(1).get<double>());
	}
	EXPECT_EQ(occupied.size(), 20u);
}

TEST_F(Saves, ARaidProcessThatExitsWithoutAResultGivesTheKitBack) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	const json before = read("ana");
	const std::vector<RaidReport> reports = run_raid(saves, "exit 1", request_of({"ana"}));
	ASSERT_EQ(reports.size(), 1u);
	EXPECT_EQ(reports[0].kind, RaidReport::Kind::kEnd);
	EXPECT_EQ(json::parse(reports[0].text), json({{"crashed", 1}}));
	const json after = read("ana");
	EXPECT_TRUE(after["escrow"].is_null());
	EXPECT_EQ(after["kit"], before["kit"]);
}

TEST_F(Saves, ASaveFoundInEscrowAtStartUpIsRepaired) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	saves.open("bo");
	const json kit = read("ana")["kit"];
	SavedKit taken;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 7, taken, err)) << err;
	EXPECT_EQ(read("ana")["escrow"], json({{"raid_id", 7}, {"kit", kit}}));
	EXPECT_FALSE(saves.escrow("ana", 8, taken, err)); // one raid at a time

	FileSaveStore restarted = store(rules); // the lobby starts again
	EXPECT_EQ(repaired(restarted), std::vector<std::string>{"ana"});
	EXPECT_TRUE(read("ana")["escrow"].is_null());
	EXPECT_EQ(read("ana")["kit"], kit);
	EXPECT_TRUE(repaired(restarted).empty());
}

// A save from before the shield slot (#871): its 3-slot kit, and the kit in its escrow, load with the shield empty and
// everything else kept; a worn slot the rules do not name is still refused.
TEST_F(Saves, AThreeSlotSaveLoadsWithAnEmptyShield) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana"), nullptr, false));
	save["gold"] = 777;
	save["stash"] = json::array({item("silver_chalice", true), nullptr});
	save["kit"]["worn"] = json{{"weapon", item("charter_sword", false)}, {"head", item("iron_barbute", true)}, {"body", nullptr}};
	save["kit"]["bag"] = json::array({nullptr, item("healing_potion", false)});
	save["escrow"] = json{{"raid_id", 3}, {"kit", save["kit"]}};
	write("ana", save);
	now += 60;
	const json loaded = no_uids(json::parse(saves.open("ana"), nullptr, false));
	EXPECT_FALSE(fs::exists(dir / "saves" / "ana.bad-20261112T230100Z")) << "not moved aside";
	EXPECT_EQ(loaded["gold"], 777);
	EXPECT_EQ(loaded["stash"], save["stash"]);
	EXPECT_EQ(loaded["kit"]["bag"], save["kit"]["bag"]);
	json worn = save["kit"]["worn"];
	for (int slot = 0; slot < combat::kWornSlots; ++slot) {
		worn.emplace(combat::worn_slot_name(slot), nullptr);
	}
	EXPECT_EQ(loaded["kit"]["worn"], worn);
	EXPECT_EQ(loaded["escrow"]["kit"]["worn"], worn);
	EXPECT_EQ(repaired(saves), std::vector<std::string>{"ana"});
	EXPECT_EQ(read("ana")["kit"]["worn"], worn);

	json odd = read("ana");
	odd["kit"]["worn"]["cloak"] = nullptr;
	write("ana", odd);
	saves.open("ana");
	EXPECT_TRUE(fs::exists(dir / "saves" / "ana.bad-20261112T230100Z")) << "an unknown slot is refused";
}

// #2263: a save from before the second weapon set was retired loads with its weapon_2 and shield_2 items in the bag's
// first free slots past the safe slot and those keys gone, nothing moved aside and nothing lost.
TEST_F(Saves, ASecondWeaponSetMovesToTheBag) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana"), nullptr, false));
	save["kit"]["worn"]["weapon"] = item("charter_sword", false);
	save["kit"]["worn"]["weapon_2"] = item("foundry_blade", true);
	save["kit"]["worn"]["shield_2"] = nullptr;
	save["kit"]["bag"] = json::array({nullptr, item("healing_potion", false)});
	write("ana", save);
	now += 60;
	const json loaded = no_uids(json::parse(saves.open("ana"), nullptr, false));
	EXPECT_FALSE(fs::exists(dir / "saves" / "ana.bad-20261112T230100Z")) << "not moved aside";
	EXPECT_FALSE(loaded["kit"]["worn"].contains("weapon_2"));
	EXPECT_FALSE(loaded["kit"]["worn"].contains("shield_2"));
	EXPECT_EQ(loaded["kit"]["worn"]["weapon"], item("charter_sword", false));
	EXPECT_EQ(loaded["kit"]["bag"], json::array({nullptr, item("healing_potion", false), item("foundry_blade", true)}))
			<< "past the safe slot and the potion";
}

TEST_F(Saves, RulesRefuseWhatTheyCannotCheck) {
	std::string err;
	SaveRules out;
	const auto parse = [&](const json &fields) {
		return parse_save_rules(json{{"schema", 1}, {"version", 1}, {"fields", fields}}.dump(), repo_dir::poses(), out, err);
	};
	const json kit = json::parse(std::ifstream(repo_dir::poses() + "/save.json"))["fields"][2];
	ASSERT_EQ(kit["kind"], "kit");
	EXPECT_TRUE(parse(json::array({kit}))) << err;
	EXPECT_FALSE(parse(json::array())) << "no kit";
	EXPECT_FALSE(parse(json::array({kit, json{{"name", "escrow"}, {"kind", "int"}, {"default", 0}}})));
	EXPECT_FALSE(parse(json::array({kit, json{{"name", "x"}, {"kind", "float"}, {"default", 0}}})));
	EXPECT_FALSE(parse(json::array({kit, json{{"name", "x"}, {"kind", "int"}}}))) << "no default";
	EXPECT_FALSE(parse(json::array({kit, json{{"name", "x"}, {"kind", "int"}, {"default", 0}, {"typo", 1}}})));
	EXPECT_FALSE(parse(json::array({kit, json{{"name", "x"}, {"kind", "id_list"}, {"default", json::array({"nope"})}, {"ids_from", {{"file", "items.json"}, {"key", "items"}}}}})));
}

// #874: the body is a choice field. A save from before it gains the default (female) at its next load; set_choice
// changes it and refuses a value or a field that is not one; the raid's roster gives each player its save's body.
TEST_F(Saves, AnOldSaveGainsBodyFemaleAndAProfileChangesIt) {
	FileSaveStore saves = store(rules);
	json old = no_uids(json::parse(saves.open("ana"), nullptr, false));
	old.erase("body");
	write("ana", old);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["body"], "female");
	EXPECT_EQ(read("ana")["body"], "female");
	EXPECT_EQ(read("ana")["version"], rules.version); // no version change
	EXPECT_EQ(saves.set_choice("ana", "body", "male"), "");
	EXPECT_EQ(read("ana")["body"], "male");
	std::string err;
	EXPECT_EQ(saves.choice("ana", "body", err), "male") << err;
	EXPECT_EQ(saves.set_choice("ana", "body", "robot"), "value");
	EXPECT_EQ(saves.set_choice("ana", "gold", "5"), "field");
	EXPECT_EQ(read("ana")["body"], "male");
	EXPECT_EQ(read("ana")["gold"], old["gold"]);
	EXPECT_EQ(saves.choice("cy", "body", err), "female") << "a name with no save yet";
	EXPECT_EQ(saves.choice("ana", "gold", err), "");
}

TEST_F(Saves, TheRosterGivesEachPlayerTheBodyInTheirSave) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	saves.open("bo");
	ASSERT_EQ(saves.set_choice("bo", "body", "male"), "");
	run_raid(saves, "exit 0", request_of({"ana", "bo"}));
	const json roster = json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")), nullptr, false);
	ASSERT_TRUE(roster.contains("players")) << roster.dump();
	ASSERT_EQ(roster["players"].size(), 2u);
	EXPECT_EQ(roster["players"][0]["name"], "ana");
	EXPECT_EQ(roster["players"][0]["loadout"]["body"], "female");
	EXPECT_EQ(roster["players"][1]["loadout"]["body"], "male");
}

// #1003: the class is a choice from classes.json. A profile's class swaps the kit's starter weapon for the new
// class's (the free starter handed back, not stashed); a save wearing another class's weapon opens with it in the
// stash; a raid's escrow arms an empty weapon slot with the class's starter; the roster spawns each class's kind.
TEST_F(Saves, TheClassDecidesTheKitsWeaponAndTheRostersKind) {
	FileSaveStore saves = store(rules);
	DevGrant grant; // #2047: the wizard is parked, a developer lobby's class only
	std::string grant_err;
	ASSERT_TRUE(load_dev_grant(repo_dir::poses(), rules, grant, grant_err)) << grant_err;
	saves.set_developer(grant);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["class"], "sword");
	ASSERT_EQ(saves.set_choice("ana", "class", "wizard"), "");
	json ana = read("ana");
	EXPECT_EQ(ana["kit"]["worn"]["weapon"], item("wizard_staff", false));
	EXPECT_EQ(ana["stash"], json::array({item("charter_sword", false)}));
	EXPECT_EQ(saves.set_choice("ana", "class", "bard"), "value");
	EXPECT_EQ(saves.actor_kind("ana"), "wizard");
	EXPECT_EQ(saves.actor_kind("cy"), "player") << "a name with no save yet: the first class's kind";

	ana["kit"]["worn"]["weapon"] = item("foundry_blade", true); // an old save: a wizard wearing a sword
	write("ana", ana);
	const json opened = no_uids(json::parse(saves.open("ana"), nullptr, false));
	EXPECT_TRUE(opened["kit"]["worn"]["weapon"].is_null());
	EXPECT_EQ(opened["stash"], json::array({item("charter_sword", false), item("foundry_blade", true)})) << "moved to the stash, no loss";
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 5, kit, err)) << err;
	ASSERT_TRUE(kit.worn[0].has_value()); // worn_slots' first: the weapon
	EXPECT_EQ(kit.worn[0]->id, "wizard_staff") << "the raid arms an empty weapon slot with the class's starter";
	ASSERT_TRUE(saves.give_back("ana", 5, err)) << err;

	saves.open("bo");
	run_raid(saves, "exit 0", request_of({"ana", "bo"}));
	const json roster = json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")), nullptr, false);
	ASSERT_EQ(roster["players"].size(), 2u) << roster.dump();
	EXPECT_EQ(roster["players"][0]["kind"], "wizard");
	EXPECT_EQ(roster["players"][0]["loadout"]["items"]["worn"]["weapon"], "wizard_staff");
	EXPECT_EQ(roster["players"][1]["kind"], "player");
	EXPECT_EQ(roster["players"][1]["loadout"]["items"]["worn"]["weapon"], "charter_sword");
}

// Playtest: a class picked through the lobby's "class" profile must survive a reconnect, whose welcome reads
// active_class_id before class.
TEST_F(Saves, AClassChoiceAlsoMovesTheActiveClassId) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	ASSERT_EQ(saves.set_choice("ana", "class", "wizard"), "");
	json ana = read("ana");
	EXPECT_EQ(ana["class"], "wizard");
	EXPECT_EQ(ana["active_class_id"], "wizard");
	ASSERT_EQ(saves.set_choice("ana", "class", "archer"), "");
	EXPECT_EQ(read("ana")["active_class_id"], "archer");
}

// Riftide launch classes: sword, wizard, archer are playable in normal lobbies; assassin & spear remain parked.
TEST_F(Saves, AParkedClassPlaysTheFirstClassOutsideADeveloperLobby) {
	ASSERT_EQ(rules.skills.parked.count("wizard"), 0u);
	ASSERT_EQ(rules.skills.parked.count("archer"), 0u);
	ASSERT_EQ(rules.skills.parked.count("assassin"), 1u);
	ASSERT_EQ(rules.skills.first_class, "sword");
	FileSaveStore saves = store(rules);
	saves.open("ana");
	EXPECT_EQ(saves.set_choice("ana", "class", "wizard"), "") << "Mage is an active Riftide launch class";
	EXPECT_EQ(saves.set_choice("ana", "class", "archer"), "") << "Ranger is an active Riftide launch class";
	EXPECT_EQ(saves.set_choice("ana", "class", "sword"), "");
	EXPECT_EQ(saves.set_choice("ana", "class", "assassin"), "parked");
	json ana = read("ana");
	EXPECT_EQ(ana["class"], "sword");
	ana["class"] = "assassin"; // made in a developer lobby
	write("ana", ana);
	EXPECT_EQ(saves.actor_kind("ana"), "player");
	EXPECT_EQ(json::parse(saves.skills("ana"))["class"], "sword") << "its tree and points are the sword's";
	EXPECT_EQ(read("ana")["class"], "assassin") << "the save keeps the parked class";
	EXPECT_EQ(saves.set_choice("ana", "class", "sword"), "") << "the client reports the class it plays";
	EXPECT_EQ(read("ana")["class"], "assassin") << "and the save still keeps the parked one";
	DevGrant grant;
	std::string err;
	ASSERT_TRUE(load_dev_grant(repo_dir::poses(), rules, grant, err)) << err;
	saves.set_developer(grant);
	EXPECT_EQ(saves.actor_kind("ana"), "z_assassin");
	EXPECT_EQ(json::parse(saves.skills("ana"))["class"], "assassin");
	EXPECT_EQ(saves.set_choice("ana", "class", "spear"), "");
}

TEST_F(Saves, AChoiceNeedsItsValues) {
	std::string err;
	SaveRules out;
	const json kit = json::parse(std::ifstream(repo_dir::poses() + "/save.json"))["fields"][2];
	const auto parse = [&](const json &choice) {
		return parse_save_rules(json{{"schema", 1}, {"version", 1}, {"fields", json::array({kit, choice})}}.dump(),
				repo_dir::poses(), out, err);
	};
	EXPECT_TRUE(parse(json{{"name", "body"}, {"kind", "choice"}, {"values", {"female", "male"}}, {"default", "female"}})) << err;
	EXPECT_FALSE(parse(json{{"name", "body"}, {"kind", "choice"}, {"default", "female"}})) << "no values";
	EXPECT_FALSE(parse(json{{"name", "body"}, {"kind", "choice"}, {"values", {"female", "male"}}, {"default", "x"}}));
	EXPECT_FALSE(parse(json{{"name", "body"}, {"kind", "choice"}, {"values", {"male", "male"}}, {"default", "male"}}));
	EXPECT_FALSE(parse(json{{"name", "body"}, {"kind", "int"}, {"values", {"a"}}, {"default", 0}})) << "values on an int";
	const json classes{{"file", "expedition/classes.json"}, {"key", "classes"}}; // #1003
	EXPECT_TRUE(parse(json{{"name", "class"}, {"kind", "choice"}, {"classes_from", classes}})) << err;
	EXPECT_FALSE(parse(json{{"name", "class"}, {"kind", "choice"}, {"classes_from", classes}, {"default", "sword"}}));
	EXPECT_FALSE(parse(json{{"name", "class"}, {"kind", "choice"}, {"classes_from", classes}, {"values", {"a"}}}));
	EXPECT_FALSE(parse(json{{"name", "class"}, {"kind", "choice"}, {"classes_from", {{"file", "items.json"}, {"key", "items"}}}}))
			<< "items are not classes";
}

TEST_F(Saves, PotionStacksSurviveSaveEscrowAndCrashRecovery) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana")));
	const json stack{{"id", "healing_potion"}, {"fir", true}, {"count", 3}};
	save["stash"] = json::array({stack});
	save["kit"]["bag"] = json::array({stack, item("healing_potion", false)});
	write("ana", save);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["stash"], save["stash"]);
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 7, kit, err)) << err;
	EXPECT_EQ(read("ana")["escrow"]["kit"]["bag"], save["kit"]["bag"]);
	ASSERT_TRUE(saves.give_back("ana", 7, err)) << err;
	FileSaveStore restarted = store(rules);
	EXPECT_EQ(no_uids(json::parse(restarted.open("ana")))["kit"]["bag"], save["kit"]["bag"]);
	// Legacy singleton records stay byte-for-byte compatible in shape.
	EXPECT_FALSE(read("ana")["kit"]["bag"][1].contains("count"));
}

TEST_F(Saves, PotionCountsOutsideTheItemLimitAreRefused) {
	FileSaveStore saves = store(rules);
	const json original = no_uids(json::parse(saves.open("ana")));
	for (const json &count : {json(0), json(-1), json(1), json(6), json(129), json(2.5), json("3"), json(true)}) {
		json save = original;
		save["stash"] = json::array({{{"id", "healing_potion"}, {"fir", false}, {"count", count}}});
		write("ana", save);
		EXPECT_TRUE(no_uids(json::parse(saves.open("ana")))["stash"].empty()) << count;
	}
	json save = original;
	save["stash"] = json::array({{{"id", "silver_chalice"}, {"fir", true}, {"count", 2}}});
	write("ana", save);
	EXPECT_TRUE(no_uids(json::parse(saves.open("ana")))["stash"].empty()) << "unstackable items stay singleton";
	save = original;
	save["kit"]["worn"]["weapon"] = {{"id", "charter_sword"}, {"fir", false}, {"count", 2}};
	write("ana", save);
	EXPECT_FALSE(no_uids(json::parse(saves.open("ana")))["kit"]["worn"]["weapon"].contains("count"));
}

TEST_F(Saves, PotionStacksReachTheRosterAndExtractionSurvivesFreshLogin) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana")));
	save["kit"]["bag"] = json::array({{{"id", "healing_potion"}, {"fir", false}, {"count", 5}}});
	write("ana", save);
	const json home = json::array({{{"slot", combat::kWornSlots}, {"item", "healing_potion"},
			{"found_in_raid", true}, {"count", 3}}});
	const json result{{"result", {{"name", "ana"}, {"outcome", "extracted"}, {"tick", 403}, {"home", home}}}};
	const std::string script = "printf '%s\\n' '{\"ready\":27016}' '" + result.dump() +
			"' '{\"end\":{\"ticks\":403}}'";
	const auto reports = run_raid(saves, script, request_of({"ana"}));
	ASSERT_EQ(reports.size(), 3u);
	const json roster = json::parse(std::ifstream(dir / "rosters" / (std::to_string(kNow) + ".json")));
	EXPECT_EQ(roster["players"][0]["loadout"]["items"]["bag"], json::array({"healing_potion*5"}));
	FileSaveStore restarted = store(rules);
	const json loaded = no_uids(json::parse(restarted.open("ana")));
	EXPECT_TRUE(loaded["escrow"].is_null());
	EXPECT_EQ(loaded["stash"][0], (json{{"id", "healing_potion"}, {"fir", true}, {"count", 3}})); // #1886: a stack whole
}

// #1864: a settle adds the raid's kept XP for every outcome (the sim applied the death rule), sets the level from the
// total (progression.json's level_xp 0, 75, 170) and the skill points free with it; a death still empties the kit.
TEST_F(Saves, ASettleAddsTheKeptXpAndTheLevelFollows) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana")));
	save["xp"] = 50;
	write("ana", save);
	const int64_t spent = rules.skills.points_per_level - json::parse(saves.skills("ana"))["skill_points"].get<int64_t>();
	SavedKit kit;
	SettledXp xp;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 7, kit, err)) << err;
	ASSERT_TRUE(saves.settle(7, line_of("ana", "extracted", {}, 120), xp, err)) << err;
	EXPECT_EQ(xp.level_before, 1);
	EXPECT_EQ(xp.level, 3);
	EXPECT_EQ(xp.total, 170);
	json ana = read("ana");
	EXPECT_EQ(ana["xp"], 170);
	EXPECT_EQ(ana["level"], 3);
	EXPECT_EQ(ana["skill_points"], 3 * rules.skills.points_per_level - spent);

	ASSERT_TRUE(saves.escrow("ana", 8, kit, err)) << err;
	ASSERT_TRUE(saves.settle(8, line_of("ana", "died", {{combat::WORN_WEAPON, {"charter_sword", false, 1}}}, 30), xp, err))
			<< err;
	ana = read("ana");
	EXPECT_EQ(ana["xp"], 200);
	EXPECT_EQ(xp.level_before, 3);
	EXPECT_EQ(xp.total, 200);
	EXPECT_TRUE(ana["escrow"].is_null());
	for (int slot = 0; slot < combat::kWornSlots; ++slot) {
		EXPECT_EQ(ana.at("kit").at("worn").at(combat::worn_slot_name(slot)), nullptr);
	}
	EXPECT_EQ(ana["kit"]["bag"], json::array());
}

// #1886: an extract with 3 bag items and 2 free stash slots puts the first two, in bag order, in the stash and packs
// the third into the bag (Stash.take_home, stacks whole); worn stays worn. rev rises by one a write; last_raid holds the
// outcome, the XP line and each item with where it went, and after a death what was lost. take_result shows it once;
// save_text is the save with its rev.
TEST_F(Saves, AnExtractFillsTheStashFirstAndLastRaidSaysWhereEachWent) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana")));
	const uint32_t capacity = stash_capacity(rules, json::object()); // #1999: a save with no upgrade
	ASSERT_GE(capacity, 3u);
	save["stash"] = json::array();
	for (uint32_t i = 0; i + 2 < capacity; ++i) {
		save["stash"].push_back(item("silver_chalice", false));
	}
	write("ana", save);
	const uint64_t rev = no_uids(json::parse(saves.open("ana")))["rev"].get<uint64_t>();
	EXPECT_EQ(read("ana")["rev"], rev);
	SavedKit kit;
	SettledXp xp;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 7, kit, err)) << err;
	EXPECT_EQ(read("ana")["rev"], rev + 1);
	const std::vector<HomeItem> home{{combat::WORN_WEAPON, {"charter_sword", false, 1}},
			{combat::kWornSlots + 3, {"healing_potion", true, 3}}, {combat::kWornSlots, {"marrow_shard", true, 1}},
			{combat::kWornSlots + 2, {"silver_chalice", true, 1}}};
	ASSERT_TRUE(saves.settle(7, line_of("ana", "extracted", home, 40, 403), xp, err)) << err;
	json ana = read("ana");
	EXPECT_EQ(ana["rev"], rev + 2);
	const std::string last = std::to_string(capacity - 1);
	const std::string before_last = std::to_string(capacity - 2);
	EXPECT_EQ(ana["kit"]["worn"]["weapon"], item("charter_sword", false));
	EXPECT_EQ(ana["stash"][capacity - 2], item("marrow_shard", true));
	EXPECT_EQ(ana["stash"][capacity - 1], item("silver_chalice", true));
	EXPECT_EQ(ana["stash"].size(), capacity);
	EXPECT_EQ(ana["kit"]["bag"], json::array({{{"id", "healing_potion"}, {"fir", true}, {"count", 3}}}));
	EXPECT_EQ(ana["last_raid"], json::parse(R"({"raid_id": 7, "outcome": "extracted", "tick": 403,
			"xp": {"gained": 40, "level_before": 1, "level": 1, "total": 40},
			"items": [{"id": "charter_sword", "fir": false, "count": 1, "where": "worn:weapon"},
				{"id": "marrow_shard", "fir": true, "count": 1, "where": "stash:)" +
										before_last + R"("},
				{"id": "silver_chalice", "fir": true, "count": 1, "where": "stash:)" +
										last + R"("},
				{"id": "healing_potion", "fir": true, "count": 3, "where": "bag:0"}],
			"lost": [], "shown": false})"));

	ASSERT_TRUE(saves.escrow("ana", 8, kit, err)) << err;
	ASSERT_TRUE(saves.settle(8, line_of("ana", "died", {}, 10, 812), xp, err)) << err;
	ana = read("ana");
	EXPECT_EQ(ana["rev"], rev + 4);
	EXPECT_EQ(ana["kit"]["bag"], json::array());
	EXPECT_EQ(ana["last_raid"]["outcome"], "died");
	EXPECT_EQ(ana["last_raid"]["xp"], json::parse(R"({"gained": 10, "level_before": 1, "level": 1, "total": 50})"));
	EXPECT_EQ(ana["last_raid"]["items"], json::array());
	EXPECT_EQ(ana["last_raid"]["lost"], json::parse(R"([{"id": "charter_sword", "fir": false, "count": 1},
			{"id": "healing_potion", "fir": true, "count": 3}])"));
	EXPECT_FALSE(saves.settle(8, line_of("ana", "died", {}, 10, 812), xp, err)) << "a result applies once";

	const json shown = json::parse(saves.take_result("ana"));
	EXPECT_EQ(shown["outcome"], "died");
	EXPECT_EQ(shown["tick"], 812);
	EXPECT_EQ(shown["home"], json::array());
	EXPECT_FALSE(shown.contains("shown"));
	EXPECT_EQ(read("ana")["last_raid"]["shown"], true);
	EXPECT_EQ(read("ana")["rev"], rev + 5);
	EXPECT_EQ(saves.take_result("ana"), "");
	EXPECT_EQ(read("ana")["rev"], rev + 5) << "nothing to show: nothing written";
	uint64_t sent_rev = 0;
	std::string text;
	ASSERT_TRUE(saves.save_text("ana", sent_rev, text));
	EXPECT_EQ(sent_rev, rev + 5);
	EXPECT_EQ(no_uids(json::parse(text)), read("ana"));
	EXPECT_FALSE(saves.save_text("nobody", sent_rev, text));
}

// #1888: a login, an escrow, a settle of an extract with the kit and one new item home and 120 XP, and a death each
// write one journal row, with the rev the save then has; a name's item deltas (n x d) sum to the change in its kit and
// stash. At start, a row ahead of its save is voided once, and a name level with its save is not.
TEST_F(Saves, EachChangeWritesOneJournalRowAndItsItemDeltasAddUp) {
	FileSaveStore saves = store(rules);
	saves.set_journal(Journal((dir / "journal").string(), [this] { return now * 1000; }));
	const auto rows = [this] {
		std::vector<json> out;
		std::ifstream file(dir / "journal" / "2026-11-12.jsonl");
		for (std::string line; std::getline(file, line);) {
			if (const json row = json::parse(line, nullptr, false); !row.contains("journal")) {
				out.push_back(row);
			}
		}
		return out;
	};
	const auto held = [this](const json &save) { // each id's count in the kit and the item lists, escrow apart
		std::map<std::string, int64_t> out;
		const auto add = [&out](const json &item) {
			if (item.is_object()) {
				out[item["id"].get<std::string>()] += item.value("count", 1);
			}
		};
		for (const SaveField &f : rules.fields) {
			if (f.kind == SaveField::Kind::kKit) {
				for (const auto &[slot, item] : save[f.name]["worn"].items()) {
					add(item);
				}
			}
			for (const json &item : f.kind == SaveField::Kind::kKit ? save[f.name]["bag"]
							: f.kind == SaveField::Kind::kItemList  ? save[f.name]
																	: json::array()) {
				add(item);
			}
		}
		return out;
	};
	const auto tagged = [](const json &row, const std::string &tag, int d) {
		return std::count_if(row["items"].begin(), row["items"].end(),
				[&](const json &i) { return i["tag"] == tag && i["d"] == d; });
	};
	saves.open("ana");
	ASSERT_EQ(rows().size(), 1u);
	EXPECT_EQ(rows()[0], json({{"t", now * 1000}, {"name", "ana"}, {"rev", read("ana")["rev"]}, {"op", "open"}}));
	const std::map<std::string, int64_t> before = held(read("ana"));

	SavedKit kit;
	SettledXp xp;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 7, kit, err)) << err;
	const std::vector<HomeItem> home = [&kit] {
		std::vector<HomeItem> out;
		const uint32_t worn = static_cast<uint32_t>(kit.worn.size());
		uint32_t free = 0;
		for (uint32_t i = 0; i < worn; ++i) {
			if (kit.worn[i]) {
				out.push_back({i, *kit.worn[i]});
			}
		}
		for (uint32_t i = 0; i < kit.bag.size(); ++i) {
			if (kit.bag[i]) {
				out.push_back({worn + i, *kit.bag[i]});
				free = i + 1;
			}
		}
		out.push_back({worn + free, {"marrow_shard", true, 1}}); // the one new item
		return out;
	}();
	ASSERT_GE(home.size(), 2u) << "the starting kit has items";
	const json escrow = rows().back();
	EXPECT_EQ(rows().size(), 2u);
	EXPECT_EQ(escrow["op"], "escrow");
	EXPECT_EQ(escrow["raid"], 7);
	EXPECT_EQ(escrow["rev"], read("ana")["rev"]);
	EXPECT_EQ(tagged(escrow, "escrow", -1), static_cast<int64_t>(home.size() - 1));
	EXPECT_EQ(escrow["items"].size(), home.size() - 1);

	ASSERT_TRUE(saves.settle(7, line_of("ana", "extracted", home, 120), xp, err)) << err;
	const json extract = rows().back();
	EXPECT_EQ(rows().size(), 3u);
	EXPECT_EQ(extract["op"], "settle");
	EXPECT_EQ(extract["raid"], 7);
	EXPECT_EQ(extract["xp"], 120);
	EXPECT_EQ(extract["rev"], read("ana")["rev"]);
	EXPECT_EQ(tagged(extract, "escrow", 1), static_cast<int64_t>(home.size() - 1));
	EXPECT_EQ(tagged(extract, "raid_lost", -1), 0);
	EXPECT_EQ(extract["items"].back(),
			json({{"id", "marrow_shard"}, {"n", 1}, {"fir", true}, {"d", 1}, {"tag", "raid_home"}}));
	EXPECT_EQ(extract["items"].size(), home.size());

	ASSERT_TRUE(saves.escrow("ana", 8, kit, err)) << err;
	ASSERT_TRUE(saves.settle(8, line_of("ana", "died", {}, 10), xp, err)) << err;
	ASSERT_EQ(rows().size(), 5u);
	const json death = rows().back();
	EXPECT_EQ(death["op"], "settle");
	EXPECT_EQ(death["xp"], 10);
	EXPECT_EQ(death["rev"], read("ana")["rev"]);
	EXPECT_GT(tagged(death, "escrow", 1), 0);
	EXPECT_EQ(tagged(death, "raid_lost", -1), tagged(death, "escrow", 1));
	EXPECT_EQ(tagged(death, "raid_home", 1), 0);

	std::map<std::string, int64_t> sum = before;
	for (const json &row : rows()) {
		for (const json &i : row.value("items", json::array())) {
			sum[i["id"].get<std::string>()] += i["n"].get<int64_t>() * i["d"].get<int64_t>();
		}
	}
	std::erase_if(sum, [](const auto &entry) { return entry.second == 0; });
	EXPECT_EQ(sum, held(read("ana")));

	saves.open("bob");
	Journal crashed((dir / "journal").string(), [this] { return now * 1000; }); // a row whose save was never written
	ASSERT_TRUE(crashed.append(bare_row("ana", "escrow", read("ana")["rev"].get<int64_t>() + 1), err)) << err;
	EXPECT_EQ(saves.void_unsaved(), std::vector<std::string>{"ana"});
	EXPECT_EQ(rows().back(), json({{"t", now * 1000}, {"name", "ana"}, {"rev", read("ana")["rev"].get<int64_t>() + 1}, {"op", "void"}}));
	EXPECT_EQ(saves.void_unsaved(), std::vector<std::string>{});
}

// #1886: a save from before rev reads as rev 0, and its first write makes it 1.
TEST_F(Saves, ASaveWithoutRevReadsAsZero) {
	FileSaveStore saves = store(rules);
	json save = no_uids(json::parse(saves.open("ana")));
	save.erase("rev");
	write("ana", save);
	uint64_t rev = 99;
	std::string text;
	ASSERT_TRUE(saves.save_text("ana", rev, text));
	EXPECT_EQ(rev, 0u);
	EXPECT_EQ(no_uids(json::parse(saves.open("ana")))["rev"], 1);
}

TEST_F(Saves, InvalidExtractedCountsLeaveEscrowRecoverable) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 7, kit, err)) << err;
	for (int32_t count : {0, -1, 6, 129}) {
		SettledXp xp;
		EXPECT_FALSE(saves.settle(7, line_of("ana", "extracted", {{combat::kWornSlots, {"healing_potion", true, count}}}, 0),
				xp, err));
		EXPECT_TRUE(read("ana")["escrow"].is_object());
	}
	ASSERT_TRUE(saves.give_back("ana", 7, err)) << err;
}

// #1363: a developer lobby (combat_server lobby --mode developer) gives a new dev-mode save dev_mode.json's gold, the
// level cap's level, XP and skill points (none spent) and every class's full_kit in the stash, and says "mode":
// "developer" in what open() returns, never in the file. A normal store treats the name as any other, and drops a
// mode a hand put in the file.
TEST_F(Saves, ADeveloperLobbyGrantsANewDevModeSaveAndSaysItsMode) {
	std::string err;
	const auto poses = [](const char *file) { // #2078: with poses/balance.json's numbers in it
		std::string text;
		std::string read_err;
		EXPECT_TRUE(combat::read_pose_file(repo_dir::poses(), file, text, read_err)) << read_err;
		return json::parse(text, nullptr, false);
	};
	const json dev = poses("dev_mode.json");
	const json progression = poses("progression.json");
	const json classes = poses("expedition/classes.json");
	const json items = poses("items.json");
	FileSaveStore normal = store(rules);
	const json plain = no_uids(json::parse(normal.open("dev-mode"), nullptr, false));
	EXPECT_FALSE(plain.contains("mode"));
	EXPECT_EQ(plain["gold"], items["starting_gold"]);
	EXPECT_EQ(plain["level"], 1);
	EXPECT_EQ(plain["stash"], json::array());
	fs::remove(dir / "saves" / "dev-mode.json");

	DevGrant grant;
	ASSERT_TRUE(load_dev_grant(repo_dir::poses(), rules, grant, err)) << err;
	FileSaveStore developer = store(rules);
	EXPECT_FALSE(developer.developer());
	developer.set_developer(grant);
	EXPECT_TRUE(developer.developer());
	const json granted = no_uids(json::parse(developer.open("dev-mode"), nullptr, false));
	const int64_t max_level = progression["max_level"].get<int64_t>();
	EXPECT_EQ(granted["mode"], "developer");
	EXPECT_EQ(granted["gold"], dev["gold"]);
	EXPECT_EQ(granted["level"], max_level);
	EXPECT_EQ(granted["xp"], progression["level_xp"][static_cast<size_t>(max_level - 1)]);
	EXPECT_EQ(granted["skill_points"], max_level * progression["points_per_level"].get<int64_t>());
	json full = json::array();
	for (const json &c : classes["classes"]) {
		for (const json &id : c["full_kit"]) {
			full.push_back(item(id.get<std::string>(), false));
		}
	}
	ASSERT_GE(full.size(), 6u); // the wizard's set alone is six pieces
	EXPECT_EQ(granted["stash"], full);
	EXPECT_EQ(granted["kit"]["worn"]["weapon"], item("charter_sword", false)); // the starting kit as any new save
	json on_disk = read("dev-mode");
	EXPECT_FALSE(on_disk.contains("mode")); // the file never says it
	EXPECT_EQ(on_disk["stash"], full);

	const json again = no_uids(json::parse(developer.open("dev-mode"), nullptr, false));
	EXPECT_EQ(again["stash"], full) << "the grant is once, on create";
	const json other = no_uids(json::parse(developer.open("ana"), nullptr, false));
	EXPECT_EQ(other["mode"], "developer"); // every player there may use the developer options
	EXPECT_EQ(other["gold"], items["starting_gold"]); // only the name is granted
	EXPECT_EQ(other["stash"], json::array());

	on_disk["mode"] = "developer"; // a hand put it in the file: a normal lobby still does not say it
	write("dev-mode", on_disk);
	const json served = no_uids(json::parse(normal.open("dev-mode"), nullptr, false));
	EXPECT_FALSE(served.contains("mode"));
	EXPECT_FALSE(read("dev-mode").contains("mode"));
	EXPECT_EQ(served["stash"], full); // what the save holds stays its own
}

TEST_F(Saves, TheDeveloperGrantNeedsItsFields) {
	std::string err;
	DevGrant grant;
	SaveRules renamed = rules;
	for (SaveField &f : renamed.fields) {
		f.name = f.name == "xp" ? "experience" : f.name;
	}
	EXPECT_FALSE(load_dev_grant(repo_dir::poses(), renamed, grant, err));
	EXPECT_NE(err.find("xp"), std::string::npos) << err;
	EXPECT_FALSE(load_dev_grant((dir / "nowhere").string(), rules, grant, err));
}

TEST_F(Saves, UtilityStacksAndPhase1MetaRoundTripOnSettle) {
	FileSaveStore saves = store(rules);
	const json initial = json::parse(saves.open("ana"), nullptr, false);
	const uint64_t rev = initial["rev"].get<uint64_t>();
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(saves.escrow("ana", 9, kit, err)) << err;

	SavedItem pot;
	pot.id = "healing_potion";
	pot.fir = true;
	pot.count = 3;

	SavedItem rare_sword;
	rare_sword.id = "arming_sword";
	rare_sword.fir = true;
	rare_sword.count = 1;
	rare_sword.rarity = 3;
	rare_sword.max_lives = 3;
	rare_sword.lives_remaining = 2;
	rare_sword.perks = {1, 4, 0};
	rare_sword.has_extracted = true;
	rare_sword.extracted = true;

	const std::vector<HomeItem> home{
			{static_cast<uint32_t>(combat::WORN_UTILITY), pot},
			{static_cast<uint32_t>(combat::kWornSlots), rare_sword},
	};
	SettledXp xp;
	ASSERT_TRUE(saves.settle(9, line_of("ana", "extracted", home, 30, 500), xp, err)) << err;

	const json saved = read("ana");
	EXPECT_EQ(saved["rev"], rev + 2);
	const json &util = saved["kit"]["worn"]["utility_1"];
	ASSERT_TRUE(util.is_object()) << saved.dump();
	EXPECT_EQ(util["id"], "healing_potion");
	EXPECT_EQ(util["count"], 3);
	EXPECT_EQ(util["fir"], true);

	// Reload from fresh store to verify Phase 1 metadata and utility stack count round-trip.
	FileSaveStore reloaded = store(rules);
	const json loaded = no_uids(json::parse(reloaded.open("ana"), nullptr, false));
	EXPECT_EQ(loaded["kit"]["worn"]["utility_1"]["id"], "healing_potion");
	EXPECT_EQ(loaded["kit"]["worn"]["utility_1"]["count"], 3);
	ASSERT_FALSE(loaded["stash"].empty());
	const json &st_sword = loaded["stash"].back();
	EXPECT_EQ(st_sword["id"], "arming_sword");
	EXPECT_EQ(st_sword["rarity"], 3);
	EXPECT_EQ(st_sword["max_lives"], 3);
	EXPECT_EQ(st_sword["lives_remaining"], 2);
	EXPECT_EQ(st_sword["perks"], json::array({1, 4, 0}));
}

} // namespace
} // namespace net
