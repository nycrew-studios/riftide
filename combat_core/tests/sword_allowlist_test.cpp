// #2062 (Pablo 2026-11-29, docs/decisions.md): the sword and shield player's combat data starts from a clean slate.
// Its default command table and the cancels of every move it reaches name only the allowlist below, so no move from
// the older sword eras (heavy, launcher, finisher, backstep slash, air slash, the double jump, the fire spells) comes
// back by default. The class keeps #2069's skill tree (2026-11-30, "only 3 actives at a time since you can only equip
// 3"): a tree skill reaches the player only once learned and equipped on Q, E or R.
#include "test_util.h"

#include <set>
#include <string>

using namespace combat;
using namespace combat::test;

namespace {

const std::set<std::string> kAllowlist = {"light_1", "light_2", "light_3", "block", "dodge", "roll", "jump",
		"gap_closer", "guard_break", "spinning_attack"};
// The belt's tonic is an item the TONIC key drinks, not a combat move: the table may bind it, nothing else.
const char *const kBelt = "drink_tonic";

} // namespace

TEST(SwordAllowlist, TheCommandTableReachesOnlyTheAllowlist) {
	const World w = make_world({});
	const GameData &d = w.data();
	const ActorKindDef &kd = d.kinds[d.find_kind("player")];
	for (int c = 0; c < CMD_COUNT; ++c) {
		for (const std::string &m : kd.commands[c].move_names) {
			EXPECT_TRUE(kAllowlist.count(m) == 1 || m == kBelt) << command_name(c) << " binds " << m;
		}
		for (const std::string &m : kd.commands[c].upgrade_names) {
			EXPECT_EQ(kAllowlist.count(m), 1u) << command_name(c) << " upgrades " << m;
		}
	}
}

TEST(SwordAllowlist, TheDefaultBarIsTheThreeSkills) {
	const World w = make_world({});
	const GameData &d = w.data();
	const ActorKindDef &kd = d.kinds[d.find_kind("player")];
	EXPECT_EQ(kd.commands[CMD_SKILL_Q].move_names, std::vector<std::string>{"gap_closer"});
	EXPECT_EQ(kd.commands[CMD_SKILL_E].move_names, std::vector<std::string>{"guard_break"});
	EXPECT_EQ(kd.commands[CMD_SKILL_R].move_names, std::vector<std::string>{"spinning_attack"});
	EXPECT_EQ(kd.commands[CMD_GUARD].move_names, std::vector<std::string>{"block"});
	const ClassDef &cls = kd.cls;
	const std::set<std::string> tree(cls.skill_names.begin(), cls.skill_names.end());
	for (const char *s : {"gap_closer", "guard_break", "spinning_attack"}) {
		EXPECT_EQ(tree.count(s), 1u) << s << " is a class skill";
	}
	for (const std::string &m : cls.skill_cancel_names) {
		EXPECT_TRUE(kAllowlist.count(m) == 1 || tree.count(m) == 1) << "skill_cancels names " << m;
	}
	for (const std::string &m : cls.move_names) {
		EXPECT_EQ(kAllowlist.count(m), 1u) << "class moves name " << m;
	}
}

TEST(SwordAllowlist, EveryCancelOfAnAllowlistedMoveStaysOnTheList) {
	const World w = make_world({});
	const GameData &d = w.data();
	for (const std::string &name : kAllowlist) {
		const int m = d.find_move(name);
		ASSERT_GE(m, 0) << name;
		for (const CancelDef &c : d.moves[m].cancel) {
			for (const std::string &into : c.into_names) {
				EXPECT_EQ(kAllowlist.count(into), 1u) << name << " cancels into " << into;
			}
		}
	}
}

TEST(SwordAllowlist, TheJumpHasNoAirSteeringAndNoSwingWalks) {
	const World w = make_world({});
	const GameData &d = w.data();
	EXPECT_EQ(d.moves[d.find_move("jump")].jump.air_steer_mps2, Real(0)) << "a jump keeps its take-off momentum";
	for (const char *n : {"light_1", "light_2", "light_3", "gap_closer", "guard_break", "spinning_attack"}) {
		EXPECT_EQ(d.moves[d.find_move(n)].cast_walk_permille, 0) << n << ": WASD aims the next hit, it never moves a swing";
	}
	// Every attack follows the aim (Pablo 2026-11-30): the body turns to the aim's yaw on frame 1 and holds it.
	for (const char *n : {"light_1", "light_2", "light_3", "gap_closer", "guard_break", "spinning_attack"}) {
		const MoveDef &md = d.moves[d.find_move(n)];
		EXPECT_EQ(md.facing, Facing::Aim) << n << ": the attack turns to the aim";
		EXPECT_FALSE(md.steer.enabled) << n;
	}
}
