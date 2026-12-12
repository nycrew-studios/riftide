// The Weeping Falls objectives module (#1209, objectives.h): its layout, raid.json's objectives block, a level's
// raid.objectives block (game/tests/levels/objectives.json), the interact input and the names. No rule runs yet, so
// the state stays as loaded; it is in raid_checksum() only on a level with an objectives block.
#include "repo_dir.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

std::string level_text(const char *name) {
	return read_text(repo_dir::repo() + "/game/tests/levels/" + name);
}

World level_world(const std::string &level) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(level, err)) << err;
	return w;
}

// A state whose every block differs from a fresh one.
ObjectivesState touched(ObjectivesState s) {
	s.places[0].progress_ticks = 7;
	s.hold.progress_ticks = 3;
	s.ward.awake = 1;
	s.sigils[2].where = SIGIL_CARRIED;
	s.doors[0].phase = DOOR_OPEN;
	s.carry.tolled = 1;
	return s;
}

RaidAction interact(int place) {
	RaidAction a;
	a.op = RAID_INTERACT;
	a.index = place;
	return a;
}

} // namespace

TEST(ObjectivesTest, LayoutAndDefaultOff) {
	// The layout: POD, no padding, its size pinned.
	EXPECT_EQ(sizeof(ObjectivesState), kObjectivesStateSize);
	const ObjectivesState fresh;
	EXPECT_EQ(fresh.on, 0);
	EXPECT_EQ(fresh.places[0].channeller, -1);
	EXPECT_EQ(fresh.ward.actor, -1);
	EXPECT_EQ(fresh.sigils[0].holder_slot, -1);
	EXPECT_EQ(fresh.carry.holder_slot, -1);

	// raid.json's block, as written.
	World plain = level_world(level_text("raid_loot.json"));
	const ObjectivesDef &d = plain.objectives_data();
	ASSERT_TRUE(d.loaded);
	EXPECT_FLOAT_EQ(d.interact_reach_m, 2.0f);
	EXPECT_EQ(d.lever_channel_ticks, 180);
	EXPECT_EQ(d.door_open_ticks, 3600);
	EXPECT_EQ(d.hold_ticks, 1800);
	EXPECT_FLOAT_EQ(d.hold_radius_m, 6.0f);
	EXPECT_EQ(d.reliquary_channel_ticks, 2700);
	EXPECT_EQ(d.hit_pause_ticks, 60);
	EXPECT_EQ(d.toll_cooldown_ticks, 900);
	EXPECT_EQ(d.toll_marker_ticks, 600);
	EXPECT_EQ(d.sigil_return_ticks, 1800);
	EXPECT_EQ(d.sigil_pulse_ticks, 1800);
	EXPECT_EQ(d.spawn_cutoff_tick, 28800);
	EXPECT_EQ(d.carry_speed_permille, 750);
	EXPECT_EQ(d.carry_toll_ground_ticks, 600);

	// No block: off, and the state is not in the raid checksum.
	EXPECT_FALSE(plain.objectives_level().has_objectives);
	EXPECT_EQ(plain.objectives_state().on, 0);
	const uint64_t off = plain.raid_checksum();
	plain.objectives_restore(touched(plain.objectives_snapshot()));
	EXPECT_EQ(plain.raid_checksum(), off) << "no block means an identical checksum";

	// The block loads, and turns the module on: the state joins the raid checksum.
	World w = level_world(level_text("objectives.json"));
	const ObjectivesLevelDef &lvl = w.objectives_level();
	ASSERT_TRUE(lvl.has_objectives);
	ASSERT_EQ(lvl.places.size(), 3u);
	EXPECT_EQ(lvl.places[0].kind, OBJECTIVE_LEVER);
	EXPECT_EQ(lvl.places[0].door, 0);
	EXPECT_EQ(lvl.places[0].side, 0);
	EXPECT_EQ(lvl.places[1].side, 1);
	EXPECT_EQ(lvl.places[2].kind, OBJECTIVE_RELIQUARY);
	EXPECT_EQ(lvl.places[2].chest, 4);
	EXPECT_FLOAT_EQ(lvl.places[2].z, -12.0f);
	ASSERT_TRUE(lvl.has_hold);
	EXPECT_FLOAT_EQ(lvl.hold_z, 8.0f);
	EXPECT_EQ(lvl.ward_spawn, 0);
	ASSERT_EQ(lvl.sigils.size(), 3u);
	EXPECT_EQ(lvl.sigils[1].chest, 2);
	EXPECT_EQ(lvl.sigils[1].item, "bell_sigil_north");
	ASSERT_EQ(lvl.doors.size(), 1u);
	EXPECT_FLOAT_EQ(lvl.doors[0].points[1][1], 4.0f);
	EXPECT_FLOAT_EQ(lvl.doors[0].radius_m, 0.5f);
	ASSERT_EQ(lvl.chasms.size(), 1u);
	EXPECT_FLOAT_EQ(lvl.chasms[0].max_x, 28.0f);
	EXPECT_EQ(w.objectives_state().on, 1);
	EXPECT_EQ(w.raid_data().level.chests.size(), 5u) << "the raid block still loads around it";
	const uint64_t on = w.raid_checksum();
	EXPECT_NE(on, off);
	const ObjectivesState saved = w.objectives_snapshot();
	w.objectives_restore(touched(saved));
	EXPECT_NE(w.raid_checksum(), on) << "on: every objectives byte is checksummed";
	w.objectives_restore(saved);
	EXPECT_EQ(w.raid_checksum(), on);
	EXPECT_EQ(w.objectives_checksum(), fnv1a(&saved, sizeof(ObjectivesState)));

	// A level without a block after one turns it off again.
	std::string err;
	ASSERT_TRUE(w.load_arena(level_text("raid_loot.json"), err)) << err;
	EXPECT_EQ(w.objectives_state().on, 0);
	EXPECT_FALSE(w.objectives_level().has_objectives);

	// A bad key or value is refused, and the level's objectives stay as they were.
	World keep = level_world(level_text("objectives.json"));
	const json good = json::parse(level_text("objectives.json"));
	std::vector<json> bad(9, good);
	bad[0]["raid"]["objectives"]["colour"] = 1;
	bad[1]["raid"]["objectives"]["places"][0]["colour"] = 1;
	bad[2]["raid"]["objectives"]["places"][0]["kind"] = "button";
	bad[3]["raid"]["objectives"]["places"][0]["chest"] = 0; // a lever names no chest
	bad[4]["raid"]["objectives"]["places"][2]["chest"] = 5; // past raid.chests
	bad[5]["raid"]["objectives"]["places"][1]["door"] = 1;  // past objectives.doors
	bad[6]["raid"]["objectives"]["ward"]["spawn"] = 1;      // past the level's spawns
	bad[7]["raid"]["objectives"]["doors"][0]["points"] = json::array({json::array({-8, 0})});
	bad[8]["raid"]["objectives"]["chasms"][0]["min_x"] = 30; // min above max
	for (size_t i = 0; i < bad.size(); ++i) {
		EXPECT_FALSE(keep.load_arena(bad[i].dump(), err)) << i;
		EXPECT_NE(err.find("objectives"), std::string::npos) << i << ": " << err;
	}
	EXPECT_EQ(keep.objectives_level().places.size(), 3u);
	EXPECT_EQ(keep.objectives_state().on, 1);

	json raid = json::parse(read_text(poses_path("raid.json")));
	json unknown = raid;
	unknown["objectives"]["hold_s"] = 30;
	EXPECT_FALSE(keep.load_raid(unknown.dump(), err));
	EXPECT_NE(err.find("hold_s"), std::string::npos) << err;
	json zero = raid;
	zero["objectives"]["hold_ticks"] = 0;
	EXPECT_FALSE(keep.load_raid(zero.dump(), err));
	EXPECT_NE(err.find("hold_ticks"), std::string::npos) << err;
	json missing = raid;
	missing["objectives"].erase("carry_speed_permille");
	EXPECT_FALSE(keep.load_raid(missing.dump(), err));
	json none = raid;
	none.erase("objectives");
	EXPECT_FALSE(keep.load_raid(none.dump(), err));
	EXPECT_EQ(keep.objectives_data().hold_ticks, 1800) << "a refused load keeps the numbers it had";

	// A tunable like every raid number.
	ASSERT_TRUE(keep.load_raid_overrides(R"({"raid": {"objectives": {"hold_ticks": 600}}})", err)) << err;
	EXPECT_EQ(keep.objectives_data().hold_ticks, 600);
}

TEST(ObjectivesTest, TheInteractInputMovesNothingYet) {
	World w = level_world(level_text("objectives.json"));
	World quiet = level_world(level_text("objectives.json"));
	std::string err;
	for (World *x : {&w, &quiet}) {
		ASSERT_EQ(x->spawn("player", 1), P) << x->last_error();
	}
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, interact(0)));
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, interact(kMaxPlaces - 1)));
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, P, interact(kMaxPlaces)));
	EXPECT_FALSE(w.push_raid_action(w.tick() + 1, P, interact(-1)));
	steps(w, 2);
	steps(quiet, 2);
	EXPECT_EQ(w.raid_checksum(), quiet.raid_checksum()) << "the dispatcher is empty (#1213 fills it)";
	EXPECT_EQ(w.checksum(), quiet.checksum());

	// The replay entry: {op: "interact", place: n}, nothing else.
	Script s;
	ASSERT_TRUE(parse_script(R"({"spawn": ["player"], "ticks": 2, "inputs": [],
		"raid": [{"tick": 1, "actor": 0, "op": "interact", "place": 2}]})",
			s, err))
			<< err;
	ASSERT_EQ(s.raid.size(), 1u);
	EXPECT_EQ(s.raid[0].action.op, RAID_INTERACT);
	EXPECT_EQ(s.raid[0].action.index, 2);
	for (const char *bad : {R"({"tick": 1, "actor": 0, "op": "interact"})",
				 R"({"tick": 1, "actor": 0, "op": "interact", "place": 16})",
				 R"({"tick": 1, "actor": 0, "op": "interact", "place": 0, "from": "chest:0"})",
				 R"({"tick": 1, "actor": 0, "op": "take", "from": "chest:0", "place": 0})"}) {
		const std::string text = std::string(R"({"spawn": ["player"], "inputs": [], "raid": [)") + bad + "]}";
		EXPECT_FALSE(parse_script(text, s, err)) << bad;
	}

	// Every new event and refusal has its name.
	EXPECT_STREQ(raid_op_name(RAID_INTERACT), "interact");
	EXPECT_EQ(raid_op_from_name("interact"), RAID_INTERACT);
	const char *events[] = {"toll", "interact", "interact_end", "warded", "wake", "hold_done", "sigil_return", "sigil_pulse", "door"};
	for (int e = EV_TOLL; e <= EV_DOOR; ++e) {
		EXPECT_STREQ(event_name(e), events[e - EV_TOLL]);
	}
	EXPECT_STREQ(item_refusal_name(REFUSE_LOCKED), "locked");
	EXPECT_STREQ(item_refusal_name(REFUSE_KEY), "key");
	EXPECT_STREQ(item_refusal_name(REFUSE_OPEN), "open");
	EXPECT_STREQ(item_refusal_name(REFUSE_ONE_SIGIL), "one_sigil");
	EXPECT_STREQ(objective_kind_name(OBJECTIVE_RELIQUARY), "reliquary");
	EXPECT_STREQ(door_phase_name(DOOR_OPEN), "open");
	EXPECT_STREQ(sigil_where_name(SIGIL_CRUMBLED), "crumbled");
	EXPECT_STREQ(toll_kind_name(TOLL_CARRY), "carry");
	EXPECT_STREQ(toll_kind_name(TOLL_KIND_COUNT), "");
}

TEST(ObjectivesTest, NewEventsFollowExistingObjectiveAndCombatCodes) {
	EXPECT_EQ(EV_DOOR + 1, EV_GROUND_RESCUE);
	EXPECT_EQ(EV_DOOR + 2, EV_PASSIVE);
	EXPECT_EQ(EV_EXECUTE_END + 1, EV_MARK);
	EXPECT_EQ(EV_MARK + 1, EV_MARK_END);
	EXPECT_EQ(EV_MARK_END + 1, EV_COUNT);
	EXPECT_STREQ(event_name(EV_MARK), "mark");
	EXPECT_STREQ(event_name(EV_MARK_END), "mark_end");
	EXPECT_STREQ(mark_end_name(MARK_EXPIRED), "expired");
	EXPECT_STREQ(mark_end_name(MARK_REPLACED), "replaced");
	EXPECT_STREQ(mark_end_name(MARK_TARGET_DOWN), "target_down");
	EXPECT_STREQ(mark_end_name(MARK_TARGET_OUT), "target_out");
}
