// Dodge input (#100): a Shift skill pressed within chord_frames of a dodge
// replaces it in place (Shift + E with a direction held), and every buffered
// press that never starts a move says why (command_dropped).
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

const Event *dropped(const std::vector<Event> &ev, int cmd) {
	for (const Event &e : ev) {
		if (e.type == EV_COMMAND_DROPPED && e.value == cmd) {
			return &e;
		}
	}
	return nullptr;
}

// A move bound on SKILL_SR whose windup dodge window (f1-f5) closes and opens again on `reopen` (with the guard
// break), and a far hitbox on f21-24: the gap a buffered dodge falls into. The sword player's own moves dodge on
// every frame since its clean slate (#2062).
World windup_world(int reopen) {
	json m = probe_move("windup_probe", "flinch", 0);
	m["phases"] = json{{"startup", 20}, {"active", 4}, {"recovery", 20}};
	m["hitboxes"][0]["frames"] = json::array({21, 24});
	m["hitboxes"][0]["radius"] = 0.5;
	m["cancel"] = json::array({json{{"frames", {1, 5}}, {"into", {"dodge"}}},
			json{{"frames", {reopen, 44}}, {"into", {"dodge", "guard_break"}}}});
	return make_custom_world({m}, [](json &a) {
		a["kinds"]["player"]["input"]["queue_abilities"] = false;
		a["kinds"]["player"]["input"]["queue_sequence"] = false;
		bind("SKILL_SR", "windup_probe")(a); }, {"player", "dummy"});
}

} // namespace

TEST(DodgeInput, ShiftSkillWithinChordFramesReplacesTheDodge) {
	for (int gap = 1; gap <= 2; ++gap) {
		SCOPED_TRACE(gap);
		World w = make_custom_world({}, shift_e_chord, {"player", "dummy"});
		face_off(w, 6);
		const Real max = w.data().kinds[actor(w, P).kind].stamina_max;
		press(w, P, CMD_DODGE_LEFT); // Shift completed the pair with A held: tick 1
		step1(w);
		ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
		EXPECT_NEAR(actor(w, P).face_x, -1.0f, 1e-6f);
		// Same tick is the reader's job (a chord on the dodge's tick drops the dodge).
		std::vector<Event> ev = steps(w, gap - 1);
		press(w, P, CMD_SKILL_SE); // E arrives `gap` frames after Shift
		auto more = step1(w);
		ev.insert(ev.end(), more.begin(), more.end());
		ASSERT_EQ(count(ev, EV_MOVE_UPGRADE), 1);
		EXPECT_EQ(first(ev, EV_MOVE_UPGRADE)->value, move_id(w, "dodge"));
		EXPECT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
		EXPECT_EQ(actor(w, P).move_frame, gap + 1) << "the frame count carries over";
		EXPECT_FLOAT_EQ(actor(w, P).stamina, max) << "the dodge's stamina comes back";
		EXPECT_EQ(actor(w, P).stats.dodges, 0);
		// The skill faces as if it had started first: no direction held, so the facing before the dodge (-Z, #98).
		EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-6f);
		EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f);
		// The dodge's travel is undone: what is left is the spin's own wind-up drift to the right (+X facing -Z), its
		// first linear root segment over its gap + 1 frames (#2040).
		const RootMotionDef &wind = move_def(w, "spinning_attack").root_motion[0];
		const Real drift = wind.right * static_cast<Real>(gap + 1) /
				static_cast<Real>(wind.frames.last - wind.frames.first + 1);
		EXPECT_NEAR(actor(w, P).pos.x, drift, 1e-5f) << "the dodge's travel is undone";
	}
}

// The skills turn to the camera (Pablo 2026-11-30): the upgraded skill faces the camera, not the dodge's held key,
// as one started from idle does.
TEST(DodgeInput, ShiftSkillWithAHeldDirectionFacesTheCamera) {
	World w = make_custom_world({}, shift_e_chord, {"player", "dummy"});
	face_off(w, 6);
	hold(w, P, 1, 0); // D held, the camera down -Z
	press(w, P, CMD_DODGE_RIGHT);
	step1(w);
	press(w, P, CMD_SKILL_SE);
	auto ev = step1(w);
	ASSERT_EQ(count(ev, EV_MOVE_UPGRADE), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
	EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-6f) << "the spin faces the camera (-Z), not D";
	EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f);
}

TEST(DodgeInput, ShiftSkillTooLateKeepsTheDodgeAndWaitsForItsCancel) {
	// The plain buffer (queue_abilities off, #135) with the Shift + E chord (shift_e_chord).
	World w = make_custom_world({}, [](json &a) {
		shift_e_chord(a);
		a["kinds"]["player"]["input"]["queue_abilities"] = false; }, {"player", "dummy"});
	face_off(w, 6);
	press(w, P, CMD_DODGE_LEFT);
	steps(w, 21);              // dodge frame 21
	press(w, P, CMD_SKILL_SE); // frame 22: past chord_frames
	auto ev = steps(w, 30);
	EXPECT_EQ(count(ev, EV_MOVE_UPGRADE), 0) << "too late to replace the dodge";
	// Pressed on frame 22, it lives to frame 31; the dodge cancels into attacks from 31 (#498, #1585).
	const Event *e = first(ev, EV_MOVE_START);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->move, move_id(w, "spinning_attack"));
	EXPECT_EQ(e->tick, static_cast<uint64_t>(move_def(w, "dodge").cancel[0].frames.first));
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 0);
	EXPECT_EQ(actor(w, P).stats.dodges, 1);
}

TEST(DodgeInput, ADodgeBufferedOutsideTheWindowExpiresWithTheMoveAndFrame) {
	World w = windup_world(25); // the plain buffer (queue_abilities off, #135)
	face_off(w, 6);
	// The windup's dodge window closes before the hit; the next one opens after it, past the buffer.
	const MoveDef &finisher = move_def(w, "windup_probe");
	const int windup_last = finisher.cancel[0].frames.last;
	const int buffer = w.data().kinds[actor(w, P).kind].buffer_frames;
	ASSERT_TRUE(finisher.cancel[0].into_mask & move_bit(move_id(w, "dodge")));
	ASSERT_EQ(finisher.cancel[0].frames.first, 1);
	ASSERT_GT(finisher.cancel[1].frames.first, windup_last + buffer) << "the press must expire between the windows";
	press(w, P, CMD_SKILL_SR);
	step1(w);
	steps(w, windup_last - 1);
	press(w, P, CMD_DODGE_LEFT); // the first frame past the windup window: usable for `buffer` ticks
	const int pressed = windup_last + 1;
	auto ev = steps(w, buffer + 10);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	const Event *e = dropped(ev, CMD_DODGE_LEFT);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, DROP_EXPIRED);
	EXPECT_EQ(e->tick, static_cast<uint64_t>(pressed + buffer - 1));
	EXPECT_EQ(e->move, move_id(w, "windup_probe"));
	EXPECT_EQ(e->value2, pressed + buffer - 1);
	EXPECT_EQ(e->reaction, -1);
	EXPECT_EQ(e->other, -1);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 1);
}

// #1585 (Hiran, 2026-11-20): a ground sword attack's windup is no commitment; the dodge cuts it at once.
TEST(DodgeInput, ADodgeCutsASwordAttacksWindup) {
	const std::pair<int, const char *> attacks[] = {{CMD_LIGHT, "light_1"}, {CMD_SKILL_Q, "gap_closer"}};
	for (const auto &[cmd, name] : attacks) {
		SCOPED_TRACE(name);
		World w = make_unqueued_world();
		face_off(w, 6);
		press(w, P, cmd);
		step1(w);
		ASSERT_EQ(actor(w, P).move, move_id(w, name));
		steps(w, 1);
		press(w, P, CMD_DODGE_LEFT); // the attack's frame 3
		auto ev = step1(w);
		EXPECT_EQ(actor(w, P).move, move_id(w, "dodge"));
		EXPECT_EQ(count(ev, EV_HIT), 0);
		EXPECT_EQ(actor(w, P).stats.dodges, 1);
	}
}

TEST(DodgeInput, ADodgePressedWhileStaggeredExpiresWithTheReaction) {
	World w = make_player_stagger_world(); // the stagger on a player (players_stagger)
	face_off(w, 6);
	force(w, P, "stagger"); // long lost control (shortened for players, still past the buffer)
	step1(w);
	press(w, P, CMD_DODGE_BACK);
	auto ev = steps(w, 12);
	const Event *e = dropped(ev, CMD_DODGE_BACK);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, DROP_EXPIRED);
	EXPECT_EQ(e->reaction, reaction_id(w, "stagger"));
	EXPECT_EQ(e->move, -1);
}

// The latest-press-wins queue (#135): the sequence queue (#699, on for the player since #1056) would start the
// dodge first instead (sequence_test.cpp).
TEST(DodgeInput, AnOlderPressLosingToANewerOneIsSuperseded) {
	World w = windup_world(12);
	face_off(w, 6);
	// Tick 1: the probe, whose second window opens the dodge and the guard break together, on frame 12.
	press(w, P, CMD_SKILL_SR);
	const CancelDef &windup = move_def(w, "windup_probe").cancel[0];
	const CancelDef &window = move_def(w, "windup_probe").cancel[1];
	const int chain = window.frames.first;
	ASSERT_EQ(windup.frames.first, 1);
	ASSERT_EQ(chain, 12);
	ASSERT_LT(windup.frames.last + 2, chain);
	ASSERT_TRUE(window.into_mask & move_bit(move_id(w, "dodge")));
	ASSERT_TRUE(window.into_mask & move_bit(move_id(w, "guard_break")));
	steps(w, windup.frames.last);
	press(w, P, CMD_DODGE_LEFT); // the first frame past the windup's window
	steps(w, 1);
	press(w, P, CMD_SKILL_E); // a frame later: the later press wins when the window opens
	auto ev = steps(w, chain - windup.frames.last - 1);
	const Event *e = dropped(ev, CMD_DODGE_LEFT);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->detail, DROP_SUPERSEDED);
	EXPECT_EQ(e->other, CMD_SKILL_E);
	EXPECT_EQ(e->tick, static_cast<uint64_t>(chain));
	EXPECT_EQ(actor(w, P).move, move_id(w, "guard_break")); // E since #2062
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED), 1);
}

SCRIPT_CHECK(DodgeInput, CommittedScriptDodgesFiveTimes, "m2b_dodge_input.json") {
	r.run_to_end();
	// No Shift chord on the sword player since its clean slate (#2062): the tick-2 R (the spin) no longer replaces the
	// first dodge but waits for its cancel window, so all five dodge presses dodge.
	EXPECT_EQ(r.w.state().actors[0].stats.dodges, 5) << "five dodge presses, none replaced";
}
