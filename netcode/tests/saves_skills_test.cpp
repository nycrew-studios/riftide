// The saves' skills (#1575, skills_v2 step 5; docs/research/skill-loadout.md 6.6): the roster's locks and skill bar
// from the save's learned skills, the skills_epoch migration (a save below the epoch loses its skills and bar and
// keeps its gold and stash) and unknown ids dropped, never fatal. The rig is saves_rig.h.
#include "saves_rig.h"

namespace net {
namespace {

// Its own suite name: the rig sits in an anonymous namespace, so each file has its own Saves class.
struct SaveSkills : Saves {};

// skills_v2 P3b (docs/research/skill-loadout.md 9): a fresh save locks no base move (light_3 and backstep_slash were
// in nodes before schema 2) and locks every active it has not learned and every parked move; a bound node it has not
// learned leaves its slot empty.
TEST_F(SaveSkills, AFreshSaveLocksItsActivesAndParkedMovesNeverItsBaseMoves) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	json ana = read("ana");
	ana["skill_bar"] = json::array({"leaping_strike", "", "", "", ""});
	write("ana", ana);
	const json loadout = roster_loadout(saves);
	ASSERT_TRUE(loadout.contains("locks")) << loadout.dump();
	const std::vector<std::string> locks = loadout["locks"].get<std::vector<std::string>>();
	const auto locked = [&locks](const char *move) {
		return std::find(locks.begin(), locks.end(), move) != locks.end();
	};
	EXPECT_TRUE(locked("gap_closer")) << "Leaping Strike's move, not learned";
	EXPECT_TRUE(locked("zzz_sw_wave")) << "a parked move";
	EXPECT_FALSE(locked("light_3")) << "a base move";
	EXPECT_FALSE(locked("backstep_slash")) << "a base move";
	EXPECT_FALSE(locked("light_1")) << "a base move";
	EXPECT_EQ(loadout["skill_bar"], json::array({"", "", "", "", ""})) << "the only bound skill is locked: an empty bar";
	EXPECT_EQ(press_first_slot(loadout), -1) << "an empty bar: Q starts nothing (a bar actor, as offline)";
}

// #1575: the same save with leaping_strike learned binds its move, gap_closer, and leaves it unlocked.
TEST_F(SaveSkills, TheRosterBindsWhatTheSaveHasLearned) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	json ana = read("ana");
	ana["skills"] = json::array({"leaping_strike"});
	ana["skill_bar"] = json::array({"leaping_strike", "", "", "", ""});
	write("ana", ana);
	const json loadout = roster_loadout(saves);
	const std::vector<std::string> locks = loadout.value("locks", json::array()).get<std::vector<std::string>>();
	EXPECT_EQ(std::find(locks.begin(), locks.end(), "gap_closer"), locks.end());
	EXPECT_EQ(loadout["skill_bar"], json::array({"gap_closer", "", "", "", ""}));
	EXPECT_NE(press_first_slot(loadout), -1) << "the bound slot starts gap_closer";
}

// skills_v2 step 5 (docs/research/skill-loadout.md 6.6): a save below rules.json's skills_epoch, holding retired
// ids, learned nodes and a 5-slot bar, keeps its gold and stash and loads with no learned node, an empty bar, every
// point free and the epoch stamped; it is not moved aside, and the open writes it back so.
TEST_F(SaveSkills, ASaveBelowTheSkillsEpochIsClearedAndKeepsItsGoldAndStash) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	json old = read("ana");
	ASSERT_EQ(old["skills_epoch"], rules.skills.skills_epoch) << "a new save starts at the epoch";
	ASSERT_GT(rules.skills.skills_epoch, 0);
	old["skills_epoch"] = 0;
	old["gold"] = 777;
	old["stash"] = json::array({item("silver_chalice", true)});
	old["xp"] = rules.skills.level_xp.at(2); // level 3
	old["level"] = 3;
	old["skills"] = json::array({"third_cut", "gap_closer", "leaping_strike", "achilles_heel"});
	old["skill_bar"] = json::array({"leaping_strike", "gap_closer", "", "third_cut", "achilles_heel"});
	old["skill_points"] = 0;
	write("ana", old);
	now += 60;
	const json opened = no_uids(json::parse(saves.open("ana"), nullptr, false));
	EXPECT_FALSE(fs::exists(dir / "saves" / "ana.bad-20261112T230100Z")) << "not moved aside";
	for (const json &save : {opened, read("ana")}) {
		EXPECT_EQ(save["gold"], 777);
		EXPECT_EQ(save["stash"], json::array({item("silver_chalice", true)}));
		EXPECT_EQ(save["xp"], old["xp"]);
		EXPECT_EQ(save["skills"], json::array());
		EXPECT_EQ(save["skill_bar"], json::array({"", "", "", "", ""}));
		EXPECT_EQ(save["skill_points"], 3 * rules.skills.points_per_level) << "level 3's points, all free";
		EXPECT_EQ(save["skills_epoch"], rules.skills.skills_epoch);
	}
}

// A save written before the row (no skills_epoch) is below the epoch too.
TEST_F(SaveSkills, ASaveWithoutTheSkillsEpochIsMigrated) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	json old = read("ana");
	old.erase("skills_epoch");
	old["skills"] = json::array({"leaping_strike"});
	old["skill_bar"] = json::array({"leaping_strike", "", "", "", ""});
	write("ana", old);
	saves.open("ana");
	const json now_save = read("ana");
	EXPECT_EQ(now_save["skills_epoch"], rules.skills.skills_epoch);
	EXPECT_EQ(now_save["skills"], json::array());
	EXPECT_EQ(now_save["skill_bar"], json::array({"", "", "", "", ""}));
	EXPECT_EQ(now_save["skill_points"], rules.skills.points_per_level) << "level 1's points";
}

// An id no tree knows (a retired node) is dropped at load, in skills and in the bar; the save is not moved aside and
// keeps the rest of its build.
TEST_F(SaveSkills, AnUnknownSkillIdIsDroppedNotFatal) {
	FileSaveStore saves = store(rules);
	saves.open("ana");
	json old = read("ana");
	old["xp"] = rules.skills.level_xp.at(2); // level 3
	old["skills"] = json::array({"third_cut", "leaping_strike", 7});
	old["skill_bar"] = json::array({"third_cut", "leaping_strike", "leaping_strike", "", ""});
	write("ana", old);
	now += 60;
	saves.open("ana");
	EXPECT_FALSE(fs::exists(dir / "saves" / "ana.bad-20261112T230100Z")) << "not moved aside";
	const json save = read("ana");
	EXPECT_EQ(save["skills"], json::array({"leaping_strike"}));
	EXPECT_EQ(save["skill_bar"], json::array({"", "leaping_strike", "", "", ""})) << "a repeat goes too";
	EXPECT_EQ(save["skill_points"], 3 * rules.skills.points_per_level - rules.skills.node_points);
	std::vector<std::string> locks;
	std::vector<std::string> bar;
	std::vector<std::string> passives;
	ASSERT_TRUE(saves.raid_skills("ana", locks, bar, passives));
	EXPECT_EQ(bar, std::vector<std::string>({"", "gap_closer", "", "", ""}));
	EXPECT_EQ(passives, std::vector<std::string>({"leaping_strike"})) << "skills_v2 step 7: the learned set, by id";
	EXPECT_EQ(std::find(locks.begin(), locks.end(), "gap_closer"), locks.end());
}

} // namespace
} // namespace net
