// #1999, the safe slot on the server: a move into bag 0 takes a valuable and refuses a sword; a quick move from the
// stash never fills it; a death's settle brings the safe slot's item (the result line's home) into the stash with its
// mark and leaves it off the lost list.
#include "net/account.h"
#include "net/saves.h"

#include "repo_dir.h"

#include "combat/raid.h"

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

struct SafeSlot : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_safe_slot_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
		store->open("ana");
		json save = read();
		save["stash"] = json::array({json{{"id", "arming_sword"}, {"fir", false}}, json{{"id", "gilded_seal"}, {"fir", true}},
				json{{"id", "healing_potion"}, {"fir", false}}});
		save["kit"]["worn"]["weapon"] = nullptr;
		save["kit"]["bag"] = json::array();
		std::ofstream(dir / "saves" / "ana.json") << save.dump();
	}
	void TearDown() override { fs::remove_all(dir); }
	json read() const { return json::parse(std::ifstream(dir / "saves" / "ana.json"), nullptr, false); }
	std::string op(const std::string &what, const json &args) {
		return store->account("ana", read()["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
	}

	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(SafeSlot, BagZeroTakesAValuableAndNoQuickMoveFillsIt) {
	EXPECT_EQ(op("quick", json{{"loc", "stash:1"}}), "");
	EXPECT_TRUE(read()["kit"]["bag"][0].is_null()) << "a quick move goes past the safe slot";
	EXPECT_EQ(read()["kit"]["bag"][1]["id"], "gilded_seal");
	EXPECT_EQ(op("move", json{{"from", "stash:0"}, {"to", "bag:0"}}), "Only a valuable or a key goes in the safe slot.");
	EXPECT_EQ(op("move", json{{"from", "bag:1"}, {"to", "bag:0"}}), "");
	EXPECT_EQ(read()["kit"]["bag"][0]["id"], "gilded_seal");
}

TEST_F(SafeSlot, ADeathsSettleBringsTheSafeItemHome) {
	ASSERT_EQ(op("move", json{{"from", "stash:1"}, {"to", "bag:0"}}), "");
	ASSERT_EQ(op("move", json{{"from", "stash:0"}, {"to", "worn:weapon"}}), "");
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(store->escrow("ana", 9, kit, err)) << err;
	const uint32_t seal_uid = read()["escrow"]["kit"]["bag"][0].value("uid", 0u);
	const std::vector<HomeItem> home{{static_cast<uint32_t>(combat::kWornSlots + combat::kSafeBagSlot),
			{"gilded_seal", true, 1, seal_uid}}};
	SettledXp xp;
	ASSERT_TRUE(store->settle(9, ResultLine{"ana", "died", 600, home, 0, "", {}}, xp, err)) << err;
	const json ana = read();
	bool seal = false;
	for (const json &e : ana["stash"]) {
		seal = seal || (e.is_object() && e["id"] == "gilded_seal" && e["fir"] == true);
	}
	EXPECT_TRUE(seal) << ana["stash"].dump();
	EXPECT_TRUE(ana["kit"]["worn"]["weapon"].is_null()) << "the sword stayed on the body";
	ASSERT_EQ(ana["last_raid"]["lost"].size(), 1u);
	EXPECT_EQ(ana["last_raid"]["lost"][0]["id"], "arming_sword");
	ASSERT_EQ(ana["last_raid"]["items"].size(), 1u);
	EXPECT_EQ(ana["last_raid"]["items"][0]["id"], "gilded_seal");
}

} // namespace
} // namespace net
