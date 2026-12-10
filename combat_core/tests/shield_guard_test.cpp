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

} // namespace

TEST(ShieldGuard, GuardAndShieldsRetiredRmbPerformsHeavyAttack) {
	World w = guard_world(Loadout{});
	EXPECT_EQ(w.guard_cost_permille(P), 1000);
	press(w, P, CMD_HEAVY);
	std::vector<Event> ev = steps(w, 8);
	press(w, P, CMD_HEAVY_RELEASE);
	std::vector<Event> rel = steps(w, 60);
	ev.insert(ev.end(), rel.begin(), rel.end());
	EXPECT_EQ(count(ev, EV_BLOCKED), 0);
	EXPECT_EQ(count(ev, EV_GUARD_BREAK), 0);
	EXPECT_EQ(actor(w, P).held & HELD_GUARD, 0) << "GUARD blocking retired; RMB triggers heavy attack";
	EXPECT_GE(count(ev, EV_HIT, P), 1);
}

TEST(ShieldGuard, OutsideARaidNothingChanges) {
	World w = make_real_world({"player", "dummy"});
	EXPECT_EQ(w.guard_cost_permille(P), 1000);
}
