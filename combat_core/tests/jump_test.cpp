// Jump (#96): take-off frames, a flight under the jump's own gravity (#2039), the
// touchdown as the first landing frame, run speed kept, limited air steering,
// no skills in the air (the air slash is air_slash_test.cpp, #294), jumps from
// walk-out windows, falls when hit in the air.
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

struct JumpTrace {
	uint64_t takeoff = 0;
	uint64_t touchdown = 0;
	int air_ticks = 0;     // EV_JUMP_LAND value
	int touchdown_frame = 0;
	uint64_t end = 0;      // first tick with no move
	Real max_y = 0;
	int jump_phase_ticks = 0;
};

JumpTrace run_jump(World &w, int limit = 120) {
	JumpTrace tr;
	for (int t = 0; t < limit && tr.end == 0; ++t) {
		auto ev = step1(w);
		const ActorState &s = actor(w, P);
		tr.max_y = std::max(tr.max_y, s.pos.y);
		tr.jump_phase_ticks += w.phase(P) == PHASE_JUMP;
		if (const Event *e = first(ev, EV_JUMP, P)) {
			tr.takeoff = e->tick;
		}
		if (const Event *e = first(ev, EV_JUMP_LAND, P)) {
			tr.touchdown = e->tick;
			tr.air_ticks = e->value;
			tr.touchdown_frame = s.move_frame;
		}
		if (tr.takeoff > 0 && s.move < 0) {
			tr.end = w.tick();
		}
	}
	return tr;
}

} // namespace

TEST(Jump, StandingJumpRisesToItsApexAndLandsOnTheFirstLandingFrame) {
	World w = make_world();
	place(w, P, 0, 0, 0, -1);
	const json jf = json::parse(read_text(poses_path("moves/jump.json")));
	const MoveDef &md = move_def(w, "jump");
	const Real g = jf["jump"]["gravity_mps2"].get<Real>();
	const Real v0 = jf["jump"]["takeoff_mps"].get<Real>();
	const int want_active = jf["phases"]["active"].get<int>();
	EXPECT_FLOAT_EQ(md.jump.takeoff_mps, v0);
	EXPECT_FLOAT_EQ(md.jump.gravity_mps2, g) << "the Rig v2 jump's own gravity (#2039)";
	EXPECT_EQ(w.data().arena.gravity, 9.81f) << "launches and juggles keep the arena's gravity";
	EXPECT_EQ(md.active, want_active) << "the flight: active + 1 ticks in the air, take-off and touchdown included";
	hold(w, P, 0, 0, 1.0f); // camera turned away: a standing jump keeps its facing ("input", #98)
	press(w, P, CMD_JUMP);
	JumpTrace tr = run_jump(w);
	EXPECT_EQ(tr.takeoff, static_cast<uint64_t>(md.startup + 1)) << "the feet leave on the first active frame";
	EXPECT_NEAR(tr.max_y, v0 * v0 / (2 * g), 0.005f);
	EXPECT_EQ(tr.air_ticks, md.active + 1);
	EXPECT_EQ(tr.touchdown, static_cast<uint64_t>(md.last_active() + 1));
	EXPECT_EQ(tr.touchdown_frame, md.last_active() + 1) << "the touchdown tick is landing frame 1, no skipped frame";
	EXPECT_EQ(tr.jump_phase_ticks, md.active);
	EXPECT_EQ(tr.end, static_cast<uint64_t>(md.total() + 1));
	EXPECT_NEAR(tr.air_ticks / 60.0f, 2 * v0 / g, 1.5f / 60.0f);
	EXPECT_EQ(actor(w, P).pos.y, 0.0f);
	EXPECT_NEAR(actor(w, P).pos.x, 0.0f, 1e-6f);
	EXPECT_NEAR(actor(w, P).pos.z, 0.0f, 1e-6f);
	EXPECT_FLOAT_EQ(actor(w, P).face_z, -1.0f) << "facing kept";
	EXPECT_FLOAT_EQ(actor(w, P).stamina, w.data().kinds[actor(w, P).kind].stamina_max) << "no stamina cost";
}

TEST(Jump, RunningJumpKeepsTheRunSpeedThenSlowsOverTheLanding) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1); // out of the way
	hold(w, P, 0, -1);
	steps(w, 10);
	press(w, P, CMD_JUMP);
	const MoveDef &md = move_def(w, "jump");
	const Real run = w.data().kinds[actor(w, P).kind].run_speed;
	Real z_prev = actor(w, P).pos.z;
	hold(w, P, 0, 0); // let go: the jump keeps its speed anyway
	auto ev = steps(w, 1);
	ASSERT_EQ(actor(w, P).move, move_id(w, "jump"));
	for (int f = 2; f <= md.total(); ++f) {
		z_prev = actor(w, P).pos.z;
		ev = step1(w);
		const Real dz = z_prev - actor(w, P).pos.z;
		if (f <= md.last_active() + 1) {
			EXPECT_NEAR(dz, run / 60.0f, 1e-5f) << "frame " << f << ": run speed through take-off and flight";
		} else {
			const int k = f - md.last_active();
			EXPECT_NEAR(dz, run / 60.0f * Real(md.recovery - k + 1) / Real(md.recovery), 1e-5f) << "landing frame " << k;
		}
		if (f == md.first_active()) {
			ASSERT_NE(first(ev, EV_JUMP, P), nullptr);
			EXPECT_EQ(first(ev, EV_JUMP, P)->value, static_cast<int32_t>(run * 1000.0f + 0.5f)) << "take-off speed in mm/s";
			EXPECT_EQ(first(ev, EV_JUMP, P)->value, 4430) << "the 9CG run's 4.43 m/s (#2059)";
		}
	}
	step1(w);
	EXPECT_LT(actor(w, P).move, 0);
}

// The jump stays in the air active + 1 ticks, so a running jump flies run x that from the tick the feet leave to
// the touchdown (#2060: 41 ticks at 4.43 m/s, about 3 m).
TEST(Jump, RunningJumpFliesAboutThreeMetres) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	hold(w, P, 0, -1);
	steps(w, 10);
	press(w, P, CMD_JUMP);
	hold(w, P, 0, 0);
	const MoveDef &md = move_def(w, "jump");
	const int air_ticks = md.active + 1;
	const Real run = w.data().kinds[actor(w, P).kind].run_speed;
	Real z_before_takeoff = 0;
	Real z_touchdown = 0;
	bool flying = false;
	for (int t = 0; t < md.total() + 20; ++t) {
		const Real z = actor(w, P).pos.z;
		auto ev = step1(w);
		if (first(ev, EV_JUMP, P) != nullptr) {
			z_before_takeoff = z;
			flying = true;
		}
		if (first(ev, EV_JUMP_LAND, P) != nullptr) {
			ASSERT_TRUE(flying);
			z_touchdown = actor(w, P).pos.z;
			EXPECT_EQ(first(ev, EV_JUMP_LAND, P)->value, air_ticks);
			break;
		}
	}
	EXPECT_NEAR(z_before_takeoff - z_touchdown, run * Real(air_ticks) / 60.0f, 1e-3f);
}

// No double jump and no air steering (#2062, Pablo's list): a second Space in the air does nothing, and a key held
// in the air neither moves nor turns the body; the jump flies where it took off.
TEST(Jump, NoDoubleJumpAndNoAirSteering) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const MoveDef &md = move_def(w, "jump");
	EXPECT_EQ(md.jump.air_steer_mps2, 0.0f);
	for (const CancelDef &c : md.cancel) {
		EXPECT_FALSE(c.into_mask & move_bit(move_id(w, "z_double_jump"))) << "no cancel into the double jump";
	}
	press(w, P, CMD_JUMP);
	steps(w, md.startup + 10); // in the air
	ASSERT_GT(actor(w, P).pos.y, 0.0f);
	press(w, P, CMD_JUMP); // a second Space press in the air
	hold(w, P, 1, 0);      // D held
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0) << "no double jump";
	uint64_t land = 0;
	for (int t = 0; t < 200 && land == 0; ++t) {
		hold(w, P, 1, 0);
		ev = step1(w);
		EXPECT_EQ(actor(w, P).vel.x, 0.0f) << "no air steering";
		if (first(ev, EV_JUMP_LAND, P) != nullptr) {
			land = w.tick();
		}
	}
	EXPECT_GT(land, 0u);
	EXPECT_EQ(land, static_cast<uint64_t>(md.last_active() + 1)) << "the one jump's touchdown";
	EXPECT_EQ(actor(w, P).pos.x, 0.0f);
	EXPECT_FLOAT_EQ(actor(w, P).face_z, -1.0f) << "the body does not turn in the air";
}

TEST(Jump, NoSkillStartsInTheAirAndTheLandingCancelsIntoADodge) {
	World w = make_unqueued_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const MoveDef &md = move_def(w, "jump");
	press(w, P, CMD_JUMP);
	steps(w, 15);
	press(w, P, CMD_SKILL_Q); // the gap closer (Q since #2062)
	auto ev = steps(w, 1);
	// Skills stay grounded (#290 Q8); the heavy in the air is the sword moveset's air_plunge (#1056).
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0) << "skills stay grounded (#290 Q8)";
	steps(w, md.last_active() - 16 - 2);
	press(w, P, CMD_DODGE_BACK); // two ticks before touchdown: buffered
	ev = steps(w, 2);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0) << "no air dodge";
	EXPECT_EQ(actor(w, P).move, move_id(w, "jump"));
	ev = step1(w); // touchdown: landing frame 1 opens the dodge
	ASSERT_NE(first(ev, EV_JUMP_LAND, P), nullptr);
	ASSERT_NE(first(ev, EV_MOVE_START, P), nullptr);
	EXPECT_EQ(first(ev, EV_MOVE_START, P)->move, move_id(w, "dodge"));
}

TEST(Jump, StartsFromAMovesWalkOutWindowNotBefore) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	// light_1: no cancel window lists the jump (#2062), so it jumps where walking out does.
	const MoveDef &bs = move_def(w, "light_1");
	for (const CancelDef &c : bs.cancel) {
		ASSERT_FALSE(c.into_mask & move_bit(move_id(w, "jump"))) << "no cancel into the jump";
	}
	press(w, P, CMD_LIGHT);
	steps(w, 1);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	steps(w, bs.move_cancel - 3);
	press(w, P, CMD_JUMP); // on frame move_cancel - 1: buffered for one tick
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(actor(w, P).move_frame, bs.move_cancel - 1);
	ev = step1(w);
	ASSERT_NE(first(ev, EV_MOVE_START, P), nullptr);
	EXPECT_EQ(first(ev, EV_MOVE_START, P)->move, move_id(w, "jump")) << "a jump cancels recovery where walking out does";
}

TEST(Jump, DodgeCanBeJumpedOutOfAfterItsInvulnerability) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const MoveDef &dodge = move_def(w, "dodge");
	press(w, P, CMD_DODGE_BACK);
	steps(w, dodge.move_cancel - 1);
	press(w, P, CMD_JUMP);
	auto ev = step1(w);
	ASSERT_NE(first(ev, EV_MOVE_START, P), nullptr);
	EXPECT_EQ(first(ev, EV_MOVE_START, P)->move, move_id(w, "jump"));
	EXPECT_GT(dodge.move_cancel, dodge.invulnerable.last);
}

TEST(Jump, HurtboxRisesWithTheBody) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	press(w, P, CMD_JUMP);
	steps(w, 20);
	const ActorState &s = actor(w, P);
	ASSERT_GT(s.pos.y, 0.3f);
	const WorldShape h = w.hurtbox(P);
	EXPECT_TRUE(h.active) << "no invulnerability in a jump";
	EXPECT_NEAR(h.a.y, s.pos.y + h.radius, 1e-6f);
}

TEST(Jump, HitInTheAirFallsAndControlReturnsNoEarlierThanTheLanding) {
	World w = make_world();
	place(w, P, 0, 8, 0, -1);
	place(w, D, 8, 8, 0, 1);
	const MoveDef &md = move_def(w, "jump");
	press(w, P, CMD_JUMP);
	steps(w, md.startup + 16); // rising, near the apex
	const Real y0 = actor(w, P).pos.y;
	ASSERT_GT(y0, 0.4f);
	force(w, P, "flinch");
	uint64_t land = 0;
	uint64_t end = 0;
	for (int t = 0; t < 120 && end == 0; ++t) {
		auto ev = step1(w);
		EXPECT_EQ(actor(w, P).move, -1) << "the reaction replaced the jump";
		if (first(ev, EV_LAND, P) != nullptr) {
			land = w.tick();
		}
		if (first(ev, EV_REACTION_END, P) != nullptr) {
			end = w.tick();
		}
	}
	ASSERT_GT(land, 0u);
	ASSERT_GT(end, 0u);
	EXPECT_GE(end, land);
	EXPECT_EQ(actor(w, P).pos.y, 0.0f);
}

TEST(Jump, LinkRejectsAFlightThatDoesNotFillActive) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json m = json::parse(read_text(poses_path("moves/jump.json")));
	m["jump"]["takeoff_mps"] = 4.0;
	ASSERT_TRUE(w.load_moves(m.dump(), err)) << err;
	EXPECT_FALSE(w.ensure_linked(err));
	EXPECT_NE(err.find("active"), std::string::npos) << err;
}

// #2039: absent, the flight falls under the arena's 9.81 m/s^2 and no longer fills the 40 active frames.
TEST(Jump, TheFlightFallsUnderTheJumpsOwnGravity) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json m = json::parse(read_text(poses_path("moves/jump.json")));
	ASSERT_GT(m["jump"]["gravity_mps2"].get<Real>(), 0.0f);
	m["jump"].erase("gravity_mps2");
	ASSERT_TRUE(w.load_moves(m.dump(), err)) << err;
	EXPECT_FALSE(w.ensure_linked(err));
	EXPECT_NE(err.find("arena.json"), std::string::npos) << err;
	m["jump"]["gravity_mps2"] = -1.0;
	EXPECT_FALSE(w.load_moves(m.dump(), err));
	EXPECT_NE(err.find("gravity_mps2"), std::string::npos) << err;
}
