// A hitbox may carry its own reaction (#440): it wins over the move's and a
// charge level's for that hitbox's hits; the spinning attack's last ring knocks
// the pack down (grunt and elite alike) and drops them 1.5 m out from the player.
#include "test_util.h"

#include "combat/data.h"
#include "repo_dir.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

const std::string kRepo = repo_dir::poses() + "/..";

// Two hitboxes in two groups on frames 1 and 2: the first takes the move's
// flinch, the second carries its own knockdown. hitstop null: the reaction's.
json two_ring_move() {
	json m = probe_move("two_rings", "flinch", 0, 2);
	m["hitstop"] = nullptr;
	m["hitboxes"] = json::array({
			json{{"frames", {1, 1}}, {"shape", "sphere"}, {"center", {0, 1, 0}}, {"radius", 20}, {"group", 0}},
			json{{"frames", {2, 2}}, {"shape", "sphere"}, {"center", {0, 1, 0}}, {"radius", 20}, {"group", 1},
					{"reaction", "knockdown"}},
	});
	return m;
}

std::vector<Event> hits_by(const std::vector<Event> &ev, int attacker) {
	std::vector<Event> out;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.actor == attacker) {
			out.push_back(e);
		}
	}
	return out;
}

// Presses heavy (the parked fixture on Q since P1a, #1940: heavy_on_q) at tick 1 and releases it at `release_tick`
// (0 = never: the full charge's auto-release); returns the first hit.
Event heavy_hit(World &w, int release_tick) {
	face_off(w, 1.2f);
	press(w, P, CMD_SKILL_Q);
	for (int t = 1; t <= 200; ++t) {
		if (t == release_tick) {
			EXPECT_TRUE(w.push_command(P, w.tick() + 1, CMD_SKILL_RELEASE));
		}
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == P) {
				return e;
			}
		}
	}
	ADD_FAILURE() << "the heavy never hit";
	return Event{};
}

struct RingTarget {
	int actor = -1;
	Real before = 0; // distance from where the player stood on the ring's tick, before the hit
	Real landed = 0; // the same distance when it lands
	int down_ticks = 0; // ticks lying down (RP_DOWN)
};

struct SpinRun {
	int flinch = -1;
	int knockdown = -1;
	size_t rings = 0; // the spin's hitboxes, one ring each
	std::vector<Event> hits;
	uint64_t ring_tick = 0; // the tick of the spin's knockdowns
	std::vector<RingTarget> targets;
};

// Runs the spin_knockdown script (on `level`, or the script's own level when
// null) and measures every target the last ring knocks down.
SpinRun run_spin(const json *level) {
	const Script s = load_script("spin_knockdown.json");
	SpinRun run;
	std::string err;
	EXPECT_EQ(s.level, "game/tests/levels/spin_knockdown.json");
	World w;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	// The stagger limiter (#2147) out of the way: the three flinches fill a grunt's count and it would refuse the last
	// ring's heavy flinch (stagger_limit_test.cpp tests that). This test is the hitbox's own reaction (#440).
	json actors = authored_actors();
	for (const char *k : {"grunt", "grunt_elite"}) {
		actors["kinds"][k]["stagger_limit"]["count"] = 99;
	}
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	if (level != nullptr) {
		EXPECT_TRUE(w.load_arena(level->dump(), err)) << err;
	} else {
		EXPECT_TRUE(load_script_level(w, s, kRepo, err)) << err;
	}
	for (const std::string &k : s.spawn) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	EXPECT_EQ(w.spawn_level(), 3) << w.last_error();
	const int spin = move_id(w, "spinning_attack");
	run.rings = move_def(w, "spinning_attack").hitboxes.size();
	run.flinch = reaction_id(w, "flinch");
	run.knockdown = reaction_id(w, "stagger"); // Whirling Blade's last ring carries a stagger (#2212, was heavy_flinch)
	Real px = 0;
	Real pz = 0;
	while (w.tick() < s.ticks) {
		const State before = w.state();
		apply_script_tick(w, s, w.tick() + 1);
		EXPECT_TRUE(w.step()) << w.last_error();
		for (const Event &e : w.drain_events()) {
			if (e.type != EV_HIT || e.actor != P) {
				continue;
			}
			EXPECT_EQ(e.move, spin);
			run.hits.push_back(e);
			if (e.reaction == run.knockdown) {
				run.ring_tick = e.tick;
				px = before.actors[P].pos.x;
				pz = before.actors[P].pos.z;
				RingTarget t;
				t.actor = e.other;
				t.before = dist_xz(before.actors[e.other].pos.x, before.actors[e.other].pos.z, px, pz);
				run.targets.push_back(t);
			}
		}
		for (RingTarget &t : run.targets) {
			const ActorState &a = w.state().actors[t.actor];
			if (a.react_phase == RP_SLIDE && a.reaction == run.knockdown) {
				t.landed = dist_xz(a.pos.x, a.pos.z, px, pz);
				++t.down_ticks;
			}
		}
	}
	return run;
}

// Whirling Blade (four strikes since #2040): the first three rings flinch all three targets, the last staggers all
// three on one tick (#2212) and pushes them back radially.
void expect_pack_knocked_down(const SpinRun &run) {
	ASSERT_EQ(run.rings, 4u);
	const size_t flinches = 3 * (run.rings - 1);
	ASSERT_EQ(run.hits.size(), 3 * run.rings) << "every ring on three targets";
	for (size_t i = 0; i < run.hits.size(); ++i) {
		EXPECT_EQ(run.hits[i].reaction, i < flinches ? run.flinch : run.knockdown) << "hit " << i;
		EXPECT_EQ(run.hits[i].detail, HIT_NORMAL) << "hit " << i;
	}
	ASSERT_EQ(run.targets.size(), 3u) << "the last ring staggers all three";
	for (size_t i = flinches; i < run.hits.size(); ++i) {
		EXPECT_EQ(run.hits[i].tick, run.ring_tick) << "all on one tick";
	}
	for (const RingTarget &t : run.targets) {
		EXPECT_GT(t.landed, t.before) << "actor " << t.actor << " pushed out from the player";
		EXPECT_GE(t.down_ticks, 20) << "actor " << t.actor;
	}
}

} // namespace

TEST(HitboxReaction, ASecondHitboxsReactionKnocksDownWhatTheFirstFlinched) {
	World w = make_custom_world({two_ring_move()}, bind("SKILL_SE", "two_rings"), {"player", "dummy"});
	face_off(w, 1.2f);
	press(w, P, CMD_SKILL_SE);
	const std::vector<Event> hits = hits_by(steps(w, 40), P);
	ASSERT_EQ(hits.size(), 2u);
	EXPECT_EQ(hits[0].reaction, reaction_id(w, "flinch"));
	EXPECT_EQ(hits[0].value2, reaction_def(w, "flinch").hitstop);
	EXPECT_EQ(hits[1].reaction, reaction_id(w, "knockdown"));
	EXPECT_EQ(hits[1].value2, reaction_def(w, "knockdown").hitstop) << "the hit-stop follows the hitbox's reaction";
	EXPECT_EQ(actor(w, D).reaction, reaction_id(w, "knockdown"));
	EXPECT_NE(actor(w, D).react_phase, RP_SLIDE);
}

TEST(HitboxReaction, AHitboxsReactionWinsOverAChargeLevels) {
	json heavy = heavy_on_q_move();
	heavy["hitboxes"][0]["reaction"] = "flinch";
	{
		World w = make_custom_world({heavy}, heavy_on_q, {"player", "dummy"});
		const Event tap = heavy_hit(w, 2);
		EXPECT_EQ(tap.reaction, reaction_id(w, "flinch")) << "the tap's level says heavy_flinch";
		EXPECT_EQ(tap.value2, 4) << "the level's hit-stop stays";
	}
	{
		World w = make_custom_world({heavy}, heavy_on_q, {"player", "dummy"});
		const Event full = heavy_hit(w, 0);
		EXPECT_EQ(full.reaction, reaction_id(w, "flinch")) << "the full charge's level says knockdown";
		EXPECT_EQ(full.value2, 5);
	}
	World w = make_heavy_world();
	EXPECT_EQ(heavy_hit(w, 0).reaction, reaction_id(w, "knockdown")) << "the real heavy: no hitbox reaction";
}

TEST(HitboxReaction, TheSpinsLastRingCarriesAKnockdown) {
	World w = make_world();
	const MoveDef &spin = move_def(w, "spinning_attack");
	// Whirling Blade (four strikes since #2040): the first three rings flinch, the last carries a stagger (#2212).
	ASSERT_EQ(spin.hitboxes.size(), 4u);
	EXPECT_EQ(spin.reaction, reaction_id(w, "flinch"));
	for (size_t i = 0; i + 1 < spin.hitboxes.size(); ++i) {
		EXPECT_EQ(spin.hitboxes[i].reaction, -1) << "ring " << i;
	}
	EXPECT_EQ(spin.hitboxes.back().reaction, reaction_id(w, "stagger"));
	for (const char *name : {"finisher", "heavy", "light_1"}) {
		for (const HitboxDef &h : move_def(w, name).hitboxes) {
			EXPECT_EQ(h.reaction, -1) << name << ": no other move has a hitbox reaction (#440)";
		}
	}
}

// The spin_knockdown script: the first ring flinches three sleeping grunts 1.5 m in
// front of the player, the last ring knocks all three down on one tick.
TEST(HitboxReaction, TheSpinKnockdownScriptDownsThePackTogether) {
	expect_pack_knocked_down(run_spin(nullptr));
}

// The elite goes down to the last ring like a grunt (#440): the same script with
// the middle grunt an elite. #2040: it stands 2.4 m out, not 1.5: from 1.5 m it answers the first ring with its
// armored overhead, which shrugs off the next two strikes and lands before the fourth of the 2.15 s spin; from 2 to
// 2.8 m it opens with its slash, which the strikes interrupt as they do the grunts'.
TEST(HitboxReaction, TheSpinsLastRingDownsTheEliteToo) {
	json level = json::parse(read_text(kRepo + "/game/tests/levels/spin_knockdown.json"));
	ASSERT_EQ(level["spawns"][0]["kind"].get<std::string>(), "grunt");
	level["spawns"][0]["kind"] = "grunt_elite";
	level["spawns"][0]["z"] = -2.4;
	const SpinRun run = run_spin(&level);
	expect_pack_knocked_down(run);
	bool elite_down = false;
	for (const RingTarget &t : run.targets) {
		elite_down = elite_down || t.actor == 1;
	}
	EXPECT_TRUE(elite_down);
}
