// The passive module's conditions (skills_v2 step 7, docs/research/skill-loadout.md 6.2, P4c): every condition a
// damage_bonus_permille mod can hold flips its hit, on and off, against the same hit without a learned set. The
// conditions passives_test.cpp already flips (self_hp_above, target_hp_below, target_in_reaction, from_behind,
// within_after; stacks_* in passives_triggers_test.cpp) are not repeated; self_guarding moves the walk speed there.
// Each node here is a tt_c_* passive of the test tree (combat_core/tests/data/skills/test_tree.json) worth +100.
#include "passives_fixture.h"

#include <cmath>
#include <functional>
#include <string>

using namespace combat;
using namespace combat::test;

namespace {

using Prep = std::function<void(World &)>;

// P's first light_1 damage on D in a duel built by `make` with P's kit; `setup` runs before the press.
int light_hit(const std::function<World(const Kit &)> &make, const Kit &k, const Prep &setup = nullptr) {
	World w = make(k);
	if (setup) {
		setup(w);
	}
	press(w, P, CMD_LIGHT);
	return first_hit(w, P);
}

World plain_duel(const Kit &k) {
	return duel(k);
}

// The node's hit against today's: +100 permille when `on`, today's number otherwise.
void expect_flip(const std::string &node, bool on, const Prep &setup = nullptr,
		const std::function<World(const Kit &)> &make = plain_duel) {
	SCOPED_TRACE(node + (on ? ": on" : ": off"));
	const int base = light_hit(make, no_passives(), setup);
	ASSERT_GT(base, 0);
	EXPECT_EQ(light_hit(make, Kit{{node}, {}}, setup), on ? scaled(base, 1100) : base);
}

void set_mana(World &w, int a, Real mana) {
	State s = w.snapshot();
	s.actors[a].mana = mana;
	w.restore(s);
}

// D `dist` metres ahead of P (face to face).
Prep at(Real dist) {
	return [dist](World &w) { face_off(w, dist); };
}

// The player kind without a combat stance (actors.json's combat_stance_ticks absent = never in combat).
World stanceless_duel(const Kit &k) {
	World w = tree_world({}, [](json &a) { a["kinds"]["player"].erase("combat_stance_ticks"); });
	EXPECT_EQ(add(w, "player", 1, k), P);
	EXPECT_EQ(add(w, "player", 2, no_passives()), D);
	face_off(w, Real(1.6));
	return w;
}

// The distance (mm, XZ) from P to D on the tick P's light_1 lands, D starting `dist` ahead.
int hit_distance_mm(Real dist) {
	World w = duel(no_passives());
	face_off(w, dist);
	press(w, P, CMD_LIGHT);
	for (int n = 0; n < 90; ++n) {
		const Vec3 p = actor(w, P).pos;
		const Vec3 d = actor(w, D).pos;
		for (const Event &e : step1(w)) {
			if (e.type == EV_HIT && e.actor == P) {
				const Real dx = d.x - p.x;
				const Real dz = d.z - p.z;
				return static_cast<int>(std::sqrt(dx * dx + dz * dz) * Real(1000));
			}
		}
	}
	ADD_FAILURE() << "light_1 never landed from " << dist << " m";
	return -1;
}

} // namespace

TEST(PassiveConditions, SelfHpBelow) {
	expect_flip("tt_c_self_low", false);
	expect_flip("tt_c_self_low", true, [](World &w) { set_hp(w, P, actor(w, P).max_hp * 4 / 10); });
	expect_flip("tt_c_self_low", false, [](World &w) { set_hp(w, P, actor(w, P).max_hp / 2); });  // at 500: not below
}

TEST(PassiveConditions, SelfManaAbove) {
	World w = duel(no_passives());
	ASSERT_GT(w.mana_max_of(P), Real(0)) << "the player kind has a mana pool";
	ASSERT_EQ(actor(w, P).mana, w.mana_max_of(P)) << "it spawns with a full pool";
	expect_flip("tt_c_mana", true);
	expect_flip("tt_c_mana", false, [](World &x) { set_mana(x, P, x.mana_max_of(P) / 10); });
}

TEST(PassiveConditions, SelfStaminaFull) {
	World w = duel(no_passives());
	ASSERT_EQ(move_def(w, "light_1").stamina_cost, Real(0)) << "light_1 spends no stamina: it lands at a full pool";
	expect_flip("tt_c_fresh", true);
	expect_flip("tt_c_fresh", false, [](World &x) { set_stamina(x, P, x.stamina_max_of(P) / 2); });
}

TEST(PassiveConditions, TargetHpAbove) {
	expect_flip("tt_c_target_high", true);
	expect_flip("tt_c_target_high", true, [](World &w) { set_hp(w, D, actor(w, D).max_hp * 8 / 10); });  // at 800: at the threshold holds
	expect_flip("tt_c_target_high", false, [](World &w) { set_hp(w, D, actor(w, D).max_hp / 2); });
}

TEST(PassiveConditions, TargetGuarding) {
	// D raises its guard, then is turned away from P: the guard covers its front, so P's cut from behind lands on a
	// guarding target.
	const Prep guarding = [](World &w) {
		press(w, D, CMD_GUARD);
		steps(w, 3);
		place(w, D, 0, Real(-1.6), 0, -1);
	};
	const Prep turned = [](World &w) { place(w, D, 0, Real(-1.6), 0, -1); };
	expect_flip("tt_c_target_guard", true, guarding);
	expect_flip("tt_c_target_guard", false, turned);
}

TEST(PassiveConditions, DistanceAboveAndBelow) {
	// The node's threshold sits between where light_1 lands from close in and from its far reach.
	const int near_mm = hit_distance_mm(Real(0.9));
	const int far_mm = hit_distance_mm(Real(1.6));
	ASSERT_LT(near_mm, 1200) << "from 0.9 m it lands under the nodes' 1200 mm";
	ASSERT_GT(far_mm, 1200) << "from 1.6 m it lands past the nodes' 1200 mm";
	expect_flip("tt_c_far", true, at(Real(1.6)));
	expect_flip("tt_c_far", false, at(Real(0.9)));
	expect_flip("tt_c_near", true, at(Real(0.9)));
	expect_flip("tt_c_near", false, at(Real(1.6)));
}

TEST(PassiveConditions, InCombatAndOutOfCombat) {
	// An attack starts the combat stance (#497), so a light_1 hit is always in combat; a player kind with no stance is
	// never in combat.
	expect_flip("tt_c_in_combat", true);
	expect_flip("tt_c_in_combat", false, nullptr, stanceless_duel);
	expect_flip("tt_c_out_combat", false);
	expect_flip("tt_c_out_combat", true, nullptr, stanceless_duel);
}
