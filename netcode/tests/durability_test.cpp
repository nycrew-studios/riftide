// #1995, durability and repairs (net/durability.h): an extraction wears each worn weapon and armour piece by
// wear_per_raid and nothing in the bag, never the free kit; a repair costs ceil(value x 6 x points / 1000), restores to
// the maximum and lowers it by 2; a broken worn item refuses the ready; a listed item sells as worn as it is; an item
// taken from another player's kit in the same raid keeps the wear it had.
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
	// `name` with an arming sword (worn to `sword`), a ringmail coif and a leather cap in the bag, at 10000 gold.
	void make(const std::string &name, const json &sword_dur) {
		store->open(name);
		json save = read(name);
		save["gold"] = 10000;
		save["level"] = 10;
		save["kit"]["worn"]["weapon"] = json{{"id", "arming_sword"}, {"fir", false}};
		if (!sword_dur.is_null()) {
			save["kit"]["worn"]["weapon"]["dur"] = sword_dur;
		}
		save["kit"]["worn"]["head"] = json{{"id", "ringmail_coif"}, {"fir", false}};
		save["kit"]["bag"] = json::array({json{{"id", "leather_cap"}, {"fir", false}}});
		write(name, save);
		store->open(name); // a write: every item gets its uid
	}
	// Escrows `name` for `raid`, then settles the given home items (worn ones by slot name, bag ones by "bag").
	void raid(const std::string &name, uint32_t raid_id, const std::string &outcome,
			const std::vector<std::pair<std::string, json>> &home) {
		SavedKit kit;
		std::string err;
		ASSERT_TRUE(store->escrow(name, raid_id, kit, err)) << err;
		std::vector<HomeItem> items;
		uint32_t bag = 0;
		for (const auto &[where, item] : home) {
			const uint32_t at = where == "bag" ? static_cast<uint32_t>(combat::kWornSlots) + bag++ : slot(where);
			items.push_back({at, {item["id"].get<std::string>(), false, 1, item.value("uid", 0u)}});
		}
		SettledXp xp;
		ASSERT_TRUE(store->settle(raid_id, ResultLine{name, outcome, 600, items, 0, "", {}}, xp, err)) << err;
	}

	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Durability, AnExtractionWearsWhatWasWornAndNothingElse) {
	make("ana", json());
	const json kit = read("ana")["kit"];
	ASSERT_TRUE(kit["worn"]["head"].is_object()) << kit.dump();
	raid("ana", 1, "extracted", {{"weapon", kit["worn"]["weapon"]}, {"head", kit["worn"]["head"]}, {"bag", kit["bag"][0]}});
	const json ana = read("ana");
	EXPECT_EQ(ana["kit"]["worn"]["weapon"]["dur"], json::array({90, 100}));
	EXPECT_EQ(ana["kit"]["worn"]["head"]["dur"], json::array({90, 100}));
	EXPECT_FALSE(ana["stash"][0].contains("dur")) << "the bag's cap was not worn";
	EXPECT_FALSE(wears(rules.account.durability, "weapon", 0)) << "the free kit (value 0) never wears";
	EXPECT_FALSE(wears(rules.account.durability, "potion", 35));
}

TEST_F(Durability, ARepairCostsItsPointsAndLowersTheMaximum) {
	make("ana", json::array({70, 100}));
	const int64_t value = rules.account.items.at("arming_sword").value;
	EXPECT_EQ(op("ana", "repair", {{"vendor", "hob_tallow"}, {"from", "worn:weapon"}}), "This merchant does not deal in that.");
	ASSERT_EQ(op("ana", "repair", {{"vendor", "garran_flint"}, {"from", "worn:weapon"}}), "");
	const json ana = read("ana");
	EXPECT_EQ(ana["kit"]["worn"]["weapon"]["dur"], json::array({98, 98}));
	EXPECT_EQ(ana["gold"], 10000 - (value * 6 * 30 + 999) / 1000);
	EXPECT_EQ(op("ana", "repair", {{"vendor", "garran_flint"}, {"from", "worn:weapon"}}), "It needs no repair.");
	EXPECT_EQ(op("ana", "repair", {{"vendor", "garran_flint"}, {"from", "worn:head"}}), "It needs no repair.");
}

TEST_F(Durability, ABrokenWornItemRefusesTheReady) {
	make("ana", json::array({0, 90}));
	EXPECT_EQ(store->ready_refusal("ana"), "Arming sword is broken: repair it at a merchant.");
	ASSERT_EQ(op("ana", "repair", {{"vendor", "garran_flint"}, {"from", "worn:weapon"}}), "");
	EXPECT_EQ(store->ready_refusal("ana"), "");
}

TEST_F(Durability, AListedItemSellsAsWornAsItIs) {
	make("ana", json());
	make("bea", json());
	json ana = read("ana");
	ana["stash"] = json::array({json{{"id", "arming_sword"}, {"fir", true}, {"dur", json::array({40, 96})}}});
	write("ana", ana);
	store->open("ana");
	ASSERT_EQ(op("ana", "market_list", {{"from", "stash:0"}, {"price", 200}}), "");
	const uint64_t id = store->market()->listings.back().id;
	ASSERT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 1}, {"price_seen", 200}}), "");
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"][0]["dur"], json::array({40, 96}));
	EXPECT_TRUE(store->market()->durability.empty()) << "claimed: forgotten";
}

TEST_F(Durability, AnItemTakenFromAnotherPlayerKeepsItsWear) {
	make("ana", json::array({50, 94}));
	make("bea", json());
	const json sword = read("ana")["kit"]["worn"]["weapon"];
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(store->escrow("ana", 7, kit, err)) << err;
	raid("bea", 7, "extracted", {{"weapon", sword}}); // ana still in the raid: her escrow has it
	EXPECT_EQ(read("bea")["kit"]["worn"]["weapon"]["dur"], json::array({40, 94}));
	SettledXp xp;
	ASSERT_TRUE(store->settle(7, ResultLine{"ana", "died", 600, {}, 0, "", {}}, xp, err)) << err;
	EXPECT_EQ(read("ana")["last_raid"]["lost_dur"][std::to_string(sword["uid"].get<uint32_t>())], json::array({50, 94}));
}

} // namespace
} // namespace net
