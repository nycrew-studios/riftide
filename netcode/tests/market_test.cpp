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
#include "net/roster_players.h"
#include "net/saves.h"

#include "combat/perks.h"
#include "combat/replay.h"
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
	json read_with_uids(const std::string &name) const {
		return json::parse(std::ifstream(dir / "saves" / (name + ".json")), nullptr, false);
	}
	json read(const std::string &name) const { return no_uids(read_with_uids(name)); }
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

TEST_F(Market, VerifiedRaiderOpensMarketAndDeveloperNeverDoes) {
	make("ana", 1, 1000, json::array({item("gilded_seal", true)}));
	json s = read("ana");
	s["verified_raider"] = 0;
	write("ana", s);
	EXPECT_EQ(list("ana", "stash:0", 300), "Verified Raider status required to use the Player Market.");
	make("bea", 1, 1000, json::array({item("gilded_seal", true)}));
	EXPECT_EQ(list("bea", "stash:0", 300), "");
	make("dev-mode", 20, 1000, json::array({item("gilded_seal", true)}));
	EXPECT_EQ(list("dev-mode", "stash:0", 300), "Developer characters cannot use the market.");
}

TEST_F(Market, OnlyAFoundItemWorthSomethingAndNotBarredIsListed) {
	make("ana", 10, 1000,
			json::array({item("gilded_seal", false), item("bell_relic", true), item("charter_sword", true), nullptr}));
	EXPECT_EQ(list("ana", "stash:0", 300), "Only Extracted (Found-in-Raid) items can be listed on Player Market.");
	EXPECT_EQ(list("ana", "stash:1", 300), "That cannot be listed.");
	EXPECT_EQ(list("ana", "stash:2", 300), "That cannot be listed.");
	EXPECT_EQ(list("ana", "stash:3", 300), "There is nothing there to list.");
	EXPECT_EQ(list("ana", "bag:0", 300), "List from your stash.");
	EXPECT_TRUE(market().listings.empty());
}

TEST_F(Market, TradePostTiersGovernListingCapsAndSaleTax) {
	const MarketRules &r = rules.account.market;
	EXPECT_EQ(trade_post_for(r, 1).listing_slots, 2);
	EXPECT_EQ(trade_post_for(r, 2).listing_slots, 5);
	EXPECT_EQ(trade_post_for(r, 3).listing_slots, 10);
	EXPECT_EQ(trade_post_tax_gold(r, 1000, 1), 150);
	EXPECT_EQ(trade_post_tax_gold(r, 1000, 2), 100);
	EXPECT_EQ(trade_post_tax_gold(r, 1000, 3), 60);

	make("ana", 1, 1000,
			json::array({item("gilded_seal", true), item("gilded_seal", true), item("gilded_seal", true), item("gilded_seal", true)}));
	ASSERT_EQ(list("ana", "stash:0", 300), "");
	ASSERT_EQ(list("ana", "stash:1", 300), "");
	EXPECT_EQ(list("ana", "stash:2", 300), "All your listing slots are in use.");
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
	EXPECT_EQ(read("bea")["stash"][0]["id"], "gilded_seal");
	EXPECT_FALSE(read("bea")["stash"][0]["extracted"].get<bool>());
	EXPECT_EQ(gold("ana"), 1000 + 255); // 300 - 15% Trade Post T1 tax
	EXPECT_TRUE(read("ana")["stash"].empty());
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
	EXPECT_EQ(read("ana")["stash"][0]["id"], "gilded_seal");
	EXPECT_TRUE(read("ana")["stash"][0]["extracted"].get<bool>());
	EXPECT_EQ(gold("ana"), 1000);
	EXPECT_EQ(gold("bea"), 1000);
}

TEST_F(Market, ARepeatedRequestRunsOnce) {
	make("ana", 10, 1000, json::array({item("gilded_seal", true), item("gilded_seal", true)}));
	const uint64_t rev = read("ana")["rev"].get<uint64_t>();
	const AccountOp listing{"market_list", json{{"from", "stash:0"}, {"price", 300}}.dump()};
	ASSERT_EQ(store->account("ana", rev, 1, listing), "");
	EXPECT_EQ(store->account("ana", rev, 1, listing), "stale");
	EXPECT_EQ(market().listings.size(), 1u);
	EXPECT_EQ(gold("ana"), 1000);
}

// #81: check the stash after a restart with an active listing and another with pending mail.
json rolled_gear(uint32_t uid, int rarity) {
	json gear{{"id", "arming_sword"}, {"fir", true}, {"extracted", true}, {"uid", uid}, {"rarity", rarity},
			{"perks", json::array({3, 7, 0})}, {"dur", json::array({2, 3})}, {"lives_remaining", 2}, {"max_lives", 3}};
	if (rarity == 5) {
		gear["mythic_passive_id"] = 2;
	}
	return gear;
}

TEST_F(Market, CancelReturnsTheListedGearWithAllRolls) {
	const json gear = rolled_gear(4242, 3);
	make("ana", 10, 1000, json::array({gear}));
	ASSERT_EQ(list("ana", "stash:0", 200), "");
	open_store();
	ASSERT_EQ(op("ana", "market_cancel", {{"listing", last_listing()}}), "");
	open_store();
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	EXPECT_EQ(read_with_uids("ana")["stash"], json::array({gear}));
}

TEST_F(Market, PurchasePreservesRollsAndClearsBothMarketMarks) {
	json rare = rolled_gear(4242, 3);
	json mythic = rolled_gear(4243, 5);
	mythic["perks"] = {3, 7, 1};
	mythic["dur"] = {2, 4};
	mythic["max_lives"] = 4;
	make("ana", 10, 1000, json::array({rare, mythic}));
	make("bea", 10, 1000, json::array());
	ASSERT_EQ(list("ana", "stash:0", 200), "");
	ASSERT_EQ(list("ana", "stash:1", 200), "");
	open_store();
	ASSERT_EQ(market().listings.size(), 2u);
	for (int i = 0; i < 2; ++i) {
		ASSERT_EQ(op("bea", "market_buy", {{"listing", market().listings.front().id}, {"count", 1}, {"price_seen", 200}}), "");
	}
	open_store();
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	rare["fir"] = rare["extracted"] = false;
	mythic["fir"] = mythic["extracted"] = false;
	EXPECT_EQ(read_with_uids("bea")["stash"], json::array({rare, mythic}));
	EXPECT_EQ(list("bea", "stash:1", 200), "Only Extracted (Found-in-Raid) items can be listed on Player Market.");

	// #81: equip the purchase through the account API and follow its UID into the next raid.
	ASSERT_EQ(op("bea", "move", {{"from", "stash:1"}, {"to", "worn:weapon"}}), "");
	SavedKit kit;
	std::string err, level;
	ASSERT_TRUE(store->escrow("bea", 7, kit, err)) << err;
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_test.json", level, err)) << err;
	ASSERT_TRUE(world->load_arena(level, err)) << err;
	const auto players = json::array({json{{"name", "bea"}, {"ticket", 1u}, {"team", 1}, {"at", {0, -16, 0}},
			{"loadout", roster_loadout(kit, rules.fields[rules.kit].worn)}}});
	Roster roster;
	ASSERT_TRUE(read_roster_players(players, *world, roster, err)) << err;
	ASSERT_EQ(roster.players.size(), 1u);
	const auto &p = roster.players.front();
	ASSERT_EQ(world->spawn(p.kind, p.team, p.loadout, p.spot), 0) << world->last_error();
	ASSERT_TRUE(world->step()) << world->last_error();
	const auto &weapon = world->raid_state().players[0].worn[combat::WORN_WEAPON];
	EXPECT_EQ(weapon.uid, 4243u);
	EXPECT_EQ(weapon.def, world->raid_data().items.find("arming_sword"));
	EXPECT_EQ(weapon.rarity, 5);
	EXPECT_EQ(weapon.perks[0], 3);
	EXPECT_EQ(weapon.perks[1], 7);
	EXPECT_EQ(weapon.perks[2], 1);
	EXPECT_EQ(weapon.lives_remaining, 2);
	EXPECT_EQ(weapon.max_lives, 4);
	EXPECT_FALSE(combat::item_extracted(weapon));
	EXPECT_EQ(weapon.flags & combat::ITEM_FOUND_IN_RAID, 0);
	EXPECT_EQ(weapon.mythic_passive_id, combat::phase1::MYTHIC_PHANTOM_STEP);
	EXPECT_TRUE(combat::has_mythic(world->state().actors[0], combat::phase1::MYTHIC_PHANTOM_STEP));
}

TEST_F(Market, ExpiredGearRetainsItsMythicPassive) {
	const json gear = rolled_gear(4242, 5);
	make("ana", 10, 1000, json::array({gear}));
	ASSERT_EQ(list("ana", "stash:0", 200), "");
	now += rules.account.market.listing_hours * kHour;
	std::string view;
	ASSERT_EQ(store->market_view("ana", view), "");
	open_store();
	ASSERT_EQ(market().mail.at("ana").front().why, "expired");
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	EXPECT_EQ(read_with_uids("ana")["stash"], json::array({gear}));
}

TEST_F(Market, PartialPurchaseLeavesOnlyTheRemainingUnitsOnTheOriginalUid) {
	json stack = item("healing_potion", true, 5);
	stack["uid"] = 4242;
	make("ana", 10, 1000, json::array({stack}));
	make("bea", 10, 1000, json::array());
	ASSERT_EQ(list("ana", "stash:0", 40), "");
	const uint64_t id = last_listing();
	ASSERT_EQ(op("bea", "market_buy", {{"listing", id}, {"count", 4}, {"price_seen", 40}}), "");
	ASSERT_EQ(op("ana", "market_cancel", {{"listing", id}}), "");
	open_store();
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	const json bought = read_with_uids("bea")["stash"][0];
	EXPECT_NE(bought.at("uid"), 4242);
	EXPECT_EQ(bought.at("count"), 4);
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	const json returned = read_with_uids("ana")["stash"][0];
	EXPECT_EQ(returned.at("uid"), 4242);
	EXPECT_FALSE(returned.contains("count"));
}

TEST_F(Market, LegacyMailboxStillRestoresDurability) {
	make("ana", 10, 1000, json::array());
	MarketState legacy;
	legacy.mail["ana"].push_back({legacy.next_id++, "arming_sword", true, 1, 0, now, "cancelled", 4242});
	legacy.durability[4242] = json::array({2, 3});
	fs::create_directories(dir / "state");
	std::ofstream(dir / "state" / "market.json") << market_json(legacy).dump();
	open_store();
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	const json returned = read_with_uids("ana")["stash"][0];
	EXPECT_EQ(returned.at("uid"), 4242);
	EXPECT_EQ(returned.at("dur"), json::array({2, 3}));
	EXPECT_TRUE(market().durability.empty());
}

TEST_F(Market, MarketRejectsAMismatchedItemSnapshot) {
	make("ana", 10, 1000, json::array({rolled_gear(4242, 5)}));
	ASSERT_EQ(list("ana", "stash:0", 200), "");
	json doc = market_json(market());
	MarketState restored;
	ASSERT_TRUE(read_market(doc, restored));
	EXPECT_EQ(restored, market());
	doc["listings"][0]["snapshot"]["uid"] = 4243u;
	EXPECT_FALSE(read_market(doc, restored));
	EXPECT_EQ(restored, market());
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
	EXPECT_EQ(read("bea")["stash"][0]["id"], "healing_potion");
	EXPECT_EQ(read("bea")["stash"][0]["count"], 3);
	EXPECT_FALSE(read("bea")["stash"][0]["extracted"].get<bool>());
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
	EXPECT_EQ(read("bea")["stash"][0]["id"], "gilded_seal");
	EXPECT_FALSE(read("bea")["stash"][0]["extracted"].get<bool>());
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
	EXPECT_EQ(tags, (std::vector<std::string>{"sink:market_purchase -300", "source:market_proceeds 255"}));
}

} // namespace
} // namespace net
