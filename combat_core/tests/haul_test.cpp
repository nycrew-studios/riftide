// The haul and how a descent ends (#198): a kill in a descent pays its haul to
// the players by contribution, the last hit is worth only its damage, a monster
// that heals at home forgets who hurt it; the descent ends cleared, fell or left
// and then ignores every input. The court never ends and pays nothing.
#include "test_util.h"

#include "combat/data.h"
#include "repo_dir.h"

using namespace combat;
using namespace combat::test;

namespace {

// Room 0 (start) z 0 .. 20, room 1 (fight) z -20 .. 0, both x -10 .. 10; the
// exit (when asked for) a box x -2 .. 2, z 30 .. 34, outside the rooms. The
// players start at (0, 10).
json haul_level(const json &spawns, bool exit = true) {
	json level{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "start"}, {"min", {-10, 0}}, {"max", {10, 20}}},
							  json{{"id", 1}, {"role", "fight"}, {"min", {-10, -20}}, {"max", {10, 0}}},
					  })},
			{"player_start", {{"x", 0}, {"z", 10}, {"yaw_deg", 0}}},
			{"spawns", spawns},
	};
	if (exit) {
		level["exit"] = json{{"min", {-2, 30}}, {"max", {2, 34}}};
	}
	return level;
}

// A probe that hits everything within 12 m of the attacker on its first frame.
json probe(const std::string &name, int damage) {
	json m = probe_move(name, "flinch", 0);
	m["damage"] = damage;
	m["hitboxes"][0]["radius"] = 12;
	return m;
}

// A grunt with the old 1,000 health (#588 halved the kind's): the probes below
// are sized in 600s and 400s to split it.
json thousand_grunt_at(Real x, Real z) {
	json g = grunt_at(x, z);
	g["hp_mult"] = 2;
	return g;
}

// The real data on haul_level: `players` players (actors 0 ..), then the level's
// spawns. The player kind's SKILL_SE, SKILL_SR and SKILL_SQ start probes of
// 600, 400 and 100 damage.
World haul_world(int players, const json &spawns, bool exit = true, const json *rules = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	for (const json &m : {probe("probe_600", 600), probe("probe_400", 400), probe("probe_100", 100)}) {
		EXPECT_TRUE(w.load_moves(m.dump(), err)) << err;
	}
	json actors = authored_actors();
	json &cmds = actors["kinds"]["player"]["commands"];
	cmds["SKILL_SE"] = json{{"moves", json::array({"probe_600"})}};
	cmds["SKILL_SR"] = json{{"moves", json::array({"probe_400"})}};
	cmds["SKILL_SQ"] = json{{"moves", json::array({"probe_100"})}};
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	EXPECT_TRUE(w.load_arena(haul_level(spawns, exit).dump(), err)) << err;
	if (rules != nullptr) {
		EXPECT_TRUE(w.load_rules(rules->dump(), err)) << err;
	}
	for (int i = 0; i < players; ++i) {
		EXPECT_EQ(w.spawn("player"), i) << w.last_error();
	}
	EXPECT_EQ(w.spawn_level(), static_cast<int>(spawns.size())) << w.last_error();
	return w;
}

void set_haul(World &w, int a, int haul) {
	State s = w.snapshot();
	s.actors[a].haul = haul;
	w.restore(s);
}

// The haul each player got from `ev`, by actor.
int paid(const std::vector<Event> &ev, int player) {
	int n = 0;
	for (const Event &e : ev) {
		if (e.type == EV_HAUL && e.actor == player) {
			n += e.value;
		}
	}
	return n;
}

// Steps until a descent_end (at most `limit` ticks); returns every event.
std::vector<Event> until_end(World &w, int limit) {
	std::vector<Event> all;
	for (int n = 0; n < limit && w.state().descent == DESCENT_RUNNING; ++n) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	return all;
}

json rules_with(const json &haul) {
	json r = json::parse(authored_rules_text()); // #2216: the packs as written
	r["haul"] = haul;
	return r;
}

} // namespace

TEST(Haul, TheRulesFileHoldsTheD1Numbers) {
	World w = make_world({});
	const HaulDef &h = w.data().rules.haul;
	EXPECT_EQ(h.for_kind("grunt"), 10);
	EXPECT_EQ(h.for_kind("grunt_elite"), 25);
	EXPECT_EQ(h.for_kind("dummy"), 0); // not listed: pays nothing
	EXPECT_FLOAT_EQ(h.loss_on_fall, 0.5f);
	EXPECT_FLOAT_EQ(h.loss_on_leave, 0.5f);
}

TEST(Haul, SoloThreeGruntKillsPayThirty) {
	World w = haul_world(1, json::array({grunt_at(-3, -4), grunt_at(0, -4), grunt_at(3, -4)}));
	place(w, P, 0, 2); // room 0: the pack sleeps on
	for (int g = 1; g <= 3; ++g) {
		set_hp(w, g, 100);
	}
	press(w, P, CMD_SKILL_SQ);
	const std::vector<Event> ev = steps(w, 2);
	EXPECT_EQ(count(ev, EV_KO), 3);
	const std::vector<Event> hauls = of_type(ev, EV_HAUL);
	ASSERT_EQ(hauls.size(), 3u);
	for (int g = 0; g < 3; ++g) {
		EXPECT_EQ(hauls[g].actor, P);
		EXPECT_EQ(hauls[g].other, g + 1);
		EXPECT_EQ(hauls[g].value, 10);
		EXPECT_EQ(hauls[g].value2, 100);
	}
	EXPECT_EQ(actor(w, P).haul, 30);
	EXPECT_EQ(w.state().descent, DESCENT_RUNNING);
	EXPECT_EQ(count(ev, EV_DESCENT_END), 0);
}

TEST(Haul, TwoPlayersSplitByContributionNotByTheLastHit) {
	// Players 0 and 1 16 m apart (out of each other's 12 m probes), the grunt (2) 10 m from each.
	World w = haul_world(2, json::array({thousand_grunt_at(0, -4)}));
	place(w, 0, -8, 2);
	place(w, 1, 8, 2);
	press(w, 0, CMD_SKILL_SE); // 600
	std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_HIT, 0), 1);
	EXPECT_EQ(actor(w, 2).hp, 400);
	EXPECT_EQ(actor(w, 2).damage_from[0], 600);
	press(w, 1, CMD_SKILL_SR); // 400: the last hit
	ev = step1(w);
	const Event *ko = first(ev, EV_KO, 2);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->other, 1);
	EXPECT_EQ(paid(ev, 0), 6);
	EXPECT_EQ(paid(ev, 1), 4);
	EXPECT_EQ(actor(w, 0).haul, 6);
	EXPECT_EQ(actor(w, 1).haul, 4);
	EXPECT_EQ(count(ev, EV_HIT, 0) + count(ev, EV_HIT, 1), 1) << "no player hit the other";
}

TEST(Haul, AKillingHitCountsOnlyTheHealthItTook) {
	// 600 then 600 on 1000 health: the second hit took 400, so the split is 6 and 4, not 5 and 5.
	World w = haul_world(2, json::array({thousand_grunt_at(0, -4)}));
	place(w, 0, -8, 2);
	place(w, 1, 8, 2);
	press(w, 0, CMD_SKILL_SE);
	step1(w);
	press(w, 1, CMD_SKILL_SE);
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(paid(ev, 0), 6);
	EXPECT_EQ(paid(ev, 1), 4);
	EXPECT_EQ(of_type(ev, EV_HAUL).back().value2, 400);
}

TEST(Haul, TheRemainderGoesToTheLargestShareThenTheLowestId) {
	// Three players with 100 damage each: 10 splits 3, 3, 3 and the remainder goes to player 0.
	World w = haul_world(3, json::array({thousand_grunt_at(0, -4)}));
	place(w, 0, -20, 10);
	place(w, 1, 20, 10);
	place(w, 2, 0, 2);
	State s = w.snapshot();
	s.actors[3].damage_from[0] = 100;
	s.actors[3].damage_from[1] = 100;
	s.actors[3].hp = 100;
	w.restore(s);
	press(w, 2, CMD_SKILL_SQ);
	const std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_KO, 3), 1);
	EXPECT_EQ(paid(ev, 0), 4);
	EXPECT_EQ(paid(ev, 1), 3);
	EXPECT_EQ(paid(ev, 2), 3);

	// 600 and 400 of a gilded (x3) haul of 30: 18 and 12, nothing left over.
	World g = haul_world(2, json::array({json{{"kind", "grunt"}, {"x", 0}, {"z", -4}, {"room", 1}, {"hp_mult", 2}, {"haul_mult", 3}}}));
	place(g, 0, -8, 2);
	place(g, 1, 8, 2);
	press(g, 1, CMD_SKILL_SR);
	step1(g);
	press(g, 0, CMD_SKILL_SE);
	const std::vector<Event> gev = step1(g);
	EXPECT_EQ(paid(gev, 0), 18);
	EXPECT_EQ(paid(gev, 1), 12);
}

TEST(Haul, ALeashedMonsterForgetsTheDamageItTook) {
	World w = haul_world(2, json::array({thousand_grunt_at(0, -14)}));
	place(w, 1, 20, 10);
	place(w, 0, 0, -8); // room 1: the grunt wakes after player 0
	ASSERT_EQ(count(step1(w), EV_PACK_WOKE), 1);
	press(w, 0, CMD_SKILL_SE);
	ASSERT_EQ(count(step1(w), EV_HIT, 0), 1);
	EXPECT_EQ(actor(w, 2).damage_from[0], 600);
	// Player 0 runs off 39 m: the grunt gives up, walks home, heals and sleeps.
	place(w, 0, 0, 25);
	std::vector<Event> ev;
	for (int n = 0; n < 1500 && actor(w, 2).wake != WAKE_ASLEEP; ++n) {
		std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	ASSERT_EQ(count(ev, EV_LEASHED, 2), 1);
	ASSERT_EQ(actor(w, 2).wake, WAKE_ASLEEP);
	EXPECT_EQ(actor(w, 2).hp, actor(w, 2).max_hp);
	EXPECT_EQ(actor(w, 2).damage_from[0], 0);
	// Player 1 alone deals 400 and the kill: all 10 are its (without the leash it would be 6 and 4, above).
	set_hp(w, 2, 400);
	place(w, 1, 8, -10);
	press(w, 1, CMD_SKILL_SR);
	ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_KO, 2), 1);
	EXPECT_EQ(paid(ev, 0), 0);
	EXPECT_EQ(paid(ev, 1), 10);
	EXPECT_EQ(actor(w, 0).haul, 0);
}

TEST(Haul, ReachingTheExitClearsWithTheWholeHaul) {
	World w = haul_world(1, json::array());
	set_haul(w, P, 25);
	place(w, P, 0, 27, 0, 1);
	hold(w, P, 0, 1, 0); // S: toward +Z, into the exit at z 30
	const std::vector<Event> ev = until_end(w, 180);
	const std::vector<Event> ends = of_type(ev, EV_DESCENT_END);
	ASSERT_EQ(ends.size(), 1u);
	EXPECT_EQ(ends[0].actor, P);
	EXPECT_EQ(ends[0].other, P);
	EXPECT_EQ(ends[0].detail, DESCENT_CLEARED);
	EXPECT_EQ(ends[0].value, 25);
	EXPECT_EQ(ends[0].value2, 0);
	EXPECT_EQ(ends[0].tick, w.tick());
	EXPECT_EQ(w.state().descent, DESCENT_CLEARED);
	EXPECT_EQ(actor(w, P).haul, 25);
	EXPECT_EQ(actor(w, P).haul_lost, 0);
	EXPECT_GE(actor(w, P).pos.z, Real(30));
	EXPECT_STREQ(descent_outcome_name(DESCENT_CLEARED), "cleared");
}

TEST(Haul, FallingWithTwentyFiveKeepsTwelve) {
	World w = haul_world(1, json::array({grunt_at(0, -4)}));
	set_haul(w, P, 25);
	set_hp(w, P, 1);
	place(w, P, 0, -2.5); // room 1, 1.5 m from the grunt: it wakes and swings
	const std::vector<Event> ev = until_end(w, 900);
	ASSERT_EQ(count(ev, EV_KO, P), 1);
	const std::vector<Event> ends = of_type(ev, EV_DESCENT_END);
	ASSERT_EQ(ends.size(), 1u);
	EXPECT_EQ(ends[0].detail, DESCENT_FELL);
	EXPECT_EQ(ends[0].other, -1);
	EXPECT_EQ(ends[0].value, 12);
	EXPECT_EQ(ends[0].value2, 13);
	EXPECT_EQ(ends[0].tick, first(ev, EV_KO, P)->tick) << "the descent ends on the KO's tick";
	EXPECT_EQ(actor(w, P).haul, 12);
	EXPECT_EQ(actor(w, P).haul_lost, 13);
}

TEST(Haul, LeaveWithTwentyFiveKeepsTwelve) {
	World w = haul_world(1, json::array());
	set_haul(w, P, 25);
	press(w, P, CMD_LEAVE);
	const std::vector<Event> ev = step1(w);
	const std::vector<Event> ends = of_type(ev, EV_DESCENT_END);
	ASSERT_EQ(ends.size(), 1u);
	EXPECT_EQ(ends[0].detail, DESCENT_LEFT);
	EXPECT_EQ(ends[0].other, P);
	EXPECT_EQ(ends[0].value, 12);
	EXPECT_EQ(ends[0].value2, 13);
	EXPECT_EQ(w.state().descent, DESCENT_LEFT);
	EXPECT_EQ(actor(w, P).haul, 12);
	EXPECT_EQ(actor(w, P).buffer[0].cmd, -1) << "LEAVE is not buffered";
}

TEST(Haul, CommandsAfterTheDescentEndDoNothing) {
	World w = haul_world(1, json::array({grunt_at(0, -4)}));
	place(w, P, 0, 2, 0, -1);
	hold(w, P, 0, -1, 0); // W: running north
	steps(w, 20);
	ASSERT_TRUE(actor(w, P).walking);
	press(w, P, CMD_LEAVE);
	ASSERT_EQ(count(step1(w), EV_DESCENT_END), 1);
	steps(w, 30); // the run eases to a stop
	const Vec3 stopped = actor(w, P).pos;
	const uint64_t tick = w.tick();
	std::vector<Event> ev;
	for (int n = 0; n < 60; ++n) {
		hold(w, P, 1, 0, 0);
		for (int c : {CMD_LIGHT, CMD_DODGE_BACK, CMD_JUMP, CMD_SKILL_SQ, CMD_LEAVE}) {
			press(w, P, c);
		}
		ASSERT_TRUE(w.step());
		std::vector<Event> e = w.drain_events();
		ev.insert(ev.end(), e.begin(), e.end());
	}
	EXPECT_EQ(w.tick(), tick + 60) << "the sim keeps ticking";
	EXPECT_EQ(count(ev, EV_MOVE_START), 0);
	EXPECT_EQ(count(ev, EV_DESCENT_END), 0) << "it ends once";
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	EXPECT_EQ(actor(w, P).pos.x, stopped.x);
	EXPECT_EQ(actor(w, P).pos.z, stopped.z);
	EXPECT_EQ(actor(w, P).buffer[0].cmd, -1);
	EXPECT_EQ(w.state().descent, DESCENT_LEFT);
}

TEST(Haul, TheCourtPaysNothingAndNeverEnds) {
	World w = make_custom_world({probe("probe_100", 100)}, bind("SKILL_SQ", "probe_100"), {"player", "grunt"});
	ASSERT_FALSE(w.data().arena.has_exit);
	face_off(w, 3);
	set_hp(w, 1, 100);
	press(w, P, CMD_SKILL_SQ);
	std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	EXPECT_EQ(count(ev, EV_HAUL), 0);
	EXPECT_EQ(actor(w, 1).damage_from[P], 100);
	press(w, P, CMD_LEAVE);
	ev = steps(w, 400); // past the grunt's respawn (300)
	EXPECT_EQ(count(ev, EV_DESCENT_END), 0);
	EXPECT_EQ(count(ev, EV_RESPAWN, 1), 1);
	EXPECT_EQ(actor(w, 1).damage_from[P], 0) << "a respawn forgets";
	EXPECT_EQ(w.state().descent, DESCENT_RUNNING);
	EXPECT_EQ(actor(w, P).haul, 0);
}

TEST(Haul, ALevelWithoutAnExitIsNoDescent) {
	World w = haul_world(1, json::array({grunt_at(0, -4)}), /*exit=*/false);
	place(w, P, 0, 2);
	set_hp(w, 1, 100);
	press(w, P, CMD_SKILL_SQ);
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(count(ev, EV_KO, 1), 1);
	EXPECT_EQ(count(ev, EV_HAUL), 0);
	press(w, P, CMD_LEAVE);
	EXPECT_EQ(count(step1(w), EV_DESCENT_END), 0);
}

TEST(Haul, RulesKeyByKindNameAndCheckTheirNumbers) {
	// A kind no actor has (yet) loads and pays nothing; the grunt still pays its own.
	const json extra = rules_with(json{{"per_kind", {{"grunt", 7}, {"no_such_kind", 99}}}, {"loss_on_fall", 0.5},
			{"loss_on_leave", 0.25}});
	World w = haul_world(1, json::array({grunt_at(0, -4)}), true, &extra);
	EXPECT_EQ(w.data().rules.haul.for_kind("no_such_kind"), 99);
	place(w, P, 0, 2);
	set_hp(w, 1, 100);
	press(w, P, CMD_SKILL_SQ);
	EXPECT_EQ(paid(step1(w), P), 7);
	set_haul(w, P, 25);
	press(w, P, CMD_LEAVE);
	const Event *end = first(step1(w), EV_DESCENT_END);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->value, 18); // 25 * 0.75 = 18.75, rounded down
	EXPECT_EQ(end->value2, 7);

	// Without a haul block nothing pays and nothing is lost.
	json none = json::parse(authored_rules_text()); // #2216: its one grunt as written
	none.erase("haul");
	World n = haul_world(1, json::array({grunt_at(0, -4)}), true, &none);
	place(n, P, 0, 2);
	set_hp(n, 1, 100);
	press(n, P, CMD_SKILL_SQ);
	EXPECT_EQ(count(step1(n), EV_HAUL), 0);

	World bad;
	std::string err;
	for (const json &h : {json{{"per_kind", {{"grunt", -1}}}, {"loss_on_fall", 0.5}, {"loss_on_leave", 0.5}},
				 json{{"per_kind", {{"grunt", 10}}}, {"loss_on_fall", 1.5}, {"loss_on_leave", 0.5}},
				 json{{"per_kind", {{"grunt", 10}}}, {"loss_on_fall", 0.5}},
				 json{{"per_kind", {{"grunt", 10}}}, {"loss_on_fall", 0.5}, {"loss_on_leave", 0.5}, {"bank", 1}},
				 json{{"per_kind", 10}, {"loss_on_fall", 0.5}, {"loss_on_leave", 0.5}}}) {
		EXPECT_FALSE(bad.load_rules(rules_with(h).dump(), err)) << h.dump();
	}
	json level = haul_level(json::array({json{{"kind", "grunt"}, {"x", 0}, {"z", -4}, {"room", 1}, {"haul_mult", -1}}}));
	EXPECT_FALSE(bad.load_arena(level.dump(), err));
}

TEST(Haul, LeaveCannotBeBoundToAMove) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["player"]["commands"]["LEAVE"] = json{{"moves", json::array({"light_1"})}};
	EXPECT_FALSE(w.load_actors(actors.dump(), err));
	EXPECT_EQ(command_from_name("LEAVE"), CMD_LEAVE);
}

TEST(Haul, TheD1HaulScriptKillsTwoAndClearsWithForty) {
	const Script s = load_script("haul_descent.json");
	std::string err;
	World w;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	ASSERT_TRUE(load_script_level(w, s, repo_dir::poses() + "/..", err)) << err;
	for (const std::string &k : s.spawn) {
		ASSERT_GE(w.spawn(k), 0) << w.last_error();
	}
	ASSERT_EQ(w.spawn_level(), 2) << w.last_error();
	ASSERT_EQ(actor(w, 1).max_hp, 20) << "hp_mult 0.04 of the grunt's 500 (#588; 40 at 1,000)";
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		ASSERT_TRUE(w.step()) << w.last_error();
		std::vector<Event> e = w.drain_events();
		ev.insert(ev.end(), e.begin(), e.end());
	}
	const std::vector<Event> hauls = of_type(ev, EV_HAUL);
	ASSERT_EQ(hauls.size(), 2u);
	EXPECT_EQ(hauls[0].other, 1);
	EXPECT_EQ(hauls[0].value, 10);
	EXPECT_EQ(hauls[1].other, 2);
	EXPECT_EQ(hauls[1].value, 30);
	EXPECT_EQ(hauls[0].tick, 13u) << "the first light_1 kills on its first active frame, 12 (the Rig v2 startup 11, #2039)";
	const std::vector<Event> ends = of_type(ev, EV_DESCENT_END);
	ASSERT_EQ(ends.size(), 1u);
	EXPECT_EQ(ends[0].detail, DESCENT_CLEARED);
	EXPECT_EQ(ends[0].value, 40);
	EXPECT_GE(ends[0].tick, 140u); // 145 at the Rig v2 sandbox's 5.2 m/s run (#2039)
	EXPECT_LE(ends[0].tick, 239u);
	for (const Event &e : ev) {
		if (e.type == EV_MOVE_START && e.actor == P) {
			EXPECT_LT(e.tick, ends[0].tick) << "no move starts after the end";
		}
	}
	EXPECT_EQ(actor(w, P).haul, 40);
	EXPECT_EQ(count(ev, EV_HIT, 1) + count(ev, EV_HIT, 2), 0) << "neither grunt landed a hit";
}
