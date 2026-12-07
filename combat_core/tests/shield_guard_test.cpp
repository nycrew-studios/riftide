// Shield guard efficiency (#1338, gear_tiers.h): the shield in hand lowers a blocked hit's stamina cost by its
// stats.guard_permille, in a raid only; the timing and the guard break's rule stay.
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt, spawned second

json guard_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"player_start", {{"x", 0}, {"z", 0}, {"yaw_deg", 0}}},
			{"raid",
					{{"preset", "normal"},
							{"seams", json::array({json{{"x", 0}, {"z", -60}}, json{{"x", 60}, {"z", 0}}, json{{"x", -60}, {"z", 0}}})}}},
	};
}

// The raid level, the player on `lo` (actor P) and a brainless grunt (actor G) 1.6 m ahead facing it.
World guard_world(const Loadout &lo) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["grunt"].erase("brain");
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	EXPECT_TRUE(w.load_arena(guard_level().dump(), err)) << err;
	EXPECT_EQ(w.spawn("player", -1, lo), P) << w.last_error();
	EXPECT_EQ(w.spawn("grunt"), G) << w.last_error();
	steps(w, 1);
	place(w, P, 0, 0, 0, -1);
	place(w, G, 0, -1.6f, 0, 1);
	w.drain_events();
	return w;
}

int shield_def() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	return w.raid_data().items.find("foundry_shield");
}

Loadout shielded() {
	Loadout lo;
	lo.worn[WORN_SHIELD] = shield_def();
	return lo;
}

// P raises its guard and holds it, then the grunt slashes once: the events up to its hit. With `stamina`, P's
// stamina is set to it the tick before the hit (a tick's regen, 0.67, comes on top).
std::vector<Event> blocked_slash(World &w, Real stamina = -1) {
	press(w, P, CMD_GUARD);
	steps(w, 40);
	press(w, G, CMD_LIGHT);
	std::vector<Event> ev = steps(w, move_def(w, "grunt_slash").first_active() - 1);
	if (stamina >= 0) {
		set_stamina(w, P, stamina);
	}
	for (const Event &e : steps(w, 1)) {
		ev.push_back(e);
	}
	return ev;
}

json items_json() {
	return json::parse(read_text(poses_path("items.json")));
}

json &item_in(json &defs, const char *id) {
	for (json &e : defs["items"]) {
		if (e["id"] == id) {
			return e;
		}
	}
	ADD_FAILURE() << id;
	return defs["items"][0];
}

std::string load_error(const json &defs) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	return w.load_items(defs.dump(), err) ? "" : err;
}

} // namespace

TEST(ShieldGuard, TheFoundryShieldSaves6PercentOfABlock) {
	World bare = guard_world(Loadout{});
	ASSERT_EQ(count(blocked_slash(bare), EV_BLOCKED), 1);
	const Real max = kind_of(bare, P).stamina_max;
	EXPECT_FLOAT_EQ(max - actor(bare, P).stamina, 13.0f) << "20 x 0.65";

	World shield = guard_world(shielded());
	EXPECT_EQ(shield.guard_cost_permille(P), 940);
	ASSERT_EQ(count(blocked_slash(shield), EV_BLOCKED), 1);
	EXPECT_NEAR(max - actor(shield, P).stamina, 12.22f, 0.001f) << "20 x 0.65 x 0.94";
}

TEST(ShieldGuard, WithTheShieldTheGuardBreaksLater) {
	World bare = guard_world(Loadout{});
	EXPECT_EQ(count(blocked_slash(bare, 12.0f), EV_GUARD_BREAK), 1) << "about 12.67 stamina cannot pay 13";
	World shield = guard_world(shielded());
	const std::vector<Event> ev = blocked_slash(shield, 12.0f);
	EXPECT_EQ(count(ev, EV_GUARD_BREAK), 0) << "it pays 12.22";
	EXPECT_EQ(count(ev, EV_BLOCKED), 1);
}

TEST(ShieldGuard, OutsideARaidNothingChanges) {
	World w = make_real_world({"player", "dummy"});
	EXPECT_EQ(w.guard_cost_permille(P), 1000);
}

TEST(ShieldGuard, AGuardIsAShieldsAndWithinItsTier) {
	EXPECT_EQ(load_error(items_json()), "");
	json defs = items_json();
	item_in(defs, "foundry_shield")["stats"]["guard_permille"] = 61;
	EXPECT_NE(load_error(defs).find("guard_permille"), std::string::npos) << "tier 3 saves at most 6 %";
	defs = items_json();
	item_in(defs, "wardens_brigandine")["stats"]["guard_permille"] = 10;
	EXPECT_NE(load_error(defs).find("only a shield"), std::string::npos);
}

SCRIPT_CHECK(ShieldGuard, TheShieldScriptReplays, "raid_guard_shield.json") {
	std::vector<Event> ev;
	while (r.step()) {
		for (const Event &e : r.last) {
			ev.push_back(e);
		}
	}
	EXPECT_EQ(count(ev, EV_BLOCKED, P), 13) << "every slash in 900 ticks is blocked";
	EXPECT_EQ(count(ev, EV_GUARD_BREAK, P), 0) << "the regen between slashes keeps the guard up";
	EXPECT_EQ(count(ev, EV_HIT), 0);
}
