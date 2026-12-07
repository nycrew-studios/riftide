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

Loadout in_bag(const char *id) {
	Loadout lo;
	lo.bag[0] = def_id(id);
	return lo;
}

const char *const kHealth50 = R"({"items": {"items": {"hale_pendant_t3": {"stats": {"max_hp_permille": 50}}}}})";
const char *const kStamina10 = R"({"items": {"items": {"wind_pendant_t3": {"stats": {"max_stamina": 10}}}}})";

} // namespace

TEST(Accessories, AHealthNecklaceRaisesThePoolNeverTheValue) {
	World w = acc_world(in_bag("hale_pendant_t3"), kHealth50);
	ASSERT_EQ(actor(w, P).max_hp, 1000);
	set_hp(w, P, 600);
	act(w, op(RAID_EQUIP, PLACE_BAG, 0));
	EXPECT_EQ(actor(w, P).hp, 600) << "never heals";
	EXPECT_EQ(actor(w, P).max_hp, 1050);
	set_hp(w, P, 1040);
	act(w, op(RAID_UNEQUIP, PLACE_WORN, WORN_NECKLACE));
	EXPECT_EQ(actor(w, P).max_hp, 1000);
	EXPECT_EQ(actor(w, P).hp, 1000) << "a smaller pool clamps";
	EXPECT_EQ(w.raid_state().hp_bonus[0], 0);
}

TEST(Accessories, AStaminaNecklaceAndRingAndTheirRegen) {
	World w = acc_world(in_bag("wind_pendant_t3"), kStamina10);
	EXPECT_FLOAT_EQ(w.stamina_max_of(P), 100.0f);
	act(w, op(RAID_EQUIP, PLACE_BAG, 0));
	EXPECT_FLOAT_EQ(w.stamina_max_of(P), 110.0f);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 100.0f) << "a larger pool keeps the current value";
	steps(w, 60);
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 110.0f) << "and recovers into it";
	act(w, op(RAID_UNEQUIP, PLACE_WORN, WORN_NECKLACE));
	EXPECT_FLOAT_EQ(actor(w, P).stamina, 100.0f) << "a smaller pool clamps";

	Loadout ring;
	ring.worn[WORN_RING] = def_id("wind_band_t3"); // 48: 0.48 a second
	World r = acc_world(ring);
	EXPECT_NEAR(r.stamina_regen_of(P), 40.48f, 0.0001f);
}

TEST(Accessories, ManaPieces) {
	Loadout lo;
	lo.worn[WORN_NECKLACE] = def_id("lamp_pendant_t3"); // 24 per mille of the kind's mana
	lo.worn[WORN_RING_2] = def_id("lamp_band_t3");      // 12 per mille of its regen
	World w = acc_world(lo);
	const ActorKindDef &kd = kind_of(w, P);
	EXPECT_NEAR(w.mana_max_of(P), kd.mana_max * 1.024f, 0.0001f);
	EXPECT_NEAR(w.mana_regen_of(P), kd.mana_regen_per_s * 1.012f, 0.0001f);
}

TEST(Accessories, WithoutAccessoriesThePoolsAreTheKinds) {
	World w = acc_world(Loadout{});
	const ActorKindDef &kd = kind_of(w, P);
	EXPECT_EQ(w.stamina_max_of(P), kd.stamina_max);
	EXPECT_EQ(w.stamina_regen_of(P), kd.stamina_regen_per_s);
	EXPECT_EQ(w.mana_max_of(P), kd.mana_max);
	EXPECT_EQ(w.mana_regen_of(P), kd.mana_regen_per_s);
	World court = make_real_world({"player", "dummy"});
	EXPECT_EQ(court.stamina_max_of(P), kind_of(court, P).stamina_max) << "outside a raid";
}

TEST(Accessories, OneStatWithinItsTiersShare) {
	const auto load = [](const std::function<void(json &)> &patch) {
		World w;
		std::string err;
		EXPECT_TRUE(load_real_poses(w, err)) << err;
		json defs = json::parse(read_text(poses_path("items.json")));
		for (json &e : defs["items"]) {
			patch(e);
		}
		return w.load_items(defs.dump(), err) ? std::string() : err;
	};
	EXPECT_EQ(load([](json &) {}), "");
	EXPECT_NE(load([](json &e) {
		if (e["id"] == "hale_pendant_t3") {
			e["stats"]["max_stamina"] = 1;
		}
	}).find("one stat"),
			std::string::npos)
			<< "a two-stat accessory";
	EXPECT_NE(load([](json &e) {
		if (e["id"] == "hale_pendant_t3") {
			e["stats"]["max_hp_permille"] = 9; // T3: 20 x 40 % = 8
		}
	}).find("max_hp_permille"),
			std::string::npos);
	EXPECT_NE(load([](json &e) {
		if (e["id"] == "wardens_brigandine") {
			e["stats"]["max_stamina"] = 1;
		}
	}).find("only a necklace or a ring"),
			std::string::npos);
}

TEST(Accessories, NoRaidChecksumMovesWithoutAHealthPiece) {
	World w = acc_world(in_bag("hale_pendant_t3"), kHealth50);
	const uint64_t before = w.raid_checksum();
	RaidState rs = w.raid_snapshot();
	rs.hp_bonus[3] = 7;
	w.raid_restore(rs);
	EXPECT_NE(w.raid_checksum(), before) << "a health bonus joins the checksum";
	rs.hp_bonus[3] = 0;
	w.raid_restore(rs);
	EXPECT_EQ(w.raid_checksum(), before) << "while every bonus is 0 it hashes as before #1337";
}

SCRIPT_CHECK(Accessories, TheSwapScriptReplays, "raid_accessories.json") {
	const World &w = r.w;
	int hp_before = 0;
	while (r.step()) {
		if (w.tick() == 299) {
			hp_before = actor(w, P).hp;
		}
		if (w.tick() == 300) {
			EXPECT_EQ(actor(w, P).max_hp, 1008) << "the hale pendant's 8 per mille";
			EXPECT_LT(actor(w, P).hp, 1000) << "injured";
			EXPECT_LE(actor(w, P).hp, hp_before) << "never heals";
		} else if (w.tick() == 400) {
			EXPECT_EQ(actor(w, P).max_hp, 1000);
			EXPECT_FLOAT_EQ(w.stamina_max_of(P), 102.0f);
		} else if (w.tick() == 500) {
			EXPECT_FLOAT_EQ(w.stamina_max_of(P), 100.0f);
			EXPECT_LE(actor(w, P).stamina, 100.0f);
		}
	}
	EXPECT_GT(actor(w, P).hp, 0) << "never kills";
}
