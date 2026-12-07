// A loot table's draws (#1854, items.cpp): one item a draw, in order, picked evenly from that draw's list, so a cache
// can promise what it holds (the Beehive's chest_rich and chest_vault, poses/items.json), and the refusals.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// A raid level with `count` chests of `table` in a row from (2, 0) east, 0.5 m apart.
json draws_level(const char *table, int count) {
	json chests = json::array();
	for (int i = 0; i < count; ++i) {
		chests.push_back(json{{"x", 2 + 0.5 * i}, {"z", 0}, {"table", table}});
	}
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -20}}, json{{"x", 20}, {"z", 0}}, json{{"x", -20}, {"z", 0}}})},
							{"chests", chests}}},
	};
}

World draws_world(const char *table, int count, uint32_t seed) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(draws_level(table, count).dump(), err)) << err;
	w.set_seed(seed);
	EXPECT_GE(w.spawn("player", -1, Loadout{}), 0) << w.last_error();
	steps(w, 1);
	return w;
}

} // namespace

TEST(LootDraws, EveryVaultHoldsAT3PieceAValuableOf250AndAPotion) {
	constexpr int kVaults = 16;
	const World w = draws_world("chest_vault", kVaults, 36);
	const ItemsDef &items = w.raid_data().items;
	int seen_relic = 0;
	for (int c = 0; c < kVaults; ++c) {
		SCOPED_TRACE(c);
		const ContainerState &chest = w.raid_state().chests[c];
		ASSERT_GE(chest.items[0].def, 0);
		ASSERT_GE(chest.items[1].def, 0);
		ASSERT_GE(chest.items[2].def, 0);
		const ItemDef &piece = items.items[chest.items[0].def];
		EXPECT_TRUE(piece.kind == ITEM_WEAPON || piece.kind == ITEM_ARMOUR) << piece.id;
		EXPECT_EQ(piece.rarity, RARITY_RARE) << piece.id;
		const ItemDef &valuable = items.items[chest.items[1].def];
		EXPECT_EQ(valuable.kind, ITEM_VALUABLE) << valuable.id;
		EXPECT_GE(valuable.value, 250) << valuable.id;
		seen_relic += valuable.id == "bell_relic" ? 1 : 0;
		EXPECT_EQ(items.items[chest.items[2].def].id, "healing_potion");
		for (int s = 3; s < kMaxContainerSlots; ++s) {
			EXPECT_LT(chest.items[s].def, 0) << "slot " << s;
		}
	}
	EXPECT_GT(seen_relic, 0) << "both valuables come up over 16 vaults";
	EXPECT_LT(seen_relic, kVaults);
}

TEST(LootDraws, EveryRichCacheHoldsARareFirst) {
	constexpr int kCaches = 16;
	const World w = draws_world("chest_rich", kCaches, 7);
	const ItemsDef &items = w.raid_data().items;
	for (int c = 0; c < kCaches; ++c) {
		const ContainerState &chest = w.raid_state().chests[c];
		ASSERT_GE(chest.items[0].def, 0) << c;
		ASSERT_GE(chest.items[1].def, 0) << c;
		EXPECT_EQ(items.items[chest.items[0].def].rarity, RARITY_RARE) << c;
		EXPECT_LT(chest.items[2].def, 0) << c;
	}
}

TEST(LootDraws, TheSeedRollsTheDraws) {
	const World a = draws_world("chest_vault", 8, 3);
	const World b = draws_world("chest_vault", 8, 3);
	const World other = draws_world("chest_vault", 8, 4);
	EXPECT_EQ(memcmp(&a.raid_state(), &b.raid_state(), sizeof(RaidState)), 0);
	EXPECT_NE(memcmp(&a.raid_state(), &other.raid_state(), sizeof(RaidState)), 0);
}

TEST(LootDraws, BadDrawsAreRefused) {
	const ItemsDef items = draws_world("chest_vault", 1, 0).raid_data().items;
	const char *bad[] = {
			"[]",                              // no draw
			"[[]]",                            // an empty draw
			R"([["no_such_item"]])",           // an unknown item
			R"([["healing_potion", 3]])",      // not an id
			R"(["healing_potion"])",           // a draw is a list
			R"([["bell_sigil_pool"]])",         // a key is in no table (#1217)
			R"([[], ["healing_potion"]])",     // an empty first draw
	};
	for (const char *text : bad) {
		LootTableDef t;
		std::string err;
		EXPECT_FALSE(parse_loot_draws(text, items, t, err)) << text;
		EXPECT_FALSE(err.empty()) << text;
	}
	json too_many = json::array();
	for (int i = 0; i <= kMaxContainerSlots; ++i) {
		too_many.push_back(json::array({"healing_potion"}));
	}
	LootTableDef t;
	std::string err;
	EXPECT_FALSE(parse_loot_draws(too_many.dump(), items, t, err)) << "more draws than a chest's slots";
	ASSERT_TRUE(parse_loot_draws(R"([["healing_potion"], ["bell_relic", "bell_relic", "gilded_seal"]])", items, t, err))
			<< err;
	EXPECT_EQ(t.rolls, 2);
	EXPECT_EQ(t.draws[1].size(), 3u) << "an id listed twice stays twice";
}

TEST(LootDraws, ATableWithDrawsTakesNothingElse) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	for (const char *key : {R"("rolls": 2)", R"("weights": {"common": 1, "rare": 1})", R"("exclude": [])",
				 R"("every_item": true)"}) {
		const std::string over = std::string(R"({"items": {"tables": {"chest_vault": {)") + key + "}}}}";
		EXPECT_FALSE(w.load_raid_overrides(over, err)) << over;
	}
}

SCRIPT_CHECK(LootDraws, TheVaultScriptReplays, "raid_vault.json") {
	const World &w = r.w;
	int takes = 0;
	while (r.step()) {
		for (const Event &e : r.last) {
			takes += e.type == EV_ITEM && e.value == RAID_TAKE ? 1 : 0;
		}
	}
	EXPECT_EQ(takes, 3) << "the T3 piece, the valuable and the potion";
	const ItemsDef &items = w.raid_data().items;
	const RaidPlayerState &p = w.raid_state().players[0];
	ASSERT_GE(p.bag[1].def, 0);
	ASSERT_GE(p.bag[2].def, 0);
	ASSERT_GE(p.bag[3].def, 0);
	EXPECT_EQ(items.items[p.bag[1].def].rarity, RARITY_RARE);
	EXPECT_EQ(items.items[p.bag[2].def].kind, ITEM_VALUABLE);
	EXPECT_EQ(items.items[p.bag[3].def].id, "healing_potion");
}
