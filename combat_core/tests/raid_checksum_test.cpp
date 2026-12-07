#include "repo_dir.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

TEST(RaidReplay, ParsesIndependentExpectation) {
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"inputs":[],"expect_raid_checksum":"0123456789ABCDEF"})", s, err)) << err;
	EXPECT_EQ(s.expect_raid_checksum, "0123456789abcdef");
	for (const json &value : {json(nullptr), json(123), json(""), json("123"), json("gggggggggggggggg")}) {
		EXPECT_FALSE(parse_script(json{{"inputs", json::array()}, {"expect_raid_checksum", value}}.dump(), s, err));
	}
}

TEST(RaidReplay, InventoryMutationFailsDespiteUnchangedCombat) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(R"({"schema":1,"gravity_mps2":9.81,"raid":{"preset":"test",
		"seams":[{"x":0,"z":0},{"x":20,"z":0},{"x":-20,"z":0}]}})",
			err))
			<< err;
	Script s;
	s.expect_checksum = checksum_hex(w.checksum());
	s.expect_raid_checksum = checksum_hex(w.raid_checksum());
	EXPECT_TRUE(verify_script_checksums(w, s, err)) << err;
	EXPECT_EQ(json::parse(state_json(w))["raid_checksum"], s.expect_raid_checksum);
	RaidState rs = w.raid_snapshot();
	rs.players[0].bag[0] = ItemRef{8, ITEM_FOUND_IN_RAID, -1, 0};
	w.raid_restore(rs);
	EXPECT_EQ(checksum_hex(w.checksum()), s.expect_checksum);
	EXPECT_FALSE(verify_script_checksums(w, s, err));
	EXPECT_NE(err.find("raid checksum MISMATCH"), std::string::npos);
	s.expect_raid_checksum = checksum_hex(w.raid_checksum());
	EXPECT_TRUE(verify_script_checksums(w, s, err));
	s.expect_checksum = "0000000000000000";
	EXPECT_FALSE(verify_script_checksums(w, s, err)) << "the old combat expectation is still checked";
}

TEST(RaidReplay, NonRaidDumpAndExpectationsStayCompatible) {
	World w = make_world();
	std::string err;
	Script s;
	s.expect_checksum = checksum_hex(w.checksum());
	EXPECT_TRUE(verify_script_checksums(w, s, err));
	EXPECT_FALSE(json::parse(state_json(w)).contains("raid_checksum"));
	s.expect_raid_checksum = checksum_hex(w.raid_checksum());
	EXPECT_FALSE(verify_script_checksums(w, s, err));
	EXPECT_NE(err.find("requires a raid level"), std::string::npos);
}
