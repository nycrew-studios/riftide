// No drinking at full health (#1499; items.cpp World::belt_heal_full): a belt heal (the tonic, a raid potion) pressed
// at full health is dropped on its press's tick with DROP_FULL_HEALTH ("full_health"), starts nothing and takes
// nothing; one point short it drinks as before; a drink that another heal filled before its heal frame takes nothing
// either. In a raid the potion stays in its bag stack. The replay script game/tests/scripts/potion_full_health.json.
#include "script_checks.h"
#include "test_util.h"

#include "combat/stacks.h"

using namespace combat;
using namespace combat::test;

namespace {

// The real data at tempo 1: the player with `tonics` on the belt and a dummy, setup events drained.
World belt_world(int tonics) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	Loadout l;
	l.belt[0] = tonics;
	EXPECT_EQ(w.spawn("player", -1, l), P) << w.last_error();
	EXPECT_EQ(w.spawn("dummy", -1, Loadout{}), D) << w.last_error();
	w.drain_events();
	face_off(w, 6.0f);
	return w;
}

} // namespace

TEST(PotionFull, ADrinkAtFullHealthIsDroppedAndKeepsTheTonic) {
	World w = belt_world(2);
	ASSERT_EQ(actor(w, P).hp, actor(w, P).max_hp);
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	ASSERT_EQ(count(ev, EV_COMMAND_DROPPED, P), 1);
	const Event *drop = first(ev, EV_COMMAND_DROPPED, P);
	EXPECT_EQ(drop->value, CMD_TONIC);
	EXPECT_EQ(drop->detail, DROP_FULL_HEALTH);
	EXPECT_EQ(drop->tick, 1u) << "used up on the press's tick, not left to expire";
	EXPECT_STREQ(drop_detail_name(DROP_FULL_HEALTH), "full_health");
	EXPECT_EQ(actor(w, P).belt[0], 2);
}

TEST(PotionFull, OnePointShortItDrinksThenTheNextIsDropped) {
	World w = belt_world(2);
	set_hp(w, P, actor(w, P).max_hp - 1);
	press(w, P, CMD_TONIC);
	std::vector<Event> ev = steps(w, 60);
	const Event *h = first(ev, EV_HEAL, P);
	ASSERT_NE(h, nullptr);
	EXPECT_EQ(h->value, 0) << "SPEC-0002: the commit starts a regen";
	EXPECT_EQ(actor(w, P).hp, actor(w, P).max_hp) << "its first tick filled the last point";
	EXPECT_EQ(actor(w, P).belt[0], 1);
	press(w, P, CMD_TONIC);
	ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	ASSERT_NE(first(ev, EV_COMMAND_DROPPED, P), nullptr);
	EXPECT_EQ(first(ev, EV_COMMAND_DROPPED, P)->detail, DROP_FULL_HEALTH);
	EXPECT_EQ(actor(w, P).belt[0], 1);
}

TEST(PotionFull, AnEmptyBeltStillReadsEmpty) {
	World w = belt_world(0);
	press(w, P, CMD_TONIC);
	const std::vector<Event> ev = steps(w, 10);
	ASSERT_NE(first(ev, EV_COMMAND_DROPPED, P), nullptr);
	EXPECT_EQ(first(ev, EV_COMMAND_DROPPED, P)->detail, DROP_EMPTY) << "empty is checked first";
}

TEST(PotionFull, ADrinkFilledBeforeItsHealFrameTakesNothing) {
	World w = belt_world(1);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).move, move_id(w, "drink_tonic"));
	set_hp(w, P, actor(w, P).max_hp); // another heal filled it mid-drink
	const std::vector<Event> ev = steps(w, 40);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).belt[0], 1);
}

SCRIPT_CHECK(PotionFull, TheScriptKeepsTheStack, "potion_full_health.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	// The script's notes: two presses at full health, both dropped full_health on their ticks; bag 0 keeps 3, belt 3.
	const std::vector<Event> drops = of_type(ev, EV_COMMAND_DROPPED);
	ASSERT_EQ(drops.size(), 2u);
	EXPECT_EQ(drops[0].tick, 10u);
	EXPECT_EQ(drops[1].tick, 70u);
	for (const Event &d : drops) {
		EXPECT_EQ(d.detail, DROP_FULL_HEALTH);
	}
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(item_count(w.raid_state().players[0].bag[0]), 3);
	EXPECT_EQ(actor(w, P).belt[0], 3);
}
