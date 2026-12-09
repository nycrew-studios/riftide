// #1993 (stage 2 economy), the market end to end: one character's trip through every trade, op by op on a real
// FileSaveStore as the server takes them. Its tasks pay rep, rep gates loyalty, and loyalty gates stock, sell rate and
// barter. Tier 3 stock is shared and restocks. The player market lists, sells and pays, and the reroll works once a day.
// The per-feature tests are loyalty_test, barter_test, contracts_test and market_test; this one checks they fit together.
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
constexpr int64_t kHour = 3600;
constexpr const char *kG = "garran_flint";

struct MarketJourney : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_market_journey_test_" + std::to_string(getpid()));
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		store = std::make_unique<FileSaveStore>((dir / "saves").string(), rules, [this] { return now; });
		store->set_journal(Journal((dir / "journal").string(), [this] { return now * 1000; }));
		ASSERT_TRUE(store->set_market((dir / "state" / "market.json").string(), err)) << err;
	}
	void TearDown() override { fs::remove_all(dir); }
	json read(const std::string &n) const { return json::parse(std::ifstream(dir / "saves" / (n + ".json")), nullptr, false); }
	void write(const std::string &n, const json &s) const { std::ofstream(dir / "saves" / (n + ".json")) << s.dump(); }
	std::string op(const std::string &n, const std::string &what, const json &args) {
		return store->account(n, read(n)["rev"].get<uint64_t>(), ++rid, AccountOp{what, args.dump()});
	}
	int64_t gold(const std::string &n) const { return read(n)["gold"].get<int64_t>(); }
	int64_t rep(const std::string &n, const std::string &v) const { return read(n).value(rep_field(v), int64_t{0}); }
	int64_t spent(const std::string &n, const std::string &v) const { return read(n).value(spent_field(v), int64_t{0}); }
	int32_t loyalty(const std::string &n, const std::string &v) const { return loyalty_level(rules.account.loyalty, read(n), v); }
	std::string cls(const std::string &n) const { return rules.classes ? read(n).value(rules.fields[*rules.classes].name, "") : ""; }
	std::string stock_of_tier(const std::string &n, const std::string &v, int32_t tier) const {
		for (const std::string &id : rules.account.vendors.at(v).stock) {
			const TradeItem &it = rules.account.items.at(id);
			if (it.tier == tier && (it.owner == "any" || it.owner == cls(n))) {
				return id;
			}
		}
		return "";
	}
	int count_in_stash(const std::string &n, const std::string &id) const {
		int c = 0;
		const json save_ = read(n);
		for (const json &e : save_["stash"]) {
			if (e.is_object() && e.value("id", "") == id) {
				c += e.value("count", 1);
			}
		}
		return c;
	}
	int stash_slot_of(const std::string &n, const std::string &id) const {
		const json s = read(n)["stash"];
		for (size_t i = 0; i < s.size(); ++i) {
			if (s[i].is_object() && s[i].value("id", "") == id) {
				return int(i);
			}
		}
		return -1;
	}
	void raid(const std::string &n, const json &counts, const std::string &outcome) {
		SavedKit kit;
		std::string err;
		ASSERT_TRUE(store->escrow(n, ++raid_id, kit, err)) << err;
		SettledXp xp;
		ASSERT_TRUE(store->settle(raid_id, ResultLine{n, outcome, 600, {}, 0, "", counts}, xp, err)) << err;
	}

	fs::path dir;
	SaveRules rules;
	int64_t now = kStart;
	uint32_t rid = 0;
	uint32_t raid_id = 0;
	std::unique_ptr<FileSaveStore> store;
};

TEST_F(MarketJourney, OneCharacterThroughTheWholeMarket) {
	const LoyaltyRules &L = rules.account.loyalty;
	ASSERT_TRUE(L.loaded);
	ASSERT_TRUE(rules.account.contracts.loaded);
	ASSERT_TRUE(rules.account.market.loaded);

	// --- a fresh character: dailies that never count Garran's goals, so his rep comes from his task chain only
	store->open("ana");
	{
		json s = read("ana");
		s["gold"] = 50000;
		s["stash"] = json::array();
		json state;
		refresh_contracts(rules.account.contracts, "ana", now, state);
		auto idx = [&](const std::vector<Goal> &pool, const char *id) {
			for (size_t i = 0; i < pool.size(); ++i) {
				if (pool[i].id == id) {
					return int(i);
				}
			}
			ADD_FAILURE() << id;
			return 0;
		};
		state["daily"][0] = json{{"i", idx(rules.account.contracts.daily, "extract_1")}, {"n", 0}, {"paid", false}};
		state["daily"][1] = json{{"i", idx(rules.account.contracts.daily, "seams_2")}, {"n", 0}, {"paid", false}};
		state["daily"][2] = json{{"i", idx(rules.account.contracts.daily, "wretches_4")}, {"n", 0}, {"paid", false}};
		state["weekly"][0] = json{{"i", idx(rules.account.contracts.weekly, "seams_10")}, {"n", 0}, {"paid", false}};
		s["contracts"] = state;
		write("ana", s);
	}
	EXPECT_EQ(loyalty("ana", kG), 1);

	// --- tier gate at loyalty 1: tier 1 buys, tier 3 is refused
	const std::string t1 = stock_of_tier("ana", kG, 1), t3 = stock_of_tier("ana", kG, 3);
	ASSERT_FALSE(t1.empty());
	ASSERT_FALSE(t3.empty());
	const std::string refused3 = op("ana", "buy", {{"vendor", kG}, {"id", t3}});
	EXPECT_NE(refused3, "");

	// --- sell rate at loyalty 1 (50%)
	const int64_t g0 = gold("ana");
	ASSERT_EQ(op("ana", "buy", {{"vendor", kG}, {"id", t1}}), "");
	const int64_t value1 = rules.account.items.at(t1).value;
	EXPECT_EQ(g0 - gold("ana"), value1) << "a vendor sells at value";
	const int64_t g1 = gold("ana");
	ASSERT_EQ(op("ana", "sell", {{"vendor", kG}, {"from", "stash:" + std::to_string(stash_slot_of("ana", t1))}}), "");
	EXPECT_EQ(gold("ana") - g1, value1 * L.levels[0].sell_rate_permille / 1000);

	// --- Garran's task 1 (10 grunts, over two raids, one a death): +3 rep and a healing potion
	raid("ana", json{{"kills", {{"grunt", 6}}}}, "died");
	EXPECT_EQ(rep("ana", kG), 0) << "6 of 10";
	raid("ana", json{{"kills", {{"grunt", 4}}}}, "extracted");
	EXPECT_EQ(rep("ana", kG), 3);
	EXPECT_EQ(count_in_stash("ana", "healing_potion"), 1);
	// the extraction also finished the daily "Extract once" (Hob): +150 gold, +1 rep with Hob
	EXPECT_EQ(rep("ana", "hob_tallow"), 1);

	// --- level 5 and 2,000 spent, but rep 3 < 5: still loyalty 1 (the rep condition)
	{
		json s = read("ana");
		s["level"] = 5;
		write("ana", s);
	}
	int buys = 0;
	while (spent("ana", kG) < 2000 && buys < 1000) {
		ASSERT_EQ(op("ana", "buy", {{"vendor", kG}, {"id", t1}}), "") << "buy " << buys;
		++buys;
	}
	EXPECT_GE(spent("ana", kG), 2000);
	EXPECT_EQ(loyalty("ana", kG), 1) << "rep 3 is short of level 2's 5";

	// --- task 2 (4 elite grunts): +5 rep -> 8, a silver chalice; now loyalty 2
	{
		json s = read("ana");
		const int64_t lvl = s["level"];
		raid("ana", json{{"kills", {{"grunt_elite", 4}}}}, "died");
		s = read("ana");
		s["level"] = std::max<int64_t>(lvl, s["level"].get<int64_t>()); // a settle sets the level from the XP
		write("ana", s);
	}
	EXPECT_EQ(rep("ana", kG), 8);
	EXPECT_EQ(count_in_stash("ana", "silver_chalice"), 1);
	EXPECT_EQ(loyalty("ana", kG), 2);

	// --- sell rate at loyalty 2 (53%)
	{
		const int64_t before = gold("ana");
		ASSERT_EQ(op("ana", "sell", {{"vendor", kG}, {"from", "stash:" + std::to_string(stash_slot_of("ana", t1))}}), "");
		EXPECT_EQ(gold("ana") - before, value1 * L.levels[1].sell_rate_permille / 1000);
	}

	// --- barter 0 (2 chalices -> charter cuirass), first short of a chalice, then with two
	const std::string short_one = op("ana", "barter", {{"vendor", kG}, {"index", 0}});
	EXPECT_NE(short_one, "");
	{
		json s = read("ana");
		s["stash"].push_back(json{{"id", "silver_chalice"}, {"fir", true}});
		write("ana", s);
	}
	ASSERT_EQ(op("ana", "barter", {{"vendor", kG}, {"index", 0}}), "");
	EXPECT_EQ(count_in_stash("ana", "silver_chalice"), 0);
	EXPECT_EQ(count_in_stash("ana", "charter_cuirass"), 1);

	// --- tier 3 stock: 5 for everyone, the 6th refused for ana and for bea, back 3 hours after the first sale
	ASSERT_EQ(L.restock_from_tier, 3);
	for (int i = 0; i < L.restock_count; ++i) {
		ASSERT_EQ(op("ana", "buy", {{"vendor", kG}, {"id", t3}}), "") << "tier 3 buy " << i;
	}
	const std::string sold_out = op("ana", "buy", {{"vendor", kG}, {"id", t3}});
	EXPECT_NE(sold_out, "");
	store->open("bea");
	{
		json s = read("ana");
		json b = read("bea");
		b["level"] = 5;
		b["gold"] = 50000;
		b[spent_field(kG)] = 2000;
		b[rep_field(kG)] = 5;
		if (rules.classes) {
			b[rules.fields[*rules.classes].name] = s[rules.fields[*rules.classes].name];
		}
		write("bea", b);
	}
	const std::string bea_sold_out = op("bea", "buy", {{"vendor", kG}, {"id", t3}});
	EXPECT_NE(bea_sold_out, "") << "the stock is shared";
	now += L.restock_hours * kHour - 1;
	EXPECT_NE(op("bea", "buy", {{"vendor", kG}, {"id", t3}}), "") << "a second short of 3 hours";
	now += 1;
	EXPECT_EQ(op("bea", "buy", {{"vendor", kG}, {"id", t3}}), "") << "restocked at 3 hours";

	// --- the player market: level 10, a found-in-raid seal listed, bought by bea, claimed by ana
	const MarketRules &M = rules.account.market;
	{
		json s = read("ana");
		s["level"] = 10;
		s["stash"].push_back(json{{"id", "gilded_seal"}, {"fir", true}});
		write("ana", s);
		json b = read("bea");
		b["level"] = 10;
		write("bea", b);
	}
	const int64_t price = 300;
	const int64_t fee = std::max<int64_t>(M.min_fee, price * M.fee_permille / 1000);
	const int64_t before_list = gold("ana");
	ASSERT_EQ(op("ana", "market_list", {{"from", "stash:" + std::to_string(stash_slot_of("ana", "gilded_seal"))}, {"price", price}}), "");
	EXPECT_EQ(before_list - gold("ana"), fee);
	const uint64_t listing = store->market()->listings.back().id;
	const int64_t bea_before = gold("bea");
	EXPECT_NE(op("bea", "market_buy", {{"listing", listing}, {"count", 1}, {"price_seen", price - 1}}), "") << "a stale price";
	ASSERT_EQ(op("bea", "market_buy", {{"listing", listing}, {"count", 1}, {"price_seen", price}}), "");
	ASSERT_EQ(op("bea", "market_claim", json::object()), "");
	const int64_t ana_before_claim = gold("ana");
	ASSERT_EQ(op("ana", "market_claim", json::object()), "");
	EXPECT_EQ(bea_before - gold("bea"), price);
	EXPECT_EQ(gold("ana") - ana_before_claim, price);
	EXPECT_EQ(count_in_stash("bea", "gilded_seal"), 1);
	EXPECT_EQ(count_in_stash("ana", "gilded_seal"), 0);
	const json bea_save = read("bea");
	for (const json &e : bea_save["stash"]) {
		if (e.is_object() && e.value("id", "") == "gilded_seal") {
			EXPECT_FALSE(e.value("fir", false)) << "a bought item comes unmarked";
		}
	}

	// --- the daily reroll: 100 gold once a UTC day
	{
		json s = read("ana");
		s["contracts"]["daily"][1]["paid"] = false;
		write("ana", s);
	}
	const int64_t before_reroll = gold("ana");
	ASSERT_EQ(op("ana", "reroll", {{"slot", 1}}), "");
	EXPECT_EQ(before_reroll - gold("ana"), rules.account.contracts.reroll_gold);
	const std::string twice = op("ana", "reroll", {{"slot", 2}});
	EXPECT_NE(twice, "");
}

} // namespace
} // namespace net
