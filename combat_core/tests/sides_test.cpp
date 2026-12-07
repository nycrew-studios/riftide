// Sides (#586, docs/architecture.md Phase 1 part 3): every actor's team picks
// a row of poses/sides.json through World::relation, read by the hits, the
// hazards, body separation and the brains. The three committed scripts run as
// combat_replay runs them and are checked by event; the rest checks the table,
// its loader, spawn's team and the script format.
#include "script_checks.h"
#include "test_util.h"

#include "combat/data.h"

#include <algorithm>

using namespace combat;
using namespace combat::test;

namespace {

// Hits and evades that name `actor` as attacker or target.
int touching(const std::vector<Event> &ev, int actor) {
	int n = 0;
	for (const Event &e : ev) {
		if ((e.type == EV_HIT || e.type == EV_EVADE || e.type == EV_BLOCKED) && (e.actor == actor || e.other == actor)) {
			++n;
		}
	}
	return n;
}

json sides_json() {
	return json::parse(read_text(poses_path("sides.json")));
}

} // namespace

// The committed table is today's rules, the same as the built-in defaults, so
// a checkout without the file plays the same.
TEST(Sides, TheCommittedTableIsTheDefault) {
	World w = make_real_world();
	const SidesDef defaults;
	ASSERT_TRUE(w.data().sides.loaded);
	for (int r = 0; r < REL_COUNT; ++r) {
		SCOPED_TRACE(r);
		const RelationDef &got = w.data().sides.rows[r];
		EXPECT_EQ(got.hits, defaults.rows[r].hits);
		EXPECT_EQ(got.damage_mult, defaults.rows[r].damage_mult);
		EXPECT_EQ(got.blocks_body, defaults.rows[r].blocks_body);
		EXPECT_EQ(got.brain_targets, defaults.rows[r].brain_targets);
	}
}

TEST(Sides, TwoTeamsPickTheirRow) {
	EXPECT_EQ(SidesDef::relation_of(0, 0), REL_DUNGEON_DUNGEON);
	EXPECT_EQ(SidesDef::relation_of(0, 3), REL_SQUAD_DUNGEON);
	EXPECT_EQ(SidesDef::relation_of(2, 0), REL_SQUAD_DUNGEON);
	EXPECT_EQ(SidesDef::relation_of(4, 4), REL_SAME_SQUAD);
	EXPECT_EQ(SidesDef::relation_of(1, 5), REL_OTHER_SQUAD);
}

// spawn() without a team: player kinds on squad 1, the rest on the Dungeon; with one, that team; out of range, -1.
TEST(Sides, SpawnTakesATeamOrTheKindsDefault) {
	World w = make_real_world({"player", "dummy", "grunt"});
	EXPECT_EQ(actor(w, 0).team, 1);
	EXPECT_EQ(actor(w, 1).team, 0);
	EXPECT_EQ(actor(w, 2).team, 0);
	const int p = w.spawn("player", 4);
	ASSERT_GE(p, 0) << w.last_error();
	EXPECT_EQ(actor(w, p).team, 4);
	const int g = w.spawn("grunt", 2);
	ASSERT_GE(g, 0) << w.last_error();
	EXPECT_EQ(actor(w, g).team, 2);
	EXPECT_EQ(w.spawn("player", kMaxSquad + 1), -1);
	EXPECT_EQ(w.spawn("player", -2), -1);
	EXPECT_EQ(&w.relation(0, p), &w.data().sides.rows[REL_OTHER_SQUAD]);
	EXPECT_EQ(&w.relation(1, 2), &w.data().sides.rows[REL_DUNGEON_DUNGEON]);
	EXPECT_EQ(&w.relation(g, 0), &w.data().sides.rows[REL_OTHER_SQUAD]);
}

// Every row and every field is required, unknown keys and a damage_mult out of [0, 10] are refused, and a refused
// file leaves the table as it was.
TEST(Sides, TheLoaderRefusesAnIncompleteTable) {
	World w = make_real_world();
	std::string err;
	ASSERT_TRUE(w.load_sides(sides_json().dump(), err)) << err;
	json missing_row = sides_json();
	missing_row["relations"].erase("other_squad");
	EXPECT_FALSE(w.load_sides(missing_row.dump(), err));
	json missing_field = sides_json();
	missing_field["relations"]["same_squad"].erase("brain_targets");
	EXPECT_FALSE(w.load_sides(missing_field.dump(), err));
	json unknown = sides_json();
	unknown["relations"]["same_squad"]["friendly"] = true;
	EXPECT_FALSE(w.load_sides(unknown.dump(), err));
	json too_much = sides_json();
	too_much["relations"]["other_squad"]["damage_mult"] = 11.0;
	EXPECT_FALSE(w.load_sides(too_much.dump(), err));
	EXPECT_EQ(w.data().sides.rows[REL_OTHER_SQUAD].damage_mult, Real(1));
	EXPECT_TRUE(w.data().sides.rows[REL_OTHER_SQUAD].hits);
}

// A script's spawn entry is a kind name (its default team) or {"kind", "team"}.
TEST(Sides, ScriptSpawnEntriesMayNameATeam) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"spawn": ["player", {"kind": "player", "team": 3}, {"kind": "grunt"}], "inputs": []})",
			s, err))
			<< err;
	EXPECT_EQ(s.spawn, (std::vector<std::string>{"player", "player", "grunt"}));
	EXPECT_EQ(s.spawn_team, (std::vector<int>{-1, 3, -1}));
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "team": 6}], "inputs": []})", s, err));
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "side": 1}], "inputs": []})", s, err));
	EXPECT_FALSE(parse_script(R"({"spawn": [{"team": 1}], "inputs": []})", s, err));
	EXPECT_FALSE(parse_script(R"({"spawn": [3], "inputs": []})", s, err));
	ASSERT_TRUE(parse_script(R"({"inputs": []})", s, err)) << err;
	EXPECT_EQ(s.spawn_team, (std::vector<int>{-1, -1}));
}

// sides_squad_sweep.json: the spin passes through the squadmate and lands on the other squad's player; the
// squadmates overlap and are never pushed apart.
SCRIPT_CHECK(Sides, TheSpinSparesTheSquadmateAndHitsTheOtherSquad, "sides_squad_sweep.json") {
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	Vec3 mate_at{};
	bool overlapped = false;
	Real mate_drift = 0;
	while (r.step()) {
		const World &wd = r.w;
		if (wd.tick() == 1) { // the spin's first frame, before its root motion carries actor 0 off
			mate_at = actor(wd, 1).pos;
			const Real min_d = kind_of(wd, 0).push_radius + kind_of(wd, 1).push_radius;
			overlapped = dist_xz(wd, 0, 1) < min_d;
		}
		if (wd.tick() > 1) {
			mate_drift = std::max(mate_drift, dist_xz(actor(wd, 1), mate_at.x, mate_at.z));
		}
	}
	ASSERT_EQ(actor(w, 0).team, 1);
	ASSERT_EQ(actor(w, 1).team, 1);
	ASSERT_EQ(actor(w, 2).team, 2);
	EXPECT_TRUE(overlapped) << "the squadmates' pushboxes should overlap";
	EXPECT_LT(mate_drift, Real(1e-3)) << "the squadmate was moved";
	EXPECT_EQ(touching(ev, 1), 0) << "the squadmate is never hit, evades nothing";
	EXPECT_EQ(actor(w, 1).hp, kind_of(w, 1).max_hp);
	EXPECT_EQ(actor(w, 1).stats.hits_taken, 0);
	const int spin = move_id(w, "spinning_attack");
	int hits = 0;
	for (const Event &e : of_type(ev, EV_HIT)) {
		EXPECT_EQ(e.actor, 0);
		EXPECT_EQ(e.other, 2);
		EXPECT_EQ(e.move, spin);
		EXPECT_EQ(e.value, w.data().moves[spin].damage) << "other_squad: damage x1";
		++hits;
	}
	EXPECT_GE(hits, 1) << "the spin should land on the other squad";
	EXPECT_EQ(actor(w, 2).hp, kind_of(w, 2).max_hp - hits * w.data().moves[spin].damage);
}

// sides_third_party.json: the grunt between two squads attacks the nearer player, never the other.
SCRIPT_CHECK(Sides, AGruntBetweenTwoSquadsAttacksTheNearer, "sides_third_party.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	constexpr int A = 0; // squad 1, runs off past the grunt
	constexpr int B = 1; // squad 2, stands
	constexpr int G = 2; // the grunt
	ASSERT_EQ(actor(w, A).team, 1);
	ASSERT_EQ(actor(w, B).team, 2);
	ASSERT_EQ(actor(w, G).team, 0);
	int hits = 0;
	for (const Event &e : of_type(ev, EV_HIT)) {
		EXPECT_EQ(e.actor, G);
		EXPECT_EQ(e.other, B);
		++hits;
	}
	EXPECT_GE(hits, 1) << "the grunt should land on the nearer player";
	EXPECT_EQ(touching(ev, A), 0);
	EXPECT_EQ(actor(w, A).hp, kind_of(w, A).max_hp);
	EXPECT_EQ(actor(w, G).brain_target, B);
	EXPECT_LT(dist_xz(w, G, B), dist_xz(w, G, A));
	// Between them, along the court's length.
	EXPECT_LT(actor(w, A).pos.z, actor(w, G).pos.z);
	EXPECT_LT(actor(w, G).pos.z, actor(w, B).pos.z);
}

// sides_pvp.json: a squad-1 player's light chain lands on a squad-2 player for its moves' damage, with no flinch (player
// stagger 0, 2026-12-01: no hit staggers a player).
SCRIPT_CHECK(Sides, ALightChainLandsOnTheOtherSquad, "sides_pvp.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	ASSERT_EQ(actor(w, 0).team, 1);
	ASSERT_EQ(actor(w, 1).team, 2);
	const std::vector<Event> hits = of_type(ev, EV_HIT);
	ASSERT_GE(hits.size(), 1u) << "the chain should land";
	EXPECT_EQ(hits[0].move, move_id(w, "light_1"));
	EXPECT_EQ(hits[0].reaction, -1);
	int dealt = 0;
	for (const Event &e : hits) {
		EXPECT_EQ(e.actor, 0);
		EXPECT_EQ(e.other, 1);
		EXPECT_EQ(e.value, w.data().moves[e.move].damage) << "other_squad: damage x1";
		dealt += e.value;
	}
	EXPECT_EQ(actor(w, 1).hp, kind_of(w, 1).max_hp - dealt);
	EXPECT_EQ(actor(w, 1).stats.damage_taken, dealt);
}

// The same pvp run with other_squad's damage_mult at 0.5: every hit lands for half its damage, rounded.
TEST(Sides, DamageMultScalesAfterEveryOtherMultiplier) {
	Script s = load_script("sides_pvp.json");
	s.expect_checksum.clear();
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json half = sides_json();
	half["relations"]["other_squad"]["damage_mult"] = 0.5;
	ASSERT_TRUE(w.load_sides(half.dump(), err)) << err;
	ASSERT_TRUE(spawn_script(w, s, err)) << err;
	std::vector<Event> ev;
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		ASSERT_TRUE(w.step());
		for (const Event &e : w.drain_events()) {
			ev.push_back(e);
		}
	}
	const std::vector<Event> hits = of_type(ev, EV_HIT);
	ASSERT_GE(hits.size(), 1u);
	for (const Event &e : hits) {
		EXPECT_EQ(e.value, static_cast<int>(Real(w.data().moves[e.move].damage) * Real(0.5) + Real(0.5)));
	}
}

// same_squad hits false: a squadmate's hazard burst passes over the other players of its squad.
TEST(Sides, AHazardSparesTheSquad) {
	World w = make_world({"player", "player"});
	State st = w.snapshot();
	st.hazards[0].active = 1;
	st.hazards[0].owner = 0;
	st.hazards[0].move = move_id(w, "flame_pillar");
	st.hazards[0].def = 0;
	st.hazards[0].x = actor(w, 1).pos.x;
	st.hazards[0].z = actor(w, 1).pos.z;
	st.hazards[0].fuse_left = 1;
	st.hazards[0].fuse_total = 1;
	w.restore(st);
	ASSERT_FALSE(w.data().moves[move_id(w, "flame_pillar")].hazards.empty());
	std::vector<Event> ev = step1(w);
	ASSERT_EQ(count(ev, EV_HAZARD_BURST), 1);
	EXPECT_EQ(count(ev, EV_HIT), 0) << "same squad";
	// The same burst from a player of another squad lands.
	World v = make_world({"player"});
	ASSERT_GE(v.spawn("player", 2), 0) << v.last_error();
	State sv = v.snapshot();
	sv.hazards[0] = st.hazards[0];
	sv.hazards[0].x = actor(v, 1).pos.x;
	sv.hazards[0].z = actor(v, 1).pos.z;
	v.restore(sv);
	ev = step1(v);
	ASSERT_EQ(count(ev, EV_HIT), 1) << "other squad";
	EXPECT_EQ(first(ev, EV_HIT)->other, 1);
}
