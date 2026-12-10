// Accessories (#1337, gear_tiers.h, gear_tiers.cpp): a necklace or a ring adds health, stamina or mana; a larger pool
// keeps the current value, a smaller one clamps it; a swap never heals and never kills. The +5 % and +10 pieces here
// are the T3 pieces with tuning overrides (an override may pass a tier's cap), so the numbers are the design's.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

json acc_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -60}}, json{{"x", 60}, {"z", 0}}, json{{"x", -60}, {"z", 0}}})}}},
	};
}

int def_id(const char *id) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	return w.raid_data().items.find(id);
}

// The raid level under `tuning` (an override file), the player on `lo` (actor P).
World acc_world(const Loadout &lo, const std::string &tuning = "") {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(acc_level().dump(), err)) << err;
	if (!tuning.empty()) {
		EXPECT_TRUE(w.load_raid_overrides(tuning, err)) << err;
	}
	EXPECT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	steps(w, 1);
	w.drain_events();
	return w;
}

RaidAction op(int what, int place, int index) {
	RaidAction a;
	a.op = what;
	a.place = place;
	a.index = index;
	return a;
}

void act(World &w, const RaidAction &a) {
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, P, a));
	ASSERT_NE(first(steps(w, 1), EV_ITEM, P), nullptr);
}

} // namespace

TEST(Accessories, LegacyAccessoriesRetiredAndHealthPerkRaisesPoolNeverValue) {
	Loadout lo;
	lo.bag[1] = def_id("iron_barbute");
	lo.bag_meta[1].perks[0] = phase1::PERK_MAX_HEALTH;
	lo.bag_meta[1].rarity = phase1::RARITY_RARE; // +8 HP (compressed Phase 1 perk table)
	World w = acc_world(lo);
	ASSERT_EQ(actor(w, P).max_hp, 1000);
	set_hp(w, P, 600);
	act(w, op(RAID_EQUIP, PLACE_BAG, 1));
	EXPECT_EQ(actor(w, P).hp, 600) << "never heals";
	EXPECT_EQ(actor(w, P).max_hp, 1008);
	set_hp(w, P, 1004);
	act(w, op(RAID_UNEQUIP, PLACE_WORN, WORN_HEAD));
	EXPECT_EQ(actor(w, P).max_hp, 1000);
	EXPECT_EQ(actor(w, P).hp, 1000) << "a smaller pool clamps";
	EXPECT_EQ(w.raid_state().hp_bonus[0], 0);
	EXPECT_EQ(worn_accessory_sum(w.raid_data().items, w.raid_state().players[0].worn, 0), 0);
}

TEST(Accessories, StaminaAndRegenPerksAdjustPoolsAndRegen) {
	Loadout lo;
	lo.bag[1] = def_id("iron_barbute");
	lo.bag_meta[1].perks[0] = phase1::PERK_STAMINA_MAX;
	lo.bag_meta[1].rarity = phase1::RARITY_RARE; // +11 stamina (compressed Phase 1 perk table)
	World w = acc_world(lo);
	EXPECT_FLOAT_EQ(w.stamina_max_of(P), 100.0f);
	act(w, op(RAID_EQUIP, PLACE_BAG, 1));
	EXPECT_FLOAT_EQ(w.stamina_max_of(P), 111.0f);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 100.0f) << "a larger pool keeps the current value";
	steps(w, 60);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 111.0f) << "and recovers into it";
	act(w, op(RAID_UNEQUIP, PLACE_WORN, WORN_HEAD));
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 100.0f) << "a smaller pool clamps";

	Loadout regen;
	regen.worn[WORN_HEAD] = def_id("iron_barbute");
	regen.worn_meta[WORN_HEAD].perks[0] = phase1::PERK_STAMINA_REGEN;
	regen.worn_meta[WORN_HEAD].rarity = phase1::RARITY_RARE; // +160 centi -> +1.60/s
	World r = acc_world(regen);
	EXPECT_NEAR(r.stamina_regen_of(P), kind_of(r, P).stamina_regen_per_s + 1.60f, 0.001f);
}

TEST(Accessories, WithoutPerksPoolsAreTheKinds) {
	World w = acc_world(Loadout{});
	const ActorKindDef &kd = kind_of(w, P);
	EXPECT_EQ(w.stamina_max_of(P), kd.stamina_max);
	EXPECT_EQ(w.stamina_regen_of(P), kd.stamina_regen_per_s);
	EXPECT_EQ(w.mana_max_of(P), kd.mana_max);
	EXPECT_EQ(w.mana_regen_of(P), kd.mana_regen_per_s);
	World court = make_real_world({"player", "dummy"});
	EXPECT_EQ(court.stamina_max_of(P), kind_of(court, P).stamina_max) << "outside a raid";
}

TEST(Accessories, NoRaidChecksumMovesWithoutAHealthBonus) {
	World w = acc_world(Loadout{});
	const uint64_t before = w.raid_checksum();
	RaidState rs = w.raid_snapshot();
	rs.hp_bonus[3] = 7;
	w.raid_restore(rs);
	EXPECT_NE(w.raid_checksum(), before) << "a health bonus joins the checksum";
	rs.hp_bonus[3] = 0;
	w.raid_restore(rs);
	EXPECT_EQ(w.raid_checksum(), before) << "while every bonus is 0 it hashes smoothly";
}
