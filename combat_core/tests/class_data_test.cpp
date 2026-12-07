// #1758: a player kind's class is data (poses/actors.json kinds.<kind>.class): its own moves, the skills its bar
// binds and the moves that open them, with no class name or move prefix in the sim.
#include "test_util.h"

#include "combat/replay.h"

#include <algorithm>
#include <functional>
#include <string>

using namespace combat;
using namespace combat::test;

namespace {

bool load_patched(const std::function<void(json &)> &patch, std::string &err) {
	World w;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	json actors = authored_actors();
	patch(actors);
	return w.load_actors(actors.dump(), err) && w.ensure_linked(err);
}

Loadout one_skill(const World &w, const char *name) {
	Loadout l;
	l.has_skill_bar = true;
	l.skill_bar[0] = w.data().find_move(name);
	return l;
}

} // namespace

TEST(ClassData, AKindStartsOnlyItsOwnClassesMoves) {
	World w = make_custom_world({}, [](json &a) { a["kinds"]["player"]["commands"]["LIGHT"]["moves"] = {"zz_bow_1"}; },
			{"player", "z_archer"});
	press(w, 0, CMD_LIGHT);
	press(w, 1, CMD_LIGHT);
	step1(w);
	EXPECT_EQ(w.state().actors[0].move, -1) << "the archer's zz_bow_1 is not the swordmaster's to start";
	EXPECT_GE(w.state().actors[1].move, 0) << "the archer starts its own";
}

TEST(ClassData, TheBarBindsOnlyTheSkillsTheClassLists) {
	World w = make_world({});
	EXPECT_GE(w.spawn("z_archer", -1, one_skill(w, "zzz_ar_camo")), 0) << w.last_error();
	World cut = make_custom_world({},
			[](json &a) {
				json &skills = a["kinds"]["z_archer"]["class"]["skills"];
				skills.erase(std::find(skills.begin(), skills.end(), "zzz_ar_camo"));
			},
			{});
	EXPECT_EQ(cut.spawn("z_archer", -1, one_skill(cut, "zzz_ar_camo")), -1);
}

namespace {

void class_data_loadout_only_skills_are_the_class_skills_no_command_binds() {
	const World w = make_world({});
	const GameData &d = w.data();
	// P3a (8.7): wz_blink left the wizard's E for Astral Step and Assassinate took the Assassin's R.
	for (const char *n : {"zzz_sw_wave", "zzz_wz_beam", "zzz_ar_camo", "wz_blink"}) {
		EXPECT_NE(d.loadout_skill_mask & move_bit(d.find_move(n)), 0) << n;
	}
	for (const char *n : {"gap_closer", "zzz_wz_step", "zzzz_as_execute", "zz_bow_pierce", "light_1"}) {
		EXPECT_EQ(d.loadout_skill_mask & move_bit(d.find_move(n)), 0) << n;
	}
}

void class_data_bad_class_blocks_are_refused() {
	std::string err;
	EXPECT_TRUE(load_patched([](json &) {}, err)) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["grunt"]["class"] = json{{"skills", {"grunt_slash"}}}; }, err));
	EXPECT_NE(err.find("not a player kind"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["wizard"]["class"]["moves"] = {"zz_bow_1"}; }, err));
	EXPECT_NE(err.find("another class already owns"), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["wizard"]["class"]["skills"] = {"wz_nope"}; }, err));
	EXPECT_NE(err.find("unknown move \"wz_nope\""), std::string::npos) << err;
	EXPECT_FALSE(load_patched([](json &a) { a["kinds"]["wizard"]["class"]["skill"] = json::array(); }, err));
}

} // namespace

// The class blocks: loadout-only skills, and bad blocks refused.
TEST(ClassData, DataLoadsAndBadDataIsRefused) {
	{
		SCOPED_TRACE("ClassData.LoadoutOnlySkillsAreTheClassSkillsNoCommandBinds");
		class_data_loadout_only_skills_are_the_class_skills_no_command_binds();
	}
	{
		SCOPED_TRACE("ClassData.BadClassBlocksAreRefused");
		class_data_bad_class_blocks_are_refused();
	}
}

TEST(ClassData, AClassIsNotInheritedThroughBase) {
	World w = make_custom_world({}, [](json &a) { a["kinds"]["z_heir"] = json{{"base", "player"}}; }, {});
	std::string err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	const GameData &d = w.data();
	EXPECT_NE(d.kinds[d.find_kind("player")].cls.skills_mask, 0);
	EXPECT_EQ(d.kinds[d.find_kind("z_heir")].cls.skills_mask, 0);
	EXPECT_EQ(w.spawn("z_heir", -1, one_skill(w, "gap_closer")), -1);
}
