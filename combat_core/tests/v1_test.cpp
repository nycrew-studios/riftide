// v1 (docs/v1/design.md): hazards (delayed ground hits: the Lamplighter's flare, falling marrow; live in the wizard's
// and archer's moves) and heal moves (the tonic). The parked v1 bosses' phases and kiting are covered by their
// committed scripts' checksums (v1_bellwarden.json, v1_lamplighter.json; Replay/CommittedScripts). The gear and the
// skill locks are the spawn's loadout since #591 (loadout_test.cpp).
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int M = D; // the monster, spawned second

// A test hazard move: on frame `frame` one hazard on its owner (no brain: no target), `radius`, fuse 10.
json hazard_move(int frame = 2, Real radius = 1.0f) {
	json m = probe_move("hazard_probe", "flinch", 3, 1);
	m["phases"] = {{"startup", 1}, {"active", 1}, {"recovery", 8}};
	m["hitboxes"] = json::array();
	m["damage"] = 0;
	m["reaction"] = nullptr;
	m["hitstop"] = nullptr;
	m["hazards"] = json::array({json{{"frame", frame}, {"count", 1}, {"radius", radius}, {"fuse_frames", 10}, {"damage", 50},
			{"reaction", "flinch"}, {"hitstop", nullptr}}});
	return m;
}

// Player 0, a brainless grunt 1 bound to the hazard probe on LIGHT, a second brainless grunt 2.
// The player with `tonics` on its belt (#591) and the dummy.
World tonic_world(int tonics) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	Loadout l;
	l.belt[0] = tonics;
	EXPECT_EQ(w.spawn("player", -1, l), P) << w.last_error();
	EXPECT_EQ(w.spawn("dummy"), D) << w.last_error();
	w.drain_events();
	return w;
}

World hazard_world(Real radius = 1.0f) {
	return make_custom_world({hazard_move(2, radius)}, [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["grunt"]["commands"]["LIGHT"] = json{{"moves", json::array({"hazard_probe"})}}; },
			{"player", "grunt", "grunt"});
}

} // namespace

// --- Hazards ------------------------------------------------------------

TEST(V1Hazards, BurstsAfterItsFuseOnPlayersInReachOnly) {
	World w = hazard_world();
	place(w, M, 0, 0, 0, 1);
	place(w, 2, 0.8f, 0.0f); // a monster inside the circle: never hit (#239)
	const Real reach = Real(1.0) + kind_of(w, P).hurt_radius;
	place(w, P, 0, -(reach - Real(0.02))); // just inside
	press(w, M, CMD_LIGHT);
	std::vector<Event> ev = steps(w, 2); // move frame 1, then frame 2: the spawn
	const Event *spawn = first(ev, EV_HAZARD, M);
	ASSERT_NE(spawn, nullptr);
	EXPECT_EQ(spawn->value, 10);
	EXPECT_NEAR(spawn->x, 0.0f, 1e-4);
	const uint64_t t0 = spawn->tick;
	EXPECT_EQ(w.state().hazards[spawn->value2].active, 1);
	ev = steps(w, 9);
	EXPECT_EQ(count(ev, EV_HAZARD_BURST), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
	ev = step1(w);
	const Event *burst = first(ev, EV_HAZARD_BURST, M);
	ASSERT_NE(burst, nullptr);
	EXPECT_EQ(burst->tick, t0 + 10);
	EXPECT_EQ(burst->value, 1);
	const Event *hit = first(ev, EV_HIT, M);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->other, P);
	EXPECT_EQ(hit->hazard, burst->value2);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp - 50);
	EXPECT_EQ(actor(w, 2).hp, actor(w, 2).max_hp);
	EXPECT_EQ(actor(w, P).reaction, -1) << "the burst's flinch: none on a player (player stagger 0, 2026-12-01)";
	for (const HazardState &hz : w.state().hazards) {
		EXPECT_EQ(hz.active, 0);
	}
}

TEST(V1Hazards, JustOutsideTheCircleIsSafe) {
	World w = hazard_world();
	place(w, M, 0, 0, 0, 1);
	place(w, 2, 5.0f, 5.0f);
	const Real reach = Real(1.0) + kind_of(w, P).hurt_radius;
	place(w, P, 0, -(reach + Real(0.02)));
	press(w, M, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, 14);
	ASSERT_EQ(count(ev, EV_HAZARD_BURST), 1);
	EXPECT_EQ(first(ev, EV_HAZARD_BURST)->value, 0);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
}

TEST(V1Hazards, IFramesEvadeTheBurst) {
	World w = hazard_world(6.0f); // wide enough that the dodge stays inside it
	place(w, M, 0, 0, 0, 1);
	place(w, 2, 9.0f, 9.0f);
	place(w, P, 0, -0.5f);
	const MoveDef &dodge = move_def(w, "dodge");
	ASSERT_FALSE(dodge.invulnerable.empty());
	press(w, M, CMD_LIGHT);
	// The hazard spawns on tick 2 and bursts on tick 12: the dodge starts so that tick is its first i-frame.
	const int start = 12 - dodge.invulnerable.first + 1;
	steps(w, start - 1);
	press(w, P, CMD_DODGE_LEFT);
	std::vector<Event> ev;
	for (int t = start; t <= 13; ++t) {
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	ASSERT_EQ(count(ev, EV_HAZARD_BURST), 1);
	const Event *evade = first(ev, EV_EVADE, P);
	ASSERT_NE(evade, nullptr) << "the burst landed outside the dodge's i-frames";
	EXPECT_EQ(evade->hazard, first(ev, EV_HAZARD_BURST)->value2);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp);
}

TEST(V1Hazards, TheOwnersKoAndANewLevelClearThem) {
	World w = hazard_world();
	place(w, M, 0, 0, 0, 1);
	place(w, P, 5, 5);
	press(w, M, CMD_LIGHT);
	steps(w, 3);
	int live = 0;
	for (const HazardState &hz : w.state().hazards) {
		live += hz.active;
	}
	ASSERT_EQ(live, 1);
	std::string err;
	ASSERT_TRUE(w.load_arena(read_text(poses_path("arena.json")), err)) << err;
	for (const HazardState &hz : w.state().hazards) {
		EXPECT_EQ(hz.active, 0);
	}
}

TEST(V1Hazards, TheFlareLandsUnderTheLamplightersTarget) {
	World w = make_world({"player", "lamplighter"});
	face_off(w, 8.0f);
	std::vector<Event> ev;
	for (int t = 0; t < 400 && count(ev, EV_HAZARD) == 0; ++t) {
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	const Event *spawn = first(ev, EV_HAZARD, M);
	ASSERT_NE(spawn, nullptr) << "no flare in 400 ticks";
	EXPECT_EQ(spawn->move, move_id(w, "flare_cast"));
	EXPECT_NEAR(spawn->x, actor(w, P).pos.x, 1e-4);
	EXPECT_NEAR(spawn->z, actor(w, P).pos.z, 1e-4);
	EXPECT_EQ(spawn->value, 48);
	EXPECT_EQ(spawn->detail, 1600);
	ev = steps(w, 48);
	const Event *hit = first(ev, EV_HIT, M);
	ASSERT_NE(hit, nullptr) << "a player standing still takes the flare";
	EXPECT_EQ(hit->value, 60);
}

TEST(V1Hazards, FallingMarrowDropsThreeRoundTheTarget) {
	World w = make_world({"player", "bellwarden"});
	face_off(w, 6.0f);
	set_hp(w, M, 2000);
	std::vector<Event> ev;
	for (int t = 0; t < 3000 && count(ev, EV_HAZARD) < 3; ++t) {
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	const std::vector<Event> spawns = of_type(ev, EV_HAZARD);
	ASSERT_GE(spawns.size(), 3u) << "no falling marrow in 3000 ticks";
	for (size_t k = 0; k < 3; ++k) {
		EXPECT_EQ(spawns[k].tick, spawns[0].tick);
		EXPECT_EQ(spawns[k].value, 60);
		EXPECT_EQ(spawns[k].detail, 1600);
		const Real dx = spawns[k].x - actor(w, P).pos.x;
		const Real dz = spawns[k].z - actor(w, P).pos.z;
		EXPECT_LE(std::sqrt(dx * dx + dz * dz), Real(2.4) + Real(0.5)); // the player may have been pushed since
	}
}

// --- Heal ---------------------------------------------------------------

// SPEC-0002: frame 30 commits a regen; the HP arrives over heal.ticks.
TEST(V1Heal, TheTonicHealsOnFrame30UpToMaxHp) {
	World w = tonic_world(2);
	face_off(w, 6.0f);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	std::vector<Event> ev = steps(w, 29);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).move, move_id(w, "drink_tonic"));
	ev = step1(w);
	const Event *h = first(ev, EV_HEAL, P);
	ASSERT_NE(h, nullptr);
	EXPECT_EQ(h->value, 0);
	EXPECT_EQ(h->value2, 300);
	EXPECT_EQ(actor(w, P).hp, 500);
	const int ticks = move_def(w, "drink_tonic").heal.ticks;
	steps(w, ticks);
	EXPECT_EQ(actor(w, P).hp, 800);
	set_hp(w, P, 900);
	press(w, P, CMD_TONIC);
	ev = steps(w, 30);
	ASSERT_NE(first(ev, EV_HEAL, P), nullptr);
	steps(w, ticks);
	EXPECT_EQ(actor(w, P).hp, 1000) << "the regen stops at max hp";
}

TEST(V1Heal, AReactionBeforeFrame30CancelsTheHeal) {
	World w = tonic_world(1);
	face_off(w, 6.0f);
	set_hp(w, P, 500);
	press(w, P, CMD_TONIC);
	steps(w, 20);
	force(w, P, "flinch");
	const std::vector<Event> ev = steps(w, 60);
	EXPECT_EQ(count(ev, EV_HEAL), 0);
	EXPECT_EQ(actor(w, P).hp, 500);
}
