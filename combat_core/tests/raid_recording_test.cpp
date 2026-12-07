// A raid replays from its recording (#674): the script's seed, a spawn at a spot, a quit as a world command,
// clear_pending, and a fresh world restored mid-raid that continues exactly as the world it was copied from.
#include "repo_dir.h"
#include "test_util.h"

namespace combat::test {
namespace {

// The script's text, with the "inputs" every script must list (empty when it has none).
std::string text(json script) {
	if (!script.contains("inputs")) {
		script["inputs"] = json::array();
	}
	return script.dump();
}

Script parse(const json &script) {
	Script s;
	std::string err;
	EXPECT_TRUE(parse_script(text(script), s, err)) << err;
	return s;
}

bool refused(const json &script, const std::string &needle) {
	Script s;
	std::string err;
	const bool ok = parse_script(text(script), s, err);
	EXPECT_NE(err.find(needle), std::string::npos) << err;
	return !ok;
}

// The poses and the script's level loaded, as combat_replay loads them.
World script_world(const Script &s) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(load_script_level(w, s, repo_dir::repo(), err)) << err;
	return w;
}

// The script run to its end; every event it gave.
std::vector<Event> run(World &w, const Script &s) {
	std::string err;
	EXPECT_TRUE(spawn_script(w, s, err)) << err;
	std::vector<Event> ev = w.drain_events();
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		EXPECT_TRUE(w.step()) << w.last_error();
		for (const Event &e : w.drain_events()) {
			ev.push_back(e);
		}
	}
	return ev;
}

// One chest's item defs, slot by slot.
std::vector<int> chest_defs(const World &w, int chest) {
	std::vector<int> out;
	for (const ItemRef &r : w.raid_state().chests[chest].items) {
		out.push_back(r.def);
	}
	return out;
}

const json kLootLevel = "game/tests/levels/raid_loot.json";

} // namespace

TEST(RaidRecording, ParsesSeedAtAndDespawn) {
	const Script s = parse(json{{"seed", 7}, {"spawn", json::array({json{{"kind", "player"}, {"at", {2, 3, 90}}}, "dummy"})},
			{"world", json::array({json{{"tick", 300}, {"despawn", 1}}})}});
	EXPECT_EQ(s.seed, 7u);
	ASSERT_EQ(s.spawn_at.size(), 2u);
	ASSERT_TRUE(s.spawn_at[0].has_value());
	EXPECT_EQ(s.spawn_at[0]->x, Real(2));
	EXPECT_EQ(s.spawn_at[0]->z, Real(3));
	EXPECT_EQ(s.spawn_at[0]->yaw_deg, Real(90));
	EXPECT_FALSE(s.spawn_at[1].has_value());
	ASSERT_EQ(s.world.size(), 1u);
	EXPECT_EQ(s.world[0].cmd.type, WCMD_DESPAWN);
	EXPECT_EQ(s.world[0].cmd.actor, 1);
	EXPECT_EQ(s.ticks, 420u) << "the world list counts toward the default length";
	EXPECT_EQ(parse(json{{"inputs", json::array()}}).seed, 0u);
	EXPECT_EQ(parse(json{{"inputs", json::array()}}).spawn_at.size(), 2u) << "the default spawn list";

	EXPECT_TRUE(refused(json{{"seed", -1}}, "seed must be"));
	EXPECT_TRUE(refused(json{{"seed", 4294967296ULL}}, "seed must be"));
	EXPECT_TRUE(refused(json{{"seed", 1.5}}, "seed must be"));
	for (const json &at : {json{1, 2}, json{1, 2, 3, 4}, json{1, "2", 3}, json(5)}) {
		EXPECT_TRUE(refused(json{{"spawn", json::array({json{{"kind", "player"}, {"at", at}}})}}, "[x, z, yaw_deg]"))
				<< at;
	}
	for (const json &a : {json(-1), json(kMaxActors), json("0"), json(1.5)}) {
		EXPECT_TRUE(refused(json{{"world", json::array({json{{"tick", 1}, {"despawn", a}}})}}, "\"despawn\" must be"))
				<< a;
	}
	EXPECT_TRUE(refused(json{{"world", json::array({json{{"tick", 1}}})}}, "one of"));
	EXPECT_TRUE(refused(
			json{{"world", json::array({json{{"tick", 1}, {"despawn", 0}, {"spawn", {{"kind", "grunt"}, {"x", 0}, {"z", 0}}}}})}},
			"one of"));
}

TEST(RaidRecording, TheSeedFillsTheChests) {
	const auto chests = [](uint32_t seed) {
		const Script s = parse(json{{"seed", seed}, {"spawn", {"player"}}, {"level", kLootLevel}, {"ticks", 2}});
		World w = script_world(s);
		run(w, s);
		return std::vector<std::vector<int>>{chest_defs(w, 0), chest_defs(w, 1)};
	};
	const std::vector<std::vector<int>> zero = chests(0);
	const std::vector<std::vector<int>> seven = chests(7);
	EXPECT_EQ(seven, chests(7)) << "the same seed fills them the same";
	EXPECT_EQ(zero[0], seven[0]) << "chest 0 is all_items, one of each in file order: no roll";
	EXPECT_NE(zero[1], seven[1]) << "chest 1 rolls chest_common";
	EXPECT_NE(seven[1][0], -1) << "chest 1 rolled something";
	// The seed is set before any spawn: the actor's stream follows it too.
	const Script s = parse(json{{"seed", 7}, {"spawn", {"player"}}, {"ticks", 0}});
	World a = script_world(s);
	std::string err;
	ASSERT_TRUE(spawn_script(a, s, err)) << err;
	World b = make_real_world({"player"});
	EXPECT_NE(actor(a, 0).rng, actor(b, 0).rng);
	b.set_seed(7);
	EXPECT_EQ(actor(a, 0).rng, actor(b, 0).rng);
}

TEST(RaidRecording, PlayersSpawnAtTheirSpots) {
	const Script s = parse(json{{"spawn", json::array({json{{"kind", "player"}, {"at", {2, 3, 90}}}, json{{"kind", "player"}, {"at", {-4, 1, 0}}}})},
			{"level", kLootLevel}, {"ticks", 1}});
	World w = script_world(s);
	run(w, s);
	ASSERT_EQ(w.tick(), 1u);
	EXPECT_NEAR(actor(w, 0).pos.x, 2, 1e-4);
	EXPECT_NEAR(actor(w, 0).pos.z, 3, 1e-4);
	EXPECT_NEAR(actor(w, 0).face_x, -1, 1e-4) << "yaw 90 faces -X";
	EXPECT_NEAR(actor(w, 0).face_z, 0, 1e-4);
	EXPECT_NEAR(actor(w, 1).pos.x, -4, 1e-4);
	EXPECT_NEAR(actor(w, 1).pos.z, 1, 1e-4);
	EXPECT_NEAR(actor(w, 1).face_z, -1, 1e-4) << "yaw 0 faces -Z";
	EXPECT_EQ(actor(w, 0).player_slot, 0);
	EXPECT_EQ(actor(w, 1).player_slot, 1);

	// Inside rock (the court's pillar at (6, -6)) or not finite: refused, as a world spawn is.
	World c = make_real_world({});
	EXPECT_LT(c.spawn("player", -1, Loadout{}, SpawnSpot{6, -6, 0}), 0);
	EXPECT_NE(c.last_error().find("rock"), std::string::npos) << c.last_error();
	EXPECT_LT(c.spawn("player", -1, Loadout{}, SpawnSpot{std::nan(""), 0, 0}), 0);
	EXPECT_EQ(c.state().actor_count, 0);
	const Script rock = parse(json{{"spawn", json::array({json{{"kind", "player"}, {"at", {6, -6, 0}}}})}, {"ticks", 1}});
	World r = make_real_world({});
	std::string err;
	EXPECT_FALSE(spawn_script(r, rock, err));
	EXPECT_NE(err.find("rock"), std::string::npos) << err;
}

TEST(RaidRecording, AQuitIsADespawnCommandAndADeath) {
	const json script = {{"spawn", json::array({json{{"kind", "player"}, {"loadout", {{"items", {{"worn", {{"weapon", "arming_sword"}}}, {"bag", {"healing_potion"}}}}}}}})},
			{"level", kLootLevel}, {"ticks", 360}, {"world", json::array({json{{"tick", 300}, {"despawn", 0}}})}};
	const Script s = parse(script);
	World a = script_world(s);
	const std::vector<Event> ev = run(a, s);
	const Event *ko = first(ev, EV_KO, 0);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->tick, 300u);
	EXPECT_EQ(ko->other, -1) << "no attacker";
	const Event *body = first(ev, EV_BODY, 0);
	ASSERT_NE(body, nullptr);
	EXPECT_EQ(body->tick, 300u);
	const RaidPlayerState &p = a.raid_state().players[0];
	EXPECT_EQ(p.outcome, RAID_DIED);
	EXPECT_EQ(p.outcome_tick, 300);
	EXPECT_EQ(p.held[WORN_WEAPON].def, a.raid_data().items.find("arming_sword"));
	EXPECT_EQ(p.held[kWornSlots].def, a.raid_data().items.find("healing_potion"));
	EXPECT_FALSE(a.valid_actor(0)) << "its slot is freed: it lies as a body";
	EXPECT_EQ(a.state().body_count, 1);

	World b = script_world(s);
	run(b, s);
	EXPECT_EQ(a.checksum(), b.checksum());
	EXPECT_EQ(a.raid_checksum(), b.raid_checksum());
}

TEST(RaidRecording, ADespawnCommandOutsideARaidFreesTheSlotAndSkipsAnEmptyOne) {
	World a = make_real_world({"player", "dummy"});
	World b = make_real_world({"player", "dummy"});
	WorldCommand gone;
	gone.type = WCMD_DESPAWN;
	gone.actor = D;
	ASSERT_TRUE(a.push_world_command(5, gone));
	const std::vector<Event> ev = steps(a, 6);
	const Event *despawn = first(ev, EV_DESPAWN, D);
	ASSERT_NE(despawn, nullptr);
	EXPECT_EQ(despawn->tick, 5u);
	EXPECT_FALSE(a.valid_actor(D));
	EXPECT_EQ(count(ev, EV_BODY), 0) << "a dummy outside a raid leaves no body";

	WorldCommand empty = gone;
	empty.actor = 40; // never spawned
	ASSERT_TRUE(b.push_world_command(3, empty));
	const std::vector<Event> none = steps(b, 6);
	EXPECT_EQ(count(none, EV_DESPAWN), 0);
	World c = make_real_world({"player", "dummy"});
	steps(c, 6);
	EXPECT_EQ(b.checksum(), c.checksum()) << "a despawn of a slot not live changes nothing";

	for (const int bad : {-1, kMaxActors}) {
		WorldCommand out = gone;
		out.actor = bad;
		EXPECT_FALSE(b.push_world_command(b.tick() + 1, out)) << bad;
	}

	// After a descent's end (#198) a spawn is dropped, but a despawn still applies: an actor can always leave.
	World d = make_real_world({"player", "dummy"});
	State ended = d.snapshot();
	ended.descent = DESCENT_LEFT;
	d.restore(ended);
	WorldCommand spawn;
	spawn.spawn.kind = "grunt";
	spawn.spawn.z = -4;
	ASSERT_TRUE(d.push_world_command(1, spawn));
	ASSERT_TRUE(d.push_world_command(1, gone));
	const std::vector<Event> after = steps(d, 1);
	EXPECT_EQ(count(after, EV_SPAWN), 0);
	EXPECT_EQ(count(after, EV_DESPAWN, D), 1);
}

TEST(RaidRecording, ClearPendingDropsEveryQueuedInput) {
	World a = make_real_world({"player", "dummy"});
	World b = make_real_world({"player", "dummy"});
	ASSERT_TRUE(a.set_move_input(P, 1, 0, -1, 0));
	ASSERT_TRUE(a.push_command(P, 2, CMD_LIGHT));
	ASSERT_TRUE(a.push_forced_reaction(D, 3, reaction_id(a, "stagger")));
	ASSERT_TRUE(a.set_belt(P, 2, 0, 3));
	WorldCommand spawn;
	spawn.spawn.kind = "grunt";
	spawn.spawn.z = -4;
	ASSERT_TRUE(a.push_world_command(4, spawn));
	a.clear_pending();
	steps(a, 30);
	steps(b, 30);
	EXPECT_EQ(a.checksum(), b.checksum());
	EXPECT_EQ(a.state().actor_count, 2);

	// A raid action too: the take queued beside chest 0 never happens.
	const Script s = parse(json{{"spawn", {"player"}}, {"level", kLootLevel}, {"ticks", 1}});
	World r = script_world(s);
	run(r, s);
	search_all(r, 0, PLACE_CHEST, 0); // #1010: the chest's slots revealed first
	RaidAction take;
	take.op = RAID_TAKE;
	take.place = PLACE_CHEST;
	take.index = 0;
	ASSERT_TRUE(r.push_raid_action(r.tick() + 1, 0, take));
	World kept = r;
	r.clear_pending();
	EXPECT_EQ(count(steps(r, 2), EV_ITEM), 0);
	EXPECT_EQ(count(steps(kept, 2), EV_ITEM), 1) << "the same take, not cleared, happens";
}

// The raid server's snapshot is enough to continue from: world B, loaded fresh from the same texts and level,
// restored from world A at tick 600, steps the same 600 ticks A does and ends identical. Before the restore B
// queued inputs of its own for ticks past 600 (a client that ran ahead); clear_pending drops them, and world C,
// which keeps them, ends elsewhere.
TEST(RaidRecording, AFreshWorldRestoredMidRaidContinuesIdentically) {
	const std::string level = "game/tests/levels/raid_death.json";
	json inputs = json::array({json{{"tick", 40}, {"actor", 0}, {"move", {0, -1}}, {"yaw", 0.0}},
			json{{"tick", 170}, {"actor", 0}, {"move", {0, 0}}}});
	for (int t = 180; t < 1200; t += 13) {
		inputs.push_back(json{{"tick", t}, {"actor", 0}, {"commands", {t % 3 == 0 ? "SKILL_E" : "LIGHT"}}});
	}
	const Script s = parse(json{{"seed", 3}, {"spawn", json::array({json{{"kind", "player"}, {"at", {0.5, 6, 0}}}})},
			{"level", level}, {"ticks", 1200}, {"inputs", inputs},
			{"world", json::array({json{{"tick", 120}, {"spawn", {{"kind", "grunt"}, {"x", 0}, {"z", -1}, {"yaw_deg", 180}}}}, json{{"tick", 700}, {"spawn", {{"kind", "grunt"}, {"x", -3}, {"z", -8}, {"yaw_deg", 180}}}}})},
			{"raid", json::array({json{{"tick", 2}, {"actor", 0}, {"op", "open"}, {"from", "chest:0"}}, json{{"tick", 10}, {"actor", 0}, {"op", "take"}, {"from", "chest:0"}}, json{{"tick", 38}, {"actor", 0}, {"op", "take"}, {"from", "chest:0"}}})}});
	World a = script_world(s);
	std::string err;
	ASSERT_TRUE(spawn_script(a, s, err)) << err;
	State at_595;
	RaidState raid_595;
	SearchState search_595; // #1010: the search state is restored beside the raid's
	std::vector<Event> ev;
	while (a.tick() < 600) {
		apply_script_tick(a, s, a.tick() + 1);
		ASSERT_TRUE(a.step()) << a.last_error();
		for (const Event &e : a.drain_events()) {
			ev.push_back(e);
		}
		if (a.tick() == 595) {
			at_595 = a.snapshot();
			raid_595 = a.raid_snapshot();
			search_595 = a.search_snapshot();
		}
	}
	// The first 600 ticks hold a world spawn, a chest take and a fight.
	EXPECT_EQ(count(ev, EV_SPAWN), 2 + 3) << "the player, the level's three grunts, the world spawn";
	EXPECT_EQ(count(ev, EV_ITEM, 0), 1) << "one take from the chest (#1010: the first, on 10, is unrevealed)";
	EXPECT_EQ(count(ev, EV_ITEM_REFUSED, 0), 1);
	EXPECT_GT(count(ev, EV_HIT), 0);
	const State at_600 = a.snapshot();
	const RaidState raid_600 = a.raid_snapshot();
	const SearchState search_600 = a.search_snapshot();

	PoseTexts texts;
	ASSERT_TRUE(read_pose_dir(repo_dir::poses(), texts, err)) << err;
	std::string level_text;
	ASSERT_TRUE(read_text_file(repo_dir::repo() + "/" + level, level_text, err)) << err;
	const auto fresh = [&](bool clear) {
		World w;
		std::string e;
		EXPECT_TRUE(load_pose_texts(w, texts, e)) << e;
		EXPECT_TRUE(load_level(w, level_text, e)) << e;
		w.set_seed(s.seed);
		// It ran ahead of an older snapshot and queued inputs for ticks past 600.
		w.restore(at_595);
		w.raid_restore(raid_595);
		w.search_restore(search_595);
		w.set_move_input(0, 601, 1, 0, 0);
		w.push_command(0, 602, CMD_SKILL_R);
		WorldCommand extra;
		extra.spawn.kind = "grunt";
		extra.spawn.x = 4;
		extra.spawn.z = 4;
		EXPECT_TRUE(w.push_world_command(603, extra));
		if (clear) {
			w.clear_pending();
		}
		w.restore(at_600);
		w.raid_restore(raid_600);
		w.search_restore(search_600);
		return w;
	};
	World b = fresh(true);
	World c = fresh(false);
	EXPECT_EQ(b.checksum(), a.checksum());
	EXPECT_EQ(b.raid_checksum(), a.raid_checksum());
	for (World *w : {&a, &b, &c}) {
		while (w->tick() < s.ticks) {
			apply_script_tick(*w, s, w->tick() + 1);
			ASSERT_TRUE(w->step()) << w->last_error();
		}
		w->drain_events();
	}
	EXPECT_EQ(a.tick(), 1200u);
	EXPECT_EQ(checksum_hex(b.checksum()), checksum_hex(a.checksum()));
	EXPECT_EQ(checksum_hex(b.raid_checksum()), checksum_hex(a.raid_checksum()));
	EXPECT_NE(c.checksum(), a.checksum()) << "without clear_pending the inputs queued before the restore apply";
}

} // namespace combat::test
