// Travelling attacks drive the target (#478, variant B; poses/actors.json, the
// player's travel_block): before the move's first active frame a body in the
// path stops the player at contact along its facing, with no sideways slide;
// from it the body gives way along the player's facing and the player keeps
// its whole step. Airborne, armored and world-held bodies hold the player.
// #486 (round 50, variant B): a body reeling on its feet gives way from the
// move's first frame; a lying body has no pushbox against the player, and one
// getting up under it moves out alone, at most getup_push_m a tick.
// The worlds that put a body in front of the player switch its lunge_stop
// (#1585) off: it would stop the step short of the body, so no drive is seen.
#include "test_util.h"

#include <cmath>
#include <functional>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kEps = Real(1e-4);

// light_1 with its sideways drift (0.03 m over the startup) taken out: these tests measure the drive along the
// player's facing, so its step is straight ahead.
json straight_light_1() {
	json m = json::parse(read_text(poses_path("moves/light_1.json")));
	for (json &rm : m["root_motion"]) {
		rm["right"] = 0;
	}
	return m;
}

World tb_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({straight_light_1()}, nullptr, kinds);
}

// What a body does to the player before the cut is shown with light_1, which steps about 0.67 m through its
// startup, the most of the sword player's moves (#2062; the launcher's 1.8 m left with it).
constexpr const char *kLeap = "light_1";
constexpr int kLeapCmd = CMD_LIGHT;

// Presses `cmd` for the player at the origin facing -Z (a heavy, when bound, is released on
// tick 3, a tap) and steps until its move ends; `each(before_p, before_d)`
// runs after every tick with both actors as they were before it. Returns false
// if the move never started.
template <typename F>
bool run_move(World &w, int cmd, const char *move, F each) {
	const int m = move_id(w, move);
	press(w, P, cmd);
	bool started = false;
	for (int t = 0; t < 240; ++t) {
		if (cmd == CMD_SKILL_Q && w.tick() == 2) {
			press(w, P, CMD_SKILL_RELEASE);
		}
		const ActorState p0 = actor(w, P);
		const ActorState d0 = actor(w, D);
		const std::vector<Event> ev = step1(w);
		if (actor(w, P).move != m) {
			if (started) {
				break;
			}
			continue;
		}
		started = true;
		each(p0, d0, ev);
	}
	return started;
}

// The player's forward step on each frame of the move in free space (the
// dummy far behind it): steps[move_frame]. The parked heavy is on Q (heavy_on_q).
std::vector<Real> free_steps(int cmd, const char *move) {
	World w = tb_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 10, 0, 1);
	std::vector<Real> steps(move_def(w, move).total() + 1, 0);
	EXPECT_TRUE(run_move(w, cmd, move, [&](const ActorState &p0, const ActorState &, const std::vector<Event> &) {
		const ActorState &p = actor(w, P);
		if (p.frame_advanced) {
			steps[p.move_frame] = p0.pos.z - p.pos.z;
		}
	}));
	return steps;
}

int first_hit_frame(const World &w, const char *move) {
	int f = move_def(w, move).hitboxes[0].frames.first;
	for (const HitboxDef &h : move_def(w, move).hitboxes) {
		f = std::min(f, h.frames.first);
	}
	return f;
}

// Where a lying dummy is put for light_1 to end 0.1 m short of it: its whole free step plus 0.1 m.
Real lying_dist(const std::vector<Real> &ref) {
	Real travel = 0;
	for (const Real s : ref) {
		travel += s;
	}
	return travel + Real(0.1);
}

void no_lunge_stop(json &a) {
	a["kinds"]["player"].erase("lunge_stop");
}

World drive_world() {
	return make_custom_world({straight_light_1()}, no_lunge_stop, {"player", "dummy"});
}

void still_elite(json &a) {
	a["kinds"]["grunt"].erase("brain");
	no_lunge_stop(a);
}

World elite_world() {
	return make_custom_world({straight_light_1()}, still_elite, {"player", "grunt_elite"});
}

// Loads actors.json with `patch` applied; false and err on a load or link error.
bool load_patched(const std::function<void(json &)> &patch, std::string &err) {
	World w;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	json actors = authored_actors();
	patch(actors);
	return w.load_actors(actors.dump(), err) && w.ensure_linked(err);
}

// actors.json without #486's fields: #478's rule for reeling and lying bodies.
void dev_rule(json &a) {
	json &tb = a["kinds"]["player"]["travel_block"];
	tb.erase("reeling");
	tb.erase("downed");
}

// A forced `reaction` on the dummy runs (the player far away) until the dummy
// is in `phase` with its push done; then the player stands at the origin facing
// -Z and the dummy `dist` ahead facing it. `patch` edits actors.json.
World reacting_dummy(const std::function<void(json &)> &patch, const char *reaction, int phase, Real dist) {
	const std::function<void(json &)> both = [&patch](json &a) {
		no_lunge_stop(a);
		if (patch) {
			patch(a);
		}
	};
	World w = make_custom_world({straight_light_1()}, both, {"player", "dummy"});
	place(w, P, 0, 10, 0, -1);
	place(w, D, 0, 0, 0, 1);
	force(w, D, reaction);
	for (int t = 0; t < 120; ++t) {
		step1(w);
		const ActorState &d = actor(w, D);
		if (d.react_phase == phase && d.kb_frame >= d.kb_len) {
			break;
		}
	}
	EXPECT_EQ(actor(w, D).react_phase, phase) << reaction;
	if (phase == RP_DOWN) {
		// Lie longer than the knockdown's 20 down frames (#587), so the whole light_1 meets a lying body.
		State s = w.snapshot();
		s.actors[D].react_len = move_def(w, "light_1").total() + 30;
		w.restore(s);
	}
	face_off(w, dist);
	return w;
}

} // namespace

namespace {

void travel_block_data_lists_the_players_travelling_attacks() {
	World w = tb_world({"player", "dummy", "grunt", "grunt_elite"});
	const TravelBlockDef &tb = kind_of(w, P).travel_block;
	ASSERT_TRUE(tb.enabled);
	for (const char *m : {"light_1", "light_2", "light_3", "gap_closer", "guard_break"}) {
		EXPECT_TRUE(tb.moves_mask & move_bit(move_id(w, m))) << m;
	}
	for (const char *m : {"spinning_attack", "dodge", "roll", "jump", "block", "heavy", "launcher", "finisher"}) {
		EXPECT_FALSE(tb.moves_mask & move_bit(move_id(w, m))) << m;
	}
	for (int a = 1; a < 4; ++a) {
		EXPECT_FALSE(kind_of(w, a).travel_block.enabled) << kind_of(w, a).name;
	}
	std::string err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["player"]["travel_block"]["moves"].push_back("no_such_move"); }, err));
	EXPECT_NE(err.find("travel_block"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["player"]["travel_block"]["mode"] = "stop"; }, err));
	EXPECT_NE(err.find("travel_block"), std::string::npos) << err;
	EXPECT_TRUE(load_patched([](json &a) { a["kinds"]["player"].erase("travel_block"); }, err)) << err;
}

// #486: the player's travel_block drives standing reeling bodies and steps over
// lying ones, 0.04 m a tick for a get-up under it; unknown values fail at load,
// and without the fields the kind keeps #478's rule.
void travel_block_data_drives_standing_reeling_bodies_and_passes_lying_ones() {
	World w = tb_world({"player", "dummy", "grunt"});
	const TravelBlockDef &tb = kind_of(w, P).travel_block;
	EXPECT_TRUE(tb.drive_standing);
	EXPECT_TRUE(tb.downed_pass);
	EXPECT_NEAR(tb.getup_push_m, Real(0.04), Real(1e-6));
	EXPECT_FALSE(kind_of(w, 2).travel_block.downed_pass);
	std::string err;
	const auto tb_patch = [](const std::function<void(json &)> &f) {
		return [f](json &a) { f(a["kinds"]["player"]["travel_block"]); };
	};
	for (const std::function<void(json &)> &bad : std::vector<std::function<void(json &)>>{
				 [](json &t) { t["reeling"] = "drive_all"; },
				 [](json &t) { t["downed"] = json{{"pass", true}}; },
				 [](json &t) { t["downed"]["getup_push_m"] = 0; },
				 [](json &t) { t["downed"]["pass"] = "yes"; },
				 [](json &t) { t["downed"]["push_m"] = 0.04; },
		 }) {
		EXPECT_FALSE(load_patched(tb_patch(bad), err));
		EXPECT_NE(err.find("travel_block"), std::string::npos) << err;
	}
	EXPECT_TRUE(load_patched(dev_rule, err)) << err;
	World dev = make_custom_world({straight_light_1()}, dev_rule, {"player", "dummy"});
	EXPECT_TRUE(kind_of(dev, P).travel_block.enabled);
	EXPECT_FALSE(kind_of(dev, P).travel_block.drive_standing);
	EXPECT_FALSE(kind_of(dev, P).travel_block.downed_pass);
}

} // namespace

// The data lists the players' travelling attacks and drives standing, reeling and lying bodies.
TEST(TravelBlock, DataListsAndDrivesTheBlock) {
	{
		SCOPED_TRACE("TravelBlock.DataListsThePlayersTravellingAttacks");
		travel_block_data_lists_the_players_travelling_attacks();
	}
	{
		SCOPED_TRACE("TravelBlock.DataDrivesStandingReelingBodiesAndPassesLyingOnes");
		travel_block_data_drives_standing_reeling_bodies_and_passes_lying_ones();
	}
}

// #486: light_1 from 0.9 m into a dummy reeling on its feet (a stagger,
// its push done: what is left of its 40 frames outlasts light_1's
// startup): from f1 the player keeps the data's step and the dummy gives way
// along the player's facing; it is driven before the cut (#478 held the
// player at contact there). Without the field the player is held.
TEST(TravelBlock, ALightDrivesAStaggeredDummyFromItsFirstFrame) {
	const std::vector<Real> ref = free_steps(kLeapCmd, kLeap);
	for (int dev = 0; dev < 2; ++dev) {
		World w = reacting_dummy(dev ? &dev_rule : nullptr, "stagger", RP_SLIDE, Real(0.9));
		const int first = first_hit_frame(w, kLeap);
		const Real min_d = kind_of(w, P).push_radius + kind_of(w, D).push_radius;
		int driven = 0;
		int held = 0;
		ASSERT_TRUE(run_move(w, kLeapCmd, kLeap, [&](const ActorState &p0, const ActorState &d0, const std::vector<Event> &) {
			const ActorState &p = actor(w, P);
			const ActorState &d = actor(w, D);
			if (!p.frame_advanced || p.move_frame >= first) {
				return;
			}
			ASSERT_EQ(d0.react_phase, RP_SLIDE) << "f" << p.move_frame;
			const Real step = p0.pos.z - p.pos.z;
			EXPECT_NEAR(p.pos.x, 0, kEps) << "f" << p.move_frame;
			EXPECT_NEAR(d.pos.x, 0, kEps) << "f" << p.move_frame << ": along the facing";
			EXPECT_GE(dist_xz(p, d), min_d - Real(1e-3)) << "f" << p.move_frame;
			if (dev) {
				held += step < ref[p.move_frame] - kEps ? 1 : 0;
				EXPECT_NEAR(d.pos.z, d0.pos.z, kEps) << "f" << p.move_frame << ": dev does not drive before the cut";
				return;
			}
			EXPECT_NEAR(step, ref[p.move_frame], kEps) << "f" << p.move_frame << ": the data's step";
			driven += d.pos.z < d0.pos.z - kEps ? 1 : 0;
		}));
		if (dev) {
			EXPECT_GT(held, 0) << "dev holds the player at contact before f" << first;
		} else {
			EXPECT_GT(driven, 0) << "the dummy gives way before f" << first;
		}
	}
}

// #486: light_1 into a dummy lying in a knockdown (RP_DOWN) 0.1 m past where
// its step ends (the sword light_1 steps 1.78 m, #1056): the pair has no
// pushbox, so neither moves from separation (the hit on a lying body has no
// reaction), the player keeps the data's step and ends over the dummy.
// Without the field the player is held at contact, then drives it.
TEST(TravelBlock, ThePlayerStepsOverALyingDummy) {
	const std::vector<Real> ref = free_steps(CMD_LIGHT, "light_1");
	const Real dist = lying_dist(ref);
	for (int dev = 0; dev < 2; ++dev) {
		World w = reacting_dummy(dev ? &dev_rule : nullptr, "knockdown", RP_DOWN, dist);
		const Real min_d = kind_of(w, P).push_radius + kind_of(w, D).push_radius;
		int held = 0;
		ASSERT_TRUE(run_move(w, CMD_LIGHT, "light_1", [&](const ActorState &p0, const ActorState &d0, const std::vector<Event> &) {
			const ActorState &p = actor(w, P);
			const ActorState &d = actor(w, D);
			ASSERT_EQ(d0.react_phase, RP_DOWN) << "tick " << w.tick();
			if (dev) {
				EXPECT_GE(dist_xz(p, d), min_d - Real(1e-3)) << "tick " << w.tick();
				held += p.frame_advanced && p0.pos.z - p.pos.z < ref[p.move_frame] - kEps ? 1 : 0;
				return;
			}
			EXPECT_NEAR(d.pos.x, d0.pos.x, Real(1e-6)) << "tick " << w.tick();
			EXPECT_NEAR(d.pos.z, d0.pos.z, Real(1e-6)) << "tick " << w.tick();
			if (p.frame_advanced) {
				EXPECT_NEAR(p0.pos.z - p.pos.z, ref[p.move_frame], kEps) << "f" << p.move_frame;
			}
		}));
		if (dev) {
			EXPECT_GT(held, 0);
		} else {
			EXPECT_NEAR(actor(w, D).pos.z, -dist, Real(1e-6));
			EXPECT_LT(dist_xz(actor(w, P), actor(w, D)), min_d - Real(0.3)) << "the player ends over the lying dummy";
		}
	}
}

// #486: that dummy gets up under the player (0.1 m apart): only the dummy
// moves, at most getup_push_m (0.04 m) a tick, and the pair is apart (0.70 m)
// by the get-up's end, inside its 24 frames; no one-tick pop.
TEST(TravelBlock, ADummyGettingUpUnderThePlayerMovesOutSlowly) {
	World w = reacting_dummy({}, "knockdown", RP_DOWN, lying_dist(free_steps(CMD_LIGHT, "light_1")));
	const Real cap = kind_of(w, P).travel_block.getup_push_m;
	const Real min_d = kind_of(w, P).push_radius + kind_of(w, D).push_radius;
	ASSERT_TRUE(run_move(w, CMD_LIGHT, "light_1", [](const ActorState &, const ActorState &, const std::vector<Event> &) {}));
	ASSERT_EQ(actor(w, D).react_phase, RP_DOWN);
	ASSERT_LT(dist_xz(actor(w, P), actor(w, D)), min_d - Real(0.3));
	int getup = 0;
	bool ended = false;
	for (int t = 0; t < 200 && !ended; ++t) {
		const ActorState p0 = actor(w, P);
		const ActorState d0 = actor(w, D);
		step1(w);
		const ActorState &p = actor(w, P);
		const ActorState &d = actor(w, D);
		EXPECT_NEAR(p.pos.x, p0.pos.x, Real(1e-6)) << "tick " << w.tick() << ": the player is not moved";
		EXPECT_NEAR(p.pos.z, p0.pos.z, Real(1e-6)) << "tick " << w.tick();
		const Real mx = d.pos.x - d0.pos.x;
		const Real mz = d.pos.z - d0.pos.z;
		if (d.react_phase == RP_DOWN) {
			EXPECT_NEAR(std::sqrt(mx * mx + mz * mz), 0, Real(1e-6)) << "tick " << w.tick();
		} else if (d.react_phase == RP_GETUP) {
			++getup;
			EXPECT_LE(std::sqrt(mx * mx + mz * mz), cap + kEps) << "tick " << w.tick();
		} else {
			ASSERT_EQ(d0.react_phase, RP_GETUP);
			ended = true;
		}
	}
	ASSERT_TRUE(ended);
	EXPECT_EQ(getup, reaction_def(w, "knockdown").getup_frames);
	EXPECT_GE(dist_xz(actor(w, P), actor(w, D)), min_d - kEps) << "apart by the get-up's end";
}

// #486: a launched dummy (RP_AIR) in light_1's path still holds the
// player at contact before the cut, as on dev (#478; a body not yet hit, the
// 20-degree test below; an armored one, the elite test).
TEST(TravelBlock, ALaunchedDummyHoldsTheLightBeforeTheCut) {
	const std::vector<Real> ref = free_steps(kLeapCmd, kLeap);
	World w = tb_world();
	const int first = first_hit_frame(w, kLeap);
	const Real min_d = kind_of(w, P).push_radius + kind_of(w, D).push_radius;
	face_off(w, Real(0.9));
	force(w, D, "launch");
	int held = 0;
	ASSERT_TRUE(run_move(w, kLeapCmd, kLeap, [&](const ActorState &p0, const ActorState &d0, const std::vector<Event> &) {
		const ActorState &p = actor(w, P);
		const ActorState &d = actor(w, D);
		if (!p.frame_advanced || p.move_frame >= first || d0.react_phase != RP_AIR) {
			return;
		}
		EXPECT_NEAR(p.pos.x, 0, kEps) << "f" << p.move_frame;
		EXPECT_NEAR(d.pos.x, 0, kEps) << "f" << p.move_frame;
		EXPECT_GE(dist_xz(p, d), min_d - Real(1e-3)) << "f" << p.move_frame;
		held += p0.pos.z - p.pos.z < ref[p.move_frame] - kEps ? 1 : 0;
	}));
	EXPECT_GT(held, 0) << "the airborne dummy holds the player at contact";
}

// #486: two grunts, one lying in a knockdown and the other standing on it,
// separate as on dev: the downed rule is only against a player, and the
// player's new fields change nothing between monsters (bit for bit).
TEST(TravelBlock, TwoGruntsOneLyingSeparateAsOnDev) {
	const auto on = [](json &a) { a["kinds"]["grunt"].erase("brain"); };
	const auto off = [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		dev_rule(a);
	};
	World with = make_custom_world({straight_light_1()}, on, {"player", "grunt", "grunt"});
	World without = make_custom_world({straight_light_1()}, off, {"player", "grunt", "grunt"});
	const Real min_d = kind_of(with, 1).push_radius + kind_of(with, 2).push_radius;
	for (World *w : {&with, &without}) {
		place(*w, P, -6, 10, 0, -1);
		place(*w, 1, 3, 0, 0, 1);
		place(*w, 2, 9, 0, 0, 1);
		force(*w, 1, "knockdown");
		for (int t = 0; t < 60 && actor(*w, 1).react_phase != RP_DOWN; ++t) {
			step1(*w);
		}
		ASSERT_EQ(actor(*w, 1).react_phase, RP_DOWN);
		const Vec3 g = actor(*w, 1).pos;
		place(*w, 2, g.x + Real(0.3), g.z, 0, 1);
	}
	ASSERT_EQ(with.checksum(), without.checksum());
	for (int t = 0; t < 30; ++t) {
		step1(with);
		step1(without);
		ASSERT_EQ(with.checksum(), without.checksum()) << "tick " << with.tick();
		EXPECT_GE(dist_xz(actor(with, 1), actor(with, 2)), min_d - kEps) << "tick " << with.tick();
	}
}

// #132's reach geometry, on light_1 (the launcher's until #2062). The dummy 1.2 m
// away, 20 deg off to the right, the side light_1's arc sweeps. Before the cut the
// dummy stops the step on the player's own line (dev slid it round the pushbox); on
// the cut the dummy gives way along the facing and the player keeps the data's
// step; the hit lands.
TEST(TravelBlock, ALightStopsOnItsLineThenDrivesTheDummy20DegOff) {
	const std::vector<Real> ref = free_steps(kLeapCmd, kLeap);
	World w = drive_world();
	const int first = first_hit_frame(w, kLeap);
	const Real min_d = kind_of(w, P).push_radius + kind_of(w, D).push_radius;
	const Real a = Real(20) * kPi / Real(180);
	place(w, P, 0, 0, 0, -1);
	place(w, D, Real(1.2) * std::sin(a), -Real(1.2) * std::cos(a), 0, 1);
	int hits = 0;
	int held = 0;
	int driven = 0;
	ASSERT_TRUE(run_move(w, kLeapCmd, kLeap, [&](const ActorState &p0, const ActorState &d0, const std::vector<Event> &ev) {
		for (const Event &e : of_type(ev, EV_HIT)) {
			if (e.actor == P) {
				++hits;
				EXPECT_EQ(e.reaction, move_def(w, kLeap).reaction);
			}
		}
		const ActorState &p = actor(w, P);
		const ActorState &d = actor(w, D);
		if (!p.frame_advanced) {
			return; // hit-stop
		}
		const Real step = p0.pos.z - p.pos.z;
		if (p.move_frame < first) {
			EXPECT_NEAR(p.pos.x, 0, kEps) << "f" << p.move_frame << ": no sideways slide before the cut";
			EXPECT_NEAR(d.pos.x, d0.pos.x, kEps) << "f" << p.move_frame << ": the dummy is not shoved before the cut";
			EXPECT_NEAR(d.pos.z, d0.pos.z, kEps) << "f" << p.move_frame;
			EXPECT_GE(dist_xz(p, d), min_d - kEps) << "f" << p.move_frame;
			if (step < ref[p.move_frame] - kEps) {
				++held;
			}
			return;
		}
		// An idle dummy the free step would run into: it gives way along the facing.
		const Real would_z = p0.pos.z - ref[p.move_frame];
		const Real dx = d0.pos.x - p0.pos.x;
		const Real dz = d0.pos.z - would_z;
		if (d0.react_phase != RP_NONE || d0.pos.z >= would_z || dx * dx + dz * dz >= min_d * min_d) {
			return;
		}
		++driven;
		EXPECT_NEAR(step, ref[p.move_frame], kEps) << "f" << p.move_frame << ": the player keeps the data's step";
		EXPECT_NEAR(p.pos.x, 0, kEps) << "f" << p.move_frame;
		EXPECT_NEAR(d.pos.x, d0.pos.x, kEps) << "f" << p.move_frame << ": the dummy moves along the facing";
		EXPECT_LT(d.pos.z, d0.pos.z - kEps) << "f" << p.move_frame;
		EXPECT_NEAR(dist_xz(p, d), min_d, Real(1e-3)) << "f" << p.move_frame;
	}));
	EXPECT_GT(held, 0) << "the dummy stops the leap before the cut";
	EXPECT_GE(driven, 1) << "the cut drives the dummy";
	EXPECT_EQ(hits, 1);
}

// The drive never shortens the travel in free space: light_1 covers its whole root motion (0.81 m).
TEST(TravelBlock, Light1TravelsItsFullRootMotionInFreeSpace) {
	World w = tb_world();
	Real total = 0;
	for (const RootMotionDef &rm : move_def(w, "light_1").root_motion) {
		total += rm.forward;
	}
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, 10, 0, 1);
	ASSERT_TRUE(run_move(w, CMD_LIGHT, "light_1", [](const ActorState &, const ActorState &, const std::vector<Event> &) {}));
	EXPECT_GE(total, Real(0.8));
	EXPECT_NEAR(-actor(w, P).pos.z, total, Real(1e-3));
	EXPECT_NEAR(actor(w, P).pos.x, 0, kEps);
}

// poses/arena.json's pillar at (6, -6), radius 0.55: the dummy against it, the
// player 1.0 m behind the dummy. light_1 reaches it before its cut; on the cut its
// drive cannot move the dummy, so the player is held at contact; the dummy
// stays outside the pillar.
TEST(TravelBlock, ATargetPinnedOnAPillarHoldsThePlayerAtContact) {
	const std::vector<Real> ref = free_steps(kLeapCmd, kLeap);
	World w = tb_world();
	ASSERT_FALSE(w.data().arena.pillars.empty());
	const PillarDef &pl = w.data().arena.pillars[0];
	ASSERT_FLOAT_EQ(pl.x, 6);
	ASSERT_FLOAT_EQ(pl.z, -6);
	const int first = first_hit_frame(w, kLeap);
	const Real push = kind_of(w, D).push_radius;
	const Real min_d = kind_of(w, P).push_radius + push;
	const Real dz0 = pl.z + pl.radius + push;
	place(w, D, pl.x, dz0, 0, 1);
	place(w, P, pl.x, dz0 + 1, 0, -1);
	int held_cut = 0;
	ASSERT_TRUE(run_move(w, kLeapCmd, kLeap, [&](const ActorState &p0, const ActorState &d0, const std::vector<Event> &) {
		const ActorState &p = actor(w, P);
		const ActorState &d = actor(w, D);
		EXPECT_GE(dist_xz(p, d), min_d - Real(1e-3)) << "tick " << w.tick();
		const Real px = d.pos.x - pl.x;
		const Real pz = d.pos.z - pl.z;
		EXPECT_GE(std::sqrt(px * px + pz * pz), pl.radius + push - Real(1e-3)) << "tick " << w.tick();
		if (p.frame_advanced && p.move_frame >= first && d0.react_phase == RP_NONE && ref[p.move_frame] > 0) {
			EXPECT_LT(p0.pos.z - p.pos.z, ref[p.move_frame] - kEps) << "f" << p.move_frame << ": held at contact";
			EXPECT_NEAR(p.pos.x, pl.x, kEps);
			++held_cut;
		}
	}));
	EXPECT_GE(held_cut, 1);
}

// The elite (#220) inside grunt_elite_overhead's super armor (f1-36) holds the
// player's light_1 at contact; outside it, it gives way like a grunt (no mass
// model). The elite 1.4 m ahead: light_1 reaches it on f12, its first cut.
TEST(TravelBlock, TheEliteHoldsLight1InsideItsOverheadArmorAndGivesWayOutside) {
	const std::vector<Real> ref = free_steps(CMD_LIGHT, "light_1");
	for (int armored = 0; armored < 2; ++armored) {
		World w = elite_world();
		const int overhead = move_id(w, "grunt_elite_overhead");
		const int first = first_hit_frame(w, "light_1");
		const Real min_d = kind_of(w, P).push_radius + kind_of(w, D).push_radius;
		face_off(w, Real(1.4));
		if (armored) {
			press(w, D, CMD_SKILL_E);
		}
		int checked = 0;
		ASSERT_TRUE(run_move(w, CMD_LIGHT, "light_1", [&](const ActorState &p0, const ActorState &e0, const std::vector<Event> &) {
			const ActorState &p = actor(w, P);
			const ActorState &e = actor(w, D);
			if (!p.frame_advanced || p.move_frame < first || p0.pos.z - ref[p.move_frame] - e0.pos.z >= min_d) {
				return;
			}
			const Real step = p0.pos.z - p.pos.z;
			if (armored) {
				ASSERT_EQ(e0.move, overhead);
				ASSERT_LE(e0.move_frame, 36) << "inside the armor window";
				EXPECT_LT(step, ref[p.move_frame] - kEps) << "f" << p.move_frame << ": held";
				EXPECT_NEAR(e.pos.z, e0.pos.z, kEps) << "f" << p.move_frame << ": the armored elite does not move";
			} else if (e0.react_phase == RP_NONE) {
				EXPECT_NEAR(step, ref[p.move_frame], kEps) << "f" << p.move_frame << ": the full step";
				EXPECT_LT(e.pos.z, e0.pos.z - kEps) << "f" << p.move_frame << ": the elite gives way";
			} else {
				return;
			}
			EXPECT_NEAR(e.pos.x, 0, kEps);
			EXPECT_NEAR(dist_xz(p, e), min_d, Real(1e-3)) << "f" << p.move_frame;
			++checked;
		}));
		EXPECT_GT(checked, 0) << (armored ? "armored" : "unarmored");
	}
}

// A dummy beside the path (0.9 m to the side, more than the two pushboxes) is
// never touched: the player travels as in free space.
TEST(TravelBlock, ADummyBesideThePathIsNotDriven) {
	const std::vector<Real> ref = free_steps(CMD_LIGHT, "light_1");
	World w = drive_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, Real(0.9), -1, 0, 1);
	bool hit = false;
	ASSERT_TRUE(run_move(w, CMD_LIGHT, "light_1", [&](const ActorState &p0, const ActorState &d0, const std::vector<Event> &ev) {
		const ActorState &p = actor(w, P);
		const ActorState &d = actor(w, D);
		if (!hit) {
			EXPECT_NEAR(d.pos.x, d0.pos.x, kEps) << "tick " << w.tick();
			EXPECT_NEAR(d.pos.z, d0.pos.z, kEps) << "tick " << w.tick();
		}
		if (p.frame_advanced) {
			EXPECT_NEAR(p0.pos.z - p.pos.z, ref[p.move_frame], kEps) << "f" << p.move_frame;
			EXPECT_NEAR(p.pos.x, 0, kEps);
		}
		hit = hit || first(ev, EV_HIT, P) != nullptr;
	}));
}

// Moves the travel_block does not list (a forward dodge into the dummy) and
// monster moves (the grunt's lunge) separate exactly as without it.
TEST(TravelBlock, UnlistedMovesSeparateAsBefore) {
	const auto off = [](json &a) {
		a["kinds"]["player"].erase("travel_block");
		a["kinds"]["grunt"].erase("brain");
	};
	const auto on = [](json &a) { a["kinds"]["grunt"].erase("brain"); };
	struct Case {
		const char *other;
		int actor;
		int cmd;
		Real dist;
	};
	// The dummy at contact (0.70 m): the dodge's first step runs into it.
	for (const Case &c : {Case{"dummy", P, CMD_DODGE_FORWARD, Real(0.7)}, Case{"grunt", D, CMD_SKILL_Q, Real(4.0)}}) {
		World with = make_custom_world({straight_light_1()}, on, {"player", c.other});
		World without = make_custom_world({straight_light_1()}, off, {"player", c.other});
		face_off(with, c.dist);
		face_off(without, c.dist);
		press(with, c.actor, c.cmd);
		press(without, c.actor, c.cmd);
		Real closest = c.dist;
		for (int t = 0; t < 90; ++t) {
			step1(with);
			step1(without);
			ASSERT_EQ(with.checksum(), without.checksum()) << c.other << " tick " << with.tick();
			closest = std::min(closest, dist_xz(actor(with, P), actor(with, D)));
		}
		EXPECT_LT(closest, kind_of(with, P).push_radius + kind_of(with, D).push_radius + Real(0.01))
				<< c.other << ": the bodies met";
	}
}
