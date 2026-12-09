// The stash's account ops (#1890, net/account.h): put, quick, sort and free_kit, case for case with game/tests/
// stack_test.gd's _put_rule and stash_test.gd's _slot_groups, _sort_buttons and _free_kit (each test names its
// GDScript check), the same saves and refusal words; a property case of 2,000 seeded random ops on a full save that
// never changes any item id's total count but by free_kit's weapon. The save is a new swordmaster's from the real
// store (poses/save.json), its stash and kit set by hand.
#include "net/account.h"
#include "net/saves.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <map>
#include <nlohmann/json.hpp>
#include <random>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr const char *kPotion = "healing_potion";

json item(const char *id, bool fir = false, int count = 1) {
	json out{{"id", id}, {"fir", fir}};
	if (count > 1) {
		out["count"] = count;
	}
	return out;
}

struct Stash : ::testing::Test {
	void SetUp() override {
		const fs::path dir = fs::temp_directory_path() / ("combat_account_stash_test_" + std::to_string(getpid()));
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
	std::string op(const std::string &name, const json &args) {
		return account::apply(rules, shared, save, AccountOp{name, args.dump()}, row);
	}
	std::string put(const std::string &from, const std::string &to, int count) {
		return op("put", json{{"from", from}, {"to", to}, {"count", count}});
	}
	std::string quick(const std::string &loc) { return op("quick", json{{"loc", loc}}); }
	json &list(const std::string &kind) { return kind == "stash" ? save["stash"] : save["kit"]["bag"]; }
	json at(const std::string &where) {
		const size_t colon = where.find(':');
		const std::string kind = where.substr(0, colon);
		const std::string which = where.substr(colon + 1);
		if (kind == "worn") {
			return save["kit"]["worn"][which];
		}
		const json &l = list(kind);
		const size_t i = std::stoul(which);
		return i < l.size() ? l[i] : json();
	}
	void place(const std::string &where, const json &it) {
		const size_t colon = where.find(':');
		const std::string kind = where.substr(0, colon);
		const std::string which = where.substr(colon + 1);
		if (kind == "worn") {
			save["kit"]["worn"][which] = it;
			return;
		}
		json &l = list(kind);
		while (l.size() <= std::stoul(which)) {
			l.push_back(nullptr);
		}
		l[std::stoul(which)] = it;
	}
	int count(const std::string &where) {
		const json e = at(where);
		return e.is_null() ? 0 : e.value("count", 1);
	}
	int stack() const { return rules.fields[rules.kit].stack_of.at(kPotion); }

	SaveRules rules;
	json save;
	JournalRow row;
	AccountShared shared;
};

// stack_test _put_rule: "a split of 2 off 3 leaves 1", "taking one off 2 leaves 1", "dropping 3 on 4 merges what fits
// under the stack and the rest stays", "a found potion does not merge with a bought one", "another item does not
// merge", "a worn slot holds one".
TEST_F(Stash, PutSplitsMergesAndRefusesAsOffline) {
	place("stash:0", item(kPotion, false, 3));
	ASSERT_EQ(put("stash:0", "stash:1", 2), "");
	EXPECT_EQ(count("stash:0"), 1);
	EXPECT_EQ(count("stash:1"), 2);
	EXPECT_EQ(put("stash:1", "bag:0", 1), "Only a valuable or a key goes in the safe slot."); // #1999
	ASSERT_EQ(put("stash:1", "bag:1", 1), "");
	EXPECT_EQ(count("stash:1"), 1);
	EXPECT_EQ(count("bag:1"), 1);
	place("stash:2", item(kPotion, false, 4));
	place("stash:3", item(kPotion, false, 3));
	ASSERT_EQ(op("move", json{{"from", "stash:3"}, {"to", "stash:2"}}), "");
	EXPECT_EQ(count("stash:2"), stack());
	EXPECT_EQ(count("stash:3"), 7 - stack());
	place("stash:4", item(kPotion, true));
	EXPECT_EQ(put("stash:4", "stash:3", 0), "Those do not stack.");
	place("stash:5", item("arming_sword"));
	EXPECT_EQ(put("stash:5", "stash:3", 1), "Those do not stack.");
	EXPECT_EQ(put("stash:2", "worn:utility", 0), "A worn slot holds one: split the stack first.");
	EXPECT_TRUE(at("worn:utility").is_null());
	EXPECT_EQ(put("stash:0", "stash:9", 2), "There are not that many.");
	place("stash:6", item(kPotion, false, stack()));
	EXPECT_EQ(put("stash:3", "stash:6", 0), "That stack is full.");
}

// stash_test _slot_groups: "two fill both ring slots and a third swaps"; "quick_move wears a second weapon in the
// second set, a potion in a utility slot, bags a valuable"; "quick_move sends a worn item back to the stash".
TEST_F(Stash, QuickMoveFindsTheSlotItIsWornIn) {
	for (int i = 0; i < 3; ++i) {
		place("stash:" + std::to_string(i), item("test_ring"));
	}
	place("stash:3", item("arming_sword"));
	place("stash:4", item("foundry_blade"));
	place("stash:5", item(kPotion));
	place("stash:6", item("bell_relic", true));
	EXPECT_EQ(quick("stash:0"), "");
	EXPECT_EQ(quick("stash:1"), "");
	EXPECT_EQ(quick("stash:2"), "");
	EXPECT_FALSE(at("worn:ring").is_null());
	EXPECT_FALSE(at("worn:ring_2").is_null());
	EXPECT_FALSE(at("stash:2").is_null());
	for (const char *loc : {"stash:3", "stash:4", "stash:5", "stash:6"}) {
		EXPECT_EQ(quick(loc), "") << loc;
	}
	EXPECT_EQ(at("worn:weapon")["id"], "foundry_blade") << "#2263: one weapon slot, so the second weapon swaps in";
	EXPECT_EQ(at("stash:4")["id"], "arming_sword");
	EXPECT_EQ(at("worn:utility")["id"], kPotion);
	EXPECT_EQ(at("bag:1"), item("bell_relic", true)); // #1999: a quick move goes past the safe slot
	ASSERT_EQ(quick("worn:weapon"), "");
	EXPECT_TRUE(at("worn:weapon").is_null());
	EXPECT_EQ(quick("stash:30"), "There is nothing there to move.");
}

// Stash.quick_move's refusals: a stash item with no free bag slot, a kit item with no free stash slot.
TEST_F(Stash, QuickMoveSaysWhenThereIsNoRoom) {
	for (uint32_t i = 0; i < rules.fields[rules.kit].capacity; ++i) {
		save["kit"]["bag"].push_back(item("bell_relic"));
	}
	place("stash:0", item("bell_relic"));
	EXPECT_EQ(quick("stash:0"), "Your bag is full.");
	for (uint32_t i = 1; i < rules.fields[*rules.stash].capacity; ++i) {
		place("stash:" + std::to_string(i), item("bell_relic"));
	}
	EXPECT_EQ(quick("bag:0"), "Your inventory is full.");
}

// stash_test _sort_buttons: "sorts weapons T5 to T1, armour, then stacks", "keeps empty slots" (packed to the front),
// "sorting stash leaves bag alone".
TEST_F(Stash, SortPacksByKindTierAndId) {
	const std::vector<json> entries = {item(kPotion, true, 3), item("ringmail_coif"), item("belfry_longsword", true),
			item("deepwarden_longsword", true), item("foundry_blade", true), item("charter_forged_sword", true),
			item("arming_sword", true)};
	for (size_t i = 0; i < entries.size(); ++i) {
		place("stash:" + std::to_string(20 - i), entries[i]);
		place("bag:" + std::to_string(20 - i), entries[i]);
	}
	const json bag = save["kit"]["bag"];
	ASSERT_EQ(op("sort", json{{"container", "stash"}}), "");
	json expected = json::array();
	for (size_t i = 2; i < entries.size(); ++i) {
		expected.push_back(entries[i]);
	}
	expected.push_back(entries[1]);
	expected.push_back(entries[0]);
	EXPECT_EQ(save["stash"], expected);
	EXPECT_EQ(save["kit"]["bag"], bag);
	ASSERT_EQ(op("sort", json{{"container", "bag"}}), "");
	expected.insert(expected.begin(), json()); // #1999: the bag's sort leaves bag 0, the safe slot, and packs from 1
	EXPECT_EQ(save["kit"]["bag"], expected);
	EXPECT_TRUE(row.items.empty());
	EXPECT_EQ(op("sort", json{{"container", "worn"}}), account::kBadArgs);
}

// stash_test _free_kit: "fills an empty weapon slot with a charter_sword and refuses a second", "the free kit is
// unlimited: another sword once the first is put away"; another class gets its own starter.
TEST_F(Stash, TheFreeKitIsTheClassStarterAsOftenAsAsked) {
	ASSERT_EQ(op("free_kit", json::object()), "");
	EXPECT_EQ(at("worn:weapon"), item("charter_sword"));
	EXPECT_EQ(op("free_kit", json::object()), "You are already carrying a weapon.");
	ASSERT_EQ(op("move", json{{"from", "worn:weapon"}, {"to", "stash:0"}}), "");
	ASSERT_EQ(op("free_kit", json::object()), "");
	EXPECT_EQ(at("stash:0")["id"], "charter_sword");
	ASSERT_FALSE(row.items.empty());
	EXPECT_EQ(row.items.back().tag, "source:free_kit");
	EXPECT_EQ(row.items.back().d, 1);
	save["class"] = "wizard";
	save["kit"]["worn"]["weapon"] = nullptr;
	ASSERT_EQ(op("free_kit", json::object()), "");
	EXPECT_EQ(at("worn:weapon")["id"], "wizard_staff");
}

// 2,000 seeded random ops on a full save: no item id's total count changes, but free_kit's weapon.
TEST_F(Stash, RandomOpsNeverChangeAnItemsCount) {
	const std::vector<json> wares = {item(kPotion, false, 3), item(kPotion, true, 2), item(kPotion), item("arming_sword"),
			item("foundry_blade", true), item("test_ring"), item("ringmail_coif"), item("bell_relic", true),
			item("test_cloak")};
	std::mt19937 rng(1890);
	for (int i = 0; i < 40; ++i) {
		place("stash:" + std::to_string(i), wares[rng() % wares.size()]);
		place("bag:" + std::to_string(i % 20), wares[rng() % wares.size()]);
	}
	const auto totals = [this] {
		std::map<std::string, int> out;
		const auto add = [&out](const json &e) {
			if (!e.is_null()) {
				out[e["id"].get<std::string>()] += e.value("count", 1);
			}
		};
		for (const json &e : save["stash"]) {
			add(e);
		}
		for (const json &e : save["kit"]["bag"]) {
			add(e);
		}
		for (const auto &[slot, e] : save["kit"]["worn"].items()) {
			add(e);
		}
		return out;
	};
	const std::map<std::string, int> before = totals();
	const auto loc = [&rng, this] {
		switch (rng() % 3) {
			case 0:
				return "stash:" + std::to_string(rng() % 50);
			case 1:
				return "bag:" + std::to_string(rng() % 25);
			default:
				return "worn:" + rules.fields[rules.kit].worn[rng() % rules.fields[rules.kit].worn.size()];
		}
	};
	int free_weapons = 0;
	int done = 0;
	for (int i = 0; i < 2000; ++i) {
		std::string refusal;
		switch (rng() % 6) {
			case 0:
				refusal = op("move", json{{"from", loc()}, {"to", loc()}});
				break;
			case 1:
				refusal = put(loc(), loc(), static_cast<int>(rng() % 4));
				break;
			case 2:
				refusal = quick(loc());
				break;
			case 3:
				refusal = op("sort", json{{"container", rng() % 2 == 0 ? "stash" : "bag"}});
				break;
			case 4:
				refusal = op("free_kit", json::object());
				free_weapons += refusal.empty() ? 1 : 0;
				break;
			default:
				refusal = put(loc(), loc(), 1);
				break;
		}
		done += refusal.empty() ? 1 : 0;
	}
	std::map<std::string, int> after = totals();
	after["charter_sword"] -= free_weapons;
	if (after["charter_sword"] == 0 && before.count("charter_sword") == 0) {
		after.erase("charter_sword");
	}
	EXPECT_GT(done, 200);
	EXPECT_EQ(after, before);
}

} // namespace
} // namespace net
