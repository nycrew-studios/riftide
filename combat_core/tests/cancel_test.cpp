// Cancel windows, command resolution, chord upgrades and cooldowns.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// Starts `cmd` at tick 1 with the dummy out of reach; Shift + E upgrades the gap closer (shift_e_chord).
World start_with(int cmd) {
	World w = make_custom_world({}, shift_e_chord, {"player", "dummy"});
	face_off(w, 6);
	press(w, P, cmd);
	step1(w);
	return w;
}

// The first frame of `from` that lets `into` start.
int opens(const World &w, const char *from, const char *into) {
	for (const CancelDef &c : move_def(w, from).cancel) {
		if (c.into_mask & move_bit(move_id(w, into))) {
			return c.frames.first;
		}
	}
	return -1;
}

} // namespace

// The Rig v2 lights (#2039) chain into the next light from their third window: light_1's opens on frame 18 (its
// dodge window spans the whole move, its block window opens on 11).
TEST(Cancel, LightChainsOnTheFirstFrameOfItsChainWindow) {
	World w = start_with(CMD_LIGHT);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	const int chain = move_def(w, "light_1").cancel[2].frames.first;
	ASSERT_EQ(chain, 18);
	press(w, P, CMD_LIGHT);        // tick 2, queued through startup and active
	auto ev = steps(w, chain - 1); // ticks 2..18
	EXPECT_EQ(count(ev, EV_MOVE_START), 1);
	const Event *e = first(ev, EV_MOVE_START);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->move, move_id(w, "light_2"));
	EXPECT_EQ(e->tick, static_cast<uint64_t>(chain)) << "light_1 frame 18 = its chain window's first frame";
	EXPECT_EQ(actor(w, P).move_frame, 1);
}

// The Rig v2 sandbox's lights (#2039, roll_cancel_s 0) dodge and roll out of any frame, the active ones too.
TEST(Cancel, TheLightsDodgeOutOfTheirActiveFrames) {
	World w = start_with(CMD_LIGHT);
	const MoveDef &l1 = move_def(w, "light_1");
	const MoveMask defensive =
			move_bit(move_id(w, "dodge")) | move_bit(move_id(w, "roll")) | move_bit(move_id(w, "block"));
	steps(w, l1.first_active()); // active frame 2 (active 12-15)
	EXPECT_EQ(w.phase(P), PHASE_ACTIVE);
	EXPECT_EQ(w.open_cancels(P), defensive) << "the dodge, the roll and the block";
	press(w, P, CMD_DODGE_BACK);
	auto ev = step1(w);
	const Event *e = first(ev, EV_MOVE_START);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->move, move_id(w, "dodge"));
	EXPECT_EQ(e->tick, static_cast<uint64_t>(l1.first_active() + 2)) << "light_1's third active frame";
}

TEST(Cancel, OpenCancelsMatchTheWindow) {
	World w = start_with(CMD_LIGHT);
	const MoveDef &l1 = move_def(w, "light_1");
	const MoveMask defensive =
			move_bit(move_id(w, "dodge")) | move_bit(move_id(w, "roll")) | move_bit(move_id(w, "block"));
	const MoveMask walk_out = move_bit(move_id(w, "jump"));
	const int last_act = l1.last_active();
	const int chain_from = l1.cancel[2].frames.first;
	steps(w, last_act - 1); // last active frame
	EXPECT_EQ(w.open_cancels(P), defensive) << "the dodge from frame 1, the block from 11 (#2039)";
	step1(w); // first recovery frame
	EXPECT_EQ(w.open_cancels(P), defensive);
	steps(w, chain_from - last_act - 2); // one frame before chain window
	const MoveMask before_chain = defensive | (chain_from - 1 >= l1.move_cancel ? walk_out : MoveMask{0});
	EXPECT_EQ(w.open_cancels(P), before_chain) << "light_2 waits for chain window";
	step1(w); // chain window opens: light_2 (cancel 2) and the skills (cancel 3)
	const MoveMask open = w.open_cancels(P);
	const MoveMask at_chain = defensive | l1.cancel[2].into_mask | l1.cancel[3].into_mask |
			(chain_from >= l1.move_cancel ? walk_out : MoveMask{0});
	EXPECT_EQ(open, at_chain);
	EXPECT_TRUE(open & move_bit(move_id(w, "light_2")));
	EXPECT_FALSE(open & move_bit(move_id(w, "heavy"))) << "the sword lights chain into no heavy (#1056)";
	EXPECT_TRUE(open & move_bit(move_id(w, "guard_break"))) << "but into the skills";
	EXPECT_FALSE(open & move_bit(move_id(w, "light_1")));
}

TEST(Cancel, LightCommandResolvesByContext) {
	World w = start_with(CMD_LIGHT);
	EXPECT_EQ(actor(w, P).move, move_id(w, "light_1")) << "from idle: light_1, never light_2";
	// S + left mouse is the same chain since the clean slate (#2062, no backstep slash): light_1 from idle, the
	// combo's next light inside its chain window.
	World b = start_with(CMD_BACKSTEP_SLASH);
	EXPECT_EQ(actor(b, P).move, move_id(b, "light_1"));
	const int chain = opens(b, "light_1", "light_2");
	ASSERT_GT(chain, 1);
	steps(b, chain - 2);
	press(b, P, CMD_BACKSTEP_SLASH);
	step1(b);
	EXPECT_EQ(actor(b, P).move, move_id(b, "light_2"));
}

TEST(Cancel, Light4LoopsIntoLight1) {
	World w = make_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 8, 0, -1);
	press(w, P, CMD_LIGHT);
	step1(w);
	// New World Sword & Shield 3-hit chain: light_1 -> light_2 -> light_3 -> light_1.
	const char *chain[] = {"light_1", "light_2", "light_3"};
	for (int k = 0; k < 2; ++k) {
		SCOPED_TRACE(chain[k]);
		ASSERT_EQ(actor(w, P).move, move_id(w, chain[k]));
		const int f = move_def(w, chain[k]).cancel[2].frames.first; // after the windup's and the dodge's windows
		steps(w, f - 2);
		press(w, P, CMD_LIGHT);
		step1(w);
		ASSERT_EQ(actor(w, P).move, move_id(w, chain[k + 1]));
		ASSERT_EQ(actor(w, P).move_frame, 1);
	}
	const int loop = move_def(w, "light_3").cancel[2].frames.first;
	ASSERT_EQ(loop, 33);
	steps(w, loop - 2); // light_3 frame 32, the frame before its chain window
	EXPECT_FALSE(w.open_cancels(P) & move_bit(move_id(w, "light_1")));
	press(w, P, CMD_LIGHT);
	auto ev = step1(w); // frame 33
	const Event *e = first(ev, EV_MOVE_START);
	ASSERT_NE(e, nullptr);
	EXPECT_EQ(e->move, move_id(w, "light_1"));
	EXPECT_EQ(actor(w, P).move_frame, 1);
}

// The three skills (#2062: Q, E, R; the right mouse is the block, no hit, no recovery to chain from) chain into light_1
// in their recovery, each on the first frame of its window into light_1.
TEST(Cancel, EverySkillChainsIntoLight1InItsRecovery) {
	const int cmds[] = {CMD_SKILL_Q, CMD_SKILL_E, CMD_SKILL_R};
	for (int cmd : cmds) {
		SCOPED_TRACE(command_name(cmd));
		World w = make_world();
		face_off(w, 8);
		press(w, P, cmd);
		step1(w);
		const int m = actor(w, P).move;
		ASSERT_GE(m, 0);
		const MoveDef &md = w.data().moves[m];
		const int chain = opens(w, md.name.c_str(), "light_1");
		ASSERT_GT(chain, md.last_active()) << "in the recovery";
		steps(w, chain - 3); // frame chain - 2
		press(w, P, CMD_LIGHT);
		auto ev = steps(w, 2);
		const Event *e = first(ev, EV_MOVE_START);
		ASSERT_NE(e, nullptr);
		EXPECT_EQ(e->move, move_id(w, "light_1"));
		EXPECT_EQ(e->tick, static_cast<uint64_t>(chain));
	}
}

TEST(Cancel, SkillChainsIntoAnotherSkill) {
	World e = start_with(CMD_SKILL_E); // the guard break (E since #2062): into the gap closer from f33
	const int gap_from = opens(e, "guard_break", "gap_closer");
	ASSERT_GT(gap_from, move_def(e, "guard_break").last_active());
	steps(e, gap_from - 2);
	press(e, P, CMD_SKILL_Q);
	step1(e);
	EXPECT_EQ(actor(e, P).move, move_id(e, "gap_closer"));
	EXPECT_EQ(e.tick(), static_cast<uint64_t>(gap_from));
}

TEST(Cancel, ShiftChordUpgradesWithinTwoFramesKeepingTheFrame) {
	World w = start_with(CMD_SKILL_Q); // gap_closer (Q since #2062) frame 1 at tick 1
	EXPECT_EQ(actor(w, P).cooldown[move_id(w, "gap_closer")], move_def(w, "gap_closer").cooldown_frames);
	step1(w);                    // frame 2
	press(w, P, CMD_SKILL_SE);   // Shift arrives 2 frames after E: frame 3
	auto ev = step1(w);
	ASSERT_EQ(count(ev, EV_MOVE_UPGRADE), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
	EXPECT_EQ(actor(w, P).move_frame, 3) << "zero added latency: the frame count carries over";
	EXPECT_EQ(actor(w, P).cooldown[move_id(w, "gap_closer")], 0) << "plain skill refunded";
	EXPECT_EQ(actor(w, P).cooldown[move_id(w, "spinning_attack")], move_def(w, "spinning_attack").cooldown_frames);
	// The gap closer's root motion is undone: the spin stands where one started directly stands on its frame 3.
	World direct = start_with(CMD_SKILL_SE);
	steps(direct, 2);
	ASSERT_EQ(actor(direct, P).move_frame, 3);
	EXPECT_NEAR(actor(w, P).pos.z, actor(direct, P).pos.z, 1e-6f);
	EXPECT_NEAR(actor(w, P).pos.x, actor(direct, P).pos.x, 1e-6f);
}

TEST(Cancel, ShiftChordTooLateDoesNotUpgrade) {
	World w = start_with(CMD_SKILL_Q);
	steps(w, 2);               // frame 3
	press(w, P, CMD_SKILL_SE); // frame 4
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_UPGRADE), 0);
	EXPECT_EQ(actor(w, P).move, move_id(w, "gap_closer"));
}

// The upgrade keeps the frame count, so an upgraded spin hits on the tick a direct one does.
TEST(Cancel, AnUpgradedSkillHitsOnTheSameTickAsADirectOne) {
	auto hit_tick = [](bool via_upgrade) {
		World w = make_custom_world({}, shift_e_chord, {"player", "dummy"});
		face_off(w, 1.0f);
		press(w, P, via_upgrade ? CMD_SKILL_Q : CMD_SKILL_SE); // E: the gap closer, upgraded below
		step1(w);
		if (via_upgrade) {
			press(w, P, CMD_SKILL_SE);
		}
		auto ev = steps(w, 30);
		const Event *h = first(ev, EV_HIT);
		return h ? h->tick : 0u;
	};
	const uint64_t direct = hit_tick(false);
	const World ref = make_world();
	EXPECT_EQ(direct, static_cast<uint64_t>(move_def(ref, "spinning_attack").first_active()));
	EXPECT_EQ(hit_tick(true), direct);
}

// Two presses on one tick from standing start one move; the other waits its turn in the sequence queue (#699)
// and starts on light_1's chain frame (f26, where its window into the skills opens).
TEST(Cancel, OneMoveStartPerTick) {
	World w = make_world();
	face_off(w, 6);
	press(w, P, CMD_LIGHT);
	press(w, P, CMD_SKILL_Q);
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_START), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "light_1"));
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_START), 0) << "the skill waits";
	EXPECT_EQ(actor(w, P).buffer[0].cmd, CMD_SKILL_Q);
	const int chain = opens(w, "light_1", "gap_closer");
	ASSERT_GT(chain, 2);
	ev = steps(w, chain - 2); // ticks 3..chain
	ASSERT_EQ(count(ev, EV_MOVE_START), 1);
	EXPECT_EQ(first(ev, EV_MOVE_START)->move, move_id(w, "gap_closer"));
	EXPECT_EQ(first(ev, EV_MOVE_START)->tick, static_cast<uint64_t>(chain));
}

TEST(Cancel, CooldownBlocksAndExpires) {
	World w = make_world();
	face_off(w, 12); // This test counts ticks; avoid Gap Closer's contact hitstop.
	press(w, P, CMD_SKILL_Q);
	step1(w);
	const int cd = move_def(w, "gap_closer").cooldown_frames;
	steps(w, 39); // through tick 40, gap closer over
	press(w, P, CMD_SKILL_Q);
	auto ev = step1(w); // tick 41
	ASSERT_EQ(count(ev, EV_COOLDOWN_BLOCKED), 1);
	EXPECT_EQ(first(ev, EV_COOLDOWN_BLOCKED)->value, cd - 40); // set on tick 1, counting down from tick 2
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(actor(w, P).buffer[0].cmd, -1) << "a blocked command is dropped, not kept";
	steps(w, cd - 42); // through tick cd - 1
	press(w, P, CMD_SKILL_Q);
	ev = step1(w); // tick cd: one frame left
	ASSERT_EQ(count(ev, EV_COOLDOWN_BLOCKED), 1);
	EXPECT_EQ(first(ev, EV_COOLDOWN_BLOCKED)->value, 1);
	press(w, P, CMD_SKILL_Q);
	ev = step1(w); // tick cd + 1: ready
	EXPECT_EQ(count(ev, EV_COOLDOWN_BLOCKED), 0);
	EXPECT_EQ(actor(w, P).move, move_id(w, "gap_closer"));
}
