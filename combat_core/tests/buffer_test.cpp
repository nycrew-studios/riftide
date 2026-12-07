// Command buffer: 10-frame life, the latest press wins (#135, with the sequence queue off), paused during
// hit-stop.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

int buffered(const World &w, int a, int cmd) {
	for (const BufferedCommand &b : actor(w, a).buffer) {
		if (b.cmd == cmd) {
			return b.frames_left;
		}
	}
	return 0;
}

// The latest-press-wins queue (#135): queue_abilities on, the sequence queue (#699, on for the player in
// poses/actors.json since #1056) off. sequence_test.cpp checks the sequence queue. The parked heavy on Q (heavy_on_q,
// P1a #1940) is the move these tests buffer behind.
World latest_wins_world() {
	return make_custom_world({heavy_on_q_move()}, [](json &a) {
		heavy_on_q(a);
		a["kinds"]["player"]["input"]["queue_sequence"] = false;
	},
			{"player", "dummy"});
}

// A tap heavy (on Q) started on tick 1: 14 / 4 / 24, its chain into light_1 and the skills from frame 19.
void tap_heavy(World &w) {
	press(w, P, CMD_SKILL_Q);
	press(w, P, CMD_SKILL_RELEASE);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "heavy"));
}

} // namespace

TEST(Buffer, CommandPushedAtTIsStillUsableAtTPlus9) {
	World w = make_unqueued_world(); // the plain buffer (queue_abilities off, #135): a press lives 10 ticks
	face_off(w, 6);                  // out of reach: no hits, no hit-stop
	const int opens = move_def(w, "dodge").cancel[1].frames.first; // 30: the dodge's chain into light_1 (#2039)
	ASSERT_EQ(opens, 30);
	press(w, P, CMD_DODGE_BACK); // tick 1 = dodge frame 1
	steps(w, opens - 10);        // through tick 20
	press(w, P, CMD_LIGHT);      // tick 21 = T
	auto ev = steps(w, 8);       // through tick 28 (dodge frame 1 was the only start)
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	ev = step1(w); // tick 29
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	EXPECT_EQ(buffered(w, P, CMD_LIGHT), 1) << "one frame of life left after tick T + 8";
	// Tick 30 = T + 9 is the dodge's first chain frame: the 10th tick of the command's life.
	ev = step1(w);
	ASSERT_EQ(count(ev, EV_MOVE_START), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "light_1"));
	EXPECT_EQ(w.tick(), 30u);
}

TEST(Buffer, CommandExpiresAfterTenFrames) {
	World w = make_unqueued_heavy_world(); // the plain buffer (queue_abilities off, #135), the heavy on Q
	face_off(w, 6);
	// A tap heavy only cancels into dodge, so a buffered skill can never start.
	press(w, P, CMD_SKILL_Q);
	press(w, P, CMD_SKILL_RELEASE);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "heavy"));
	press(w, P, CMD_SKILL_E); // tick 2 (the gap closer, Q since #2062)
	steps(w, 1);
	EXPECT_EQ(buffered(w, P, CMD_SKILL_E), 9);
	steps(w, 8); // through tick 10
	EXPECT_EQ(buffered(w, P, CMD_SKILL_E), 1);
	steps(w, 1); // tick 11: the 10th tick of its life ends
	EXPECT_EQ(buffered(w, P, CMD_SKILL_E), 0);
	EXPECT_EQ(actor(w, P).buffer[0].cmd, -1);
}

TEST(Buffer, DoesNotAgeDuringHitStopSoAFrozenActorStillBuffers) {
	World w = make_unqueued_heavy_world(); // the plain buffer: a press can expire; the heavy on Q
	face_off(w, 1.2f);
	const MoveDef &l1 = move_def(w, "light_1");
	const int hit = l1.hitboxes[0].frames.first;
	const int chain = l1.cancel[2].frames.first;  // light_1 -> light_2 (after the windup's and the dodge's)
	ASSERT_GT(chain, hit);
	const int press_at = chain - 9; // alive through tick chain without pause; with hitstop, chain comes at chain + freeze
	press(w, P, CMD_LIGHT); // tick 1, light_1 hits on tick `hit`
	steps(w, press_at - 1);
	press(w, P, CMD_LIGHT); // tick `press_at`
	auto ev = steps(w, hit - press_at + 1); // through tick `hit`
	ASSERT_EQ(count(ev, EV_HIT), 1);
	const int freeze = actor(w, P).freeze;
	EXPECT_EQ(freeze, reaction_def(w, "flinch").hitstop);
	const int left = buffered(w, P, CMD_LIGHT);
	EXPECT_EQ(left, 10 - (hit - press_at + 1)); // aged on ticks press_at..hit
	press(w, P, CMD_SKILL_Q); // the heavy, pressed during hit-stop; light_1 cannot cancel into heavy
	steps(w, freeze);
	EXPECT_EQ(buffered(w, P, CMD_LIGHT), left) << "no ageing while frozen";
	EXPECT_EQ(buffered(w, P, CMD_SKILL_Q), 10) << "a frozen actor still buffers input";
	// Without the pause the LIGHT would have expired before tick chain + freeze; it starts light_2
	// on light_1's chain frame (tick chain + the hold) instead.
	ev = steps(w, chain - hit);
	const Event *start = first(ev, EV_MOVE_START, P);
	ASSERT_NE(start, nullptr);
	EXPECT_EQ(start->move, move_id(w, "light_2"));
	EXPECT_EQ(start->tick, static_cast<uint64_t>(chain + freeze));
}

TEST(Buffer, OverflowDropsOldest) {
	World w = latest_wins_world(); // the sequence queue refuses a press when full instead (sequence_test)
	face_off(w, 6);
	tap_heavy(w);
	// Nine commands the heavy cannot cancel into before frame 19 (the block it can from frame 1, #570); only
	// kBufferSlots survive.
	const int cmds[] = {CMD_SPELL_1, CMD_SKILL_E, CMD_SKILL_R, CMD_SKILL_SQ, CMD_SKILL_SE, CMD_SKILL_SR, CMD_LIGHT,
			CMD_BACKSTEP_SLASH, CMD_SKILL_Q};
	for (int c : cmds) {
		press(w, P, c);
		step1(w);
	}
	EXPECT_EQ(buffered(w, P, CMD_SPELL_1), 0) << "oldest dropped on overflow";
	EXPECT_GT(buffered(w, P, CMD_SKILL_Q), 0);
	EXPECT_EQ(actor(w, P).move, move_id(w, "heavy"));
}

// The sword lights chain into the next light only (#1056), so the heavy's chain window (frame 19) holds the presses.
TEST(Buffer, LatestPressWinsAndOlderPressesAreDropped) {
	World w = latest_wins_world();
	face_off(w, 6);
	tap_heavy(w);
	const int chain = move_def(w, "heavy").cancel[1].frames.first; // 19
	ASSERT_EQ(chain, 19);
	steps(w, 11);
	press(w, P, CMD_SKILL_R); // tick 13
	steps(w, 2);
	press(w, P, CMD_SKILL_E); // tick 15: the later press (the guard break, E since #2062)
	auto ev = steps(w, 5);    // through tick 19, the heavy's first recovery frame
	const Event *e = first(ev, EV_MOVE_START);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->move, move_id(w, "guard_break"));
	EXPECT_EQ(e->tick, static_cast<uint64_t>(chain));
	EXPECT_EQ(buffered(w, P, CMD_SKILL_R), 0) << "the older press lost";
	EXPECT_EQ(actor(w, P).cooldown[move_id(w, "spinning_attack")], 0);
}

TEST(Buffer, PressesOnTheSameTickKeepBufferOrder) {
	World w = latest_wins_world();
	face_off(w, 6);
	tap_heavy(w);
	steps(w, 11);
	press(w, P, CMD_LIGHT); // tick 13, both on one tick: neither is later
	press(w, P, CMD_SKILL_E);
	auto ev = steps(w, 7); // through tick 19, the heavy's chain frame
	const Event *e = first(ev, EV_MOVE_START);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->move, move_id(w, "light_1")) << "same tick: command order, as before";
	EXPECT_EQ(e->tick, 19u);
	EXPECT_EQ(buffered(w, P, CMD_SKILL_E), 3) << "a same-tick press is not dropped (pressed tick 13, aged 7)";
}
