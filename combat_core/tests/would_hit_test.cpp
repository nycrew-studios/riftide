// World::would_hit (#134, #532): the HUD crosshair's red. Light 1, started now from where the player stands
// and faces, against the other actors' hurtboxes along the move's own root motion. The cases game/tests/run.gd
// checked on the HUD's GDScript copy, plus agreement with the hit the sim then scores.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// The player at its spawn (0, 2) facing -Z; the dummy `ahead` metres in front and `right` metres to the right.
void put_dummy(World &w, Real right, Real ahead) {
	place(w, P, 0, 2, 0, -1);
	place(w, D, right, 2 - ahead, 0, 1);
}

// How far forward light_1's root motion has carried the player by the last frame of its arc, stepped in the sim.
Real travel_at_arc_end(int last) {
	World w = make_real_world();
	place(w, P, 0, 2, 0, -1);
	place(w, D, 0, 7, 0, 1); // 5 m behind
	press(w, P, CMD_LIGHT);
	for (int i = 0; i < 60; ++i) {
		step1(w);
		if (actor(w, P).move == move_id(w, "light_1") && actor(w, P).move_frame == last) {
			return 2 - actor(w, P).pos.z;
		}
	}
	ADD_FAILURE() << "light_1 never reached frame " << last;
	return 0;
}

// Straight ahead, where light_1 stops reaching a dummy: its arc's outer radius, the root motion by the arc's
// last frame and the dummy's hurtbox radius.
Real light1_reach(const World &w) {
	const HitboxDef &arc = move_def(w, "light_1").hitboxes[0];
	return arc.radius + travel_at_arc_end(arc.frames.last) + kind_of(w, D).hurt_radius;
}

} // namespace

TEST(WouldHit, Light1ReachAndAngles) {
	World w = make_real_world();
	const int light = move_id(w, "light_1");
	const HitboxDef &arc = move_def(w, "light_1").hitboxes[0];
	ASSERT_EQ(arc.shape, Shape::Arc);
	const Real reach = light1_reach(w);
	struct Case {
		Real right;
		Real ahead;
		bool hit;
		const char *what;
	};
	const Case cases[] = {
			{0, 1.6f, true, "1.6 m straight ahead"},
			{0, reach - 0.02f, true, "just inside arc + root motion + hurtbox"},
			{0, reach + 0.02f, false, "just past it"},
			{0, reach + 0.5f, false, "0.5 m past it"},
			{-1.9f, 0.2f, false, "1.9 m away, 84 deg left (outside [-70, 70])"},
			{0, -1.0f, false, "1 m behind"},
	};
	for (const Case &c : cases) {
		put_dummy(w, c.right, c.ahead);
		EXPECT_EQ(w.would_hit(P, light, 0), c.hit) << c.what << " (reach " << reach << " m)";
	}
}

TEST(WouldHit, SpawnIsOutOfReach) {
	World w = make_real_world();
	EXPECT_NEAR(dist_xz(w, P, D), 6.0f, 1e-4f);
	EXPECT_FALSE(w.would_hit(P, move_id(w, "light_1"), 0)) << "the dummy 6 m away: white";
}

TEST(WouldHit, SlackWidensTheHurtbox) {
	World w = make_real_world();
	const int light = move_id(w, "light_1");
	put_dummy(w, 0, light1_reach(w) + 0.1f);
	EXPECT_FALSE(w.would_hit(P, light, 0));
	EXPECT_TRUE(w.would_hit(P, light, 0.15f));
}

TEST(WouldHit, SkipsSelfKoAndUnknownMoves) {
	World w = make_real_world();
	const int light = move_id(w, "light_1");
	put_dummy(w, 0, 1.6f);
	EXPECT_TRUE(w.would_hit(P, light, 0));
	EXPECT_FALSE(w.would_hit(P, -1, 0)) << "unknown move";
	EXPECT_FALSE(w.would_hit(P, static_cast<int>(w.data().moves.size()), 0)) << "unknown move";
	EXPECT_FALSE(w.would_hit(-1, light, 0)) << "unknown actor";
	set_hp(w, D, 0);
	EXPECT_FALSE(w.would_hit(P, light, 0)) << "a KO'd body has no hurtbox";
	World alone = make_real_world({"player"});
	EXPECT_FALSE(alone.would_hit(P, move_id(alone, "light_1"), 0)) << "nobody else: never itself";
}

// Read-only: the state and checksum stay, and the answer is the hit the sim scores when Light 1 starts now.
TEST(WouldHit, AgreesWithTheSimsHitAndChangesNothing) {
	const Real reach = light1_reach(make_real_world());
	const Real ahead[] = {1.6f, reach - 0.05f, reach + 0.05f, reach + 0.5f};
	for (Real a : ahead) {
		World w = make_real_world();
		put_dummy(w, 0, a);
		const uint64_t before = w.checksum();
		const bool red = w.would_hit(P, move_id(w, "light_1"), 0);
		EXPECT_EQ(w.checksum(), before) << "a query only reads";
		press(w, P, CMD_LIGHT);
		const std::vector<Event> ev = steps(w, 60);
		EXPECT_EQ(count(ev, EV_HIT, P) > 0, red) << a << " m ahead";
	}
}

namespace {

// The player 1.6 m in front of actor `a` wherever it now stands, facing it: well inside light_1's reach.
void stand_before(World &w, int a) {
	place(w, P, actor(w, a).pos.x, actor(w, a).pos.z + 1.6f, 0, -1);
}

} // namespace

// #638: a body getting up with getup_invulnerable (#587) has no hurtbox, so the crosshair stays white through
// the whole get-up, as check_hits misses it, and goes red on the first tick it is up.
TEST(WouldHit, SkipsAGetUpThatCantBeHit) {
	World w = make_real_world();
	const int light = move_id(w, "light_1");
	ASSERT_TRUE(reaction_def(w, "knockdown").getup_invulnerable);
	put_dummy(w, 0, 1.6f);
	force(w, D, "knockdown");
	for (int t = 0; t < 300 && actor(w, D).react_phase != RP_GETUP; ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_GETUP);
	int getup_ticks = 0;
	for (int t = 0; t < 300 && actor(w, D).react_phase == RP_GETUP; ++t) {
		stand_before(w, D);
		EXPECT_FALSE(w.would_hit(P, light, 0)) << "get-up tick " << getup_ticks;
		++getup_ticks;
		step1(w);
	}
	EXPECT_GE(getup_ticks, reaction_def(w, "knockdown").getup_frames) << "the whole get-up was seen";
	ASSERT_EQ(actor(w, D).react_phase, RP_NONE);
	stand_before(w, D);
	EXPECT_TRUE(w.would_hit(P, light, 0)) << "up again: red";
}

// #638: a hidden level monster still asleep (#191) has no hurtbox; asleep in the open, or woken, it counts.
TEST(WouldHit, SkipsAHiddenSleeper) {
	World w = make_real_world();
	const int light = move_id(w, "light_1");
	put_dummy(w, 0, 1.6f);
	const auto set_level = [&w](int32_t flags, int32_t wake) {
		State s = w.snapshot();
		s.actors[D].level_flags = flags;
		s.actors[D].wake = wake;
		w.restore(s);
	};
	set_level(LEVEL_HIDDEN, WAKE_ASLEEP);
	EXPECT_FALSE(w.would_hit(P, light, 0)) << "a hidden sleeper: white";
	set_level(0, WAKE_ASLEEP);
	EXPECT_TRUE(w.would_hit(P, light, 0)) << "asleep in the open: red";
	set_level(LEVEL_HIDDEN, WAKE_AWAKE);
	EXPECT_TRUE(w.would_hit(P, light, 0)) << "woken: red";
}

// #638 (Pablo, 2026-11-11): dodge frames are an evade, not a missing hurtbox, so a dodging foe keeps the red.
TEST(WouldHit, ADodgeStillCounts) {
	World w = make_real_world({"player", "player"});
	set_team(w, D, 2);
	const int light = move_id(w, "light_1");
	put_dummy(w, 0, 1.6f);
	press(w, D, CMD_DODGE_BACK);
	for (int t = 0; t < 30 && !w.invulnerable(D); ++t) {
		step1(w);
	}
	ASSERT_TRUE(w.invulnerable(D)) << "the dodge's invulnerable frames";
	stand_before(w, D);
	EXPECT_FALSE(w.hurtbox(D).active);
	EXPECT_TRUE(w.would_hit(P, light, 0));
}
