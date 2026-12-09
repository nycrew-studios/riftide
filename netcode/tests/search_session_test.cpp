// Searching online (#1011, after #1010): open and close go through the input record like any raid action, and the
// snapshot, the state hash and the client's restore carry SearchState. In the session rig (raid_rig.h) at 80 ms on the
// test raid level: Ana and Bo (one squad) stand within loot reach of chest 0 at (3, -12), which holds every item.
// Ana opens it on 10 (her slots 0, 1 revealed on 45 and 81) and closes it on 100, before slot 2. Bo opens it on 60
// and scans on his own: his slot 0 on 95, slot 1 on 131. Bo's take of slot 1 on 110 is refused unrevealed although
// Ana revealed it; Ana's take of slot 0 on 112 lands although her search is closed. Each client's worlds keep each
// player's reveals apart. Cy joins after 160: the join's snapshot holds both searches, Bo's still open, and Cy's
// confirmed world steps it on with the host's. Every client's confirmed world equals the host's (State, RaidState,
// DownState, DropsState and SearchState) byte for byte on every advance and matches its hash.
#include "raid_rig.h"

#include "combat/events.h"
#include "combat/raid.h"
#include "combat/search.h"

#include <gtest/gtest.h>

namespace net {
namespace {

using namespace testrig;

constexpr uint64_t kAnaOpen = 10;
constexpr uint64_t kAnaClose = 100;     // after her slot 1 (81), before her slot 2 (117)
constexpr uint64_t kBoOpen = 60;        // his slot 0 on 95, slot 1 on 131
constexpr uint64_t kBoTake = 110;       // slot 1: Ana's, not yet his: refused unrevealed
constexpr uint64_t kAnaTake = 112;      // slot 0: revealed to her, closed or not
constexpr uint64_t kApart = 120;        // Ana has slot 1, Bo has not
constexpr uint64_t kBoSecond = 131;
constexpr uint64_t kJoinAfter = 160;
constexpr uint64_t kRunTo = 400;

void search_roster(Roster &r) {
	r.players.clear();
	r.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{2, -12.8, 0}});
	r.players.push_back({"bo", 1, 202, {}, combat::SpawnSpot{2, -11.2, 0}});
	r.players.push_back({"cy", 1, 303, {}, combat::SpawnSpot{0, -12, 0}});
	r.director.clear();
}

combat::RaidAction chest0(combat::RaidOp op, int slot = -1) {
	combat::RaidAction a;
	a.op = op;
	a.place = combat::PLACE_CHEST;
	a.index = 0;
	a.slot = slot;
	return a;
}

LocalInput ana(uint64_t tick) {
	LocalInput in;
	if (tick == kAnaOpen) {
		in.raid_action = chest0(combat::RAID_OPEN);
	} else if (tick == kAnaClose) {
		in.raid_action = chest0(combat::RAID_CLOSE);
	} else if (tick == kAnaTake) {
		in.raid_action = chest0(combat::RAID_TAKE, 0);
	}
	return in;
}

LocalInput bo(uint64_t tick) {
	LocalInput in;
	if (tick == kBoOpen) {
		in.raid_action = chest0(combat::RAID_OPEN);
	} else if (tick == kBoTake) {
		in.raid_action = chest0(combat::RAID_TAKE, 1);
	}
	return in;
}

LocalInput stand(uint64_t) { return LocalInput{}; }

int slot_of(const combat::World &w, int actor) { return w.state().actors[actor].player_slot; }

bool seen(const combat::World &w, int player_slot, int slot) {
	return w.search_revealed(player_slot, combat::PLACE_CHEST, 0, slot);
}

TEST(SearchOnline, EachPlayerScansOnItsOwnAndALateJoinerHoldsTheScans) {
	Rig rig("80", search_roster);
	Player &a = rig.add(101, ana, 0);
	Player &b = rig.add(202, bo, 250);
	int ana_slot = -1;
	int bo_slot = -1;
	bool host_apart = false;
	rig.on_host_tick = [&](uint64_t tick) {
		const combat::World &host = rig.host.world();
		if (tick == kApart) {
			ana_slot = slot_of(host, a.session->local_actor());
			bo_slot = slot_of(host, b.session->local_actor());
			host_apart = seen(host, ana_slot, 1) && !seen(host, bo_slot, 1) && seen(host, bo_slot, 0) &&
					host.search_state().open[ana_slot].place == combat::PLACE_NONE &&
					host.search_state().open[bo_slot].place == combat::PLACE_CHEST;
		}
	};
	uint64_t apart_checks = 0; // advances whose worlds (confirmed and predicted) keep Ana's slot 1 hers alone
	bool cy_first = true;
	uint64_t cy_first_confirmed = 0;
	uint64_t cy_checks = 0;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		if (!s.ready() || ana_slot < 0) {
			return;
		}
		if (i < 2 && s.confirmed_tick() >= kApart && s.present_tick() < kBoSecond) {
			for (const combat::World *w : {&s.confirmed_world(), &s.world()}) {
				EXPECT_TRUE(seen(*w, ana_slot, 1)) << i << " tick " << s.confirmed_tick();
				EXPECT_FALSE(seen(*w, bo_slot, 1)) << i << " tick " << s.confirmed_tick();
			}
			++apart_checks;
		}
		if (i != 2) {
			return;
		}
		const combat::World &confirmed = s.confirmed_world();
		if (cy_first) { // the join's snapshot already holds both searches
			cy_first = false;
			cy_first_confirmed = s.confirmed_tick();
			EXPECT_EQ(confirmed.search_state().ever, 1);
			EXPECT_EQ(confirmed.search_state().open[bo_slot].place, combat::PLACE_CHEST);
		}
		++cy_checks;
		EXPECT_TRUE(seen(confirmed, ana_slot, 1)) << "tick " << s.confirmed_tick();
		EXPECT_FALSE(seen(confirmed, ana_slot, 2)) << "tick " << s.confirmed_tick();
		EXPECT_TRUE(seen(confirmed, bo_slot, 1)) << "tick " << s.confirmed_tick();
		EXPECT_FALSE(seen(confirmed, slot_of(confirmed, s.local_actor()), 0)) << "Cy never opened it";
	};
	// Cy's join waits out the load timeout: the host steps Ana and Bo, and Cy's actor stands.
	rig.run_until_host_at(kJoinAfter, 40000);
	ASSERT_GE(ana_slot, 0) << "the host never reached tick " << kApart;
	EXPECT_TRUE(host_apart) << "the host's searches were not apart on tick " << kApart;

	Player &c = rig.add(303, stand, rig.clock.now_us());
	rig.run_until_host_at(kRunTo);
	rig.run_until_confirmed(kRunTo);

	const combat::World &host = rig.host.world();
	EXPECT_GE(host.raid_state().players[ana_slot].bag[1].def, 0) << "Ana's take of a revealed slot never landed";
	EXPECT_LT(host.raid_state().players[bo_slot].bag[1].def, 0) << "Bo took a slot only Ana had revealed";
	EXPECT_EQ(host.search_state().chest[ana_slot][0], 2) << "Ana's scan ran on after her close";
	int bo_refused = 0;
	int bo_reveals = 0;
	for (const combat::Event &e : b.sink.final_events) {
		bo_refused += e.type == combat::EV_ITEM_REFUSED && e.actor == b.session->local_actor() &&
				e.detail == combat::REFUSE_UNREVEALED;
		bo_reveals += e.type == combat::EV_SEARCH_REVEAL && e.actor == b.session->local_actor();
	}
	EXPECT_EQ(bo_refused, 1);
	EXPECT_GE(bo_reveals, 2);
	EXPECT_GT(apart_checks, 2u);
	EXPECT_GT(cy_first_confirmed, kBoSecond);
	EXPECT_GT(cy_checks, 100u);
	for (const Player *p : {&a, &b, &c}) {
		const ClientSession &s = *p->session;
		EXPECT_TRUE(s.ready());
		EXPECT_GE(s.confirmed_tick(), kRunTo);
		EXPECT_EQ(s.counters().mismatches, 0u) << s.local_actor();
		EXPECT_EQ(s.counters().resyncs, 0u) << s.local_actor();
		EXPECT_EQ(s.counters().snapshots, 1u) << s.local_actor(); // the join's
		EXPECT_TRUE(s.log().empty()) << s.local_actor();
	}
	EXPECT_EQ(rig.differ, 0u);
}

} // namespace
} // namespace net
