// Monster drops (#928, monster_drops.cpp): a dead monster's body rolls its kind's drop table (poses/items.json drops)
// the tick it becomes a body, and a body:n take takes from it as from a dead player's body. The data's checks, the
// roll's determinism and rates, the take and its refusals, the view's lookup, the state's layout and its checksum
// rule. The replay script raid_monster_loot.json plays a grunt and an elite killed, the grunt's leather cap taken and
// the second take of that slot refused; its checksums are verified.
#include "script_checks.h"
#include "test_util.h"

#include <cstring>

using namespace combat;
using namespace combat::test;

namespace {

int item(const World &w, const char *id) {
	const int d = w.raid_data().items.find(id);
	EXPECT_GE(d, 0) << id;
	return d;
}

int kind_id(const World &w, const char *name) {
	const std::vector<ActorKindDef> &kinds = w.data().kinds;
	for (int k = 0; k < static_cast<int>(kinds.size()); ++k) {
		if (kinds[k].name == name) {
			return k;
		}
	}
	ADD_FAILURE() << name;
	return -1;
}

// The test raid level with world seed `seed`, one player at (0, 0).
World raid_world(uint32_t seed) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	const json level = {
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams",
									json::array({json{{"x", 20}, {"z", 0}}, json{{"x", 30}, {"z", 0}},
											json{{"x", -30}, {"z", 0}}})}}},
	};
	EXPECT_TRUE(w.load_arena(level.dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	w.set_seed(seed);
	EXPECT_EQ(w.spawn("player", 1), 0) << w.last_error();
	place(w, 0, 0, 0);
	steps(w, 2);
	return w;
}

// A body of `kind` laid by hand at body index body_count, at (x, z), made on this tick; rolled on the next step.
int lay_body(World &w, const char *kind, Real x, Real z) {
	State s = w.snapshot();
	const int b = s.body_count++;
	BodyState &body = s.bodies[b];
	body = BodyState{};
	body.active = 1;
	body.kind = kind_id(w, kind);
	body.team = 2;
	body.player_slot = -1;
	body.x = x;
	body.z = z;
	body.tick = static_cast<int32_t>(w.tick());
	w.restore(s);
	return b;
}

std::vector<Event> take(World &w, int body, int slot) {
	RaidAction r;
	r.op = RAID_TAKE;
	r.place = PLACE_BODY;
	r.index = body;
	r.slot = slot;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, 0, r));
	return step1(w);
}

int held_count(const ItemRef *items) {
	int n = 0;
	for (int k = 0; k < kDropSlots; ++k) {
		n += items[k].def >= 0 ? 1 : 0;
	}
	return n;
}

} // namespace

namespace {

void monster_drops_data_from_items_json() {
	World w = raid_world(0);
	const DropsDef &d = w.drops_data();
	for (const char *kind : {"grunt", "lamplighter", "wretch", "grunt_elite", "remnant_bulwark", "bellwarden"}) {
		EXPECT_GE(d.table_for(kind), 0) << kind;
		kind_id(w, kind); // every listed kind is an actors.json kind
	}
	EXPECT_LT(d.table_for("player"), 0);
	EXPECT_LT(d.table_for("dummy"), 0);
	const DropTableDef &grunt = d.tables[d.table_for("grunt")];
	ASSERT_EQ(grunt.lines.size(), 1u);
	EXPECT_EQ(grunt.lines[0].chance_permille, 500);
	const DropTableDef &boss = d.tables[d.table_for("bellwarden")];
	ASSERT_EQ(boss.lines.size(), 3u);
	EXPECT_EQ(boss.lines[2].items, std::vector<int>{item(w, "bell_relic")});
	// Dev-only items, the free sword and the shield never drop.
	for (const DropTableDef &t : d.tables) {
		for (const DropLineDef &line : t.lines) {
			for (const int it : line.items) {
				const std::string &id = w.raid_data().items.items[it].id;
				EXPECT_TRUE(id.rfind("wizard_", 0) != 0 && id.rfind("archer_", 0) != 0 && id != "charter_sword" &&
						id != "foundry_shield")
						<< t.name << ": " << id;
			}
		}
	}
}

void monster_drops_bad_blocks_are_refused() {
	World w = raid_world(0);
	json items = json::parse(read_text(poses_path("items.json")));
	const auto refused = [&](const std::function<void(json &)> &patch, const char *what) {
		json bad = items;
		patch(bad["drops"]);
		World x = raid_world(0);
		std::string err;
		EXPECT_FALSE(x.load_items(bad.dump(), err)) << what;
		EXPECT_FALSE(err.empty()) << what;
		EXPECT_EQ(x.drops_data().tables.size(), w.drops_data().tables.size()) << what << ": the old data stays";
	};
	refused([](json &d) { d["extra"] = 1; }, "unknown key");
	refused([](json &d) { d["tables"]["grunt"]["lines"][0]["chance_permille"] = 1001; }, "chance past 1000");
	refused([](json &d) { d["tables"]["grunt"]["lines"][0]["chance_permille"] = 2.5; }, "chance not an integer");
	refused([](json &d) { d["tables"]["grunt"]["lines"][0]["items"] = json::array({"no_such_item"}); }, "unknown item");
	refused([](json &d) { d["tables"]["grunt"]["lines"][0]["items"] = json::array(); }, "no items");
	refused([](json &d) { d["tables"]["grunt"]["lines"] = json::array(); }, "no lines");
	refused([](json &d) {
		for (int i = 0; i < kDropSlots; ++i) {
			d["tables"]["grunt"]["lines"].push_back(d["tables"]["grunt"]["lines"][0]);
		}
	},
			"more lines than drop slots");
	refused([](json &d) { d["kinds"]["grunt"] = "no_such_table"; }, "unknown table");
	// Without the block nothing drops.
	json none = items;
	none.erase("drops");
	std::string err;
	ASSERT_TRUE(w.load_items(none.dump(), err)) << err;
	EXPECT_TRUE(w.drops_data().tables.empty());
	const int b = lay_body(w, "grunt_elite", 1, 0);
	step1(w);
	ASSERT_NE(w.monster_loot(b), nullptr);
	EXPECT_EQ(held_count(w.monster_loot(b)), 0);
}

} // namespace

// items.json's drops block, and bad blocks refused.
TEST(MonsterDrops, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("MonsterDrops.DataFromItemsJson");
		monster_drops_data_from_items_json();
	}
	{
		SCOPED_TRACE("MonsterDrops.BadBlocksAreRefused");
		monster_drops_bad_blocks_are_refused();
	}
}

TEST(MonsterDrops, AnEliteRollsItsTableFoundInRaid) {
	World w = raid_world(0);
	const int b = lay_body(w, "grunt_elite", 1, 0);
	EXPECT_EQ(w.monster_loot(b), nullptr) << "not rolled before its first raid step";
	step1(w);
	const ItemRef *loot = w.monster_loot(b);
	ASSERT_NE(loot, nullptr);
	ASSERT_GE(loot[0].def, 0) << "the elite's first line always lands";
	const DropTableDef &elite = w.drops_data().tables[w.drops_data().table_for("grunt_elite")];
	const std::vector<int> &commons = elite.lines[0].items;
	EXPECT_NE(std::find(commons.begin(), commons.end(), loot[0].def), commons.end());
	for (int k = 0; k < kDropSlots; ++k) {
		if (loot[k].def >= 0) {
			EXPECT_EQ(loot[k].flags, ITEM_FOUND_IN_RAID);
			EXPECT_EQ(loot[k].owner, -1);
		}
	}
	EXPECT_EQ(w.drops_state().ever, 1);
}

TEST(MonsterDrops, TheBossAlwaysHoldsTheBellRelic) {
	World w = raid_world(5);
	const int b = lay_body(w, "bellwarden", 1, 0);
	step1(w);
	const ItemRef *loot = w.monster_loot(b);
	ASSERT_NE(loot, nullptr);
	EXPECT_EQ(held_count(loot), 3);
	EXPECT_EQ(loot[2].def, item(w, "bell_relic"));
	EXPECT_EQ(w.raid_data().items.items[loot[0].def].rarity, RARITY_RARE);
	EXPECT_EQ(w.raid_data().items.items[loot[1].def].rarity, RARITY_RARE);
}

TEST(MonsterDrops, SameSeedSameItemsAndRatesNearTheTable) {
	int grunt_drops = 0;
	int elite_rares = 0;
	constexpr int kSeeds = 400;
	const World base = raid_world(0);
	for (uint32_t seed = 0; seed < kSeeds; ++seed) {
		World a = base;
		World b = base;
		for (World *w : {&a, &b}) {
			w->set_seed(seed);
			lay_body(*w, "grunt", 1, 0);
			lay_body(*w, "grunt_elite", -1, 0);
			step1(*w);
		}
		for (int body = 0; body < 2; ++body) {
			ASSERT_EQ(std::memcmp(a.monster_loot(body), b.monster_loot(body), sizeof(ItemRef) * kDropSlots), 0)
					<< "seed " << seed << " body " << body;
		}
		EXPECT_EQ(a.raid_checksum(), b.raid_checksum());
		grunt_drops += held_count(a.monster_loot(0));
		elite_rares += held_count(a.monster_loot(1)) - 1;
	}
	// 50 % and 25 % (items.json): within about four standard deviations of 400 rolls.
	EXPECT_GT(grunt_drops, 160);
	EXPECT_LT(grunt_drops, 240);
	EXPECT_GT(elite_rares, 65);
	EXPECT_LT(elite_rares, 135);
}

// #1001: every monster body with a drop table is a body to search, its roll empty or not: monster_loot() is what the
// raid view lists (gdextension/src/raid_items.cpp), so it is never null for these kinds, and the empty ones are real.
TEST(MonsterDrops, EveryTableBodyCanBeSearchedEvenWhenEmpty) {
	const World base = raid_world(0);
	const char *kinds[] = {"grunt", "lamplighter", "wretch"};
	int bodies = 0;
	int empty = 0;
	for (uint32_t seed = 0; seed < 200; ++seed) {
		World w = base;
		w.set_seed(seed);
		int laid[3];
		for (int k = 0; k < 3; ++k) {
			laid[k] = lay_body(w, kinds[k], 1, 0);
		}
		step1(w);
		for (int k = 0; k < 3; ++k) {
			ASSERT_NE(w.monster_loot(laid[k]), nullptr) << kinds[k] << " seed " << seed;
			EXPECT_GE(w.drops_data().table_for(kinds[k]), 0) << kinds[k];
			++bodies;
			empty += held_count(w.monster_loot(laid[k])) == 0 ? 1 : 0;
		}
	}
	EXPECT_EQ(bodies, 600);
	EXPECT_GT(empty, 0) << "the grunt table's 50 % leaves bodies empty";
	EXPECT_LT(empty, bodies);
	// Every monster kind with a body has a table: the player classes and the dummy are the kinds that have none.
	const World w = raid_world(0);
	for (const ActorKindDef &k : w.data().kinds) {
		if (!k.player && k.name != "dummy") {
			EXPECT_GE(w.drops_data().table_for(k.name), 0) << k.name << " has no drops.kinds row";
		}
	}
}

TEST(MonsterDrops, TakeLikeAPlayersBody) {
	World w = raid_world(0);
	const int b = lay_body(w, "bellwarden", 1, 0); // three items, always
	step1(w);
	search_all(w, 0, PLACE_BODY, b); // #1010: the body's slots revealed first
	const ItemRef relic = w.monster_loot(b)[2];
	std::vector<Event> ev = take(w, b, 2);
	const Event *e = first(ev, EV_ITEM, 0);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->value2, relic.def);
	EXPECT_EQ(e->detail, raid_item_detail(PLACE_BODY, b, PLACE_BAG, 1));
	const ItemRef &bag0 = w.raid_state().players[0].bag[1]; // #1999: past the safe slot
	EXPECT_EQ(bag0.def, relic.def);
	EXPECT_EQ(bag0.flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(bag0.owner, -1);
	EXPECT_EQ(w.monster_loot(b)[2].def, -1);
	// Again: refused, empty. A slot past the drop slots: empty. The first item (slot -1) still comes.
	e = first(take(w, b, 2), EV_ITEM_REFUSED, 0);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, REFUSE_EMPTY);
	e = first(take(w, b, kDropSlots), EV_ITEM_REFUSED, 0);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, REFUSE_EMPTY);
	ASSERT_NE(first(take(w, b, -1), EV_ITEM, 0), nullptr);
	// Far: refused for reach.
	place(w, 0, 0, 5);
	e = first(take(w, b, -1), EV_ITEM_REFUSED, 0);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, REFUSE_REACH);
}

TEST(MonsterDrops, NoRollOffARaidLevelForAPlayerOrADummy) {
	World w = raid_world(0);
	const int dummy = lay_body(w, "dummy", 1, 0);
	step1(w);
	ASSERT_NE(w.monster_loot(dummy), nullptr);
	EXPECT_EQ(held_count(w.monster_loot(dummy)), 0) << "a kind not in drops.kinds rolls nothing";
	EXPECT_EQ(w.drops_state().ever, 0);
	State s = w.snapshot();
	s.bodies[dummy].player_slot = 0; // a player's body is never a monster's
	w.restore(s);
	EXPECT_EQ(w.monster_loot(dummy), nullptr);

	World court = make_real_world({"player"});
	State c = court.snapshot();
	c.bodies[0] = BodyState{1, kind_id(court, "grunt"), 2, -1, 0, 0, 0, 0, -1, 1};
	c.body_count = 1;
	court.restore(c);
	steps(court, 3);
	EXPECT_EQ(court.monster_loot(0), nullptr) << "no raid level, no roll";
}

TEST(MonsterDrops, ChecksumJoinsOnlyOnceADropLands) {
	World w = raid_world(0);
	const uint64_t before = w.raid_checksum();
	const DropsState empty = w.drops_snapshot();
	lay_body(w, "dummy", 1, 0); // rolls nothing
	step1(w);
	World twin = raid_world(0);
	step1(twin);
	EXPECT_EQ(w.drops_state().ever, 0);
	EXPECT_EQ(w.raid_checksum(), twin.raid_checksum()) << "a roll of nothing is not in the checksum";
	lay_body(w, "bellwarden", 1, 0);
	step1(w);
	EXPECT_EQ(w.drops_state().ever, 1);
	const uint64_t with = w.raid_checksum();
	w.drops_restore(empty);
	EXPECT_NE(w.raid_checksum(), with);
	EXPECT_NE(before, 0u);
	EXPECT_EQ(sizeof(DropsState), kDropsStateSize);
}

SCRIPT_CHECK(MonsterDrops, Script, "raid_monster_loot.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	ASSERT_EQ(count(ev, EV_BODY), 2) << "the grunt and the elite";
	ASSERT_EQ(w.state().bodies[0].kind, kind_id(w, "grunt"));
	ASSERT_EQ(w.state().bodies[1].kind, kind_id(w, "grunt_elite"));
	const Event *took = first(ev, EV_ITEM, 0);
	ASSERT_NE(took, nullptr);
	EXPECT_EQ(took->value2, item(w, "leather_cap"));
	EXPECT_EQ(took->detail, raid_item_detail(PLACE_BODY, 0, PLACE_BAG, 1));
	const Event *again = first(ev, EV_ITEM_REFUSED, 0);
	ASSERT_NE(again, nullptr);
	EXPECT_EQ(again->detail, REFUSE_EMPTY);
	EXPECT_EQ(w.raid_state().players[0].bag[1].flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(held_count(w.monster_loot(0)), 0) << "the grunt's body is emptied";
	const ItemRef *elite = w.monster_loot(1);
	ASSERT_NE(elite, nullptr);
	EXPECT_EQ(elite[0].def, item(w, "lamp_pendant_t2"));
	EXPECT_EQ(elite[1].def, -1);
}
