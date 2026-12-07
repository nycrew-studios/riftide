// The elite grunt (#214, #220): the grunt through the kind's `base`, x1.3 size
// (hurtbox, pushbox, its moves' arcs and root motion) and x1.5 damage, with
// super armor on its overhead's 36 startup frames. Same frame data, so the
// grunt's overhead punish holds. The elite is driven by push_command: the
// grunt's brain, which the elite inherits, is taken out of the data here.
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the monster, spawned second

World monster_world(const char *kind) {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"player", kind});
}

// Loads actors.json with `patch` applied; false and err on a load error.
bool load_patched(const std::function<void(json &)> &patch, std::string &err) {
	World w;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	json actors = authored_actors();
	patch(actors);
	return w.load_actors(actors.dump(), err) && w.ensure_linked(err);
}

struct FirstHit {
	Event hit;
	int react_phase = RP_NONE;
	int react_len = 0;
};

// The monster `distance` metres in front of the player, facing it, presses
// `command` on tick 1; its first hit on the player, and the player's reaction
// on that tick.
FirstHit first_hit(const char *kind, int command, Real distance) {
	World w = monster_world(kind);
	face_off(w, distance);
	press(w, G, command);
	FirstHit r;
	for (int t = 0; t < 120; ++t) {
		const std::vector<Event> ev = step1(w);
		const Event *e = first(ev, EV_HIT, G);
		if (e != nullptr) {
			r.hit = *e;
			r.react_phase = actor(w, P).react_phase;
			r.react_len = actor(w, P).react_len;
			return r;
		}
	}
	ADD_FAILURE() << kind << " never hit";
	return r;
}

struct Punish {
	uint64_t heavy_start = 0;
	uint64_t hit = 0;
	int hit_overhead_frame = 0;
	int damage = 0;
	int reaction = -1;
	int level = -1;
	bool evaded = false;
	int elite_hits = 0;
};

// grunt_moves_test.cpp's forward-dodge punish, on the elite: it starts its
// overhead on tick 1 (tick g is overhead frame g), the player 1.8 m in front
// dodges forward on tick p, presses the heavy on dodge frame 10 (it starts on
// dodge frame 16, #498) and releases it at full charge. The heavy is the parked
// fixture on Q since P1a (#1940, heavy_on_q); the dodge cancels into it as before P2a (dodge_into_heavy).
Punish forward_dodge_punish(int p) {
	World w = make_custom_world({heavy_on_q_move(), dodge_into_heavy()}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		heavy_on_q(a);
	},
			{"player", "grunt_elite"});
	face_off(w, 1.8f);
	const int overhead = move_id(w, "grunt_elite_overhead");
	const int heavy = move_id(w, "heavy");
	const MoveDef &hd = move_def(w, "heavy");
	const int held = hd.charge.levels[level_index(w, "full")].hold_frames;
	press(w, G, CMD_SKILL_E);
	Punish r;
	for (uint64_t t = 1; t <= 200 && r.hit == 0; ++t) {
		if (t == static_cast<uint64_t>(p)) {
			press(w, P, CMD_DODGE_FORWARD);
		}
		if (t == static_cast<uint64_t>(p + 9)) {
			press(w, P, CMD_SKILL_Q);
		}
		if (r.heavy_start > 0 && t == r.heavy_start + hd.charge.hold_frame + held) {
			press(w, P, CMD_SKILL_RELEASE);
		}
		const ActorState before = actor(w, G);
		for (const Event &e : step1(w)) {
			if (e.type == EV_EVADE && e.actor == P) {
				r.evaded = true;
			} else if (e.type == EV_HIT && e.actor == G) {
				++r.elite_hits;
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

} // namespace

namespace {

void elite_kind_is_the_grunt_bigger_tougher_harder_hitting() {
	World w = monster_world("grunt_elite");
	const GameData &d = w.data();
	const ActorKindDef &g = d.kinds[d.find_kind("grunt")];
	const ActorKindDef &e = kind_of(w, G);
	EXPECT_EQ(e.name, "grunt_elite");
	EXPECT_FALSE(e.player);
	EXPECT_EQ(e.max_hp, 1000); // #239 Q3 gave 1,800; #588 halved it with the one control rule
	EXPECT_EQ(actor(w, G).hp, 1000);
	EXPECT_FLOAT_EQ(e.scale, 1.3f);
	EXPECT_FLOAT_EQ(e.damage_mult, 1.5f);
	EXPECT_FLOAT_EQ(e.hurt_radius, 0.585f);
	EXPECT_FLOAT_EQ(e.hurt_height, 2.34f);
	EXPECT_FLOAT_EQ(e.push_radius, 0.455f);
	// Inherited from the grunt: speeds, movement, stamina, spawn, input and death.
	EXPECT_EQ(e.run_speed, g.run_speed);
	EXPECT_EQ(e.walk_speed, g.walk_speed);
	EXPECT_EQ(e.accel_mps2, g.accel_mps2);
	EXPECT_EQ(e.turn_deg_per_s, g.turn_deg_per_s);
	EXPECT_EQ(e.stamina_max, g.stamina_max);
	EXPECT_EQ(e.spawn_x, g.spawn_x);
	EXPECT_EQ(e.spawn_z, g.spawn_z);
	EXPECT_EQ(e.queue_abilities, g.queue_abilities);
	EXPECT_EQ(e.hold_to_repeat, g.hold_to_repeat);
	EXPECT_EQ(e.buffer_frames, g.buffer_frames);
	EXPECT_EQ(e.death_reaction, g.death_reaction);
	EXPECT_EQ(e.respawn_frames, g.respawn_frames);
	// Its own commands: the grunt's, with the armored overhead on SKILL_E (#220).
	for (int c = 0; c < CMD_COUNT; ++c) {
		SCOPED_TRACE(command_name(c));
		if (c == CMD_SKILL_E) {
			ASSERT_EQ(e.commands[c].moves.size(), 1u);
			EXPECT_EQ(e.commands[c].moves[0], move_id(w, "grunt_elite_overhead"));
		} else {
			EXPECT_EQ(e.commands[c].moves, g.commands[c].moves);
			EXPECT_EQ(e.commands[c].has_dir, g.commands[c].has_dir);
		}
	}
	// The grunt is unchanged: a kind without the keys gets scale 1 and damage 1.
	EXPECT_EQ(g.scale, 1.0f);
	EXPECT_EQ(g.damage_mult, 1.0f);
	EXPECT_FLOAT_EQ(g.hurt_radius, 0.45f);
	EXPECT_FLOAT_EQ(g.hurt_height, 1.8f);
	EXPECT_FLOAT_EQ(g.push_radius, 0.35f);
	EXPECT_EQ(g.commands[CMD_SKILL_E].moves[0], move_id(w, "grunt_overhead"));
}

void elite_inherits_the_grunts_brain() {
	World w = make_world({"player", "grunt_elite"});
	const GameData &d = w.data();
	const BrainDef &g = d.kinds[d.find_kind("grunt")].brain;
	const BrainDef &e = kind_of(w, G).brain;
	ASSERT_TRUE(e.enabled);
	EXPECT_EQ(e.sight_m, g.sight_m);
	EXPECT_EQ(e.melee_m, g.melee_m);
	EXPECT_EQ(e.roll_every_frames, g.roll_every_frames);
	ASSERT_EQ(e.attacks.size(), g.attacks.size());
	for (size_t i = 0; i < e.attacks.size(); ++i) {
		EXPECT_EQ(e.attacks[i].command, g.attacks[i].command);
		EXPECT_EQ(e.attacks[i].weight, g.attacks[i].weight);
		EXPECT_EQ(e.attacks[i].range_min, g.attacks[i].range_min);
		EXPECT_EQ(e.attacks[i].range_max, g.attacks[i].range_max);
		if (e.attacks[i].command == CMD_SKILL_E) {
			EXPECT_EQ(e.attacks[i].move, move_id(w, "grunt_elite_overhead"));
		} else {
			EXPECT_EQ(e.attacks[i].move, g.attacks[i].move);
		}
	}
	// It walks at the player and attacks, as the grunt does.
	const std::vector<Event> ev = steps(w, 600);
	EXPECT_GT(count(ev, EV_HIT, G), 0);
}

void elite_a_base_chain_or_a_missing_base_is_refused() {
	std::string err;
	EXPECT_TRUE(load_patched([](json &) {}, err)) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_elite"]["base"] = "brute"; }, err));
	EXPECT_NE(err.find("unknown kind \"brute\""), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_king"] = json{{"base", "grunt_elite"}}; }, err));
	EXPECT_NE(err.find("one level only"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_elite"]["base"] = "grunt_elite"; }, err));
	EXPECT_NE(err.find("one level only"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_elite"]["base"] = 1; }, err));
	EXPECT_NE(err.find("expected a kind name"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_elite"]["scale"] = 0; }, err));
	EXPECT_NE(err.find("scale > 0"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_elite"]["damage_mult"] = -1; }, err));
	// The elite's own keys replace the base's whole: a partial block is not merged.
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt_elite"]["input"] = json{{"buffer_frames", 4}}; }, err));
	EXPECT_NE(err.find("grunt_elite.input"), std::string::npos) << err;
}

} // namespace

// The elite is the grunt bigger, tougher and harder hitting, with its brain; a base chain or a missing base is refused.
TEST(Elite, TheKindIsTheGruntsBase) {
	{
		SCOPED_TRACE("Elite.KindIsTheGruntBiggerTougherHarderHitting");
		elite_kind_is_the_grunt_bigger_tougher_harder_hitting();
	}
	{
		SCOPED_TRACE("Elite.InheritsTheGruntsBrain");
		elite_inherits_the_grunts_brain();
	}
	{
		SCOPED_TRACE("Elite.ABaseChainOrAMissingBaseIsRefused");
		elite_a_base_chain_or_a_missing_base_is_refused();
	}
}

namespace {

// x1.5 damage on every move, rounded to the nearest (#239's grunt damage: slash
// 20 -> 30, overhead 50 -> 75, lunge 25 -> 37.5 -> 38); the reaction, hit-stop
// and the player's hitstun are the grunt's (the slash has none: no reaction).
void elite_each_move_deals_one_and_a_half_times_the_grunts_damage() {
	struct Row {
		int command;
		Real distance;
		int grunt_damage;
		int elite_damage;
	};
	const Row rows[] = {{CMD_LIGHT, 1.8f, 20, 30}, {CMD_SKILL_E, 1.8f, 50, 75}, {CMD_SKILL_Q, 4.0f, 25, 38}};
	for (const Row &r : rows) {
		SCOPED_TRACE(command_name(r.command));
		const FirstHit g = first_hit("grunt", r.command, r.distance);
		const FirstHit e = first_hit("grunt_elite", r.command, r.distance);
		EXPECT_EQ(g.hit.value, r.grunt_damage);
		EXPECT_EQ(e.hit.value, r.elite_damage);
		EXPECT_EQ(e.hit.reaction, g.hit.reaction);
		EXPECT_EQ(e.hit.value2, g.hit.value2) << "hit-stop";
		EXPECT_EQ(e.hit.detail, HIT_NORMAL);
		EXPECT_EQ(e.hit.hit.frame, g.hit.hit.frame);
		EXPECT_EQ(e.react_phase, g.react_phase);
		EXPECT_EQ(e.react_len, g.react_len) << "hitstun";
	}
}

// The overhead's arc on its first active frame, as the sim tests it: 2.05 x 1.3
// = 2.665 m (#253), the band 2.6 x 1.3 m high, the angles unchanged.
void elite_the_overheads_arc_reaches_two_point_six_six_five_metres() {
	World w = monster_world("grunt_elite");
	const int overhead = move_id(w, "grunt_elite_overhead");
	const HitboxDef &h = move_def(w, "grunt_elite_overhead").hitboxes[0];
	State st = w.snapshot();
	st.actors[G].pos = Vec3{0, 0, 0};
	st.actors[G].face_x = 0;
	st.actors[G].face_z = -1;
	st.actors[G].move = overhead;
	st.actors[G].move_frame = h.frames.first;
	w.restore(st);
	std::vector<WorldShape> boxes;
	w.hitboxes(G, boxes);
	ASSERT_EQ(boxes.size(), 1u);
	const WorldShape &box = boxes[0];
	ASSERT_TRUE(box.active);
	EXPECT_NEAR(box.radius, 2.665f, 1e-5f);
	EXPECT_NEAR(box.inner, 0.0f, 1e-6f);
	EXPECT_NEAR(box.b.y - box.a.y, 2.6f * 1.3f, 1e-5f);
	EXPECT_EQ(box.angle_from, h.angle_from);
	EXPECT_EQ(box.angle_to, h.angle_to);
	// The player's hurtbox (0.45 m) straight ahead: hit just inside the reach, missed 2 cm out.
	const Real r_hurt = kind_of(w, P).hurt_radius;
	for (const Real off : {Real(-0.01), Real(0.01)}) {
		place(w, P, 0, -(Real(2.665) + r_hurt + off), 0, 1);
		EXPECT_EQ(shapes_overlap(box, w.hurtbox(P)), off < 0) << off;
	}
}

// The lunge's root motion: 3.5 m for the grunt, 3.5 x 1.3 = 4.55 m for the elite.
void elite_the_lunge_travels_four_point_five_five_metres() {
	for (const char *kind : {"grunt", "grunt_elite"}) {
		SCOPED_TRACE(kind);
		World w = monster_world(kind);
		place(w, P, 10, 10, 0, -1); // out of the way
		place(w, G, 0, 0, 0, -1);
		press(w, G, CMD_SKILL_Q);
		EXPECT_EQ(count(steps(w, move_def(w, "grunt_lunge").total()), EV_HIT), 0);
		EXPECT_EQ(actor(w, G).move, move_id(w, "grunt_lunge")) << "on its last frame";
		const Vec3 &p = actor(w, G).pos;
		EXPECT_NEAR(p.x, 0.0f, 1e-5f);
		EXPECT_NEAR(-p.z, std::string(kind) == "grunt" ? 3.5f : 4.55f, 1e-3f);
	}
}

// #220: the elite's overhead is the grunt's with super armor on frames 1-36
// against every reaction; nothing else differs.
void elite_the_overhead_is_the_grunts_with_armor_on_its_startup() {
	World w = monster_world("grunt_elite");
	const MoveDef &g = move_def(w, "grunt_overhead");
	const MoveDef &e = move_def(w, "grunt_elite_overhead");
	EXPECT_EQ(e.startup, g.startup);
	EXPECT_EQ(e.active, g.active);
	EXPECT_EQ(e.recovery, g.recovery);
	EXPECT_EQ(e.damage, g.damage);
	EXPECT_EQ(e.reaction, g.reaction);
	EXPECT_EQ(e.cooldown_frames, g.cooldown_frames);
	EXPECT_EQ(e.from_idle, g.from_idle);
	EXPECT_EQ(e.facing, g.facing);
	EXPECT_EQ(e.steer.frames.last, g.steer.frames.last);
	EXPECT_EQ(e.steer.max_deg_per_frame, g.steer.max_deg_per_frame);
	ASSERT_EQ(e.hitboxes.size(), 1u);
	EXPECT_EQ(e.hitboxes[0].radius, g.hitboxes[0].radius);
	EXPECT_EQ(e.hitboxes[0].angle_from, g.hitboxes[0].angle_from);
	EXPECT_EQ(e.hitboxes[0].angle_to, g.hitboxes[0].angle_to);
	ASSERT_EQ(e.root_motion.size(), 1u);
	EXPECT_EQ(e.root_motion[0].forward, g.root_motion[0].forward);
	EXPECT_TRUE(e.cancel.empty());
	EXPECT_TRUE(g.armor.empty());
	ASSERT_EQ(e.armor.size(), 1u);
	EXPECT_EQ(e.armor[0].frames.first, 1);
	EXPECT_EQ(e.armor[0].frames.last, e.startup);
	for (const char *r : {"flinch", "heavy_flinch", "stagger", "launch", "knockdown"}) {
		EXPECT_TRUE(e.armor[0].ignores_mask & (1u << reaction_id(w, r))) << r;
	}
}

} // namespace

// Each move deals 1.5 times the grunt's damage; the overhead reaches 2.665 m, the lunge travels 4.55 m; the overhead carries armor on its startup.
TEST(Elite, TheMovesAreTheGruntsScaled) {
	{
		SCOPED_TRACE("Elite.EachMoveDealsOneAndAHalfTimesTheGruntsDamage");
		elite_each_move_deals_one_and_a_half_times_the_grunts_damage();
	}
	{
		SCOPED_TRACE("Elite.TheOverheadsArcReachesTwoPointSixSixFiveMetres");
		elite_the_overheads_arc_reaches_two_point_six_six_five_metres();
	}
	{
		SCOPED_TRACE("Elite.TheLungeTravelsFourPointFiveFiveMetres");
		elite_the_lunge_travels_four_point_five_five_metres();
	}
	{
		SCOPED_TRACE("Elite.TheOverheadIsTheGruntsWithArmorOnItsStartup");
		elite_the_overhead_is_the_grunts_with_armor_on_its_startup();
	}
}

namespace {

// #220: a light (light_1, first active frame 7) that lands on overhead frames
// 7, 20 and 36 deals damage and hit-stop, and the overhead still hits on frame
// 37 for 75 (#239: 50 x 1.5); the same light on the grunt's overhead interrupts it.
void elite_a_light_during_the_overheads_startup_does_not_stop_it() {
	// The sword light_1 (#1056) lands on its first active frame, 20: pressed 19 ticks before the frame it hits on.
	for (const int frame : {20, 28, 36}) {
		SCOPED_TRACE(frame);
		World w = monster_world("grunt_elite");
		face_off(w, 1.8f);
		const int overhead = move_id(w, "grunt_elite_overhead");
		const int lead = move_def(w, "light_1").hitboxes[0].frames.first - 1;
		press(w, G, CMD_SKILL_E); // tick t is overhead frame t until something freezes it
		std::vector<Event> all;
		int light_frame = 0;
		for (int t = 1; t <= 200; ++t) {
			if (t == frame - lead) {
				press(w, P, CMD_LIGHT);
			}
			const std::vector<Event> ev = step1(w);
			const Event *light = first(ev, EV_HIT, P);
			if (light != nullptr) {
				light_frame = actor(w, G).move_frame;
				EXPECT_EQ(light->detail, HIT_ARMOR);
				EXPECT_EQ(light->value, move_def(w, "light_1").damage);
				EXPECT_GT(light->value2, 0) << "armor still takes the hit-stop";
				EXPECT_EQ(actor(w, G).react_phase, RP_NONE);
			}
			all.insert(all.end(), ev.begin(), ev.end());
		}
		EXPECT_EQ(light_frame, frame);
		EXPECT_EQ(count(all, EV_HIT, P), 1);
		EXPECT_EQ(actor(w, G).hp, 1000 - move_def(w, "light_1").damage);
		ASSERT_EQ(count(all, EV_HIT, G), 1) << "the overhead came out";
		const Event &chop = *first(all, EV_HIT, G);
		EXPECT_EQ(chop.move, overhead);
		EXPECT_EQ(chop.hit.frame, 37);
		EXPECT_EQ(chop.value, 75);
	}
	// The grunt's overhead, no armor: the light at frame 20 flinches it out of the move.
	World w = monster_world("grunt");
	face_off(w, 1.8f);
	press(w, G, CMD_SKILL_E);
	std::vector<Event> all;
	for (int t = 1; t <= 200; ++t) {
		if (t == 14) {
			press(w, P, CMD_LIGHT);
		}
		const std::vector<Event> ev = step1(w);
		if (const Event *light = first(ev, EV_HIT, P); light != nullptr) {
			EXPECT_EQ(light->detail, HIT_NORMAL);
			EXPECT_EQ(actor(w, G).move, -1);
			EXPECT_NE(actor(w, G).react_phase, RP_NONE);
		}
		all.insert(all.end(), ev.begin(), ev.end());
	}
	EXPECT_EQ(count(all, EV_HIT, P), 1);
	EXPECT_EQ(count(all, EV_HIT, G), 0) << "the grunt's overhead never came out";
}

// #209's punish holds on the elite (#214): a forward dodge pressed on overhead
// frames 12-27 (i-frames 5-29, the Rig v2 roll since #2039) evades the chop, and
// a full charge lands in the recovery (41-100) on frames 85-100 (the heavy starts
// on dodge frame 30).
void elite_full_charge_lands_in_the_overheads_recovery_after_a_forward_dodge() {
	World w = monster_world("grunt_elite");
	const int full = level_index(w, "full");
	ASSERT_GE(full, 0);
	for (int p = 12; p <= 27; ++p) {
		SCOPED_TRACE(p);
		const Punish r = forward_dodge_punish(p);
		EXPECT_TRUE(r.evaded) << "the dodge's i-frames take the chop";
		EXPECT_EQ(r.elite_hits, 0);
		EXPECT_EQ(r.heavy_start, static_cast<uint64_t>(p + 29)) << "dodge frame 30";
		ASSERT_GT(r.hit, 0u) << "the heavy never hit";
		EXPECT_EQ(r.level, full);
		EXPECT_EQ(r.damage, 250);
		EXPECT_EQ(r.reaction, reaction_id(w, "knockdown"));
		EXPECT_EQ(r.hit, static_cast<uint64_t>(p + 73));
		EXPECT_EQ(r.hit_overhead_frame, static_cast<int>(r.hit)) << "still in the overhead, never frozen";
		EXPECT_GE(r.hit_overhead_frame, 85);
		EXPECT_LE(r.hit_overhead_frame, 100);
	}
}

} // namespace

// A light in the overhead's startup does not stop it; a full charge after a forward dodge lands in its recovery.
TEST(Elite, TheArmorHoldsAndTheRecoveryIsPunished) {
	{
		SCOPED_TRACE("Elite.ALightDuringTheOverheadsStartupDoesNotStopIt");
		elite_a_light_during_the_overheads_startup_does_not_stop_it();
	}
	{
		SCOPED_TRACE("Elite.FullChargeLandsInTheOverheadsRecoveryAfterAForwardDodge");
		elite_full_charge_lands_in_the_overheads_recovery_after_a_forward_dodge();
	}
}

// game/tests/scripts/elite_fight.json: the brain-driven elite against the player,
// with a light_1 into the overhead's armored startup (the overhead taken) and a
// back-dodge punish of the next one (evade 549 since the longer flinches, 2026-12-03, then light_1 and light_2 from the Rig v2 roll's cancel, #2039; the
// full-charge heavy before P1a, #1940), rewritten for the sword moves (#1056); played at the game's tempo, as combat_replay plays it.
// #239's numbers (#246): 1,000 health (#588), slash 30 with no reaction, overhead 75, lunge 38; the overhead pushes
// and staggers the player (#297) for push_stagger's whole 33 frames (#584).
TEST(Elite, CommittedFightScriptTakesOneOverheadAndPunishesTheNext) {
	const Script script = load_script("elite_fight.json");
	World w = make_real_world(script.spawn); // as the game and combat_replay play it
	std::vector<Event> ev;
	for (uint64_t t = 1; t <= script.ticks; ++t) {
		apply_script_tick(w, script, t);
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	const int overhead = move_id(w, "grunt_elite_overhead");
	const Event *evade = first(ev, EV_EVADE, P);
	ASSERT_NE(evade, nullptr);
	EXPECT_EQ(evade->tick, 549u);
	EXPECT_EQ(evade->move, overhead);
	std::vector<const Event *> armored;
	std::vector<const Event *> chops;
	std::vector<const Event *> punish;
	for (const Event &e : ev) {
		if (e.type == EV_HIT && e.actor == P && e.detail == HIT_ARMOR) {
			armored.push_back(&e);
		} else if (e.type == EV_HIT && e.actor == G && e.move == overhead) {
			chops.push_back(&e);
		} else if (e.type == EV_HIT && e.actor == P && e.tick > evade->tick) {
			punish.push_back(&e);
		}
	}
	ASSERT_EQ(armored.size(), 2u);
	EXPECT_EQ(armored[0]->tick, 218u);
	EXPECT_EQ(armored[0]->value, 42) << "light_1 into the overhead's super armor";
	EXPECT_EQ(armored[1]->tick, 357u);
	EXPECT_EQ(armored[1]->value, 48) << "light_2, the stagger limiter's third (2026-12-03: 3 for the elite)";
	ASSERT_EQ(chops.size(), 1u) << "one overhead taken before the dodge";
	EXPECT_EQ(chops[0]->tick, 263u);
	EXPECT_EQ(chops[0]->value, 75);
	EXPECT_EQ(chops[0]->hit.frame, 49); // its frame 37 stretched by the 0.75 tempo (#495)
	ASSERT_EQ(punish.size(), 2u);
	EXPECT_EQ(punish[0]->tick, 582u);
	EXPECT_EQ(punish[0]->move, move_id(w, "light_1"));
	EXPECT_EQ(punish[1]->tick, 608u);
	EXPECT_EQ(punish[1]->move, move_id(w, "light_2"));
	EXPECT_EQ(count(ev, EV_KO), 0);
}
