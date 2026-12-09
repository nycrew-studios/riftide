// Account requests' rules (#1889, net/account.h): the move op over a save, case for case with game/tests/
// stash_test.gd's _move and the moves of its _slot_groups (each test names its GDScript check), the same saves and the
// same refusal words; a refused request leaves the save byte-identical and the row untouched; an unknown op and
// arguments that are not {from, to} are refused. The save is a new one from the real store (poses/save.json, a
// swordmaster), with its stash and kit set by hand.
#include "net/account.h"
#include "net/saves.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

// stash_test.gd's items.
constexpr const char *kSword = "arming_sword";
constexpr const char *kBlade = "foundry_blade";
constexpr const char *kCap = "ringmail_coif";
constexpr const char *kJack = "ringmail_shirt";

json item(const char *id, bool fir = false) { return json{{"id", id}, {"fir", fir}}; }

struct Account : ::testing::Test {
	void SetUp() override {
		const fs::path dir = fs::temp_directory_path() / ("combat_account_test_" + std::to_string(getpid()));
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
	// The move's refusal; "" when done.
	std::string move(const std::string &from, const std::string &to) {
		return account::apply(rules, shared, save, AccountOp{"move", json{{"from", from}, {"to", to}}.dump()},
				row);
	}
	json at(const std::string &where) const {
		const size_t colon = where.find(':');
		const std::string kind = where.substr(0, colon);
		const std::string which = where.substr(colon + 1);
		if (kind == "worn") {
			return save["kit"]["worn"][which];
		}
		const json &list = kind == "stash" ? save["stash"] : save["kit"]["bag"];
		const size_t i = std::stoul(which);
		return i < list.size() ? list[i] : json();
	}
	void put(const std::string &where, const json &it) {
		const size_t colon = where.find(':');
		const std::string kind = where.substr(0, colon);
		const std::string which = where.substr(colon + 1);
		if (kind == "worn") {
			save["kit"]["worn"][which] = it;
			return;
		}
		json &list = kind == "stash" ? save["stash"] : save["kit"]["bag"];
		while (list.size() <= std::stoul(which)) {
			list.push_back(nullptr);
		}
		list[std::stoul(which)] = it;
	}
	// A refusal that changes nothing: the save's bytes and the row as they were.
	void refused(const std::string &from, const std::string &to, const std::string &words) {
		const std::string before = save.dump();
		const size_t rows = row.items.size();
		EXPECT_EQ(move(from, to), words) << from << " -> " << to;
		EXPECT_EQ(save.dump(), before) << from << " -> " << to;
		EXPECT_EQ(row.items.size(), rows) << from << " -> " << to;
	}

	SaveRules rules;
	json save;
	JournalRow row;
	AccountShared shared;
};

// "stash: move swaps two stash slots and each item keeps its mark"; the row holds each item out and in.
TEST_F(Account, AMoveSwapsTwoStashSlotsAndEachKeepsItsMark) {
	put("stash:0", item(kSword));
	put("stash:1", item(kBlade, true));
	ASSERT_EQ(move("stash:0", "stash:1"), "");
	EXPECT_EQ(at("stash:0"), item(kBlade, true));
	EXPECT_EQ(at("stash:1"), item(kSword));
	ASSERT_EQ(row.items.size(), 4u);
	EXPECT_EQ(row.items[0].id, kSword);
	EXPECT_EQ(row.items[0].d, -1);
	EXPECT_EQ(row.items[1].d, 1);
	EXPECT_EQ(row.items[2].id, kBlade);
	EXPECT_TRUE(row.items[2].fir);
	for (const JournalItem &i : row.items) {
		EXPECT_EQ(i.tag, "move");
		EXPECT_EQ(i.n, 1);
	}
}

// "stash: move to an empty bag slot leaves the stash slot empty"; the list keeps no trailing empty slot.
TEST_F(Account, AMoveToAnEmptyBagSlotEmptiesTheStashSlot) {
	put("stash:0", item(kBlade, true));
	ASSERT_EQ(move("stash:0", "bag:4"), "");
	EXPECT_TRUE(at("stash:0").is_null());
	EXPECT_EQ(at("bag:4"), item(kBlade, true));
	EXPECT_EQ(save["stash"], json::array());
	EXPECT_EQ(save["kit"]["bag"].size(), 5u);
}

// "stash: move refuses a body armour into the head slot and changes nothing".
TEST_F(Account, BodyArmourIntoTheHeadSlotIsRefused) {
	put("stash:2", item(kJack));
	refused("stash:2", "worn:head", "That does not go in the head slot.");
}

// "stash: a blade goes to the weapon slot; a cap does not swap into it".
TEST_F(Account, ABladeIsWornAndACapDoesNotSwapIntoTheWeaponSlot) {
	put("bag:4", item(kBlade));
	put("stash:3", item(kCap));
	ASSERT_EQ(move("bag:4", "worn:weapon"), "");
	EXPECT_EQ(at("worn:weapon"), item(kBlade));
	refused("stash:3", "worn:weapon", "That does not go in the weapon slot.");
}

// "stash: swapping a worn blade with a jack in the stash is refused: the jack is not a weapon".
TEST_F(Account, AWornBladeDoesNotSwapWithAJack) {
	put("worn:weapon", item(kBlade));
	put("stash:2", item(kJack));
	refused("worn:weapon", "stash:2", "The item there does not go in the weapon slot.");
}

// "stash: move refuses a slot that does not exist and an empty source; a move onto itself does nothing".
TEST_F(Account, NoSuchSlotNothingThereAndAMoveOntoItself) {
	put("stash:2", item(kJack));
	refused("stash:240", "stash:0", "There is no such slot.");
	refused("stash:0", "nowhere:1", "There is no such slot.");
	refused("bag:50", "stash:0", "There is no such slot.");
	refused("worn:tail", "stash:0", "There is no such slot.");
	refused("stash:-1", "stash:0", "There is no such slot.");
	refused("stash:30", "stash:31", "There is nothing there to move.");
	refused("stash:2", "stash:2", "");
}

// _slot_groups: "a ring is refused by the necklace slot"; a cloak goes on the back; a blade does not go in the
// secondary slot. The sim's groups: a ring fits either ring slot.
TEST_F(Account, SlotGroupsAsTheSimHasThem) {
	put("stash:0", item("test_ring"));
	put("stash:1", item("test_ring"));
	put("stash:7", item("test_cloak"));
	put("worn:weapon", item(kBlade));
	refused("stash:0", "worn:necklace", "That does not go in the necklace slot.");
	EXPECT_EQ(move("stash:0", "worn:ring"), "");
	EXPECT_EQ(move("stash:1", "worn:ring_2"), "");
	EXPECT_EQ(move("stash:7", "worn:back"), "");
	EXPECT_EQ(at("worn:back"), item("test_cloak"));
	refused("worn:weapon", "worn:shield", "That does not go in the shield slot.");
}

// Stash._refusal: a worn slot holds one, and only what the save's class wields.
TEST_F(Account, AWornSlotHoldsOneAndOnlyWhatTheClassWields) {
	put("stash:0", json{{"id", "healing_potion"}, {"fir", false}, {"count", 3}});
	refused("stash:0", "worn:utility", "A worn slot holds one: split the stack first.");
	put("stash:1", item("wizard_staff"));
	refused("stash:1", "worn:weapon", "A Swordmaster cannot wield the " + rules.account.item_names.at("wizard_staff") + ".");
	save["class"] = "wizard";
	EXPECT_EQ(move("stash:1", "worn:weapon"), "");
}

TEST_F(Account, AnUnknownOpAndBadArgumentsAreRefused) {
	put("stash:0", item(kSword));
	const std::string before = save.dump();
	EXPECT_EQ(account::apply(rules, shared, save, AccountOp{"melt", R"({"from": "stash:0"})"}, row),
			account::kUnknownOp);
	for (const char *args : {"", "[]", R"({"from": "stash:0"})", R"({"from": "stash:0", "to": 3})",
				 R"({"from": "stash:0", "to": "stash:1", "n": 1})"}) {
		const std::string refusal = account::apply(rules, shared, save, AccountOp{"move", args}, row);
		EXPECT_EQ(refusal, account::kBadArgs) << args;
	}
	EXPECT_EQ(save.dump(), before);
	EXPECT_TRUE(row.items.empty());
}

} // namespace
} // namespace net
