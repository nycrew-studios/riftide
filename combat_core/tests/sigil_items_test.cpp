// The key item kind (#1217, items.cpp): the three Bell sigils are keys. One per player (a take is refused while the
// taker carries one), never worn, never in a chest's roll, the test chest or a monster's drops, and gone from the
// home record at extraction (raid_result).
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

#include <cstring>
#include <iterator>

using namespace combat;
using namespace combat::test;

namespace {

// game/tests/levels/raid_loot.json with one player per loadout (actor ids 0, 1, ...), tick 1 run (the chests fill).
World sigil_world(const std::vector<Loadout> &players, uint32_t seed = 0) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/raid_loot.json"), err)) << err;
	w.set_seed(seed);
	for (const Loadout &l : players) {
		EXPECT_GE(w.spawn("player", -1, l), 0) << w.last_error();
	}
	steps(w, 1);
	return w;
}

int def_of(const World &w, const char *id) {
	return w.raid_data().items.find(id);
}

std::vector<Event> act(World &w, int actor, int op, int place, int index) {
	RaidAction a;
	a.op = op;
	a.place = place;
	a.index = index;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
	return steps(w, 1);
}

const char *const kSigils[] = {"bell_sigil_castle", "bell_sigil_north", "bell_sigil_pool"};

} // namespace

TEST(ItemsTest, SigilOnePerPlayer) {
	const World probe = sigil_world({Loadout{}});
	const int castle = def_of(probe, "bell_sigil_castle");
	const int north = def_of(probe, "bell_sigil_north");
	ASSERT_GE(castle, 0);
	ASSERT_GE(north, 0);
	for (const char *id : kSigils) {
		const ItemDef &d = probe.raid_data().items.items[def_of(probe, id)];
		EXPECT_EQ(d.kind, ITEM_KEY) << id;
		EXPECT_EQ(d.slot, WORN_NONE) << id;
		EXPECT_EQ(d.rarity, RARITY_RARE) << id;
		EXPECT_EQ(d.value, 0) << id;
	}

	// Player 0 carries the castle sigil; player 1 drops the north sigil between them.
	Loadout a;
	a.bag[0] = castle;
	Loadout b;
	b.bag[0] = north;
	World w = sigil_world({a, b});
	const RaidPlayerState &p0 = w.raid_state().players[0];
	const RaidPlayerState &p1 = w.raid_state().players[1];
	ASSERT_NE(first(act(w, D, RAID_DROP, PLACE_BAG, 0), EV_ITEM, D), nullptr);
	ASSERT_EQ(w.raid_state().piles[0].items[0].def, north);

	const RaidState before = w.raid_snapshot();
	const std::vector<Event> refused = act(w, P, RAID_TAKE, PLACE_PILE, 0);
	const Event *r = first(refused, EV_ITEM_REFUSED, P);
	ASSERT_NE(r, nullptr);
	EXPECT_EQ(r->detail, REFUSE_ONE_SIGIL) << item_refusal_name(r->detail);
	EXPECT_EQ(r->value, RAID_TAKE);
	EXPECT_EQ(r->value2, north);
	EXPECT_EQ(first(refused, EV_ITEM, P), nullptr);
	EXPECT_EQ(memcmp(&w.raid_state(), &before, sizeof(RaidState)), 0) << "a refusal changes nothing";

	// Empty-handed, player 1 takes its own sigil back; then player 0, once it drops its own, may take one too.
	ASSERT_NE(first(act(w, D, RAID_TAKE, PLACE_PILE, 0), EV_ITEM, D), nullptr);
	EXPECT_EQ(p1.bag[1].def, north); // #1999: a take goes past the safe slot
	ASSERT_NE(first(act(w, P, RAID_DROP, PLACE_BAG, 0), EV_ITEM, P), nullptr);
	ASSERT_NE(first(act(w, P, RAID_TAKE, PLACE_PILE, 0), EV_ITEM, P), nullptr);
	EXPECT_EQ(p0.bag[1].def, castle);

	// A key is never worn.
	const Event *eq = first(act(w, P, RAID_EQUIP, PLACE_BAG, 1), EV_ITEM_REFUSED, P);
	ASSERT_NE(eq, nullptr);
	EXPECT_EQ(eq->detail, REFUSE_WRONG_SLOT);
	EXPECT_EQ(p0.bag[1].def, castle);
}

// The script: drop, refused, drop, take, refused, equip refused (raid_sigil_take.json's notes).
SCRIPT_CHECK(ItemsTest, SigilOnePerPlayerScript, "raid_sigil_take.json") {
	const World &sw = r.w;
	const int castle = def_of(sw, "bell_sigil_castle");
	const int north = def_of(sw, "bell_sigil_north");
	std::vector<Event> items;
	while (r.step()) {
		for (const Event &e : r.last) {
			if (e.type == EV_ITEM || e.type == EV_ITEM_REFUSED) {
				items.push_back(e);
			}
		}
	}
	struct Want {
		uint64_t tick;
		int type;
		int op;
		int def;
		int detail;
	};
	const Want want[] = {
			{2, EV_ITEM, RAID_DROP, north, raid_item_detail(PLACE_BAG, 1, PLACE_PILE, 0)},
			{4, EV_ITEM_REFUSED, RAID_TAKE, north, REFUSE_ONE_SIGIL},
			{6, EV_ITEM, RAID_DROP, castle, raid_item_detail(PLACE_BAG, 0, PLACE_PILE, 0)},
			{8, EV_ITEM, RAID_TAKE, north, raid_item_detail(PLACE_PILE, 0, PLACE_BAG, 1)},
			{10, EV_ITEM_REFUSED, RAID_TAKE, castle, REFUSE_ONE_SIGIL},
			{12, EV_ITEM_REFUSED, RAID_EQUIP, north, REFUSE_WRONG_SLOT},
	};
	ASSERT_EQ(items.size(), std::size(want));
	for (size_t i = 0; i < std::size(want); ++i) {
		SCOPED_TRACE(i);
		EXPECT_EQ(items[i].tick, want[i].tick);
		EXPECT_EQ(items[i].type, want[i].type);
		EXPECT_EQ(items[i].value, want[i].op);
		EXPECT_EQ(items[i].value2, want[i].def);
		EXPECT_EQ(items[i].detail, want[i].detail);
	}
	EXPECT_EQ(sw.raid_state().players[0].bag[1].def, north);
	EXPECT_EQ(sw.raid_state().players[0].bag[1].flags, 0) << "it brought the sigil in: no mark";
	EXPECT_EQ(sw.raid_state().piles[0].items[1].def, castle);
}

TEST(ItemsTest, KeysNeverRolled) {
	const World probe = sigil_world({Loadout{}});
	const ItemsDef &items = probe.raid_data().items;
	const auto is_key = [&](int d) { return d >= 0 && items.items[d].kind == ITEM_KEY; };
	for (const LootTableDef &t : items.tables) {
		for (const char *id : kSigils) {
			EXPECT_FALSE(t.eligible(items.items, def_of(probe, id))) << t.name << " " << id;
		}
	}
	// The test chest (all_items) keeps its 13 items: the sigils come after them in file order and are left out.
	EXPECT_EQ(items.tables[items.find_table("all_items")].eligible_count(items.items), 13);
	for (const ItemRef &r : probe.raid_state().chests[0].items) {
		EXPECT_FALSE(is_key(r.def));
	}
	// chest_common over 16 seeds: never a key.
	for (uint32_t seed = 0; seed < 16; ++seed) {
		const World w = sigil_world({Loadout{}}, seed);
		for (const ItemRef &r : w.raid_state().chests[1].items) {
			EXPECT_FALSE(is_key(r.def)) << "seed " << seed;
		}
	}
	// No drop table lists a key, and items.json with one in a drop line is refused.
	for (const DropTableDef &t : probe.drops_data().tables) {
		for (const DropLineDef &line : t.lines) {
			for (int d : line.items) {
				EXPECT_FALSE(is_key(d)) << t.name;
			}
		}
	}
	json data = json::parse(read_text(repo_dir::poses() + "/items.json"));
	data["drops"]["tables"]["grunt"]["lines"][0]["items"].push_back("bell_sigil_pool");
	World bad;
	std::string err;
	ASSERT_TRUE(load_real_poses(bad, err)) << err;
	EXPECT_FALSE(bad.load_items(data.dump(), err));
	EXPECT_NE(err.find("a key never drops"), std::string::npos) << err;
}

TEST(ItemsTest, KeysStrippedFromResult) {
	const World probe = sigil_world({Loadout{}});
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_of(probe, "arming_sword");
	lo.bag[0] = def_of(probe, "bell_sigil_pool");
	lo.bag[1] = def_of(probe, "healing_potion");
	World w = sigil_world({lo});
	RaidState extracted = w.raid_snapshot();
	extracted.players[0].outcome = RAID_EXTRACTED;
	w.raid_restore(extracted);
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(0, home));
	EXPECT_EQ(home[WORN_WEAPON].def, lo.worn[WORN_WEAPON]);
	EXPECT_EQ(home[kWornSlots + 0].def, -1) << "the sigil vanishes at extraction";
	EXPECT_EQ(home[kWornSlots + 1].def, lo.bag[1]);
	EXPECT_EQ(w.raid_state().players[0].bag[0].def, lo.bag[0]) << "raid_result reads; the raid state keeps it";
}
