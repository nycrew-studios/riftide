// #1998, contracts and trader task chains (net/contracts.h): the same player and day draw the same contracts; a
// settled raid moves the right ones; a done contract pays once; the reroll costs its gold and works once a UTC day;
// a task pays reputation, which raises loyalty when the other two conditions hold.
#include "net/account.h"
#include "net/contracts.h"
#include "net/loyalty.h"
#include "net/saves.h"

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

constexpr int64_t kStart = 1794524400; // 2026-11-12T23:00:00Z, a Thursday
constexpr int64_t kDay = 86400;

size_t index_of(const std::vector<Goal> &pool, const std::string &id) {
	for (size_t i = 0; i < pool.size(); ++i) {
		if (pool[i].id == id) {
			return i;
		}
	}
	ADD_FAILURE() << "no goal " << id;
	return 0;
}

struct Contracts : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_contracts_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(rules.account.contracts.loaded);
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [this] { return now; });
	}
	void TearDown() override { fs::remove_all(dir); }
	const ContractRules &c() const { return rules.account.contracts; }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	// ana's save holding today's dailies `daily` (pool ids) and weekly `weekly`, with `gold`.
	void make(const std::vector<std::string> &daily, const std::string &weekly, int64_t gold) {
		store->open("ana");
		json save = read("ana");
		save["gold"] = gold;
		json state;
		refresh_contracts(c(), "ana", now, state);
		for (size_t i = 0; i < daily.size(); ++i) {
			state["daily"][i] = json{{"i", index_of(c().daily, daily[i])}, {"n", 0}, {"paid", false}};
		}
		state["weekly"][0] = json{{"i", index_of(c().weekly, weekly)}, {"n", 0}, {"paid", false}};
		save["contracts"] = state;
		write("ana", save);
	}
	// One raid for ana: escrowed, then settled with `counts` and `outcome`, nothing brought home.
	void raid(const json &counts, const std::string &outcome) {
		SavedKit kit;
		std::string err;
		ASSERT_TRUE(store->escrow("ana", ++raid_id, kit, err)) << err;
		SettledXp xp;
		ASSERT_TRUE(store->settle(raid_id, ResultLine{"ana", outcome, 600, {}, 0, "", counts}, xp, err)) << err;
	}
	std::string reroll(int64_t slot) {
		return store->account("ana", read("ana")["rev"].get<uint64_t>(), ++rid,
				AccountOp{"reroll", json{{"slot", slot}}.dump()});
	}
	json progress(const char *list, size_t at) const { return read("ana")["contracts"][list][at]; }

	fs::path dir;
	SaveRules rules;
	int64_t now = kStart;
	uint32_t rid = 0;
	uint32_t raid_id = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Contracts, TheSamePlayerAndDayDrawTheSame) {
	json a;
	json b;
	refresh_contracts(c(), "ana", kStart, a);
	refresh_contracts(c(), "ana", kStart + 1800, b);
	EXPECT_EQ(a, b) << "the same UTC day";
	ASSERT_EQ(a["daily"].size(), 3u);
	EXPECT_EQ(a["weekly"].size(), 1u);
	EXPECT_NE(a["daily"][0]["i"], a["daily"][1]["i"]);
	EXPECT_NE(a["daily"][1]["i"], a["daily"][2]["i"]);
	EXPECT_NE(a["daily"][0]["i"], a["daily"][2]["i"]);
	json later = a;
	later["daily"][0]["n"] = 2;
	refresh_contracts(c(), "ana", kStart + 600, later);
	EXPECT_EQ(later["daily"][0]["n"], 2) << "today's progress stays";
	json tomorrow = later;
	refresh_contracts(c(), "ana", kStart + 2 * kDay, tomorrow);
	EXPECT_EQ(tomorrow["day"], utc_day(kStart + 2 * kDay));
	EXPECT_EQ(tomorrow["daily"][0]["n"], 0) << "a new day draws afresh";
	EXPECT_EQ(utc_week(kStart), utc_week(kStart + 3 * kDay)) << "Thursday 23:00 to Sunday: one week";
	EXPECT_NE(utc_week(kStart), utc_week(kStart + 4 * kDay)) << "Monday starts a new one";
	store->open("ana");
	const json sent = json::parse(store->open("ana"));
	EXPECT_EQ(sent["contracts"]["daily"], a["daily"]) << "the lobby sends today's";
}

TEST_F(Contracts, ASettledRaidMovesTheRightOnes) {
	make({"grunts_6", "seams_2", "extract_1"}, "grunts_40", 0);
	raid(json{{"kills", {{"grunt", 4}, {"wretch", 2}}}, {"seams", 1}}, "died");
	EXPECT_EQ(progress("daily", 0)["n"], 4) << "kills count without an extraction";
	EXPECT_EQ(progress("daily", 1)["n"], 1);
	EXPECT_EQ(progress("daily", 2)["n"], 0) << "a death is no extraction";
	EXPECT_EQ(progress("weekly", 0)["n"], 4);
	const json tasks = read("ana")["contracts"]["tasks"];
	EXPECT_EQ(tasks["garran_flint"]["n"], 4) << "Garran's first task kills grunts too";
	EXPECT_EQ(tasks["seren_vey"], (json{{"step", 1}, {"n", 0}})) << "Seren's first task, a seam, is done";
	EXPECT_EQ(tasks["mara_thorn"]["n"], 0);
}

TEST_F(Contracts, ADoneContractPaysOnce) {
	make({"grunts_6", "seams_2", "extract_1"}, "grunts_40", 0);
	raid(json{{"kills", {{"grunt", 7}}}}, "extracted");
	json ana = read("ana");
	EXPECT_EQ(progress("daily", 0), (json{{"i", index_of(c().daily, "grunts_6")}, {"n", 6}, {"paid", true}}));
	EXPECT_EQ(progress("daily", 2)["paid"], true);
	EXPECT_EQ(ana["gold"], 200 + 150) << "two dailies";
	EXPECT_EQ(ana["rep_garran_flint"], 1);
	EXPECT_EQ(ana["rep_hob_tallow"], 1);
	ASSERT_TRUE(ana["last_raid"]["contracts"].is_array());
	EXPECT_EQ(ana["last_raid"]["contracts"][0]["title"], "Kill 6 grunts");
	EXPECT_EQ(ana["last_raid"]["contracts"][0]["gold"], 200);
	raid(json{{"kills", {{"grunt", 2}}}}, "extracted"); // Garran's first task (10 grunts) still short
	EXPECT_EQ(read("ana")["gold"], 350) << "paid once";
	EXPECT_EQ(read("ana")["rep_garran_flint"], 1);
}

TEST_F(Contracts, TheRerollCostsItsGoldOnceADay) {
	// A named list, not a braced one: gcc 16 at -O2 warns free-nonheap-object on the temporary's destruction here.
	const std::vector<std::string> daily = {"grunts_6", "seams_2", "extract_1"};
	make(daily, "grunts_40", 150);
	ASSERT_EQ(reroll(1), "");
	const json ana = read("ana");
	EXPECT_EQ(ana["gold"], 50);
	const size_t drawn = ana["contracts"]["daily"][1]["i"].get<size_t>();
	EXPECT_NE(drawn, index_of(c().daily, "seams_2"));
	EXPECT_NE(drawn, index_of(c().daily, "grunts_6"));
	EXPECT_NE(drawn, index_of(c().daily, "extract_1"));
	EXPECT_EQ(reroll(0), "You have already rerolled a contract today.");
	EXPECT_EQ(read("ana")["gold"], 50);
	now += kDay;
	json next = read("ana");
	next["gold"] = 50;
	write("ana", next);
	EXPECT_EQ(reroll(0), "Not enough gold.");
	EXPECT_EQ(reroll(5), "There is no such contract.");
}

TEST_F(Contracts, ATaskPaysReputationWhichRaisesLoyalty) {
	make({"grunts_6", "seams_2", "extract_1"}, "grunts_40", 0);
	json ana = read("ana");
	ana["level"] = 5;
	ana["spent_garran_flint"] = 2000;
	ana["rep_garran_flint"] = 1;
	ana["contracts"]["daily"][0]["paid"] = true; // the grunts contract paid already: only the task moves rep
	write("ana", ana);
	EXPECT_EQ(loyalty_level(rules.account.loyalty, read("ana"), "garran_flint"), 1) << "level and spending, no rep";
	raid(json{{"kills", {{"grunt", 10}}}}, "died");
	ana = read("ana");
	EXPECT_EQ(ana["rep_garran_flint"], 1 + 3) << "the first task pays 3";
	EXPECT_EQ(ana["contracts"]["tasks"]["garran_flint"], (json{{"step", 1}, {"n", 0}}));
	bool potion = false;
	for (const json &item : ana["stash"]) {
		potion = potion || (item.is_object() && item["id"] == "healing_potion" && item["fir"] == false);
	}
	EXPECT_TRUE(potion) << "its item, unmarked, in the stash: " << ana["stash"].dump();
	raid(json{{"kills", {{"grunt_elite", 1}}}}, "died");
	ana = read("ana");
	ana["rep_garran_flint"] = 5;
	ana["level"] = 5; // the settles set the level from the XP
	write("ana", ana);
	EXPECT_EQ(loyalty_level(rules.account.loyalty, read("ana"), "garran_flint"), 2) << "rep 5 reaches level 2";
}

TEST_F(Contracts, AFullStashKeepsATaskWaiting) {
	make({"grunts_6", "seams_2", "extract_1"}, "grunts_40", 0);
	json ana = read("ana");
	const uint32_t slots = rules.fields[*rules.stash].capacity;
	ana["stash"] = json::array();
	for (uint32_t i = 0; i < slots; ++i) {
		ana["stash"].push_back(json{{"id", "marrow_shard"}, {"fir", false}});
	}
	write("ana", ana);
	raid(json{{"seams", 1}}, "died");
	EXPECT_EQ(read("ana")["contracts"]["tasks"]["seren_vey"], (json{{"step", 0}, {"n", 1}})) << "done, waiting for room";
	EXPECT_EQ(read("ana")["rep_seren_vey"], 0);
	ana = read("ana");
	ana["stash"][0] = nullptr;
	write("ana", ana);
	raid(json::object(), "died");
	EXPECT_EQ(read("ana")["contracts"]["tasks"]["seren_vey"], (json{{"step", 1}, {"n", 0}}));
	EXPECT_EQ(read("ana")["rep_seren_vey"], 3);
}

TEST(ContractRules, BadEntriesAreRefused) {
	const std::set<std::string> vendors{"v"};
	const std::set<std::string> items{"x"};
	ContractRules out;
	std::string err;
	const auto daily = [](const json &pool) {
		return json{{"daily", {{"count", 1}, {"reroll_gold", 100}, {"pool", pool}}}, {"weekly", {{"count", 1}, {"pool", pool}}}};
	};
	const json ok{{"id", "a"}, {"title", "A"}, {"kind", "seams"}, {"n", 1}, {"vendor", "v"}, {"gold", 1}, {"rep", 1}};
	json other = ok;
	other["id"] = "b";
	EXPECT_TRUE(read_contract_rules(daily(json::array({ok, other})), json(), vendors, items, out, err)) << err;
	EXPECT_FALSE(read_contract_rules(daily(json::array({ok})), json(), vendors, items, out, err)) << "no reroll draw";
	json bad = other;
	bad["kind"] = "kill";
	EXPECT_FALSE(read_contract_rules(daily(json::array({ok, bad})), json(), vendors, items, out, err)) << "kill names what";
	bad = other;
	bad["vendor"] = "w";
	EXPECT_FALSE(read_contract_rules(daily(json::array({ok, bad})), json(), vendors, items, out, err));
	const json task{{"vendors", {{"v", json::array({{{"id", "t"}, {"title", "T"}, {"kind", "extract"}, {"n", 1}, {"rep", 3}, {"item", "y"}}})}}}};
	EXPECT_FALSE(read_contract_rules(json(), task, vendors, items, out, err)) << "no item y";
}

} // namespace
} // namespace net
