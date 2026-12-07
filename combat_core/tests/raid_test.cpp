// The raid's timer, death and result (#605, raid.cpp): a player alive at raid_tick_end is KO'd and times out and
// the raid is over; a player KO'd in a raid dies, its worn and bag items moving into its held record with their
// marks, and never respawns but settles into a body; quitting counts as dying; an extracted player takes its items
// home. The items are put in place with raid_restore, so these tests stand apart from #602's take and drop.
#include "test_util.h"

namespace combat::test {
namespace {

// A raid level on the test preset: one room, the player's start at the origin, a chest 1.5 m east of it, and
// `grunts` level grunts (awake on the first tick: they share the player's room).
json raid_level(const json &grunts = json::array()) {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({json{{"id", 0}, {"role", "fight"}, {"min", {-30, -30}}, {"max", {30, 30}}}})},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", -20}, {"z", 20}}, json{{"x", 20}, {"z", 20}}, json{{"x", 0}, {"z", -25}}})},
							{"chests", json::array({json{{"x", 1.5}, {"z", 0}, {"table", "all_items"}}})}}},
			{"spawns", grunts},
	};
}

// The raid world: poses/ at tempo 1, the level, then `players` players and the level's monsters.
World raid_world(int players = 1, const json &grunts = json::array(), const std::string &overrides = "") {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(raid_level(grunts).dump(), err)) << err;
	if (!overrides.empty()) {
		EXPECT_TRUE(w.load_raid_overrides(overrides, err)) << err;
	}
	for (int p = 0; p < players; ++p) {
		EXPECT_GE(w.spawn("player"), 0) << w.last_error();
	}
	EXPECT_GE(w.spawn_level(), 0) << w.last_error();
	w.drain_events();
	return w;
}

int item(const World &w, const char *id) {
	const int d = w.raid_data().items.find(id);
	EXPECT_GE(d, 0) << id;
	return d;
}

// Gives player slot `slot` a weapon worn and two bag items (one brought in, one found in raid).
RaidPlayerState kit(World &w, int slot) {
	RaidState rs = w.raid_snapshot();
	RaidPlayerState &p = rs.players[slot];
	p.worn[WORN_WEAPON] = ItemRef{static_cast<int16_t>(item(w, "foundry_blade")), 0, static_cast<int8_t>(slot)};
	p.worn[WORN_HEAD] = ItemRef{static_cast<int16_t>(item(w, "leather_cap")), ITEM_FOUND_IN_RAID, -1};
	p.bag[0] = ItemRef{static_cast<int16_t>(item(w, "healing_potion")), ITEM_FOUND_IN_RAID, -1};
	p.bag[4] = ItemRef{static_cast<int16_t>(item(w, "gilded_seal")), 0, static_cast<int8_t>(slot)};
	w.raid_restore(rs);
	return p;
}

bool same(const ItemRef &a, const ItemRef &b) {
	return a.def == b.def && a.flags == b.flags && a.owner == b.owner;
}

// The record after a death: worn and bag empty, held = worn then bag, slot for slot.
void expect_held(const RaidPlayerState &now, const RaidPlayerState &before) {
	for (int k = 0; k < kWornSlots; ++k) {
		EXPECT_EQ(now.worn[k].def, -1) << "worn " << k;
		EXPECT_TRUE(same(now.held[k], before.worn[k])) << "held " << k;
	}
	for (int k = 0; k < kMaxBagSlots; ++k) {
		EXPECT_EQ(now.bag[k].def, -1) << "bag " << k;
		EXPECT_TRUE(same(now.held[kWornSlots + k], before.bag[k])) << "held bag " << k;
	}
}

int body_of(const World &w, int slot) {
	const State &st = w.state();
	int body = -1;
	for (int b = 0; b < st.body_count; ++b) {
		if (st.bodies[b].active && st.bodies[b].player_slot == slot) {
			body = b;
		}
	}
	return body;
}

} // namespace

TEST(RaidTimer, StartsOnTheFirstTickFromTheData) {
	World w = raid_world();
	EXPECT_EQ(w.raid_state().raid_tick_end, 0);
	step1(w);
	EXPECT_EQ(w.raid_state().raid_tick_end, w.raid_data().rules.timer_ticks);
	EXPECT_EQ(w.raid_state().raid_tick_end, 10800) << "the test preset: 3 minutes";

	World tuned = raid_world(1, json::array(), R"({"raid": {"timer_ticks": 600}})");
	step1(tuned);
	EXPECT_EQ(tuned.raid_state().raid_tick_end, 600) << "an override is a value in effect";

	World court = make_world();
	steps(court, 5);
	EXPECT_EQ(court.raid_state().raid_tick_end, 0) << "no raid block: no timer";
}

// Done when (#605): a player alive at raid_tick_end is KO'd timed_out; an extracted player's result lists its
// items with marks; the raid ends once.
TEST(RaidTimer, ALivePlayerTimesOutAndTheRaidEnds) {
	World w = raid_world(2, json::array(), R"({"raid": {"timer_ticks": 120}})");
	const RaidPlayerState stays = kit(w, 0);
	const RaidPlayerState leaves = kit(w, 1);
	// Player 1 extracts on tick 50, as seams.cpp does it (#604): the outcome, then the despawn.
	std::vector<Event> ev = steps(w, 50);
	RaidState rs = w.raid_snapshot();
	rs.players[1].outcome = RAID_EXTRACTED;
	rs.players[1].outcome_tick = 50;
	w.raid_restore(rs);
	ASSERT_TRUE(w.despawn(D));
	ev = w.drain_events();
	EXPECT_EQ(count(ev, EV_KO), 0) << "an extracted player's despawn is no death";
	EXPECT_EQ(count(ev, EV_BODY), 0);
	EXPECT_EQ(count(ev, EV_DESPAWN, D), 1);

	ev = steps(w, 69);
	EXPECT_EQ(w.tick(), 119u);
	EXPECT_EQ(count(ev, EV_KO), 0);
	EXPECT_EQ(count(ev, EV_RAID_END), 0);
	EXPECT_EQ(w.raid_state().raid_over, 0);

	ev = step1(w);
	const Event *ko = first(ev, EV_KO, P);
	ASSERT_NE(ko, nullptr) << "the timer KOs the player still inside";
	EXPECT_EQ(ko->other, -1) << "no attacker";
	EXPECT_EQ(ko->tick, 120u);
	EXPECT_TRUE(actor(w, P).ko);
	EXPECT_EQ(actor(w, P).hp, 0);
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.outcome, RAID_TIMED_OUT);
	EXPECT_EQ(p.outcome_tick, 120);
	expect_held(p, stays);
	const Event *end = first(ev, EV_RAID_END);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->value, 120);
	EXPECT_EQ(w.raid_state().raid_over, 1);

	ItemRef home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(0, home));
	for (const ItemRef &r : home) {
		EXPECT_EQ(r.def, -1) << "timed out: nothing home";
	}
	ASSERT_TRUE(w.raid_result(1, home));
	EXPECT_TRUE(same(home[WORN_WEAPON], leaves.worn[WORN_WEAPON]));
	EXPECT_TRUE(same(home[WORN_HEAD], leaves.worn[WORN_HEAD]));
	EXPECT_EQ(home[WORN_HEAD].flags, ITEM_FOUND_IN_RAID) << "the mark goes home";
	EXPECT_TRUE(same(home[kWornSlots + 0], leaves.bag[0]));
	EXPECT_TRUE(same(home[kWornSlots + 4], leaves.bag[4]));
	EXPECT_EQ(w.raid_state().players[1].outcome, RAID_EXTRACTED) << "the timer leaves an extracted player alone";
	EXPECT_FALSE(w.raid_result(kMaxPlayers, home));

	ev = steps(w, 300);
	EXPECT_EQ(count(ev, EV_RAID_END), 0) << "the raid ends once";
	EXPECT_EQ(count(ev, EV_RESPAWN), 0) << "a raid player's KO is its death";
	EXPECT_EQ(count(ev, EV_BODY, P), 1) << "it settles into a body";
	EXPECT_GE(body_of(w, 0), 0);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_TIMED_OUT);
}

// Done when (#605): every raid action after the end refuses over (#602's take, on the merged round). A player that
// spawns after the end is live and inside, so only the raid's end can refuse it.
TEST(RaidTimer, LaterRaidActionsRefuseOver) {
	World w = raid_world(1, json::array(), R"({"raid": {"timer_ticks": 60}})");
	steps(w, 60);
	ASSERT_EQ(w.raid_state().raid_over, 1);
	const int late = w.spawn("player");
	ASSERT_GE(late, 0) << w.last_error();
	w.drain_events();
	RaidAction take;
	take.op = RAID_TAKE;
	take.place = PLACE_CHEST;
	take.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, late, take));
	const std::vector<Event> ev = step1(w);
	const Event *refused = first(ev, EV_ITEM_REFUSED, late);
	ASSERT_NE(refused, nullptr);
	EXPECT_EQ(refused->detail, REFUSE_OVER);
	EXPECT_EQ(count(ev, EV_ITEM), 0);
}

// Done when (#605): a player KO'd by a grunt has empty worn and bag slots, its held holds the same items with the
// same marks, and its outcome is died; it never respawns, and its body is joined to the record by its slot.
TEST(RaidDeath, AGruntsKoMovesWornAndBagIntoHeld) {
	World w = raid_world(1, json::array({grunt_at(0, -1.5f, 0)}));
	const RaidPlayerState before = kit(w, 0);
	State s = w.snapshot();
	s.actors[P].hp = 1;
	s.actors[P].damage_permille = 1200;
	s.actors[P].armour_permille = 836;
	w.restore(s);
	// #926: the grunt downs it, leaves it alone, and it bleeds out.
	uint64_t down_tick = 0;
	uint64_t ko_tick = 0;
	int downer = -1;
	const int bleed = w.raid_data().rules.down.bleed_ticks;
	for (int n = 0; n < 1200 + bleed && ko_tick == 0; ++n) {
		const std::vector<Event> ev = step1(w);
		if (const Event *down = first(ev, EV_DOWN, P)) {
			down_tick = down->tick;
			downer = down->other;
			EXPECT_GE(down->other, 1) << "the grunt downs it";
		}
		if (const Event *ko = first(ev, EV_KO, P)) {
			ko_tick = ko->tick;
			ASSERT_NE(first(ev, EV_DOWN_OUT, P), nullptr);
			EXPECT_EQ(first(ev, EV_DOWN_OUT, P)->detail, DOWN_OUT_BLED_OUT) << "the grunt never finishes it";
			EXPECT_EQ(ko->other, downer) << "#981: still the grunt's kill";
			EXPECT_EQ(count(ev, EV_RAID_END), 0);
		}
	}
	ASSERT_NE(down_tick, 0u) << "the grunt never downed the player";
	ASSERT_NE(ko_tick, 0u) << "the player never bled out";
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.outcome, RAID_DIED);
	EXPECT_EQ(p.outcome_tick, static_cast<int32_t>(ko_tick)) << "the same tick";
	expect_held(p, before);
	EXPECT_EQ(p.held[WORN_HEAD].flags, ITEM_FOUND_IN_RAID);
	EXPECT_EQ(p.held[kWornSlots + 4].owner, 0) << "owners kept: a later epic loots the body";
	EXPECT_EQ(actor(w, P).damage_permille, 1000) << "bare";
	EXPECT_EQ(actor(w, P).armour_permille, 1000);
	ItemRef home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(0, home));
	EXPECT_EQ(home[WORN_WEAPON].def, -1) << "died: nothing home";

	const std::vector<Event> ev = steps(w, 600);
	EXPECT_EQ(count(ev, EV_RESPAWN, P), 0) << "a raid player's KO is its death";
	const Event *body = first(ev, EV_BODY, P);
	ASSERT_NE(body, nullptr);
	EXPECT_EQ(body_of(w, 0), body->value) << "the body and its items share the slot";
	expect_held(w.raid_state().players[0], before);
	EXPECT_EQ(w.raid_state().players[0].outcome, RAID_DIED) << "the timer leaves the dead alone";
}

// Pablo, 2026-11-10: quitting counts as dying. A raid player's despawn KOs it and leaves its body at once.
TEST(RaidDeath, QuittingCountsAsDying) {
	World w = raid_world();
	const RaidPlayerState before = kit(w, 0);
	steps(w, 10);
	ASSERT_TRUE(w.despawn(P));
	const std::vector<Event> ev = w.drain_events();
	const Event *ko = first(ev, EV_KO, P);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->other, -1);
	ASSERT_NE(first(ev, EV_BODY, P), nullptr);
	EXPECT_EQ(count(ev, EV_DESPAWN, P), 1);
	EXPECT_FALSE(w.state().actors[P].active);
	const RaidPlayerState &p = w.raid_state().players[0];
	EXPECT_EQ(p.outcome, RAID_DIED);
	EXPECT_EQ(p.outcome_tick, 10);
	expect_held(p, before);
	EXPECT_GE(body_of(w, 0), 0);

	// Outside a raid a despawn is as before (#589): no KO, no body.
	World court = make_world();
	ASSERT_TRUE(court.despawn(P));
	const std::vector<Event> plain = court.drain_events();
	EXPECT_EQ(count(plain, EV_KO), 0);
	EXPECT_EQ(count(plain, EV_BODY), 0);
}

} // namespace combat::test
