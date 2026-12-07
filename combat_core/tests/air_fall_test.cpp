// Nothing hangs in the air (Hiran 2026-11-21: "the characters stay stuck in the air and can't come down"): a body in
// the air that no jump, drop or reaction carries falls under the arena's gravity and lands, and while airborne only a
// move that carries the body starts (a ground move waits in the buffer for the landing).
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

void lift(World &w, int a, Real y) {
	State s = w.snapshot();
	s.actors[a].pos.y = y;
	w.restore(s);
}

bool carries(const MoveDef &md) {
	return md.drop.enabled || (md.jump.enabled && md.jump.in_air);
}

} // namespace

TEST(AirFall, AnIdleBodyInTheAirFallsAndLandsWhereItStood) {
	World w = make_world({"z_spear", "dummy"});
	place(w, P, 0, 0, 0, -1);
	lift(w, P, Real(1.65));
	const int bound = 120;
	int landed = -1;
	for (int t = 1; t <= bound && landed < 0; ++t) {
		step1(w);
		if (actor(w, P).pos.y <= 0) {
			landed = t;
		}
	}
	ASSERT_GT(landed, 0) << "still in the air after " << bound << " ticks";
	steps(w, 30);
	EXPECT_EQ(actor(w, P).pos.y, 0);
	EXPECT_EQ(actor(w, P).vel.y, 0);
	EXPECT_EQ(actor(w, P).pos.x, 0);
	EXPECT_EQ(actor(w, P).pos.z, 0);
}

TEST(AirFall, ALightPressedWhileFallingStartsOnTheLanding) {
	World w = make_world({"z_spear", "dummy"});
	place(w, P, 0, 0, 0, -1);
	lift(w, P, Real(1.65));
	int started = -1;
	for (int t = 1; t <= 120 && started < 0; ++t) {
		if (t % 4 == 1) {
			press(w, P, CMD_LIGHT);
		}
		for (const Event &e : step1(w)) {
			if (e.type == EV_MOVE_START && e.actor == P) {
				started = e.move;
				EXPECT_EQ(actor(w, P).pos.y, 0) << "the light started in the air on tick " << t;
			}
		}
	}
	EXPECT_EQ(started, move_id(w, "zzzz_sp_1"));
}

// Every class's air attack, then left mouse mashed: the body comes down, and nothing that cannot carry it starts in
// the air (the classes' air combos list their ground chain and skills in their late cancels).
TEST(AirFall, EveryClassComesDownFromItsAirAttackWithLightMashed) {
	for (const char *kind : {"player", "wizard", "z_archer", "z_assassin", "z_spear"}) {
		World w = make_world({kind, "dummy"});
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, -2.4f, 0, 1);
		press(w, P, CMD_JUMP);
		int last_air = 0;
		for (int t = 1; t <= 300; ++t) {
			if (t >= 15 && t <= 240 && t % 8 == 0) {
				press(w, P, CMD_LIGHT);
			}
			for (const Event &e : step1(w)) {
				if (e.type == EV_MOVE_START && e.actor == P && actor(w, P).pos.y > 0) {
					EXPECT_TRUE(carries(w.data().moves[e.move]))
							<< kind << ": " << w.data().moves[e.move].name << " started in the air on tick " << t;
				}
			}
			if (actor(w, P).pos.y > 0) {
				last_air = t;
			}
		}
		EXPECT_GT(last_air, 0) << kind << " never left the ground";
		EXPECT_LT(last_air, 200) << kind << " still in the air on tick " << last_air;
	}
}
