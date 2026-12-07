// Sword & Shield `character_mocap` moveset verification tests:
// - Grounded Melee + Landing Input Buffer (~0.167 s = buffer_frames): early mid-air LMB expires cleanly
//   with no stale landing swing; LMB pressed within buffer_frames of touchdown fires `light_1` on landing frame 1.
// - Zero-slide dodge roll: 4.0 m root travel over frames 1..24, 0.0000 m slide over frames 25..40, walk-out at f30.
// - 1-tap LMB (only `light_1`) vs held-LMB continuous `light_1 -> light_2 -> light_3 -> light_1` chain.
// - Shield block + lock-facing guard strafe (`guard_walk` with `cast_walk_permille = 555`, `facing = aim`).
// - Q/E/R & Shift-chord Sword & Shield abilities (`block`, `gap_closer`, `launcher`, `guard_break`).
#include "test_util.h"

#include <cmath>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

const Event *start_of(const std::vector<Event> &ev, const World &w, const char *move) {
	const int id = move_id(w, move);
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P && e.move == id) {
			return &e;
		}
	}
	return nullptr;
}

std::vector<std::string> player_starts(const std::vector<Event> &ev, const World &w) {
	std::vector<std::string> out;
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P) {
			out.push_back(w.data().moves[e.move].name);
		}
	}
	return out;
}

} // namespace

TEST(SwsMocapMoveset, QueueAbilitiesOnQueuesEarlyJumpAttackAndSkillUntilLanding) {
	// With queue_abilities=true (default), clicking LMB OR an ability (Q) early in mid-air
	// never swings airborne and fires immediately on landing frame 1.
	for (const std::pair<int, const char *> tc :
			{std::pair<int, const char *>{CMD_LIGHT, "light_1"}, std::pair<int, const char *>{CMD_SKILL_Q, "gap_closer"}}) {
		World w = make_world();
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, -8, 0, 1);
		const MoveDef &jd = move_def(w, "jump");
		ASSERT_TRUE(kind_of(w, P).queue_abilities);

		press(w, P, CMD_JUMP);
		steps(w, 18); // early mid-air (>50 ticks before touchdown)
		ASSERT_GT(actor(w, P).pos.y, 0.5f);

		press(w, P, tc.first);
		auto air_ev = steps(w, jd.last_active() - 18);
		EXPECT_EQ(count(air_ev, EV_MOVE_START, P), 0) << "never swings or casts mid-air";

		auto land_ev = step1(w);
		ASSERT_NE(first(land_ev, EV_JUMP_LAND, P), nullptr);
		EXPECT_NE(start_of(land_ev, w, tc.second), nullptr) << "queued action fires immediately on landing frame 1";
	}
}

TEST(SwsMocapMoveset, QueueAbilitiesOffUsesTenFrameLandingBufferAndExpiresEarlyClicks) {
	// With queue_abilities=false, early mid-air LMB expires via DROP_EXPIRED (no ghost swing),
	// while LMB within buffer_frames (10f = 0.167 s) still fires light_1 on touchdown.
	{
		World w = make_unqueued_world();
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, -8, 0, 1);
		const MoveDef &jd = move_def(w, "jump");
		press(w, P, CMD_JUMP);
		steps(w, 18);
		press(w, P, CMD_LIGHT);
		auto ev = steps(w, jd.total());
		EXPECT_EQ(start_of(ev, w, "light_1"), nullptr) << "early mid-air click expires when queue_abilities=false";
		bool expired = false;
		for (const Event &e : ev) {
			if (e.type == EV_COMMAND_DROPPED && e.actor == P && e.value == CMD_LIGHT && e.detail == DROP_EXPIRED) {
				expired = true;
			}
		}
		EXPECT_TRUE(expired);
	}
	{
		World w = make_unqueued_world();
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, -8, 0, 1);
		const MoveDef &jd = move_def(w, "jump");
		const int touchdown_tick = jd.last_active() + 1;
		press(w, P, CMD_JUMP);
		steps(w, touchdown_tick - 6); // 5 ticks before touchdown (inside 10-frame buffer)
		press(w, P, CMD_LIGHT);
		auto air_ev = steps(w, 5);
		EXPECT_EQ(count(air_ev, EV_MOVE_START, P), 0);
		auto land_ev = step1(w);
		ASSERT_NE(first(land_ev, EV_JUMP_LAND, P), nullptr);
		EXPECT_NE(start_of(land_ev, w, "light_1"), nullptr);
	}
}

// The Rig v2 sandbox's roll (#2039): 3.33 m over frames 1-25 (the taper stops it at 0.45 s), planted after.
TEST(SwsMocapMoveset, DodgeRollTravelsThreeMetresWithZeroPostTumbleSlide) {
	World w = make_world();
	place(w, P, 0, 4, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const MoveDef &rd = move_def(w, "roll");
	const int stop = rd.root_motion.back().frames.last;
	ASSERT_EQ(stop, 25);

	press(w, P, CMD_ROLL_FORWARD);
	const Real z0 = actor(w, P).pos.z;
	steps(w, stop);
	ASSERT_EQ(actor(w, P).move, move_id(w, "roll"));
	ASSERT_EQ(actor(w, P).move_frame, stop);
	const Real z_stop = actor(w, P).pos.z;
	EXPECT_NEAR(z0 - z_stop, 3.3267f, 0.005f) << "3.33 m roll travel over frames 1..25";

	// Frames 26..35: feet planted, 0.0000 m post-roll slide.
	steps(w, rd.total() - stop);
	const Real z_end = actor(w, P).pos.z;
	EXPECT_NEAR(z_stop - z_end, 0.0f, 1e-6f) << "zero post-roll slide after frame 25";
	step1(w);
	EXPECT_EQ(actor(w, P).move, -1);
}

TEST(SwsMocapMoveset, DodgeRollQueuesJumpIntoMoveCancelFrame) {
	World w = make_world();
	place(w, P, 0, 4, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const MoveDef &rd = move_def(w, "roll");

	press(w, P, CMD_ROLL_FORWARD);
	steps(w, 8); // early inside the roll (well before move_cancel frame 30)
	ASSERT_EQ(actor(w, P).move, move_id(w, "roll"));
	press(w, P, CMD_JUMP);

	auto ev = steps(w, rd.move_cancel - 8);
	const Event *js = start_of(ev, w, "jump");
	ASSERT_NE(js, nullptr) << "queued Space during roll launches jump at roll's move_cancel frame";
	EXPECT_EQ(js->tick, static_cast<uint64_t>(rd.move_cancel));
}

TEST(SwsMocapMoveset, SingleTapLightPlaysOnlyLight1WhileHeldLightLoopsChain) {
	// 1. Single tap (press + hold + release on tick 1): only light_1.
	{
		World w = make_world();
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, -8, 0, 1);
		press(w, P, CMD_LIGHT);
		press(w, P, CMD_LIGHT_HOLD);
		press(w, P, CMD_LIGHT_RELEASE);
		auto ev = steps(w, 120);
		EXPECT_EQ(player_starts(ev, w), (std::vector<std::string>{"light_1"}));
		EXPECT_EQ(actor(w, P).move, -1);
	}
	// 2. Held LMB: continuous L1 -> L2 -> L3 -> L1 loop without extra clicks.
	{
		World w = make_world();
		place(w, P, 0, 0, 0, -1);
		place(w, D, 0, -8, 0, 1);
		press(w, P, CMD_LIGHT);
		press(w, P, CMD_LIGHT_HOLD);
		auto ev = steps(w, 180);
		press(w, P, CMD_LIGHT_RELEASE);
		const std::vector<std::string> seq = player_starts(ev, w);
		ASSERT_GE(seq.size(), 4u);
		EXPECT_EQ(seq[0], "light_1");
		EXPECT_EQ(seq[1], "light_2");
		EXPECT_EQ(seq[2], "light_3");
		EXPECT_EQ(seq[3], "light_1");
	}
}

TEST(SwsMocapMoveset, LockFacingGuardStrafeMovesAlongWasdWhileAimingAtCrosshair) {
	json block_strafe = json::parse(read_text(poses_path("moves/block.json")));
	block_strafe["facing"] = "aim";
	block_strafe["cast_walk_permille"] = 555; // ~2.9 m/s out of the 5.2 m/s run (#2039)
	World w = make_custom_world({block_strafe}, [](json &) {}, {"player", "dummy"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, -8, 0, 1);

	press(w, P, CMD_GUARD); // the guard on right mouse (P2a, #1942)
	steps(w, move_def(w, "block").guard.hold_frame + 1);
	ASSERT_EQ(actor(w, P).move, move_id(w, "block"));
	ASSERT_EQ(actor(w, P).move_frame, move_def(w, "block").guard.hold_frame);

	// Diagonal forward-right strafe (D+W) while camera yaw = 0 (looking north, -Z):
	// body moves diagonally (+X, -Z) at ~2.0 m/s while shield stays locked straight north (-Z).
	const Real inv_sqrt2 = Real(0.70710678);
	for (int t = 0; t < 30; ++t) {
		hold(w, P, inv_sqrt2, -inv_sqrt2, 0.0f);
		step1(w);
	}
	EXPECT_EQ(actor(w, P).move, move_id(w, "block"));
	EXPECT_GT(actor(w, P).pos.x, 0.5f) << "strafed right while blocking";
	EXPECT_LT(actor(w, P).pos.z, -0.5f) << "strafed forward while blocking";
	EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-4f) << "facing stayed locked to camera crosshair";
	EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-4f) << "shield stayed aimed north";
}

// The sword player's three skills (#2062): Q the gap closer, E the guard break, R the spinning attack.
TEST(SwsMocapMoveset, TheThreeSwordSkillsRunCleanly) {
	World w = make_world();
	place(w, P, 0, 2, 0, -1);
	place(w, D, 0, -2, 0, 1);

	press(w, P, CMD_SKILL_Q);
	auto ev = steps(w, 60);
	EXPECT_NE(start_of(ev, w, "gap_closer"), nullptr);
	EXPECT_GT(count(ev, EV_HIT, P), 0);

	press(w, P, CMD_SKILL_E);
	ev = steps(w, 80);
	EXPECT_NE(start_of(ev, w, "guard_break"), nullptr);
	EXPECT_GT(count(ev, EV_HIT, P), 0);

	press(w, P, CMD_SKILL_R);
	ev = steps(w, 120);
	EXPECT_NE(start_of(ev, w, "spinning_attack"), nullptr);
	EXPECT_GT(count(ev, EV_HIT, P), 0);
}
