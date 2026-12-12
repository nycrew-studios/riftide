// Phase 1 Epic 12 unit tests: 5-rarity compressed budget, 10 Core Perks with strict mobility caps,
// 3 Mythic passives, Death-Only Durability Lives & Gold shatter, Charter 0g infinite starter kit,
// Trios Downed + physical corpse recovery, and Friend Sharing Extracted anti-laundering rules.
#include "combat/perks.h"
#include "combat/phase1_contract.h"
#include "combat/raid.h"
#include "test_util.h"

#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

json phase1_level(bool with_drops = false) {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", with_drops ? "normal" : "test"},
							{"seams",
									json::array({json{{"x", 0}, {"z", -30}}, json{{"x", 30}, {"z", 0}},
											json{{"x", -30}, {"z", 0}}})}}},
	};
}

} // namespace

TEST(Phase1PerksMythicsLives, FiveRaritiesCompressedPowerBudgetAndMobilityCaps) {
	EXPECT_EQ(phase1::rarity_base_permille(phase1::RARITY_COMMON), 1000);
	EXPECT_EQ(phase1::rarity_base_permille(phase1::RARITY_UNCOMMON), 1060);
	EXPECT_EQ(phase1::rarity_base_permille(phase1::RARITY_MAGIC), 1130);
	EXPECT_EQ(phase1::rarity_base_permille(phase1::RARITY_RARE), 1210);
	EXPECT_EQ(phase1::rarity_base_permille(phase1::RARITY_MYTHIC), 1280);

	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(phase1_level().dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;

	// Stack +Move Speed (#3) and +Move Speed after Dodge (#10) across all 5 gear slots.
	Loadout stacked;
	stacked.worn[WORN_WEAPON] = items.find("foundry_blade");
	stacked.worn[WORN_HEAD] = items.find("iron_barbute");
	stacked.worn[WORN_BODY] = items.find("wardens_brigandine");
	stacked.worn[WORN_HANDS] = items.find("wardens_gauntlets");
	stacked.worn[WORN_FEET] = items.find("wardens_sabatons");
	for (int s = WORN_WEAPON; s <= WORN_FEET; ++s) {
		stacked.worn_meta[s].rarity = phase1::RARITY_MYTHIC;
		stacked.worn_meta[s].perks[0] = phase1::PERK_MOVE_SPEED;
		stacked.worn_meta[s].perks[1] = phase1::PERK_MOVE_SPEED_AFTER_DODGE;
		stacked.worn_meta[s].perks[2] = phase1::PERK_MAX_HEALTH;
	}

	const int hero = w.spawn("player", 1, stacked, SpawnSpot{0, 0, 0});
	ASSERT_GE(hero, 0) << w.last_error();
	steps(w, 1);

	// Caps enforced in ActorState per frozen contract.
	EXPECT_EQ(actor(w, hero).perk_move_speed_permille, phase1::kMaxMoveSpeedPerkPermille);
	EXPECT_EQ(actor(w, hero).perk_post_dodge_permille, phase1::kMaxPostDodgeSpeedPermille);
	EXPECT_GT(actor(w, hero).perk_max_health, 0);

	// Verify every perk ID 1..10 returns positive magnitude at Rare rarity.
	for (int pid = phase1::PERK_MAX_HEALTH; pid <= phase1::PERK_MOVE_SPEED_AFTER_DODGE; ++pid) {
		EXPECT_GT(perk_magnitude_for_rarity(pid, phase1::RARITY_RARE), 0) << "perk " << pid;
	}

	// Dodging activates post-dodge speed window bounded by kMaxPostDodgeSpeedTicks.
	press(w, hero, CMD_DODGE_FORWARD);
	steps(w, 2);
	EXPECT_GT(actor(w, hero).post_dodge_speed_ticks, 0);
	EXPECT_LE(actor(w, hero).post_dodge_speed_ticks, phase1::kMaxPostDodgeSpeedTicks);
}

TEST(Phase1PerksMythicsLives, ThreeMythicPassivesAndCharterStarterFallback) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(phase1_level().dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;

	// Charter starter sword is 0g Common infinite fallback with 0 lives tracking.
	const int charter_idx = items.find("charter_sword");
	ASSERT_GE(charter_idx, 0);
	EXPECT_TRUE(items.items[charter_idx].is_charter);
	EXPECT_EQ(items.items[charter_idx].value, 0);
	EXPECT_EQ(items.items[charter_idx].default_lives, 0);

	// Verify Mythic weapons configure all 3 launch Mythic passives.
	EXPECT_EQ(items.items[items.find("mythic_spellblade_greatsword")].mythic_passive_id, phase1::MYTHIC_SPELLBLADE);
	EXPECT_EQ(items.items[items.find("mythic_phantom_bow")].mythic_passive_id, phase1::MYTHIC_PHANTOM_STEP);
	EXPECT_EQ(items.items[items.find("mythic_executioner_staff")].mythic_passive_id, phase1::MYTHIC_RIFT_EXECUTIONER);

	Loadout sb;
	sb.worn[WORN_WEAPON] = items.find("mythic_spellblade_greatsword");
	Loadout ps;
	ps.worn[WORN_WEAPON] = items.find("mythic_phantom_bow");
	Loadout re;
	re.worn[WORN_WEAPON] = items.find("mythic_executioner_staff");
	re.worn_meta[WORN_WEAPON].perks[0] = phase1::PERK_LIFE_ON_KILL;

	const int a_sb = w.spawn("player", 1, sb, SpawnSpot{0, 0, 0});
	const int a_ps = w.spawn("z_archer", 2, ps, SpawnSpot{3.0f, 0, 0});
	const int a_re = w.spawn("wizard", 3, re, SpawnSpot{6.0f, 0, 0});
	ASSERT_GE(a_sb, 0);
	ASSERT_GE(a_ps, 0);
	ASSERT_GE(a_re, 0);
	steps(w, 1);

	EXPECT_NE(actor(w, a_sb).mythic_mask & (1 << phase1::MYTHIC_SPELLBLADE), 0);
	EXPECT_NE(actor(w, a_ps).mythic_mask & (1 << phase1::MYTHIC_PHANTOM_STEP), 0);
	EXPECT_NE(actor(w, a_re).mythic_mask & (1 << phase1::MYTHIC_RIFT_EXECUTIONER), 0);

	// Casting Q primes Spellblade; dodging triggers Phantom Step.
	press(w, a_sb, CMD_SKILL_Q);
	press(w, a_ps, CMD_DODGE_BACK);
	steps(w, 2);
	EXPECT_GT(actor(w, a_sb).spellblade_ticks, 0);
	EXPECT_GT(actor(w, a_ps).phantom_step_ticks, 0);
}

TEST(Phase1PerksMythicsLives, RiftExecutionerIncludesFortyPercentAndRewardsOnlyTheKill) {
	// A finite dummy takes the same projectile in every case and goes directly to KO.
	// Compare with a normal staff to separate the reward from ordinary cooldown ticks.
	struct Shot {
		const char *staff;
		int hp;
		int damage;
		bool reward;
	};
	const char *mythic = "mythic_executioner_staff";
	const Shot shots[] = {
			{"wizard_staff", 1, 28, false},
			{mythic, 401, 36, false}, // 28 at 1.28 power rounds to 36
			{mythic, 400, 45, false}, // 36 with the 25% bonus
			{mythic, 399, 45, false},
			{mythic, 1, 45, true},
	};
	int normal_cooldown = 0;
	for (const Shot &shot : shots) {
		SCOPED_TRACE(std::string(shot.staff) + " hp=" + std::to_string(shot.hp));
		World w = make_custom_world({}, [](json &actors) {
			actors["kinds"]["dummy"]["infinite_hp"] = false;
			actors["kinds"]["dummy"]["max_hp"] = 1000;
		}, {});
		std::string err;
		ASSERT_TRUE(w.load_arena(phase1_level().dump(), err)) << err;
		Loadout kit;
		kit.worn[WORN_WEAPON] = w.raid_data().items.find(shot.staff);
		ASSERT_GE(kit.worn[WORN_WEAPON], 0);
		ASSERT_EQ(w.spawn("wizard", 1, kit), P) << w.last_error();
		ASSERT_EQ(w.spawn("dummy"), D) << w.last_error();
		steps(w, 1);
		face_off(w, 3);
		const int meteor = move_id(w, "wz_meteor");
		const int nova = move_id(w, "wz_nova");
		ASSERT_GE(meteor, 0);
		ASSERT_GE(nova, 0);
		State state = w.snapshot();
		state.actors[D].hp = shot.hp;
		state.actors[P].stamina = 30;
		state.actors[P].stamina_delay = 60;
		state.actors[P].cooldown[meteor] = 180;
		state.actors[P].cooldown[nova] = 60;
		w.restore(state);
		press(w, P, CMD_LIGHT);
		const auto events = steps(w, 16);
		const Event *hit = first(events, EV_HIT, P);
		ASSERT_NE(hit, nullptr);
		EXPECT_EQ(hit->other, D);
		EXPECT_EQ(hit->value, shot.damage);
		EXPECT_EQ(count(events, EV_KO, D), shot.hp == 1 ? 1 : 0);
		const ActorState &caster = actor(w, P);
		if (&shot == &shots[0]) {
			normal_cooldown = caster.cooldown[meteor];
			ASSERT_GT(normal_cooldown, 90);
		}
		EXPECT_EQ(caster.stamina, shot.reward ? 45 : 30);
		EXPECT_EQ(caster.cooldown[meteor], normal_cooldown - (shot.reward ? 90 : 0));
		EXPECT_EQ(caster.cooldown[nova], shot.reward ? 0 : normal_cooldown - 120);
	}
}

TEST(Phase1PerksMythicsLives, DeathOnlyLivesShatterAndFriendSharingExtractedRules) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	ASSERT_TRUE(w.load_arena(phase1_level().dump(), err)) << err;
	const ItemsDef &items = w.raid_data().items;

	// P0 brings 1-life blade (will shatter on death into scrap_gold) + 3-life barbute (drops to 2 lives on corpse).
	// P0 also has a raid-found valuable in Safe Pocket (bag[0]).
	Loadout p0_lo;
	p0_lo.worn[WORN_WEAPON] = items.find("foundry_blade");
	p0_lo.worn_meta[WORN_WEAPON].lives_remaining = 1;
	p0_lo.worn_meta[WORN_WEAPON].max_lives = 3;
	p0_lo.worn[WORN_HEAD] = items.find("iron_barbute");
	p0_lo.worn_meta[WORN_HEAD].lives_remaining = 3;
	p0_lo.worn_meta[WORN_HEAD].max_lives = 3;
	p0_lo.bag[kSafeBagSlot] = items.find("bell_relic");

	Loadout p1_lo;
	p1_lo.worn[WORN_WEAPON] = items.find("charter_sword");

	const int p0 = w.spawn("player", 1, p0_lo, SpawnSpot{0, 0, 0});
	const int p1 = w.spawn("player", 1, p1_lo, SpawnSpot{0, -1.2f, 0});
	ASSERT_GE(p0, 0);
	ASSERT_GE(p1, 0);
	steps(w, 1);

	// Mark P0's safe pocket item as found-in-raid and kill P0 so Safe Pocket returns home non-extracted on death,
	// 1-life foundry_blade shatters into Gold scrap, and 3-life barbute drops to 2 lives on P0's corpse.
	RaidState rs = w.raid_snapshot();
	rs.players[0].bag[kSafeBagSlot].flags |= ITEM_FOUND_IN_RAID;
	rs.players[0].bag[kSafeBagSlot].meta_flags |= ITEM_META_EXTRACTED;
	w.raid_restore(rs);

	// Drop P0 to 0 HP (since ally P1 is alive on team 1, P0 enters Downed first, then gives up).
	ASSERT_TRUE(w.despawn(p0));
	const std::vector<Event> ev = w.drain_events();
	EXPECT_GE(count(ev, EV_ITEM_SHATTER, p0), 1);

	const RaidPlayerState &rp0 = w.raid_state().players[0];
	EXPECT_GT(rp0.scrap_gold, 0);
	EXPECT_EQ(rp0.held[WORN_WEAPON].def, -1) << "shattered 0-life blade removed and converted to scrap";
	EXPECT_EQ(rp0.held[WORN_HEAD].def, items.find("iron_barbute"));
	EXPECT_EQ(rp0.held[WORN_HEAD].lives_remaining, 2) << "death subtracts 1 life";

	ItemRef p0_home[kHeldSlots];
	ASSERT_TRUE(w.raid_result(0, p0_home));
	EXPECT_EQ(p0_home[kWornSlots + kSafeBagSlot].def, items.find("bell_relic"));
	EXPECT_EQ(p0_home[kWornSlots + kSafeBagSlot].meta_flags & ITEM_META_EXTRACTED, 0)
			<< "Safe Pocket recovered on death must stay non-extracted";

	// Friend Sharing Rule: P1 loots P0's Vault-brought barbute off corpse: keeps 2 lives, loses Extracted flag.
	RaidAction open_body;
	open_body.op = RAID_OPEN;
	open_body.place = PLACE_BODY;
	open_body.index = 0;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, p1, open_body));
	steps(w, 400);
	RaidAction take_barbute;
	take_barbute.op = RAID_TAKE;
	take_barbute.place = PLACE_BODY;
	take_barbute.index = 0;
	take_barbute.slot = WORN_HEAD;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, p1, take_barbute));
	steps(w, 2);
	const ItemRef &shared = w.raid_state().players[1].bag[1];
	EXPECT_EQ(shared.def, items.find("iron_barbute"));
	EXPECT_EQ(shared.flags & ITEM_FOUND_IN_RAID, 0) << "Vault-brought friend drop never launders Extracted tag";
	EXPECT_EQ(shared.meta_flags & ITEM_META_EXTRACTED, 0);
}
