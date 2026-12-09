// #1994, item instance ids in the saves (src/saves_uids.cpp): a new save's items each get an account uid, unique; a
// store opened later on the same directory hands out uids above every one in it; the settle stamps an account uid on
// an item a raid minted and keeps an account uid; a stash split gives the part a new uid and a merge keeps the
// target's; a market listing of a whole stack keeps its uid to the buyer's stash, a part becomes a new item.
#include "net/journal.h"
#include "net/market.h"
#include "net/saves.h"

#include "combat/raid.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <set>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr int64_t kStart = 1794524400; // 2026-11-12T23:00:00Z

struct Uids : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() /
				("combat_uid_test_" + std::to_string(getpid()) + "_" +
						::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		open_store();
	}
	void TearDown() override { fs::remove_all(dir); }
	void open_store() {
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [] { return kStart; });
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
	// Every uid in a save's stash and kit.
	static std::vector<uint32_t> uids_of(const json &save) {
		std::vector<uint32_t> out;
		const auto take = [&out](const json &item) {
			if (item.is_object()) {
				out.push_back(item.value("uid", 0u));
			}
		};
		for (const json &item : save["stash"]) {
			take(item);
		}
		for (const auto &[slot, item] : save["kit"]["worn"].items()) {
			take(item);
		}
		for (const json &item : save["kit"]["bag"]) {
			take(item);
		}
		return out;
	}

	fs::path dir;
	SaveRules rules;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Uids, ANewSavesItemsEachGetAUniqueAccountUid) {
	store->open("ana");
	store->open("bea");
	std::set<uint32_t> seen;
	for (const std::string name : {"ana", "bea"}) {
		const std::vector<uint32_t> uids = uids_of(read(name));
		ASSERT_FALSE(uids.empty()) << name << ": a starting kit";
		for (const uint32_t u : uids) {
			EXPECT_GE(u, 1u);
			EXPECT_LT(u, combat::kRaidUid);
			EXPECT_TRUE(seen.insert(u).second) << "uid " << u << " twice";
		}
	}
	const uint32_t highest = *seen.rbegin();
	open_store(); // a restarted lobby: the counter is found again from the saves
	store->open("cyd");
	for (const uint32_t u : uids_of(read("cyd"))) {
		EXPECT_GT(u, highest);
	}
}

TEST_F(Uids, AnOldSaveWithoutUidsGetsThemAtItsNextWrite) {
	store->open("ana");
	json save = read("ana");
	save["stash"] = json::array({json{{"id", "gilded_seal"}, {"fir", true}}});
	write("ana", save);
	ASSERT_EQ(op("ana", "put", {{"from", "stash:0"}, {"to", "stash:3"}, {"count", 0}}), "");
	const json stashed = read("ana")["stash"][3];
	EXPECT_TRUE(stashed.contains("uid"));
	EXPECT_LT(stashed.value("uid", 0u), combat::kRaidUid);
	save = read("ana");
	save["stash"][3]["uid"] = combat::kRaidUid; // out of range in a save: the file is refused, never rewritten
	write("ana", save);
	EXPECT_EQ(store->open("ana").find("gilded_seal"), std::string::npos);
}

TEST_F(Uids, TheSettleStampsARaidsItemAndKeepsAnAccountsOne) {
	store->open("ana");
	SavedKit kit;
	std::string err;
	ASSERT_TRUE(store->escrow("ana", 7, kit, err)) << err;
	ASSERT_FALSE(kit.worn.empty());
	uint32_t worn_uid = 0;
	std::string worn_id;
	size_t worn_slot = 0;
	for (size_t i = 0; i < kit.worn.size(); ++i) {
		if (kit.worn[i]) {
			worn_uid = kit.worn[i]->uid;
			worn_id = kit.worn[i]->id;
			worn_slot = i;
			break;
		}
	}
	ASSERT_NE(worn_uid, 0u) << "the escrowed kit carries its uids";
	const std::vector<HomeItem> home{{static_cast<uint32_t>(worn_slot), {worn_id, false, 1, worn_uid}},
			{static_cast<uint32_t>(combat::kWornSlots), {"gilded_seal", true, 1, combat::kRaidUid | 3u}}};
	SettledXp xp;
	ASSERT_TRUE(store->settle(7, ResultLine{"ana", "extracted", 400, home, 0, "", {}}, xp, err)) << err;
	const json ana = read("ana");
	std::vector<uint32_t> uids = uids_of(ana);
	EXPECT_NE(std::find(uids.begin(), uids.end(), worn_uid), uids.end()) << "the account's uid stays";
	for (const uint32_t u : uids) {
		EXPECT_LT(u, combat::kRaidUid) << "no raid uid is ever saved";
		EXPECT_NE(u, 0u);
	}
}

TEST_F(Uids, ASplitsPartIsANewItemAndAMergeKeepsItsTarget) {
	store->open("ana");
	json save = read("ana");
	save["stash"] = json::array({json{{"id", "healing_potion"}, {"fir", true}, {"count", 4}, {"uid", 900}}});
	write("ana", save);
	open_store(); // the lobby restarted: it finds 900 again
	ASSERT_EQ(op("ana", "put", {{"from", "stash:0"}, {"to", "stash:1"}, {"count", 1}}), "");
	json stash = read("ana")["stash"];
	EXPECT_EQ(stash[0]["uid"], 900);
	EXPECT_NE(stash[1].value("uid", 0u), 900u);
	const uint32_t part = stash[1].value("uid", 0u);
	EXPECT_GT(part, 900u) << "fresh, above every uid in the saves";
	ASSERT_EQ(op("ana", "put", {{"from", "stash:0"}, {"to", "stash:1"}, {"count", 1}}), "");
	stash = read("ana")["stash"];
	EXPECT_EQ(stash[1]["uid"], part) << "a merge keeps its target's uid";
	EXPECT_EQ(stash[0]["uid"], 900);
}

TEST_F(Uids, AWholeListingKeepsItsUidToTheBuyersStash) {
	for (const std::string name : {"ana", "bea"}) {
		store->open(name);
		json save = read(name);
		save["level"] = 10;
		save["gold"] = 1000;
		save["stash"] = name == "ana" ? json::array({json{{"id", "gilded_seal"}, {"fir", true}, {"uid", 4242}},
												json{{"id", "healing_potion"}, {"fir", true}, {"count", 3}, {"uid", 4243}}})
									  : json::array();
		write(name, save);
	}
	ASSERT_EQ(op("ana", "market_list", {{"from", "stash:0"}, {"price", 300}}), "");
	ASSERT_EQ(op("ana", "market_list", {{"from", "stash:1"}, {"price", 40}, {"count", 2}}), "");
	EXPECT_EQ(store->market()->listings[0].uid, 4242u);
	EXPECT_EQ(store->market()->listings[1].uid, 0u) << "a part of a stack is listed as a new item";
	EXPECT_EQ(read("ana")["stash"][1]["uid"], 4243) << "what is left keeps the stack's uid";
	ASSERT_EQ(op("bea", "market_buy", {{"listing", store->market()->listings[0].id}, {"count", 1}, {"price_seen", 300}}), "");
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"][0]["uid"], 4242);
}

} // namespace
} // namespace net
