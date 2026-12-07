// Sprint (#175, Pablo 2026-11-01): SPRINT_HOLD .. SPRINT_RELEASE (W held since
// Hiran 2026-11-16, New World's default sprint; Shift + W before) sprints while
// walking, built up from the run; a move or a reaction ends it, and the hold
// kept through it sprints again on the first free tick (#217). The authored
// sprint is free: no drain, no minimum, and stamina regenerates meanwhile. A
// kind that pays (paid_world) drains stamina with no regeneration, drops to the
// run at 0 and needs a fresh press. Numbers: poses/actors.json "sprint".
#include "test_util.h"

#include "combat/data.h"

#include <algorithm>
#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

bool sprinting(const World &w, int a) {
	return (actor(w, a).held & HELD_SPRINTING) != 0;
}

bool spent(const World &w, int a) {
	return (actor(w, a).held & HELD_SPRINT_SPENT) != 0;
}

void set_stamina_delay(World &w, int a, Real stamina, int delay) {
	State s = w.snapshot();
	s.actors[a].stamina = stamina;
	s.actors[a].stamina_delay = delay;
	w.restore(s);
}

// The sprint as #175 had it, 20 stamina a second and 10 to start: the drain's rules, for a kind that pays.
World paid_world() {
	return make_custom_world(
			{},
			[](json &a) {
				a["kinds"]["player"]["sprint"]["stamina_per_s"] = 20;
				a["kinds"]["player"]["sprint"]["min_stamina"] = 10;
			},
			{"player"});
}

// The player alone at (0, 14) facing -Z, running at full speed along -Z: room
// for about 30 m of running before the ring. With `paid`, its sprint drains (paid_world).
World running_world(bool paid = false) {
	World w = paid ? paid_world() : make_world({"player"});
	place(w, P, 0, 14);
	hold(w, P, 0, -1);
	steps(w, 20);
	EXPECT_EQ(actor(w, P).walk_mps, kind_of(w, P).run_speed);
	return w;
}

// Steps through the move or the reaction under way (at most 120 ticks) with
// no sprint inside it, and returns on the actor's first free tick.
void step_until_free(World &w, int a) {
	for (int t = 0; t < 120 && (actor(w, a).move >= 0 || actor(w, a).react_phase != RP_NONE); ++t) {
		EXPECT_FALSE(sprinting(w, a)) << "no sprint inside the move or the reaction, tick " << t;
		step1(w);
	}
	ASSERT_EQ(actor(w, a).move, -1);
	ASSERT_EQ(actor(w, a).react_phase, RP_NONE);
}

// The sprint's build-up from standing, t ticks after setting off (1 = the first): the run's 7-tick start (the Rig v2
// sandbox's 38 m/s^2, #2039, to the 9CG run's 4.43 m/s, #2059), then the sprint's accel.
Real build_up(const ActorKindDef &kd, int t) {
	constexpr int kRunTicks = 7;
	return t <= kRunTicks ? std::min(kd.run_speed, kd.accel_mps2 * kDt * Real(t))
						  : std::min(kd.sprint_speed, kd.run_speed + kd.sprint_accel_mps2 * kDt * Real(t - kRunTicks));
}

// Running, then Shift + W for 25 ticks: at the sprint speed since tick 11.
World sprinting_world(bool paid = false) {
	World w = running_world(paid);
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 25);
	EXPECT_TRUE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kind_of(w, P).sprint_speed);
	return w;
}

} // namespace

namespace {

void sprint_data_matches_the_issue() {
	World w = make_world();
	const ActorKindDef &kd = kind_of(w, P);
	EXPECT_FLOAT_EQ(kd.sprint_speed, 5.5f);
	EXPECT_FLOAT_EQ(kd.sprint_accel_mps2, 6.0f);
	EXPECT_FLOAT_EQ(kd.sprint_stamina_per_s, 0.0f) << "free: New World's default sprint (Hiran 2026-11-16)";
	EXPECT_FLOAT_EQ(kd.sprint_min_stamina, 0.0f);
	EXPECT_EQ(kind_of(w, D).sprint_speed, 0.0f) << "the dummy has no sprint block";
	EXPECT_EQ(command_from_name("SPRINT_HOLD"), CMD_SPRINT_HOLD);
	EXPECT_EQ(command_from_name("SPRINT_RELEASE"), CMD_SPRINT_RELEASE);
	EXPECT_STREQ(command_name(CMD_SPRINT_RELEASE), "SPRINT_RELEASE");
	EXPECT_EQ(CMD_SPRINT_HOLD, CMD_WALK_TOGGLE + 1) << "appended after the last command";
	EXPECT_EQ(CMD_SPRINT_RELEASE, CMD_WALK_TOGGLE + 2);
	EXPECT_EQ(CMD_WALK_TOGGLE, 17) << "the other commands keep their numbers";
}

void sprint_the_sprint_block_is_optional_and_checked() {
	const json base = authored_actors();
	auto loads = [&](const std::function<void(json &)> &patch) {
		json a = base;
		patch(a["kinds"]["player"]);
		GameData d;
		std::string err;
		return load_actors_json(d, a.dump(), err);
	};
	EXPECT_TRUE(loads([](json &) {}));
	EXPECT_TRUE(loads([](json &k) { k.erase("sprint"); })) << "absent: the kind cannot sprint";
	EXPECT_TRUE(loads([](json &k) { k["sprint"] = nullptr; }));
	EXPECT_FALSE(loads([](json &k) { k["sprint"]["speed_mps"] = 3.0; })) << "not slower than the run";
	EXPECT_FALSE(loads([](json &k) { k["sprint"]["accel_mps2"] = 0; }));
	EXPECT_FALSE(loads([](json &k) { k["sprint"]["stamina_per_s"] = -1; }));
	EXPECT_FALSE(loads([](json &k) { k["sprint"]["min_stamina"] = 101; })) << "more than the stamina bar";
	EXPECT_FALSE(loads([](json &k) { k["sprint"].erase("min_stamina"); }));
	EXPECT_FALSE(loads([](json &k) { k["sprint"]["dash"] = 1; })) << "unknown key";
	EXPECT_FALSE(loads([](json &k) { k["commands"]["SPRINT_HOLD"] = json{{"moves", json::array({"light_1"})}}; }))
			<< "SPRINT_HOLD cannot be bound to a move";
	EXPECT_FALSE(loads([](json &k) { k["commands"]["SPRINT_RELEASE"] = json{{"moves", json::array({"dodge"})}}; }));
}

} // namespace

// The sprint block (the issue's numbers), optional and checked.
TEST(Sprint, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Sprint.DataMatchesTheIssue");
		sprint_data_matches_the_issue();
	}
	{
		SCOPED_TRACE("Sprint.TheSprintBlockIsOptionalAndChecked");
		sprint_the_sprint_block_is_optional_and_checked();
	}
}

namespace {

// Running at 4.43 m/s (#2059), Shift + W: 0.1 m/s more a tick (6 m/s^2), the sprint's 5.5 on the 11th tick.
void sprint_shift_w_builds_up_from_the_run_to_the_sprint() {
	World w = running_world();
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_SPRINT_HOLD);
	Real z = actor(w, P).pos.z;
	for (int t = 1; t <= 25; ++t) {
		step1(w);
		EXPECT_TRUE(sprinting(w, P)) << "tick " << t;
		EXPECT_EQ(actor(w, P).buffer[0].cmd, -1) << "not buffered";
		const Real want = std::min(kd.sprint_speed, kd.run_speed + kd.sprint_accel_mps2 * kDt * Real(t));
		EXPECT_NEAR(actor(w, P).walk_mps, want, 2e-3f) << "tick " << t;
		EXPECT_NEAR(z - actor(w, P).pos.z, actor(w, P).walk_mps * kDt, 1e-5f) << "tick " << t;
		z = actor(w, P).pos.z;
		if (t < 11) {
			EXPECT_LT(actor(w, P).walk_mps, kd.sprint_speed) << "tick " << t;
		} else {
			EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed) << "the sprint speed from tick 11";
		}
		EXPECT_EQ(w.phase(P), PHASE_WALK);
	}
}

// Shift + W from standing: the run's 7-tick start first (38 m/s^2), then the sprint builds up.
void sprint_from_standing_the_run_comes_first() {
	World w = make_world({"player"});
	place(w, P, 0, 14);
	const ActorKindDef &kd = kind_of(w, P);
	hold(w, P, 0, -1);
	press(w, P, CMD_SPRINT_HOLD);
	for (int t = 1; t <= 30; ++t) {
		step1(w);
		EXPECT_NEAR(actor(w, P).walk_mps, build_up(kd, t), 2e-3f) << "tick " << t;
	}
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed) << "the sprint speed from tick 18";
}

// Either key released (SPRINT_RELEASE): back to the run at the movement block's 48 m/s^2 (1 tick), and the
// stamina regenerates again after the usual delay.
void sprint_release_eases_back_to_the_run_and_restarts_the_regen_delay() {
	World w = sprinting_world(true);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_SPRINT_RELEASE);
	step1(w);
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).held & (HELD_SPRINT | HELD_SPRINT_SPENT), 0);
	EXPECT_EQ(actor(w, P).stamina_delay, kd.stamina_regen_delay - 1) << "the delay started on the release tick";
	EXPECT_NEAR(actor(w, P).walk_mps, std::max(kd.run_speed, kd.sprint_speed - kd.decel_mps2 * kDt), 2e-3f);
	steps(w, 3);
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed) << "the run again on the 4th tick";
	const Real s0 = actor(w, P).stamina;
	steps(w, kd.stamina_regen_delay - 4);
	EXPECT_EQ(actor(w, P).stamina, s0) << "no regeneration inside the delay";
	step1(w);
	EXPECT_GT(actor(w, P).stamina, s0) << "regeneration from the tick after the delay";
}

// The authored sprint costs nothing: from 50 it regenerates at the run's 40 a second while sprinting, a
// release restarts no regen delay, and an empty bar still sprints.
void sprint_the_authored_sprint_is_free_and_regenerates() {
	World w = running_world();
	const ActorKindDef &kd = kind_of(w, P);
	set_stamina_delay(w, P, 50, 0);
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 30);
	EXPECT_TRUE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed);
	EXPECT_NEAR(actor(w, P).stamina, 50 + kd.stamina_regen_per_s * 30 * kDt, 1e-3f);
	press(w, P, CMD_SPRINT_RELEASE);
	step1(w);
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).stamina_delay, 0) << "a free sprint's end restarts no delay";
	EXPECT_NEAR(actor(w, P).stamina, 50 + kd.stamina_regen_per_s * 31 * kDt, 1e-3f);
	World e = running_world();
	set_stamina_delay(e, P, 0, 100);
	press(e, P, CMD_SPRINT_HOLD);
	steps(e, 30);
	EXPECT_TRUE(sprinting(e, P)) << "no minimum to start";
	EXPECT_FALSE(spent(e, P));
	EXPECT_EQ(actor(e, P).walk_mps, kd.sprint_speed);
}

// A paid sprint: 20 a second, so 5 s from full; nothing regenerates meanwhile.
void sprint_drains_twenty_a_second_with_no_regeneration() {
	World w = running_world(true);
	const ActorKindDef &kd = kind_of(w, P);
	set_stamina_delay(w, P, 50, 1); // the delay runs out on the hold's tick: regeneration would resume
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 30);
	EXPECT_TRUE(sprinting(w, P));
	EXPECT_NEAR(actor(w, P).stamina, 50 - kd.sprint_stamina_per_s * 30 * kDt, 1e-3f);
	EXPECT_EQ(actor(w, P).stamina_delay, 0);
	// From full: 100 / 20 = 5 s.
	World f = running_world(true);
	press(f, P, CMD_SPRINT_HOLD);
	steps(f, 60);
	EXPECT_NEAR(actor(f, P).stamina, kd.stamina_max - kd.sprint_stamina_per_s, 1e-3f);
}

// At 0 the sprint ends: the run, and Shift + W still held does not sprint again (even once the stamina is
// back); a fresh press does.
void sprint_at_zero_it_drops_to_the_run_and_needs_a_fresh_press() {
	World w = sprinting_world(true);
	const ActorKindDef &kd = kind_of(w, P);
	set_stamina(w, P, 0.5f);
	step1(w);
	EXPECT_TRUE(sprinting(w, P));
	step1(w);
	EXPECT_EQ(actor(w, P).stamina, 0.0f) << "0.5 - 2 x 1/3: empty on the second tick, never below 0";
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_TRUE(spent(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed) << "that tick still sprinted";
	steps(w, 4);
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed) << "eased back to the run in 4 ticks";
	steps(w, 100);
	EXPECT_GT(actor(w, P).stamina, kd.sprint_min_stamina);
	EXPECT_FALSE(sprinting(w, P)) << "the held keys are used up";
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed);
	press(w, P, CMD_SPRINT_RELEASE);
	step1(w);
	press(w, P, CMD_SPRINT_HOLD);
	step1(w);
	EXPECT_TRUE(sprinting(w, P)) << "a fresh Shift + W sprints again";
	EXPECT_GT(actor(w, P).walk_mps, kd.run_speed);
}

// A sprint starts only with at least min_stamina (10); a press below it is used up.
void sprint_starting_needs_the_minimum_stamina() {
	World w = running_world(true);
	const ActorKindDef &kd = kind_of(w, P);
	set_stamina_delay(w, P, kd.sprint_min_stamina - 1, 100);
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 5);
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_TRUE(spent(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed);
	EXPECT_EQ(actor(w, P).stamina, kd.sprint_min_stamina - 1) << "nothing drained";
	press(w, P, CMD_SPRINT_RELEASE);
	step1(w);
	set_stamina_delay(w, P, kd.sprint_min_stamina, 100);
	press(w, P, CMD_SPRINT_HOLD);
	step1(w);
	EXPECT_TRUE(sprinting(w, P)) << "exactly the minimum is enough";
}

} // namespace

// The sprint's speed and stamina: Shift + W builds up from the run, the run comes first from standing, a release eases back, the authored sprint is free, a paid one drains and runs out, and starting needs the minimum.
TEST(Sprint, BuildsUpEasesBackAndSpendsStamina) {
	{
		SCOPED_TRACE("Sprint.ShiftWBuildsUpFromTheRunToTheSprint");
		sprint_shift_w_builds_up_from_the_run_to_the_sprint();
	}
	{
		SCOPED_TRACE("Sprint.FromStandingTheRunComesFirst");
		sprint_from_standing_the_run_comes_first();
	}
	{
		SCOPED_TRACE("Sprint.ReleaseEasesBackToTheRunAndRestartsTheRegenDelay");
		sprint_release_eases_back_to_the_run_and_restarts_the_regen_delay();
	}
	{
		SCOPED_TRACE("Sprint.TheAuthoredSprintIsFreeAndRegenerates");
		sprint_the_authored_sprint_is_free_and_regenerates();
	}
	{
		SCOPED_TRACE("Sprint.DrainsTwentyASecondWithNoRegeneration");
		sprint_drains_twenty_a_second_with_no_regeneration();
	}
	{
		SCOPED_TRACE("Sprint.AtZeroItDropsToTheRunAndNeedsAFreshPress");
		sprint_at_zero_it_drops_to_the_run_and_needs_a_fresh_press();
	}
	{
		SCOPED_TRACE("Sprint.StartingNeedsTheMinimumStamina");
		sprint_starting_needs_the_minimum_stamina();
	}
}

namespace {

// Shift held, then D: the dodge goes right and costs its 25, the sprint ends, and after the dodge the
// character sprints again with Shift + W still held (#217).
void sprint_a_side_dodge_ends_the_sprint_and_it_resumes_after() {
	World w = sprinting_world();
	const ActorKindDef &kd = kind_of(w, P);
	const Real before = actor(w, P).stamina;
	hold(w, P, Real(0.7071068), Real(-0.7071068));
	press(w, P, CMD_DODGE_RIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
	EXPECT_NEAR(actor(w, P).face_x, 1.0f, 1e-5f) << "dodging right of the camera";
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_FALSE(spent(w, P)) << "the held Shift + W is kept";
	EXPECT_NEAR(actor(w, P).stamina, before - move_def(w, "dodge").stamina_cost, 1e-4f) << "only the dodge's cost";
	EXPECT_EQ(actor(w, P).stats.dodges, 1);
	hold(w, P, 0, -1);
	step_until_free(w, P);
	EXPECT_TRUE(sprinting(w, P)) << "sprinting again on the dodge's walk-out tick";
	steps(w, 30);
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed);
}

// Out of stamina for the dodge: refused, and the sprint goes on.
void sprint_a_refused_dodge_keeps_the_sprint() {
	World w = sprinting_world();
	set_stamina_delay(w, P, 20, 0);
	press(w, P, CMD_DODGE_LEFT);
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(count(ev, EV_DODGE_FAILED, P), 1);
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_TRUE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kind_of(w, P).sprint_speed);
}

// Any move ends the sprint (an attack, a skill), and so does a hit reaction.
void sprint_an_attack_or_a_reaction_ends_the_sprint() {
	for (int cmd : {CMD_LIGHT, CMD_SKILL_R}) {
		World w = sprinting_world();
		press(w, P, cmd);
		step1(w);
		EXPECT_GE(actor(w, P).move, 0) << command_name(cmd);
		EXPECT_FALSE(sprinting(w, P)) << command_name(cmd);
		EXPECT_FALSE(spent(w, P)) << command_name(cmd) << ": the held Shift + W is kept (#217)";
	}
	World r = sprinting_world();
	force(r, P, "flinch");
	step1(r);
	EXPECT_NE(actor(r, P).react_phase, RP_NONE);
	EXPECT_FALSE(sprinting(r, P));
	EXPECT_FALSE(spent(r, P));
}

// #217: Light 1 out of a sprint with Shift + W held throughout: no sprint inside the move, the sprint
// again on its walk-out tick (W held), built up from standing as ever: the run's 9 ticks, then
// 6 m/s^2 to 5.5; stamina drains from that tick.
void sprint_shift_w_held_through_a_light_resumes_on_the_first_free_tick() {
	World w = sprinting_world(true);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	EXPECT_FALSE(sprinting(w, P));
	const Real before = actor(w, P).stamina;
	const MoveDef &l1 = move_def(w, "light_1");
	const Real cw0 = l1.cast_walk_permille > 0 ? kd.run_speed * Real(l1.cast_walk_permille) * Real(0.001) : Real(0);
	step_until_free(w, P);
	EXPECT_EQ(actor(w, P).move_frame, 0);
	EXPECT_TRUE(sprinting(w, P)) << "the first free tick sprints";
	EXPECT_LT(actor(w, P).stamina, before) << "draining from that tick";
	Real expect_v = cw0;
	auto next_v = [&](Real v) {
		if (v < kd.run_speed) {
			return std::min(kd.run_speed, v + kd.accel_mps2 * kDt);
		}
		return std::min(kd.sprint_speed, v + kd.sprint_accel_mps2 * kDt);
	};
	expect_v = next_v(expect_v);
	EXPECT_NEAR(actor(w, P).walk_mps, expect_v, 2e-3f);
	for (int t = 2; t <= 30; ++t) {
		step1(w);
		expect_v = next_v(expect_v);
		EXPECT_TRUE(sprinting(w, P)) << "tick " << t;
		EXPECT_NEAR(actor(w, P).walk_mps, expect_v, 2e-3f) << "tick " << t;
	}
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed);
}

// #217: the same with Shift (or W) let go during the move: the walk-out runs, and stays at the run.
void sprint_released_during_the_move_the_walk_out_runs() {
	World w = sprinting_world();
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_LIGHT);
	steps(w, 5);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	press(w, P, CMD_SPRINT_RELEASE);
	step1(w);
	EXPECT_EQ(actor(w, P).held & (HELD_SPRINT | HELD_SPRINT_SPENT), 0);
	step_until_free(w, P);
	for (int t = 0; t < 30; ++t) {
		EXPECT_FALSE(sprinting(w, P)) << "tick " << t;
		step1(w);
	}
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed);
}

// #217: Shift + W held through the move, but the stamina is under min_stamina on the first free tick: the
// run, the hold used up (the start rule), and nothing drained.
void sprint_under_the_minimum_stamina_the_walk_out_runs() {
	World w = sprinting_world(true);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	set_stamina_delay(w, P, kd.sprint_min_stamina - 1, 1000);
	step_until_free(w, P);
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_TRUE(spent(w, P));
	steps(w, 30);
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed);
	EXPECT_EQ(actor(w, P).stamina, kd.sprint_min_stamina - 1) << "nothing drained";
}

// #217: a hit reaction out of a sprint, Shift + W held through it: the sprint again once the actor is free.
void sprint_shift_w_held_through_a_reaction_resumes_after_it() {
	World w = sprinting_world();
	force(w, P, "flinch");
	step1(w);
	ASSERT_NE(actor(w, P).react_phase, RP_NONE);
	step_until_free(w, P);
	EXPECT_TRUE(sprinting(w, P)) << "the first free tick sprints";
	steps(w, 30);
	EXPECT_EQ(actor(w, P).walk_mps, kind_of(w, P).sprint_speed);
}

// Shift + W pressed during a move (after it started) sprints when the character walks out of it.
void sprint_a_hold_that_arrives_during_a_move_sprints_after_it() {
	World w = make_world({"player"});
	place(w, P, 0, 14);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_LIGHT);
	steps(w, 3);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	hold(w, P, 0, -1);
	press(w, P, CMD_SPRINT_HOLD);
	for (int t = 0; t < 60 && actor(w, P).move >= 0; ++t) {
		EXPECT_FALSE(sprinting(w, P)) << "no sprint inside the move";
		step1(w);
	}
	ASSERT_EQ(actor(w, P).move, -1);
	EXPECT_TRUE(sprinting(w, P)) << "walking out of the move starts the sprint";
	steps(w, 30);
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed);
}

} // namespace

// What ends a sprint and what resumes it (#217): dodges, attacks and reactions, the walk-out, and a hold that arrives during a move.
TEST(Sprint, MovesAndReactionsEndItAndAHeldSprintResumes) {
	{
		SCOPED_TRACE("Sprint.ASideDodgeEndsTheSprintAndItResumesAfter");
		sprint_a_side_dodge_ends_the_sprint_and_it_resumes_after();
	}
	{
		SCOPED_TRACE("Sprint.ARefusedDodgeKeepsTheSprint");
		sprint_a_refused_dodge_keeps_the_sprint();
	}
	{
		SCOPED_TRACE("Sprint.AnAttackOrAReactionEndsTheSprint");
		sprint_an_attack_or_a_reaction_ends_the_sprint();
	}
	{
		SCOPED_TRACE("Sprint.ShiftWHeldThroughALightResumesOnTheFirstFreeTick");
		sprint_shift_w_held_through_a_light_resumes_on_the_first_free_tick();
	}
	{
		SCOPED_TRACE("Sprint.ReleasedDuringTheMoveTheWalkOutRuns");
		sprint_released_during_the_move_the_walk_out_runs();
	}
	{
		SCOPED_TRACE("Sprint.UnderTheMinimumStaminaTheWalkOutRuns");
		sprint_under_the_minimum_stamina_the_walk_out_runs();
	}
	{
		SCOPED_TRACE("Sprint.ShiftWHeldThroughAReactionResumesAfterIt");
		sprint_shift_w_held_through_a_reaction_resumes_after_it();
	}
	{
		SCOPED_TRACE("Sprint.AHoldThatArrivesDuringAMoveSprintsAfterIt");
		sprint_a_hold_that_arrives_during_a_move_sprints_after_it();
	}
}

namespace {

// Shift + W with no direction (a script can send that): nothing to sprint along, no drain; the hold stays.
void sprint_no_direction_held_no_sprint() {
	World w = make_world({"player"});
	place(w, P, 0, 14);
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 10);
	EXPECT_FALSE(sprinting(w, P));
	EXPECT_FALSE(spent(w, P));
	EXPECT_EQ(actor(w, P).stamina, kind_of(w, P).stamina_max);
	hold(w, P, 0, -1);
	step1(w);
	EXPECT_TRUE(sprinting(w, P));
}

// Hold and release on one tick (enum order: hold first) leave the keys up.
void sprint_hold_and_release_on_one_tick_leave_it_up() {
	World w = running_world();
	press(w, P, CMD_SPRINT_HOLD);
	press(w, P, CMD_SPRINT_RELEASE);
	step1(w);
	EXPECT_EQ(actor(w, P).held & (HELD_SPRINT | HELD_SPRINTING | HELD_SPRINT_SPENT), 0);
}

// The sprint goes over the walk mode (Caps Lock): walk -> run at 38 m/s^2 -> sprint at 6; released, back to
// the walk.
void sprint_it_goes_over_the_walk_mode() {
	World w = make_world({"player"});
	place(w, P, 0, 14);
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_WALK_TOGGLE);
	hold(w, P, 0, -1);
	steps(w, 20);
	ASSERT_EQ(actor(w, P).walk_mps, kd.walk_speed);
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 3);
	EXPECT_NEAR(actor(w, P).walk_mps, kd.walk_speed + 3 * kd.accel_mps2 * kDt, 2e-3f);
	step1(w);
	EXPECT_EQ(actor(w, P).walk_mps, kd.run_speed) << "the run on the 4th tick (#2059's 4.43 m/s)";
	steps(w, 20);
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed);
	press(w, P, CMD_SPRINT_RELEASE);
	steps(w, 7);
	EXPECT_EQ(actor(w, P).walk_mps, kd.walk_speed) << "back to the walk in 7 ticks";
	EXPECT_NE(actor(w, P).held & HELD_WALK, 0);
}

// A jump out of a sprint keeps the sprint's speed through the air (the steering does not brake it to the run).
void sprint_a_sprint_jump_keeps_its_speed() {
	World w = sprinting_world();
	const ActorKindDef &kd = kind_of(w, P);
	press(w, P, CMD_JUMP);
	steps(w, 10);
	ASSERT_GT(actor(w, P).pos.y, 0.0f);
	EXPECT_FALSE(sprinting(w, P));
	for (int t = 0; t < 20 && actor(w, P).pos.y > 0; ++t) {
		step1(w);
		const Vec3 &v = actor(w, P).vel;
		EXPECT_NEAR(std::sqrt(v.x * v.x + v.z * v.z), kd.sprint_speed, 1e-4f) << "air tick " << t;
	}
}

// A kind without a sprint block (the dummy) runs with Shift + W held.
void sprint_a_kind_without_a_sprint_runs() {
	World w = make_world();
	place(w, P, 8, 8);
	place(w, D, 0, 14, 0, -1);
	hold(w, D, 0, -1);
	press(w, D, CMD_SPRINT_HOLD);
	steps(w, 30);
	EXPECT_FALSE(sprinting(w, D));
	EXPECT_TRUE(spent(w, D));
	EXPECT_EQ(actor(w, D).walk_mps, kind_of(w, D).run_speed);
	EXPECT_EQ(actor(w, D).stamina, kind_of(w, D).stamina_max);
}

} // namespace

// Edge cases: no direction, hold and release on one tick, over the walk mode, a sprint jump, a kind without a sprint.
TEST(Sprint, InputEdgesTheWalkModeJumpsAndKindsWithout) {
	{
		SCOPED_TRACE("Sprint.NoDirectionHeldNoSprint");
		sprint_no_direction_held_no_sprint();
	}
	{
		SCOPED_TRACE("Sprint.HoldAndReleaseOnOneTickLeaveItUp");
		sprint_hold_and_release_on_one_tick_leave_it_up();
	}
	{
		SCOPED_TRACE("Sprint.ItGoesOverTheWalkMode");
		sprint_it_goes_over_the_walk_mode();
	}
	{
		SCOPED_TRACE("Sprint.ASprintJumpKeepsItsSpeed");
		sprint_a_sprint_jump_keeps_its_speed();
	}
	{
		SCOPED_TRACE("Sprint.AKindWithoutASprintRuns");
		sprint_a_kind_without_a_sprint_runs();
	}
}
