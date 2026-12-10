// Epic 9 Death-Only Durability Lives & direct Gold scrapping (net/durability.h):
// - Zero wear on combat or successful extraction.
// - Items start with 3 lives (T1..T3) or 4 lives (T4..T5); free starter gear (value 0) never wears.
// - Wearer elimination decrements 1 life; hitting 0 lives shatters directly into Gold scrap (not lootable).
// - Squadmate recovery preserves decremented lives without adding extraction wear.
// - Direct Gold scrapping replaces legacy repair decay.
#include "net/account.h"
#include "net/durability.h"
#include "net/market.h"
#include "net/saves.h"

#include "combat/raid.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kStart = 1794524400; // 2026-11-12T23:00:00Z

struct Durability : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_durability_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(rules.account.durability.loaded);
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
		ASSERT_TRUE(store->set_market((dir / "state" / "market.json").string(), err)) << err;
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	std::string op(const std::string &name, const std::string &what, const json &args) {
		return store->account(name, read(name)["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
	}
	uint32_t slot(const std::string &worn) const {
		const SaveField &f = rules.fields[rules.kit];
		return static_cast<uint32_t>(std::find(f.worn.begin(), f.worn.end(), worn) - f.worn.begin());
	}
	void make(const std::string &name, const json &sword_dur) {
		store->open(name);
		json save = read(name);
		save["gold"] = 10000;
		save["level"] = 10;
		save["verified_raider"] = 1;
		save["kit"]["worn"]["weapon"] = json{{"id", "arming_sword"}, {"fir", false}};
		if (!sword_dur.is_null()) {
			save["kit"]["worn"]["weapon"]["dur"] = sword_dur;
		}
		save["kit"]["worn"]["head"] = json{{"id", "ringmail_coif"}, {"fir", false}};
		save["kit"]["bag"] = json::array({json{{"id", "leather_cap"}, {"fir", false}}});
		write(name, save);
		store->open(name);
	}
	void raid(const std::string &name, uint32_t raid_id, const std::string &outcome,
			const std::vector<std::pair<std::string, json>> &home) {
		SavedKit kit;
		std::string err;
		ASSERT_TRUE(store->escrow(name, raid_id, kit, err)) << err;
		std::vector<HomeItem> items;
		uint32_t bag = 0;
		for (const auto &[where, item] : home) {
			const uint32_t at = where == "bag" ? static_cast<uint32_t>(combat::kWornSlots) + bag++ : slot(where);
			items.push_back({at, {item["id"].get<std::string>(), item.value("fir", false), 1, item.value("uid", 0u)}});
		}
		SettledXp xp;
		ASSERT_TRUE(store->settle(raid_id, ResultLine{name, outcome, 600, items, 0, "", {}}, xp, err)) << err;
	}

	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Durability, ExtractionTakesZeroLivesWhileDeathDropsOneOrShatters) {
	make("ana", json::array({3, 3}));
	const json kit = read("ana")["kit"];
	raid("ana", 1, "extracted", {{"weapon", kit["worn"]["weapon"]}, {"head", kit["worn"]["head"]}, {"bag", kit["bag"][0]}});
	const json after_extract = read("ana");
	EXPECT_EQ(after_extract["kit"]["worn"]["weapon"]["dur"], json::array({3, 3})) << "0 wear on extract";
	EXPECT_FALSE(after_extract["stash"][0].contains("dur")) << "bag item takes 0 wear";
	EXPECT_FALSE(wears(rules.account.durability, "weapon", 0)) << "free starter never wears";

	// On death with 1 life remaining -> shatters into Gold scrap instead of dropping with lives > 0.
	make("bea", json::array({1, 3}));
	const json bea_sword = read("bea")["kit"]["worn"]["weapon"];
	const int64_t expected_shatter = (rules.account.items.at("arming_sword").value * 50) / 100;
	raid("bea", 2, "died", {});
	const json after_death = read("bea");
	EXPECT_EQ(after_death["last_raid"]["lost_dur"][std::to_string(bea_sword["uid"].get<uint32_t>())], json::array({0, 3}));
	EXPECT_EQ(after_death["last_raid"]["shatter_gold"], expected_shatter);
	EXPECT_EQ(after_death["gold"], 10000 + expected_shatter);
}

TEST_F(Durability, DirectGoldScrappingReplacesLegacyRepairDecay) {
	make("ana", json::array({2, 3}));
	EXPECT_EQ(op("ana", "repair", {{"vendor", "garran_flint"}, {"from", "worn:weapon"}}),
			"Gear has no repair decay — scrap unwanted gear for Gold.");
	const int64_t value = rules.account.items.at("arming_sword").value;
	const int64_t expected_scrap = scrap_gold_value(value, 2, 3, 1);
	ASSERT_EQ(op("ana", "scrap", {{"from", "worn:weapon"}}), "");
	const json ana = read("ana");
	EXPECT_TRUE(ana["kit"]["worn"]["weapon"].is_null());
	EXPECT_EQ(ana["gold"], 10000 + expected_scrap);
}

TEST_F(Durability, AShatteredWornItemRefusesTheReady) {
	make("ana", json::array({0, 3}));
	EXPECT_EQ(store->ready_refusal("ana"), "Arming sword is shattered (0 lives): scrap or replace it.");
	ASSERT_EQ(op("ana", "scrap", {{"from", "worn:weapon"}}), "");
	EXPECT_EQ(store->ready_refusal("ana"), "");
}

TEST_F(Durability, AListedItemPreservesLivesAcrossMarket) {
	make("ana", json());
	make("bea", json());
	json ana = read("ana");
	ana["stash"] = json::array({json{{"id", "arming_sword"}, {"fir", true}, {"extracted", true}, {"dur", json::array({2, 3})}}});
	write("ana", ana);
	store->open("ana");
	ASSERT_EQ(op("ana", "market_list", {{"from", "stash:0"}, {"price", 200}}), "");
	const uint64_t id = store->market()->listings.back().id;
	ASSERT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 1}, {"price_seen", 200}}), "");
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"][0]["dur"], json::array({2, 3}));
	EXPECT_TRUE(store->market()->durability.empty());
}

TEST_F(Durability, AnItemTakenFromFallenPlayerReflectsDeathLifeLoss) {
	make("ana", json::array({3, 3}));
	make("bea", json());
	const json sword = read("ana")["kit"]["worn"]["weapon"];
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(store->escrow("ana", 7, kit, err)) << err;
	SettledXp xp;
	ASSERT_TRUE(store->settle(7, ResultLine{"ana", "died", 600, {}, 0, "", {}}, xp, err)) << err;
	EXPECT_EQ(read("ana")["last_raid"]["lost_dur"][std::to_string(sword["uid"].get<uint32_t>())], json::array({2, 3}));
	raid("bea", 7, "extracted", {{"weapon", sword}});
	EXPECT_EQ(read("bea")["kit"]["worn"]["weapon"]["dur"], json::array({2, 3})) << "keeps ana's post-death lives";
}

} // namespace
} // namespace net
