// #1997, barter trades (account_barter.cpp): a barter takes its items from the stash (found in raid or not, a stack's
// count) and gives its item unmarked; it is refused below its loyalty level, or with too few items, and then changes
// nothing.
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

constexpr int64_t kStart = 1794524400; // 2026-11-12T23:00:00Z

struct BarterTest : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_barter_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void make(int64_t level, int64_t spent, const json &stash) {
		store->open("ana");
		json save = json::parse(std::ifstream(dir / "saves" / "ana.json"), nullptr, false);
		save["level"] = level;
		save[spent_field("garran_flint")] = spent;
		save[rep_field("garran_flint")] = spent > 0 ? 30 : 0; // #1998: a spender here has the reputation too
		save["stash"] = stash;
		std::ofstream(dir / "saves" / "ana.json") << save.dump();
	}
	std::string barter(size_t index) {
		return store->account("ana", read("ana")["rev"].get<uint64_t>(), ++rid,
				AccountOp{"barter", json{{"vendor", "garran_flint"}, {"index", index}}.dump()});
	}
	// The stash's items without their uids, null slots dropped.
	json items() const {
		json out = json::array();
		const json save = read("ana");
		for (json e : save["stash"]) {
			if (e.is_object()) {
				e.erase("uid");
				out.push_back(e);
			}
		}
		return out;
	}

	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(BarterTest, ABarterTakesItsItemsAndGivesItsItemUnmarked) {
	const Barter &cuirass = rules.account.vendors.at("garran_flint").barters.at(0);
	ASSERT_EQ(cuirass.gives, "charter_cuirass");
	make(5, 2000, json::array({json{{"id", "silver_chalice"}, {"fir", true}}, json{{"id", "gilded_seal"}, {"fir", true}}, json{{"id", "silver_chalice"}, {"fir", false}}}));
	ASSERT_EQ(barter(0), "");
	// the cuirass lands in the first slot the chalices freed
	EXPECT_EQ(items(), json::array({json{{"id", "charter_cuirass"}, {"fir", false}}, json{{"id", "gilded_seal"}, {"fir", true}}}));
}

TEST_F(BarterTest, BelowItsLoyaltyOrShortOfItemsItIsRefused) {
	const json two{json{{"id", "silver_chalice"}, {"fir", true}}, json{{"id", "silver_chalice"}, {"fir", true}}};
	make(1, 0, two);
	EXPECT_EQ(barter(0), "Loyalty 2 needed.");
	make(5, 2000, json::array({json{{"id", "silver_chalice"}, {"fir", true}}}));
	EXPECT_EQ(barter(0), "Not enough Silver chalice in your stash.");
	EXPECT_EQ(items(), json::array({json{{"id", "silver_chalice"}, {"fir", true}}})) << "a refusal changes nothing";
	EXPECT_EQ(barter(9), "That trade is not offered.");
}

} // namespace
} // namespace net
