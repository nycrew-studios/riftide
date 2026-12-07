// The combat stance (#497, poses/actors.json combat_stance_ticks): World::in_combat() rises on an attack or a
// block start and on a hit dealt, taken or blocked, holds through a fight and drops combat_stance_ticks after
// the last one; a dodge or a jump does not raise it, a KO drops it, a kind without the field never has it.
// The tick it reads sits outside the checksum, so it moves no committed script.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt, spawned second

World with_grunt() {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"player", "grunt"});
}

int window(const World &w, int a) {
	return kind_of(w, a).combat_stance_ticks;
}

// Steps until `a` leaves combat (at most `limit` ticks) and returns the tick it reads false on, 0 if it never did.
uint64_t steps_until_out(World &w, int a, int limit) {
	for (int i = 0; i < limit; ++i) {
		step1(w);
		if (!w.in_combat(a)) {
			return w.tick();
		}
	}
	return 0;
}

} // namespace

TEST(CombatStance, DataLoads) {
	World w = make_world({"player", "dummy", "grunt", "grunt_elite"});
	EXPECT_EQ(window(w, 0), 300) << "5 s at 60 Hz";
	EXPECT_EQ(window(w, 1), 0) << "the dummy: never in combat";
	EXPECT_EQ(window(w, 2), 300);
	EXPECT_EQ(window(w, 3), 300) << "the elite inherits the grunt's";
	for (int a = 0; a < 4; ++a) {
		EXPECT_FALSE(w.in_combat(a)) << a;
	}
}

// Light 1 swung at nothing: in combat from its start tick, out exactly 300 ticks later.
TEST(CombatStance, AnAttackRaisesItAndItDrops300TicksLater) {
	World w = make_world();
	face_off(w, 10.0f);
	press(w, P, CMD_LIGHT);
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_MOVE_START, P), 1);
	const uint64_t start = w.tick();
	EXPECT_TRUE(w.in_combat(P));
	EXPECT_FALSE(w.in_combat(D)) << "nothing touched the dummy";
	EXPECT_EQ(steps_until_out(w, P, 400), start + 300);
	EXPECT_EQ(actor(w, P).move, -1);
}

// A grunt's slash on a player who never attacked: the player is in combat from the hit tick, the grunt from its
// slash's start; both drop 300 ticks after the hit.
TEST(CombatStance, AHitTakenRaisesItOnTheTarget) {
	World w = with_grunt();
	face_off(w, 1.6f);
	press(w, G, CMD_LIGHT);
	step1(w);
	EXPECT_TRUE(w.in_combat(G)) << "the slash started";
	EXPECT_FALSE(w.in_combat(P));
	uint64_t hit = 0;
	for (int i = 0; i < 60 && hit == 0; ++i) {
		const std::vector<Event> ev = step1(w);
		if (const Event *e = first(ev, EV_HIT)) {
			EXPECT_EQ(e->other, P);
			hit = e->tick;
		} else {
			EXPECT_FALSE(w.in_combat(P)) << "not before the hit, tick " << w.tick();
		}
	}
	ASSERT_GT(hit, 0u);
	EXPECT_TRUE(w.in_combat(P));
	EXPECT_EQ(steps_until_out(w, P, 400), hit + 300);
	EXPECT_FALSE(w.in_combat(G)) << "the grunt's last combat tick is the same hit";
}

// Light 1 on the dummy every 200 ticks, five times: in combat on every tick of the fight (each swing and hit
// refreshes it before the 300 run out), out 300 ticks after the last hit.
TEST(CombatStance, HoldsThroughAFightAndDropsAfterTheLastHit) {
	World w = make_world();
	face_off(w, 1.0f);
	uint64_t last_hit = 0;
	for (int round = 0; round < 5; ++round) {
		face_off(w, 1.0f);
		press(w, P, CMD_LIGHT);
		for (int i = 0; i < 200; ++i) {
			const std::vector<Event> ev = step1(w);
			if (const Event *e = first(ev, EV_HIT, P)) {
				last_hit = e->tick;
			}
			EXPECT_TRUE(w.in_combat(P)) << "round " << round << ", tick " << w.tick();
		}
	}
	ASSERT_GT(last_hit, 800u) << "the fifth swing hit";
	EXPECT_FALSE(w.in_combat(D)) << "a kind without combat_stance_ticks";
	EXPECT_EQ(steps_until_out(w, P, 400), last_hit + 300);
}

// A raised block is combat; a dodge and a jump are not.
TEST(CombatStance, ABlockRaisesItADodgeOrAJumpDoesNot) {
	World w = make_world();
	face_off(w, 10.0f);
	press(w, P, CMD_DODGE_BACK);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
	steps(w, 60);
	press(w, P, CMD_JUMP);
	step1(w);
	EXPECT_GE(actor(w, P).move, 0) << "the jump started";
	steps(w, 90);
	EXPECT_FALSE(w.in_combat(P));
	press(w, P, CMD_GUARD);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_TRUE(w.in_combat(P));
}

// A KO'd actor is out of combat, and comes back from its respawn out of it.
TEST(CombatStance, AKoDropsIt) {
	World w = with_grunt();
	face_off(w, 10.0f);
	press(w, G, CMD_LIGHT);
	step1(w);
	ASSERT_TRUE(w.in_combat(G));
	State s = w.snapshot();
	s.actors[G].ko = 1;
	w.restore(s);
	EXPECT_FALSE(w.in_combat(G));
	steps(w, kind_of(w, G).respawn_frames + 1);
	ASSERT_EQ(actor(w, G).ko, 0) << "respawned";
	EXPECT_FALSE(w.in_combat(G));
	EXPECT_EQ(w.state().last_combat_tick[G], 0);
}

// The combat tick changes no checksum: two states that differ only there hash the same, and a fight's
// checksum is the one the same fight gives with the tick wiped every step.
TEST(CombatStance, OutsideTheChecksum) {
	World a = make_world();
	World b = make_world();
	face_off(a, 1.0f);
	face_off(b, 1.0f);
	press(a, P, CMD_LIGHT);
	press(b, P, CMD_LIGHT);
	for (int i = 0; i < 60; ++i) {
		a.step();
		b.step();
		State s = b.snapshot();
		for (int32_t &t : s.last_combat_tick) {
			t = 0;
		}
		b.restore(s);
		ASSERT_EQ(a.checksum(), b.checksum()) << "tick " << a.tick();
	}
	EXPECT_TRUE(a.in_combat(P));
	EXPECT_FALSE(b.in_combat(P));
}
