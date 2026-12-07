// Super armor windows. Every starter move has none (GDD), so these tests add
// a synthetic armored move and check the mechanism the data can switch on.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

World armor_world() {
	json armored = {
			{"schema", 1},
			{"move", "armored_swing"},
			{"kind", "attack"},
			{"phases", {{"startup", 20}, {"active", 2}, {"recovery", 10}}},
			{"from_idle", true},
			{"damage", 0},
			{"reaction", nullptr},
			{"hitstop", nullptr},
			{"cooldown_frames", 0},
			{"hitboxes", json::array()},
			{"root_motion", json::array()},
			{"cancel", json::array()},
			{"armor", json::array({json{{"frames", {1, 12}}, {"ignores", {"flinch", "heavy_flinch"}}}})},
			{"charge", nullptr},
	};
	// Player against player: the armour mechanism on a player, who takes the table's reactions again
	// (players_stagger; the game's player takes none since 2026-12-01).
	World w = make_custom_world({armored}, [](json &a) {
		bind("SKILL_SE", "armored_swing")(a);
		players_stagger(a); }, {"player", "player"});
	set_team(w, D, 2);
	face_off(w, 1.0f);
	return w;
}

} // namespace

TEST(Armor, IgnoresListedReactionsInsideTheWindow) {
	World w = armor_world();
	const int hit_frame = move_def(w, "light_1").hitboxes[0].frames.first;
	press(w, P, CMD_LIGHT); // P: light_1 hits on tick hit_frame (11 since #1585)
	steps(w, hit_frame - 7);
	press(w, D, CMD_SKILL_SE); // D: armored frames 1..12, so P's hit lands on D's frame 7
	auto ev = steps(w, 7);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->detail, HIT_ARMOR);
	EXPECT_EQ(actor(w, D).react_phase, RP_NONE);
	EXPECT_EQ(actor(w, D).move, move_id(w, "armored_swing")) << "the move keeps going";
	EXPECT_EQ(actor(w, D).stats.damage_taken, move_def(w, "light_1").damage) << "armor still takes damage";
	EXPECT_EQ(actor(w, D).freeze, reaction_def(w, "flinch").hitstop) << "and hit-stop";
	steps(w, actor(w, D).freeze + 1);
	EXPECT_EQ(actor(w, D).move_frame, 8);
}

// Guard break (stagger) lands on D's last armored frame (f12): armored, but not against stagger.
TEST(Armor, ReactionsNotListedStillLand) {
	World w = armor_world();
	const int hit_frame = move_def(w, "guard_break").first_active();
	if (hit_frame <= 12) {
		press(w, D, CMD_SKILL_SE); // D: armored frames 1..12 from tick 1
		steps(w, 12 - hit_frame);
		press(w, P, CMD_SKILL_E); // the guard break, E since #2062
		auto ev = steps(w, hit_frame);
		const Event *hit = first(ev, EV_HIT);
		ASSERT_NE(hit, nullptr);
		EXPECT_EQ(hit->detail, HIT_NORMAL);
	} else {
		press(w, P, CMD_SKILL_E); // P starts first so guard_break lands on D's frame 12
		steps(w, hit_frame - 12);
		press(w, D, CMD_SKILL_SE); // D: armored frames 1..12
		auto ev = steps(w, 12);
		const Event *hit = first(ev, EV_HIT);
		ASSERT_NE(hit, nullptr);
		EXPECT_EQ(hit->detail, HIT_NORMAL);
	}
	EXPECT_EQ(actor(w, D).reaction, reaction_id(w, "stun")); // Guard Break stuns since #2212
	EXPECT_EQ(actor(w, D).move, -1);
}

TEST(Armor, OutsideTheWindowAFlinchInterrupts) {
	World w = armor_world();
	const int hit_frame = move_def(w, "light_1").hitboxes[0].frames.first;
	if (hit_frame <= 14) {
		press(w, D, CMD_SKILL_SE); // D: armored frames 1..12 from tick 1
		steps(w, 14 - hit_frame);
		press(w, P, CMD_LIGHT); // P's light_1 lands on D's frame 14, past the armor
		auto ev = steps(w, hit_frame);
		const Event *hit = first(ev, EV_HIT);
		ASSERT_NE(hit, nullptr);
		EXPECT_EQ(hit->detail, HIT_NORMAL);
	} else {
		press(w, P, CMD_LIGHT); // P starts first so light_1 lands on D's frame 14, past the armor
		steps(w, hit_frame - 14);
		press(w, D, CMD_SKILL_SE);
		auto ev = steps(w, 14);
		const Event *hit = first(ev, EV_HIT);
		ASSERT_NE(hit, nullptr);
		EXPECT_EQ(hit->detail, HIT_NORMAL);
	}
	EXPECT_EQ(actor(w, D).react_phase, RP_SLIDE);
}
