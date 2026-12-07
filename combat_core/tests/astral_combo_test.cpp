// Astral Cataclysm (the Wizard's light chain: the 9CG Mage pack's Combo_Attack_01, four casts) & cast_walk_permille
// tests.
#include "test_util.h"

#include "combat/data.h"

#include <cmath>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

const char *const kChain[4] = {"staff_1", "staff_2", "staff_3", "z_staff_4"};

World wizard_world() {
	return make_world({"wizard", "dummy"});
}

// Presses LIGHT each tick until the chain's next cast starts (or `limit` ticks pass); true when `next` started.
bool chain_into(World &w, const char *next, int limit) {
	for (int i = 0; i < limit; ++i) {
		press(w, P, CMD_LIGHT);
		step1(w);
		if (actor(w, P).move == move_id(w, next)) {
			return true;
		}
	}
	return false;
}

} // namespace

TEST(AstralCombo, FourCastSequenceBuffersAndLoopsIntoHitOne) {
	World w = wizard_world();
	face_off(w, 8.0f);
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, 0, 0, 0));
	// Hold LIGHT_HOLD across the four casts plus the loop back into staff_1.
	press(w, P, CMD_LIGHT);
	press(w, P, CMD_LIGHT_HOLD);
	std::vector<std::string> started;
	int projectiles_spawned = 0;
	int hits_landed = 0;
	uint64_t t_first = 0;
	uint64_t t_loop = 0;
	for (int tick = 0; tick < 600 && started.size() < 5; ++tick) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_MOVE_START && e.actor == P) {
				const std::string name = w.data().moves[e.move].name;
				if (started.empty()) {
					t_first = e.tick;
				}
				if (started.size() == 4) {
					t_loop = e.tick;
				}
				started.push_back(name);
			} else if (e.type == EV_PROJECTILE && e.actor == P) {
				++projectiles_spawned;
			} else if (e.type == EV_HIT && e.actor == P) {
				++hits_landed;
			}
		}
	}
	ASSERT_EQ(started.size(), 5u);
	for (int k = 0; k < 4; ++k) {
		EXPECT_EQ(started[k], kChain[k]) << "cast " << (k + 1);
	}
	EXPECT_EQ(started[4], "staff_1") << "loops back to Hit 1 when held/chained";
	// Three single bolts and Twin Comets' two.
	EXPECT_GE(projectiles_spawned, 5);
	EXPECT_GE(hits_landed, 4);
	// The four casts on the wizard's own timing (the pack's takes fitted onto it), each chaining early into the next.
	const uint64_t span = t_loop - t_first;
	EXPECT_GE(span, 40u);
	EXPECT_LE(span, 120u);
}

TEST(AstralCombo, CastingWhileStrafingPreservesAimAndTranslatesWizard) {
	World w = wizard_world();
	place(w, P, 0, 2);
	place(w, D, 0, -4);
	// Strafe right (+X) while camera aims straight down -Z (yaw 0).
	for (int tick = 0; tick < 90; ++tick) {
		ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 1.0f, 0.0f, 0.0f, 0.0f));
		if (tick == 0 || tick == 16 || tick == 34) {
			press(w, P, CMD_LIGHT);
		}
		step1(w);
		if (actor(w, P).move >= 0) {
			EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-4f) << "aim stays locked down -Z while strafing";
			EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-4f);
		}
	}
	EXPECT_GT(actor(w, P).pos.x, 2.5f) << "Wizard strafed +X continuously while casting";
}

TEST(AstralCombo, MissedInputAndDodgeInterruptResetComboToHitOne) {
	World w = wizard_world();
	face_off(w, 8.0f);
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, 0, 0, 0));
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "staff_1"));
	ASSERT_TRUE(chain_into(w, "staff_2", 120));
	// Let staff_2 expire completely with no input -> next click must start staff_1.
	for (int i = 0; i < 300 && actor(w, P).move >= 0; ++i) {
		step1(w);
	}
	ASSERT_EQ(actor(w, P).move, -1);
	press(w, P, CMD_LIGHT);
	step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "staff_1")) << "missed input resets chain to Hit 1";

	// Advance into staff_2 again, then dodge-cancel mid-cast -> dodge fires immediately and next click resets to Hit 1.
	ASSERT_TRUE(chain_into(w, "staff_2", 120));
	steps(w, 3);
	press(w, P, CMD_DODGE_LEFT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "dodge")) << "dodge cancels cast immediately";
	steps(w, move_def(w, "dodge").total());
	press(w, P, CMD_LIGHT);
	step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "staff_1")) << "dodge cancel resets chain safely to Hit 1";
}
