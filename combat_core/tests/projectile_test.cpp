// Projectiles (#593, projectiles.cpp): the test-only bolt (game/tests/moves/test_bolt.json) on the player's
// SPELL_1, flying along the caster's aim (in_yaw, in_pitch) as it is on the spawn tick, ended by rock, the
// ground, a guard or a hit, passing squadmates and dodges.
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

namespace {

using namespace combat;
using namespace combat::test;

std::string bolt_path() {
	return repo_dir::repo() + "/game/tests/moves/test_bolt.json";
}

// The real data at tempo 1 with the bolt on the player's SPELL_1, on `level` (the court when null).
World bolt_world(const std::vector<std::string> &kinds, const json &level = json()) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_moves(read_text(bolt_path()), err)) << err;
	json actors = authored_actors();
	actors["kinds"]["player"]["commands"]["SPELL_1"] = json{{"moves", json::array({"test_bolt"})}};
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	if (!level.is_null()) {
		EXPECT_TRUE(w.load_arena(level.dump(), err)) << err;
	}
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

const ProjectileDef &bolt(const World &w) {
	return move_def(w, "test_bolt").projectiles[0];
}

// Sets an actor's aim for the next tick (no walking).
void aim(World &w, int a, Real yaw, Real pitch) {
	ASSERT_TRUE(w.set_move_input(a, w.tick() + 1, 0, 0, yaw, pitch));
}

// Steps until the bolt is spawned (EV_PROJECTILE); returns every event so far.
std::vector<Event> until_spawn(World &w) {
	std::vector<Event> all;
	for (int i = 0; i < 60 && first(all, EV_PROJECTILE) == nullptr; ++i) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	EXPECT_NE(first(all, EV_PROJECTILE), nullptr) << "the bolt never spawned";
	return all;
}

// Steps until a projectile ends (EV_PROJECTILE_END) or `limit` ticks pass; returns those ticks' events.
std::vector<Event> until_end(World &w, int limit = 200) {
	std::vector<Event> all;
	for (int i = 0; i < limit && first(all, EV_PROJECTILE_END) == nullptr; ++i) {
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	return all;
}

// Ticks after the spawn tick until a level bolt flying from the caster's chest reaches the hurtbox of an actor
// `dist` metres ahead: its path enters the hurtbox widened by the bolt's radius.
int ticks_to_reach(const World &w, int target, Real dist) {
	const ProjectileDef &pd = bolt(w);
	const Real gap = dist - pd.from_forward_m - kind_of(w, target).hurt_radius - pd.radius;
	return static_cast<int>(std::ceil(gap / (pd.speed_mps * kDt)));
}

json wall_level() {
	return json{{"schema", 1}, {"gravity_mps2", 9.81},
			{"walls", json::array({json{{"points", {{-3, -5}, {3, -5}}}, {"closed", false}, {"radius", 0.3}, {"blocks_hits", true}}})},
			{"pillars", json::array()}};
}

} // namespace

namespace {

void projectile_the_test_bolt_loads() {
	World w = bolt_world({"player"});
	const ProjectileDef &pd = bolt(w);
	EXPECT_EQ(pd.frame, 11);
	EXPECT_FLOAT_EQ(pd.speed_mps, 30.0f);
	EXPECT_EQ(pd.reaction, reaction_id(w, "flinch"));
	EXPECT_EQ(pd.hitstop, -1) << "the reaction's";
}

void projectile_the_loader_rejects_a_bad_projectile() {
	json bad = json::parse(read_text(bolt_path()));
	std::string err;
	World w;
	bad["projectiles"][0]["speed_mps"] = 0;
	EXPECT_FALSE(w.load_moves(bad.dump(), err)) << "speed 0";
	bad = json::parse(read_text(bolt_path()));
	bad["projectiles"][0]["frame"] = 40;
	EXPECT_FALSE(w.load_moves(bad.dump(), err)) << "a frame past the move";
	bad = json::parse(read_text(bolt_path()));
	bad["projectiles"][0]["target"] = 1;
	EXPECT_FALSE(w.load_moves(bad.dump(), err)) << "an unknown key: nothing picks a target";
	bad = json::parse(read_text(bolt_path()));
	bad["projectiles"][0].erase("from_height_m");
	EXPECT_FALSE(w.load_moves(bad.dump(), err)) << "no from_height_m";
}

} // namespace

// The test bolt loads; a bad projectile is refused.
TEST(Projectile, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("Projectile.TheTestBoltLoads");
		projectile_the_test_bolt_loads();
	}
	{
		SCOPED_TRACE("Projectile.TheLoaderRejectsABadProjectile");
		projectile_the_loader_rejects_a_bad_projectile();
	}
}

TEST(Projectile, TheAimPitchIsClamped) {
	World w = bolt_world({"player"});
	aim(w, P, 0, 3);
	step1(w);
	EXPECT_FLOAT_EQ(actor(w, P).in_pitch, kMaxPitch);
	aim(w, P, 0, -3);
	step1(w);
	EXPECT_FLOAT_EQ(actor(w, P).in_pitch, -kMaxPitch);
}

TEST(Projectile, ALevelBoltHitsADummyOnThePredictedTick) {
	World w = bolt_world({"player", "dummy"});
	face_off(w, 10);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	const std::vector<Event> spawned = until_spawn(w);
	const Event *sp = first(spawned, EV_PROJECTILE);
	ASSERT_NE(sp, nullptr);
	EXPECT_EQ(sp->actor, P);
	EXPECT_NEAR(sp->x, 0.0f, 1e-5f);
	EXPECT_NEAR(sp->z, -bolt(w).from_forward_m, 1e-5f) << "from the chest, from_forward_m ahead";
	const int slot = sp->value;
	const ProjectileState &pr = w.state().projectiles[slot];
	ASSERT_EQ(pr.active, 1);
	EXPECT_NEAR(pr.pos.y, bolt(w).from_height_m, 1e-5f);
	EXPECT_NEAR(pr.vel.z, -bolt(w).speed_mps, 1e-4f) << "along the aim: yaw 0 looks down -Z";

	const std::vector<Event> ev = until_end(w);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->tick, sp->tick + static_cast<uint64_t>(ticks_to_reach(w, D, 10)));
	EXPECT_EQ(hit->other, D);
	EXPECT_EQ(hit->projectile, slot);
	EXPECT_EQ(hit->value, bolt(w).damage);
	EXPECT_EQ(hit->reaction, reaction_id(w, "flinch"));
	const Event *end = first(ev, EV_PROJECTILE_END);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->tick, hit->tick);
	EXPECT_EQ(end->detail, PROJ_END_ACTOR);
	EXPECT_EQ(end->other, D);
	EXPECT_EQ(w.state().projectiles[slot].active, 0) << "the slot is free again";
	EXPECT_EQ(actor(w, P).freeze, 0) << "the caster is far away: only the target holds the hit-stop";
	EXPECT_GT(actor(w, D).freeze, 0);
	steps(w, 20);
	EXPECT_LT(actor(w, D).pos.z, -10.0f) << "pushed along its flight (-Z)";
	EXPECT_NEAR(actor(w, D).pos.x, 0.0f, 1e-4f);
}

TEST(Projectile, RockBetweenStopsIt) {
	World w = bolt_world({"player", "dummy"}, wall_level());
	face_off(w, 10);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	until_spawn(w);
	const std::vector<Event> ev = until_end(w);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	const Event *end = first(ev, EV_PROJECTILE_END);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, PROJ_END_ROCK);
	EXPECT_EQ(end->other, -1);
	EXPECT_NEAR(end->z, -5.0f + 0.3f + bolt(w).radius, 1e-3f) << "where the path touches the wall's face";
	EXPECT_NEAR(end->x, 0.0f, 1e-5f);
}

TEST(Projectile, ADodgeEvadesItAndADummyBehindTakesIt) {
	World w = bolt_world({"player", "player", "dummy"});
	const int dodger = 1;
	const int dummy = 2;
	set_team(w, dodger, 2); // another squad: the bolt may hit it
	place(w, P, 0, 0, 0, -1);
	place(w, dodger, 0, -6, 0, 1);
	place(w, dummy, 0, -12, 0, 1);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	const std::vector<Event> spawned = until_spawn(w);
	ASSERT_NE(first(spawned, EV_PROJECTILE), nullptr);
	const Event sp = *first(spawned, EV_PROJECTILE);
	// Without the dodge the bolt reaches the dodger on tick sp + n; the dodge (pressed for tick sp + n - 8, along
	// the line toward the caster) is invulnerable on its frames 3 to 15 round it.
	const int n = ticks_to_reach(w, dodger, 6);
	ASSERT_GT(n, 8);
	steps(w, n - 9);
	ASSERT_TRUE(w.set_move_input(dodger, w.tick() + 1, 0, 0, 0)); // yaw 0: DODGE_BACK is +Z, along the line
	press(w, dodger, CMD_DODGE_BACK);
	const std::vector<Event> ev = until_end(w);
	ASSERT_EQ(count(ev, EV_EVADE, dodger), 1) << "one evade, though the dodge steps onto the bolt and it stays inside the capsule for ticks";
	EXPECT_EQ(first(ev, EV_EVADE, dodger)->projectile, sp.value);
	EXPECT_EQ(first(ev, EV_EVADE, dodger)->other, P);
	const Event *hit = first(ev, EV_HIT);
	ASSERT_NE(hit, nullptr) << "it flies on";
	EXPECT_EQ(hit->other, dummy);
	EXPECT_EQ(hit->projectile, sp.value);
	EXPECT_EQ(actor(w, dodger).hp, kind_of(w, dodger).max_hp);
}

TEST(Projectile, AGuardBlocksItForStamina) {
	World w = bolt_world({"player", "player"});
	set_team(w, D, 2);
	face_off(w, 10);
	press(w, D, CMD_GUARD); // raised and held when the bolt comes
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	until_spawn(w);
	const std::vector<Event> ev = until_end(w);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	EXPECT_EQ(count(ev, EV_PARRIED), 0);
	const Event *blocked = first(ev, EV_BLOCKED);
	ASSERT_NE(blocked, nullptr);
	EXPECT_EQ(blocked->actor, D);
	EXPECT_EQ(blocked->other, P);
	const GuardDef &g = move_def(w, "block").guard;
	const Real cost = Real(bolt(w).damage) * g.stamina_per_damage;
	EXPECT_EQ(blocked->value, static_cast<int>(std::ceil(cost)));
	EXPECT_NEAR(actor(w, D).stamina, kind_of(w, D).stamina_max - cost, 1e-3f);
	EXPECT_EQ(actor(w, D).hp, kind_of(w, D).max_hp);
	EXPECT_EQ(actor(w, P).freeze, 0) << "the caster is far away: it does not hold the block's hit-stop";
	const Event *end = first(ev, EV_PROJECTILE_END);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->tick, blocked->tick);
	EXPECT_EQ(end->detail, PROJ_END_ACTOR);
	EXPECT_EQ(end->other, D);
}

TEST(Projectile, ASquadmateInTheLineIsPassedThrough) {
	World w = bolt_world({"player", "player", "dummy"});
	const int mate = 1; // two players spawned without a team are one squad (#586)
	const int dummy = 2;
	place(w, P, 0, 0, 0, -1);
	place(w, mate, 0, -5, 0, 1);
	place(w, dummy, 0, -10, 0, 1);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	until_spawn(w);
	const std::vector<Event> ev = until_end(w);
	EXPECT_EQ(count(ev, EV_EVADE), 0) << "no evade either: the sides let it pass";
	ASSERT_EQ(count(ev, EV_HIT), 1);
	EXPECT_EQ(first(ev, EV_HIT)->other, dummy);
	EXPECT_EQ(actor(w, mate).hp, kind_of(w, mate).max_hp);
}

TEST(Projectile, ABoltAimedDownEndsOnTheGroundAtThePredictedDistance) {
	World w = bolt_world({"player"});
	place(w, P, 0, 0, 0, -1);
	const Real pitch = Real(-0.3);
	aim(w, P, 0, pitch);
	press(w, P, CMD_SPELL_1);
	until_spawn(w);
	const std::vector<Event> ev = until_end(w);
	const Event *end = first(ev, EV_PROJECTILE_END);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, PROJ_END_GROUND);
	// The ball touches the ground when its centre is `radius` up: (from_height_m - radius) / tan(0.3) ahead of
	// where it started.
	const ProjectileDef &pd = bolt(w);
	const Real ahead = pd.from_forward_m + (pd.from_height_m - pd.radius) / std::tan(-pitch);
	EXPECT_NEAR(end->z, -ahead, 2e-3f);
	EXPECT_NEAR(end->x, 0.0f, 1e-5f);
}

TEST(Projectile, TheAimIsReadOnTheSpawnFrame) {
	World w = bolt_world({"player", "dummy"});
	face_off(w, 10); // the dummy straight ahead along yaw 0
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	steps(w, 4); // in the cast's startup
	const Real yaw = kPi / Real(2); // yaw pi/2 looks down -X
	aim(w, P, yaw, 0);
	const std::vector<Event> spawned = until_spawn(w);
	const Event *sp = first(spawned, EV_PROJECTILE);
	ASSERT_NE(sp, nullptr);
	EXPECT_NEAR(sp->x, -bolt(w).from_forward_m, 1e-4f);
	EXPECT_NEAR(sp->z, 0.0f, 1e-4f);
	const ProjectileState &pr = w.state().projectiles[sp->value];
	EXPECT_NEAR(pr.vel.x, -bolt(w).speed_mps, 1e-3f) << "the yaw on the spawn tick, not on the press";
	EXPECT_NEAR(pr.vel.z, 0.0f, 1e-3f);
	const std::vector<Event> ev = until_end(w);
	EXPECT_EQ(count(ev, EV_HIT), 0) << "the dummy ahead along the old aim is missed";
	ASSERT_NE(first(ev, EV_PROJECTILE_END), nullptr);
	EXPECT_EQ(first(ev, EV_PROJECTILE_END)->detail, PROJ_END_EXPIRED);
}

SCRIPT_CHECK(Projectile, TheReplayScriptHitsEndsOnTheGroundAndExpires, "projectile_bolt.json") {
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	EXPECT_EQ(count(ev, EV_PROJECTILE), 3);
	const std::vector<Event> ends = of_type(ev, EV_PROJECTILE_END);
	ASSERT_EQ(ends.size(), 3u);
	EXPECT_EQ(ends[0].detail, PROJ_END_ACTOR);
	EXPECT_EQ(ends[0].other, 1);
	EXPECT_EQ(ends[1].detail, PROJ_END_GROUND);
	EXPECT_EQ(ends[2].detail, PROJ_END_EXPIRED);
	ASSERT_EQ(count(ev, EV_HIT), 1);
	EXPECT_EQ(first(ev, EV_HIT)->value, 80);
}
