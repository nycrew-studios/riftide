// Juggles: each grounded hit on an airborne target lifts it, gravity grows
// with every juggle hit, and lift stops after max_lift_hits extra hits. A
// knockdown ends the juggle: the target slams down (#433).
#include "test_util.h"

#include <algorithm>

using namespace combat;
using namespace combat::test;

namespace {

World juggle_world() {
	// A 1-frame probe with no hit-stop, so velocities can be read tick by tick.
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, bind("SKILL_SE", "probe"), {"player", "dummy"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, -1, 0, 1);
	return w;
}

// Vertical speed the target would have after the next tick without a hit.
Real next_vel_without_hit(const World &w) {
	World copy = w;
	copy.step();
	return actor(copy, D).vel.y;
}

// The juggle world plus a knockdown probe on SKILL_SR with the knockdown's hit-stop.
World slam_world() {
	World w = make_custom_world({probe_move("probe", "flinch", 0), probe_move("kd_probe", "knockdown", 5)},
			[](json &a) {
				bind("SKILL_SE", "probe")(a);
				bind("SKILL_SR", "kd_probe")(a);
			},
			{"player", "dummy"});
	place(w, P, 0, 0, 0, -1); // hits push along the player's facing: toward -Z
	place(w, D, 0, -1, 0, 1);
	return w;
}

struct Slam {
	int fall_ticks = 0;  // after the hit-stop, up to the first ground contact
	int bounces = 0;
	Real push_x = 0;     // from the hit to the first ground contact
	Real push_z = 0;
	int down_ticks = 0;  // after the landing
	int getup_ticks = 0;
	bool ended = false;
};

// The knockdown probe on the airborne dummy, then its fall, bounce, down and get-up.
Slam knock_down_in_the_air(World &w) {
	Slam r;
	press(w, P, CMD_SKILL_SR);
	auto ev = step1(w);
	const Event *hit = first(ev, EV_HIT);
	EXPECT_NE(hit, nullptr);
	if (hit == nullptr) {
		return r;
	}
	EXPECT_EQ(hit->detail, HIT_JUGGLE) << "#427's AIR ATTACK keys on it";
	EXPECT_EQ(hit->reaction, reaction_id(w, "knockdown"));
	EXPECT_EQ(actor(w, D).react_phase, RP_KD_AIR);
	EXPECT_EQ(actor(w, D).juggle_hits, 0) << "the juggle ends";
	const Vec3 at_hit = actor(w, D).pos;
	for (int t = 0; t < 30 && actor(w, D).freeze > 0; ++t) {
		step1(w);
	}
	bool landed = false;
	for (int t = 0; t < 400 && !r.ended; ++t) {
		ev = step1(w);
		const ActorState &s = actor(w, D);
		if (r.bounces == 0) {
			++r.fall_ticks;
		}
		if (count(ev, EV_BOUNCE, D) > 0 && r.bounces == 0) {
			r.push_x = s.pos.x - at_hit.x;
			r.push_z = s.pos.z - at_hit.z;
		}
		r.bounces += count(ev, EV_BOUNCE, D);
		if (count(ev, EV_REACTION_END, D) > 0) {
			r.ended = true;
		} else if (landed && s.react_phase == RP_DOWN) {
			++r.down_ticks;
		} else if (landed && s.react_phase == RP_GETUP) {
			++r.getup_ticks;
		}
		landed = landed || count(ev, EV_LAND, D) > 0;
	}
	return r;
}

void expect_knockdown_after_the_fall(const World &w, const Slam &r) {
	const ReactionDef &rd = reaction_def(w, "knockdown");
	EXPECT_LE(r.fall_ticks, rd.arc_frames) << "lands within the knockdown's arc frames";
	EXPECT_EQ(r.bounces, 1);
	EXPECT_NEAR(r.push_z, -rd.knockback_m, 0.05f) << "the knockdown's push over the fall";
	EXPECT_NEAR(r.push_x, 0.0f, 1e-4f);
	EXPECT_EQ(r.down_ticks, rd.down_frames) << "lies the knockdown's down frames, not the launch's";
	EXPECT_EQ(r.getup_ticks, rd.getup_frames);
	EXPECT_TRUE(r.ended);
}

} // namespace

TEST(Juggle, LiftForTheFirstThreeExtraHitsOnly) {
	World w = juggle_world();
	const JuggleDef &j = w.data().reactions.juggle;
	force(w, D, "launch");
	step1(w);
	ASSERT_EQ(actor(w, D).react_phase, RP_AIR);
	for (int hit = 1; hit <= j.max_lift_hits + 2; ++hit) {
		SCOPED_TRACE(hit);
		steps(w, 3);
		const Real without = next_vel_without_hit(w);
		press(w, P, CMD_SKILL_SE);
		auto ev = step1(w);
		ASSERT_EQ(count(ev, EV_HIT), 1);
		EXPECT_EQ(first(ev, EV_HIT)->detail, HIT_JUGGLE);
		EXPECT_EQ(actor(w, D).juggle_hits, hit);
		const Real with = actor(w, D).vel.y;
		if (hit <= j.max_lift_hits) {
			EXPECT_FLOAT_EQ(with, std::max(without, 0.0f) + j.lift_mps);
		} else {
			EXPECT_FLOAT_EQ(with, without) << "no lift after " << j.max_lift_hits << " extra hits";
		}
	}
}

TEST(Juggle, GravityGrowsWithEveryJuggleHit) {
	World w = juggle_world();
	const JuggleDef &j = w.data().reactions.juggle;
	force(w, D, "launch");
	step1(w);
	const Real g0 = actor(w, D).air_gravity;
	EXPECT_FLOAT_EQ(g0, w.data().arena.gravity) << "launches fly under the arena's one gravity (#96)";
	for (int hit = 1; hit <= 4; ++hit) {
		press(w, P, CMD_SKILL_SE);
		step1(w);
		if (actor(w, D).apex_hold > 0 || actor(w, D).react_phase != RP_AIR) {
			break;
		}
		const Real before = actor(w, D).vel.y;
		step1(w);
		if (actor(w, D).apex_hold > 0 || actor(w, D).react_phase != RP_AIR) {
			break;
		}
		const Real dv = before - actor(w, D).vel.y;
		EXPECT_NEAR(dv, g0 * (1 + j.gravity_per_hit * Real(hit)) / 60.0f, 1e-3f) << "hit " << hit;
	}
}

TEST(Juggle, AirborneTargetLandsAndGetsUpAfterTheCap) {
	World w = juggle_world();
	force(w, D, "launch");
	steps(w, 2);
	for (int hit = 0; hit < 6; ++hit) {
		press(w, P, CMD_SKILL_SE);
		steps(w, 2);
	}
	auto ev = steps(w, 120);
	EXPECT_EQ(count(ev, EV_LAND, D), 1);
	EXPECT_EQ(count(ev, EV_REACTION_END, D), 1);
	EXPECT_EQ(actor(w, D).juggle_hits, 0);
	EXPECT_EQ(actor(w, D).pos.y, 0.0f);
}

TEST(Juggle, AttackerStandsUnderAnAirborneTargetWithoutBeingPushed) {
	World w = juggle_world();
	force(w, D, "launch");
	steps(w, 2);
	// Lift the target above head height and stop its push (a 1.2 m launch alone stays
	// within reach of the attacker's pushbox): this tests the pushbox rule, not the arc.
	State st = w.snapshot();
	st.actors[D].pos = Vec3{0, 2.2f, -1};
	st.actors[D].vel = Vec3{0, 3.0f, 0};
	w.restore(st);
	place(w, P, 0, -1, 0, -1); // directly under the target
	step1(w);
	EXPECT_NEAR(actor(w, P).pos.z, -1.0f, 1e-6f);
	EXPECT_NEAR(actor(w, D).pos.z, -1.0f, 1e-6f);
}

// #433: a knockdown on a launched target slams it down from its peak; a flinch
// before it still lifts (the juggle is unchanged).
TEST(Juggle, AKnockdownSlamsALaunchedTargetDownFromItsPeak) {
	World w = slam_world();
	const JuggleDef &j = w.data().reactions.juggle;
	force(w, D, "launch");
	steps(w, 3);
	ASSERT_EQ(actor(w, D).react_phase, RP_AIR);
	const Real without = next_vel_without_hit(w);
	press(w, P, CMD_SKILL_SE);
	auto ev = step1(w);
	ASSERT_EQ(count(ev, EV_HIT), 1);
	EXPECT_EQ(first(ev, EV_HIT)->detail, HIT_JUGGLE);
	EXPECT_EQ(actor(w, D).juggle_hits, 1);
	EXPECT_FLOAT_EQ(actor(w, D).vel.y, std::max(without, 0.0f) + j.lift_mps) << "a flinch still lifts";
	for (int t = 0; t < 120 && actor(w, D).vel.y > 0; ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_AIR);
	ASSERT_GT(actor(w, D).pos.y, 0.5f) << "at the peak";
	expect_knockdown_after_the_fall(w, knock_down_in_the_air(w));
}

// From any height: above the 2 m the ground knockdown's gravity covers in 12
// frames, the slam's gravity grows so it still lands within them.
TEST(Juggle, AKnockdownSlamsFromAnyHeightWithinTheArcFrames) {
	for (Real h : {0.3f, 1.2f, 3.0f}) {
		SCOPED_TRACE(h);
		World w = slam_world();
		force(w, D, "launch");
		step1(w);
		ASSERT_EQ(actor(w, D).react_phase, RP_AIR);
		State st = w.snapshot();
		st.actors[D].pos.y = h;
		st.actors[D].vel = Vec3{0, 1.0f, 0}; // still rising: the slam drops the upward speed
		w.restore(st);
		expect_knockdown_after_the_fall(w, knock_down_in_the_air(w));
	}
}
