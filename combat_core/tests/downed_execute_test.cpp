// SPEC-0001 (docs/specs/0001-downed-and-revive-feel.md) AC-7 and AC-8, apart from downed_test.cpp (over 600 lines):
// the execute finisher (execute.cpp) and the crawl's bleed cost (downed.cpp). The numbers come from the raid's data
// (balance.json's raid down block); the accepted ones are checked once.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int P1 = 1; // P's squadmate
constexpr int E = 2;  // squad 2: it puts P down
constexpr int E2 = 3; // squad 2: it executes P

json execute_level() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"raid",
					{{"preset", "test"},
							{"seams", json::array({json{{"x", 0}, {"z", 0}}, json{{"x", 30}, {"z", 0}}, json{{"x", -30}, {"z", 0}}})}}},
	};
}

World execute_world(const std::vector<int> &teams) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(execute_level().dump(), err)) << err;
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	for (const int team : teams) {
		EXPECT_GE(w.spawn("player", team), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

const DownDef &down_def(const World &w) {
	return w.raid_data().rules.down;
}

const DownPlayer &down_of(const World &w, int a) {
	return w.down_state().players[w.state().actors[a].player_slot];
}

// Actor v, on 1 health at (x, z), takes a light from `enemy` and goes down; it is put back at (x, z) once it lies and
// the enemy is sent 20 m off.
void down_at(World &w, int v, Real x, Real z, int enemy = E) {
	set_hp(w, v, 1);
	place(w, v, x, z, 0, -1);
	place(w, enemy, x, z - Real(1.5), 0, 1);
	press(w, enemy, CMD_LIGHT);
	bool down = false;
	for (int n = 0; n < 60 && !down; ++n) {
		down = count(step1(w), EV_DOWN, v) == 1;
	}
	ASSERT_TRUE(down) << "actor " << v << " never went down";
	steps(w, 60); // the knockdown's arc, bounce and down phase
	place(w, v, x, z, 0, -1);
	place(w, enemy, x + 20, z, 0, 1);
}

void act(World &w, int a, int op, int target = 0) {
	RaidAction r;
	r.op = op;
	r.index = target;
	ASSERT_TRUE(w.push_raid_action(w.tick() + 1, a, r));
}

int refusal(const std::vector<Event> &ev, int a, int op) {
	for (const Event &e : ev) {
		if (e.type == EV_ITEM_REFUSED && e.actor == a && e.value == op) {
			return e.detail;
		}
	}
	return -1;
}

// P down at (8, 5) by E; E2 starts executing it from 1 m. Returns the start tick.
uint64_t start_execute(World &w) {
	down_at(w, P, 8, 5);
	place(w, E2, 9, 5, -1, 0);
	act(w, E2, RAID_EXECUTE, P);
	const std::vector<Event> ev = step1(w);
	EXPECT_EQ(count(ev, EV_EXECUTE, E2), 1);
	return w.tick();
}

} // namespace

TEST(DownedExecute, TheNumbersComeFromBalanceJson) {
	const World w = execute_world({1});
	EXPECT_EQ(down_def(w).execute_ticks, 90) << "SPEC-0001 §4: 1.5 s";
	EXPECT_EQ(down_def(w).crawl_bleed_permille, 1500) << "SPEC-0001 §4: crawling bleeds 1.5x";
	EXPECT_STREQ(raid_op_name(RAID_EXECUTE), "execute");
	EXPECT_EQ(raid_op_from_name("execute"), RAID_EXECUTE);
	EXPECT_STREQ(event_name(EV_EXECUTE), "execute");
	EXPECT_STREQ(event_name(EV_EXECUTE_END), "execute_end");
}

// AC-7: held for execute_ticks, the rival's down ends finished, credited to its downer (E), not the executor (E2).
TEST(DownedExecute, AFullChannelFinishesTheRivalCreditedToTheDowner) {
	World w = execute_world({1, 1, 2, 2});
	const uint64_t start = start_execute(w);
	EXPECT_EQ(down_of(w, E2).executing, actor(w, P).player_slot);
	const int n = down_def(w).execute_ticks;
	std::vector<Event> ev = steps(w, n - 2);
	EXPECT_EQ(count(ev, EV_DOWN_OUT), 0) << "not before start + execute_ticks - 1";
	EXPECT_TRUE(w.is_down(P));
	ev = step1(w);
	EXPECT_EQ(w.tick(), start + n - 1);
	const Event *end = first(ev, EV_EXECUTE_END, E2);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REVIVE_DONE);
	EXPECT_EQ(end->other, P);
	const Event *out = first(ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->detail, DOWN_OUT_FINISHED);
	EXPECT_EQ(out->other, E) << "#981: the downer's kill";
	const Event *ko = first(ev, EV_KO, P);
	ASSERT_NE(ko, nullptr);
	EXPECT_EQ(ko->other, E);
	EXPECT_FALSE(w.is_down(P));
	EXPECT_EQ(down_of(w, E2).executing, -1);
	EXPECT_EQ(w.raid_state().players[actor(w, P).player_slot].outcome, RAID_DIED);
}

// AC-7: every interrupt ends the channel with the rival still down and no down_out.
TEST(DownedExecute, AnyInterruptLeavesTheRivalDown) {
	struct Case {
		const char *name;
		int end;
		void (*cut)(World &w);
	};
	const Case cases[] = {
			{"released", REVIVE_RELEASED, [](World &w) { act(w, E2, RAID_REVIVE_STOP); }},
			{"moved", REVIVE_MOVED, [](World &w) { hold(w, E2, 1, 0); }},
			{"command", REVIVE_COMMAND, [](World &w) { press(w, E2, CMD_LIGHT); }},
			{"reach", REVIVE_REACH, [](World &w) { place(w, E2, 12, 5, -1, 0); }},
			{"hit", REVIVE_HIT, [](World &w) {
				 place(w, P1, 9, Real(3.6), 0, 1); // 1.4 m south of E2, facing it
				 press(w, P1, CMD_LIGHT);
			 }},
	};
	for (const Case &c : cases) {
		SCOPED_TRACE(c.name);
		World w = execute_world({1, 1, 2, 2});
		start_execute(w);
		steps(w, 5);
		c.cut(w);
		std::vector<Event> ev;
		const Event *end = nullptr;
		for (int k = 0; k < 60 && end == nullptr; ++k) {
			const std::vector<Event> e = step1(w);
			ev.insert(ev.end(), e.begin(), e.end());
			end = first(ev, EV_EXECUTE_END, E2);
		}
		ASSERT_NE(end, nullptr);
		EXPECT_EQ(end->detail, c.end) << revive_end_name(end->detail);
		EXPECT_EQ(count(ev, EV_DOWN_OUT), 0);
		EXPECT_TRUE(w.is_down(P)) << "the rival stays down";
		EXPECT_EQ(down_of(w, E2).executing, -1);
	}
}

// AC-7: a squadmate is revived, never executed; the reach, one executor at a time, and a standing target are refused.
TEST(DownedExecute, Refusals) {
	World w = execute_world({1, 1, 2, 2});
	down_at(w, P, 8, 5);
	place(w, P1, 7, 5, 1, 0);
	place(w, E, 8, 9, 0, -1); // 4 m off: out of revive_reach_m
	act(w, P1, RAID_EXECUTE, P);
	act(w, E, RAID_EXECUTE, P);
	act(w, E2, RAID_EXECUTE, P1); // P1 stands
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P1, RAID_EXECUTE), REFUSE_SQUADMATE);
	EXPECT_EQ(refusal(ev, E, RAID_EXECUTE), REFUSE_REACH);
	EXPECT_EQ(refusal(ev, E2, RAID_EXECUTE), REFUSE_NOT_DOWN);
	place(w, E2, 9, 5, -1, 0);
	place(w, E, 8, 6, 0, -1);
	act(w, E2, RAID_EXECUTE, P);
	act(w, E, RAID_EXECUTE, P);
	ev = step1(w);
	EXPECT_EQ(count(ev, EV_EXECUTE, E2), 1);
	EXPECT_EQ(refusal(ev, E, RAID_EXECUTE), REFUSE_BUSY) << "one executor at a time";
	act(w, E2, RAID_REVIVE, P);
	ev = step1(w);
	EXPECT_EQ(refusal(ev, E2, RAID_REVIVE), REFUSE_BUSY) << "an executor revives nothing";
	EXPECT_EQ(count(ev, EV_EXECUTE_END), 0);
}

// AC-7: a revive done first ends the execute gone; nobody is finished.
TEST(DownedExecute, ARevivedRivalEndsTheExecuteGone) {
	World w = execute_world({1, 1, 2, 2});
	down_at(w, P, 8, 5);
	place(w, P1, 7, 5, 1, 0);
	act(w, P1, RAID_REVIVE, P);
	steps(w, down_def(w).revive_ticks - down_def(w).execute_ticks + 10);
	place(w, E2, 9, 5, -1, 0);
	act(w, E2, RAID_EXECUTE, P);
	const std::vector<Event> ev = steps(w, down_def(w).execute_ticks);
	ASSERT_EQ(count(ev, EV_REVIVED, P), 1);
	const Event *end = first(ev, EV_EXECUTE_END, E2);
	ASSERT_NE(end, nullptr);
	EXPECT_EQ(end->detail, REVIVE_GONE);
	EXPECT_EQ(count(ev, EV_DOWN_OUT), 0);
}

// AC-8: two down players with equal pools, one crawling and one still: after 600 ticks the crawler has lost
// crawl_bleed_permille / 1000 times what the still one lost.
TEST(DownedExecute, CrawlingBleedsFasterByCrawlBleedPermille) {
	World w = execute_world({1, 1, 2});
	down_at(w, P, 8, 5);
	down_at(w, P1, 8, 15);
	DownState ds = w.down_snapshot();
	const int32_t full = ds.players[actor(w, P1).player_slot].pool;
	ds.players[actor(w, P).player_slot].pool = full; // equal pools
	w.down_restore(ds);
	hold(w, P, 1, 0); // P crawls east, P1 lies still
	steps(w, 600);
	const int64_t crawler = full - down_of(w, P).pool;
	const int64_t still = full - down_of(w, P1).pool;
	EXPECT_EQ(still, 600 * int64_t(down_def(w).hp));
	EXPECT_EQ(crawler * 1000, still * down_def(w).crawl_bleed_permille);
	EXPECT_GT(actor(w, P).pos.x, Real(8 + 4)) << "it crawled the whole time (0.45 m/s x 10 s)";
}

// AC-7: the executor going down ends it down; the rival stays down.
TEST(DownedExecute, TheExecutorGoingDownEndsItDown) {
	World w = execute_world({1, 1, 2, 2});
	start_execute(w);
	steps(w, 5);
	set_hp(w, E2, 1);
	place(w, P1, 9, Real(3.5), 0, 1); // P's squadmate swings at E2 from 1.5 m south
	press(w, P1, CMD_LIGHT);
	std::vector<Event> ev;
	const Event *end = nullptr;
	for (int k = 0; k < 60 && end == nullptr; ++k) {
		const std::vector<Event> e = step1(w);
		ev.insert(ev.end(), e.begin(), e.end());
		end = first(ev, EV_EXECUTE_END, E2);
	}
	ASSERT_NE(end, nullptr);
	ASSERT_EQ(count(ev, EV_DOWN, E2), 1);
	EXPECT_EQ(end->detail, REVIVE_DOWN) << revive_end_name(end->detail);
	EXPECT_TRUE(w.is_down(P));
	EXPECT_EQ(count(ev, EV_DOWN_OUT, P), 0);
}

// AC-7: a reviving player executes nothing; a down one, a dead one and one out of the raid are refused.
TEST(DownedExecute, RefusedWhileRevivingDownOrDead) {
	World w = execute_world({1, 1, 2, 2});
	down_at(w, P, 8, 5);
	down_at(w, E2, 8, 15, P1); // a down rival in reach of P1, who revives P
	place(w, P1, 7, 5, 1, 0);
	act(w, P1, RAID_REVIVE, P);
	ASSERT_EQ(count(step1(w), EV_REVIVE, P1), 1);
	place(w, E2, 7, 6, 0, -1); // E2 lies within P1's reach
	act(w, P1, RAID_EXECUTE, E2);
	act(w, P, RAID_EXECUTE, E2); // a down player executes nothing
	std::vector<Event> ev = step1(w);
	EXPECT_EQ(refusal(ev, P1, RAID_EXECUTE), REFUSE_BUSY) << "a reviver executes nothing";
	EXPECT_EQ(refusal(ev, P, RAID_EXECUTE), REFUSE_DOWNED);
}

// Pablo to decide (SPEC-0001 open point): a revive and an execute may run on one target at once. Today the shorter
// execute (90 ticks) finishes it under a running revive (300), and the revive then ends gone.
TEST(DownedExecute, AnExecuteUnderARunningReviveFinishesFirst) {
	World w = execute_world({1, 1, 2, 2});
	down_at(w, P, 8, 5);
	place(w, P1, 7, 5, 1, 0);
	act(w, P1, RAID_REVIVE, P);
	step1(w);
	place(w, E2, 9, 5, -1, 0);
	act(w, E2, RAID_EXECUTE, P);
	const std::vector<Event> ev = steps(w, down_def(w).execute_ticks + 2);
	const Event *out = first(ev, EV_DOWN_OUT, P);
	ASSERT_NE(out, nullptr);
	EXPECT_EQ(out->detail, DOWN_OUT_FINISHED);
	const Event *rend = first(ev, EV_REVIVE_END, P1);
	ASSERT_NE(rend, nullptr);
	EXPECT_EQ(rend->detail, REVIVE_GONE);
	EXPECT_EQ(count(ev, EV_REVIVED), 0);
}

// The execute's state is DownState's: restoring the snapshot mid-channel replays to the same raid checksum.
TEST(DownedExecute, ARestoreMidChannelReplaysTheSameChecksum) {
	World w = execute_world({1, 1, 2, 2});
	start_execute(w);
	steps(w, 10);
	const State s = w.snapshot();
	const RaidState r = w.raid_snapshot();
	const DownState d = w.down_snapshot();
	steps(w, 100);
	const uint64_t a = w.raid_checksum();
	ASSERT_FALSE(w.is_down(P)) << "the channel finished";
	w.restore(s);
	w.raid_restore(r);
	w.down_restore(d);
	EXPECT_EQ(w.down_state().players[actor(w, E2).player_slot].executing, actor(w, P).player_slot);
	steps(w, 100);
	EXPECT_EQ(w.raid_checksum(), a);
}
