// Phase 1 Epic 12 unit tests: Level-1 fixed MOBA kits, retired GUARD/blocking, 9 worn slots,
// Safe Pocket rules, Vision Flares, Smoke Vials, and 4-slot Tactical Belt quick-use.
#include "combat/gadgets.h"
#include "combat/phase1_contract.h"
#include "combat/raid.h"
#include "test_util.h"

#include <algorithm>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

json gadget_arena(bool with_wall = false) {
	json j = {
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "test"},
							{"seams",
									json::array({json{{"x", 0}, {"z", -35}}, json{{"x", 35}, {"z", 0}},
											json{{"x", -35}, {"z", 0}}})}}},
	};
	if (with_wall) {
		j["walls"] = json::array({json{
				{"points", json::array({json::array({-8.0, -3.0}), json::array({8.0, -3.0})})},
				{"closed", false},
				{"radius", 0.4},
				{"blocks_hits", true},
				{"top_y", 2.4},
		}});
	}
	return j;
}

int max_cd_ticks_for_cmd(World &w, int actor_id, int cmd) {
	std::vector<std::string> names;
	w.actor_command_moves(actor_id, cmd, names);
	int best = 0;
	for (const std::string &name : names) {
		for (const MoveDef &m : w.data().moves) {
			if (m.name == name) {
				best = std::max(best, m.cooldown_frames);
			}
		}
	}
	return best;
}

} // namespace

TEST(Phase1KitsGadgets, AllThreeClassesHaveUnlockedLevel1MobaKitsAndRmbHeavyNoGuard) {
	const char *const kKinds[] = {"player", "z_archer", "wizard"};
	for (const char *kind : kKinds) {
		SCOPED_TRACE(kind);
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		ASSERT_TRUE(w.load_arena(gadget_arena().dump(), err)) << err;

		const int hero = w.spawn(kind, 1, Loadout{}, SpawnSpot{0, 0, 0});
		const int target = w.spawn("player", 2, Loadout{}, SpawnSpot{0, -1.5f, 180});
		ASSERT_GE(hero, 0);
		ASSERT_GE(target, 0);
		steps(w, 1);

		for (uint32_t word : actor(w, hero).skill_locked) {
			EXPECT_EQ(word, 0u) << "skill trees retired at Level 1";
		}
		EXPECT_EQ(w.guard_cost_permille(hero), 1000);

		const int q_cd = max_cd_ticks_for_cmd(w, hero, CMD_SKILL_Q);
		const int e_cd = max_cd_ticks_for_cmd(w, hero, CMD_SKILL_E);
		const int r_cd = max_cd_ticks_for_cmd(w, hero, CMD_SKILL_R);
		EXPECT_GE(q_cd, 6 * kTickRate);
		EXPECT_LE(q_cd, 14 * kTickRate);
		EXPECT_GE(e_cd, 6 * kTickRate);
		EXPECT_LE(e_cd, 14 * kTickRate);
		EXPECT_GE(r_cd, 35 * kTickRate);
		EXPECT_LE(r_cd, 60 * kTickRate);

		// Press legacy CMD_GUARD / CMD_HEAVY slot 1: must execute Heavy Attack, never guard mitigation.
		press(w, hero, CMD_HEAVY);
		std::vector<Event> ev = steps(w, 8);
		press(w, hero, CMD_HEAVY_RELEASE);
		std::vector<Event> rel = steps(w, 45);
		ev.insert(ev.end(), rel.begin(), rel.end());
		EXPECT_EQ(count(ev, EV_BLOCKED), 0);
		EXPECT_EQ(count(ev, EV_GUARD_BREAK), 0);
		EXPECT_EQ(actor(w, hero).held & HELD_GUARD, 0);
		EXPECT_GE(count(ev, EV_MOVE_START, hero), 1);

		// Allow full heavy recovery, then verify all Q/E/R skills trigger cleanly without unlocks.
		steps(w, 60);
		for (int skill_cmd : {CMD_SKILL_Q, CMD_SKILL_E, CMD_SKILL_R}) {
			set_stamina(w, hero, w.stamina_max_of(hero));
			press(w, hero, skill_cmd);
			const std::vector<Event> sev = steps(w, 12);
			EXPECT_GE(count(sev, EV_MOVE_START, hero), 1) << "cmd=" << skill_cmd;
			steps(w, 120);
		}
	}
}

TEST(Phase1KitsGadgets, CanonicalNineSlotsAndSafePocketBansWeaponsAndArmor) {
	EXPECT_EQ(kWornSlots, phase1::kCanonicalWornSlots);
	EXPECT_FALSE(safe_kind(ITEM_WEAPON));
	EXPECT_FALSE(safe_kind(ITEM_ARMOUR));
	EXPECT_TRUE(safe_kind(ITEM_POTION));
	EXPECT_TRUE(safe_kind(ITEM_GADGET));
	EXPECT_TRUE(safe_kind(ITEM_VALUABLE));

	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(gadget_arena().dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;

	Loadout bad_weapon;
	bad_weapon.bag[kSafeBagSlot] = items.find("arming_sword");
	EXPECT_LT(w.spawn("player", 1, bad_weapon), 0);

	Loadout bad_armor;
	bad_armor.bag[kSafeBagSlot] = items.find("iron_barbute");
	EXPECT_LT(w.spawn("player", 1, bad_armor), 0);

	Loadout ok;
	ok.worn[WORN_WEAPON] = items.find("charter_sword");
	ok.worn[WORN_HEAD] = items.find("iron_barbute");
	ok.worn[WORN_BODY] = items.find("wardens_brigandine");
	ok.worn[WORN_HANDS] = items.find("wardens_gauntlets");
	ok.worn[WORN_FEET] = items.find("wardens_sabatons");
	ok.worn[WORN_UTILITY] = items.find("healing_potion");
	ok.worn[WORN_UTILITY_2] = items.find("vision_flare");
	ok.worn[WORN_UTILITY_3] = items.find("smoke_vial");
	ok.worn[WORN_UTILITY_4] = items.find("haste_stim");
	ok.bag[kSafeBagSlot] = items.find("vision_flare");
	EXPECT_GE(w.spawn("player", 1, ok), 0) << w.last_error();
}

TEST(Phase1KitsGadgets, VisionFlareSmokeVialAndTacticalBeltWorkDeterministically) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(gadget_arena(false).dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;

	Loadout lo;
	lo.worn[WORN_WEAPON] = items.find("charter_sword");
	lo.worn[WORN_UTILITY] = items.find("healing_potion");
	lo.worn[WORN_UTILITY_2] = items.find("vision_flare");
	lo.worn[WORN_UTILITY_3] = items.find("smoke_vial");
	lo.worn[WORN_UTILITY_4] = items.find("haste_stim");

	const int hero = w.spawn("player", 1, lo, SpawnSpot{0, 0, 0});
	const int enemy = w.spawn("player", 2, Loadout{}, SpawnSpot{0, -6.0f, 180});
	ASSERT_GE(hero, 0);
	ASSERT_GE(enemy, 0);
	steps(w, 1);

	// Use Tactical Belt Smoke Vial (slot index 2 -> WORN_UTILITY_3), thrown 6m north toward enemy.
	RaidAction smoke_act;
	smoke_act.op = RAID_USE_UTILITY;
	smoke_act.place = PLACE_WORN;
	smoke_act.index = WORN_UTILITY_3;
	smoke_act.count = 600;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, hero, smoke_act));
	const std::vector<Event> sev = steps(w, 1);
	EXPECT_GE(count(sev, EV_GADGET, hero), 1);

	Vec3 blocked{};
	EXPECT_FALSE(w.sight_clear_with_gadgets(0, 1.0f, 0, 0, 1.0f, -12.0f, 0.05f, blocked));
	EXPECT_TRUE(w.in_smoke_cloud(0, 1.0f, -6.0f));
	EXPECT_FALSE(w.actor_revealed_by_flare(1, enemy));

	// Wait out 1s utility cooldown, then throw Vision Flare onto the same area: flare pierces smoke!
	steps(w, kDefaultGadgetCooldownTicks);
	RaidAction flare_act;
	flare_act.op = RAID_USE_UTILITY;
	flare_act.place = PLACE_WORN;
	flare_act.index = WORN_UTILITY_2;
	flare_act.count = 600;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, hero, flare_act));
	const std::vector<Event> fev = steps(w, 1);
	EXPECT_GE(count(fev, EV_GADGET, hero), 1);
	EXPECT_TRUE(w.actor_revealed_by_flare(1, enemy));

	// Haste Stim (WORN_UTILITY_4) + Healing Potion (WORN_UTILITY) quick-use ergonomics.
	steps(w, kDefaultGadgetCooldownTicks);
	set_stamina(w, hero, 20.0f);
	RaidAction stim_act;
	stim_act.op = RAID_USE_UTILITY;
	stim_act.place = PLACE_WORN;
	stim_act.index = WORN_UTILITY_4;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, hero, stim_act));
	steps(w, 1);
	EXPECT_GT(actor(w, hero).stim_haste_ticks, 0);
	EXPECT_GT(actor(w, hero).stamina, 50.0f);

	steps(w, kDefaultGadgetCooldownTicks);
	set_hp(w, hero, 400);
	RaidAction heal_act;
	heal_act.op = RAID_USE_UTILITY;
	heal_act.place = PLACE_WORN;
	heal_act.index = WORN_UTILITY;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, hero, heal_act));
	// SPEC-0002: the potion starts the drink; its frame-30 commit begins a regen.
	const std::vector<Event> hev = steps(w, 40);
	EXPECT_GE(count(hev, EV_HEAL, hero), 1);
	steps(w, 60);
	EXPECT_GT(actor(w, hero).hp, 400);

	// Wall occlusion prevents Vision Flare reveal through solid wall at z = -3.
	World walled;
	ASSERT_TRUE(load_real_poses(walled, err)) << err;
	ASSERT_TRUE(walled.load_arena(gadget_arena(true).dump(), err)) << err;
	const int w_hero = walled.spawn("player", 1, lo, SpawnSpot{0, 0, 0});
	const int w_enemy = walled.spawn("player", 2, Loadout{}, SpawnSpot{0, -6.0f, 180});
	ASSERT_GE(w_hero, 0);
	ASSERT_GE(w_enemy, 0);
	steps(walled, 1);
	ASSERT_TRUE(walled.push_raid_action(walled.tick() + 1, w_hero, flare_act));
	steps(walled, 1);
	EXPECT_FALSE(walled.actor_revealed_by_flare(1, w_enemy)) << "wall blocks flare throw/LOS reveal";
}
