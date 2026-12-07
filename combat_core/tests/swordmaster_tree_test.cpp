// End-to-end checks for the production Swordmaster tree's numeric upgrades (skills_v2 P5).
#include "passives_fixture.h"

using namespace combat;
using namespace combat::test;

namespace {

World swordmaster_with(const Kit &kit) {
	World w;
	std::string err;
	EXPECT_TRUE(load_pose_dir(w, poses_path(""), err)) << err;
	EXPECT_EQ(add(w, "player", 1, kit), P);
	return w;
}

} // namespace

TEST(SwordmasterTree, TacticalStrikeRefundsOncePerEnemyAcrossWhirlingBladesHits) {
	World w = swordmaster_with({{"leaping_strike", "whirling_blade", "tactical_strike"}, {"spinning_attack"}});
	ASSERT_EQ(add(w, "dummy", 2), D);
	face_off(w, Real(1.25));
	press(w, P, CMD_SKILL_Q);
	const auto ev = steps(w, 160);
	ASSERT_EQ(hits_by(ev, P).size(), 4u) << "Whirling Blade's four cuts on the Rig v2 clip (#2040)";
	const auto refunds = passive_events(ev, P);
	ASSERT_EQ(refunds.size(), 1u);
	EXPECT_NE(static_cast<uint32_t>(refunds[0].value) & fired_bit(PE_COOLDOWN_REFUND), 0u);
	EXPECT_TRUE(w.passives_state().contacts[P].test(D));
}

TEST(SwordmasterTree, WiderFaultExpandsThePillarsWithoutExpandingTheInnerBlast) {
	World w = swordmaster_with(
			{{"shield_rush", "guard_break", "sovereign_judgement", "wider_fault"}, {"zzz_sw_judgement"}});
	press(w, P, CMD_SKILL_Q);
	const auto ev = steps(w, 80);
	const auto hazards = of_type(ev, EV_HAZARD);
	const auto bursts = of_type(ev, EV_HAZARD_BURST);
	ASSERT_EQ(hazards.size(), 5u);
	ASSERT_EQ(bursts.size(), 5u);
	EXPECT_EQ(hazards[0].detail, 2300);
	EXPECT_EQ(bursts[0].detail, 2300);
	for (size_t i = 1; i < hazards.size(); ++i) {
		EXPECT_NEAR(hazards[i].detail, 2250, 1);
		EXPECT_EQ(bursts[i].detail, hazards[i].detail);
	}
}

TEST(SwordmasterTree, ConcussiveBashKnocksDownAGuardingTarget) {
	World w = swordmaster_with({{"shield_rush", "guard_break", "concussive_bash"}, {"guard_break"}});
	ASSERT_EQ(add(w, "player", 2), D);
	face_off(w, Real(1.6));
	hold(w, D, 0, 0, kPi);
	press(w, D, CMD_GUARD);
	press(w, P, CMD_SKILL_Q);
	const auto ev = steps(w, 50);
	const Event *broken = first(ev, EV_GUARD_BREAK);
	ASSERT_NE(broken, nullptr);
	EXPECT_EQ(broken->reaction, reaction_id(w, "knockdown"));
}
