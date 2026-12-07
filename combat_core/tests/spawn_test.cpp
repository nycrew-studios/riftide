// Spawn and despawn during a raid (#589): a freed slot is reused with its generation bumped and nothing that
// pointed at the old actor reaches the new one; world commands spawn level monsters at any tick, a refused one
// changes nothing; a KO'd actor that will not respawn settles into a body and frees its slot.
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

#include <algorithm>

namespace combat::test {
namespace {

// A world spawn of `kind` at (x, z), facing yaw_deg, on the Dungeon's team.
WorldCommand spawn_cmd(const std::string &kind, Real x, Real z, Real yaw_deg = 0) {
	WorldCommand c;
	c.type = WCMD_SPAWN;
	c.spawn.kind = kind;
	c.spawn.x = x;
	c.spawn.z = z;
	c.spawn.yaw_deg = yaw_deg;
	return c;
}

const Event *last(const std::vector<Event> &ev, int type, int actor = -1) {
	const Event *out = nullptr;
	for (const Event &e : ev) {
		if (e.type == type && (actor < 0 || e.actor == actor)) {
			out = &e;
		}
	}
	return out;
}

// The player with a 40-frame probe on SKILL_SE (1 damage, anything within 20 m), and brainless grunts: a world
// spawn stands where it is put.
World probe_world(const std::vector<std::string> &kinds = {"player", "dummy"}) {
	return make_custom_world({probe_move("long", "flinch", 0, 40)}, [](json &a) {
		bind("SKILL_SE", "long")(a);
		a["kinds"]["grunt"].erase("brain"); }, kinds);
}

TEST(Spawn, ASlotReusedHasANewGenerationAndAnOldHitMaskNoLongerBlocksIt) {
	World w = probe_world();
	face_off(w, 1.0f);
	press(w, P, CMD_SKILL_SE);
	std::vector<Event> ev = steps(w, 1);
	ASSERT_EQ(count(ev, EV_HIT, P), 1);
	ASSERT_TRUE(actor(w, P).hit_mask[0].test(D));
	EXPECT_EQ(count(steps(w, 3), EV_HIT, P), 0) << "the running probe hits a target once";

	ASSERT_TRUE(w.despawn(D));
	ev = w.drain_events();
	ASSERT_EQ(count(ev, EV_DESPAWN, D), 1);
	EXPECT_EQ(first(ev, EV_DESPAWN, D)->value, 0) << "the generation that left";
	EXPECT_FALSE(w.valid_actor(D));
	EXPECT_FALSE(w.despawn(D)) << "a free slot cannot despawn";
	for (const ActorMask &m : actor(w, P).hit_mask) {
		EXPECT_FALSE(m.test(D)) << "the despawn dropped the attacker's mark on the slot";
	}
	EXPECT_EQ(w.state().actor_count, 2) << "the high-water mark stays";

	ASSERT_EQ(w.spawn("dummy"), D) << "the lowest free slot";
	EXPECT_EQ(actor(w, D).generation, 1);
	ev = w.drain_events();
	ASSERT_EQ(count(ev, EV_SPAWN, D), 1);
	EXPECT_EQ(first(ev, EV_SPAWN, D)->value, 1);
	EXPECT_EQ(first(ev, EV_SPAWN, D)->value2, 0) << "the dummy's team";
	place(w, D, 0, -1, 0, 1);
	ASSERT_GE(actor(w, P).move, 0) << "the probe still runs";
	EXPECT_EQ(count(steps(w, 1), EV_HIT, P), 1) << "the same swing hits the slot's new actor";
}

TEST(Spawn, AppendOrderIsUnchangedWhileNothingDespawned) {
	World w = make_world({"player", "dummy", "grunt"});
	EXPECT_EQ(w.state().actor_count, 3);
	for (int i = 0; i < 3; ++i) {
		EXPECT_EQ(actor(w, i).generation, 0);
		EXPECT_EQ(actor(w, i).rng, rng_seed(0, i)) << "generation 0 keeps today's seed";
	}
	EXPECT_EQ(w.spawn("dummy"), 3);
}

TEST(Spawn, ABrainWhoseTargetDespawnedPicksAnother) {
	World w = make_world({"player", "player", "grunt"});
	constexpr int G = 2;
	place(w, 0, 0, -1);
	place(w, 1, 0, 4);
	place(w, G, 0, -3, 0, 1);
	steps(w, 1);
	ASSERT_EQ(actor(w, G).brain_target, 0) << "the nearer player";
	ASSERT_TRUE(w.despawn(0));
	EXPECT_EQ(actor(w, G).brain_target, -1) << "dropped at the despawn";
	steps(w, 1);
	EXPECT_EQ(actor(w, G).brain_target, 1);
}

TEST(Spawn, AWorldSpawnsLeashTargetIsDroppedWhenItDespawns) {
	World w = make_world({"player"});
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, spawn_cmd("grunt", 0, 6, 0)));
	steps(w, 1);
	ASSERT_TRUE(w.valid_actor(1));
	EXPECT_EQ(actor(w, 1).wake, WAKE_AWAKE) << "awake at once";
	ASSERT_EQ(actor(w, 1).leash_target, P);
	ASSERT_TRUE(w.despawn(P));
	EXPECT_EQ(actor(w, 1).leash_target, -1);
}

TEST(Spawn, TwoHundredCyclesLeaveActorCountAtItsHighWaterMark) {
	World w = make_world({"player", "dummy"});
	for (int n = 0; n < 200; ++n) {
		ASSERT_TRUE(w.despawn(D));
		if (n % 2 == 0) {
			ASSERT_EQ(w.spawn("dummy"), D);
		} else {
			ASSERT_TRUE(w.push_world_command(w.tick() + 1, spawn_cmd("grunt", 0, -4, 180)));
		}
		steps(w, 1);
		ASSERT_TRUE(w.valid_actor(D)) << "cycle " << n;
		ASSERT_EQ(w.state().actor_count, 2) << "cycle " << n;
	}
	EXPECT_EQ(actor(w, D).generation, 200);
}

namespace {

void spawn_a_refused_spawn_changes_no_checksum() {
	World a = make_world({"player", "dummy"});
	World b = make_world({"player", "dummy"});
	// The court's pillar at (6, -6), an unknown kind, a player kind.
	ASSERT_TRUE(a.push_world_command(a.tick() + 1, spawn_cmd("grunt", 6, -6)));
	ASSERT_TRUE(a.push_world_command(a.tick() + 1, spawn_cmd("no_such_kind", 0, -4)));
	ASSERT_TRUE(a.push_world_command(a.tick() + 2, spawn_cmd("player", 0, -4)));
	const std::vector<Event> ev = steps(a, 3);
	steps(b, 3);
	EXPECT_EQ(a.checksum(), b.checksum());
	EXPECT_EQ(a.state().actor_count, 2);
	const std::vector<Event> refused = of_type(ev, EV_SPAWN_REFUSED);
	ASSERT_EQ(refused.size(), 3u);
	EXPECT_EQ(refused[0].detail, SPAWN_IN_ROCK);
	EXPECT_EQ(refused[0].value, 0) << "the first command of its tick";
	EXPECT_EQ(refused[1].detail, SPAWN_UNKNOWN_KIND);
	EXPECT_EQ(refused[1].value, 1);
	EXPECT_EQ(refused[2].detail, SPAWN_UNKNOWN_KIND) << "a world spawn is a level monster, never a player";
	EXPECT_EQ(count(ev, EV_SPAWN), 0);
}

void spawn_a_spawn_with_every_slot_live_is_refused() {
	World a = make_world({"player"});
	while (a.spawn("dummy") >= 0) {
	}
	ASSERT_EQ(a.state().actor_count, kMaxActors);
	a.drain_events();
	World b = a;
	ASSERT_TRUE(a.push_world_command(a.tick() + 1, spawn_cmd("grunt", 0, 8)));
	const std::vector<Event> ev = steps(a, 1);
	steps(b, 1);
	EXPECT_EQ(a.checksum(), b.checksum());
	ASSERT_EQ(count(ev, EV_SPAWN_REFUSED), 1);
	EXPECT_EQ(first(ev, EV_SPAWN_REFUSED)->detail, SPAWN_NO_SLOT);
}

void spawn_a_spawn_into_a_room_the_level_does_not_have_is_refused() {
	World a = make_world({"player", "dummy"});
	World b = make_world({"player", "dummy"});
	WorldCommand c = spawn_cmd("grunt", 0, -4);
	c.spawn.room = static_cast<int>(a.data().arena.rooms.size());
	ASSERT_TRUE(a.push_world_command(a.tick() + 1, c));
	const std::vector<Event> ev = steps(a, 1);
	steps(b, 1);
	EXPECT_EQ(a.checksum(), b.checksum());
	ASSERT_EQ(count(ev, EV_SPAWN_REFUSED), 1);
	EXPECT_EQ(first(ev, EV_SPAWN_REFUSED)->detail, SPAWN_BAD_ROOM);
}

} // namespace

// A refused spawn (every slot live, a room the level does not have) changes no checksum.
TEST(Spawn, RefusedSpawnsChangeNothing) {
	{
		SCOPED_TRACE("Spawn.ARefusedSpawnChangesNoChecksum");
		spawn_a_refused_spawn_changes_no_checksum();
	}
	{
		SCOPED_TRACE("Spawn.ASpawnWithEverySlotLiveIsRefused");
		spawn_a_spawn_with_every_slot_live_is_refused();
	}
	{
		SCOPED_TRACE("Spawn.ASpawnIntoARoomTheLevelDoesNotHaveIsRefused");
		spawn_a_spawn_into_a_room_the_level_does_not_have_is_refused();
	}
}

TEST(Spawn, WorldCommandsKeepTheInputWindowAndValidate) {
	World w = make_world({"player"});
	EXPECT_FALSE(w.push_world_command(w.tick(), spawn_cmd("grunt", 0, 6))) << "a tick already past";
	EXPECT_FALSE(w.push_world_command(w.tick() + kInputRing, spawn_cmd("grunt", 0, 6)));
	WorldCommand bad = spawn_cmd("grunt", 0, 6);
	bad.spawn.hp_mult = 0;
	EXPECT_FALSE(w.push_world_command(w.tick() + 1, bad));
	bad = spawn_cmd("grunt", 0, 6);
	bad.spawn.flags = 4;
	EXPECT_FALSE(w.push_world_command(w.tick() + 1, bad));
	for (int n = 0; n < kWorldCommandRing; ++n) {
		ASSERT_TRUE(w.push_world_command(w.tick() + 2, spawn_cmd("grunt", Real(n % 8) - 4, Real(n / 8) + 4)));
	}
	EXPECT_FALSE(w.push_world_command(w.tick() + 2, spawn_cmd("grunt", 0, 6))) << "the ring is full";
}

TEST(Spawn, AWorldSpawnTakesItsNumbersAndWakesAtTheNearestPlayer) {
	World w = make_world({"player"});
	WorldCommand c = spawn_cmd("grunt", 2, 5, 90);
	c.spawn.hp_mult = 0.5f;
	c.spawn.damage_mult = 1.25f;
	c.spawn.group = 2;
	c.spawn.flags = LEVEL_NO_LEASH;
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, c));
	WorldCommand squad = spawn_cmd("grunt", -2, 5, 90);
	squad.spawn.team = 3; // a squad: it may target the Dungeon's grunt (squad_dungeon), not the player (other_squad)
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, squad));
	const std::vector<Event> ev = steps(w, 1);
	ASSERT_EQ(count(ev, EV_SPAWN, 1), 1);
	EXPECT_EQ(first(ev, EV_SPAWN, 1)->tick, 1u);
	EXPECT_EQ(first(ev, EV_SPAWN, 1)->value2, 0);
	ASSERT_EQ(count(ev, EV_SPAWN, 2), 1) << "push order: the second command takes the next slot";
	EXPECT_EQ(first(ev, EV_SPAWN, 2)->value2, 3);
	EXPECT_EQ(actor(w, 2).team, 3);
	EXPECT_EQ(actor(w, 2).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, 2).leash_target, 1) << "the nearer player is on another squad: no target";
	const ActorState &g = actor(w, 1);
	const int hp = std::max(1, static_cast<int>(std::floor(Real(kind_of(w, 1).max_hp) * Real(0.5) + Real(0.5))));
	EXPECT_EQ(g.max_hp, hp);
	EXPECT_EQ(g.damage_permille, 1250);
	EXPECT_EQ(g.team, 0);
	EXPECT_EQ(g.level_group, 2);
	EXPECT_EQ(g.level_flags, LEVEL_NO_LEASH);
	EXPECT_EQ(g.level_spawn, -1);
	EXPECT_EQ(g.home_room, w.room_at(2, 5));
	EXPECT_EQ(g.wake, WAKE_AWAKE);
	EXPECT_EQ(g.leash_target, P);
	EXPECT_NEAR(g.home_x, 2.0f, 1e-6f);
	EXPECT_NEAR(g.home_z, 5.0f, 1e-6f);
}

TEST(Spawn, AHiddenWorldSpawnSleeps) {
	// Two rooms: the player starts in room 0, the hidden grunt is put in room 1, where no player is.
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	const json level{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "start"}, {"min", {-8, -10}}, {"max", {8, 30}}},
							  json{{"id", 1}, {"role", "fight"}, {"min", {-8, -30}}, {"max", {8, -10}}},
					  })},
			{"player_start", {{"x", 0}, {"z", 20}, {"yaw_deg", 0}}},
			{"spawns", json::array()},
	};
	ASSERT_TRUE(w.load_arena(level.dump(), err)) << err;
	ASSERT_EQ(w.spawn("player"), 0) << w.last_error();
	WorldCommand c = spawn_cmd("grunt", 0, -20);
	c.spawn.flags = LEVEL_HIDDEN;
	c.spawn.room = 1;
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, c));
	steps(w, 1);
	EXPECT_EQ(actor(w, 1).wake, WAKE_ASLEEP);
	EXPECT_TRUE(w.hidden(1));
}

// The same world spawn with damage_mult 1 and 0.5: the first hit it lands is halved, rounded half up.
TEST(Spawn, DamageMultScalesEveryHitTheSpawnLands) {
	int dealt[2] = {0, 0};
	const Real mults[2] = {1.0f, 0.5f};
	for (int k = 0; k < 2; ++k) {
		World w = make_world({"player"});
		WorldCommand c = spawn_cmd("grunt", 0, 3.5f, 0);
		c.spawn.damage_mult = mults[k];
		ASSERT_TRUE(w.push_world_command(w.tick() + 1, c));
		for (int n = 0; n < 600 && dealt[k] == 0; ++n) {
			for (const Event &e : step1(w)) {
				if (e.type == EV_HIT && e.actor == 1) {
					dealt[k] = e.value;
				}
			}
		}
		ASSERT_GT(dealt[k], 0) << "the grunt never hit";
	}
	EXPECT_EQ(dealt[1], (dealt[0] * 500 + 500) / 1000);
}

// A world spawn with 1 health, KO'd by the probe: a body settle_frames after the KO, the slot free, the body kept.
TEST(Spawn, AKoDWorldSpawnBecomesABodyAndFreesItsSlot) {
	World w = probe_world({"player"});
	WorldCommand c = spawn_cmd("grunt", 0, -1.5f, 180);
	c.spawn.hp_mult = 0.0001f; // 1 health
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, c));
	steps(w, 1);
	ASSERT_TRUE(w.valid_actor(1));
	ASSERT_EQ(actor(w, 1).hp, 1);
	const int settle = w.data().kinds[w.data().find_kind("grunt")].settle_frames;
	ASSERT_EQ(settle, 180) << "poses/actors.json: the grunt's death.settle_frames";
	place(w, P, 0, 0, 0, -1);
	press(w, P, CMD_SKILL_SE);
	std::vector<Event> ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	const uint64_t ko = first(ev, EV_KO, 1)->tick;

	ev = steps(w, settle + 200);
	ASSERT_EQ(count(ev, EV_BODY), 1);
	const Event *body = first(ev, EV_BODY);
	EXPECT_EQ(body->actor, 1);
	EXPECT_EQ(body->value, 0) << "the first body entry";
	EXPECT_GE(body->tick, ko + static_cast<uint64_t>(settle));
	const Event *gone = first(ev, EV_DESPAWN, 1);
	ASSERT_NE(gone, nullptr);
	EXPECT_EQ(gone->tick, body->tick) << "the despawn follows the body";
	EXPECT_GT(gone - body, 0);
	EXPECT_FALSE(w.valid_actor(1));
	EXPECT_EQ(w.state().actor_count, 2);
	ASSERT_EQ(w.state().body_count, 1);
	const BodyState &b = w.state().bodies[0];
	EXPECT_EQ(b.active, 1);
	EXPECT_EQ(b.kind, w.data().find_kind("grunt"));
	EXPECT_EQ(b.team, 0);
	EXPECT_EQ(b.player_slot, -1);
	EXPECT_EQ(b.tick, static_cast<int32_t>(body->tick));
	EXPECT_NEAR(b.x, body->x, 1e-4f);
	EXPECT_NEAR(b.z, body->z, 1e-4f);
	EXPECT_EQ(b.y, 0.0f);

	ASSERT_EQ(w.spawn("dummy"), 1) << "the slot is free";
	steps(w, 600);
	EXPECT_EQ(w.state().body_count, 1) << "bodies stay for the whole raid";
	EXPECT_EQ(w.state().bodies[0].active, 1);
}

TEST(Spawn, ACourtGruntThatRespawnsNeverBecomesABody) {
	World w = make_custom_world({probe_move("big", "flinch", 0)}, [](json &a) {
		bind("SKILL_SE", "big")(a);
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["grunt"]["max_hp"] = 1;
	},
			{"player", "grunt"});
	face_off(w, 1.5f);
	press(w, P, CMD_SKILL_SE);
	const std::vector<Event> ev = steps(w, 400);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	EXPECT_EQ(count(ev, EV_RESPAWN, 1), 1) << "respawn_frames 240 on the court";
	EXPECT_EQ(count(ev, EV_BODY), 0);
	EXPECT_EQ(w.state().body_count, 0);
}

TEST(Spawn, SettleFramesZeroKeepsTheKoDActorInItsSlot) {
	World w = make_custom_world({probe_move("big", "flinch", 0)}, [](json &a) {
		bind("SKILL_SE", "big")(a);
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["grunt"]["death"]["settle_frames"] = 0;
	},
			{"player"});
	WorldCommand c = spawn_cmd("grunt", 0, -1.5f, 180);
	c.spawn.hp_mult = 0.0001f;
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, c));
	steps(w, 1);
	place(w, P, 0, 0, 0, -1);
	press(w, P, CMD_SKILL_SE);
	const std::vector<Event> ev = steps(w, 1000);
	ASSERT_EQ(count(ev, EV_KO, 1), 1);
	EXPECT_EQ(count(ev, EV_BODY), 0);
	EXPECT_TRUE(w.valid_actor(1));
	EXPECT_EQ(actor(w, 1).ko, 1);
}

// Every body entry taken: the oldest monster body is overwritten, never a player's.
TEST(Spawn, AFullBodyListOverwritesTheOldestMonsterBody) {
	World w = probe_world({"player"});
	WorldCommand c = spawn_cmd("grunt", 0, -1.5f, 180);
	c.spawn.hp_mult = 0.0001f;
	ASSERT_TRUE(w.push_world_command(w.tick() + 1, c));
	steps(w, 1);
	State s = w.snapshot();
	for (int b = 0; b < kMaxBodies; ++b) {
		s.bodies[b].active = 1;
		s.bodies[b].player_slot = 0; // a player's
		s.bodies[b].tick = 0;
	}
	s.bodies[7].player_slot = -1;
	s.bodies[7].tick = 1;
	s.bodies[9].player_slot = -1;
	s.bodies[9].tick = 1; // as old as 7: the lower index wins
	s.bodies[11].player_slot = -1;
	s.bodies[11].tick = 2;
	s.body_count = kMaxBodies;
	w.restore(s);
	place(w, P, 0, 0, 0, -1);
	press(w, P, CMD_SKILL_SE);
	const std::vector<Event> ev = steps(w, 500);
	ASSERT_EQ(count(ev, EV_BODY), 1);
	EXPECT_EQ(first(ev, EV_BODY)->value, 7);
	EXPECT_EQ(w.state().body_count, kMaxBodies);
	EXPECT_EQ(w.state().bodies[7].kind, w.data().find_kind("grunt"));
	EXPECT_EQ(w.state().bodies[9].tick, 1) << "untouched";
}

TEST(Spawn, ScriptWorldEntriesParseAndApply) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"spawn": ["player"], "inputs": [],
		"world": [{"tick": 5, "spawn": {"kind": "grunt", "x": 0, "z": 6, "flags": ["no_leash"], "damage_mult": 0.5}},
		          {"tick": 3, "notes": "first", "spawn": {"kind": "grunt", "x": 1, "z": 6, "team": 2, "room": 4}}]})",
			s, err))
			<< err;
	ASSERT_EQ(s.world.size(), 2u);
	EXPECT_EQ(s.world[0].tick, 3u) << "sorted by tick";
	EXPECT_EQ(s.world[0].cmd.spawn.team, 2);
	EXPECT_EQ(s.world[0].cmd.spawn.room, 4);
	EXPECT_EQ(s.world[1].cmd.spawn.flags, LEVEL_NO_LEASH);
	EXPECT_EQ(s.ticks, 5u + 120u) << "the last world tick counts toward the default length";
	EXPECT_FALSE(parse_script(R"({"inputs": [], "world": [{"tick": 3, "spawn": {"kind": "grunt", "x": 0}}]})", s, err));
	EXPECT_FALSE(parse_script(R"({"inputs": [], "world": [{"tick": 3, "spawn": {"kind": "grunt", "x": 0, "z": 0,
		"flags": ["asleep"]}}]})",
			s, err));
	EXPECT_FALSE(parse_script(R"({"inputs": [], "world": [{"tick": 3}]})", s, err));

	ASSERT_TRUE(parse_script(R"({"spawn": ["player"], "inputs": [],
		"world": [{"tick": 2, "spawn": {"kind": "grunt", "x": 0, "z": 6}}]})",
			s, err))
			<< err;
	World w = make_world({});
	ASSERT_TRUE(spawn_script(w, s, err)) << err;
	w.drain_events();
	std::vector<Event> ev;
	while (w.tick() < 3) {
		apply_script_tick(w, s, w.tick() + 1);
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
	}
	ASSERT_EQ(count(ev, EV_SPAWN), 1);
	EXPECT_EQ(first(ev, EV_SPAWN)->tick, 2u);
	EXPECT_EQ(first(ev, EV_SPAWN)->actor, 1);
}

// game/tests/scripts/raid_spawn_pack.json: three grunts behind the player at tick 300, one KO'd, a body 180 ticks
// after its KO, its slot free to the end while the body stays.
SCRIPT_CHECK(Spawn, RaidSpawnPackScript, "raid_spawn_pack.json") {
	const World &w = r.w;
	r.run_to_end();
	const std::vector<Event> &ev = r.ev;
	int spawned = 0;
	for (const Event &e : ev) {
		spawned += (e.type == EV_SPAWN && e.tick == 300) ? 1 : 0;
	}
	ASSERT_EQ(spawned, 3);
	const Event *body = first(ev, EV_BODY);
	ASSERT_NE(body, nullptr) << "no grunt became a body";
	const int g = body->actor;
	const Event *ko = last(ev, EV_KO, g);
	ASSERT_NE(ko, nullptr);
	EXPECT_GE(body->tick, ko->tick + 180);
	EXPECT_FALSE(w.valid_actor(g)) << "its slot stays free to the end";
	EXPECT_EQ(w.state().actor_count, 4);
	ASSERT_GE(w.state().body_count, 1);
	EXPECT_EQ(w.state().bodies[body->value].active, 1);
	EXPECT_GT(count(ev, EV_HIT, 1) + count(ev, EV_HIT, 2) + count(ev, EV_HIT, 3), 0) << "they attack";
}

} // namespace
} // namespace combat::test
