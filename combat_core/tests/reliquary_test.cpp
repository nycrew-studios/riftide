// Objective keys go through normal chest search, bag, pile/body and extraction operations (#1221, #1222).
#include "repo_dir.h"
#include "script_checks.h"
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

World fixture() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(read_text(repo_dir::repo() + "/game/tests/levels/raid_reliquary.json"), err)) << err;
	EXPECT_TRUE(w.load_raid_overrides(R"({"raid":{"objectives":{"reliquary_channel_ticks":6,"sigil_return_ticks":4,"sigil_pulse_ticks":3,"spawn_cutoff_tick":200},"search":{"item_frames":1}}})", err)) << err;
	EXPECT_EQ(w.spawn("player", 1), 0);
	EXPECT_EQ(w.spawn("player", 1), 1);
	steps(w, 1);
	return w;
}

std::vector<Event> action(World &w, int actor, int op, int place = PLACE_NONE, int index = 0, int slot = -1) {
	RaidAction a;
	a.op = op;
	a.place = place;
	a.index = index;
	a.slot = slot;
	EXPECT_TRUE(w.push_raid_action(w.tick() + 1, actor, a));
	return step1(w);
}

void pick(World &w, int actor, int sigil) {
	const int chest = w.objectives_level().sigils[sigil].chest;
	const ContainerState &c = w.raid_state().chests[chest];
	place(w, actor, c.x, c.z);
	search_all(w, actor, PLACE_CHEST, chest);
	EXPECT_EQ(count(action(w, actor, RAID_TAKE, PLACE_CHEST, chest, 2), EV_ITEM, actor), 1);
	EXPECT_EQ(w.objectives_state().sigils[sigil].holder_slot, actor);
}

void dead(World &w) {
	auto o = w.objectives_snapshot();
	o.ward.dead = o.ward.awake = 1;
	w.objectives_restore(o);
}

void denied(const std::vector<Event> &ev, int reason) {
	const Event *r = first(ev, EV_ITEM_REFUSED);
	ASSERT_NE(r, nullptr);
	EXPECT_EQ(r->detail, reason);
}

} // namespace

TEST(SigilTest, PlacedAtStart) {
	World w = fixture();
	for (const auto &s : w.objectives_level().sigils) {
		EXPECT_EQ(w.raid_state().chests[s.chest].items[2].def, w.raid_data().items.find(s.item));
	}
}

SCRIPT_CHECK(SigilTest, ReturnAfterExtract, "raid_sigil_return.json") {
	r.run_to_end();
	const World &w = r.w;
	const std::vector<Event> &ev = r.ev;
	ASSERT_EQ(w.raid_state().players[0].outcome, RAID_EXTRACTED);
	EXPECT_EQ(w.raid_state().players[0].bag[0].def, -1);
	const Event *returned = first(ev, EV_SIGIL_RETURN);
	ASSERT_NE(returned, nullptr);
	EXPECT_EQ(returned->tick, w.raid_state().players[0].outcome_tick + w.objectives_data().sigil_return_ticks);
	EXPECT_EQ(returned->value, 1);
	EXPECT_EQ(returned->detail, SIGIL_CHEST);
	EXPECT_EQ(w.raid_state().chests[2].items[2].def, w.raid_data().items.find("bell_sigil_pool"));
}

TEST(SigilTest, ReturnFromChasm) {
	World w = fixture();
	pick(w, 0, 0);
	place(w, 0, 22, 2);
	action(w, 0, RAID_DROP, PLACE_BAG, 1); // #1999: pick took it past the safe slot
	EXPECT_EQ(w.objectives_state().sigils[0].where, SIGIL_GONE);
	EXPECT_EQ(w.raid_state().piles[0].items[0].def, -1);
	const int delay = w.objectives_data().sigil_return_ticks;
	EXPECT_EQ(count(steps(w, delay - 1), EV_SIGIL_RETURN), 0);
	auto ev = step1(w);
	EXPECT_EQ(count(ev, EV_SIGIL_RETURN), 1);
	ASSERT_NE(first(ev, EV_TOLL), nullptr);
	EXPECT_EQ(first(ev, EV_TOLL)->value, TOLL_SIGIL_RETURN);
}

TEST(SigilTest, PulseOnlyAwake) {
	World w = fixture();
	pick(w, 1, 1);
	EXPECT_EQ(count(steps(w, 8), EV_SIGIL_PULSE), 0);
	auto o = w.objectives_snapshot();
	o.ward.awake = 1;
	o.hold.rung = 1;
	o.hold.rung_tick = static_cast<int>(w.tick());
	w.objectives_restore(o);
	auto ev = steps(w, 7);
	EXPECT_EQ(count(ev, EV_SIGIL_PULSE, 1), 2);
	ASSERT_NE(first(ev, EV_SIGIL_PULSE, 1), nullptr);
	EXPECT_EQ(first(ev, EV_SIGIL_PULSE, 1)->value, 1);
}

TEST(SigilTest, DownedKeeps) {
	World w = fixture();
	pick(w, 1, 2);
	auto down = w.down_snapshot();
	down.ever = down.players[1].down = 1;
	down.players[1].pool = w.raid_data().rules.down.hp * 100;
	w.down_restore(down);
	steps(w, 1);
	EXPECT_EQ(w.objectives_state().sigils[2].holder_slot, 1);
	denied(action(w, 1, RAID_DROP, PLACE_BAG), REFUSE_DOWNED);
}

TEST(ReliquaryTest, LockedUntilDead) {
	World w = fixture();
	pick(w, 1, 0);
	denied(action(w, 1, RAID_INTERACT), REFUSE_LOCKED);
	denied(action(w, 1, RAID_OPEN, PLACE_CHEST, 1), REFUSE_LOCKED);
	denied(action(w, 1, RAID_TAKE, PLACE_CHEST, 1, 0), REFUSE_LOCKED);
}

TEST(ReliquaryTest, NeedsSigil) {
	World w = fixture();
	dead(w);
	place(w, 0, 1, 0);
	denied(action(w, 0, RAID_INTERACT), REFUSE_KEY);
	denied(action(w, 0, RAID_OPEN, PLACE_CHEST, 1), REFUSE_LOCKED);
}

TEST(ReliquaryTest, TwoChannellersResume) {
	World w = fixture();
	pick(w, 0, 0);
	pick(w, 1, 1);
	dead(w);
	place(w, 1, 1, 1);
	action(w, 0, RAID_INTERACT);
	step1(w);
	EXPECT_EQ(w.objectives_state().places[0].progress_ticks, 2);
	action(w, 0, RAID_DROP, PLACE_BAG, 1); // #1999: pick took it past the safe slot
	EXPECT_EQ(w.objectives_state().places[0].channeller, -1);
	EXPECT_EQ(w.objectives_state().places[0].progress_ticks, 2);
	action(w, 1, RAID_INTERACT);
	steps(w, 2);
	EXPECT_EQ(w.objectives_state().places[0].done, 0);
	EXPECT_EQ(w.objectives_state().sigils[1].holder_slot, 1);
	auto ev = step1(w);
	EXPECT_EQ(w.objectives_state().places[0].done, 1);
	EXPECT_EQ(w.raid_state().players[1].bag[1].def, -1);
	ASSERT_NE(first(ev, EV_TOLL), nullptr);
	EXPECT_EQ(first(ev, EV_TOLL)->value, TOLL_UNSEALED);
	denied(action(w, 1, RAID_INTERACT), REFUSE_OPEN);
}

SCRIPT_CHECK(ReliquaryTest, SigilSpentAtEnd, "raid_reliquary.json") {
	r.run_to_end();
	World w = r.w; // a copy: it steps on past the script's end, and the runner checks the script's own end
	EXPECT_EQ(w.objectives_state().ward.dead, 1);
	EXPECT_EQ(w.objectives_state().places[0].done, 1);
	EXPECT_EQ(w.raid_state().players[1].bag[1].def, -1);
	EXPECT_EQ(w.raid_state().players[0].bag[1].def, w.raid_data().items.find("bell_relic"));
	steps(w, 240);
	ASSERT_GT(w.state().body_count, 0);
	const ItemRef *drops = w.monster_loot(0);
	ASSERT_NE(drops, nullptr);
	for (int k = 0; k < kDropSlots; ++k) {
		EXPECT_EQ(drops[k].def, -1) << "the ward boss cannot yield the prize a second time";
	}
}

TEST(SigilTest, Crumble) {
	World w = fixture();
	pick(w, 0, 0);
	pick(w, 1, 1);
	dead(w);
	action(w, 0, RAID_INTERACT);
	auto ev = steps(w, 5);
	for (int i = 0; i < 3; ++i) {
		EXPECT_EQ(w.objectives_state().sigils[i].where, SIGIL_CRUMBLED);
	}
	EXPECT_EQ(w.raid_state().players[1].bag[0].def, -1);
	EXPECT_EQ(w.raid_state().chests[3].items[2].def, -1);
	EXPECT_EQ(count(ev, EV_SIGIL_RETURN), 2);
	EXPECT_EQ(count(steps(w, 8), EV_SIGIL_RETURN), 0);
}

TEST(CutoffTest, BellOrMinuteEightEndsPlayerAdmission) {
	World w = fixture();
	steps(w, 198);
	EXPECT_GE(w.spawn("player", 2), 0);
	steps(w, 1);
	EXPECT_EQ(w.spawn("player", 3), -1);
	EXPECT_EQ(w.last_error(), "spawn: objectives_cutoff");
	EXPECT_GE(w.spawn("grunt"), 0);

	World bell = fixture();
	auto o = bell.objectives_snapshot();
	o.hold.rung = 1;
	bell.objectives_restore(o);
	EXPECT_EQ(bell.spawn("player", 2), -1);
	EXPECT_GE(bell.spawn("grunt"), 0);
}
