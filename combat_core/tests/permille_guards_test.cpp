// The load guards of #651 (items 2, 3 and 5): a loadout's permilles in poses/items.json's loadout_permille range,
// scale_permille clamped into int, a float override range-checked before its cast, and an override's error named
// under the override file whichever order the files load in.
#include "test_util.h"

#include "../src/internal.h"
#include "repo_dir.h"

#include <limits>

using namespace combat;
using namespace combat::test;

namespace {

World loaded() {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	return w;
}

bool starts_with(const std::string &s, const char *prefix) {
	return s.rfind(prefix, 0) == 0;
}

} // namespace

// --- Item 2: the loadout's permilles ------------------------------------------

namespace {

void permille_guards_a_million_permille_loadout_is_refused_at_load() {
	World w = loaded();
	ASSERT_TRUE(w.raid_data().ready);
	Loadout huge;
	huge.damage_permille = 1000000;
	EXPECT_EQ(w.spawn("player", -1, huge), -1);
	EXPECT_NE(w.last_error().find("damage_permille 1000000 is not in [0, 10000]"), std::string::npos)
			<< w.last_error();
	Loadout plate;
	plate.armour_permille = 1000000;
	EXPECT_EQ(w.spawn("player", -1, plate), -1);
	EXPECT_NE(w.last_error().find("armour_permille"), std::string::npos) << w.last_error();
	EXPECT_EQ(w.state().actor_count, 0);
	Loadout edge;
	edge.damage_permille = 10000;
	edge.armour_permille = 0;
	EXPECT_EQ(w.spawn("player", -1, edge), P) << w.last_error();

	// A script's loadout goes through the same spawn.
	Script s;
	std::string err;
	ASSERT_TRUE(parse_script(R"({"spawn": [{"kind": "player", "loadout": {"damage_permille": 1000000}}],
		"inputs": []})",
			s, err))
			<< err;
	World ws = loaded();
	EXPECT_FALSE(spawn_script(ws, s, err));
	EXPECT_NE(err.find("damage_permille"), std::string::npos) << err;
	EXPECT_EQ(ws.state().actor_count, 0);

	// Without items.json the range is 0 to 10000 all the same.
	World bare = loaded();
	ASSERT_TRUE(bare.load_items("", err)) << err;
	EXPECT_EQ(bare.spawn("player", -1, huge), -1);
	EXPECT_EQ(bare.spawn("player", -1, edge), P) << bare.last_error();
}

void permille_guards_the_range_is_read_from_poses() {
	World w = loaded();
	std::string err;
	json items = json::parse(read_text(poses_path("items.json")));
	ASSERT_TRUE(items.contains("loadout_permille"));
	EXPECT_EQ(items["loadout_permille"]["min"], 0);
	EXPECT_EQ(items["loadout_permille"]["max"], 10000);
	items["loadout_permille"]["max"] = 20000;
	ASSERT_TRUE(w.load_items(items.dump(), err)) << err;
	Loadout big;
	big.damage_permille = 15000;
	EXPECT_EQ(w.spawn("player", -1, big), P) << w.last_error();

	// The value in effect: an override narrows it.
	World t = loaded();
	ASSERT_TRUE(t.load_raid_overrides(R"({"items": {"loadout_permille": {"max": 900}}})", err)) << err;
	EXPECT_EQ(t.spawn("player", -1, Loadout{}), -1) << "1000 is past an override's max of 900";
	EXPECT_NE(t.last_error().find("[0, 900]"), std::string::npos) << t.last_error();

	// A bad range is refused, under its key.
	World b = loaded();
	items["loadout_permille"] = json{{"min", 2000}, {"max", 1000}};
	EXPECT_FALSE(b.load_items(items.dump(), err));
	EXPECT_NE(err.find("loadout_permille"), std::string::npos) << err;
	items["loadout_permille"] = json{{"min", 0}, {"max", 1000000}};
	EXPECT_FALSE(b.load_items(items.dump(), err));
	EXPECT_NE(err.find("loadout_permille.max"), std::string::npos) << err;
	items["loadout_permille"] = json{{"min", 0}, {"max", 10000}, {"maxx", 1}};
	EXPECT_FALSE(b.load_items(items.dump(), err));
	EXPECT_NE(err.find("maxx"), std::string::npos) << err;
}

void permille_guards_scale_permille_clamps_instead_of_wrapping() {
	EXPECT_EQ(detail::scale_permille(2500, 1000), 2500);
	EXPECT_EQ(detail::scale_permille(2500, 1200), 3000);
	EXPECT_EQ(detail::scale_permille(2500, 1000000), 2500000);
	// #651: 2,500 at 1e9 permille is 2.5e9, past int: it stays the largest hit, never a negative one (a heal).
	EXPECT_EQ(detail::scale_permille(2500, 1000000000), std::numeric_limits<int>::max());
	const int huge = detail::scale_permille(std::numeric_limits<int>::max(), std::numeric_limits<int32_t>::max());
	EXPECT_EQ(huge, std::numeric_limits<int>::max());
	EXPECT_GT(huge, 0);
	EXPECT_EQ(detail::scale_permille(std::numeric_limits<int>::min(), std::numeric_limits<int32_t>::max()),
			std::numeric_limits<int>::min());
}

void permille_guards_a_float_override_outside_int64_is_refused_by_name() {
	World w = loaded();
	std::string err;
	for (const char *bad : {R"({"items": {"starting_gold": 1e30}})", R"({"items": {"starting_gold": -1e30}})",
				 R"({"items": {"starting_gold": 9.3e18}})"}) {
		EXPECT_FALSE(w.load_raid_overrides(bad, err)) << bad;
		EXPECT_TRUE(starts_with(err, "raid overrides.items.starting_gold")) << bad << ": " << err;
		EXPECT_NE(err.find("64-bit"), std::string::npos) << err;
		EXPECT_FALSE(w.raid_data().tuned) << bad;
	}
	// An integral float in range still sets the integer.
	ASSERT_TRUE(w.load_raid_overrides(R"({"items": {"starting_gold": 400.0}})", err)) << err;
	EXPECT_EQ(w.raid_data().items.starting_gold, 400);
}

void permille_guards_a_bad_items_override_loaded_early_is_reported_under_its_own_file() {
	World w;
	std::string err;
	// Before items.json, the items part has nothing to be checked against: it waits.
	ASSERT_TRUE(w.load_raid_overrides(R"({"items": {"items": {"no_such_item": {"value": 1}}}})", err)) << err;
	EXPECT_FALSE(load_pose_dir(w, repo_dir::poses(), err));
	EXPECT_TRUE(starts_with(err, "raid overrides.items.items.no_such_item")) << err;

	// The same for raid.json, and for a value the file's own check refuses.
	World r;
	ASSERT_TRUE(r.load_raid_overrides(R"({"raid": {"timer_ticks": 0}})", err)) << err;
	EXPECT_FALSE(load_pose_dir(r, repo_dir::poses(), err));
	EXPECT_TRUE(starts_with(err, "raid overrides.raid.timer_ticks")) << err;

	// Loaded after the files: a value out of range is the override's key, not items.json's.
	World l = loaded();
	EXPECT_FALSE(l.load_raid_overrides(R"({"items": {"items": {"arming_sword": {"stats": {"damage": 0}}}}})", err));
	EXPECT_TRUE(starts_with(err, "raid overrides.items")) << err;
	EXPECT_NE(err.find("stats.damage"), std::string::npos) << err;

	// A check across the files that only the override breaks is the override's too.
	World c = loaded();
	EXPECT_FALSE(c.load_raid_overrides(R"({"raid": {"container_slots": 1}})", err));
	EXPECT_TRUE(starts_with(err, "raid overrides")) << err;
	EXPECT_FALSE(c.raid_data().tuned);
}

} // namespace

// Permille and float guards: out-of-range loadouts and overrides are refused, named under their own file.
TEST(PermilleGuards, OutOfRangeNumbersAreRefusedByName) {
	{
		SCOPED_TRACE("PermilleGuards.AMillionPermilleLoadoutIsRefusedAtLoad");
		permille_guards_a_million_permille_loadout_is_refused_at_load();
	}
	{
		SCOPED_TRACE("PermilleGuards.TheRangeIsReadFromPoses");
		permille_guards_the_range_is_read_from_poses();
	}
	{
		SCOPED_TRACE("PermilleGuards.ScalePermilleClampsInsteadOfWrapping");
		permille_guards_scale_permille_clamps_instead_of_wrapping();
	}
	{
		SCOPED_TRACE("PermilleGuards.AFloatOverrideOutsideInt64IsRefusedByName");
		permille_guards_a_float_override_outside_int64_is_refused_by_name();
	}
	{
		SCOPED_TRACE("PermilleGuards.ABadItemsOverrideLoadedEarlyIsReportedUnderItsOwnFile");
		permille_guards_a_bad_items_override_loaded_early_is_reported_under_its_own_file();
	}
}

// --- Item 3: a float override past int64 ---------------------------------------

// --- Item 5: an override's error names the override ----------------------------
