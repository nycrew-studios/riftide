// #1996, trader loyalty and restocks (net/loyalty.h, account_trade.cpp's quote and buy): a loyalty level needs both
// its character level and its spending; an item above the level is refused; the vendor buys at the level's rate; a
// tier 3 item sells out after 5 and comes back 3 hours after the first sale; a tier 1 item never sells out; a buy
// adds to the spending.
#include "net/account.h"
#include "net/contracts.h"
#include "net/journal.h"
#include "net/loyalty.h"
#include "net/market.h"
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

constexpr int64_t kStart = 1794524400; // 2026-11-12T23:00:00Z
constexpr const char *kVendor = "garran_flint";

struct Loyalty : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_loyalty_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(rules.account.loyalty.loaded);
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [this] { return now; });
		ASSERT_TRUE(store->set_market((dir / "state" / "market.json").string(), err)) << err;
		store->open("ana"); // its class picks what stock_of_tier offers
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	void make(int64_t level, int64_t spent, int64_t gold) {
		store->open("ana");
		json save = read("ana");
		save["level"] = level;
		save[spent_field(kVendor)] = spent;
		save[rep_field(kVendor)] = 1000; // #1998: reputation is not what these tests are about
		save["gold"] = gold;
		save["stash"] = json::array();
		write("ana", save);
	}
	std::string buy(const std::string &id) {
		return store->account("ana", read("ana")["rev"].get<uint64_t>(), ++rid,
				AccountOp{"buy", json{{"vendor", kVendor}, {"id", id}}.dump()});
	}
	// The vendor's first item for sale of `tier` that the save's class wields.
	std::string stock_of_tier(int32_t tier) const {
		for (const std::string &id : rules.account.vendors.at(kVendor).stock) {
			const TradeItem &item = rules.account.items.at(id);
			if (item.tier == tier && (item.owner == "any" || item.owner == read_class())) {
				return id;
			}
		}
		return "";
	}
	std::string read_class() const { return rules.classes ? read("ana").value(rules.fields[*rules.classes].name, "") : ""; }

	fs::path dir;
	SaveRules rules;
	int64_t now = kStart;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Loyalty, ALevelNeedsBothItsCharacterLevelAndItsSpending) {
	const LoyaltyRules &l = rules.account.loyalty;
	const auto at = [&](int64_t level, int64_t spent) {
		return loyalty_level(l, json{{"level", level}, {spent_field(kVendor), spent}, {rep_field(kVendor), 1000}}, kVendor);
	};
	EXPECT_EQ(at(1, 0), 1);
	EXPECT_EQ(at(4, 99999), 1) << "the spending without the character level";
	EXPECT_EQ(at(30, 1999), 1) << "the character level without the spending";
	EXPECT_EQ(at(5, 2000), 2);
	EXPECT_EQ(at(12, 8000), 3);
	EXPECT_EQ(at(20, 20000), 4);
	EXPECT_EQ(loyalty_level(l, json{{"level", 20}, {spent_field(kVendor), 20000}, {rep_field(kVendor), 14}}, kVendor), 2)
			<< "#1998: rep 14 is short of level 3's 15";
	EXPECT_EQ(loyalty_level(l, json{{"level", 20}}, kVendor), 1) << "no spending field: nothing spent";
	EXPECT_EQ(unlock_level(l, 1), 1);
	EXPECT_EQ(unlock_level(l, 3), 2);
	EXPECT_EQ(unlock_level(l, 5), 4);
}

TEST_F(Loyalty, TheVendorBuysAtItsLevelsRate) {
	const std::string id = stock_of_tier(1);
	ASSERT_FALSE(id.empty());
	const int64_t value = rules.account.items.at(id).value;
	const AccountShared shared{nullptr, now};
	EXPECT_EQ(quote(rules.account, json{{"level", 1}}, shared, kVendor, id).sell, value * 500 / 1000);
	EXPECT_EQ(quote(rules.account, json{{"level", 20}, {spent_field(kVendor), 20000}, {rep_field(kVendor), 30}}, shared, kVendor, id).sell,
			value * 600 / 1000);
	EXPECT_EQ(quote(rules.account, json{{"level", 20}, {spent_field(kVendor), 20000}, {rep_field(kVendor), 30}}, shared, kVendor, id).buy, value);
}

TEST_F(Loyalty, AnItemAboveTheLevelIsRefusedAndABuyAddsToTheSpending) {
	const std::string t3 = stock_of_tier(3);
	const std::string t1 = stock_of_tier(1);
	ASSERT_FALSE(t3.empty());
	ASSERT_FALSE(t1.empty());
	make(1, 0, 100000);
	EXPECT_EQ(buy(t3), "Loyalty 2 needed.");
	ASSERT_EQ(buy(t1), "");
	EXPECT_EQ(read("ana")[spent_field(kVendor)], rules.account.items.at(t1).value);
	make(5, 2000, 100000);
	EXPECT_EQ(buy(t3), "");
}

TEST_F(Loyalty, ATierThreeItemSellsOutAndComesBackATierOneNeverDoes) {
	const std::string t3 = stock_of_tier(3);
	const std::string t1 = stock_of_tier(1);
	make(5, 2000, 1000000);
	for (int i = 0; i < 5; ++i) {
		ASSERT_EQ(buy(t3), "") << "unit " << i;
		now += 60;
	}
	EXPECT_EQ(buy(t3), "Sold out: back in 2 h 55 m.") << "3 h after the first sale, 5 minutes on";
	for (int i = 0; i < 6; ++i) {
		ASSERT_EQ(buy(t1), "") << "tier 1 is always in stock";
	}
	now = kStart + 3 * 3600;
	EXPECT_EQ(buy(t3), "") << "refilled";
	EXPECT_EQ(store->market()->restock.at(t3).left, 4);
}

} // namespace
} // namespace net
