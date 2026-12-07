// A dead player's body is a raid place (#900, items.cpp): body:n, its held record worn then bag. A live player within
// loot_reach_m takes one item into its first free bag slot, the item keeping its mark and owner; anyone may take,
// squadmates too; a monster's body, an empty slot and a body past the bodies in use are empty, a far one is reach, a
// full bag is full. The replay script raid_body_loot.json plays the kill, the takes, the far refusal and the
// extraction with the dead player's kit; its checksums are verified.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int A = 0; // the player who dies (squad 1)
constexpr int B = 1; // an enemy (squad 2)
constexpr int C = 2; // A's squadmate (squad 1)

json body_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams",
									json::array({json{{"x", 20}, {"z", 0}}, json{{"x", 30}, {"z", 0}},
											json{{"x", -30}, {"z", 0}}})}}},
	};
}

int item(const World &w, const char *id) {
	const int d = w.raid_data().items.find(id);
	EXPECT_GE(d, 0) << id;
	return d;
}

bool same(const ItemRef &a, const ItemRef &b) {
	return a.def == b.def && a.flags == b.flags && a.owner == b.owner;
}

// Three players (squads 1, 2, 1); A wears a foundry_blade it brought in, a leather_cap found in raid, and carries a
// healing_potion found in raid in bag 0 and a gilded_seal it brought in in bag 2. A quits at (0, 0): body 0 at once.
World body_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(body_level().dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	for (const int team : {1, 2, 1}) {
		EXPECT_GE(w.spawn("player", team), 0) << w.last_error();
	}
	RaidState rs = w.raid_snapshot();
	RaidPlayerState &p = rs.players[0];
	p.worn[WORN_WEAPON] = ItemRef{static_cast<int16_t>(item(w, "foundry_blade")), 0, 0};
	p.worn[WORN_HEAD] = ItemRef{static_cast<int16_t>(item(w, "leather_cap")), ITEM_FOUND_IN_RAID, -1};
	p.bag[0] = ItemRef{static_cast<int16_t>(item(w, "healing_potion")), ITEM_FOUND_IN_RAID, -1};
	p.bag[2] = ItemRef{static_cast<int16_t>(item(w, "gilded_seal")), 0, 0};
	w.raid_restore(rs);
	place(w, A, 0, 0);
	place(w, B, 0, -2);
	place(w, C, 2, 0);
	steps(w, 5);
	EXPECT_TRUE(w.despawn(A));
	w.drain_events();
	EXPECT_EQ(w.state().body_count, 1);
	EXPECT_EQ(w.state().bodies[0].player_slot, 0);
	return w;
}

// Actor a takes from body:n slot `slot` on the next tick; the tick's events.
std::vector<Event> take(World &w, int a, int body, int slot = -1) {
	RaidAction r;
	r.op = RAID_TAKE;
	r.place = PLACE_BODY;
	r.index = body;
	r.slot = slot;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, a, r));
	return step1(w);
}

int refusal(const std::vector<Event> &ev, int a) {
	const Event *e = first(ev, EV_ITEM_REFUSED, a);
	return e != nullptr && e->value == RAID_TAKE ? e->detail : -1;
}

const ItemRef &bag(const World &w, int a, int k) {
	return w.raid_state().players[w.state().actors[a].player_slot].bag[k];
}

const ItemRef *held(const World &w) {
	return w.raid_state().players[0].held;
}

} // namespace

TEST(BodyLoot, AnEnemyTakesWornFirstKeepingMarkAndOwner) {
	World w = body_world();
	const ItemRef blade = held(w)[WORN_WEAPON];
	ASSERT_GE(blade.def, 0);
	search_all(w, B, PLACE_BODY, 0); // #1010: every slot revealed first
	std::vector<Event> ev = take(w, B, 0);
	const Event *e = first(ev, EV_ITEM, B);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->value, RAID_TAKE);
	EXPECT_EQ(e->value2, blade.def);
	EXPECT_EQ(e->detail, raid_item_detail(PLACE_BODY, 0, PLACE_BAG, 1));
	EXPECT_FLOAT_EQ(e->x, w.state().bodies[0].x);
	EXPECT_TRUE(same(bag(w, B, 1), blade)) << "brought in by A: stays unmarked, owner 0";
	EXPECT_EQ(held(w)[WORN_WEAPON].def, -1);

	// The next first item is the cap (worn head), found in raid: the mark stays.
	ev = take(w, B, 0);
	EXPECT_EQ(bag(w, B, 2).def, item(w, "leather_cap"));
	EXPECT_EQ(bag(w, B, 2).flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(bag(w, B, 2).owner, -1);
}

TEST(BodyLoot, ASquadmateTakesANamedSlot) {
	World w = body_world();
	const ItemRef seal = held(w)[kWornSlots + 2];
	search_all(w, C, PLACE_BODY, 0);
	const std::vector<Event> ev = take(w, C, 0, kWornSlots + 2);
	ASSERT_NE(first(ev, EV_ITEM, C), nullptr);
	EXPECT_TRUE(same(bag(w, C, 1), seal));
	EXPECT_EQ(held(w)[kWornSlots + 2].def, -1);
	EXPECT_EQ(refusal(take(w, C, 0, kWornSlots + 2), C), REFUSE_EMPTY) << "taken already";
	EXPECT_EQ(refusal(take(w, C, 0, kWornSlots + 1), C), REFUSE_EMPTY) << "never held anything";
}

TEST(BodyLoot, Refusals) {
	World w = body_world();
	// Far: 3 m from the body, past loot_reach_m (2.5).
	ASSERT_EQ(w.raid_data().rules.loot_reach_m, Real(2.5));
	place(w, B, 0, -3);
	EXPECT_EQ(refusal(take(w, B, 0), B), REFUSE_REACH);
	place(w, B, 0, -2);
	// No such body yet, and a monster's body (made by hand), are empty: they are no place.
	EXPECT_EQ(refusal(take(w, B, 1), B), REFUSE_EMPTY);
	State s = w.snapshot();
	s.bodies[1] = s.bodies[0];
	s.bodies[1].player_slot = -1;
	s.body_count = 2;
	w.restore(s);
	EXPECT_EQ(refusal(take(w, B, 1), B), REFUSE_EMPTY);
	// A full bag.
	RaidState rs = w.raid_snapshot();
	for (int k = 0; k < w.raid_data().rules.bag_slots; ++k) {
		rs.players[actor(w, B).player_slot].bag[k] = ItemRef{static_cast<int16_t>(item(w, "marrow_shard")), 0, 1};
	}
	w.raid_restore(rs);
	search_all(w, B, PLACE_BODY, 0);
	const std::vector<Event> ev = take(w, B, 0);
	EXPECT_EQ(refusal(ev, B), REFUSE_FULL);
	EXPECT_EQ(first(ev, EV_ITEM_REFUSED, B)->value2, item(w, "foundry_blade"));
	EXPECT_GE(held(w)[WORN_WEAPON].def, 0) << "nothing moved";
}

TEST(BodyLoot, TheInputIsBoundedByTheLayout) {
	World w = body_world();
	RaidAction r;
	r.op = RAID_TAKE;
	r.place = PLACE_BODY;
	r.index = kMaxBodies - 1;
	r.slot = kHeldSlots - 1;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, B, r));
	r.slot = kHeldSlots;
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, B, r));
	r.slot = -1;
	r.index = kMaxBodies;
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, B, r));
	r.index = 0;
	r.op = RAID_DROP; // only a take, an open and a close read a body
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, B, r));
	EXPECT_STREQ(raid_place_name(PLACE_BODY), "body");
}

// The script: the kill, both takes, the far refusal, the result's held emptied, the extracted kit holding both.
SCRIPT_CHECK(BodyLoot, Script, "raid_body_loot.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	const Event *ko = first(ev, EV_KO, 0);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->other, 1);
	EXPECT_EQ(count(ev, EV_DOWN), 1) << "#926: a solo player goes down first";
	ASSERT_NE(first(ev, EV_DOWN_OUT, 0), nullptr);
	EXPECT_EQ(first(ev, EV_DOWN_OUT, 0)->detail, DOWN_OUT_FINISHED) << "player 1 finishes it";
	ASSERT_NE(first(ev, EV_BODY, 0), nullptr);
	const std::vector<Event> takes = of_type(ev, EV_ITEM);
	ASSERT_GE(takes.size(), 2u);
	EXPECT_EQ(takes[0].value2, item(w, "arming_sword"));
	EXPECT_EQ(takes[0].detail, raid_item_detail(PLACE_BODY, 0, PLACE_BAG, 1));
	EXPECT_EQ(takes[1].value2, item(w, "healing_potion"));
	EXPECT_EQ(takes[1].detail, raid_item_detail(PLACE_BODY, 0, PLACE_BAG, 2));
	const Event *far = first(ev, EV_ITEM_REFUSED, 1);
	ASSERT_NE(far, nullptr);
	EXPECT_EQ(far->detail, REFUSE_REACH);
	ASSERT_NE(first(ev, EV_EXTRACT, 1), nullptr);

	const RaidPlayerState &dead = w.raid_state().players[0];
	EXPECT_EQ(dead.outcome, RAID_DIED);
	for (const ItemRef &ref : dead.held) {
		EXPECT_EQ(ref.def, -1) << "the body is emptied";
	}
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(1, home));
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_EXTRACTED);
	EXPECT_EQ(home[kWornSlots + 1].def, item(w, "arming_sword"));
	EXPECT_EQ(home[kWornSlots + 2].def, item(w, "healing_potion"));
	EXPECT_EQ(home[kWornSlots + 1].owner, 0) << "brought in by player 0: owner and mark kept";
	EXPECT_EQ(home[kWornSlots + 1].flags, 0);
}
