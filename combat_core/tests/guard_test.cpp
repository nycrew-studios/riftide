// v1: the player's Flexible Combat System kit (Hiran, 2026-11-08), on dev's
// block (#492) since the merge: guard breakers and unblockable moves against
// the block, mana (the spells themselves, aimed since #594, are
// aimed_spells_test.cpp's) and the roll. The block's own rules (hold, no parry,
// stamina, break at 0) are block_test.cpp's. Grunts are driven by push_command,
// their brain taken out of the data.
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D;

json probe(const char *name, const char *vs_guard) {
	json m = probe_move(name, "flinch", 4);
	m["damage"] = 40;
	if (vs_guard != nullptr) {
		m["vs_guard"] = vs_guard;
	}
	return m;
}

// A brainless grunt: LIGHT is its real slash (frame 13, 20 damage); SKILL_Q,
// SKILL_E and DODGE_LEFT are probes that hit anything within 20 m on their first
// frame for 40: a plain one, a guard breaker and an unblockable one.
World guard_world() {
	return make_custom_world({probe("probe_plain", nullptr), probe("probe_break", "break"),
									 probe("probe_unblockable", "unblockable")},
			[](json &a) {
				json &g = a["kinds"]["grunt"];
				g.erase("brain");
				g["commands"]["SKILL_Q"] = json{{"moves", json::array({"probe_plain"})}};
				g["commands"]["SKILL_E"] = json{{"moves", json::array({"probe_break"})}};
				g["commands"]["DODGE_LEFT"] = json{{"moves", json::array({"probe_unblockable"})}};
			},
			{"player", "grunt"});
}

[[maybe_unused]] World brainless() {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"player", "grunt"});
}

// The wizard and a brainless grunt: the spells are the wizard's since the sword player's clean slate (#2062).
World caster() {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, {"wizard", "grunt"});
}

// The block raised and held: waiting on its hold frame, well into the raise.
void raise_guard(World &w) {
	press(w, P, CMD_GUARD);
	steps(w, move_def(w, "block").guard.hold_frame + 14);
	ASSERT_EQ(actor(w, P).move, move_id(w, "block"));
	ASSERT_EQ(actor(w, P).move_frame, move_def(w, "block").guard.hold_frame);
}

void set_mana(World &w, int a, Real mana) {
	State s = w.snapshot();
	s.actors[a].mana = mana;
	w.restore(s);
}

int guard_events(const std::vector<Event> &ev) {
	return count(ev, EV_BLOCKED) + count(ev, EV_PARRIED) + count(ev, EV_GUARD_BREAK);
}

} // namespace

TEST(Guard, AGuardBreakerBreaksIt) {
	World w = guard_world();
	face_off(w, 1.8f);
	raise_guard(w);
	press(w, G, CMD_SKILL_E);
	const std::vector<Event> ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_GUARD_BREAK), 1);
	EXPECT_EQ(guard_events(ev), 1);
	EXPECT_EQ(actor(w, P).reaction, move_def(w, "block").guard.break_reaction);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 0);
	EXPECT_EQ(actor(w, P).hp, kind_of(w, P).max_hp) << "the break itself deals nothing";
}

// A guard breaker breaks a fresh raise too (nothing parries since P2a, #1942).
TEST(Guard, AGuardBreakerBreaksAFreshRaise) {
	World w = guard_world();
	face_off(w, 1.8f);
	press(w, P, CMD_GUARD);
	steps(w, move_def(w, "block").guard.from_frame);
	press(w, G, CMD_SKILL_E);
	const std::vector<Event> ev = steps(w, 2);
	EXPECT_EQ(count(ev, EV_PARRIED), 0);
	EXPECT_EQ(count(ev, EV_GUARD_BREAK), 1);
}

TEST(Guard, UnblockableMovesAndHitsFromBehindLand) {
	{
		World w = guard_world();
		face_off(w, 1.8f);
		raise_guard(w);
		press(w, G, CMD_DODGE_LEFT);
		const std::vector<Event> ev = steps(w, 2);
		EXPECT_EQ(guard_events(ev), 0);
		EXPECT_EQ(count(ev, EV_HIT, G), 1);
		EXPECT_LT(actor(w, P).hp, kind_of(w, P).max_hp);
	}
	{
		World w = guard_world();
		face_off(w, 1.8f);
		raise_guard(w);
		place(w, G, 0, 1.8f, 0, -1); // behind the player, outside the block's front half
		press(w, G, CMD_SKILL_Q);
		const std::vector<Event> ev = steps(w, 2);
		EXPECT_EQ(guard_events(ev), 0);
		EXPECT_EQ(count(ev, EV_HIT, G), 1);
	}
}

// The guard events carry where the blade met the guard: in front of the blocker, toward the attacker.
TEST(Guard, GuardEventsCarryTheContactPoint) {
	World w = guard_world();
	face_off(w, 1.8f);
	raise_guard(w);
	press(w, G, CMD_SKILL_Q);
	const std::vector<Event> ev = steps(w, 2);
	ASSERT_EQ(count(ev, EV_BLOCKED), 1);
	const Event e = *first(ev, EV_BLOCKED);
	EXPECT_NEAR(e.x, actor(w, P).pos.x, 0.01f);
	EXPECT_LT(e.z, actor(w, P).pos.z) << "toward the grunt, ahead (-Z)";
}

TEST(Guard, MovesThatIgnoreTheGuard) {
	World w = make_world();
	EXPECT_EQ(move_def(w, "guard_break").vs_guard, VsGuard::Break);
	EXPECT_EQ(move_def(w, "bell_charge").vs_guard, VsGuard::Break);
	EXPECT_EQ(move_def(w, "bell_slam").vs_guard, VsGuard::Unblockable);
	EXPECT_EQ(move_def(w, "grunt_elite_overhead").vs_guard, VsGuard::Unblockable) << "#492's \"unblockable\": true";
	EXPECT_EQ(move_def(w, "light_1").vs_guard, VsGuard::Block);
	EXPECT_EQ(move_def(w, "grunt_slash").vs_guard, VsGuard::Block);
}

TEST(Mana, SpellsPayManaAndAreRefusedWithoutIt) {
	World w = caster();
	face_off(w, 6.0f);
	EXPECT_FLOAT_EQ(actor(w, P).mana, kind_of(w, P).mana_max);
	press(w, P, CMD_SPELL_1);
	step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "ember_bolt"));
	EXPECT_FLOAT_EQ(actor(w, P).mana, kind_of(w, P).mana_max - move_def(w, "ember_bolt").mana_cost);

	World low = caster();
	face_off(low, 6.0f);
	set_mana(low, P, 10);
	press(low, P, CMD_SPELL_2);
	const std::vector<Event> ev = step1(low);
	EXPECT_EQ(count(ev, EV_MANA_BLOCKED, P), 1);
	EXPECT_EQ(count(ev, EV_MOVE_START, P), 0);
	EXPECT_EQ(actor(low, P).move, -1);
	EXPECT_NEAR(actor(low, P).mana, 10, kind_of(low, P).mana_regen_per_s * kDt + Real(0.01)) << "a refused spell costs nothing (one tick's regeneration)";
}

TEST(Mana, RegeneratesAfterItsDelay) {
	World w = caster();
	face_off(w, 6.0f);
	press(w, P, CMD_SPELL_1);
	step1(w);
	const Real after = actor(w, P).mana;
	const ActorKindDef &kd = kind_of(w, P);
	steps(w, kd.mana_regen_delay - 1);
	EXPECT_FLOAT_EQ(actor(w, P).mana, after) << "nothing back inside the delay";
	steps(w, 61);
	EXPECT_GT(actor(w, P).mana, after + kd.mana_regen_per_s * Real(0.9));
	EXPECT_LT(actor(w, P).mana, after + kd.mana_regen_per_s * Real(1.1));
}

TEST(Roll, CarriesThreeMetresForStaminaAndEvadesInItsIFrames) {
	World w = guard_world();
	place(w, P, 0, 0, 0, -1);
	place(w, G, 0, -1.8f, 0, 1);
	const Real stamina = actor(w, P).stamina;
	press(w, P, CMD_ROLL_BACK);
	step1(w);
	EXPECT_EQ(actor(w, P).move, move_id(w, "roll"));
	EXPECT_FLOAT_EQ(actor(w, P).stamina, stamina - move_def(w, "roll").stamina_cost);
	steps(w, 3);
	press(w, G, CMD_SKILL_Q); // roll frame 5, inside its i-frames
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(count(ev, EV_EVADE, P), 1);
	EXPECT_EQ(count(ev, EV_HIT), 0);
	steps(w, move_def(w, "roll").total());
	const Vec3 p = actor(w, P).pos;
	EXPECT_NEAR(std::sqrt(p.x * p.x + p.z * p.z), 3.33f, 0.1f) << "the Rig v2 sandbox's roll (#2039)";
	EXPECT_GT(p.z, 3.0f) << "rolled back, away from the grunt";
}
