// A move's heal (#493, a move's "heal"; the launcher's until it left the sword player, #2062): E's guard break with
// a heal patched in heals 250 on its first active frame, hit or miss, capped at max_hp, on its own 1,200-frame timer
// (the swing keeps its own); a damaging hit in the windup loses the heal (no timer spent) but not the swing.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D;

json heal_guard_break() {
	json m = json::parse(read_text(poses_path("moves/guard_break.json")));
	m["heal"] = {
			{"amount", 250},
			{"frame", m["phases"]["startup"].get<int>() + 1},
			{"cooldown_frames", 1200},
			{"interrupt_on_damage", true},
	};
	return m;
}

World far_dummy() {
	World w = make_custom_world({heal_guard_break()}, nullptr, {"player", "dummy"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 10, 0, -1); // behind and far: the guard break misses
	return w;
}

int heal_frame(const World &w) {
	return move_def(w, "guard_break").heal.frame;
}

} // namespace

TEST(Heal, DataLoads) {
	World w = make_world();
	// New World Sword & Shield Shield Rush (`launcher` slot) has no self-heal; `wz_nova` keeps the move-heal block.
	EXPECT_FALSE(move_def(w, "launcher").heal.enabled);
	const HealDef &h = move_def(w, "wz_nova").heal;
	ASSERT_TRUE(h.enabled);
	EXPECT_GT(h.amount, 0);
	EXPECT_GT(h.cooldown_frames, 0);
}

// 250 back on the first active frame, whether the swing hits or not; the heal's timer starts there.
TEST(Heal, RHealsOnTheSwingsFirstActiveFrame) {
	World w = far_dummy();
	set_hp(w, P, 500);
	press(w, P, CMD_SKILL_E);
	std::vector<Event> ev = steps(w, heal_frame(w) - 1);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).hp, 500);
	ev = step1(w);
	ASSERT_EQ(actor(w, P).move_frame, heal_frame(w));
	ASSERT_EQ(count(ev, EV_HEAL), 1);
	const Event *e = first(ev, EV_HEAL);
	EXPECT_EQ(e->actor, P);
	EXPECT_EQ(e->move, move_id(w, "guard_break"));
	EXPECT_EQ(e->value, 250);
	EXPECT_EQ(e->value2, 250);
	EXPECT_EQ(actor(w, P).hp, 750);
	EXPECT_EQ(actor(w, P).heal_cooldown, 1200);
	const std::vector<Event> rest = steps(w, move_def(w, "guard_break").total());
	EXPECT_EQ(count(rest, EV_HIT), 0) << "a miss heals too";
}

TEST(Heal, CappedAtMax) {
	World w = far_dummy();
	set_hp(w, P, 900);
	press(w, P, CMD_SKILL_E);
	const std::vector<Event> ev = steps(w, heal_frame(w));
	ASSERT_EQ(count(ev, EV_HEAL), 1);
	EXPECT_EQ(first(ev, EV_HEAL)->value, 100);
	EXPECT_EQ(actor(w, P).hp, 1000);
}

// A grunt's slash (20, no reaction) in the windup: no heal, no timer spent; the swing goes on.
TEST(Heal, AHitInTheWindupCancelsTheHealNotTheSwing) {
	World w = make_custom_world({heal_guard_break()}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"player", "grunt"});
	place(w, P, 0, 0, 0, 1); // facing away from the grunt
	place(w, G, 0, -1.6f, 0, 1);
	set_hp(w, P, 500);
	press(w, G, CMD_LIGHT);
	steps(w, 4);
	press(w, P, CMD_SKILL_E); // the slash lands on guard break frame 9, in its windup
	std::vector<Event> ev;
	int last_frame = 0;
	for (int i = 0; i < 40; ++i) {
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
		if (actor(w, P).move == move_id(w, "guard_break")) {
			last_frame = actor(w, P).move_frame;
		}
	}
	ASSERT_EQ(count(ev, EV_HIT, G), 1);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).heal_cooldown, 0) << "no timer spent";
	EXPECT_EQ(actor(w, P).hp, 480);
	EXPECT_GT(last_frame, move_def(w, "guard_break").last_active()) << "the swing went on";
}

// A second E after the skill cooldown swings without healing; 20 s after the first heal it heals again.
TEST(Heal, ItsOwnTwentySecondTimer) {
	World w = far_dummy();
	set_hp(w, P, 500);
	press(w, P, CMD_SKILL_E);
	steps(w, heal_frame(w));
	ASSERT_EQ(actor(w, P).hp, 750);
	const int skill_cooldown = move_def(w, "guard_break").cooldown_frames;
	steps(w, skill_cooldown);
	ASSERT_EQ(actor(w, P).cooldown[move_id(w, "guard_break")], 0);
	set_hp(w, P, 500);
	press(w, P, CMD_SKILL_E);
	std::vector<Event> ev = steps(w, heal_frame(w));
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 1) << "E always swings when the guard break is ready";
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).hp, 500);
	EXPECT_EQ(actor(w, P).heal_cooldown, 1200 - skill_cooldown - heal_frame(w));
	steps(w, actor(w, P).heal_cooldown);
	ASSERT_EQ(actor(w, P).heal_cooldown, 0);
	press(w, P, CMD_SKILL_E);
	ev = steps(w, heal_frame(w));
	EXPECT_EQ(count(ev, EV_HEAL), 1);
	EXPECT_EQ(actor(w, P).hp, 750);
}
