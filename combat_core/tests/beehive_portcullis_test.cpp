// Milestone 5 deterministic verification for The Beehive Assay Counterweight Portcullis on generated beehive_36_level.json.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

std::string beehive_level_text() {
	json doc = json::parse(read_text(repo_dir::repo() + "/poses/terrain/generated/beehive_36_level.json"));
	return doc.contains("level") ? doc["level"].dump() : doc.dump();
}

World beehive_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(beehive_level_text(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_GE(w.spawn("player", 1), 0) << w.last_error();
	w.drain_events();
	return w;
}

std::pair<uint64_t, uint64_t> run_portcullis_sequence() {
	World w = beehive_world();
	const ObjectivesLevelDef &lvl = w.objectives_level();
	EXPECT_TRUE(lvl.has_objectives);
	EXPECT_EQ(lvl.doors.size(), 1u);
	EXPECT_GT(lvl.doors[0].portcullis_height_m, 0.0f);
	EXPECT_EQ(lvl.places.size(), 3u);
	EXPECT_EQ(lvl.places[0].kind, OBJECTIVE_RELIQUARY);
	EXPECT_EQ(lvl.places[1].kind, OBJECTIVE_LEVER);
	EXPECT_EQ(lvl.places[2].kind, OBJECTIVE_LEVER);

	// 1. Pull side-0 (Causeway) lever to raise the portcullis.
	const ObjectivePlaceDef &lever0 = lvl.places[1];
	place(w, P, lever0.x, lever0.z);
	RaidAction act;
	act.op = RAID_INTERACT;
	act.index = 1;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, act));
	const int channel_ticks = w.objectives_data().lever_channel_ticks;
	std::vector<Event> ev = steps(w, channel_ticks);

	EXPECT_EQ(count(ev, EV_TOLL), 1);
	EXPECT_EQ(count(ev, EV_DOOR), 1);
	EXPECT_EQ(w.objectives_state().doors[0].phase, DOOR_OPEN);

	// 2. Walk through the open portcullis midpoint from lever0 toward lever1.
	const ObjectivePlaceDef &lever1 = lvl.places[2];
	const Real dx = lever1.x - lever0.x;
	const Real dz = lever1.z - lever0.z;
	const Real len = std::hypot(dx, dz);
	hold(w, P, dx / len, dz / len);
	steps(w, 60);
	const Real moved = dist_xz(actor(w, P).pos.x, actor(w, P).pos.z, lever0.x, lever0.z);
	EXPECT_GT(moved, 2.5f);
	hold(w, P, 0, 0);

	// 3. Advance past door_open_ticks; confirm portcullis closes automatically.
	const int open_ticks = w.objectives_data().door_open_ticks;
	steps(w, open_ticks + 5);
	EXPECT_EQ(w.objectives_state().doors[0].phase, DOOR_CLOSED);

	// 4. Pull side-1 (Weigh House) lever to confirm bidirectional opening.
	place(w, P, lever1.x, lever1.z);
	act.index = 2;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, P, act));
	steps(w, channel_ticks);
	EXPECT_EQ(w.objectives_state().doors[0].phase, DOOR_OPEN);

	return {w.checksum(), w.raid_checksum()};
}

} // namespace

TEST(BeehivePortcullisTest, BidirectionalLeverOpenAndDeterministicChecksum) {
	const auto [c1, rc1] = run_portcullis_sequence();
	const auto [c2, rc2] = run_portcullis_sequence();
	EXPECT_NE(c1, 0u);
	EXPECT_NE(rc1, 0u);
	EXPECT_EQ(c1, c2);
	EXPECT_EQ(rc1, rc2);
}

TEST(BeehivePortcullisTest, BotAutomaticallyPullsClosedPortcullisLever) {
	World w = beehive_world();
	ASSERT_TRUE(w.set_bot(P, BOT_NORMAL));
	const ObjectivePlaceDef &lever1 = w.objectives_level().places[2];
	// Place bot 3.5 m south-west of Lever 1 inside Weigh House approach, well within kLeverNoticeM.
	place(w, P, lever1.x - 1.5f, lever1.z - 2.5f);
	EXPECT_EQ(w.objectives_state().doors[0].phase, DOOR_CLOSED);
	for (int tick = 0; tick < 600 && w.objectives_state().doors[0].phase != DOOR_OPEN; ++tick) {
		step1(w);
	}
	EXPECT_EQ(w.objectives_state().doors[0].phase, DOOR_OPEN);
}
