// Each player's delver body in the raid's state (#874): one byte a player slot, RaidState::player_body, set at spawn
// from the loadout's "body" ("female" or "male"; a loadout without one is female). No rule reads it. It joins the raid
// checksum only once a player is not female, so no script from before it moves; the two-body script replays the same.
#include "script_checks.h"
#include "test_util.h"

#include <cstddef>

using namespace combat;
using namespace combat::test;

namespace {

World raid_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(R"({"schema":1,"gravity_mps2":9.81,"raid":{"preset":"test",
		"seams":[{"x":0,"z":0},{"x":20,"z":0},{"x":-20,"z":0}]}})",
			err))
			<< err;
	return w;
}

uint64_t without_bodies(const World &w) {
	return fnv1a(&w.raid_state(), offsetof(RaidState, player_body));
}

} // namespace

TEST(DelverBody, NamesRoundTrip) {
	EXPECT_STREQ(delver_body_name(BODY_FEMALE), "female");
	EXPECT_STREQ(delver_body_name(BODY_MALE), "male");
	EXPECT_STREQ(delver_body_name(BODY_COUNT), "");
	EXPECT_EQ(delver_body_from_name("female"), BODY_FEMALE);
	EXPECT_EQ(delver_body_from_name("male"), BODY_MALE);
	EXPECT_EQ(delver_body_from_name("Male"), -1);
	EXPECT_EQ(delver_body_from_name(""), -1);
}

TEST(DelverBody, TheLoadoutSetsThePlayersByteAndOnlyAMaleMovesTheChecksum) {
	World w = raid_world();
	ASSERT_EQ(w.spawn("player"), 0);
	Loadout male;
	male.body = BODY_MALE;
	ASSERT_EQ(w.spawn("player", -1, male), 1) << w.last_error();
	ASSERT_EQ(w.spawn("dummy"), 2);
	EXPECT_EQ(w.raid_state().player_body[w.state().actors[0].player_slot], BODY_FEMALE);
	EXPECT_EQ(w.raid_state().player_body[w.state().actors[1].player_slot], BODY_MALE);
	EXPECT_NE(w.raid_checksum(), without_bodies(w));

	World all_female = raid_world();
	ASSERT_EQ(all_female.spawn("player"), 0);
	ASSERT_EQ(all_female.spawn("player"), 1);
	EXPECT_EQ(all_female.raid_checksum(), without_bodies(all_female)) << "the checksum it had before #874";

	Loadout bad;
	bad.body = BODY_COUNT;
	EXPECT_EQ(w.spawn("player", -1, bad), -1);
	EXPECT_NE(w.last_error().find("body"), std::string::npos) << w.last_error();
}

TEST(DelverBody, AScriptLoadoutNamesTheBody) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"body": "male"}}, "player"], "inputs": []})", s, err))
			<< err;
	EXPECT_EQ(s.spawn_loadout[0].loadout.body, BODY_MALE);
	EXPECT_EQ(s.spawn_loadout[1].loadout.body, BODY_FEMALE);
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"body": "robot"}}], "inputs": []})", s, err));
	EXPECT_NE(err.find("body"), std::string::npos) << err;
	EXPECT_FALSE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"body": 1}}], "inputs": []})", s, err));
}

// The two-body script carries a raid checksum, and its second player keeps the male body (the runner checks both
// checksums, and determinism-check runs it on two platforms).
SCRIPT_CHECK(DelverBody, TheTwoBodyScriptKeepsItsBodies, "raid_two_bodies.json") {
	EXPECT_FALSE(r.s.expect_raid_checksum.empty());
	r.run_to_end();
	EXPECT_EQ(r.w.raid_state().player_body[r.w.state().actors[1].player_slot], BODY_MALE);
}
