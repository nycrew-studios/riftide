#include "passives_fixture.h"

using namespace combat;
using namespace combat::test;

namespace {

const Kit kRush{{"shield_rush", "improved_rush", "intimidating_rush"}, {"launcher"}};
const Kit kLeap{{"leaping_strike", "final_strike", "cowardly_punishment"}, {"gap_closer"}};
const Kit kDefender{{"shield_rush", "sturdy_grip", "bulwark_recovery", "guard_break", "improved_rush",
							"invigorating_bulwark", "sovereign_judgement", "concussive_bash", "shatterpoint", "retaliation",
							"defensive_training", "final_blow", "immovable"},
		{}};

World swordmaster(const Kit &p = no_passives(), const Kit &d = no_passives()) {
	World w;
	std::string err;
	EXPECT_TRUE(load_pose_dir(w, poses_path(""), err)) << err;
	EXPECT_EQ(add(w, "player", 1, p), P);
	EXPECT_EQ(add(w, "player", 2, d), D);
	face_off(w, Real(1.6));
	return w;
}

const StatusSlot &status(const World &w, int actor, StatusType type) {
	return w.status_state().actors[actor].live[static_cast<int>(type)];
}

Event until_block(World &w, int move = CMD_LIGHT) {
	press(w, P, CMD_GUARD);
	hold(w, D, 0, 0, kPi);
	press(w, D, move);
	for (int i = 0; i < 50; ++i) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_BLOCKED || e.type == EV_GUARD_BREAK) {
				return e;
			}
		}
	}
	ADD_FAILURE() << "attack missed the guard";
	return Event{};
}

} // namespace

TEST(SwordmasterTraits, RushExtendsTravelAndTheLookAhead) {
	World base = swordmaster(no_passives({"launcher"}));
	World up = swordmaster(kRush);
	for (World *w : {&base, &up}) {
		face_off(*w, Real(5.6));
	}
	EXPECT_FALSE(base.would_hit(P, move_id(base, "launcher"), 0));
	EXPECT_TRUE(up.would_hit(P, move_id(up, "launcher"), 0));
	for (World *w : {&base, &up}) {
		face_off(*w, Real(10));
		press(*w, P, CMD_SKILL_Q);
		steps(*w, 90);
	}
	EXPECT_NEAR(actor(base, P).pos.z - actor(up, P).pos.z, Real(1.5), Real(0.001));
}

TEST(SwordmasterTraits, AnOrdinaryBlockRestartsRegenSooner) {
	World base = swordmaster();
	World w = swordmaster(kDefender);
	ASSERT_EQ(until_block(base).type, EV_BLOCKED);
	ASSERT_EQ(until_block(w).type, EV_BLOCKED);
	EXPECT_EQ(actor(base, P).stamina_delay - actor(w, P).stamina_delay, 18);
	ASSERT_EQ(status(w, P, StatusType::Fortify).permille, 0);
	step1(w);
	EXPECT_EQ(status(w, P, StatusType::Fortify).permille, 100);
	EXPECT_EQ(status(w, P, StatusType::Fortify).expires, w.tick() + 180);
}

TEST(SwordmasterTraits, ImmovableSavesAnExhaustedBlockOnACooldown) {
	World w = swordmaster(kDefender);
	set_stamina(w, P, 5);
	const Event first_block = until_block(w);
	ASSERT_EQ(first_block.type, EV_BLOCKED);
	EXPECT_EQ(actor(w, P).stamina, Real(1));
	EXPECT_EQ(w.passives_state().actors[P].guard_save_ready, first_block.tick + 900);
	steps(w, 80);
	face_off(w, Real(1.6));
	set_stamina(w, P, 5);
	EXPECT_EQ(until_block(w).type, EV_GUARD_BREAK);
	steps(w, 900);
	face_off(w, Real(1.6));
	set_stamina(w, P, 5);
	EXPECT_EQ(until_block(w).type, EV_BLOCKED);
	EXPECT_EQ(actor(w, P).stamina, Real(1));
}

TEST(SwordmasterTraits, GuardBreakStillBreaksImmovable) {
	World w = swordmaster(kDefender);
	EXPECT_EQ(until_block(w, CMD_SKILL_E).type, EV_GUARD_BREAK);
	EXPECT_EQ(w.passives_state().actors[P].guard_save_ready, 0);
}

TEST(SwordmasterStatuses, LeapingStrikeAppliesSlowOnTheNextTick) {
	World w = swordmaster(kLeap);
	press(w, P, CMD_SKILL_Q);
	const Event *hit = nullptr;
	std::vector<Event> ev;
	for (int i = 0; i < 50 && hit == nullptr; ++i) {
		ev = step1(w);
		hit = first(ev, EV_HIT);
	}
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(status(w, D, StatusType::Slow).permille, 0);
	step1(w);
	EXPECT_EQ(status(w, D, StatusType::Slow).permille, 300);
	EXPECT_EQ(status(w, D, StatusType::Slow).expires, w.tick() + 180);
	const auto move_away = [](World &world) {
		hold(world, D, 1, 0);
		steps(world, 60);
		return actor(world, D).walk_mps;
	};
	World clear = w;
	clear.status_restore(StatusState{});
	EXPECT_NEAR(move_away(w), move_away(clear) * Real(0.7), Real(0.001));
	steps(w, 120);
	EXPECT_EQ(status(w, D, StatusType::Slow).permille, 0);
}

TEST(SwordmasterStatuses, FortifyReducesTheNextUnblockedHitAndExpires) {
	World w = swordmaster(kDefender);
	ASSERT_EQ(until_block(w).type, EV_BLOCKED);
	press(w, P, CMD_GUARD_RELEASE);
	steps(w, 50);
	const auto strike = [](World &world) {
		face_off(world, Real(1.6));
		hold(world, D, 0, 0, kPi);
		press(world, D, CMD_LIGHT);
		return steps(world, 60);
	};
	const auto protected_hit = strike(w);
	ASSERT_NE(first(protected_hit, EV_HIT), nullptr);
	EXPECT_EQ(first(protected_hit, EV_HIT)->value, scaled(move_def(w, "light_1").damage, 900));
	steps(w, 180);
	ASSERT_EQ(status(w, P, StatusType::Fortify).permille, 0);
	const auto bare_hit = strike(w);
	ASSERT_NE(first(bare_hit, EV_HIT), nullptr);
	EXPECT_EQ(first(bare_hit, EV_HIT)->value, move_def(w, "light_1").damage);
}
