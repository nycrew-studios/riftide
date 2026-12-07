// The Assassin (#1759): the four-hit dagger chain, Vanish (the archer module's Camouflage as her stealth), the
// ambush out of it, the backstab from behind, the knives that build no precision, and her bar's skills.
#include "test_util.h"

#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int A = 0; // the Assassin
constexpr int D = 1; // the dummy

// Puts the dummy `ahead` m in front of the Assassin (who faces -z), turned toward her or away from her.
void place(World &w, Real ahead, bool dummy_faces_her) {
	State st = w.snapshot();
	st.actors[A].pos = Vec3{0, 0, 0};
	st.actors[D].pos = Vec3{0, 0, -ahead};
	st.actors[D].face_x = 0;
	st.actors[D].face_z = dummy_faces_her ? Real(1) : Real(-1);
	w.restore(st);
}

// The damage of the Assassin's first hit within `ticks`, or -1.
int first_hit(World &w, int ticks) {
	for (int t = 0; t < ticks; ++t) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == A && e.other == D) {
				return e.value;
			}
		}
	}
	return -1;
}

} // namespace

TEST(AssassinClass, FourHitDaggerChainLoops) {
	World w = make_world({"z_assassin", "dummy"});
	place(w, Real(1.4), true);
	press(w, A, CMD_LIGHT);
	press(w, A, CMD_LIGHT_HOLD);
	std::vector<std::string> started;
	for (int t = 0; t < 400; ++t) {
		for (const Event &e : step1(w)) {
			if (e.actor == A && e.type == EV_MOVE_START) {
				started.push_back(w.data().moves[e.move].name);
			}
		}
	}
	// zzzz_as_5 is the air attack (from a jump), not a step of the chain.
	const std::vector<std::string> expected = {"zzzz_as_1", "zzzz_as_2", "zzzz_as_3", "zzzz_as_4", "zzzz_as_1"};
	ASSERT_GE(started.size(), expected.size());
	for (size_t i = 0; i < expected.size(); ++i) {
		EXPECT_EQ(started[i], expected[i]) << "stage " << i;
	}
}

TEST(AssassinClass, VanishHidesAndHastesHerAndTheFirstAttackBreaksIt) {
	World w = make_world({"z_assassin", "grunt"});
	State st = w.snapshot();
	st.actors[A].pos = Vec3{0, 0, 4.0f};
	st.actors[1].pos = Vec3{0, 0, -6.0f};
	w.restore(st);
	press(w, A, CMD_SKILL_E);
	step1(w);
	EXPECT_EQ(w.state().actors[A].move, w.data().find_move("zzzz_as_vanish"));
	EXPECT_EQ(w.archer_state().actors[A].camo_ticks, 240);
	EXPECT_EQ(w.archer_speed_permille(A), 1300);
	EXPECT_EQ(w.archer_sight_permille(A), 150);
	for (int t = 0; t < 30; ++t) {
		step1(w);
	}
	EXPECT_EQ(w.state().actors[1].brain_state, BRAIN_IDLE) << "10 m away and vanished: the grunt never sees her";
	press(w, A, CMD_LIGHT);
	step1(w);
	EXPECT_EQ(w.archer_state().actors[A].camo_ticks, 0);
}

TEST(AssassinClass, AmbushOutOfVanishDealsDoubleOnce) {
	World plain = make_world({"z_assassin", "dummy"});
	place(plain, Real(1.4), true);
	press(plain, A, CMD_LIGHT);
	const int base = first_hit(plain, 40);
	ASSERT_GT(base, 0);

	World w = make_world({"z_assassin", "dummy"});
	place(w, Real(1.4), true);
	press(w, A, CMD_SKILL_E);
	for (int t = 0; t < 20; ++t) {
		step1(w);
	}
	press(w, A, CMD_LIGHT);
	EXPECT_EQ(first_hit(w, 40), base * 2) << "the first melee hit out of Vanish";
	EXPECT_EQ(w.archer_state().actors[A].precision_stacks, 0) << "spent";
	for (int t = 0; t < 120; ++t) { // the chain's first stroke plays out: the next press opens the chain again
		step1(w);
	}
	press(w, A, CMD_LIGHT);
	EXPECT_EQ(first_hit(w, 40), base) << "the next one is plain";
}

TEST(AssassinClass, BackstabDealsHalfAsMuchAgainFromBehind) {
	World front = make_world({"z_assassin", "dummy"});
	place(front, Real(1.4), true);
	press(front, A, CMD_LIGHT);
	const int faced = first_hit(front, 20);
	ASSERT_GT(faced, 0);

	World back = make_world({"z_assassin", "dummy"});
	place(back, Real(1.4), false);
	press(back, A, CMD_LIGHT);
	EXPECT_EQ(first_hit(back, 20), faced * 3 / 2);
}

TEST(AssassinClass, FanOfKnivesThrowsFiveAndBuildsNoPrecision) {
	World w = make_world({"z_assassin", "dummy"});
	place(w, Real(4.0), true);
	press(w, A, CMD_SKILL_SQ);
	int thrown = 0, hits = 0;
	for (int t = 0; t < 40; ++t) {
		for (const Event &e : step1(w)) {
			thrown += e.type == EV_PROJECTILE && e.actor == A;
			hits += e.type == EV_HIT && e.actor == A;
		}
	}
	EXPECT_EQ(thrown, 5);
	EXPECT_GE(hits, 1);
	EXPECT_EQ(w.archer_state().actors[A].precision_stacks, 0);
}

TEST(AssassinClass, HerBarBindsOnlyHerSkills) {
	World w = make_world({});
	Loadout mine;
	mine.has_skill_bar = true;
	const char *bar[] = {"zzzz_as_cripple", "zzzz_as_rise", "zzzz_as_plunge"}; // Q, E, R (P3a)
	for (int s = 0; s < kActiveSlots; ++s) {
		mine.skill_bar[s] = w.data().find_move(bar[s]);
	}
	EXPECT_GE(w.spawn("z_assassin", -1, mine), 0) << w.last_error();
	Loadout other;
	other.has_skill_bar = true;
	other.skill_bar[0] = w.data().find_move("zzz_ar_camo");
	EXPECT_EQ(w.spawn("z_assassin", -1, other), -1);
	Loadout steal;
	steal.has_skill_bar = true;
	steal.skill_bar[0] = w.data().find_move("zzzz_as_execute");
	EXPECT_EQ(w.spawn("z_archer", -1, steal), -1);
}
