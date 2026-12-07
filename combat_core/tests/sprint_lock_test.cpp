// The sprint lock after a hit (P6, #2149; docs/design/new-world-reactions.md, Pablo 2026-12-01 "Yes, 1.0 s"): a hit
// that damages the actor ends its sprint as a reaction does and the sprint cannot start for its kind's
// hit_sprint_lock_frames wall-clock ticks (the player's 60 in poses/balance.json fighters, New World's medium-load
// sprint lock); W held sprints again when it ends, built up from the run. A fully blocked hit deals no damage and
// locks nothing; a kind without the key (0) never locks. These hold whether or not the grunt slash takes the
// player's control (today it starts no reaction on a player; the shrug, A1, keeps it so).
#include "test_util.h"

#include "combat/data.h"

#include <functional>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = D; // the grunt, brainless (grunt_world), spawned second

bool sprinting(const World &w, int a) {
	return (actor(w, a).held & HELD_SPRINTING) != 0;
}

// grunt_world with the player's hit_sprint_lock_frames set to `lock`, or as poses/ has it when `lock` < 0.
World lock_world(int lock = -1) {
	return make_custom_world(
			{},
			[lock](json &a) {
				a["kinds"]["grunt"].erase("brain");
				if (lock >= 0) {
					a["kinds"]["player"]["hit_sprint_lock_frames"] = lock;
				}
			},
			{"player", "grunt"});
}

// The player from (0, 14) running along -Z, then W held to sprint (SPRINT_HOLD) for 25 ticks: at the sprint speed.
// The grunt waits 5 m to the side.
void sprint_off(World &w) {
	place(w, P, 0, 14);
	place(w, G, 5, 14, -1, 0);
	hold(w, P, 0, -1);
	steps(w, 20);
	press(w, P, CMD_SPRINT_HOLD);
	steps(w, 25);
	ASSERT_TRUE(sprinting(w, P));
	ASSERT_EQ(actor(w, P).walk_mps, kind_of(w, P).sprint_speed);
}

// The grunt slashes the player from 1 m ahead of it, put there before every tick until the slash meets the player
// (a hit or a block); then it is put 5 m behind, out of the way. Returns that tick's events.
std::vector<Event> slash(World &w) {
	press(w, G, CMD_LIGHT);
	for (int t = 0; t < 40; ++t) {
		const Vec3 p = actor(w, P).pos;
		place(w, G, p.x, p.z - 1, 0, 1);
		std::vector<Event> ev = step1(w);
		if (count(ev, EV_HIT, G) > 0 || count(ev, EV_BLOCKED, P) > 0) {
			const Vec3 q = actor(w, P).pos;
			place(w, G, q.x, q.z + 5, 0, 1);
			return ev;
		}
	}
	ADD_FAILURE() << "the grunt slash never met the player";
	return {};
}

void lock_data_is_the_issue_s() {
	World w = lock_world();
	EXPECT_EQ(kind_of(w, P).hit_sprint_lock_frames, 60) << "1.0 s, New World's medium load (P6)";
	for (const ActorKindDef &k : w.data().kinds) {
		if (!k.player) {
			EXPECT_EQ(k.hit_sprint_lock_frames, 0) << k.name << ": monsters never lock";
		}
	}
	const json base = authored_actors();
	auto loads = [&](const std::function<void(json &)> &patch) {
		json a = base;
		patch(a["kinds"]["player"]);
		GameData d;
		std::string err;
		return load_actors_json(d, a.dump(), err);
	};
	EXPECT_TRUE(loads([](json &k) { k.erase("hit_sprint_lock_frames"); })) << "absent: 0";
	EXPECT_TRUE(loads([](json &k) { k["hit_sprint_lock_frames"] = 0; }));
	EXPECT_FALSE(loads([](json &k) { k["hit_sprint_lock_frames"] = -1; }));
	EXPECT_FALSE(loads([](json &k) { k["hit_sprint_lock_frames"] = 601; }));
}

// The Done when: dropped to the run on the hit's tick, no sprint for 60 ticks (wall clock, the hit-stop inside
// them), the sprint again with W still held on the 60th tick after the hit, built up from the run.
void lock_a_grunt_slash_stops_the_sprint_for_60_ticks() {
	World w = lock_world();
	sprint_off(w);
	const ActorKindDef &kd = kind_of(w, P);
	const int hp = actor(w, P).hp;
	const std::vector<Event> ev = slash(w);
	ASSERT_EQ(count(ev, EV_HIT, G), 1);
	ASSERT_LT(actor(w, P).hp, hp) << "a damaging hit";
	EXPECT_FALSE(sprinting(w, P)) << "dropped to the run on the hit's tick";
	EXPECT_NE(actor(w, P).held & HELD_SPRINT, 0) << "W still held";
	EXPECT_EQ(actor(w, P).held & HELD_SPRINT_SPENT, 0) << "the hold is not spent";
	EXPECT_EQ(actor(w, P).sprint_lock, kd.hit_sprint_lock_frames);
	for (int t = 1; t < kd.hit_sprint_lock_frames; ++t) {
		step1(w);
		EXPECT_FALSE(sprinting(w, P)) << "tick " << t << " after the hit";
		EXPECT_LE(actor(w, P).walk_mps, kd.run_speed) << "tick " << t << " after the hit";
	}
	step1(w);
	EXPECT_EQ(actor(w, P).sprint_lock, 0);
	EXPECT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(actor(w, P).react_phase, RP_NONE);
	EXPECT_TRUE(sprinting(w, P)) << "the sprint again on the 60th tick, W held";
	EXPECT_LT(actor(w, P).walk_mps, kd.sprint_speed) << "built up, not at once";
	steps(w, 30);
	EXPECT_TRUE(sprinting(w, P));
	EXPECT_EQ(actor(w, P).walk_mps, kd.sprint_speed);
}

// A fully blocked slash (the sword block's chip_permille 0) deals no damage: no lock, and the sprint comes back on
// the first free tick after the guard, as after any move (#217).
void lock_a_blocked_hit_leaves_the_sprint() {
	World w = lock_world();
	sprint_off(w);
	const int hp = actor(w, P).hp;
	press(w, P, CMD_GUARD);
	const std::vector<Event> ev = slash(w);
	ASSERT_EQ(count(ev, EV_BLOCKED, P), 1);
	ASSERT_EQ(count(ev, EV_HIT, G), 0);
	EXPECT_EQ(actor(w, P).hp, hp) << "nothing through the guard";
	EXPECT_EQ(actor(w, P).sprint_lock, 0);
	press(w, P, CMD_GUARD_RELEASE);
	step1(w);
	for (int t = 0; t < 120 && (actor(w, P).move >= 0 || actor(w, P).react_phase != RP_NONE); ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, P).move, -1);
	EXPECT_EQ(actor(w, P).sprint_lock, 0);
	EXPECT_TRUE(sprinting(w, P)) << "the first free tick sprints";
}

// A kind with 0: the slash lands and nothing locks; the sprint is on again by the first free tick after it.
void lock_a_kind_with_0_never_locks() {
	World w = lock_world(0);
	sprint_off(w);
	const int hp = actor(w, P).hp;
	const std::vector<Event> ev = slash(w);
	ASSERT_EQ(count(ev, EV_HIT, G), 1);
	ASSERT_LT(actor(w, P).hp, hp);
	EXPECT_EQ(actor(w, P).sprint_lock, 0);
	for (int t = 0; t < 120 && (actor(w, P).freeze > 0 || actor(w, P).react_phase != RP_NONE); ++t) {
		step1(w);
		EXPECT_EQ(actor(w, P).sprint_lock, 0);
	}
	step1(w);
	EXPECT_EQ(actor(w, P).sprint_lock, 0);
	EXPECT_TRUE(sprinting(w, P)) << "no lock: sprinting once free";
}

} // namespace

TEST(SprintLock, AHitStopsTheSprintForItsKindsFrames) {
	{
		SCOPED_TRACE("SprintLock.DataIsTheIssues");
		lock_data_is_the_issue_s();
	}
	{
		SCOPED_TRACE("SprintLock.AGruntSlashStopsTheSprintFor60Ticks");
		lock_a_grunt_slash_stops_the_sprint_for_60_ticks();
	}
	{
		SCOPED_TRACE("SprintLock.ABlockedHitLeavesTheSprint");
		lock_a_blocked_hit_leaves_the_sprint();
	}
	{
		SCOPED_TRACE("SprintLock.AKindWith0NeverLocks");
		lock_a_kind_with_0_never_locks();
	}
}
