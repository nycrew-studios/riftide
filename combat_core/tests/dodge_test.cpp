// Dodge: i-frames 5-29, stamina cost and regeneration, direction, the step's
// frames, cancels into attacks from frame 30 (#498, #290 Q7; since #2039 the
// Rig v2 sandbox's roll: 35 frames, 3.33 m, settled before its cancels).
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

// The dodge's whole step: the sum of its root motion segments (3.33 m, #2039).
Real step_total(const MoveDef &dodge) {
	Real total = 0;
	for (const RootMotionDef &rm : dodge.root_motion) {
		total += rm.forward;
	}
	return total;
}

// P0 owns a 1-frame probe that hits anything (SKILL_SE); P1 is a second player.
World probe_world() {
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, bind("SKILL_SE", "probe"), {"player", "player"});
	set_team(w, D, 2);
	face_off(w, 1.0f);
	return w;
}

} // namespace

TEST(Dodge, InvulnerableOnFrames5To30Only) {
	const FrameWindow inv = move_def(make_world(), "dodge").invulnerable;
	ASSERT_EQ(inv.first, 5);
	ASSERT_EQ(inv.last, 29);
	for (int f = 1; f <= inv.last + 2; ++f) {
		SCOPED_TRACE(f);
		World w = probe_world();
		hold(w, D, 0, 0, kPi); // P1's camera looks +Z, so "back" is away from P0
		press(w, D, CMD_DODGE_BACK);
		if (f == 1) {
			press(w, P, CMD_SKILL_SE);
		}
		auto ev = step1(w); // dodge frame 1
		for (int t = 2; t <= f; ++t) {
			if (t == f) {
				press(w, P, CMD_SKILL_SE); // probe active on the dodge's frame f
			}
			auto more = step1(w);
			ev.insert(ev.end(), more.begin(), more.end());
		}
		const bool iframe = inv.contains(f);
		EXPECT_EQ(count(ev, EV_HIT), iframe ? 0 : 1);
		EXPECT_EQ(count(ev, EV_EVADE), iframe ? 1 : 0);
		EXPECT_EQ(actor(w, D).stats.dodges_landed, iframe ? 1 : 0);
	}
}

TEST(Dodge, FourDodgesEmptyTheBarAndTheFifthFails) {
	World w = make_world();
	face_off(w, 6);
	const MoveDef &dodge = move_def(w, "dodge");
	const Real max = w.data().kinds[actor(w, P).kind].stamina_max;
	for (int i = 0; i < 4; ++i) {
		press(w, P, CMD_DODGE_LEFT);
		auto ev = step1(w);
		ASSERT_EQ(count(ev, EV_MOVE_START), 1) << "dodge " << i;
		EXPECT_FLOAT_EQ(actor(w, P).stamina, max - dodge.stamina_cost * Real(i + 1));
		steps(w, dodge.total() - 1); // let it finish; regen stays paused (delay 36 > 24)
	}
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 0.0f);
	press(w, P, CMD_DODGE_RIGHT);
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_DODGE_FAILED), 1);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	EXPECT_EQ(actor(w, P).stats.dodges, 4);
	EXPECT_EQ(actor(w, P).stats.dodges_failed, 1);
}

TEST(Dodge, RefusedBelowCostAllowedAtCost) {
	World w = make_world();
	face_off(w, 6);
	set_stamina(w, P, 24.9f);
	State s = w.snapshot();
	s.actors[P].stamina_delay = 100; // keep regen out of the way
	w.restore(s);
	press(w, P, CMD_DODGE_BACK);
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_DODGE_FAILED), 1);
	set_stamina(w, P, 25.0f);
	press(w, P, CMD_DODGE_BACK);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_START), 1);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 0.0f);
}

TEST(Dodge, RegenerationWaits36FramesThenRuns40PerSecond) {
	World w = make_world();
	face_off(w, 6);
	const ActorKindDef &k = w.data().kinds[actor(w, P).kind];
	press(w, P, CMD_DODGE_BACK);
	step1(w); // tick 1: spend
	const Real after = actor(w, P).stamina;
	steps(w, k.stamina_regen_delay); // ticks 2..37: the pause
	EXPECT_FLOAT_EQ(actor(w, P).stamina, after);
	step1(w); // tick 38
	EXPECT_NEAR(actor(w, P).stamina, after + k.stamina_regen_per_s / 60.0f, 1e-4f);
	// Full again after 25 / (40/60) = 37.5 -> 38 ticks of regeneration.
	steps(w, 36); // tick 74
	EXPECT_LT(actor(w, P).stamina, k.stamina_max);
	step1(w); // tick 75
	EXPECT_FLOAT_EQ(actor(w, P).stamina, k.stamina_max);
}

TEST(Dodge, FacesAndTravelsInTheCommandDirection) {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 0, -8); // far away
	const MoveDef &dodge = move_def(w, "dodge");
	const int last = dodge.root_motion.back().frames.last; // 25: the roll's taper stops it there
	const Real total = step_total(dodge);
	EXPECT_NEAR(total, 3.3267f, 1e-3f);
	press(w, P, CMD_DODGE_LEFT); // camera yaw 0: left is -X
	step1(w);
	EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-6f);
	EXPECT_NEAR(actor(w, P).face_z, 0.0f, 1e-6f);
	steps(w, last - 1); // the root motion window ends
	EXPECT_NEAR(actor(w, P).pos.x, -total, 1e-4f);
	EXPECT_NEAR(actor(w, P).pos.z, 0.0f, 1e-6f);
	steps(w, 10);
	EXPECT_NEAR(actor(w, P).pos.x, -total, 1e-4f) << "no drift after the step";

	// Camera turned 90 degrees left (yaw +pi/2 looks down -X): left is +Z.
	World v = make_world();
	place(v, P, 0, 0);
	place(v, D, 8, 0);
	hold(v, P, 0, 0, kPi / 2);
	press(v, P, CMD_DODGE_LEFT);
	steps(v, last);
	EXPECT_NEAR(actor(v, P).pos.x, 0.0f, 1e-4f);
	EXPECT_NEAR(actor(v, P).pos.z, total, 1e-4f);
}

// #290 Q7: an attack pressed (or left mouse held) during the dodge is queued
// (#135) and starts on the dodge's first cancel frame, 30 (#2039: ROLL_RUNOUT_S), exactly.
TEST(Dodge, AnAttackPressedDuringTheDodgeStartsOnFrame30) {
	struct Case {
		const char *what;
		int cmd;
		int pressed_on; // dodge frame (0: the dodge's own tick)
		const char *move;
	};
	const Case cases[] = {
			{"light on frame 2", CMD_LIGHT, 2, "light_1"},
			{"left mouse held through the dodge", CMD_LIGHT_HOLD, 0, "light_1"},
			{"E on frame 3", CMD_SKILL_Q, 3, "gap_closer"}, // the gap closer moved from Q to E (#494)
	};
	for (const Case &c : cases) {
		SCOPED_TRACE(c.what);
		World w = make_world();
		face_off(w, 6);
		const int from = move_def(w, "dodge").cancel[0].frames.first;
		ASSERT_EQ(from, 30);
		press(w, P, CMD_DODGE_BACK);
		if (c.pressed_on == 0) {
			press(w, P, c.cmd);
		}
		std::vector<Event> ev = step1(w); // tick 1 = dodge frame 1
		ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
		for (int f = 2; f <= from; ++f) {
			if (f == c.pressed_on) {
				press(w, P, c.cmd);
			}
			auto more = step1(w); // tick f = dodge frame f
			ev.insert(ev.end(), more.begin(), more.end());
		}
		const auto started = of_type(ev, EV_MOVE_START);
		ASSERT_EQ(started.size(), 2u);
		EXPECT_EQ(started[1].move, move_id(w, c.move));
		EXPECT_EQ(started[1].tick, static_cast<uint64_t>(from));
	}
}

// #498 (#290 Q7): light_1's carry (#256) takes the step the dodge would take on
// its cancel frame into the swing. The Rig v2 roll (#2039) has stopped by then
// (its taper ends on frame 27, the cancels open on 30), so out of a dodge the
// light travels exactly as far as from standing.
TEST(Dodge, LightOneOutOfADodgeCarriesNothing) {
	auto travel = [](bool dodge_first) {
		World w = make_world();
		place(w, P, 0, 0);
		place(w, D, 8, -8); // far away: no hit, no hit-stop
		if (dodge_first) {
			// Forward: the light (no key held) keeps the dash's facing (#98, #390); a back
			// dodge into a forward swing carries nothing, as #292 says.
			press(w, P, CMD_DODGE_FORWARD);
			step1(w);
			press(w, P, CMD_LIGHT); // dodge frame 2: queued until frame 30
			steps(w, move_def(w, "dodge").cancel[0].frames.first - 2);
		}
		const Vec3 before = actor(w, P).pos;
		if (!dodge_first) {
			press(w, P, CMD_LIGHT);
		}
		const std::vector<Event> ev = steps(w, move_def(w, "light_1").total());
		const Event *e = first(ev, EV_MOVE_START, P);
		EXPECT_NE(e, nullptr);
		EXPECT_EQ(e != nullptr ? e->move : -1, move_id(w, "light_1"));
		EXPECT_EQ(e != nullptr ? e->tick : 0u, dodge_first ? 30u : 1u);
		const Real dx = actor(w, P).pos.x - before.x;
		const Real dz = actor(w, P).pos.z - before.z;
		return std::sqrt(dx * dx + dz * dz);
	};
	const Real still = travel(false);
	const Real dodged = travel(true);
	World w = make_world();
	const MoveDef &dodge = move_def(w, "dodge");
	const int from = dodge.cancel[1].frames.first; // 30
	for (const RootMotionDef &rm : dodge.root_motion) {
		EXPECT_LT(rm.frames.last, from) << "the roll has stopped before its cancels";
	}
	EXPECT_NEAR(dodged, still, 1e-4f) << "nothing carries into the swing";
}

TEST(Dodge, ACommandBufferedTooEarlyExpiresBeforeFrame31) {
	World w = make_unqueued_world(); // the plain buffer (queue_abilities off, #135)
	face_off(w, 6);
	press(w, P, CMD_DODGE_BACK);
	step1(w);
	press(w, P, CMD_LIGHT); // tick 2, usable through tick 11
	auto ev = steps(w, 35);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
}

// The Rig v2 roll (#2039) authors its 3.33 m step frame by frame (one root
// motion segment a frame: dodge.tres's forward Root step x 0.601, tapered from
// 0.35 s to 0 at 0.45 s): the sim moves exactly each frame's step along the
// command direction, and the step ends on frame 25, before the cancels open on
// 30. Its fastest frame, 2, moves 0.196 m (11.7 m/s).
TEST(Dodge, TheStepPlaysItsAuthoredFrames) {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 0, -8); // far away
	const MoveDef &dodge = move_def(w, "dodge");
	const int last = dodge.root_motion.back().frames.last;
	ASSERT_EQ(dodge.root_motion.front().frames.first, 1);
	ASSERT_LT(last, dodge.cancel[1].frames.first);
	std::vector<Real> authored(last + 1, 0);
	for (const RootMotionDef &rm : dodge.root_motion) {
		ASSERT_EQ(rm.frames.length(), 1) << "one segment a frame";
		authored[rm.frames.first] += rm.forward;
	}
	press(w, P, CMD_DODGE_LEFT); // camera yaw 0: left is -X
	Real x = actor(w, P).pos.x;
	for (int f = 1; f <= last; ++f) {
		step1(w);
		ASSERT_EQ(actor(w, P).move_frame, f);
		EXPECT_NEAR(x - actor(w, P).pos.x, authored[f], 1e-5f) << "frame " << f;
		EXPECT_NEAR(actor(w, P).pos.z, 0.0f, 1e-6f) << "frame " << f;
		x = actor(w, P).pos.x;
	}
	EXPECT_NEAR(-x, step_total(dodge), 1e-4f) << "3.33 m travelled";
}
