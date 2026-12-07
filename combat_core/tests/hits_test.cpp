// Hit detection and resolution: one hit per move per target, hit groups,
// hit-stop on both actors, the finisher and its stagger bonus, trades, stats, knockback direction.
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

TEST(Hits, OneHitPerMovePerTarget) {
	World w = make_world();
	face_off(w, 1.0f); // overlapping on all four active frames
	press(w, P, CMD_LIGHT);
	auto ev = steps(w, 50);
	ASSERT_EQ(count(ev, EV_HIT), 1);
	EXPECT_EQ(first(ev, EV_HIT)->tick, static_cast<uint64_t>(move_def(w, "light_1").first_active()));
	EXPECT_EQ(first(ev, EV_HIT)->value, move_def(w, "light_1").damage);
	EXPECT_EQ(actor(w, D).stats.hits_taken, 1);
}

// Whirling Blade's four hit groups (#2040: strikes on f15-f19, f32-f37, f51-f56 and f71-f76, the last a stagger since #2212)
// hit once each.
TEST(Hits, SpinningAttackHitsOncePerSixFrameWindow) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_SKILL_R);
	const MoveDef &md = move_def(w, "spinning_attack");
	auto hits = of_type(steps(w, md.total() + 20), EV_HIT);
	ASSERT_EQ(md.hitboxes.size(), 4u);
	ASSERT_EQ(hits.size(), md.hitboxes.size());
	const int hs = reaction_def(w, "flinch").hitstop;
	// Each group's first frame; every earlier (flinch) hit freezes the attacker for hs ticks.
	for (size_t i = 0; i < hits.size(); ++i) {
		SCOPED_TRACE(i);
		EXPECT_EQ(hits[i].tick, static_cast<uint64_t>(md.hitboxes[i].frames.first + static_cast<int>(i) * hs));
		EXPECT_EQ(hits[i].value, md.damage);
		const bool last = i + 1 == hits.size();
		EXPECT_EQ(hits[i].reaction, reaction_id(w, last ? "stagger" : "flinch")) << "the last group's own reaction";
	}
}

TEST(Hits, HitStopFreezesAttackerAndTargetAlike) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	const int hit = move_def(w, "light_1").first_active();
	steps(w, hit); // hit on tick 8, light_1's f8
	const int hs = reaction_def(w, "flinch").hitstop;
	EXPECT_EQ(actor(w, P).freeze, hs);
	EXPECT_EQ(actor(w, D).freeze, hs);
	const Vec3 dpos = actor(w, D).pos;
	for (int i = 0; i < hs; ++i) {
		step1(w);
		EXPECT_EQ(actor(w, P).move_frame, hit) << "attacker frozen";
		EXPECT_EQ(actor(w, D).react_frame, 0) << "target frozen";
		EXPECT_EQ(actor(w, D).pos.z, dpos.z);
	}
	step1(w);
	EXPECT_EQ(actor(w, P).move_frame, hit + 1);
	EXPECT_EQ(actor(w, D).react_frame, 1);
}

// A target bonus (#132): the finisher's damage multiplier on a staggered target (a stun counts as one, #2212). The finisher left the sword player
// (#2062); bound back on Shift + R, it keeps the bonus measured (the assassin's execute has one too).
TEST(Hits, GuardBreakIntoFinisherGetsTheStaggerBonus) {
	World w = make_custom_world({}, bind("SKILL_SR", "finisher"), {"player", "dummy"});
	face_off(w, 1.0f);
	press(w, P, CMD_SKILL_E); // the guard break (E since #2062)
	auto ev = steps(w, move_def(w, "guard_break").first_active() + 2);
	ASSERT_EQ(count(ev, EV_HIT), 1);
	EXPECT_EQ(first(ev, EV_HIT)->reaction, reaction_id(w, "stun")); // Guard Break stuns since #2212
	steps(w, 10);
	press(w, P, CMD_SKILL_SR); // queued: the guard break chains into no finisher, which starts as it ends
	ev = steps(w, 60);
	const Event *fin = first(ev, EV_MOVE_START);
	ASSERT_NE(fin, nullptr);
	EXPECT_EQ(fin->move, move_id(w, "finisher"));
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->move, move_id(w, "finisher"));
	const MoveDef &fin_def = move_def(w, "finisher");
	ASSERT_TRUE(fin_def.target_bonus.enabled);
	EXPECT_EQ(fin_def.target_bonus.reaction, reaction_id(w, "stagger"));
	EXPECT_EQ(hit->value, static_cast<int>(Real(fin_def.damage) * fin_def.target_bonus.damage_mult + Real(0.5)))
			<< "the stagger bonus";
	EXPECT_GT(hit->value, fin_def.damage);
	EXPECT_EQ(hit->reaction, reaction_id(w, "heavy_flinch")) << "Reverse Stab's single thrust (2026-11-23 rebuild)";
}

TEST(Hits, SimultaneousAttacksTrade) {
	World w = make_player_stagger_world({"player", "player"}); // both flinch (players_stagger)
	set_team(w, D, 2);
	face_off(w, 1.0f);
	hold(w, D, 0, 0, kPi); // the second player's camera looks at the first
	press(w, P, CMD_LIGHT);
	press(w, D, CMD_LIGHT);
	auto ev = steps(w, 20); // both light_1s hit on f15
	EXPECT_EQ(count(ev, EV_HIT), 2);
	EXPECT_EQ(actor(w, P).react_phase, RP_SLIDE);
	EXPECT_EQ(actor(w, D).react_phase, RP_SLIDE);
}

TEST(Hits, StatsAndCombo) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_SKILL_E); // guard_break (E since #2062; stagger: 40f)
	steps(w, move_def(w, "guard_break").first_active());
	// Queued into light_1 while the dummy is staggered: lands inside the stagger for combo 2.
	press(w, P, CMD_LIGHT);
	steps(w, 40);
	const int want = move_def(w, "guard_break").damage + move_def(w, "light_1").damage;
	EXPECT_EQ(actor(w, P).stats.hits_landed, 2);
	EXPECT_EQ(actor(w, P).stats.damage_dealt, want);
	EXPECT_EQ(actor(w, P).stats.max_combo, 2);
	EXPECT_EQ(actor(w, D).stats.damage_taken, want);
	EXPECT_EQ(actor(w, D).hp, w.data().kinds[actor(w, D).kind].max_hp) << "dummy has infinite HP";
}

TEST(Hits, PlayerHpDropsAndKoFiresOnce) {
	World w = make_custom_world({probe_move("big", "flinch", 0)}, [](json &a) {
		a["kinds"]["player"]["commands"]["SKILL_SE"] = json{{"moves", json::array({"big"})}};
		a["kinds"]["player"]["max_hp"] = 2;
	},
			{"player", "player"});
	set_team(w, D, 2);
	face_off(w, 1.0f);
	press(w, D, CMD_SKILL_SE);
	steps(w, 2);
	EXPECT_EQ(actor(w, P).hp, 1);
	steps(w, 10);
	press(w, D, CMD_SKILL_SE);
	auto ev = steps(w, 2);
	EXPECT_EQ(actor(w, P).hp, 0);
	EXPECT_EQ(count(ev, EV_KO), 1);
}

// #290 Q4 (#296): every hit pushes radially, from the attacker's position at the hit.
TEST(Hits, KnockbackIsRadial) {
	// A probe (no root motion), so the attacker stands still at the hit. Slightly to the
	// right of the facing: the radial push leans right.
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, bind("LIGHT", "probe"), {"player", "dummy"});
	place(w, P, 0, 0, 0, -1);
	place(w, D, 0.3f, -1.6f, 0, 1);
	press(w, P, CMD_LIGHT);
	steps(w, 60);
	const Real push = reaction_def(w, "flinch").knockback_m;
	const Real len = std::sqrt(0.3f * 0.3f + 1.6f * 1.6f);
	EXPECT_NEAR(actor(w, D).pos.x, 0.3f + push * 0.3f / len, 1e-4f) << "away from the attacker";
	EXPECT_NEAR(actor(w, D).pos.z, -1.6f - push * 1.6f / len, 1e-4f);
}

TEST(Hits, GizmoShapesMatchWhatTheSimTests) {
	World w = make_world();
	face_off(w, 1.0f);
	press(w, P, CMD_LIGHT);
	steps(w, move_def(w, "light_1").startup); // light_1's last startup frame
	std::vector<WorldShape> boxes;
	w.hitboxes(P, boxes);
	ASSERT_EQ(boxes.size(), 1u);
	EXPECT_FALSE(boxes[0].active);
	step1(w);
	w.hitboxes(P, boxes);
	EXPECT_TRUE(boxes[0].active);
	// Facing -Z: light_1's arc (#25) around the attacker, its band above the feet.
	const HitboxDef &h = move_def(w, "light_1").hitboxes[0];
	EXPECT_EQ(boxes[0].shape, Shape::Arc);
	EXPECT_NEAR(boxes[0].radius, h.radius, 1e-6f);
	EXPECT_NEAR(boxes[0].inner, h.inner, 1e-6f);
	EXPECT_NEAR(boxes[0].angle_from, h.angle_from, 1e-6f);
	EXPECT_NEAR(boxes[0].angle_to, h.angle_to, 1e-6f);
	EXPECT_NEAR(boxes[0].a.x, actor(w, P).pos.x, 1e-6f);
	EXPECT_NEAR(boxes[0].a.y, h.y_lo, 1e-6f);
	EXPECT_NEAR(boxes[0].b.y, h.y_hi, 1e-6f);
	EXPECT_NEAR(boxes[0].forward.z, -1.0f, 1e-6f);
	const WorldShape hurt = w.hurtbox(D);
	EXPECT_NEAR(hurt.a.y, 0.45f, 1e-6f);
	EXPECT_NEAR(hurt.b.y, 1.35f, 1e-6f);
	EXPECT_TRUE(hurt.active);
}

// --- Swing arcs (#25) ---------------------------------------------------------

namespace {

// The dummy's hurtbox with its feet at world (x, y, z).
WorldShape hurt_at(const World &w, Real x, Real y, Real z) {
	const ActorKindDef &kd = w.data().kinds[w.data().find_kind("dummy")];
	WorldShape s;
	s.shape = Shape::Capsule;
	s.radius = kd.hurt_radius;
	s.a = Vec3{x, y + kd.hurt_radius, z};
	s.b = Vec3{x, y + kd.hurt_height - kd.hurt_radius, z};
	s.active = true;
	return s;
}

} // namespace

// Every move's arc hitbox, on its first active frame, as the sim tests it: a
// target just inside each edge (outer radius, both angle edges, the band's top)
// is hit, one 2 cm further out is not. The attacker stands at (1, -2) facing
// 30 degrees left of -Z, so nothing depends on the world axes.
TEST(Hits, EveryArcHitsAtItsEdgesAndMissesJustOutside) {
	constexpr Real kEps = 0.01f;
	World w = make_world();
	const Real k = kPi / Real(180);
	const Real fx = -det_sin(30 * k);
	const Real fz = -det_cos(30 * k);
	const Real r_hurt = w.data().kinds[w.data().find_kind("dummy")].hurt_radius;
	int arcs = 0;
	for (int m = 0; m < static_cast<int>(w.data().moves.size()); ++m) {
		const MoveDef &md = w.data().moves[m];
		for (size_t hi = 0; hi < md.hitboxes.size(); ++hi) {
			const HitboxDef &h = md.hitboxes[hi];
			if (h.shape != Shape::Arc) {
				continue;
			}
			++arcs;
			State st = w.snapshot();
			ActorState &a = st.actors[P];
			a.pos = Vec3{1, 0, -2};
			a.face_x = fx;
			a.face_z = fz;
			a.move = m;
			a.move_frame = h.frames.first;
			w.restore(st);
			std::vector<WorldShape> boxes;
			w.hitboxes(P, boxes);
			const WorldShape &box = boxes[hi];
			ASSERT_TRUE(box.active);
			// local (right, forward) -> world XZ around the attacker
			auto world = [&](Real lr, Real lf, Real &x, Real &z) {
				x = 1 + (-fz) * lr + fx * lf;
				z = -2 + fx * lr + fz * lf;
			};
			auto probe = [&](Real lr, Real lf, Real feet_y, bool expect, const char *what) {
				Real x = 0;
				Real z = 0;
				world(lr, lf, x, z);
				EXPECT_EQ(shapes_overlap(box, hurt_at(w, x, feet_y, z)), expect)
						<< md.name << " hitbox " << hi << ": " << what << (expect ? " should hit" : " should miss");
			};
			const bool full = h.angle_to - h.angle_from >= 360;
			// A near-full arc (the sword's light_3, air_slash_2 and the plunge's ring sweep -179..179, #1056): a
			// body just outside one edge still reaches across the back gap into the other when the gap at the
			// middle radius is narrower than the body, so its edges are probed only when a body fits the gap.
			const Real gap_chord = 2 * ((h.inner + h.radius) / 2) * det_sin((360 - (h.angle_to - h.angle_from)) / 2 * k);
			const bool edges = !full && gap_chord > 2 * (r_hurt + kEps);
			const Real mid = full ? 0 : (h.angle_from + h.angle_to) / 2 * k;
			const Real dr = det_sin(mid);
			const Real df = det_cos(mid);
			const Real feet = 0; // a standing target overlaps every band above the ground
			// Outer radius, along the middle of the arc.
			probe(dr * (h.radius + r_hurt - kEps), df * (h.radius + r_hurt - kEps), feet, true, "outer edge");
			probe(dr * (h.radius + r_hurt + kEps), df * (h.radius + r_hurt + kEps), feet, false, "past the outer edge");
			// The band's top: a target whose feet are just below / above it, inside the arc.
			const Real rm = (h.inner + h.radius) / 2;
			probe(dr * rm, df * rm, h.y_hi - kEps, true, "feet just under the band's top");
			probe(dr * rm, df * rm, h.y_hi + kEps, false, "feet just over the band's top");
			if (!edges) {
				continue;
			}
			// Each angle edge at the middle radius, pushed out sideways (away from the arc).
			for (int e = 0; e < 2; ++e) {
				const Real ang = (e == 0 ? h.angle_from : h.angle_to) * k;
				const Real er = det_sin(ang);
				const Real ef = det_cos(ang);
				// Outward normal: counter-clockwise of the `from` edge, clockwise of the `to` edge.
				const Real nr = e == 0 ? -ef : ef;
				const Real nf = e == 0 ? er : -er;
				probe(er * rm + nr * (r_hurt - kEps), ef * rm + nf * (r_hurt - kEps), feet, true,
						e == 0 ? "from edge" : "to edge");
				probe(er * rm + nr * (r_hurt + kEps), ef * rm + nf * (r_hurt + kEps), feet, false,
						e == 0 ? "past the from edge" : "past the to edge");
			}
		}
	}
	EXPECT_GE(arcs, 12) << "every attack's hitboxes are arcs";
}

// End to end through resolve_hits: Light 1 reaches a dummy just inside its
// outer radius (plus the hurtbox), and not one 2 cm further.
TEST(Hits, LightOneConnectsAtItsArcsReachAndNoFurther) {
	// How far light_1's root motion has carried it by its first active frame (the
	// dummy far away).
	auto travel = [] {
		World w = make_world();
		place(w, P, 0, 0, 0, -1);
		place(w, D, 8, 8, 0, 1);
		press(w, P, CMD_LIGHT);
		steps(w, move_def(w, "light_1").hitboxes[0].frames.first);
		return -actor(w, P).pos.z;
	};
	const Real t = travel();
	auto hit_at = [t](Real gap) {
		World w = make_world();
		const MoveDef &md = move_def(w, "light_1");
		const HitboxDef &h = md.hitboxes[0];
		const Real r_hurt = w.data().kinds[w.data().find_kind("dummy")].hurt_radius;
		const Real r = h.radius + r_hurt + gap;
		const Real mid = (h.angle_from + h.angle_to) / 2 * kPi / Real(180);
		place(w, P, 0, 0, 0, -1);
		place(w, D, det_sin(mid) * r, -(t + det_cos(mid) * r), 0, 1);
		press(w, P, CMD_LIGHT);
		auto ev = steps(w, h.frames.first);
		return count(ev, EV_HIT);
	};
	EXPECT_EQ(hit_at(-0.01f), 1);
	EXPECT_EQ(hit_at(0.01f), 0);
}
