// Walking, facing at move start, root motion distances, arena colliders and
// actor separation.
#include "test_util.h"

#include "combat/data.h"

#include <algorithm>
#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

void movement_walks_at_the_run_speed_camera_relative() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1, 0); // W, camera yaw 0 -> -Z
	steps(w, 60);
	Real v = 0;
	EXPECT_NEAR(actor(w, P).pos.z, -straight_walk_m(kd, 60, 1, &v), 1e-4f);
	EXPECT_EQ(v, kd.run_speed);
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed);
	EXPECT_EQ(w.phase(P), PHASE_WALK);
	// From standing, camera yaw +pi/2 looks down -X: W walks that way and the actor turns at once.
	World v2 = make_world();
	place(v2, P, 0, 0);
	place(v2, D, 8, 8);
	hold(v2, P, 0, -1, kPi / 2);
	steps(v2, 30);
	EXPECT_NEAR(actor(v2, P).pos.x, -straight_walk_m(kd, 30), 1e-4f);
	EXPECT_NEAR(actor(v2, P).pos.z, 0.0f, 1e-5f);
	EXPECT_NEAR(actor(v2, P).face_x, -1.0f, 1e-5f);
}

void movement_diagonal_is_not_faster() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	hold(w, P, 1, -1, 0); // unnormalised input is capped at full speed
	steps(w, 60);
	const Real d = std::sqrt(actor(w, P).pos.x * actor(w, P).pos.x + actor(w, P).pos.z * actor(w, P).pos.z);
	EXPECT_NEAR(d, straight_walk_m(kind_of(w, P), 60), 1e-3f);
}

} // namespace

// The walk is camera-relative at the run speed, and a diagonal is no faster.
TEST(Movement, WalksCameraRelativeAndNoFasterDiagonally) {
	{
		SCOPED_TRACE("Movement.WalksAtTheRunSpeedCameraRelative");
		movement_walks_at_the_run_speed_camera_relative();
	}
	{
		SCOPED_TRACE("Movement.DiagonalIsNotFaster");
		movement_diagonal_is_not_faster();
	}
}

// --- Movement weight (#155) ------------------------------------------------------

namespace {

// The Rig v2 sandbox's numbers (#2039) at the 9CG run's 4.43 m/s (#2059): full speed on the 7th tick, stopped on
// the 6th, 745 deg/s.
void movement_weight_data_matches_the_gdd() {
	World w = make_world();
	const ActorKindDef &kd = kind_of(w, P);
	EXPECT_FLOAT_EQ(kd.run_speed, 4.43f);
	EXPECT_FLOAT_EQ(kd.accel_mps2, 38.0f);
	EXPECT_FLOAT_EQ(kd.decel_mps2, 48.0f);
	EXPECT_FLOAT_EQ(kd.turn_deg_per_s, 745.0f);
	EXPECT_FLOAT_EQ(kd.reverse_deg, 120.0f);
}

void movement_weight_the_movement_block_is_required_and_checked() {
	const json base = authored_actors();
	auto loads = [&](const std::function<void(json &)> &patch) {
		json a = base;
		patch(a["kinds"]["player"]);
		GameData d;
		std::string err;
		return load_actors_json(d, a.dump(), err);
	};
	EXPECT_TRUE(loads([](json &) {}));
	EXPECT_FALSE(loads([](json &k) { k.erase("movement"); }));
	EXPECT_FALSE(loads([](json &k) { k["movement"]["accel_mps2"] = 0; }));
	EXPECT_FALSE(loads([](json &k) { k["movement"]["decel_mps2"] = -1; }));
	EXPECT_FALSE(loads([](json &k) { k["movement"]["turn_deg_per_s"] = 0; }));
	EXPECT_FALSE(loads([](json &k) { k["movement"]["reverse_deg"] = 181; }));
	EXPECT_FALSE(loads([](json &k) { k["movement"]["brake"] = 1; })) << "unknown keys are refused";
}

// Walking speed 2.2 m/s (the Rig v2 sandbox's, #2039) with the same accel, decel, turn and reversal numbers as the run.
void walk_toggle_data_has_the_two_speeds() {
	World w = make_world();
	const ActorKindDef &kd = kind_of(w, P);
	EXPECT_FLOAT_EQ(kd.run_speed, 4.43f);
	EXPECT_FLOAT_EQ(kd.walk_speed, 2.2f);
	EXPECT_EQ(command_from_name("WALK_TOGGLE"), CMD_WALK_TOGGLE);
	EXPECT_EQ(CMD_WALK_TOGGLE, CMD_LIGHT_RELEASE + 1) << "appended after the last command";
	EXPECT_EQ(CMD_LIGHT_RELEASE, 16) << "the other commands keep their numbers";
}

void walk_toggle_the_speeds_are_required_and_checked() {
	const json base = authored_actors();
	auto loads = [&](const std::function<void(json &)> &patch) {
		json a = base;
		patch(a["kinds"]["player"]);
		GameData d;
		std::string err;
		return load_actors_json(d, a.dump(), err);
	};
	EXPECT_TRUE(loads([](json &) {}));
	EXPECT_FALSE(loads([](json &k) { k.erase("walk_speed_mps"); }));
	EXPECT_FALSE(loads([](json &k) { k.erase("run_speed_mps"); }));
	EXPECT_FALSE(loads([](json &k) { k["walk_speed_mps"] = 6.0; })) << "walking is not faster than running";
	EXPECT_FALSE(loads([](json &k) { k["walk_speed_mps"] = -1; }));
	EXPECT_FALSE(loads([](json &k) { k["commands"]["WALK_TOGGLE"] = json{{"moves", json::array({"light_1"})}}; }))
			<< "WALK_TOGGLE cannot be bound to a move";
}

} // namespace

// The movement block (the GDD's numbers) and the walk speeds, each required and checked.
TEST(Movement, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("MovementWeight.DataMatchesTheGdd");
		movement_weight_data_matches_the_gdd();
	}
	{
		SCOPED_TRACE("MovementWeight.TheMovementBlockIsRequiredAndChecked");
		movement_weight_the_movement_block_is_required_and_checked();
	}
	{
		SCOPED_TRACE("WalkToggle.DataHasTheTwoSpeeds");
		walk_toggle_data_has_the_two_speeds();
	}
	{
		SCOPED_TRACE("WalkToggle.TheSpeedsAreRequiredAndChecked");
		walk_toggle_the_speeds_are_required_and_checked();
	}
}

namespace {

void movement_weight_start_eases_up_to_full_speed_in_seven_ticks() {
	World w = make_world();
	place(w, P, 0, 0, 1, 0); // facing +X
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1, 0); // W
	Real z = 0;
	for (int t = 1; t <= 10; ++t) {
		step1(w);
		const Real dz = z - actor(w, P).pos.z;
		z = actor(w, P).pos.z;
		const Real want = std::min(kd.run_speed, kd.accel_mps2 * kDt * Real(t));
		EXPECT_NEAR(actor(w, P).walk_mps, want, 2e-3f) << "tick " << t;
		EXPECT_NEAR(dz, actor(w, P).walk_mps * kDt, 1e-6f) << "tick " << t << ": moved this tick's speed";
		EXPECT_EQ(w.phase(P), PHASE_WALK);
		EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f) << "a start from standing faces the key at once";
		if (t < 7) {
			EXPECT_LT(actor(w, P).walk_mps, kd.run_speed) << "tick " << t;
		} else {
			EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed) << "full speed from tick 7";
		}
	}
	EXPECT_NEAR(actor(w, P).pos.x, 0.0f, 1e-6f);
}

void movement_weight_release_slows_to_a_stop_in_six_ticks() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1, 0);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.run_speed);
	hold(w, P, 0, 0, 0);
	Real z = actor(w, P).pos.z;
	const Real z_release = z;
	for (int t = 1; t <= 8; ++t) {
		step1(w);
		const Real dz = z - actor(w, P).pos.z;
		z = actor(w, P).pos.z;
		const Real want = std::max(Real(0), kd.run_speed - kd.decel_mps2 * kDt * Real(t));
		EXPECT_NEAR(actor(w, P).walk_mps, want, 2e-3f) << "tick " << t;
		EXPECT_NEAR(dz, actor(w, P).walk_mps * kDt, 1e-6f) << "tick " << t;
		if (t < 6) {
			EXPECT_EQ(w.phase(P), PHASE_WALK) << "tick " << t << ": still sliding to the stop";
		} else {
			EXPECT_EQ(w.phase(P), PHASE_IDLE) << "tick " << t << ": stopped on tick 6";
			EXPECT_EQ(actor(w, P).walk_mps, 0.0f);
		}
		EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f) << "slowing keeps the facing";
	}
	// 3.63 + 2.83 + 2.03 + 1.23 + 0.43 m/s over one tick each: 0.169 m past the release.
	EXPECT_NEAR(z_release - z, 0.169f, 1e-3f);
}

void movement_weight_reversal_brakes_then_turns_and_sets_off() {
	World w = make_world();
	place(w, P, 0, 0, -1, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, -1, 0, 0); // A: -X
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.run_speed);
	hold(w, P, 1, 0, 0); // D: +X, 180 degrees from the heading
	Real x = actor(w, P).pos.x;
	const Real x_press = x;
	for (int t = 1; t <= 15; ++t) {
		step1(w);
		const Real dx = actor(w, P).pos.x - x;
		x = actor(w, P).pos.x;
		EXPECT_EQ(w.phase(P), PHASE_WALK) << "tick " << t << ": never stands still in a reversal";
		if (t <= 5) {
			// Braking along the old heading, still facing -X.
			EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-6f) << "tick " << t;
			EXPECT_NEAR(actor(w, P).walk_mps, kd.run_speed - kd.decel_mps2 * kDt * Real(t), 2e-3f) << "tick " << t;
			EXPECT_LT(dx, 0.0f) << "tick " << t;
		} else {
			// Stopped on tick 6: turned, and eases up the other way (full speed on tick 12).
			EXPECT_NEAR(actor(w, P).face_x, 1.0f, 1e-6f) << "tick " << t;
			const Real want = std::min(kd.run_speed, kd.accel_mps2 * kDt * Real(t - 5));
			EXPECT_NEAR(actor(w, P).walk_mps, want, 2e-3f) << "tick " << t;
			EXPECT_GT(dx, 0.0f) << "tick " << t;
		}
	}
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed);
	// Braking slid 0.169 m further along -X; the way back since then is ten ticks from standing.
	EXPECT_NEAR(x - x_press, -0.169f + straight_walk_m(kd, 10), 2e-3f);
}

void movement_weight_adad_strafes_in_place_with_weight() {
	// A and D swapped every 8 ticks: after the first run-up the brake eats each
	// side's run-up, so the speed never gets back to full and the actor rocks
	// within 0.75 m (at #2059's 4.43 m/s full speed comes in 7 ticks, so 10-tick sides
	// reached it; 0.71 m at the Rig v2 sandbox's 5.2 m/s and 10 ticks, #2039; half a
	// metre at #155's 3.6 m/s; before #155: 5 m/s each way at once, 0.83 m a side).
	World w = make_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	Real lo = 1e9f;
	Real hi = -1e9f;
	Real top = 0;
	for (int k = 0; k < 6; ++k) {
		hold(w, P, (k % 2) == 0 ? Real(-1) : Real(1), 0, 0);
		for (int t = 0; t < 8; ++t) {
			step1(w);
			EXPECT_EQ(w.phase(P), PHASE_WALK) << "side " << k << " tick " << t;
			if (k > 0) {
				lo = std::min(lo, actor(w, P).pos.x);
				hi = std::max(hi, actor(w, P).pos.x);
				top = std::max(top, actor(w, P).walk_mps);
			}
		}
	}
	EXPECT_LT(top, kd.run_speed * Real(0.9));
	EXPECT_LT(hi - lo, 0.75f);
	EXPECT_NEAR(actor(w, P).pos.z, 0.0f, 1e-5f);
}

void movement_weight_turns_are_capped_at_the_turn_rate() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1, 0); // W at full speed, facing -Z
	steps(w, 20);
	hold(w, P, 1, 0, 0); // D: 90 degrees right, under reverse_deg: turns without braking
	const Real cap = kd.turn_deg_per_s * kDt; // 12 degrees a tick
	for (int t = 1; t <= 9; ++t) {
		step1(w);
		const Real yaw = std::atan2(actor(w, P).face_x, -actor(w, P).face_z) * Real(180) / kPi;
		EXPECT_NEAR(yaw, std::min(Real(90), cap * Real(t)), 1e-2f) << "tick " << t;
		EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed) << "a turn keeps its speed";
	}
	// And to the left: the turn takes the short way.
	hold(w, P, 0, -1, 0);
	step1(w);
	const Real yaw = std::atan2(actor(w, P).face_x, -actor(w, P).face_z) * Real(180) / kPi;
	EXPECT_NEAR(yaw, 90.0f - cap, 1e-2f);
}

void movement_weight_a_move_starts_from_the_speed_reached_and_walking_resumes_from_standing() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1, 0);
	steps(w, 3);
	const Real v3 = actor(w, P).walk_mps;
	EXPECT_NEAR(v3, kd.accel_mps2 * kDt * 3, 2e-3f);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	const MoveDef &l1 = move_def(w, "light_1");
	EXPECT_NEAR(actor(w, P).carry_mps, v3 * l1.carry.fraction, 1e-5f)
			<< "the carry reads the speed reached, not the run speed";
	if (l1.cast_walk_permille > 0) {
		const Real target = kd.run_speed * Real(l1.cast_walk_permille) * Real(0.001);
		EXPECT_NEAR(actor(w, P).walk_mps, std::min(target, v3 + kd.accel_mps2 * kDt), 2e-3f);
	} else {
		EXPECT_EQ(actor(w, P).walk_mps, 0.0f);
	}
}

} // namespace

// Movement weight (#155) at the run speed: the start, the stop, a reversal, A-D strafing, the turn cap and a move from the speed reached.
TEST(Movement, TheRunEasesUpStopsReversesAndTurnsWithWeight) {
	{
		SCOPED_TRACE("MovementWeight.StartEasesUpToFullSpeedInSevenTicks");
		movement_weight_start_eases_up_to_full_speed_in_seven_ticks();
	}
	{
		SCOPED_TRACE("MovementWeight.ReleaseSlowsToAStopInSixTicks");
		movement_weight_release_slows_to_a_stop_in_six_ticks();
	}
	{
		SCOPED_TRACE("MovementWeight.ReversalBrakesThenTurnsAndSetsOff");
		movement_weight_reversal_brakes_then_turns_and_sets_off();
	}
	{
		SCOPED_TRACE("MovementWeight.ADADStrafesInPlaceWithWeight");
		movement_weight_adad_strafes_in_place_with_weight();
	}
	{
		SCOPED_TRACE("MovementWeight.TurnsAreCappedAtTheTurnRate");
		movement_weight_turns_are_capped_at_the_turn_rate();
	}
	{
		SCOPED_TRACE("MovementWeight.AMoveStartsFromTheSpeedReachedAndWalkingResumesFromStanding");
		movement_weight_a_move_starts_from_the_speed_reached_and_walking_resumes_from_standing();
	}
}

TEST(Movement, FacingIsSampledAtMoveStartAndLocksAfterTheSteerWindow) {
	World w = make_steered_world(); // the input facing and steer the monsters' moves keep (#1585)
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	// No move vector: keep the current facing (-X), whatever the camera's yaw (#98).
	place(w, P, 0, 0, -1, 0); // facing -X
	hold(w, P, 0, 0, kPi / 2 + Real(0.7));
	press(w, P, CMD_LIGHT);
	step1(w);
	EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-5f);
	EXPECT_NEAR(actor(w, P).face_z, 0.0f, 1e-5f);
	// Turning the camera alone changes nothing, through the whole steer window (the sword light_1's f1-f7, #1585).
	hold(w, P, 0, 0, 0);
	const int steer_last = move_def(w, "light_1").steer.frames.last;
	ASSERT_EQ(steer_last, 7);
	steps(w, steer_last - 1); // through frame 7
	EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-5f);
	// Past the steer window a held direction changes nothing.
	hold(w, P, 1, 0, 0);
	steps(w, 5);
	EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-5f);

	// Move vector held: face the move direction (D with yaw 0 -> +X).
	World v = make_steered_world();
	place(v, P, 0, 0);
	place(v, D, -8, 8);
	hold(v, P, 1, 0, 0);
	press(v, P, CMD_SKILL_Q);
	step1(v);
	EXPECT_NEAR(v.state().actors[P].face_x, 1.0f, 1e-5f);
}

// Each move travels exactly its root_motion's forward total over its length
// (the eases sum to 1), read from the data (#471).
TEST(Movement, RootMotionDistances) {
	struct Case {
		int cmd;
		const char *move;
	};
	const Case cases[] = {
			{CMD_LIGHT, "light_1"},
			{CMD_SKILL_Q, "gap_closer"},
			{CMD_SKILL_E, "guard_break"},
			{CMD_SKILL_R, "spinning_attack"},
			{CMD_DODGE_FORWARD, "dodge"},
	};
	for (const Case &c : cases) {
		SCOPED_TRACE(c.move);
		World w = make_world();
		place(w, P, 0, 0);
		place(w, D, 8, 8);
		const MoveDef &md = move_def(w, c.move);
		ASSERT_FALSE(md.root_motion.empty());
		Real forward = 0;
		Real right = 0;
		for (const RootMotionDef &rm : md.root_motion) {
			forward += rm.forward;
			right += rm.right;
		}
		press(w, P, c.cmd);
		steps(w, md.total());
		EXPECT_NEAR(actor(w, P).pos.z, -forward, 1e-4f) << "facing -Z from z = 0";
		EXPECT_NEAR(actor(w, P).pos.x, right, 1e-4f) << "right is +X";
	}
}

namespace {

void movement_stays_inside_the_ring() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, -8, 0);
	hold(w, P, 1, 0, 0); // walk toward +X for 8 s, past the ring at any radius poses/arena.json uses
	steps(w, 480);
	const Real lim = w.data().arena.ring_radius - w.data().kinds[actor(w, P).kind].push_radius;
	EXPECT_NEAR(actor(w, P).pos.x, lim, 1e-4f);
}

void movement_pillars_push_actors_out() {
	World w = make_world();
	place(w, P, 6.0f, -4.0f);
	place(w, D, -8, 0);
	hold(w, P, 0, -1, 0); // straight into the pillar at (6, -6)
	steps(w, 60);
	const PillarDef &pl = w.data().arena.pillars[0];
	const Real dx = actor(w, P).pos.x - pl.x;
	const Real dz = actor(w, P).pos.z - pl.z;
	const Real r = w.data().kinds[actor(w, P).kind].push_radius;
	EXPECT_GE(std::sqrt(dx * dx + dz * dz), pl.radius + r - 1e-4f);
}

void movement_walking_into_the_dummy_stops_without_pushing_it() {
	World w = make_world();
	face_off(w, 2.0f);
	hold(w, P, 0, -1, 0);
	steps(w, 60);
	EXPECT_NEAR(actor(w, D).pos.z, -2.0f, 1e-6f) << "the mover gives way";
	const Real sep = actor(w, P).pos.z - actor(w, D).pos.z;
	EXPECT_NEAR(sep, 0.7f, 1e-4f);
}

} // namespace

// Collision: the ring keeps actors in, pillars push them out, and walking into the dummy stops without pushing it.
TEST(Movement, TheRingPillarsAndTheDummyStopTheWalk) {
	{
		SCOPED_TRACE("Movement.StaysInsideTheRing");
		movement_stays_inside_the_ring();
	}
	{
		SCOPED_TRACE("Movement.PillarsPushActorsOut");
		movement_pillars_push_actors_out();
	}
	{
		SCOPED_TRACE("Movement.WalkingIntoTheDummyStopsWithoutPushingIt");
		movement_walking_into_the_dummy_stops_without_pushing_it();
	}
}

TEST(Movement, GapCloserStopsAtTheTarget) {
	World w = make_world();
	face_off(w, 2.0f);
	press(w, P, CMD_SKILL_Q);
	auto ev = steps(w, 30);
	EXPECT_EQ(count(ev, EV_HIT), 1);
	EXPECT_GT(actor(w, P).pos.z - actor(w, D).pos.z, 0.69f) << "never passes through";
}

// --- Walk / run toggle (#174) ----------------------------------------------------

namespace {

void walk_toggle_it_flips_the_mode_and_run_is_the_default() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	EXPECT_EQ(actor(w, P).held & HELD_WALK, 0) << "running at spawn";
	press(w, P, CMD_WALK_TOGGLE);
	step1(w);
	EXPECT_NE(actor(w, P).held & HELD_WALK, 0);
	EXPECT_EQ(actor(w, P).buffer[0].cmd, -1) << "not buffered";
	press(w, P, CMD_WALK_TOGGLE);
	step1(w);
	EXPECT_EQ(actor(w, P).held & HELD_WALK, 0);
	// The dummy's mode is its own.
	press(w, P, CMD_WALK_TOGGLE);
	step1(w);
	EXPECT_EQ(actor(w, D).held & HELD_WALK, 0);
}

void walk_toggle_start_eases_up_to_the_walk_speed_in_four_ticks() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_WALK_TOGGLE);
	step1(w);
	hold(w, P, 0, -1, 0);
	Real z = actor(w, P).pos.z;
	for (int t = 1; t <= 8; ++t) {
		step1(w);
		const Real dz = z - actor(w, P).pos.z;
		z = actor(w, P).pos.z;
		const Real want = std::min(kd.walk_speed, kd.accel_mps2 * kDt * Real(t));
		EXPECT_NEAR(actor(w, P).walk_mps, want, 2e-3f) << "tick " << t;
		EXPECT_NEAR(dz, actor(w, P).walk_mps * kDt, 1e-6f) << "tick " << t;
		EXPECT_EQ(w.phase(P), PHASE_WALK);
		if (t < 4) {
			EXPECT_LT(actor(w, P).walk_mps, kd.walk_speed) << "tick " << t;
		} else {
			EXPECT_EQ(actor(w, P).walk_mps, kd.walk_speed) << "walk speed from tick 4";
		}
	}
}

void walk_toggle_release_stops_in_three_ticks() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_WALK_TOGGLE);
	hold(w, P, 0, -1, 0);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.walk_speed);
	hold(w, P, 0, 0, 0);
	const Real z_release = actor(w, P).pos.z;
	for (int t = 1; t <= 4; ++t) {
		step1(w);
		const Real want = std::max(Real(0), kd.walk_speed - kd.decel_mps2 * kDt * Real(t));
		EXPECT_NEAR(actor(w, P).walk_mps, want, 2e-3f) << "tick " << t;
		EXPECT_EQ(w.phase(P), t < 3 ? PHASE_WALK : PHASE_IDLE) << "tick " << t << ": stopped on tick 3";
	}
	// 1.4 + 0.6 m/s over one tick each: 0.033 m past the release.
	EXPECT_NEAR(z_release - actor(w, P).pos.z, 0.0333f, 1e-3f);
}

void walk_toggle_reversal_at_walk_speed_brakes_then_turns_and_sets_off() {
	World w = make_world();
	place(w, P, 0, 0, -1, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_WALK_TOGGLE);
	hold(w, P, -1, 0, 0); // A
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.walk_speed);
	hold(w, P, 1, 0, 0); // D: 180 degrees from the heading
	for (int t = 1; t <= 8; ++t) {
		step1(w);
		EXPECT_EQ(w.phase(P), PHASE_WALK) << "tick " << t << ": never stands still in a reversal";
		if (t <= 2) {
			EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-6f) << "tick " << t;
			EXPECT_NEAR(actor(w, P).walk_mps, kd.walk_speed - kd.decel_mps2 * kDt * Real(t), 2e-3f) << "tick " << t;
		} else {
			// Stopped on tick 3: turned, and easing up the other way (walk speed on tick 6).
			EXPECT_NEAR(actor(w, P).face_x, 1.0f, 1e-6f) << "tick " << t;
			EXPECT_NEAR(actor(w, P).walk_mps, std::min(kd.walk_speed, kd.accel_mps2 * kDt * Real(t - 2)), 2e-3f)
					<< "tick " << t;
		}
	}
	EXPECT_EQ(actor(w, P).walk_mps, kd.walk_speed);
}

// The toggle mid-move changes only the walking that follows.
void walk_toggle_mid_run_slows_to_the_walk_speed_and_back_up_to_the_run() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1, 0);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.run_speed);
	press(w, P, CMD_WALK_TOGGLE);
	const Real want_down[] = {3.63f, 2.83f, 2.2f, 2.2f, 2.2f}; // from the 4.43 m/s run (#2059)
	for (int t = 0; t < 5; ++t) {
		step1(w);
		EXPECT_NEAR(actor(w, P).walk_mps, want_down[t], 2e-3f) << "tick " << t + 1;
		EXPECT_EQ(w.phase(P), PHASE_WALK);
	}
	press(w, P, CMD_WALK_TOGGLE);
	const Real want_up[] = {2.8333f, 3.4667f, 4.1f, 4.43f, 4.43f, 4.43f};
	for (int t = 0; t < 6; ++t) {
		step1(w);
		EXPECT_NEAR(actor(w, P).walk_mps, want_up[t], 2e-3f) << "tick " << t + 1;
	}
}

} // namespace

// The walk mode (#174): the toggle, then the start, the stop, a reversal and a change of mode mid-run at the walk speed.
TEST(WalkToggle, TheWalkEasesUpStopsAndReversesAtItsSpeed) {
	{
		SCOPED_TRACE("WalkToggle.ItFlipsTheModeAndRunIsTheDefault");
		walk_toggle_it_flips_the_mode_and_run_is_the_default();
	}
	{
		SCOPED_TRACE("WalkToggle.StartEasesUpToTheWalkSpeedInFourTicks");
		walk_toggle_start_eases_up_to_the_walk_speed_in_four_ticks();
	}
	{
		SCOPED_TRACE("WalkToggle.ReleaseStopsInThreeTicks");
		walk_toggle_release_stops_in_three_ticks();
	}
	{
		SCOPED_TRACE("WalkToggle.ReversalAtWalkSpeedBrakesThenTurnsAndSetsOff");
		walk_toggle_reversal_at_walk_speed_brakes_then_turns_and_sets_off();
	}
	{
		SCOPED_TRACE("WalkToggle.MidRunSlowsToTheWalkSpeedAndBackUpToTheRun");
		walk_toggle_mid_run_slows_to_the_walk_speed_and_back_up_to_the_run();
	}
}

namespace {

void walk_toggle_toggling_during_a_move_keeps_the_move_and_the_next_walk_uses_the_mode() {
	World w = make_world();
	place(w, P, 0, 0, 0, 1); // facing away from the dummy: no hits, no hit-stop
	place(w, D, 0, -6, 0, 1);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	press(w, P, CMD_WALK_TOGGLE);
	step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "light_1")) << "the toggle does not touch the move";
	EXPECT_EQ(actor(w, P).move_frame, 2);
	EXPECT_NE(actor(w, P).held & HELD_WALK, 0);
	steps(w, 80);
	ASSERT_EQ(actor(w, P).move, -1);
	hold(w, P, 0, -1, 0);
	steps(w, 10);
	EXPECT_EQ(actor(w, P).walk_mps, kind_of(w, P).walk_speed) << "the walk after the move is at walk speed";
}

void walk_toggle_momentum_carry_follows_the_speed_reached() {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_WALK_TOGGLE);
	hold(w, P, 0, -1, 0);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.walk_speed);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	EXPECT_NEAR(actor(w, P).carry_mps, kd.walk_speed * move_def(w, "light_1").carry.fraction, 1e-5f);
}

// Review of #174: Caps Lock in the air does not brake a running jump (the jump keeps the run speed,
// GDD "Jumping and airborne rules"); a jump taken while walking steers at the walk speed.
void walk_toggle_toggling_in_the_air_keeps_the_running_jumps_speed() {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.run_speed);
	press(w, P, CMD_JUMP);
	steps(w, 10);
	ASSERT_GT(actor(w, P).pos.y, 0.0f);
	press(w, P, CMD_WALK_TOGGLE);
	for (int t = 0; t < 20 && actor(w, P).pos.y > 0; ++t) {
		step1(w);
		const Vec3 &v = actor(w, P).vel;
		EXPECT_NEAR(std::sqrt(v.x * v.x + v.z * v.z), kd.run_speed, 1e-4f) << "air tick " << t;
	}
	EXPECT_NE(actor(w, P).held & HELD_WALK, 0) << "the mode flipped for the walking that follows";
}

void walk_toggle_a_walking_jump_steers_at_the_walk_speed() {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_WALK_TOGGLE);
	hold(w, P, 0, -1);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.walk_speed);
	press(w, P, CMD_JUMP);
	steps(w, 10);
	ASSERT_GT(actor(w, P).pos.y, 0.0f);
	const Vec3 &v = actor(w, P).vel;
	EXPECT_NEAR(std::sqrt(v.x * v.x + v.z * v.z), kd.walk_speed, 1e-4f);
}

} // namespace

// The walk mode through moves and jumps: a toggle during a move, the momentum carry, a toggle in the air, a walking jump.
TEST(WalkToggle, TheModeAcrossMovesAndJumps) {
	{
		SCOPED_TRACE("WalkToggle.TogglingDuringAMoveKeepsTheMoveAndTheNextWalkUsesTheMode");
		walk_toggle_toggling_during_a_move_keeps_the_move_and_the_next_walk_uses_the_mode();
	}
	{
		SCOPED_TRACE("WalkToggle.MomentumCarryFollowsTheSpeedReached");
		walk_toggle_momentum_carry_follows_the_speed_reached();
	}
	{
		SCOPED_TRACE("WalkToggle.TogglingInTheAirKeepsTheRunningJumpsSpeed");
		walk_toggle_toggling_in_the_air_keeps_the_running_jumps_speed();
	}
	{
		SCOPED_TRACE("WalkToggle.AWalkingJumpSteersAtTheWalkSpeed");
		walk_toggle_a_walking_jump_steers_at_the_walk_speed();
	}
}
