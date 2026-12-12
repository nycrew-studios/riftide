// The trader on the server (#1891, net/account.h): buy, sell and quote, case for case with game/tests/menu_test.gd's
// _trader, _sales and _tiers (each test names its GDScript check), the same gold, stash and refusal words; a refused
// trade leaves the save byte-identical and the row untouched; buying then selling an item loses exactly its value
// less its sale price; after 500 random trades a save's gold is its starting gold plus its rows' gold deltas. The save
// is a new swordmaster's from the real store (poses/save.json), its stash and kit set by hand.
#include "net/account.h"
#include "../src/account_detail.h"
#include "net/saves.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <nlohmann/json.hpp>
#include <random>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

json item(const char *id, bool fir = false) { return json{{"id", id}, {"fir", fir}}; }

struct Trade : ::testing::Test {
	void SetUp() override {
		const fs::path dir = fs::temp_directory_path() / ("combat_account_trade_test_" + std::to_string(getpid()));
		fs::remove_all(dir);
		std::string err;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
		FileSaveStore store(dir.string(), rules, [] { return int64_t{1794524400}; });
		save = json::parse(store.open("ann"), nullptr, false);
		fs::remove_all(dir);
		ASSERT_EQ(save["class"], "sword");
		save["stash"] = json::array();
		save["kit"]["bag"] = json::array();
		for (auto &[slot, worn] : save["kit"]["worn"].items()) {
			worn = nullptr;
		}
	}
	std::string buy(const std::string &vendor, const std::string &id) {
		return account::apply(rules, shared, save, AccountOp{"buy", json{{"vendor", vendor}, {"id", id}}.dump()},
				row);
	}
	std::string sell(const std::string &vendor, const std::string &from, const std::string &id = {}) {
		json args{{"vendor", vendor}, {"from", from}};
		if (!id.empty()) {
			args["id"] = id;
		}
		return account::apply(rules, shared, save, AccountOp{"sell", args.dump()}, row);
	}
	void refused(const std::string &got, const std::string &want, const std::string &before, size_t rows) {
		EXPECT_EQ(got, want);
		EXPECT_EQ(save.dump(), before);
		EXPECT_EQ(row.items.size() + row.gold.size(), rows);
	}
	int64_t gold() const { return save["gold"].get<int64_t>(); }
	Quote price(const std::string &vendor, const std::string &id) const {
		return quote(rules.account, save, AccountShared{}, vendor, id);
	}
	const Vendor &vendor(const std::string &id) const { return rules.account.vendors.at(id); }

	SaveRules rules;
	json save;
	JournalRow row;
	AccountShared shared;
};

// _trader's listed: each vendor sells its own stock at value.
TEST_F(Trade, RejectsInvalidRequisitions) {
	const fs::path source = repo_dir::poses();
	const auto dir = fs::temp_directory_path() / ("combat_merchant_data_" + std::to_string(getpid()));
	ASSERT_TRUE(fs::create_directory(dir));
	for (const auto *file : {"items.json", "balance.json"}) {
		fs::copy_file(source / file, dir / file);
	}
	auto doc = json::parse(std::ifstream(source / "merchants.json"));
	auto &vendors = doc["merchants"];
	const auto vendor = std::find_if(vendors.begin(), vendors.end(), [](const json &entry) {
		return entry["id"] == "garran_flint";
	});
	ASSERT_NE(vendor, vendors.end());
	auto &list = (*vendor)["requisitions"];
	const json original = list;
	auto load = [&]() {
		std::ofstream(dir / "merchants.json") << doc.dump();
		AccountRules parsed;
		std::string error;
		return account_detail::load_trade_rules(dir.string(), parsed, error);
	};
	ASSERT_TRUE(load());
	for (const auto &bad : {json{{"class_id", "archer"}}, json{{"item_id", "missing"}},
			json{{"item_id", "ringmail_coif"}}, json{{"item_id", "belfry_longsword"}},
			json{{"item_id", "charter_staff"}}, json{{"min_class_level", 0}}, json{{"min_class_level", 21}},
			json{{"min_class_level", 5.5}}, json{{"max_rarity", 5}}, json{{"max_rarity", 0}}}) {
		list = original;
		list[0].update(bad);
		EXPECT_FALSE(load()) << bad.dump();
	}
	list = original;
	list.push_back(original[0]);
	EXPECT_FALSE(load());
	list = "invalid";
	EXPECT_FALSE(load());
	fs::remove_all(dir);
}

TEST_F(Trade, EachVendorSellsItsOwnStockAtValue) {
	EXPECT_EQ(rules.account.vendors.size(), 4u);
	EXPECT_EQ(vendor("garran_flint").stock, vendor("garran_flint").listed);
	EXPECT_EQ(vendor("hob_tallow").stock, std::vector<std::string>{"healing_potion"});
	EXPECT_EQ(vendor("seren_vey").stock, vendor("seren_vey").listed);
	EXPECT_NE(std::find(vendor("seren_vey").stock.begin(), vendor("seren_vey").stock.end(), "charter_staff"),
			vendor("seren_vey").stock.end());
	EXPECT_EQ(vendor("mara_thorn").stock, vendor("mara_thorn").listed);
	EXPECT_EQ(price("seren_vey", "wizard_staff").buy, 0);
	EXPECT_EQ(price("mara_thorn", "archer_boots").buy, 250);
	EXPECT_EQ(price("garran_flint", "arming_sword").buy, 100);
	EXPECT_EQ(price("hob_tallow", "healing_potion").buy, 35);
	EXPECT_EQ(price("hob_tallow", "bell_relic").sell, 250);
	EXPECT_EQ(price("nobody", "bell_relic").sell, 0);
	EXPECT_EQ(vendor("hob_tallow").deals.count("bell_relic"), 1u);
	EXPECT_EQ(vendor("garran_flint").deals.count("bell_relic"), 0u);
}

// _trader: "refuses what it does not sell and short gold, and a buy lands unmarked in the stash for its price".
TEST_F(Trade, ABuyIsRefusedOrLandsUnmarkedForItsPrice) {
	const std::string before = save.dump();
	refused(buy("hob_tallow", "bell_relic"), "This merchant does not sell that.", before, 0);
	refused(buy("hob_tallow", "arming_sword"), "This merchant does not sell that.", before, 0);
	refused(buy("seren_vey", "archer_bow"), "This merchant does not sell that.", before, 0);
	refused(buy("nobody", "healing_potion"), "There is no such merchant.", before, 0);
	save["gold"] = 34;
	refused(buy("hob_tallow", "healing_potion"), "Not enough gold.", save.dump(), 0);
	save["gold"] = 35;
	ASSERT_EQ(buy("hob_tallow", "healing_potion"), "");
	EXPECT_EQ(gold(), 0);
	EXPECT_EQ(save["stash"][0], item("healing_potion"));
	ASSERT_EQ(row.gold.size(), 1u);
	EXPECT_EQ(row.gold[0].d, -35);
	EXPECT_EQ(row.gold[0].tag, "sink:buy:hob_tallow");
	ASSERT_EQ(row.items.size(), 1u);
	EXPECT_EQ(row.items[0].d, 1);
	EXPECT_EQ(row.items[0].tag, "buy");
	EXPECT_FALSE(row.items[0].fir);
}

// _trader: "a vendor refuses a buy into a full stash and keeps the gold".
TEST_F(Trade, AFullStashRefusesABuy) {
	const uint32_t capacity = rules.fields[*rules.stash].capacity;
	for (uint32_t i = 0; i < capacity; ++i) {
		save["stash"].push_back(item("charter_sword"));
	}
	save["gold"] = 500;
	refused(buy("garran_flint", "ringmail_coif"), "Your inventory is full.", save.dump(), 0);
}

// SPEC-0033 AC-1, AC-2 and AC-5. Each hero unlocks Uncommon, Magic and Rare weapons in order.
TEST_F(Trade, MasteryControlsRequisitions) {
	struct Offer {
		const char *merchant;
		const char *hero;
		const char *id;
		int level;
		int tier;
		int value;
	};
	const Offer offers[] = {
			{"garran_flint", "sword", "charter_forged_sword", 5, 2, 240},
			{"garran_flint", "sword", "foundry_arming_sword", 10, 3, 450},
			{"garran_flint", "sword", "deepwarden_longsword", 15, 4, 600},
			{"seren_vey", "wizard", "charter_staff", 5, 2, 240},
			{"seren_vey", "wizard", "amethyst_rod", 10, 3, 450},
			{"seren_vey", "wizard", "deepwarden_staff", 15, 4, 600},
			{"mara_thorn", "archer", "charter_longbow", 5, 2, 240},
			{"mara_thorn", "archer", "verdant_warbow", 10, 3, 450},
			{"mara_thorn", "archer", "deepwarden_warbow", 15, 4, 600},
	};
	const json initial = save;
	MarketState market;
	shared = AccountShared{&market, 1794524400};
	for (const auto &[merchant, hero, id, level, tier, value] : offers) {
		SCOPED_TRACE(id);
		const auto &seller = vendor(merchant);
		EXPECT_EQ(std::count(seller.listed.begin(), seller.listed.end(), id), 1);
		EXPECT_EQ(std::count(seller.stock.begin(), seller.stock.end(), id), 1);
		EXPECT_EQ(seller.deals.count(id), 1u);
		EXPECT_EQ(rules.account.items.at(id).tier, tier);
		save = initial;
		row = JournalRow{};
		market = MarketState{};
		save["class"] = hero;
		save["active_class_id"] = hero;
		save["gold"] = 5000;
		save["level"] = 20; // Stale account level must not override the hero's lower mastery.
		save["classes"][hero]["level"] = level - 1;
		save[spent_field(merchant)] = 20000;
		save[rep_field(merchant)] = 1000;
		ASSERT_EQ(loyalty_level(rules.account.loyalty, save, merchant), 4);
		const std::string reason = std::string("Requires ") + hero + " Mastery Lv " + std::to_string(level) + ".";
		const std::string before = save.dump();
		refused(buy(merchant, id), reason, before, 0);
		EXPECT_TRUE(market.restock.empty());

		save["classes"][hero]["level"] = level;
		save["level"] = 1;
		save[spent_field(merchant)] = 0;
		save[rep_field(merchant)] = 0;
		ASSERT_EQ(loyalty_level(rules.account.loyalty, save, merchant), 1);
		EXPECT_EQ(price(merchant, id).buy, value);
		ASSERT_EQ(buy(merchant, id), "");
		EXPECT_EQ(gold(), 5000 - value);
		EXPECT_EQ(save["stash"][0], item(id));
		ASSERT_EQ(row.gold.size(), 1u);
		EXPECT_EQ(row.gold.front().d, -value);
		const auto resale = price(merchant, id).sell;
		EXPECT_GT(resale, 0);
		row = JournalRow{};
		ASSERT_EQ(sell(merchant, "stash:0", id), "");
		EXPECT_EQ(gold(), 5000 - value + resale);
	}
}

TEST_F(Trade, RequisitionsDoNotUnlockOtherRareOrMythicWeapons) {
	save["gold"] = 5000;
	save["level"] = 20;
	save["classes"]["sword"]["level"] = 20;
	save[spent_field("garran_flint")] = 20000;
	save[rep_field("garran_flint")] = 1000;
	const std::string before = save.dump();
	auto &seller = rules.account.vendors.at("garran_flint");
	for (const char *id : {"deepwarden_arming_sword", "belfry_longsword"}) {
		SCOPED_TRACE(id);
		EXPECT_EQ(std::count(seller.stock.begin(), seller.stock.end(), id), 0);
		refused(buy("garran_flint", id), "This merchant does not sell that.", before, 0);
		// Even an ordinary stock entry must pass the merchant's tier filter.
		seller.listed.push_back(id);
		seller.stock.push_back(id);
		refused(buy("garran_flint", id), "This merchant does not sell equipment of that tier.", before, 0);
	}
}

TEST_F(Trade, OnlyLegacySavesUseTopLevelMasteryForRequisitions) {
	save["level"] = 5;
	save["gold"] = 5000;
	save["classes"] = json{{"wizard", {{"level", 20}}}};
	const std::string before = save.dump();
	refused(buy("garran_flint", "charter_forged_sword"), "Requires sword Mastery Lv 5.", before, 0);
	save["classes"] = json::object();
	ASSERT_EQ(buy("garran_flint", "charter_forged_sword"), "");
	save.erase("classes");
	EXPECT_EQ(buy("garran_flint", "charter_forged_sword"), "");
}

// SPEC-0033 AC-3. A class mismatch takes precedence over insufficient mastery.
TEST_F(Trade, AClassBuysOnlyWhatItWields) {
	save["gold"] = 5000;
	const std::string before = save.dump();
	refused(buy("seren_vey", "charter_staff"), "Your class cannot equip this item.", before, 0);
	save["classes"]["wizard"]["level"] = 5;
	ASSERT_EQ(account::apply(rules, shared, save, AccountOp{"switch_hero", R"({"class":"wizard"})"}, row), "");
	const std::string switched = save.dump();
	refused(buy("garran_flint", "charter_forged_sword"), "Your class cannot equip this item.", switched, 0);
	EXPECT_EQ(buy("seren_vey", "charter_staff"), "");
}

// _sales: "a refused sale says why and changes nothing"; "a sale takes the chosen copy at half value, leaves the
// other copy".
TEST_F(Trade, ASaleIsRefusedInWordsOrTakesTheChosenCopy) {
	save["stash"] = json::array({nullptr, nullptr, item("foundry_blade", true), nullptr, nullptr, item("foundry_blade"),
			nullptr, item("test_ring")});
	save["kit"]["bag"] = json::array({nullptr, item("bell_relic", true)});
	save["kit"]["worn"]["weapon"] = item("arming_sword");
	save["gold"] = 10;
	const std::string before = save.dump();
	refused(sell("hob_tallow", "stash:2"), "This merchant does not deal in that.", before, 0);
	refused(sell("garran_flint", "bag:1"), "This merchant does not deal in that.", before, 0);
	refused(sell("nobody", "stash:2"), "There is no such merchant.", before, 0);
	refused(sell("garran_flint", "stash:3"), "There is nothing there to sell.", before, 0);
	refused(sell("garran_flint", "stash:9999"), "There is nothing there to sell.", before, 0);
	refused(sell("garran_flint", "stash:2", "arming_sword"), "That item is no longer there.", before, 0);
	refused(sell("garran_flint", "worn:weapon"), "Take it off before you sell it.", before, 0);
	refused(sell("hob_tallow", "stash:7"), "That has no price yet.", before, 0);
	ASSERT_EQ(sell("garran_flint", "stash:5", "foundry_blade"), "");
	EXPECT_TRUE(save["stash"][5].is_null());
	EXPECT_EQ(save["stash"][2], item("foundry_blade", true));
	EXPECT_EQ(gold(), 10 + 225);
	ASSERT_EQ(sell("hob_tallow", "bag:1"), "");
	EXPECT_EQ(save["kit"]["bag"], json::array());
	EXPECT_EQ(gold(), 485);
	ASSERT_EQ(row.gold.size(), 2u);
	EXPECT_EQ(row.gold[0].d, 225);
	EXPECT_EQ(row.gold[0].tag, "source:sale:garran_flint");
	EXPECT_EQ(row.gold[1].tag, "source:sale:hob_tallow");
	EXPECT_EQ(row.items[1].tag, "sale");
	EXPECT_TRUE(row.items[1].fir);
}

// _tiers: "a tier 3 vendor's sale of tier 1 or untiered equipment and another vendor's item are refused", "the
// Armsmaster sells and buys tier 1". Seren's sells_tiers narrowed to [3] here, as the GDScript test does.
TEST_F(Trade, TiersAndAnotherVendorsItem) {
	rules.account.vendors.at("seren_vey").sells_tiers = {3};
	save["gold"] = 5000;
	const std::string before = save.dump();
	refused(buy("seren_vey", "wayfarer_mage_head"), "This merchant does not sell equipment of that tier.", before, 0);
	refused(buy("garran_flint", "healing_potion"), "This merchant does not sell that.", before, 0);
	refused(buy("garran_flint", "wizard_staff"), "This merchant does not sell that.", before, 0);
	refused(buy("seren_vey", "arming_sword"), "This merchant does not sell that.", before, 0);
	refused(buy("mara_thorn", "healing_potion"), "This merchant does not sell that.", before, 0);
	save["stash"] = json::array({nullptr, nullptr, nullptr, nullptr, item("arming_sword")});
	ASSERT_EQ(sell("garran_flint", "stash:4", "arming_sword"), "");
	EXPECT_EQ(gold(), 5000 + 50);
}

// #1353: a stack sells whole, its price a piece times its count.
TEST_F(Trade, AStackSellsWhole) {
	save["kit"]["bag"] = json::array({json{{"id", "healing_potion"}, {"fir", true}, {"count", 3}}});
	const int64_t start = gold();
	ASSERT_EQ(sell("hob_tallow", "bag:0"), "");
	EXPECT_EQ(gold(), start + 3 * price("hob_tallow", "healing_potion").sell);
	EXPECT_EQ(row.items[0].n, 3);
}

// Buying then selling the same item loses exactly value - sell.
TEST_F(Trade, BuyingThenSellingLosesTheSpread) {
	save["gold"] = 1000;
	ASSERT_EQ(buy("garran_flint", "arming_sword"), "");
	ASSERT_EQ(sell("garran_flint", "stash:0", "arming_sword"), "");
	const Quote q = price("garran_flint", "arming_sword");
	EXPECT_EQ(gold(), 1000 - (q.buy - q.sell));
}

// 500 random buys and sells: the gold is the starting gold plus the rows' gold deltas, and every row's gold is tagged
// source: or sink:.
TEST_F(Trade, FiveHundredTradesKeepTheGoldInStepWithTheRows) {
	save["gold"] = 20000;
	const int64_t start = gold();
	std::mt19937 rng(1891);
	std::vector<std::pair<std::string, std::string>> wares;
	for (const auto &[id, v] : rules.account.vendors) {
		for (const std::string &ware : v.stock) {
			wares.emplace_back(id, ware);
		}
	}
	ASSERT_FALSE(wares.empty());
	int64_t sum = 0;
	int done = 0;
	for (int i = 0; i < 500; ++i) {
		JournalRow one;
		std::string refusal;
		if (rng() % 2 == 0) {
			const auto &[v, id] = wares[rng() % wares.size()];
			refusal = account::apply(rules, shared, save, AccountOp{"buy", json{{"vendor", v}, {"id", id}}.dump()},
					one);
		} else {
			const auto &[v, id] = wares[rng() % wares.size()];
			const std::string from = "stash:" + std::to_string(rng() % 12);
			refusal = account::apply(rules, shared, save,
					AccountOp{"sell", json{{"vendor", v}, {"from", from}}.dump()}, one);
		}
		for (const JournalGold &g : one.gold) {
			sum += g.d;
			EXPECT_TRUE(g.tag.starts_with("source:") || g.tag.starts_with("sink:")) << g.tag;
		}
		done += refusal.empty() ? 1 : 0;
	}
	EXPECT_GT(done, 100);
	EXPECT_EQ(gold(), start + sum);
}

} // namespace
} // namespace net
