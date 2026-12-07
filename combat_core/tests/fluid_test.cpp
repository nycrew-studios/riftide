// Fluid combat (#69, #70): walking out of a move's recovery (move_cancel) and
// startup steering toward the held direction. Frames come from poses/.
#include "test_util.h"

#include <algorithm>
#include <cmath>
#include <set>

using namespace combat;
using namespace combat::test;

namespace {

Real yaw_of(const ActorState &s) {
	return std::atan2(s.face_x, -s.face_z); // 0 = -Z, positive toward +X
}

Real deg(Real rad) {
	return rad * Real(180) / kPi;
}

// Starts `cmd` at tick 1, player at the origin facing -Z, dummy far away; `steered`: in make_steered_world.
World start_far(int cmd, bool steered = false) {
	World w = steered ? make_steered_world() : make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, cmd);
	step1(w);
	return w;
}

} // namespace

// --- Move cancel ------------------------------------------------------------

// The player's moves. The grunt's (#209) have none: its brain always holds a
// direction, and walking out would cut the recoveries its punishes rest on.
TEST(MoveCancel, EveryPlayerMoveHasAWindowInRecovery) {
	World w = make_world();
	const ActorKindDef &kd = w.data().kinds[w.data().find_kind("player")];
	std::set<int> moves;
	for (const CommandBinding &b : kd.commands) {
		moves.insert(b.moves.begin(), b.moves.end());
	}
	ASSERT_EQ(moves.size(), 11u) << "the allowlist's ten moves and the tonic (#2062)";
	for (int id : moves) {
		const MoveDef &m = w.data().moves[id];
		SCOPED_TRACE(m.name);
		if (m.kind == MoveKind::Guard) {
			continue; // the block (#492) is held, and Q let go ends it: no walk-out
		}
		EXPECT_GT(m.move_cancel, m.last_active());
		EXPECT_LE(m.move_cancel, m.total());
	}
}

TEST(MoveCancel, HeldDirectionWalksOutOnTheMoveCancelFrame) {
	// The right mouse is the block (held, no move cancel); Q, E and R the skills (#2062).
	const int cmds[] = {CMD_LIGHT, CMD_SKILL_Q, CMD_SKILL_E, CMD_SKILL_R, CMD_DODGE_LEFT, CMD_BACKSTEP_SLASH};
	for (int cmd : cmds) {
		SCOPED_TRACE(command_name(cmd));
		World w = start_far(cmd);
		const int m = actor(w, P).move;
		ASSERT_GE(m, 0);
		const int mc = w.data().moves[m].move_cancel;
		steps(w, mc - 3); // frame mc - 2, nothing held
		hold(w, P, 1, 0, 0); // D: walk +X
		auto ev = step1(w);  // frame mc - 1: too early
		EXPECT_EQ(actor(w, P).move, m);
		EXPECT_EQ(count(ev, EV_MOVE_CANCEL), 0);
		const Real x0 = actor(w, P).pos.x;
		const Real prev_v = actor(w, P).walk_mps;
		ev = step1(w); // frame mc
		ASSERT_EQ(count(ev, EV_MOVE_CANCEL), 1);
		EXPECT_EQ(first(ev, EV_MOVE_CANCEL)->value, mc);
		EXPECT_EQ(first(ev, EV_MOVE_CANCEL)->move, m);
		EXPECT_EQ(actor(w, P).move, -1);
		EXPECT_EQ(w.phase(P), PHASE_WALK);
		EXPECT_NEAR(actor(w, P).face_x, 1.0f, 1e-5f) << "walking faces the held direction";
		// #155: walking out eases up smoothly from standing (or from cast_walk speed if the move allows walking).
		const ActorKindDef &kd = kind_of(w, P);
		EXPECT_NEAR(actor(w, P).pos.x - x0, std::min(kd.run_speed, prev_v + kd.accel_mps2 * kDt) / 60.0f, 1e-5f)
				<< "walks on the same tick, continuing smoothly from prior speed";
	}
}

TEST(MoveCancel, NothingHeldRunsTheMoveOut) {
	World w = start_far(CMD_LIGHT);
	const MoveDef &md = move_def(w, "light_1");
	auto ev = steps(w, md.total() - 1); // through the last frame
	EXPECT_EQ(count(ev, EV_MOVE_CANCEL), 0);
	EXPECT_EQ(actor(w, P).move_frame, md.total());
}

// The Rig v2 light_1 (#2039) walks out from its _rec tail's f25 and starts light_1 again from f27: a click buffered
// on f24 waits through the walk-out window and wins.
TEST(MoveCancel, ABufferedAttackBeatsWalkingOut) {
	World w = start_far(CMD_LIGHT);
	const MoveDef &l1 = move_def(w, "light_1");
	const int mc = l1.move_cancel;
	int again = 0; // the tail's window into light_1
	for (const CancelDef &c : l1.cancel) {
		if (c.into_mask & move_bit(move_id(w, "light_1"))) {
			again = c.frames.first;
		}
	}
	ASSERT_GT(again, mc);
	steps(w, mc - 2); // frame mc - 1
	hold(w, P, 1, 0, 0);
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, again - (mc - 1)); // through move_cancel to the window into light_1
	EXPECT_EQ(count(ev, EV_MOVE_CANCEL), 0);
	EXPECT_EQ(actor(w, P).move, move_id(w, "light_1"));
	EXPECT_EQ(actor(w, P).move_frame, 1);
}

TEST(MoveCancel, HoldLmbAndWasdMovesAndChainsCleanlyThenWalksOutOnRelease) {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, CMD_LIGHT);
	press(w, P, CMD_LIGHT_HOLD);
	step1(w); // light_1 f1
	hold(w, P, 1, 0, 0); // strafe right (+X) while holding LMB
	auto ev = steps(w, 75); // enough ticks to chain light_1 -> light_2 -> light_3 -> light_1 while strafing
	EXPECT_EQ(count(ev, EV_MOVE_CANCEL), 0) << "holding LMB + WASD chains instead of twitch-cancelling into light_1";
	// Every swing faces the camera (Pablo 2026-11-30): D held turns none of them, so their steps go -Z, not +X.
	EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-4f) << "the swings face the camera, not D";
	EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-4f) << "the swings face the camera, not D";
	EXPECT_LT(actor(w, P).pos.x, Real(0.5)) << "held D does not carry the swings sideways";
	std::vector<std::string> seq;
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P) {
			seq.push_back(w.data().moves[e.move].name);
		}
	}
	ASSERT_GE(seq.size(), 3u);
	EXPECT_EQ(seq[0], "light_2");
	EXPECT_EQ(seq[1], "light_3");
	EXPECT_EQ(seq[2], "light_1");
	// Releasing LMB while still holding WASD walks out cleanly on the current swing's move_cancel frame.
	press(w, P, CMD_LIGHT_RELEASE);
	auto rel = steps(w, 30);
	EXPECT_GE(count(rel, EV_MOVE_CANCEL), 1);
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(w.phase(P), PHASE_WALK);
}

TEST(MoveCancel, HitStopDelaysIt) {
	World w = make_world();
	face_off(w, 1.2f);
	press(w, P, CMD_LIGHT);
	hold(w, P, 0, 0, 0);
	step1(w);
	const int hit = move_def(w, "light_1").hitboxes[0].frames.first; // 8
	auto ev = steps(w, hit - 1); // the hit on frame 8
	ASSERT_EQ(count(ev, EV_HIT), 1);
	const int stop = actor(w, P).freeze;
	ASSERT_GT(stop, 0);
	hold(w, P, 1, 0, 0);
	const int mc = move_def(w, "light_1").move_cancel;
	ev = steps(w, stop + (mc - hit) - 1);
	EXPECT_EQ(count(ev, EV_MOVE_CANCEL), 0);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_CANCEL), 1);
	EXPECT_EQ(first(ev, EV_MOVE_CANCEL)->tick, static_cast<uint64_t>(mc + stop));
}

TEST(MoveCancel, FrameDataCarriesTheWindowAndItsAdvantage) {
	World w = make_world();
	face_off(w, 1.2f);
	press(w, P, CMD_LIGHT);
	step1(w);
	auto ev = steps(w, move_def(w, "light_1").hitboxes[0].frames.first - 1); // the hit on f8
	const Event *h = first(ev, EV_HIT);
	ASSERT_NE(h, nullptr);
	const int mc = move_def(w, "light_1").move_cancel;
	EXPECT_EQ(h->hit.move_cancel, mc);
	EXPECT_EQ(h->hit.move_cancel_advantage, h->hit.stun + 1 + h->hit.frame - mc);
}

// --- Steering ---------------------------------------------------------------
// The player's sword attacks face the camera and do not steer since #1585; the steer still runs the monsters'
// moves, so these tests measure it on make_steered_world's.

TEST(Steer, LightTurnsAtTheCapThroughItsWindowThenLocks) {
	World w = start_far(CMD_LIGHT, true); // facing -Z (camera yaw 0, nothing held)
	const SteerDef &st = move_def(w, "light_1").steer;
	ASSERT_TRUE(st.enabled);
	hold(w, P, 1, 0, 0); // D: +X, 90 degrees to the right
	Real prev = yaw_of(actor(w, P));
	for (int f = 2; f <= st.frames.last; ++f) {
		step1(w);
		const Real y = yaw_of(actor(w, P));
		EXPECT_NEAR(deg(y - prev), st.max_deg_per_frame, 1e-3f) << "frame " << f;
		prev = y;
	}
	steps(w, 10);
	EXPECT_NEAR(yaw_of(actor(w, P)), prev, 1e-6f) << "locked after the window";
	EXPECT_NEAR(deg(prev), st.max_deg_per_frame * (st.frames.last - 1), 1e-3f);
}

TEST(Steer, SnapsOnceWithinTheCap) {
	World w = start_far(CMD_LIGHT, true);
	const Real cap = move_def(w, "light_1").steer.max_deg_per_frame;
	const Real a = (cap * Real(0.5)) * kPi / Real(180);
	hold(w, P, det_sin(a), -det_cos(a), 0);
	step1(w);
	EXPECT_NEAR(deg(yaw_of(actor(w, P))), cap * Real(0.5), 1e-3f);
}

TEST(Steer, NothingHeldKeepsTheFacing) {
	World w = start_far(CMD_SKILL_Q, true);
	steps(w, 6);
	EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-6f);
	EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f);
}

TEST(Steer, GapCloserDashCurvesTowardTheHeldDirection) {
	// The steered gap closer on its own key, Q (make_steered_world puts the heavy there).
	World w = make_custom_world({input_faced("gap_closer", 6, 10)}, nullptr, {"player", "dummy"});
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, CMD_SKILL_Q);
	step1(w);
	hold(w, P, 1, 0, 0);
	// Through the lunge's last frame, its last active one (#2040: the lunge is the active frames, 13-18).
	steps(w, move_def(w, "gap_closer").last_active() - 1);
	EXPECT_GT(actor(w, P).pos.x, 0.5f) << "the dash bent toward +X";
	EXPECT_LT(actor(w, P).pos.z, -1.5f);
}

// #98: for steered (input-facing) moves, the camera never turns the character. Turning it during
// the steer window with nothing held leaves the facing alone.
TEST(Steer, TheCameraNeverSteers) {
	for (int cmd : {CMD_LIGHT, CMD_BACKSTEP_SLASH, CMD_SKILL_Q}) {
		World w = start_far(cmd, true);
		hold(w, P, 0, 0, -kPi / 2); // camera turns to look down +X; nothing held
		steps(w, 5);
		EXPECT_NEAR(actor(w, P).face_x, 0.0f, 1e-6f) << "command " << cmd;
		EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-6f) << "command " << cmd;
	}
}

// The backstep slash faces away from the held direction: holding S (toward the camera) keeps it facing the
// camera's forward, holding A turns it right. No command reaches it since the clean slate (#2062); bound back on
// S + left mouse, it keeps the away-from-input facing measured until the facing is deleted.
TEST(Steer, BackstepSlashSteersAwayFromTheHeldDirection) {
	World w = make_custom_world({}, bind("BACKSTEP_SLASH", "backstep_slash"), {"player", "dummy"});
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, CMD_BACKSTEP_SLASH);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "backstep_slash"));
	const Real cap = move_def(w, "backstep_slash").steer.max_deg_per_frame;
	hold(w, P, 0, 1, 0); // S
	step1(w);
	EXPECT_NEAR(deg(yaw_of(actor(w, P))), 0.0f, 1e-3f);
	hold(w, P, -1, 0, 0); // A: away from it is +X, to the right
	step1(w);
	EXPECT_NEAR(deg(yaw_of(actor(w, P))), cap, 1e-3f);
}

TEST(Steer, DodgesNeverSteer) {
	World w = start_far(CMD_DODGE_LEFT);
	const Real fx = actor(w, P).face_x;
	const Real fz = actor(w, P).face_z;
	hold(w, P, 0, 1, 0);
	steps(w, 5);
	EXPECT_EQ(actor(w, P).face_x, fx);
	EXPECT_EQ(actor(w, P).face_z, fz);
}

TEST(Steer, AHeldChargeKeepsSteeringAtTheHeavyRate) {
	World w = make_steered_world(); // the heavy on Q (heavy_on_q)
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, CMD_SKILL_Q); // held, no release
	step1(w);
	const MoveDef &md = move_def(w, "heavy");
	hold(w, P, 0, 1, 0); // S: straight behind
	steps(w, 20);        // frames 2-6, then 15 ticks held at frame 6
	ASSERT_TRUE(actor(w, P).charging);
	// 20 steering ticks at the cap (frames 2-6, 15 held), still short of 180 degrees.
	EXPECT_NEAR(std::fabs(deg(yaw_of(actor(w, P)))), md.steer.max_deg_per_frame * 20, 1e-2f);
	press(w, P, CMD_SKILL_RELEASE);
	step1(w); // released: frame 7, past the window
	const Real y = yaw_of(actor(w, P));
	steps(w, 5);
	EXPECT_NEAR(yaw_of(actor(w, P)), y, 1e-6f);
}

TEST(Steer, HitboxesFollowTheSteeredFacing) {
	// light_1's arc is a full circle, so the heavy shows it: its arc is +-35 degrees, held D
	// steers it 6 degrees a frame on f2-f6 (30 in all), and its step (f11-f18, 1.2 m by its
	// first cut on f15) follows the locked facing. The dummy is about 70 degrees right of
	// the unsteered heavy at its cut, 1.8 m away: started facing -Z, it misses. Steered, the
	// dummy is about 25 degrees off its facing, 1.3 m away: it hits.
	auto hits = [](bool steer) {
		World w = make_steered_world();
		place(w, P, 0, 0);
		place(w, D, 1.65f, -1.8f, -1, 0);
		press(w, P, CMD_SKILL_Q); // the heavy on Q (heavy_on_q)
		press(w, P, CMD_SKILL_RELEASE); // a tap
		step1(w);
		if (steer) {
			hold(w, P, 1, 0, 0);
		}
		auto ev = steps(w, move_def(w, "heavy").hitboxes[0].frames.last - 1); // through f18
		return count(ev, EV_HIT);
	};
	EXPECT_EQ(hits(false), 0);
	EXPECT_EQ(hits(true), 1);
}

// --- Momentum (#71) ------------------------------------------------------------

namespace {

// Travel of light_1 over its whole length after `walk_ticks` of walking with
// input (x, z) (0 = standing), pressing LIGHT on the next tick with `press_in`
// held. The dummy is far away. Returns the distance from the move's start
// position, and the carried speed.
struct Lunge {
	Real dist = 0;
	Real carry = 0;
};

Lunge light_after_walk(int walk_ticks, Real x, Real z, Real press_x, Real press_z) {
	World w = make_steered_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	if (walk_ticks > 0) {
		hold(w, P, x, z, 0);
		steps(w, walk_ticks);
	}
	hold(w, P, press_x, press_z, 0);
	press(w, P, CMD_LIGHT);
	const Vec3 before = actor(w, P).pos;
	step1(w);
	Lunge out;
	out.carry = actor(w, P).carry_mps;
	hold(w, P, 0, 0, 0);
	steps(w, move_def(w, "light_1").total() - 1);
	const Real dx = actor(w, P).pos.x - before.x;
	const Real dz = actor(w, P).pos.z - before.z;
	out.dist = std::sqrt(dx * dx + dz * dz);
	return out;
}

} // namespace

// No movement during swings (#2062): the run carries nothing into a light, which travels as from standing.
TEST(Momentum, TheRunCarriesNothingIntoALight) {
	World w = make_world();
	EXPECT_FALSE(move_def(w, "light_1").carry.enabled);
	const Lunge still = light_after_walk(0, 0, 0, 0, 0);
	const Lunge run = light_after_walk(20, 0, -1, 0, 0);
	EXPECT_EQ(still.carry, 0.0f);
	EXPECT_EQ(run.carry, 0.0f);
	EXPECT_NEAR(run.dist, still.dist, 1e-5f);
}

// A move cancelled into another carries its root-motion step (#256,
// Replay.CommittedLightCarry). The dodge is the Rig v2 sandbox's roll (#2039):
// its step stops on frame 25, before its cancels open on 30, so a light queued
// during it starts on frame 30 and carries nothing; pressed after the dodge has
// ended it carries nothing either, and the walk before the dodge never reaches
// the light.
TEST(Momentum, ADodgeCarriesIntoALightOnlyWhileItsStepMoves) {
	auto light_after_dodge = [](int pressed_on) {
		World w = make_world();
		place(w, P, 0, 0);
		place(w, D, 8, 8);
		hold(w, P, 0, -1, 0);
		steps(w, 20);
		press(w, P, CMD_DODGE_FORWARD);
		step1(w);
		EXPECT_EQ(actor(w, P).carry_mps, 0.0f) << "the dodge has no carry block";
		hold(w, P, 0, 0, 0); // let go, so frame 16 does not walk out of it (move_cancel)
		steps(w, pressed_on - 2);
		press(w, P, CMD_LIGHT); // dodge frame `pressed_on`
		while (actor(w, P).move == move_id(w, "dodge")) {
			step1(w);
		}
		EXPECT_EQ(actor(w, P).move, move_id(w, "light_1"));
		return actor(w, P).carry_mps;
	};
	World w = make_world();
	const MoveDef &dodge = move_def(w, "dodge");
	// The step on frame f: its one-frame root motion segment, played whole (linear over one frame).
	auto step_mps = [&](int f) {
		Real m = 0;
		for (const RootMotionDef &rm : dodge.root_motion) {
			if (rm.frames.contains(f)) {
				EXPECT_EQ(rm.frames.length(), 1) << "frame " << f;
				m += rm.forward;
			}
		}
		return m / kDt;
	};
	const int from = dodge.cancel[1].frames.first; // 30: the dodge's chain into the attacks
	ASSERT_EQ(from, 30);
	ASSERT_LT(dodge.root_motion.back().frames.last, from) << "the roll has stopped before its cancels";
	EXPECT_EQ(step_mps(from), 0.0f);
	EXPECT_EQ(light_after_dodge(2), 0.0f) << "queued: starts on frame 30, the roll already still";
	EXPECT_EQ(light_after_dodge(from + 1), 0.0f) << "pressed on frame 31: nothing either";
	EXPECT_EQ(light_after_dodge(dodge.total() + 1), 0.0f) << "the dodge is over; the walk is not carried";
}

// The gap closer's dash is authored frame by frame over the whole move: it covers
// its root motion, starting and ending slower than its average speed.
TEST(Momentum, GapCloserEasesInAndOut) {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, CMD_SKILL_Q);
	const MoveDef &md = move_def(w, "gap_closer");
	std::vector<Real> z;
	Real prev = 0;
	for (int f = 1; f <= md.total(); ++f) {
		step1(w);
		z.push_back(prev - actor(w, P).pos.z);
		prev = actor(w, P).pos.z;
	}
	Real total = 0;
	for (const RootMotionDef &rm : md.root_motion) {
		total += rm.forward;
	}
	const Real mean = total / Real(md.total());
	const Real peak = *std::max_element(z.begin(), z.end());
	EXPECT_NEAR(-prev, total, 1e-4f);
	EXPECT_LT(z.front(), mean) << "a soft start, not the old constant speed";
	EXPECT_LT(z.back(), mean) << "a soft end";
	EXPECT_LT(z.front(), peak);
	EXPECT_LT(z.back(), peak);
}

// New World Shield Bash (`guard_break`) steps in 0.9 m during startup and stops before recovery.
TEST(Momentum, GuardBreakIsStationary) {
	World w = make_world();
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	press(w, P, CMD_SKILL_E); // E since #2062
	const MoveDef &md = move_def(w, "guard_break");
	Real total = 0;
	for (const RootMotionDef &rm : md.root_motion) {
		total += rm.forward;
	}
	steps(w, md.total());
	EXPECT_NEAR(-actor(w, P).pos.z, total, 1e-4f);
}
