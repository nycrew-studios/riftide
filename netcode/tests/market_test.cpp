// The player market on the server (#1798, net/market.h): its account ops through the real store (FileSaveStore with a
// journal and state/market.json in a temporary directory, a clock the test moves), case for case with the issue's
// Done when: level 9 refused and 10 allowed; a developer character refused; an item not found in raid, one marked
// market: false and one worth nothing refused; the fee exact under, at and over the overprice threshold; a fourth
// listing refused; a buy and a cancel on one listing: the first wins, nothing doubled; a repeated request runs once; a
// partial buy leaves the rest listed; a bought item arrives unmarked and a returned one marked; a full stash keeps
// items in the mailbox; a listing expires at 24 h and a mailbox entry is removed at 14 days; a crash after the journal
// row and the market's write, before the save's, loses and doubles nothing.
#include "net/journal.h"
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
constexpr int64_t kHour = 3600;
constexpr int64_t kDay = 24 * kHour;

json item(const char *id, bool fir, int count = 1) {
	json out{{"id", id}, {"fir", fir}};
	if (count > 1) {
		out["count"] = count;
	}
	return out;
}

struct Market : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_market_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		ASSERT_TRUE(rules.account.market.loaded);
		open_store();
	}
	void TearDown() override { fs::remove_all(dir); }
	void open_store() {
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [this] { return now; });
		store->set_journal(Journal((dir / "journal").string(), [this] { return now * 1000; }));
		std::string err;
		ASSERT_TRUE(store->set_market((dir / "state" / "market.json").string(), err)) << err;
	}
	// #1994: the save without its items' uids, so a test names items as before (uid_test.cpp checks the uids).
	static json no_uids(json v) {
		if (v.is_object()) {
			v.erase("uid");
			for (auto &[key, child] : v.items()) {
				child = no_uids(child);
			}
		} else if (v.is_array()) {
			for (json &child : v) {
				child = no_uids(child);
			}
		}
		return v;
	}
	json read(const std::string &name) const {
		return no_uids(json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false));
	}
	void write(const std::string &name, const json &save) const {
		std::ofstream(dir / "saves" / (name + ".json")) << save.dump();
	}
	// A character at `level` with `gold` and the stash given.
	void make(const std::string &name, int64_t level, int64_t gold, const json &stash) {
		store->open(name);
		json save = read(name);
		save["level"] = level;
		save["gold"] = gold;
		save["stash"] = stash;
		write(name, save);
	}
	std::string op(const std::string &name, const std::string &what, const json &args) {
		return store->account(name, read(name)["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
	}
	std::string list(const std::string &name, const std::string &from, int64_t price, int count = 0) {
		json args{{"from", from}, {"price", price}};
		if (count > 0) {
			args["count"] = count;
		}
		return op(name, "market_list", args);
	}
	const MarketState &market() const { return *store->market(); }
	uint64_t last_listing() const { return market().listings.back().id; }
	int64_t gold(const std::string &name) const { return read(name)["gold"].get<int64_t>(); }
	int64_t value(const std::string &id) const { return rules.account.items.at(id).value; }

	fs::path dir;
	SaveRules rules;
	int64_t now = kStart;
	uint32_t rid = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(Market, LevelTenOpensItAndADeveloperNeverDoes) {
	make("ana", 9, 1000, json::array({item("gilded_seal", true)}));
	EXPECT_EQ(list("ana", "stash:0", 300), "The market opens at level 10.");
	make("bea", 10, 1000, json::array({item("gilded_seal", true)}));
	EXPECT_EQ(list("bea", "stash:0", 300), "");
	make("dev-mode", 20, 1000, json::array({item("gilded_seal", true)}));
	EXPECT_EQ(list("dev-mode", "stash:0", 300), "Developer characters cannot use the market.");
}

TEST_F(Market, OnlyAFoundItemWorthSomethingAndNotBarredIsListed) {
	make("ana", 10, 1000,
			json::array({item("gilded_seal", false), item("bell_relic", true), item("charter_sword", true), nullptr}));
	EXPECT_EQ(list("ana", "stash:0", 300), "Only items found in raid can be listed.");
	EXPECT_EQ(list("ana", "stash:1", 300), "That cannot be listed.");
	EXPECT_EQ(list("ana", "stash:2", 300), "That cannot be listed.");
	EXPECT_EQ(list("ana", "stash:3", 300), "There is nothing there to list.");
	EXPECT_EQ(list("ana", "bag:0", 300), "List from your stash.");
	EXPECT_TRUE(market().listings.empty());
}

TEST_F(Market, TheFeeIsExactUnderAtAndOverTheThreshold) {
	const MarketRules &r = rules.account.market;
	const int64_t v = value("gilded_seal"); // 250
	EXPECT_EQ(listing_fee(r, 10, 1, v), 5);              // the minimum fee
	EXPECT_EQ(listing_fee(r, 300, 1, v), 15);            // 5 % of 300
	EXPECT_EQ(listing_fee(r, 4 * v, 1, v), 50);          // at 4x value: no surcharge
	EXPECT_EQ(listing_fee(r, 4 * v + 100, 1, v), 55 + 20); // 5 % of 1100, and 20 % of the 100 over
	EXPECT_EQ(listing_fee(r, 1100, 3, v), 165 + 60);     // per unit: 300 over x 3, 20 % of it
	make("ana", 10, 1000, json::array({item("gilded_seal", true)}));
	ASSERT_EQ(list("ana", "stash:0", 4 * v + 100), "");
	EXPECT_EQ(gold("ana"), 1000 - 75);
	EXPECT_TRUE(read("ana")["stash"].empty());
}

TEST_F(Market, AFourthListingIsRefused) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true), item("gilded_seal", true), item("gilded_seal", true), item("gilded_seal", true)}));
	for (int i = 0; i < 3; ++i) {
		ASSERT_EQ(list("ana", "stash:" + std::to_string(i), 300), "");
	}
	EXPECT_EQ(list("ana", "stash:3", 300), "All your listing slots are in use.");
}

TEST_F(Market, ABuyAndACancelOnOneListingTheFirstWins) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true)}));
	make("bea", 10, 1000, json::array());
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	const uint64_t id = last_listing();
	ASSERT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 1}, {"price_seen", 300}}), "");
	EXPECT_EQ(op("ana", "market_cancel", {{"listing", id}}), "That listing is gone.");
	EXPECT_EQ(gold("bea"), 700);
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"], json::array({item("gilded_seal", false)})); // bought: unmarked
	EXPECT_EQ(gold("ana"), 1000 - 15 + 300);
	EXPECT_TRUE(read("ana")["stash"].empty()); // one seal in all, never two
	EXPECT_EQ(op("bea", "market_claim", json::object()), "Your mailbox is empty.");
}

TEST_F(Market, ACancelledListingComesBackMarkedAndCannotBeBought) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true)}));
	make("bea", 10, 1000, json::array());
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	const uint64_t id = last_listing();
	EXPECT_EQ(op("bea", "market_cancel", {{"listing", id}}), "That is not your listing.");
	ASSERT_EQ(op("ana", "market_cancel", {{"listing", id}}), "");
	EXPECT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 1}, {"price_seen", 300}}), "That listing is gone.");
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	EXPECT_EQ(read("ana")["stash"], json::array({item("gilded_seal", true)})); // returned: marked
	EXPECT_EQ(gold("ana"), 985);                                               // the fee is never refunded
	EXPECT_EQ(gold("bea"), 1000);
}

TEST_F(Market, ARepeatedRequestRunsOnce) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true), item("gilded_seal", true)}));
	const uint64_t rev = read("ana")["rev"].get<uint64_t>();
	const AccountOp listing{"market_list", json{{"from", "stash:0"}, {"price", 300}}.dump()};
	ASSERT_EQ(store->account("ana", rev, 1, listing), "");
	EXPECT_EQ(store->account("ana", rev, 1, listing), "stale");
	EXPECT_EQ(market().listings.size(), 1u);
	EXPECT_EQ(gold("ana"), 985);
}

TEST_F(Market, APartialBuyLeavesTheRestListedAndThePriceMustBeTheOneSeen) {
	make("ana", 10, 1000, json::array({item("healing_potion", true, 5)}));
	make("bea", 10, 1000, json::array());
	ASSERT_EQ(list("ana", "stash:0", 40, 4), "");
	EXPECT_EQ(read("ana")["stash"], json::array({item("healing_potion", true)}));
	const uint64_t id = last_listing();
	EXPECT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 1}, {"price_seen", 39}}), "The price changed.");
	EXPECT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 5}, {"price_seen", 40}}), "There are not that many.");
	ASSERT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 3}, {"price_seen", 40}}), "");
	ASSERT_EQ(market().listings.size(), 1u);
	EXPECT_EQ(market().listings[0].count, 1);
	EXPECT_EQ(gold("bea"), 1000 - 120);
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"], json::array({item("healing_potion", false, 3)}));
}

TEST_F(Market, AFullStashKeepsItemsInTheMailboxButTakesTheGold) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true), item("silver_chalice", true)}));
	json full = json::array();
	for (uint32_t i = 0; i < rules.fields[*rules.stash].capacity; ++i) {
		full.push_back(item("charter_sword", false));
	}
	make("bea", 10, 1000, full);
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	ASSERT_EQ(op("bea", "market_buy", {{"listing", last_listing()}, {"count", 1}, {"price_seen", 300}}), "");
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	ASSERT_EQ(market().mail.at("bea").size(), 1u); // the seal waits
	json save = read("bea");
	save["stash"][0] = nullptr;
	write("bea", save);
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	EXPECT_EQ(read("bea")["stash"][0], item("gilded_seal", false));
	EXPECT_EQ(market().mail.count("bea"), 0u);
}

TEST_F(Market, AListingExpiresAt24HoursAndAMailboxEntryGoesAt14Days) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true)}));
	make("bea", 10, 1000, json::array({item("silver_chalice", true)}));
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	now += 24 * kHour - 1;
	ASSERT_EQ(list("bea", "stash:0", 200), ""); // any market request expires what is due first
	EXPECT_EQ(market().listings.size(), 2u);
	now += 1;
	ASSERT_EQ(op("bea", "market_cancel", {{"listing", last_listing()}}), "");
	EXPECT_EQ(market().listings.size(), 0u);
	ASSERT_EQ(market().mail.at("ana").size(), 1u);
	EXPECT_TRUE(market().mail.at("ana")[0].fir);
	EXPECT_EQ(market().mail.at("ana")[0].why, "expired");
	const json view = market_view(rules.account.market, market(), "ana", now + 11 * kDay);
	EXPECT_TRUE(view["mail"][0]["warn"].get<bool>()); // 3 days before its 14
	now += 14 * kDay;
	EXPECT_EQ(op("ana", "market_claim", json::object()), "Your mailbox is empty.");
	EXPECT_EQ(market().mail.count("bea"), 0u);
}

TEST_F(Market, ACrashBeforeTheSaveIsWrittenLosesAndDoublesNothing) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true)}));
	const json before = read("ana");
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	const json after = read("ana");
	write("ana", before); // as if the lobby died after the journal row and the market, before the save
	open_store();          // a new lobby on the same files
	EXPECT_EQ(store->recover_market(), std::vector<std::string>{"ana"});
	EXPECT_EQ(read("ana"), after);
	EXPECT_EQ(market().listings.size(), 1u);
	EXPECT_EQ(store->void_unsaved(), std::vector<std::string>{}); // the row and the save agree again
	open_store();
	EXPECT_TRUE(store->recover_market().empty()); // done once
	EXPECT_EQ(read("ana"), after);
}

TEST_F(Market, TheJournalHasTheFeeTheBuyAndTheProceeds) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true)}));
	make("bea", 10, 1000, json::array());
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	ASSERT_EQ(op("bea", "market_buy", {{"listing", last_listing()}, {"count", 1}, {"price_seen", 300}}), "");
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	std::vector<std::string> tags;
	std::ifstream file(dir / "journal" / "2026-11-12.jsonl");
	for (std::string line; std::getline(file, line);) {
		const json row = json::parse(line, nullptr, false);
		for (const json &g : row.value("gold", json::array())) {
			tags.push_back(g["tag"].get<std::string>() + " " + std::to_string(g["d"].get<int64_t>()));
		}
	}
	EXPECT_EQ(tags, (std::vector<std::string>{"sink:market_fee -15", "sink:market_purchase -300", "source:market_proceeds 300"}));
}

} // namespace
} // namespace net
