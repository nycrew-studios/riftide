// #1999, stash upgrades (account_stash_upgrade.cpp, poses/stash.json): an upgrade takes its gold and its items (found
// in raid or not) and adds its rows; it is refused without them, changing nothing; a save without the field reads as
// no upgrade; a slot past the save's stash refuses a move, and an extraction fills only the slots it may use.
#include "net/account.h"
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

struct StashUpgrade : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_stash_upgrade_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(rules.account.stash.loaded);
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	void write(const json &save) const { std::ofstream(dir / "saves" / "ana.json") << save.dump(); }
	void make(int64_t gold, const json &stash) {
		store->open("ana");
		json save = read("ana");
		save["gold"] = gold;
		save["stash"] = stash;
		write(save);
	}
	std::string op(const std::string &what, const json &args) {
		return store->account("ana", read("ana")["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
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

TEST_F(StashUpgrade, AnUpgradeTakesItsGoldAndItemsAndAddsItsRows) {
	EXPECT_EQ(rules.account.stash.base, 240u);
	EXPECT_EQ(rules.account.stash.max_slots, 480u);
	make(2500, json::array({json{{"id", "marrow_shard"}, {"fir", true}}, json{{"id", "marrow_shard"}, {"fir", true}}, json{{"id", "marrow_shard"}, {"fir", false}}, json{{"id", "gilded_seal"}, {"fir", true}}}));
	EXPECT_EQ(stash_capacity(rules, read("ana")), 240u);
	ASSERT_EQ(op("stash_upgrade", json::object()), "");
	const json ana = read("ana");
	EXPECT_EQ(ana["gold"], 500);
	EXPECT_EQ(ana["stash_upgrades"], 1);
	EXPECT_EQ(stash_capacity(rules, ana), 240u + 5 * 12);
	EXPECT_EQ(items(), json::array({json{{"id", "gilded_seal"}, {"fir", true}}})) << "three shards, found or not, taken";
	EXPECT_EQ(op("move", json{{"from", "stash:3"}, {"to", "stash:299"}}), "");
	EXPECT_TRUE(read("ana")["stash"][299].is_object()) << "an upgraded row takes an item";
}

TEST_F(StashUpgrade, ItIsRefusedWithoutItsGoldOrItsItems) {
	make(1999, json::array({json{{"id", "marrow_shard"}, {"fir", true}}, json{{"id", "marrow_shard"}, {"fir", true}}, json{{"id", "marrow_shard"}, {"fir", true}}}));
	const json before = read("ana");
	EXPECT_EQ(op("stash_upgrade", json::object()), "Not enough gold.");
	json save = read("ana");
	save["gold"] = 5000;
	save["stash"] = json::array({json{{"id", "marrow_shard"}, {"fir", true}}, json{{"id", "marrow_shard"}, {"fir", true}}});
	write(save);
	EXPECT_EQ(op("stash_upgrade", json::object()), "Not enough Marrow shard in your stash.");
	EXPECT_EQ(read("ana")["gold"], 5000);
	EXPECT_EQ(read("ana")["stash_upgrades"], 0);
	EXPECT_EQ(before["stash_upgrades"], 0);
	save = read("ana");
	save["stash_upgrades"] = 3;
	write(save);
	EXPECT_EQ(op("stash_upgrade", json::object()), "The stash is as large as it gets.");
	EXPECT_EQ(stash_capacity(rules, read("ana")), 480u);
}

TEST_F(StashUpgrade, ASaveWithoutTheFieldReadsAsNoUpgrade) {
	make(0, json::array());
	json save = read("ana");
	save.erase("stash_upgrades");
	write(save);
	EXPECT_EQ(stash_capacity(rules, save), 240u);
	store->open("ana"); // a load gives the field its default
	EXPECT_EQ(read("ana")["stash_upgrades"], 0);
	EXPECT_EQ(op("move", json{{"from", "stash:0"}, {"to", "stash:240"}}), "There is no such slot.")
			<< "a slot past the stash is no slot";
}

} // namespace
} // namespace net
