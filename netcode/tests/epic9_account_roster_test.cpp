// Epic 9 Roster (`1 Class = 1 Hero`), Safe Pocket Extracted rule, Charter Starter Kit & Hideout Station tests.
#include "net/account.h"
#include "net/durability.h"
#include "net/market.h"
#include "net/roster_players.h"
#include "net/save_rows.h"
#include "net/saves.h"

#include "combat/raid.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <array>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kNow = 1794524400;

struct Epic9Roster : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_epic9_roster_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		reopen();
	}
	void TearDown() override { fs::remove_all(dir); }
	void reopen() {
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kNow; });
		std::string err;
		ASSERT_TRUE(store->set_market((dir / "state" / "market.json").string(), err)) << err;
	}
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	std::string op(const std::string &name, const std::string &what, const json &args) {
		return store->account(name, read(name)["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
	}

	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Epic9Roster, HeroSwitchPersistsMannequinsAcrossRestartAndDepositsBag) {
	store->open("kael");
	json k = read("kael");
	k["gold"] = 2000;
	k["stash"] = json::array({json{{"id", "arming_sword"}, {"fir", true}}, json{{"id", "wizard_staff"}, {"fir", true}}});
	k["kit"]["bag"] = json::array({nullptr, json{{"id", "healing_potion"}, {"fir", true}, {"count", 2}}});
	write("kael", k);

	ASSERT_EQ(op("kael", "move", {{"from", "stash:0"}, {"to", "worn:weapon"}}), "");
	ASSERT_EQ(op("kael", "switch_hero", {{"class", "wizard"}}), "");

	json after_switch = read("kael");
	EXPECT_EQ(after_switch["active_class_id"], "wizard");
	EXPECT_TRUE(after_switch["kit"]["worn"]["weapon"].is_null());
	bool found_potion = false;
	for (const json &s : after_switch["stash"]) {
		if (s.is_object() && s["id"] == "healing_potion") found_potion = true;
	}
	EXPECT_TRUE(found_potion) << "class_bag auto-deposits to Shared Vault on hero switch";

	// Equip staff on Mage and switch back across store restart
	size_t staff_slot = 0;
	for (size_t i = 0; i < after_switch["stash"].size(); ++i) {
		if (after_switch["stash"][i].is_object() && after_switch["stash"][i]["id"] == "wizard_staff") {
			staff_slot = i;
			break;
		}
	}
	ASSERT_EQ(op("kael", "move", {{"from", "stash:" + std::to_string(staff_slot)}, {"to", "worn:weapon"}}), "");
	ASSERT_EQ(op("kael", "switch_hero", {{"class", "sword"}}), "");

	reopen();
	store->open("kael");
	const json reloaded = read("kael");
	EXPECT_EQ(reloaded["active_class_id"], "sword");
	EXPECT_EQ(reloaded["kit"]["worn"]["weapon"]["id"], "arming_sword");
	EXPECT_EQ(reloaded["classes"]["wizard"]["worn"]["weapon"]["id"], "wizard_staff");
	EXPECT_EQ(reloaded["gold"], 2000);
}

TEST_F(Epic9Roster, RangerKeepsUniversalArmorFromMerchantThroughRaidSpawn) {
	store->open("lyra");
	json save = read("lyra");
	save["gold"] = 5000;
	save["stash"] = json::array();
	save["kit"]["bag"] = json::array();
	write("lyra", save);
	ASSERT_EQ(op("lyra", "switch_hero", {{"class", "archer"}}), "");

	// #23: Garran stocks ringmail and swords. Only the armor fits every hero.
	EXPECT_EQ(op("lyra", "buy", {{"vendor", "mara_thorn"}, {"id", "ringmail_coif"}}),
			"This merchant does not sell that.");
	EXPECT_EQ(op("lyra", "buy", {{"vendor", "garran_flint"}, {"id", "arming_sword"}}),
			"Your class cannot equip this item.");
	struct Piece {
		const char *id;
		int slot;
	};
	const Piece pieces[] = {{"ringmail_coif", combat::WORN_HEAD}, {"ringmail_shirt", combat::WORN_BODY},
			{"ringmail_mitts", combat::WORN_HANDS}, {"ringmail_boots", combat::WORN_FEET}};
	std::array<uint32_t, combat::kWornSlots> uids{};
	for (const auto &[id, slot] : pieces) {
		SCOPED_TRACE(id);
		ASSERT_EQ(op("lyra", "buy", {{"vendor", "garran_flint"}, {"id", id}}), "");
		const json purchase = read("lyra")["stash"][0];
		ASSERT_TRUE(purchase.is_object());
		ASSERT_EQ(purchase["id"], id);
		uids[slot] = purchase.value("uid", 0u);
		ASSERT_NE(uids[slot], 0u);
		const std::string target = std::string("worn:") + combat::worn_slot_name(slot);
		ASSERT_EQ(op("lyra", "move", {{"from", "stash:0"}, {"to", target}}), "");
	}

	reopen();
	store->open("lyra");
	const json loaded = read("lyra");
	const auto kind = store->actor_kind("lyra");
	ASSERT_EQ(kind, "z_archer");
	SavedKit kit;
	std::string err, level;
	ASSERT_TRUE(store->escrow("lyra", 7, kit, err)) << err;
	ASSERT_TRUE(kit.worn[combat::WORN_WEAPON]);
	EXPECT_EQ(kit.worn[combat::WORN_WEAPON]->id, "archer_bow");
	for (const auto &[id, slot] : pieces) {
		SCOPED_TRACE(id);
		const auto &equipped = loaded["kit"]["worn"][combat::worn_slot_name(slot)];
		ASSERT_TRUE(equipped.is_object());
		EXPECT_EQ(equipped.value("uid", 0u), uids[slot]);
		ASSERT_TRUE(kit.worn[slot]);
		EXPECT_EQ(kit.worn[slot]->uid, uids[slot]);
	}

	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_test.json", level, err)) << err;
	ASSERT_TRUE(world->load_arena(level, err)) << err;
	// Use the server roster format for the equipped weapon and four armor slots.
	json loadout;
	loadout["items"]["worn"]["weapon"] = kit.worn[combat::WORN_WEAPON]->id;
	for (const auto &piece : pieces) {
		const auto &equipped = *kit.worn[piece.slot];
		const char *slot = combat::worn_slot_name(piece.slot);
		loadout["items"]["worn"][slot] = equipped.id;
		loadout["items"]["uids"]["worn"][slot] = equipped.uid;
	}
	const auto players = json::array({json{{"name", "lyra"}, {"kind", kind}, {"ticket", 1u}, {"team", 1}, {"at", {0, -16, 0}},
			{"loadout", loadout}}});
	Roster roster;
	ASSERT_TRUE(read_roster_players(players, *world, roster, err)) << err;
	ASSERT_EQ(roster.players.size(), 1u);
	const auto &p = roster.players.front();
	ASSERT_EQ(world->spawn(p.kind, p.team, p.loadout, p.spot), 0) << world->last_error();
	ASSERT_TRUE(world->step()) << world->last_error();
	for (const auto &[id, slot] : pieces) {
		SCOPED_TRACE(id);
		const auto &item = world->raid_state().players[0].worn[slot];
		EXPECT_EQ(item.def, world->raid_data().items.find(id));
		EXPECT_EQ(item.uid, uids[slot]);
	}
}

TEST_F(Epic9Roster, SafePocketStripsExtractedOnDeathAndCharterKitArmsEmptySlots) {
	store->open("lyra");
	json l = read("lyra");
	l["gold"] = 1000;
	l["stash"] = json::array({json{{"id", "gilded_seal"}, {"fir", true}}, json{{"id", "arming_sword"}, {"fir", true}}});
	write("lyra", l);

	EXPECT_EQ(op("lyra", "move", {{"from", "stash:1"}, {"to", "bag:0"}}),
			"Only a valuable or a key goes in the safe slot.");
	ASSERT_EQ(op("lyra", "move", {{"from", "stash:0"}, {"to", "bag:0"}}), "");

	ASSERT_EQ(op("lyra", "charter_kit", json::object()), "");
	const json armed = read("lyra");
	EXPECT_EQ(armed["kit"]["worn"]["weapon"]["id"], "charter_sword");
	EXPECT_EQ(armed["kit"]["worn"]["body"]["id"], "charter_jack");

	SavedKit kit;
	std::string err;
	ASSERT_TRUE(store->escrow("lyra", 12, kit, err)) << err;
	const uint32_t seal_uid = read("lyra")["escrow"]["kit"]["bag"][0].value("uid", 0u);
	SettledXp xp;
	ASSERT_TRUE(store->settle(12,
			ResultLine{"lyra", "died", 400, {{static_cast<uint32_t>(combat::kWornSlots + combat::kSafeBagSlot), {"gilded_seal", true, 1, seal_uid}}},
					0, "", {}},
			xp, err))
			<< err;

	size_t recovered_slot = 0;
	bool found = false;
	const json post_death = read("lyra");
	for (size_t i = 0; i < post_death["stash"].size(); ++i) {
		if (post_death["stash"][i].is_object() && post_death["stash"][i]["id"] == "gilded_seal") {
			recovered_slot = i;
			found = true;
			EXPECT_FALSE(post_death["stash"][i]["extracted"].get<bool>())
					<< "Safe Pocket death recovery loses Extracted Market tag";
		}
	}
	ASSERT_TRUE(found);
	EXPECT_EQ(op("lyra", "market_list", {{"from", "stash:" + std::to_string(recovered_slot)}, {"price", 300}}),
			"Only Extracted (Found-in-Raid) items can be listed on Player Market.");
}

TEST_F(Epic9Roster, HideoutUpgradesExpandSafePocketAndScrapReturn) {
	store->open("nyx");
	json n = read("nyx");
	n["gold"] = 3000;
	n["stash"] = json::array({json{{"id", "arming_sword"}, {"fir", true}}, json{{"id", "gilded_seal"}, {"fir", true}}});
	write("nyx", n);

	ASSERT_EQ(op("nyx", "upgrade_station", {{"station", "ward_shrine"}}), "");
	ASSERT_EQ(op("nyx", "upgrade_station", {{"station", "armory_bench"}}), "");
	const json upgraded = read("nyx");
	EXPECT_EQ(upgraded["safe_pocket_slots"], 2);
	EXPECT_EQ(upgraded["hideout_armory_bench"], 2);
	// Safe Pocket slot 1 now accepts valuables too!
	ASSERT_EQ(op("nyx", "move", {{"from", "stash:1"}, {"to", "bag:1"}}), "");
	// Armory Bench T2 yields 60% scrap instead of 50%
	const int64_t sword_val = rules.account.items.at("arming_sword").value;
	const int64_t expected_t2_scrap = scrap_gold_value(sword_val, 3, 3, 2);
	const int64_t gold_before = read("nyx")["gold"].get<int64_t>();
	ASSERT_EQ(op("nyx", "scrap", {{"from", "stash:0"}}), "");
	EXPECT_EQ(read("nyx")["gold"].get<int64_t>() - gold_before, expected_t2_scrap);
}

} // namespace
} // namespace net
