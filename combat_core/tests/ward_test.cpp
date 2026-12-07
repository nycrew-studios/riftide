// The warded Bellwarden and the Sanctuary bell hold (#1215, ward.cpp) on game/tests/levels/objectives.json: the hold's
// circle is centred at (0, 8) with hold_radius_m 6, the ward is level spawn 0, a grunt_elite asleep at (0, -16).
// Each world here shortens the meter with the tunable raid.objectives.hold_ticks.
#include "repo_dir.h"
#include "test_util.h"

#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kInX = 0; // the hold's centre
constexpr Real kInZ = 8;
constexpr Real kOutZ = -4; // 12 m from it, outside the circle

// Players on the given squads (actors 0..n-1), then the level's monsters: the ward boss is actor n.
World ward_world(const std::vector<int> &teams, int hold_ticks) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/objectives.json"), err)) << err;
	const std::string over = R"({"raid": {"objectives": {"hold_ticks": )" + std::to_string(hold_ticks) + "}}}";
	EXPECT_TRUE(w.load_raid_overrides(over, err)) << err;
	for (int team : teams) {
		EXPECT_GE(w.spawn("player", team), 0) << w.last_error();
	}
	EXPECT_EQ(w.spawn_level(), 1) << w.last_error();
	return w;
}

int progress(const World &w) {
	return w.objectives_state().hold.progress_ticks;
}

int index_of(const std::vector<Event> &ev, int type, uint64_t tick) {
	for (size_t i = 0; i < ev.size(); ++i) {
		if (ev[i].type == type && ev[i].tick == tick) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

} // namespace

TEST(WardTest, WardedNoDamage) {
	World w = ward_world({1}, 1800);
	const int boss = 1;
	ASSERT_EQ(actor(w, boss).level_spawn, 0);
	place(w, boss, 0, -16, 0, 1);
	place(w, P, 0, Real(-14.5), 0, -1); // 1.5 m south of it, facing it
	press(w, P, CMD_LIGHT);
	const std::vector<Event> ev = steps(w, 120);
	const Event *warded = first(ev, EV_WARDED, boss);
	ASSERT_NE(warded, nullptr) << "the light lands on the ward";
	EXPECT_EQ(warded->other, P);
	EXPECT_GE(warded->move, 0) << "the attacker's move";
	EXPECT_EQ(actor(w, boss).hp, actor(w, boss).max_hp) << "warded: no damage";
	EXPECT_EQ(actor(w, boss).wake, WAKE_ASLEEP) << "the hit does not wake it with its group";
	EXPECT_EQ(count(ev, EV_PACK_WOKE), 0);
	EXPECT_EQ(count(ev, EV_KO), 0);
	EXPECT_EQ(w.objectives_state().ward.actor, boss);
	EXPECT_EQ(w.objectives_state().ward.awake, 0);

	// Awake, the same light hurts it.
	ObjectivesState o = w.objectives_snapshot();
	o.ward.awake = 1;
	w.objectives_restore(o);
	place(w, P, 0, Real(-14.5), 0, -1);
	place(w, boss, 0, -16, 0, 1);
	press(w, P, CMD_LIGHT);
	const std::vector<Event> after = steps(w, 120);
	EXPECT_EQ(count(after, EV_WARDED), 0);
	EXPECT_LT(actor(w, boss).hp, actor(w, boss).max_hp) << "awake: the hit takes health";
}

TEST(WardTest, SharedMeterTwoSquads) {
	World w = ward_world({1, 2}, 90);
	place(w, P, kInX, kInZ);
	place(w, D, kInX + 1, kInZ);
	steps(w, 30);
	EXPECT_EQ(progress(w), 30) << "two squads in the circle: no freeze (D2)";
	place(w, P, kInX, kOutZ);
	steps(w, 30);
	EXPECT_EQ(progress(w), 60) << "squad 2 alone keeps filling the one meter";
	place(w, D, kInX + 1, kOutZ);
	place(w, P, kInX, kInZ);
	std::vector<Event> ev = steps(w, 29);
	EXPECT_EQ(progress(w), 89) << "squad 1 back: the same meter, not its own";
	EXPECT_EQ(count(ev, EV_HOLD_DONE), 0);
	ev = steps(w, 1);
	EXPECT_EQ(progress(w), 90);
	const Event *done = first(ev, EV_HOLD_DONE);
	ASSERT_NE(done, nullptr) << "it rings at hold_ticks";
	EXPECT_EQ(done->value, 90);
	EXPECT_FLOAT_EQ(done->x, kInX);
	EXPECT_FLOAT_EQ(done->z, kInZ);
	EXPECT_EQ(w.objectives_state().hold.rung, 1);
	EXPECT_EQ(w.objectives_state().hold.rung_tick, static_cast<int32_t>(w.tick()));

	// Ringing is final: leaving drains nothing and nothing rings again.
	place(w, P, kInX, kOutZ);
	ev = steps(w, 60);
	EXPECT_EQ(progress(w), 90);
	EXPECT_EQ(count(ev, EV_HOLD_DONE), 0);
	EXPECT_EQ(count(ev, EV_WAKE), 0);
}

TEST(WardTest, DrainsEmpty) {
	World w = ward_world({1}, 1800);
	EXPECT_EQ(progress(w), 0);
	steps(w, 10);
	EXPECT_EQ(progress(w), 0) << "the spawn point is outside: nothing fills, nothing goes below 0";
	place(w, P, kInX, kInZ);
	steps(w, 30);
	EXPECT_EQ(progress(w), 30);
	place(w, P, kInX, kOutZ);
	steps(w, 10);
	EXPECT_EQ(progress(w), 20) << "empty, it drains a tick a tick";
	const std::vector<Event> ev = steps(w, 40);
	EXPECT_EQ(progress(w), 0) << "never below 0";
	EXPECT_EQ(count(ev, EV_HOLD_DONE), 0);
	EXPECT_EQ(w.objectives_state().hold.rung, 0);
}

TEST(WardTest, DownedNotCounted) {
	World w = ward_world({1}, 1800);
	const int boss = 1;
	place(w, P, kInX, kInZ);
	place(w, boss, kInX + 2, kInZ, 0, 1); // a monster in the circle never counts
	DownState d = w.down_snapshot();
	const int slot = actor(w, P).player_slot;
	ASSERT_GE(slot, 0);
	d.players[slot].down = 1;
	d.players[slot].pool = 1000000;
	d.ever = 1;
	w.down_restore(d);
	ASSERT_TRUE(w.is_down(P));
	steps(w, 30);
	EXPECT_EQ(progress(w), 0) << "a down player and a monster: nobody present";
	d = w.down_snapshot();
	d.players[slot].down = 0;
	w.down_restore(d);
	steps(w, 5);
	EXPECT_EQ(progress(w), 5) << "standing again, it counts";

	State s = w.snapshot();
	s.actors[P].ko = 1;
	w.restore(s);
	const int before = progress(w);
	steps(w, 1);
	EXPECT_EQ(progress(w), before - 1) << "a KO'd player does not count";
}

TEST(WardTest, WakeEndOfTick) {
	const int boss = 1;
	const auto set_up = [&](World &w) {
		place(w, boss, kInX, kInZ, 0, 1); // the boss moved into the circle (it never counts), the player beside it
		place(w, P, kInX, kInZ + Real(1.5), 0, -1);
		State s = w.snapshot();
		s.hazards[0].active = 1; // a player's hazard and a monster's, both far from bursting
		s.hazards[0].owner = P;
		s.hazards[0].fuse_left = 100000;
		s.hazards[1].active = 1;
		s.hazards[1].owner = boss;
		s.hazards[1].fuse_left = 100000;
		w.restore(s);
		press(w, P, CMD_LIGHT);
	};
	// The tick the light lands on the ward, with a meter that never fills.
	World probe = ward_world({1}, 100000);
	set_up(probe);
	const std::vector<Event> pev = steps(probe, 120);
	const Event *land = first(pev, EV_WARDED, boss);
	ASSERT_NE(land, nullptr);
	const uint64_t h = land->tick;

	// The same run with the meter filling on that tick: the player stands in the circle from tick 1.
	World w = ward_world({1}, static_cast<int>(h));
	set_up(w);
	ASSERT_EQ(w.tick(), 0u);
	const std::vector<Event> ev = steps(w, static_cast<int>(h));
	const int warded = index_of(ev, EV_WARDED, h);
	const int done = index_of(ev, EV_HOLD_DONE, h);
	const int wake = index_of(ev, EV_WAKE, h);
	ASSERT_GE(warded, 0) << "the hit on the wake tick is warded";
	ASSERT_GT(done, warded);
	ASSERT_GT(wake, done) << "the wake applies at the end of the tick";
	EXPECT_EQ(ev[static_cast<size_t>(wake)].actor, boss);
	EXPECT_EQ(actor(w, boss).hp, actor(w, boss).max_hp);
	std::vector<int> tolls;
	for (const Event &e : of_type(ev, EV_TOLL)) {
		EXPECT_EQ(e.tick, h);
		EXPECT_EQ(e.value2, -1);
		tolls.push_back(e.value);
	}
	EXPECT_EQ(tolls, (std::vector<int>{TOLL_HOLD_DONE, TOLL_WAKE}));
	const ObjectivesState &o = w.objectives_state();
	EXPECT_EQ(o.hold.rung, 1);
	EXPECT_EQ(o.hold.rung_tick, static_cast<int32_t>(h));
	EXPECT_EQ(o.ward.awake, 1);
	EXPECT_EQ(o.ward.actor, boss);
	EXPECT_EQ(actor(w, boss).wake, WAKE_AWAKE) << "its group woken";
	EXPECT_EQ(actor(w, boss).leash_target, P);
	EXPECT_EQ(w.state().hazards[0].active, 0) << "the player's hazard is cleared at the wake";
	EXPECT_EQ(w.state().hazards[1].active, 1) << "a monster's is not";
	EXPECT_EQ(o.ward.dead, 0);

	// Its KO sets dead.
	State s = w.snapshot();
	s.actors[boss].ko = 1;
	w.restore(s);
	steps(w, 1);
	EXPECT_EQ(w.objectives_state().ward.dead, 1);
}

TEST(WardTest, NoHealAtHome) {
	World w = ward_world({1}, 1800);
	const int boss = 1;
	ObjectivesState o = w.objectives_snapshot();
	o.ward.awake = 1;
	w.objectives_restore(o);
	const int half = actor(w, boss).max_hp / 2;
	State s = w.snapshot();
	s.actors[boss].hp = half;
	s.actors[boss].wake = WAKE_HOME; // at its spawn point: it arrives on its first free tick
	w.restore(s);
	for (int i = 0; i < 30 && actor(w, boss).wake == WAKE_HOME; ++i) {
		steps(w, 1);
	}
	EXPECT_EQ(actor(w, boss).wake, WAKE_ASLEEP) << "home, it sleeps (the player in its room wakes it next tick)";
	EXPECT_EQ(actor(w, boss).hp, half) << "the ward spawn never heals at home";
}
