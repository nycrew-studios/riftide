// Weapon power by move tag (#1336, gear_tiers.h): a hit takes its attacker's gear power only when its move scales with
// what the weapon in hand powers; the Swordmaster's spells are arcane, so a sword never powers them (decisions.md,
// 2026-11-18). Outside a raid #591's loadouts stand.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

json power_level() {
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

// The raid level, `kind` (actor P) wielding `weapon`, and a dummy (actor D).
World power_world(const char *kind, const char *weapon) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(power_level().dump(), err)) << err;
	Loadout lo;
	lo.worn[WORN_WEAPON] = def_id(weapon);
	EXPECT_EQ(w.spawn(kind, -1, lo), P) << w.last_error();
	EXPECT_EQ(w.spawn("dummy"), D) << w.last_error();
	steps(w, 1);
	w.drain_events();
	return w;
}

} // namespace

TEST(WeaponPower, EveryDamagingPlayerMoveIsTagged) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_EQ(move_def(w, "light_1").scales_with, POWER_MELEE);
	EXPECT_EQ(move_def(w, "zzz_sw_wave").scales_with, POWER_MELEE) << "a sword skill's wave is the sword's";
	EXPECT_EQ(move_def(w, "ember_bolt").scales_with, POWER_ARCANE) << "the Swordmaster's spells are arcane";
	EXPECT_EQ(move_def(w, "staff_1").scales_with, POWER_ARCANE);
	EXPECT_EQ(move_def(w, "zz_bow_1").scales_with, POWER_ARROW);
	EXPECT_EQ(move_def(w, "grunt_slash").scales_with, POWER_NONE) << "a monster's damage_mult is not gear";
	const ItemsDef &items = w.raid_data().items;
	EXPECT_EQ(items.items[items.find("foundry_blade")].powers, POWER_MELEE);
	EXPECT_EQ(items.items[items.find("archer_bow")].powers, POWER_ARROW);
	EXPECT_EQ(items.items[items.find("amethyst_rod")].powers, POWER_ARCANE);
}

TEST(WeaponPower, TheSwordPowersItsLightsNotItsSpells) {
	World w = power_world("player", "foundry_blade");
	EXPECT_EQ(actor(w, P).damage_permille, 1080);
	EXPECT_EQ(w.power_permille(P, move_id(w, "light_1")), 1080);
	EXPECT_EQ(w.power_permille(P, move_id(w, "ember_bolt")), 1000) << "x1.00: a sword never powers a spell";
	EXPECT_EQ(w.power_permille(P, move_id(w, "flame_pillar")), 1000);
	face_off(w, 1.5f);
	press(w, P, CMD_LIGHT);
	const MoveDef &l1 = move_def(w, "light_1");
	const Event *hit = first(steps(w, l1.startup + l1.active + 1), EV_HIT, P);
	ASSERT_NE(hit, nullptr);
	EXPECT_EQ(hit->value, static_cast<int>((int64_t(l1.damage) * 1080 + 500) / 1000)) << "the light at the blade's power";
}

TEST(WeaponPower, AStaffPowersTheStaffChain) {
	World w = power_world("wizard", "amethyst_rod");
	EXPECT_EQ(w.power_permille(P, move_id(w, "staff_1")), 1080);
	EXPECT_EQ(w.power_permille(P, move_id(w, "ember_bolt")), 1080) << "the wizard's spells are the staff's";
	World free = power_world("wizard", "wizard_staff");
	EXPECT_EQ(free.power_permille(P, move_id(free, "staff_1")), 1000) << "the free staff adds nothing";
}

TEST(WeaponPower, OutsideARaidTheLoadoutStands) {
	World w = make_real_world({"player", "dummy"});
	State s = w.snapshot();
	s.actors[P].damage_permille = 1200; // #591's loadout blade
	w.restore(s);
	EXPECT_EQ(w.power_permille(P, move_id(w, "ember_bolt")), 1200) << "the tag is a raid rule";
}

TEST(WeaponPower, ABadTagIsRefusedAtLoad) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json m = json::parse(read_text(poses_path("moves/light_1.json")));
	m["scales_with"] = "fire";
	EXPECT_FALSE(w.load_moves(m.dump(), err));
	EXPECT_NE(err.find("scales_with"), std::string::npos) << err;
	json defs = json::parse(read_text(poses_path("items.json")));
	for (json &e : defs["items"]) {
		if (e["id"] == "arming_sword") {
			e.erase("powers");
		}
	}
	EXPECT_FALSE(w.load_items(defs.dump(), err));
	EXPECT_NE(err.find("powers"), std::string::npos) << err;
}

SCRIPT_CHECK(WeaponPower, ThePowerScriptReplays, "raid_weapon_power.json") {
	std::vector<Event> ev;
	while (r.step()) {
		for (const Event &e : r.last) {
			ev.push_back(e);
		}
	}
	const Event *sword = first(ev, EV_HIT, 0);
	const Event *staff = first(ev, EV_HIT, 1);
	ASSERT_NE(sword, nullptr);
	EXPECT_EQ(sword->value, 45) << "light_1's 42 at the blade's x1.08";
	ASSERT_NE(staff, nullptr) << "the wizard's bolt reaches the dummy";
	EXPECT_EQ(staff->value, 30) << "staff_1's 28 at the staff's x1.08";
}
