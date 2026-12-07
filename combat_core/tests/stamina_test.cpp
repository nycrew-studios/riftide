// Stamina on chord upgrades (#147): the move an upgrade starts pays its cost
// like any start, and a replaced move's cost and regen delay come back.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

// spinning_attack with a stamina cost, Shift + E (SKILL_SE) its chord upgrade of the gap closer (shift_e_chord).
World costly_spin_world(Real cost) {
	json spin = json::parse(read_text(poses_path("moves/spinning_attack.json")));
	spin["stamina_cost"] = cost;
	return make_custom_world({spin}, shift_e_chord, {"player", "dummy"});
}

Real regen_per_tick(const World &w) {
	return w.data().kinds[actor(w, P).kind].stamina_regen_per_s * kDt;
}

int regen_delay(const World &w) {
	return w.data().kinds[actor(w, P).kind].stamina_regen_delay;
}

} // namespace

TEST(Stamina, ChordUpgradeWithoutStaminaIsRefused) {
	World w = costly_spin_world(30);
	face_off(w, 6);
	set_stamina(w, P, 10);
	press(w, P, CMD_SKILL_Q);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "gap_closer"));
	const Real before = actor(w, P).stamina;
	press(w, P, CMD_SKILL_SE);
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_MOVE_UPGRADE), 0);
	ASSERT_EQ(count(ev, EV_DODGE_FAILED, P), 1) << "refused for stamina";
	EXPECT_EQ(first(ev, EV_DODGE_FAILED, P)->move, move_id(w, "spinning_attack"));
	EXPECT_EQ(actor(w, P).move, move_id(w, "gap_closer")) << "the plain skill keeps running";
	EXPECT_FLOAT_EQ(actor(w, P).stamina, before + regen_per_tick(w)) << "nothing paid";
	EXPECT_EQ(actor(w, P).stamina_delay, 0);
	EXPECT_EQ(actor(w, P).stats.dodges_failed, 0) << "not a dodge";
}

TEST(Stamina, ChordUpgradeWithStaminaPays) {
	World w = costly_spin_world(30);
	face_off(w, 6);
	press(w, P, CMD_SKILL_Q);
	step1(w);
	press(w, P, CMD_SKILL_SE);
	auto ev = step1(w);
	ASSERT_EQ(count(ev, EV_MOVE_UPGRADE), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
	const Real max = w.data().kinds[actor(w, P).kind].stamina_max;
	EXPECT_FLOAT_EQ(actor(w, P).stamina, max - 30);
	EXPECT_EQ(actor(w, P).stamina_delay, regen_delay(w));
}

TEST(Stamina, DodgeReplacedBySkillRefundsCostAndRegenDelay) {
	World w = make_custom_world({}, shift_e_chord, {"player", "dummy"});
	face_off(w, 6);
	set_stamina(w, P, 50);
	press(w, P, CMD_DODGE_LEFT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
	const Real cost = move_def(w, "dodge").stamina_cost;
	ASSERT_GT(cost, 0);
	const Real after_dodge = actor(w, P).stamina;
	EXPECT_FLOAT_EQ(after_dodge, 50 + regen_per_tick(w) - cost);
	EXPECT_EQ(actor(w, P).stamina_delay, regen_delay(w));

	press(w, P, CMD_SKILL_SE);
	auto ev = step1(w);
	ASSERT_EQ(count(ev, EV_MOVE_UPGRADE), 1);
	EXPECT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
	EXPECT_FLOAT_EQ(actor(w, P).stamina, after_dodge + cost) << "the dodge's stamina comes back";
	EXPECT_EQ(actor(w, P).stamina_delay, 0) << "and so does regeneration";
	const Real refunded = actor(w, P).stamina;
	step1(w);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, refunded + regen_per_tick(w)) << "regen runs on the next tick";
}

TEST(Stamina, PlainStartStillChecksAndPays) {
	World w = make_world();
	face_off(w, 6);
	set_stamina(w, P, 10);
	press(w, P, CMD_DODGE_LEFT);
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_DODGE_FAILED, P), 1);
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(actor(w, P).stats.dodges_failed, 1);
}
