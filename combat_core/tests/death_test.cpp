// Death, respawn and the per-actor random stream (#208): a KO'd actor lies down
// for good with no hurtbox and no pushbox, comes back at its spawn point after
// the kind's death.respawn_frames, and every actor draws from its own seeded
// xorshift32. Also det_atan2, the brain's direction-to-yaw maths (#212).
#include "test_util.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace combat::test {
namespace {

constexpr int kHp = 30; // under light_1's 40 damage: one light KOs

// Two players on squads 1 and 2 (P attacks, D is the target; #586) with kHp health; SKILL_SE is a probe
// that hits anything within 20 m for 1 damage. `death` patches the kind's
// death block in (null: no block, so actors.json's own is taken out).
World death_world(const json &death, int hp = kHp) {
	World w = make_custom_world({probe_move("big", "flinch", 0)}, [&](json &a) {
		json &k = a["kinds"]["player"];
		k["commands"]["SKILL_SE"] = json{{"moves", json::array({"big"})}};
		k["max_hp"] = hp;
		if (death.is_null()) {
			k.erase("death");
		} else {
			k["death"] = death;
		}
	},
			{"player", "player"});
	set_team(w, D, 2);
	return w;
}

json respawn_after(int frames) {
	return json{{"reaction", "knockdown"}, {"respawn_frames", frames}};
}

// P's light KOs D from 1 m; returns the KO tick (0 if none came).
uint64_t ko_by_light(World &w) {
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	for (int n = 0; n < 60; ++n) {
		w.step();
		for (const Event &e : w.drain_events()) {
			if (e.type == EV_KO && e.actor == D) {
				return e.tick;
			}
		}
	}
	ADD_FAILURE() << "the light never KO'd the target";
	return 0;
}

Real wrapped_diff(Real a, Real b) {
	Real d = std::fmod(std::fabs(a - b), Real(2) * kPi);
	return d > kPi ? Real(2) * kPi - d : d;
}

TEST(Death, KoFromALightIsAKnockdownThatNeverGetsUp) {
	World w = death_world(json()); // no death block: a knockdown, never a respawn
	EXPECT_EQ(kind_of(w, D).death_reaction, reaction_id(w, "knockdown"));
	EXPECT_EQ(kind_of(w, D).respawn_frames, 0);
	ASSERT_GT(ko_by_light(w), 0u);
	EXPECT_EQ(actor(w, D).hp, 0);
	EXPECT_EQ(actor(w, D).ko, 1);
	EXPECT_EQ(actor(w, D).reaction, reaction_id(w, "knockdown")) << "the light's flinch became the death reaction";
	auto ev = steps(w, 2000);
	EXPECT_EQ(count(ev, EV_REACTION_END, D), 0) << "it never gets up";
	EXPECT_EQ(count(ev, EV_RESPAWN), 0);
	EXPECT_EQ(count(ev, EV_LAND, D), 1);
	EXPECT_EQ(actor(w, D).react_phase, RP_DOWN);
	EXPECT_EQ(w.phase(D), PHASE_DOWN);
	EXPECT_EQ(actor(w, D).ko_frames, 2000);
	EXPECT_EQ(actor(w, D).pos.y, 0.0f);
}

TEST(Death, NullRespawnFramesNeverRespawns) {
	World w = death_world(json{{"reaction", "knockdown"}, {"respawn_frames", nullptr}});
	ASSERT_GT(ko_by_light(w), 0u);
	auto ev = steps(w, 2000);
	EXPECT_EQ(count(ev, EV_RESPAWN), 0);
	EXPECT_EQ(actor(w, D).ko, 1);
	EXPECT_EQ(actor(w, D).react_phase, RP_DOWN);
}

TEST(Death, KoWhileAirborneFallsFirstThenStaysDown) {
	World w = death_world(json(), 1);
	face_off(w, 1.0f);
	force(w, D, "launch");
	steps(w, 8);
	ASSERT_EQ(actor(w, D).react_phase, RP_AIR);
	ASSERT_GT(actor(w, D).pos.y, 0.0f);
	press(w, P, CMD_SKILL_SE);
	auto ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_KO, D), 1);
	ASSERT_NE(first(ev, EV_HIT, P), nullptr);
	EXPECT_EQ(first(ev, EV_HIT, P)->detail, HIT_JUGGLE) << "an airborne target is juggled, not knocked down";
	EXPECT_EQ(actor(w, D).reaction, reaction_id(w, "launch"));
	ev = steps(w, 1000);
	EXPECT_EQ(count(ev, EV_LAND, D), 1);
	EXPECT_EQ(count(ev, EV_REACTION_END, D), 0) << "launch has 0 down frames: only the KO keeps it lying";
	EXPECT_EQ(actor(w, D).react_phase, RP_DOWN);
	EXPECT_EQ(actor(w, D).pos.y, 0.0f);
}

TEST(Death, KoBodyTakesNoHitsBlocksNobodyAndIgnoresInput) {
	World w = death_world(json());
	ASSERT_GT(ko_by_light(w), 0u);
	steps(w, 200); // lying down
	ASSERT_EQ(actor(w, D).react_phase, RP_DOWN);
	EXPECT_FALSE(w.hurtbox(D).active);
	const ActorState lying = actor(w, D);

	// No hurtbox: the probe reaches 20 m, and still nothing (not even an evade).
	press(w, P, CMD_SKILL_SE);
	auto ev = steps(w, 30);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 1);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(count(ev, EV_EVADE), 0);
	EXPECT_EQ(actor(w, D).stats.hits_taken, 1);

	// No pushbox: P standing on the body pushes nobody.
	place(w, P, lying.pos.x, lying.pos.z, 0, -1);
	const Vec3 p_at = actor(w, P).pos;
	steps(w, 5);
	EXPECT_EQ(actor(w, P).pos.x, p_at.x);
	EXPECT_EQ(actor(w, P).pos.z, p_at.z);
	EXPECT_EQ(actor(w, D).pos.x, lying.pos.x);
	EXPECT_EQ(actor(w, D).pos.z, lying.pos.z);

	// Inputs, commands and forced reactions are ignored, and stamina does not come back.
	set_stamina(w, D, 10);
	hold(w, D, 1, 0);
	press(w, D, CMD_LIGHT);
	press(w, D, CMD_DODGE_LEFT);
	ev = steps(w, 1);
	force(w, D, "flinch");
	auto later = steps(w, 60);
	ev.insert(ev.end(), later.begin(), later.end());
	EXPECT_EQ(count(ev, EV_MOVE_START, D), 0);
	EXPECT_EQ(count(ev, EV_FORCED_REACTION, D), 0);
	EXPECT_EQ(count(ev, EV_COMMAND_DROPPED, D), 0) << "nothing was buffered";
	EXPECT_EQ(actor(w, D).move, -1);
	EXPECT_EQ(actor(w, D).buffer[0].cmd, -1);
	EXPECT_EQ(actor(w, D).in_move_x, 0.0f);
	EXPECT_EQ(actor(w, D).reaction, reaction_id(w, "knockdown"));
	EXPECT_EQ(actor(w, D).stamina, 10.0f);
	EXPECT_EQ(actor(w, D).pos.x, lying.pos.x);
	EXPECT_EQ(actor(w, D).pos.z, lying.pos.z);
}

TEST(Death, RespawnsAtSpawnWithFullHealthOnKoPlusRespawnFrames) {
	World w = death_world(respawn_after(300));
	const uint64_t ko = ko_by_light(w);
	ASSERT_GT(ko, 0u);
	const FightStats stats = actor(w, D).stats;
	EXPECT_EQ(stats.hits_taken, 1);
	EXPECT_EQ(stats.damage_taken, move_def(w, "light_1").damage);
	const FightStats attacker_stats = actor(w, P).stats;
	std::vector<Event> ev;
	while (w.tick() < ko + 299) {
		auto e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	EXPECT_EQ(count(ev, EV_RESPAWN), 0);
	EXPECT_EQ(actor(w, D).ko, 1);
	EXPECT_EQ(actor(w, D).ko_frames, 299);
	const uint32_t rng = actor(w, D).rng;

	ev = step1(w); // tick KO + 300
	ASSERT_EQ(count(ev, EV_RESPAWN), 1);
	EXPECT_EQ(first(ev, EV_RESPAWN)->actor, D);
	EXPECT_EQ(first(ev, EV_RESPAWN)->tick, ko + 300);
	const ActorState &s = actor(w, D);
	const ActorKindDef &kd = kind_of(w, D);
	EXPECT_EQ(s.ko, 0);
	EXPECT_EQ(s.ko_frames, 0);
	EXPECT_EQ(s.hp, kHp);
	EXPECT_EQ(s.stamina, kd.stamina_max);
	EXPECT_EQ(s.pos.x, kd.spawn_x);
	EXPECT_EQ(s.pos.y, 0.0f);
	EXPECT_EQ(s.pos.z, kd.spawn_z);
	EXPECT_EQ(s.react_phase, RP_NONE);
	EXPECT_EQ(s.reaction, -1);
	EXPECT_EQ(s.move, -1);
	EXPECT_EQ(s.held, 0);
	EXPECT_EQ(s.brain_state, 0);
	EXPECT_EQ(s.rng, rng) << "the random stream carries on";
	EXPECT_EQ(std::memcmp(&s.stats, &stats, sizeof(FightStats)), 0) << "stats survive the respawn";
	EXPECT_EQ(std::memcmp(&actor(w, P).stats, &attacker_stats, sizeof(FightStats)), 0);
	EXPECT_TRUE(w.hurtbox(D).active);

	// Alive again: it acts, and the respawn does not repeat (P stands out of reach).
	place(w, P, 6, 6, 0, -1);
	press(w, D, CMD_LIGHT);
	ev = steps(w, 600);
	EXPECT_EQ(count(ev, EV_MOVE_START, D), 1);
	EXPECT_EQ(count(ev, EV_RESPAWN), 0);
}

TEST(Death, DeathBlockIsValidated) {
	auto load = [](const json &death, std::string &err) {
		World w;
		EXPECT_TRUE(load_authored_poses(w, err)) << err;
		json actors = authored_actors();
		actors["kinds"]["player"]["death"] = death;
		if (!w.load_actors(actors.dump(), err)) {
			return false;
		}
		return w.ensure_linked(err);
	};
	std::string err;
	EXPECT_TRUE(load(json{{"respawn_frames", 240}}, err)) << err;
	EXPECT_FALSE(load(json{{"respawn_frames", 0}}, err));
	EXPECT_NE(err.find("respawn_frames"), std::string::npos) << err;
	EXPECT_FALSE(load(json{{"reaction", "flinch"}}, err));
	EXPECT_NE(err.find("must be a knockdown"), std::string::npos) << err;
	EXPECT_FALSE(load(json{{"reaction", "nope"}}, err));
	EXPECT_FALSE(load(json{{"respawn", 1}}, err));
}

TEST(Rng, SameSeedSameStreamDifferentSeedDiffers) {
	World a = make_world();
	World b = make_world();
	World c = make_world();
	a.set_seed(7);
	b.set_seed(7);
	c.set_seed(8);
	ActorState sa = actor(a, P);
	ActorState sb = actor(b, P);
	ActorState sc = actor(c, P);
	ActorState other = actor(a, D);
	int differ_c = 0;
	int differ_other = 0;
	for (int n = 0; n < 1000; ++n) {
		const uint32_t x = rng_next(sa);
		ASSERT_EQ(x, rng_next(sb));
		ASSERT_NE(x, 0u);
		differ_c += x != rng_next(sc);
		differ_other += x != rng_next(other);
	}
	EXPECT_GT(differ_c, 990);
	EXPECT_GT(differ_other, 990) << "each actor has its own stream";
}

TEST(Rng, DefaultSeedIsZeroAndTheSeedIsNeverZero) {
	World w = make_world();
	EXPECT_EQ(actor(w, P).rng, rng_seed(0, P));
	EXPECT_EQ(actor(w, D).rng, rng_seed(0, D));
	EXPECT_NE(rng_seed(0x9E3779B9u, 0), 0u);
	for (int id = 0; id < kMaxActors; ++id) {
		EXPECT_NE(rng_seed(0, id), 0u);
	}
}

TEST(Rng, UnitAndRangeStayInBounds) {
	World w = make_world();
	ActorState s = actor(w, P);
	int seen[4] = {};
	for (int n = 0; n < 4000; ++n) {
		const Real u = rng_unit(s);
		ASSERT_GE(u, 0.0f);
		ASSERT_LT(u, 1.0f);
		const int r = rng_range(s, 0, 3);
		ASSERT_GE(r, 0);
		ASSERT_LE(r, 3);
		++seen[r];
	}
	for (int k = 0; k < 4; ++k) {
		EXPECT_GT(seen[k], 800) << "value " << k;
	}
	const uint32_t before = s.rng;
	EXPECT_EQ(rng_range(s, 5, 5), 5);
	EXPECT_EQ(s.rng, before) << "an empty range draws nothing";
	EXPECT_EQ(rng_range(s, -2, -2), -2);
}

TEST(DetMath, Atan2MatchesStdOnAGridOfDirections) {
	Real worst = 0;
	for (int i = 0; i < 10000; ++i) {
		const double a = -3.14159265358979 + 6.28318530717959 * (i + 0.5) / 10000.0;
		const Real len = Real(0.25) + Real(i % 7);
		const Real x = static_cast<Real>(std::cos(a)) * len;
		const Real y = static_cast<Real>(std::sin(a)) * len;
		worst = std::max(worst, wrapped_diff(det_atan2(y, x), std::atan2(y, x)));
	}
	EXPECT_LT(worst, 0.001f);
	EXPECT_EQ(det_atan2(0, 0), 0.0f);
	EXPECT_EQ(det_atan2(0, 1), 0.0f);
	EXPECT_NEAR(det_atan2(1, 0), kPi / 2, 1e-6f);
	EXPECT_NEAR(det_atan2(0, -1), kPi, 1e-6f);
	EXPECT_NEAR(det_atan2(-1, 0), -kPi / 2, 1e-6f);
}

TEST(DetMath, Atan2RoundTripsThroughDetSinAndDetCos) {
	Real worst = 0;
	Real worst_yaw = 0;
	for (int i = 0; i < 10000; ++i) {
		const Real a = -kPi + Real(2) * kPi * (Real(i) + Real(0.5)) / Real(10000);
		worst = std::max(worst, wrapped_diff(det_atan2(det_sin(a), det_cos(a)), a));
		// A camera yaw's forward is (-sin, -cos) (yaw 0 looks down -Z): the brain's
		// direction-to-yaw is det_atan2(-dx, -dz).
		const Real fx = -det_sin(a);
		const Real fz = -det_cos(a);
		worst_yaw = std::max(worst_yaw, wrapped_diff(det_atan2(-fx, -fz), a));
	}
	EXPECT_LT(worst, 0.001f);
	EXPECT_LT(worst_yaw, 0.001f);
}

} // namespace
} // namespace combat::test
