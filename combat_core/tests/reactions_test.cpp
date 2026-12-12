// Every reaction's knockback distance and control-lost frames, for the dummy
// and the player alike: the table's values (#584: no player scale).
// Reactions are forced (no hit-stop) so timing starts on the forcing tick.
#include "test_util.h"

#include <algorithm>
#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

struct Trace {
	uint64_t end_tick = 0;  // reaction_end
	uint64_t land_tick = 0; // last land event
	uint64_t bounce_tick = 0;
	Real max_y = 0;
	Real x_at_bounce = 0;
	Real z_at_bounce = 0;
	int apex_ticks = 0; // ticks spent at the maximum height
	Vec3 end_pos;
};

Trace run_forced(World &w, int a, const char *reaction, int limit = 400) {
	force(w, a, reaction);
	Trace tr;
	Real last_y = -1;
	for (int t = 0; t < limit && tr.end_tick == 0; ++t) {
		auto ev = step1(w);
		const ActorState &s = actor(w, a);
		if (s.pos.y > tr.max_y + 1e-6f) {
			tr.max_y = s.pos.y;
			tr.apex_ticks = 1;
		} else if (s.pos.y > 0 && s.pos.y == last_y && s.pos.y == tr.max_y) {
			++tr.apex_ticks;
		}
		last_y = s.pos.y;
		for (const Event &e : ev) {
			if (e.actor != a) {
				continue;
			}
			if (e.type == EV_REACTION_END) {
				tr.end_tick = e.tick;
				tr.end_pos = s.pos;
			} else if (e.type == EV_LAND) {
				tr.land_tick = e.tick;
			} else if (e.type == EV_BOUNCE) {
				tr.bounce_tick = e.tick;
				tr.x_at_bounce = s.pos.x;
				tr.z_at_bounce = s.pos.z;
			}
		}
	}
	return tr;
}

} // namespace

// SPEC-0022 AC-11. Observe the real end instead of reproducing the phase lengths in the test.
TEST(Reactions, RemainingTicksPredictTheSameEndThroughFreezeFlightBounceAndGetUp) {
	for (const char *name : {"stagger", "knockdown", "launch"}) {
		SCOPED_TRACE(name);
		World w = make_world();
		place(w, P, 0, 6);
		place(w, D, 0, 0, 0, 1);
		force(w, D, name);
		step1(w);
		ASSERT_GT(w.reaction_ticks_left(D), 0);

		// A forced reaction has no hit-stop. Add it after the first tick and check the revised prediction.
		const int unfrozen = w.reaction_ticks_left(D);
		auto state = w.snapshot();
		state.actors[D].freeze = 5;
		w.restore(state);
		EXPECT_EQ(w.reaction_ticks_left(D), unfrozen + 5);

		const uint64_t start = w.tick();
		uint64_t end = 0;
		std::vector<int> remaining;
		bool bounced = false;
		bool getting_up = false;
		for (int n = 0; n < 400 && !end; ++n) {
			const uint64_t before = w.checksum();
			remaining.push_back(w.reaction_ticks_left(D));
			EXPECT_EQ(w.checksum(), before);
			EXPECT_TRUE(w.events().empty());
			getting_up |= actor(w, D).react_phase == RP_GETUP;
			const auto ev = step1(w);
			bounced |= first(ev, EV_BOUNCE, D) != nullptr;
			if (const Event *e = first(ev, EV_REACTION_END, D)) {
				end = e->tick;
			}
		}
		ASSERT_GT(end, start);
		for (size_t i = 0; i < remaining.size(); ++i) {
			EXPECT_EQ(remaining[i], static_cast<int>(end - start - i)) << "at tick " << start + i;
		}
		EXPECT_EQ(w.reaction_ticks_left(D), 0);
		if (std::string(name) == "knockdown") {
			EXPECT_TRUE(bounced);
			EXPECT_TRUE(getting_up);
		}
	}
}

TEST(Reactions, RemainingTicksExcludeMissingIdleDownedAndKnockedOutActors) {
	World w = make_player_stagger_world();
	EXPECT_EQ(w.reaction_ticks_left(-1), 0);
	EXPECT_EQ(w.reaction_ticks_left(w.state().actor_count), 0);
	EXPECT_EQ(w.reaction_ticks_left(P), 0);
	force(w, P, "knockdown");
	step1(w);
	ASSERT_GT(w.reaction_ticks_left(P), 0);
	const int slot = actor(w, P).player_slot;
	ASSERT_GE(slot, 0);
	auto down = w.down_snapshot();
	down.players[slot].down = 1;
	w.down_restore(down);
	EXPECT_EQ(w.reaction_ticks_left(P), 0);
	down.players[slot].down = 0;
	w.down_restore(down);
	ASSERT_GT(w.reaction_ticks_left(P), 0);
	auto state = w.snapshot();
	state.actors[P].ko = 1;
	w.restore(state);
	EXPECT_EQ(w.reaction_ticks_left(P), 0);
}

TEST(Reactions, SlideReactionsMatchTheTableOnTheDummy) {
	for (const char *name : {"flinch", "heavy_flinch", "stagger"}) {
		SCOPED_TRACE(name);
		World w = make_world();
		place(w, P, 0, 6);
		place(w, D, 0, -4, 0, 1); // pushed back, i.e. toward -Z
		const ReactionDef &rd = reaction_def(w, name);
		Trace tr = run_forced(w, D, name);
		EXPECT_EQ(tr.end_tick, static_cast<uint64_t>(rd.control_lost + 1)) << "control lost for exactly the table frames";
		EXPECT_NEAR(tr.end_pos.z, -4.0f - rd.knockback_m, 1e-4f);
		EXPECT_NEAR(tr.end_pos.x, 0.0f, 1e-6f);
	}
}

// #584: a player loses control for the reaction's own frames, as a monster does.
TEST(Reactions, PlayerLosesControlForTheTableFrames) {
	for (const char *name : {"flinch", "heavy_flinch", "stagger"}) {
		SCOPED_TRACE(name);
		World w = make_player_stagger_world(); // the reaction on a player (players_stagger)
		place(w, P, 0, 2, 0, -1); // pushed toward +Z
		place(w, D, 0, -6, 0, 1);
		const ReactionDef &rd = reaction_def(w, name);
		Trace tr = run_forced(w, P, name);
		EXPECT_EQ(tr.end_tick, static_cast<uint64_t>(rd.control_lost + 1));
		EXPECT_NEAR(tr.end_pos.z, 2.0f + rd.knockback_m, 1e-4f) << "the same distance as the dummy";
	}
}

TEST(Reactions, HitReactionStartsAfterHitStop) {
	World w = make_world();
	// The swordsman's light_1 (2026-11-14) steps 0.53 m over f8-f12, short of the dummy's pushbox, so only the
	// flinch moves the dummy until the reaction ends. Its later walk-in (f28-f46, another 0.78 m) runs into the
	// dummy's pushbox after the flinch and shoves it on, so the push is measured on the reaction's last tick.
	face_off(w, 1.6f);
	press(w, P, CMD_LIGHT);
	const Event *end = nullptr;
	std::vector<Event> ev;
	for (int t = 0; t < 60 && end == nullptr; ++t) {
		ev = step1(w);
		end = first(ev, EV_REACTION_END, D);
	}
	ASSERT_NE(end, nullptr);
	const ReactionDef &f = reaction_def(w, "flinch");
	const int hit = move_def(w, "light_1").hitboxes[0].frames.first; // 8
	EXPECT_EQ(end->tick, static_cast<uint64_t>(hit + f.hitstop + f.control_lost + 1));
	EXPECT_NEAR(actor(w, D).pos.z, -1.6f - f.knockback_m, 1e-4f);
}

// Launch (#96, from #26): the arena's one gravity, up to height_m, pushed back on
// a diagonal at a speed kept through the whole flight.
TEST(Reactions, LaunchFliesADiagonalArcUnderTheOneGravityThenGetsUp) {
	World w = make_world();
	place(w, P, 0, 6);
	place(w, D, 0, 0, 0, 1); // forced reactions push along -facing: toward -Z
	const ReactionDef &rd = reaction_def(w, "launch");
	const Real g = w.data().arena.gravity;
	EXPECT_FLOAT_EQ(g, 9.81f);
	const Real flight = 2 * std::sqrt(2 * g * rd.launch_height_m) / g;
	const Real push = rd.knockback_m / flight;
	force(w, D, "launch");
	Trace tr;
	Real last_z = 0;
	int air = 0;
	bool steady = true;
	for (int t = 0; t < 400 && tr.end_tick == 0; ++t) {
		auto ev = step1(w);
		const ActorState &s = actor(w, D);
		if (t == 0) {
			EXPECT_FLOAT_EQ(s.air_gravity, g);
			EXPECT_NEAR(s.vel.z, -push, 1e-4f) << "pushed away at knockback_m over the flight";
		}
		if (s.react_phase == RP_AIR) {
			if (air > 0 && std::abs((last_z - s.pos.z) - push / 60.0f) > 1e-5f) {
				steady = false;
			}
			++air;
			last_z = s.pos.z;
		}
		tr.max_y = std::max(tr.max_y, s.pos.y);
		if (first(ev, EV_LAND, D) != nullptr) {
			tr.land_tick = first(ev, EV_LAND, D)->tick;
			tr.end_pos = s.pos;
		}
		if (first(ev, EV_REACTION_END, D) != nullptr) {
			tr.end_tick = first(ev, EV_REACTION_END, D)->tick;
		}
	}
	EXPECT_NEAR(tr.max_y, rd.launch_height_m, 0.01f);
	EXPECT_TRUE(steady) << "the push keeps its speed through rise and fall";
	ASSERT_GT(tr.land_tick, 0u);
	EXPECT_NEAR(static_cast<double>(tr.land_tick), flight * 60.0 + rd.apex_hold_frames, 1.0);
	// The push keeps its speed through the apex hold too (the swordsman's 30 frames since 2026-11-14), so the body lands
	// knockback_m plus the hold's drift back.
	const Real drift = push * Real(rd.apex_hold_frames) / 60.0f;
	EXPECT_NEAR(tr.end_pos.z, -(rd.knockback_m + drift), 0.03f) << "a whole flight covers knockback_m, the hold its drift";
	EXPECT_EQ(tr.end_tick, tr.land_tick + rd.down_frames + rd.getup_frames + 1);
}

TEST(Reactions, KnockdownArcBouncesOnceThenDownAndGetUp) {
	World w = make_world();
	place(w, P, 0, 6);
	place(w, D, 0, 0, 0, 1); // pushed toward -Z
	const ReactionDef &rd = reaction_def(w, "knockdown");
	Trace tr = run_forced(w, D, "knockdown");
	EXPECT_EQ(tr.bounce_tick, static_cast<uint64_t>(rd.arc_frames)) << "the arc lands on its last frame";
	EXPECT_NEAR(tr.z_at_bounce, -rd.knockback_m, 0.01f) << "the arc covers knockback_m";
	EXPECT_NEAR(tr.max_y, rd.arc_height_m, 0.02f);
	ASSERT_GT(tr.land_tick, tr.bounce_tick);
	// The bounce lasts restitution x arc time and covers restitution^2 x the distance.
	EXPECT_NEAR(static_cast<double>(tr.land_tick - tr.bounce_tick), rd.restitution * rd.arc_frames, 1.0);
	EXPECT_NEAR(tr.end_pos.z, -rd.knockback_m * (1 + rd.restitution * rd.restitution), 0.03f);
	EXPECT_EQ(tr.end_tick, tr.land_tick + rd.down_frames + rd.getup_frames + 1);
}

// #426 (#249 round 40): knockdowns drop where they stand: the first ground
// contact within the rubric's 5-15 frames, at most 1.8 m back with the bounce. On the ground for
// the table's 20 down and 24 getting up (#587, 2026-11-10: was 60 down, 70+ in all).
TEST(Reactions, AKnockdownDropsWithinFifteenFramesAndLiesTheTablesFrames) {
	World w = make_world();
	place(w, P, 0, 6);
	place(w, D, 0, 0, 0, 1);
	Trace tr = run_forced(w, D, "knockdown");
	EXPECT_GE(tr.bounce_tick, 5u);
	EXPECT_LE(tr.bounce_tick, 15u) << "falls take 5-15 frames";
	EXPECT_LE(tr.max_y, 0.55f);
	EXPECT_LE(-tr.end_pos.z, 1.8f) << "a short drop, not a flight";
	EXPECT_EQ(tr.end_tick - tr.land_tick, 20u + 24u + 1u) << "20 down, 24 up, control on the next tick";
}

TEST(Reactions, KnockdownOnThePlayerKeepsTheTableDownAndGetUp) {
	World w = make_world();
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, -8, 0, 1);
	const ReactionDef &rd = reaction_def(w, "knockdown");
	Trace tr = run_forced(w, P, "knockdown");
	EXPECT_EQ(tr.end_tick, tr.land_tick + rd.down_frames + rd.getup_frames + 1);
}

TEST(Reactions, DownedTargetsTakeDamageButNoNewReaction) {
	World w = make_world();
	face_off(w, 1.0f);
	force(w, D, "knockdown");
	steps(w, 1);
	place(w, P, 0, -2.0f, 0, -1); // catch up behind the arc
	for (int t = 0; t < 100 && actor(w, D).react_phase != RP_DOWN; ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_DOWN);
	// The swordsman's light_1 hits on f8 (2026-11-14), inside the 20 down frames (#587); lie longer all the same,
	// so it meets a lying body whatever its timing.
	State s = w.snapshot();
	s.actors[D].react_len = 60;
	w.restore(s);
	const Vec3 dpos = actor(w, D).pos;
	// 2.5 m back: light_1's 2.3 m arc plus the body reaches it on f8 (a lying body has no pushbox, #486).
	place(w, P, dpos.x, dpos.z + 2.5f, 0, -1);
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, 22);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->detail, HIT_DOWN);
	EXPECT_EQ(actor(w, D).react_phase, RP_DOWN);
}

TEST(Reactions, ControlReturnsAndTheBufferFiresOnTheFirstFreeTick) {
	World w = make_player_stagger_world(); // the reaction on a player (players_stagger)
	place(w, P, 0, 2, 0, -1);
	place(w, D, 0, -6, 0, 1);
	force(w, P, "flinch");
	const int lost = reaction_def(w, "flinch").control_lost;
	steps(w, lost - 9); // inside the 10-frame input buffer of the tick control returns
	press(w, P, CMD_DODGE_BACK); // pressed while flinching, buffered
	auto ev = steps(w, 12);
	const Event *start = first(ev, EV_MOVE_START, P);
	ASSERT_NE(start, nullptr);
	EXPECT_EQ(start->tick, static_cast<uint64_t>(reaction_def(w, "flinch").control_lost + 1));
}

// #296 (Pablo, 2026-11-04, #290 Q4): a flinch push is front-loaded: the whole
// push lands in the first knockback_frames ticks, then the target stands still
// until control returns. The distance and control time come from poses/balance.json.
TEST(Reactions, FlinchPushIsFrontLoadedThenStill) {
	World w = make_world();
	place(w, P, 0, 6);
	place(w, D, 0, -4, 0, 1);
	const ReactionDef &rd = reaction_def(w, "flinch");
	EXPECT_FLOAT_EQ(rd.knockback_m, 0.65f);
	EXPECT_EQ(rd.control_lost, 16);
	EXPECT_EQ(rd.knockback_frames, 5);
	force(w, D, "flinch");
	std::vector<Real> z; // the target's z after each tick from the forcing tick
	for (int t = 0; t < rd.control_lost + 3; ++t) {
		step1(w);
		z.push_back(actor(w, D).pos.z);
	}
	EXPECT_NEAR(z[4], -4.0f - rd.knockback_m, 1e-4f) << "the whole push within 5 ticks";
	EXPECT_LE(z[4], -4.0f - 0.9f * rd.knockback_m) << "at least 90 % of it within 5 ticks";
	EXPECT_NEAR(z.back(), z[4], 1e-6f) << "then still until control returns";
}

// #296: radial is the default push (#290 Q4): one light hitting two grunts at +-30 deg
// from the attacker's facing pushes each away from the attacker, so the two pushes
// are 60 deg apart (a facing push would send both the same way).
TEST(Reactions, RadialPushSendsEachTargetAwayFromTheAttacker) {
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["player"]["commands"]["LIGHT"] = json{{"moves", json::array({"probe"})}};
	},
			{"player", "grunt", "grunt"});
	place(w, P, 0, 0, 0, -1);
	place(w, 1, 0.6f, -1.04f, 0, 1);  // 30 deg to the right of the facing
	place(w, 2, -0.6f, -1.04f, 0, 1); // 30 deg to the left
	const Vec3 a0 = actor(w, 1).pos;
	const Vec3 b0 = actor(w, 2).pos;
	const Real kb = reaction_def(w, "flinch").knockback_m; // 0.1 m since #1056
	press(w, P, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, 40);
	EXPECT_EQ(count(ev, EV_HIT, P), 2) << "one light, both grunts";
	const Real ax = actor(w, 1).pos.x - a0.x;
	const Real az = actor(w, 1).pos.z - a0.z;
	const Real bx = actor(w, 2).pos.x - b0.x;
	const Real bz = actor(w, 2).pos.z - b0.z;
	const Real la = std::hypot(a0.x, a0.z);
	const Real lb = std::hypot(b0.x, b0.z);
	EXPECT_NEAR(ax, kb * a0.x / la, 1e-3f) << "pushed along its own centre line, away from the attacker";
	EXPECT_NEAR(az, kb * a0.z / la, 1e-3f);
	EXPECT_NEAR(bx, kb * b0.x / lb, 1e-3f);
	EXPECT_NEAR(bz, kb * b0.z / lb, 1e-3f);
	const Real cos_between = (ax * bx + az * bz) / (kb * kb);
	EXPECT_LE(cos_between, 0.7660f) << "the two pushes are at least 40 deg apart";
}

// #296: a knockback_frames outside 1..control_lost, or on a reaction that is not a
// slide, does not load.
TEST(Reactions, KnockbackFramesIsAShortSlideOnly) {
	const std::string base = read_text(poses_path("reactions.json"));
	auto loads = [&](const std::function<void(json &)> &edit, std::string &err) {
		json r = json::parse(base);
		edit(r);
		World b;
		return b.load_reactions(r.dump(), err);
	};
	std::string err;
	EXPECT_FALSE(loads([](json &r) { r["reactions"]["flinch"]["knockback_frames"] = 0; }, err));
	EXPECT_NE(err.find("knockback_frames must be 1..control_lost"), std::string::npos) << err;
	const World lw = make_world();
	const int lost = reaction_def(lw, "flinch").control_lost;
	EXPECT_FALSE(loads([lost](json &r) { r["reactions"]["flinch"]["knockback_frames"] = lost + 1; }, err));
	EXPECT_TRUE(loads([lost](json &r) { r["reactions"]["flinch"]["knockback_frames"] = lost; }, err)) << err;
	EXPECT_FALSE(loads([](json &r) { r["reactions"]["knockdown"]["knockback_frames"] = 5; }, err));
	EXPECT_NE(err.find("knockback_frames"), std::string::npos) << err;
}

// #296: the lone grunt stays locked (#220): each LIGHT, pressed on the tick after the last hit, lands inside the
// last one's control loss (the hit-stop and push are part of it). The swordsman's chain (2026-11-14) keeps that
// from light_1 into light_2 only: light_3 comes from light_2's f12 and hits 20 ticks after light_2's hit, past
// its 3 + 12-frame flinch (hits on ticks 8, 22, 42, 62), so the six-light lock no longer holds; this checks the
// pair that does.
TEST(Reactions, ALoneGruntStaysLockedFromLightOneIntoLightTwo) {
	World w = make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"player", "grunt"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, -1.25f, 0, 1);
	// Guard Break (E since #2062; stagger: 40f) into Light 1: the follow-up lands before stagger ends.
	press(w, P, CMD_SKILL_E);
	std::vector<uint64_t> hit_ticks;
	std::vector<uint64_t> end_ticks;
	for (int t = 0; t < 400 && hit_ticks.size() < 2; ++t) {
		const std::vector<Event> ev = step1(w);
		for (const Event &e : ev) {
			if (e.type == EV_HIT && e.actor == P) {
				hit_ticks.push_back(e.tick);
				press(w, P, CMD_LIGHT);
			} else if (e.type == EV_REACTION_END && e.actor == D) {
				end_ticks.push_back(e.tick);
			}
		}
	}
	EXPECT_EQ(hit_ticks.size(), 2u);
	std::string hits_text;
	for (const uint64_t t : hit_ticks) {
		hits_text += " " + std::to_string(t);
	}
	EXPECT_TRUE(end_ticks.empty()) << "grunt control returned " << end_ticks.size() << " time(s); hits at" << hits_text;
}

// #297: force push_stagger separately from the grunt's current overhead reaction.
TEST(Reactions, PushStaggerOnThePlayerUsesTheFullTableDistanceThenFrees) {
	World w = make_player_stagger_world(); // the reaction on a player (players_stagger)
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0, -8, 0, 1);
	const ReactionDef &rd = reaction_def(w, "push_stagger");
	EXPECT_FLOAT_EQ(rd.knockback_m, 1.35f);
	EXPECT_EQ(rd.knockback_frames, 8);
	EXPECT_EQ(rd.control_lost, 33);
	Trace tr = run_forced(w, P, "push_stagger");
	EXPECT_EQ(tr.end_tick, static_cast<uint64_t>(rd.control_lost + 1));
	EXPECT_NEAR(tr.end_pos.z, rd.knockback_m, 0.02f) << "pushed away from the grunt";
	EXPECT_EQ(tr.land_tick, 0u) << "a slide: no fall, no down";
}

// grunt_overhead uses heavy_flinch. Allow the reaction on the player in this fixture.
TEST(Reactions, AnOverheadOnThePlayerCausesHeavyFlinchWithoutAKnockdown) {
	World w = make_custom_world({}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		players_stagger(a); }, {"player", "grunt"});
	face_off(w, 1.8f);
	press(w, D, CMD_SKILL_E);
	std::vector<Event> ev;
	bool down = false;
	for (int t = 0; t < 200; ++t) {
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
		down = down || actor(w, P).react_phase == RP_DOWN;
	}
	const ReactionDef &rd = reaction_def(w, "heavy_flinch");
	EXPECT_FLOAT_EQ(rd.knockback_m, 1.15f);
	EXPECT_EQ(rd.hitstop, 4);
	EXPECT_EQ(rd.control_lost, 26);
	const Event *hit = first(ev, EV_HIT, D);
	ASSERT_NE(hit, nullptr) << "the overhead never hit";
	EXPECT_EQ(hit->other, P);
	EXPECT_EQ(hit->reaction, reaction_id(w, "heavy_flinch"));
	EXPECT_EQ(hit->value2, rd.hitstop);
	EXPECT_FALSE(down) << "no knockdown on the player";
	const Event *end = first(ev, EV_REACTION_END, P);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->tick, hit->tick + static_cast<uint64_t>(rd.hitstop + rd.control_lost + 1));
	EXPECT_NEAR(actor(w, P).pos.z, rd.knockback_m, 0.02f) << "the push is radial: from the grunt to the player";
}
