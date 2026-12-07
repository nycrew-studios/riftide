// The Spear Warrior (#1767): the four-hit spear chain, the reach of his thrusts, the guard that blocks (nothing
// parries since P2a, #1942), the guard-breaking lunge, the sweeps that knock down, and his bar's skills.
#include "test_util.h"

#include <algorithm>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = 0; // the guard's side
constexpr int X = 1; // the attacker

// What a guard met: the events on G from X within `ticks`.
struct Met {
	int blocked = 0;
	int parried = 0;
	int broke = 0;
	int hits = 0;
	Real stamina_before = 0; // G's, at the start and the end
	Real stamina = 0;
};

// `attacker_kind` (squad 2), 1.6 m along +z and facing the origin, starts `cmd` (its move `move`); `guard_kind`
// at the origin, facing +z (toward the attacker, or away with `from_behind`), raises its guard (GUARD) 4 ticks before
// the attack's first active tick, so the hit meets the raise's first ticks (the old parry window).
Met guard_against(const char *guard_kind, const char *attacker_kind, int cmd, const char *move,
		bool from_behind = false) {
	World w = make_world({guard_kind, attacker_kind});
	set_team(w, X, 2);
	State st = w.snapshot();
	st.actors[G].pos = Vec3{0, 0, 0};
	st.actors[G].face_x = 0;
	st.actors[G].face_z = from_behind ? Real(-1) : Real(1);
	st.actors[X].pos = Vec3{0, 0, Real(1.6)};
	st.actors[X].face_x = 0;
	st.actors[X].face_z = Real(-1);
	w.restore(st);
	hold(w, G, 0, 0, from_behind ? Real(0) : kPi); // the sword block faces the camera (#2039); the spear guard holds
	press(w, X, cmd);
	Met m;
	m.stamina_before = w.state().actors[G].stamina;
	const int raise_at = move_def(w, move).first_active() - 4;
	for (int t = 0; t < 60; ++t) {
		if (t == raise_at) {
			press(w, G, CMD_GUARD);
		}
		for (const Event &e : step1(w)) {
			if (e.actor == G && e.other == X) {
				if (e.type == EV_BLOCKED) {
					m.stamina = w.state().actors[G].stamina;
				}
				m.blocked += e.type == EV_BLOCKED;
				m.parried += e.type == EV_PARRIED;
				m.broke += e.type == EV_GUARD_BREAK;
			}
			m.hits += e.type == EV_HIT && e.actor == X && e.other == G;
		}
	}
	return m;
}

// Whether `cmd` of actor 0 in `w` (from `start`) lands on the dummy standing `ahead` m in front of it (it faces -z)
// within 40 ticks.
bool lands_at(World &w, const State &start, int cmd, Real ahead) {
	State st = start;
	st.actors[0].pos = Vec3{0, 0, 0};
	st.actors[1].pos = Vec3{0, 0, -ahead};
	w.restore(st);
	press(w, 0, cmd);
	for (int t = 0; t < 40; ++t) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == 0 && e.other == 1) {
				return true;
			}
		}
	}
	return false;
}

// The farthest of 2.0, 2.1, ... 6.0 m at which `kind`'s `cmd` lands.
Real reach_of(const char *kind, int cmd) {
	World w = make_world({kind, "dummy"});
	const State start = w.snapshot();
	Real best = 0;
	for (int d = 20; d <= 60; ++d) {
		if (lands_at(w, start, cmd, Real(d) / 10)) {
			best = Real(d) / 10;
		}
	}
	return best;
}

} // namespace

TEST(SpearClass, FourHitSpearChainLoops) {
	World w = make_world({"z_spear", "dummy"});
	State st = w.snapshot();
	st.actors[1].pos = Vec3{0, 0, Real(-2.4)};
	w.restore(st);
	press(w, 0, CMD_LIGHT);
	press(w, 0, CMD_LIGHT_HOLD);
	std::vector<std::string> started;
	for (int t = 0; t < 400; ++t) {
		for (const Event &e : step1(w)) {
			if (e.actor == 0 && e.type == EV_MOVE_START) {
				started.push_back(w.data().moves[e.move].name);
			}
		}
	}
	// zzzz_sp_5 is the air attack (from a jump), not a step of the chain.
	const std::vector<std::string> expected = {"zzzz_sp_1", "zzzz_sp_2", "zzzz_sp_3", "zzzz_sp_4", "zzzz_sp_1"};
	ASSERT_GE(started.size(), expected.size());
	for (size_t i = 0; i < expected.size(); ++i) {
		EXPECT_EQ(started[i], expected[i]) << "stage " << i;
	}
}

// The farthest any hitbox of `move` reaches from the body.
Real hitbox_reach(const World &w, const char *move) {
	Real best = 0;
	for (const HitboxDef &h : move_def(w, move).hitboxes) {
		best = std::max(best, h.radius);
	}
	return best;
}

TEST(SpearClass, TheLanceOutreachesTheSword) {
	// The pack's first spear blow is a spinning slash (Hiran 2026-11-21: the clips decide the timing) that steps
	// in less than the sword's lunge, so both land from as far; the lance itself reaches farther.
	EXPECT_GT(reach_of("z_spear", CMD_LIGHT), 0);
	World w = make_world({"z_spear", "player"});
	const Real spear = hitbox_reach(w, "zzzz_sp_1");
	const Real sword = hitbox_reach(w, "light_1");
	EXPECT_GT(sword, 0);
	EXPECT_GT(spear, sword) << "spear " << spear << " m, sword " << sword << " m";
}

// P2a (#1942): the swordmaster's block no longer parries either; both block the same hit in the raise's first ticks.
TEST(SpearClass, TheGuardBlocksAsTheSwordmastersDoes) {
	const Met sword = guard_against("player", "player", CMD_LIGHT, "light_1");
	EXPECT_EQ(sword.parried, 0) << "the timed parry is removed from the game";
	EXPECT_EQ(sword.blocked, 1);
	const Met spear = guard_against("z_spear", "player", CMD_LIGHT, "light_1");
	EXPECT_EQ(spear.parried, 0);
	EXPECT_EQ(spear.blocked, 1);
	EXPECT_EQ(spear.hits, 0);
	EXPECT_LT(spear.stamina, spear.stamina_before) << "a blocked hit costs stamina";
}

TEST(SpearClass, TheGuardLeavesHisBackOpen) {
	const Met behind = guard_against("z_spear", "player", CMD_LIGHT, "light_1", true);
	EXPECT_EQ(behind.blocked, 0);
	EXPECT_EQ(behind.hits, 1);
}

TEST(SpearClass, PiercingLungeBreaksTheSwordmastersBlock) {
	const Met m = guard_against("player", "z_spear", CMD_SKILL_SQ, "zzzz_sp_pierce");
	EXPECT_EQ(m.broke, 1);
	EXPECT_EQ(m.parried, 0);
}

// The Low Sweep (his heavy) is parked since P1a (#1940): the Whirlwind Sweep is his knockdown.
TEST(SpearClass, TheWhirlKnocksDown) {
	World w = make_world({"z_spear", "dummy"});
	State st = w.snapshot();
	st.actors[0].pos = Vec3{0, 0, 0};
	st.actors[1].pos = Vec3{0, 0, Real(-2.0)};
	w.restore(st);
	press(w, 0, CMD_SKILL_R);
	bool down = false;
	for (int t = 0; t < 400 && !down; ++t) {
		for (const Event &e : step1(w)) {
			down = down || (e.type == EV_HIT && e.actor == 0 && e.reaction == reaction_id(w, "knockdown"));
		}
	}
	EXPECT_TRUE(down);
}

TEST(SpearClass, HisBarBindsOnlyHisSkills) {
	World w = make_world({});
	Loadout mine;
	mine.has_skill_bar = true;
	const char *bar[] = {"zzzz_sp_rise", "zzzz_sp_quake", "zzzz_sp_reap"}; // Q, E, R (P3a)
	for (int s = 0; s < kActiveSlots; ++s) {
		mine.skill_bar[s] = w.data().find_move(bar[s]);
	}
	EXPECT_GE(w.spawn("z_spear", -1, mine), 0) << w.last_error();
	Loadout other;
	other.has_skill_bar = true;
	other.skill_bar[0] = w.data().find_move("zzzz_as_execute");
	EXPECT_EQ(w.spawn("z_spear", -1, other), -1);
	Loadout steal;
	steal.has_skill_bar = true;
	steal.skill_bar[0] = w.data().find_move("zzzz_sp_reap");
	EXPECT_EQ(w.spawn("z_assassin", -1, steal), -1);
}
