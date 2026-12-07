// The sword grunt's three moves (#29, #209): frame data as #29's move table,
// and the overhead's punish (decision A, Pablo 2026-11-03): a full charge after
// a forward dodge through the chop, a partial charge after a sidestep, for
// every dodge frame that evades it. The grunt is driven by push_command: its
// brain (#212) is taken out of the data here (brain_test.cpp covers it).
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt, spawned second

struct Punish {
	uint64_t heavy_start = 0; // tick the player's heavy started
	uint64_t hit = 0;         // tick the heavy hit the grunt; 0 = no hit
	int hit_overhead_frame = 0; // the grunt's overhead frame on that tick; 0 = no longer in the overhead
	int damage = 0;
	int reaction = -1;
	int level = -1;
	bool evaded = false;
	int grunt_hits = 0; // the overhead's hits on the player
};

// The grunt starts the overhead on tick 1, so tick g is its overhead frame g
// (nothing freezes it before the heavy lands). The player, 1.8 m in front of
// it and facing it, dodges on tick p (dodge frame 1), then:
// - forward: the heavy pressed (Q) during the dodge, so it starts on dodge frame 31;
// - sidestep: holds the direction at the grunt from two frames before the
//   dodge's move_cancel (frame 31 since #1585), so it walks out on that frame,
//   and presses the heavy once the grunt is
//   within the heavy's reach (arc radius plus the grunt's hurtbox, less 5 cm).
// Let go (Q up) after `held` frames at the hold frame. The heavy is the parked
// fixture on Q since P1a (#1940, heavy_on_q): Q presses it and Q let go releases it; the dodge cancels into it as
// before P2a (dodge_into_heavy).
Punish punish(int p, bool sidestep, int held) {
	World w = make_custom_world({heavy_on_q_move(), dodge_into_heavy()}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		heavy_on_q(a);
	},
			{"player", "grunt"});
	face_off(w, 1.8f);
	const int overhead = move_id(w, "grunt_overhead");
	const int heavy = move_id(w, "heavy");
	const MoveDef &hd = move_def(w, "heavy");
	const Real reach = hd.hitboxes[0].radius + kind_of(w, G).hurt_radius - Real(0.05);
	const int walk_out = move_def(w, "dodge").move_cancel;
	press(w, G, CMD_SKILL_E);
	Punish r;
	bool walking_in = false;
	bool heavy_pressed = false;
	for (uint64_t t = 1; t <= 200 && r.hit == 0; ++t) {
		if (t == static_cast<uint64_t>(p)) {
			press(w, P, sidestep ? CMD_DODGE_LEFT : CMD_DODGE_FORWARD);
		}
		if (!sidestep && t == static_cast<uint64_t>(p + 9)) {
			press(w, P, CMD_SKILL_Q); // dodge frame 10: buffered until the dodge's cancel window
			heavy_pressed = true;
		}
		if (sidestep && t >= static_cast<uint64_t>(p + walk_out - 2) && r.heavy_start == 0) {
			const Real dx = actor(w, G).pos.x - actor(w, P).pos.x;
			const Real dz = actor(w, G).pos.z - actor(w, P).pos.z;
			const Real d = std::sqrt(dx * dx + dz * dz);
			hold(w, P, 0, -1, std::atan2(-dx, -dz)); // W with the camera on the grunt: the heavy faces it (#1585)
			walking_in = walking_in || actor(w, P).move < 0;
			if (walking_in && !heavy_pressed && d <= reach) {
				press(w, P, CMD_SKILL_Q);
				heavy_pressed = true;
			}
		}
		if (r.heavy_start > 0 && t == r.heavy_start + hd.charge.hold_frame + held) {
			press(w, P, CMD_SKILL_RELEASE);
		}
		const ActorState before = actor(w, G);
		for (const Event &e : step1(w)) {
			if (e.type == EV_EVADE && e.actor == P) {
				r.evaded = true;
			} else if (e.type == EV_HIT && e.actor == G) {
				++r.grunt_hits;
			} else if (e.type == EV_MOVE_START && e.actor == P && e.move == heavy) {
				r.heavy_start = e.tick;
			} else if (e.type == EV_CHARGE_RELEASE && e.actor == P) {
				r.level = e.value;
			} else if (e.type == EV_HIT && e.actor == P && e.other == G) {
				r.hit = e.tick;
				r.hit_overhead_frame = before.move == overhead ? before.move_frame + 1 : 0;
				r.damage = e.value;
				r.reaction = e.reaction;
			}
		}
	}
	return r;
}

struct Row {
	const char *move;
	int command;
	int startup, active, recovery, damage;
	const char *reaction;
	int cooldown;
	Real reach, angle_from, angle_to, y_lo, y_hi;
	int root_first, root_last;
	Real root_forward;
	int steer_last;
	Real steer_deg;
	Real distance; // where the target stands for the hit check
};

// #29's move table, with #239's damage and reactions (Pablo, 2026-11-04, yes to
// the design check): the slash 20 with no reaction ("" = null), the overhead 50,
// the lunge 25 with a flinch (were 60 flinch, 150, 70 heavy_flinch). Reaches
// trimmed to the sword (#253): 1.8, 2.05, 1.9 m (were 2.2, 2.4, 2.0).
const Row kRows[] = {
		{"grunt_slash", CMD_LIGHT, 12, 3, 18, 20, "", 0, 1.8f, -35, 40, 0.4f, 2.2f, 12, 14, 0.3f, 6, 8, 1.8f},
		{"grunt_overhead", CMD_SKILL_E, 36, 4, 60, 50, "push_stagger", 120, 2.05f, -25, 25, 0.0f, 2.6f, 30, 37, 0.6f, 24, 5,
				1.8f},
		{"grunt_lunge", CMD_SKILL_Q, 16, 4, 24, 25, "flinch", 240, 1.9f, -35, 35, 0.3f, 2.0f, 4, 18, 3.5f, 10, 6, 4.0f},
};

} // namespace

namespace {

void grunt_moves_kind_binds_the_three_moves() {
	World w = grunt_world();
	const ActorKindDef &k = kind_of(w, G);
	EXPECT_FALSE(k.player);
	EXPECT_EQ(k.max_hp, 500);
	EXPECT_FALSE(k.infinite_hp);
	EXPECT_FLOAT_EQ(k.run_speed, 3.0f);
	EXPECT_FLOAT_EQ(k.hurt_radius, 0.45f);
	EXPECT_FLOAT_EQ(k.hurt_height, 1.8f);
	EXPECT_FALSE(k.queue_abilities);
	EXPECT_FALSE(k.hold_to_repeat);
	for (const Row &r : kRows) {
		ASSERT_EQ(k.commands[r.command].moves.size(), 1u) << r.move;
		EXPECT_EQ(k.commands[r.command].moves[0], move_id(w, r.move));
	}
	for (int c : {CMD_DODGE_LEFT, CMD_DODGE_RIGHT, CMD_DODGE_BACK, CMD_DODGE_FORWARD}) {
		ASSERT_EQ(k.commands[c].moves.size(), 1u);
		EXPECT_EQ(k.commands[c].moves[0], move_id(w, "dodge"));
	}
	EXPECT_TRUE(k.commands[CMD_GUARD].moves.empty());
}

void grunt_moves_frame_data_matches_the_table() {
	World w = grunt_world();
	for (const Row &r : kRows) {
		SCOPED_TRACE(r.move);
		const MoveDef &m = move_def(w, r.move);
		EXPECT_EQ(m.startup, r.startup);
		EXPECT_EQ(m.active, r.active);
		EXPECT_EQ(m.recovery, r.recovery);
		EXPECT_EQ(m.damage, r.damage);
		EXPECT_EQ(m.reaction_name, r.reaction);
		EXPECT_EQ(m.reaction, reaction_id(w, r.reaction));
		EXPECT_EQ(m.cooldown_frames, r.cooldown);
		EXPECT_TRUE(m.from_idle);
		EXPECT_EQ(m.facing, Facing::Input);
		EXPECT_EQ(m.move_cancel, 0) << "the brain holds a direction: no walking out of a recovery";
		EXPECT_TRUE(m.armor.empty());
		ASSERT_EQ(m.hitboxes.size(), 1u);
		const HitboxDef &h = m.hitboxes[0];
		EXPECT_EQ(h.shape, Shape::Arc);
		EXPECT_EQ(h.frames.first, m.first_active());
		EXPECT_EQ(h.frames.last, m.last_active());
		EXPECT_FLOAT_EQ(h.inner, 0.0f);
		EXPECT_FLOAT_EQ(h.radius, r.reach);
		EXPECT_FLOAT_EQ(h.angle_from, r.angle_from);
		EXPECT_FLOAT_EQ(h.angle_to, r.angle_to);
		EXPECT_FLOAT_EQ(h.y_lo, r.y_lo);
		EXPECT_FLOAT_EQ(h.y_hi, r.y_hi);
		ASSERT_EQ(m.root_motion.size(), 1u);
		EXPECT_EQ(m.root_motion[0].frames.first, r.root_first);
		EXPECT_EQ(m.root_motion[0].frames.last, r.root_last);
		EXPECT_FLOAT_EQ(m.root_motion[0].forward, r.root_forward);
		ASSERT_TRUE(m.steer.enabled);
		EXPECT_EQ(m.steer.frames.first, 1);
		EXPECT_EQ(m.steer.frames.last, r.steer_last);
		EXPECT_FLOAT_EQ(m.steer.max_deg_per_frame, r.steer_deg);
	}
	// #239: the slash names its own hit-stop (it has no reaction to take one
	// from); the overhead and the lunge take their reaction's.
	EXPECT_EQ(move_def(w, "grunt_slash").hitstop, 3);
	EXPECT_EQ(move_def(w, "grunt_overhead").hitstop, -1);
	EXPECT_EQ(move_def(w, "grunt_lunge").hitstop, -1);
	// The slash cancels into itself and the overhead on frames 19-26 (for a
	// smarter brain later); the overhead and the lunge never cancel.
	const MoveDef &slash = move_def(w, "grunt_slash");
	ASSERT_EQ(slash.cancel.size(), 1u);
	EXPECT_EQ(slash.cancel[0].frames.first, 19);
	EXPECT_EQ(slash.cancel[0].frames.last, 26);
	EXPECT_EQ(slash.cancel[0].into_mask, move_bit(move_id(w, "grunt_slash")) | move_bit(move_id(w, "grunt_overhead")));
	EXPECT_TRUE(move_def(w, "grunt_overhead").cancel.empty());
	EXPECT_TRUE(move_def(w, "grunt_lunge").cancel.empty());
}

// Each move from idle against the player: it hits on its first active frame
// with the table's damage and reaction, ends after its frames (plus the
// hit-stop), and the overhead and the lunge are then still on cooldown.
void grunt_moves_each_move_hits_on_its_first_active_frame_and_ends() {
	for (const Row &r : kRows) {
		SCOPED_TRACE(r.move);
		World w = make_custom_world({}, [](json &a) {
			a["kinds"]["grunt"].erase("brain");
			players_stagger(a); // the table's reaction on the player
		},
				{"player", "grunt"});
		face_off(w, r.distance);
		const int m = move_id(w, r.move);
		const MoveDef &md = move_def(w, r.move);
		press(w, G, r.command);
		std::vector<Event> ev = step1(w);
		ASSERT_NE(first(ev, EV_MOVE_START, G), nullptr);
		EXPECT_EQ(actor(w, G).move, m);
		EXPECT_EQ(actor(w, G).move_frame, 1);
		ev = steps(w, md.startup);
		ASSERT_EQ(count(ev, EV_HIT, G), 1);
		const Event &hit = *first(ev, EV_HIT, G);
		EXPECT_EQ(hit.tick, static_cast<uint64_t>(md.first_active()));
		EXPECT_EQ(hit.other, P);
		EXPECT_EQ(hit.move, m);
		EXPECT_EQ(hit.hit.frame, md.first_active());
		EXPECT_EQ(hit.value, r.damage);
		EXPECT_EQ(hit.reaction, reaction_id(w, r.reaction));
		// The rest of the move, frozen for the hit-stop on the way.
		steps(w, hit.value2 + md.total() - md.first_active());
		EXPECT_EQ(actor(w, G).move, m);
		EXPECT_EQ(actor(w, G).move_frame, md.total());
		step1(w);
		EXPECT_EQ(actor(w, G).move, -1) << "free on the first tick after the recovery";
		press(w, G, r.command);
		ev = step1(w);
		if (r.cooldown > 0) {
			ASSERT_NE(first(ev, EV_COOLDOWN_BLOCKED, G), nullptr);
			EXPECT_EQ(actor(w, G).move, -1);
		} else {
			EXPECT_EQ(actor(w, G).move, m);
		}
	}
}

} // namespace

// The grunt binds its three moves; their frame data is the table's; each hits on its first active frame and ends.
TEST(GruntMoves, TheKindsMovesAndTheirFrameData) {
	{
		SCOPED_TRACE("GruntMoves.KindBindsTheThreeMoves");
		grunt_moves_kind_binds_the_three_moves();
	}
	{
		SCOPED_TRACE("GruntMoves.FrameDataMatchesTheTable");
		grunt_moves_frame_data_matches_the_table();
	}
	{
		SCOPED_TRACE("GruntMoves.EachMoveHitsOnItsFirstActiveFrameAndEnds");
		grunt_moves_each_move_hits_on_its_first_active_frame_and_ends();
	}
}

namespace {

// #29, step 1-4: a forward dodge pressed on overhead frame p has i-frames on
// p+4..p+28 (frames 5-29, the Rig v2 roll since #2039), so p = 12..33 covers the
// four active frames (37-40). The heavy, buffered during the dodge, starts on
// dodge frame 30 (p+29), and a full charge hits 44 frames later (p+73). It lands
// inside the recovery (41-100) for p = 12..27 (frames 85-100), so the punish asks
// for the dodge before the chop rather than on it; dodged on 28..33, the chop is
// still evaded but the full charge comes once the grunt is free on frame 101.
void grunt_moves_full_charge_lands_in_the_overheads_recovery_after_a_forward_dodge() {
	World w = grunt_world();
	const int full = level_index(w, "full");
	ASSERT_GE(full, 0);
	const int held = move_def(w, "heavy").charge.levels[full].hold_frames;
	const int free_frame = move_def(w, "grunt_overhead").total() + 1;
	for (int p = 12; p <= 33; ++p) {
		SCOPED_TRACE(p);
		const Punish r = punish(p, false, held);
		EXPECT_TRUE(r.evaded) << "the dodge's i-frames take the chop";
		EXPECT_EQ(r.grunt_hits, 0);
		EXPECT_EQ(r.heavy_start, static_cast<uint64_t>(p + 29)) << "dodge frame 30";
		ASSERT_GT(r.hit, 0u) << "the heavy never hit";
		EXPECT_EQ(r.level, full);
		EXPECT_EQ(r.damage, 250);
		EXPECT_EQ(r.reaction, reaction_id(w, "knockdown"));
		EXPECT_EQ(r.hit, static_cast<uint64_t>(p + 73));
		if (p > 27) {
			EXPECT_GE(r.hit, static_cast<uint64_t>(free_frame)) << "dodged on the chop: the full charge comes late";
			continue;
		}
		EXPECT_EQ(r.hit_overhead_frame, static_cast<int>(r.hit)) << "still in the overhead, never frozen";
		EXPECT_GE(r.hit_overhead_frame, 85);
		EXPECT_LE(r.hit_overhead_frame, 100);
	}
}

// #29, step 5: a 3.33 m sidestep leaves the player out of the heavy's reach, so
// it walks back in (from dodge frame 30, the Rig v2 roll since #2039) before
// charging. A partial charge lands in the recovery after a sidestep on frames
// 11-27 (option A on #209; option B, a 76-frame recovery, was not taken);
// sidestepped later (28-33) it comes once the grunt is free on frame 101. A
// full charge lands only after the earliest sidesteps (11-12). #2059: the walk back in at the 9CG run's 4.43 m/s
// takes a frame longer, so each boundary is a frame sooner (was 28 and 13).
void grunt_moves_partial_charge_lands_in_the_overheads_recovery_after_a_sidestep() {
	World w = grunt_world();
	const int partial = level_index(w, "partial");
	const int full = level_index(w, "full");
	ASSERT_GE(partial, 0);
	ASSERT_GE(full, 0);
	const ChargeDef &c = move_def(w, "heavy").charge;
	const int free_frame = move_def(w, "grunt_overhead").total() + 1;
	for (int p = 11; p <= 33; ++p) {
		SCOPED_TRACE(p);
		const Punish r = punish(p, true, c.levels[partial].hold_frames);
		EXPECT_EQ(r.grunt_hits, 0) << "the sidestep escapes the chop";
		ASSERT_GT(r.hit, 0u) << "the heavy never hit";
		EXPECT_EQ(r.level, partial);
		EXPECT_EQ(r.damage, 160);
		EXPECT_EQ(r.reaction, reaction_id(w, "stagger"));
		if (p >= 28) {
			EXPECT_GE(r.hit, static_cast<uint64_t>(free_frame)) << "sidestepped on the chop: the partial comes late";
		} else {
			EXPECT_GT(r.hit_overhead_frame, move_def(w, "grunt_overhead").last_active());
			EXPECT_LT(r.hit_overhead_frame, free_frame);
		}
		const Punish f = punish(p, true, c.levels[full].hold_frames);
		ASSERT_GT(f.hit, 0u);
		EXPECT_EQ(f.level, full);
		if (p >= 13) {
			EXPECT_GE(f.hit, static_cast<uint64_t>(free_frame)) << "a full charge after a sidestep comes too late";
		} else {
			EXPECT_LT(f.hit, static_cast<uint64_t>(free_frame));
		}
	}
}

// #29, "back-to-back slashes can be escaped", under #239: the slash deals its
// 20 and 3 frames of hit-stop with no reaction, so the player never loses
// control. A second slash, buffered during the hit-stop, starts on the cancel
// frame (19); a back dodge pressed during the hit-stop starts on the first tick
// after it, 5 ticks before that slash starts (under the old flinch it started
// 2 ticks after), and its 3 m carry the player out of the slash's reach.
// Standing still, the second slash connects for 20 more, and the player is
// still never in a reaction.
void grunt_moves_slash_string_on_hit_leaves_time_to_dodge_the_second_slash() {
	for (const bool dodge : {true, false}) {
		SCOPED_TRACE(dodge ? "dodge" : "no dodge");
		World w = grunt_world();
		face_off(w, 1.8f);
		const int slash = move_id(w, "grunt_slash");
		const MoveDef &md = move_def(w, "grunt_slash");
		press(w, G, CMD_LIGHT);
		std::vector<Event> ev = steps(w, md.first_active());
		ASSERT_EQ(count(ev, EV_HIT, G), 1);
		const Event hit = *first(ev, EV_HIT, G);
		EXPECT_EQ(hit.reaction, -1);
		EXPECT_EQ(hit.value, 20);
		EXPECT_EQ(hit.value2, 3);
		EXPECT_EQ(hit.detail, HIT_NORMAL);
		EXPECT_EQ(hit.hit.stun, -1) << "no reaction: no fixed hitstun (events.h)";
		EXPECT_EQ(hit.hit.cancel, 19);
		EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
		EXPECT_EQ(actor(w, P).hp, 980);
		press(w, G, CMD_LIGHT); // during the hit-stop: buffered until the cancel window opens
		if (dodge) {
			press(w, P, CMD_DODGE_BACK); // during the hit-stop too: starts when it ends
		}
		uint64_t second = 0;
		uint64_t dodged = 0;
		int hits = 0;
		int evades = 0;
		bool reacted = false;
		for (int t = 0; t < 60; ++t) {
			for (const Event &e : step1(w)) {
				if (e.type == EV_MOVE_START && e.actor == G && e.move == slash) {
					second = e.tick;
				} else if (e.type == EV_MOVE_START && e.actor == P) {
					dodged = e.tick;
				} else if (e.type == EV_HIT && e.actor == G) {
					++hits;
				} else if (e.type == EV_EVADE && e.actor == P) {
					++evades;
				}
			}
			reacted = reacted || actor(w, P).react_phase != RP_NONE;
		}
		EXPECT_FALSE(reacted) << "a slash never takes control away";
		EXPECT_EQ(second, hit.tick + hit.value2 + (hit.hit.cancel - hit.hit.frame)) << "the second slash on frame 19";
		if (dodge) {
			EXPECT_EQ(dodged, hit.tick + hit.value2 + 1) << "the first tick after the hit-stop";
			EXPECT_EQ(dodged + 5, second) << "5 ticks ahead of the second slash";
			EXPECT_EQ(hits, 0) << "the dodge escapes the second slash";
		} else {
			EXPECT_EQ(dodged, 0u);
			EXPECT_EQ(hits, 1) << "standing still, the second slash connects";
			EXPECT_EQ(evades, 0);
			EXPECT_EQ(actor(w, P).hp, 960);
		}
	}
}

} // namespace

// The punish windows: a full charge after a forward dodge, a partial one after a sidestep, time to dodge the slash string's second slash.
TEST(GruntMoves, ThePunishWindows) {
	{
		SCOPED_TRACE("GruntMoves.FullChargeLandsInTheOverheadsRecoveryAfterAForwardDodge");
		grunt_moves_full_charge_lands_in_the_overheads_recovery_after_a_forward_dodge();
	}
	{
		SCOPED_TRACE("GruntMoves.PartialChargeLandsInTheOverheadsRecoveryAfterASidestep");
		grunt_moves_partial_charge_lands_in_the_overheads_recovery_after_a_sidestep();
	}
	{
		SCOPED_TRACE("GruntMoves.SlashStringOnHitLeavesTimeToDodgeTheSecondSlash");
		grunt_moves_slash_string_on_hit_leaves_time_to_dodge_the_second_slash();
	}
}
