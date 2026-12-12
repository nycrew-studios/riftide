// Downed and revive online (#860, after #836): the snapshot, the state hash and the client's restore carry
// DownState. In the session rig (raid_rig.h) at 80 ms, Bo downs Ana with a light attack. Cy joins after the down,
// walks in and revives her. Cy's snapshot already holds the down. Every client's confirmed world equals the
// host's (State, RaidState and DownState) byte for byte on every advance and matches its hash through the revive,
// and Cy's prediction re-steps the channel from the confirmed DownState each advance, never from its own last guess.
#include "raid_rig.h"

#include "combat/downed.h"
#include "combat/raid.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <cmath>

namespace net {
namespace {

using namespace testrig;

constexpr uint64_t kSwingAt = 320;
constexpr uint64_t kJoinAfter = 360;   // Cy joins after the down.
constexpr uint64_t kWalkFrom = 410;    // Cy walks into revive reach.
constexpr uint64_t kWalkTo = 439;     // as raid_down_revive.json at the 9CG run's 4.43 m/s (#2059; 436 at 5.2, 450 at 3.6)
constexpr uint64_t kReviveAt = 480;    // and holds F: the channel is down.revive_ticks (299) long
constexpr uint64_t kRunTo = 900;
constexpr uint64_t kGiveUpAt = 420;    // #1501: Ana gives up while down.
constexpr uint64_t kGiveUpRunTo = 520;

// raid_down_revive.json's three players on its level, in its order: Ana and Cy squad 1, Bo squad 2.
void down_roster(Roster &r) {
	std::string err;
	EXPECT_TRUE(combat::read_text_file((repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_down.json"), r.level, err)) << err;
	r.level_file = "netcode/tests/fixtures/levels/raid_down.json";
	r.players.clear();
	// Give Ana one hit point so the setup does not depend on a particular combo or its damage tuning.
	RosterPlayer ana{"ana", 1, 101, {}, combat::SpawnSpot{0, 0, 0}};
	ana.loadout.max_hp = 1;
	RosterPlayer bo{"bo", 2, 303, {}, combat::SpawnSpot{0, combat::Real(-1.5), 180}};
	r.players.push_back(ana);
	// Cy starts out of reach, east of where the hit leaves Ana.
	r.players.push_back({"cy", 1, 202, {}, combat::SpawnSpot{4, combat::Real(1.5), 90}});
	r.players.push_back(bo);
	r.director.clear();
}

LocalInput stand(uint64_t) { return LocalInput{}; }

// Bo's camera keeps his spawn yaw (180 degrees, toward Ana): a sword swing faces the camera (#1585, #1726).
LocalInput bo_downs_ana(uint64_t tick) {
	LocalInput in = attack_once(0, kSwingAt)(tick);
	in.yaw = combat::kPi;
	return in;
}

// Cy walks in, then presses revive on Ana (actor 0) once and stands holding it.
LocalInput cy_revives_ana(uint64_t tick) {
	LocalInput in;
	in.move_x = tick >= kWalkFrom && tick <= kWalkTo ? combat::Real(-1) : combat::Real(0);
	if (tick == kReviveAt) {
		combat::RaidAction revive;
		revive.op = combat::RAID_REVIVE;
		revive.index = 0;
		in.raid_action = revive;
	}
	return in;
}

// #1501: Ana sends give_up through the same input path as every raid action.
LocalInput ana_gives_up(uint64_t tick) {
	LocalInput in;
	if (tick == kGiveUpAt) {
		combat::RaidAction give_up;
		give_up.op = combat::RAID_GIVE_UP;
		in.raid_action = give_up;
	}
	return in;
}

// SPEC-0021 AC-30: the snapshot and the older tick packets can arrive in a single poll.
TEST(DownOnline, AStalledClientReceivesTheConfirmedDownOnce) {
	Rig rig("80", down_roster);
	Player &ana = rig.add(101, stand, 0);
	Player &bo = rig.add(303, bo_downs_ana, 7000);
	rig.run_until_host_at(kSwingAt - 10, 40000);
	const uint64_t snapshots = ana.session->counters().snapshots;
	ana.phase_us += 1500000; // 90 ticks. The host sends a snapshot after 64 unacknowledged ticks.
	rig.run_until_host_at(kGiveUpRunTo);
	rig.run_until_confirmed(kGiveUpRunTo);
	const auto &down = rig.host.world().down_state().players[0];
	ASSERT_EQ(down.down, 1);
	ASSERT_GT(ana.session->counters().snapshots, snapshots);
	for (const Player *p : {&ana, &bo}) {
		SCOPED_TRACE(p->session->local_actor());
		int seen = 0;
		for (const combat::Event &e : p->sink.final_events) {
			if (e.type != combat::EV_DOWN) {
				continue;
			}
			++seen;
			EXPECT_EQ(e.tick, static_cast<uint64_t>(down.down_tick));
			EXPECT_EQ(e.actor, 0);
			EXPECT_EQ(e.other, down.downer);
			EXPECT_EQ(e.value, rig.host.world().raid_data().rules.down.bleed_ticks);
		}
		EXPECT_EQ(seen, 1);
		EXPECT_EQ(p->session->counters().mismatches, 0u);
	}
	EXPECT_EQ(rig.differ, 0u);
}

// SPEC-0021 AC-53: a snapshot can replace the tick that started a still-active revive.
TEST(DownOnline, AStalledClientReceivesTheConfirmedReviveOnce) {
	Rig rig("80", down_roster);
	Player &ana = rig.add(101, stand, 0);
	Player &bo = rig.add(303, bo_downs_ana, 7000);
	rig.run_until_host_at(kJoinAfter, 40000);
	ASSERT_EQ(rig.host.world().down_state().players[0].down, 1);
	Player &cy = rig.add(202, cy_revives_ana, rig.clock.now_us());
	uint64_t start_tick = 0;
	rig.on_host_tick = [&](uint64_t tick) {
		const auto &channel = rig.host.world().down_state().players[1];
		if (channel.reviving == 0 && channel.channel_ticks == 1) {
			EXPECT_EQ(start_tick, 0u);
			start_tick = tick;
		}
	};
	rig.run_until_host_at(kReviveAt - 10);
	const auto check_starts = [&]() {
		for (const Player *p : {&ana, &bo, &cy}) {
			SCOPED_TRACE(p->session->local_actor());
			int seen = 0;
			for (const combat::Event &e : p->sink.final_events) {
				if (e.type != combat::EV_REVIVE) {
					continue;
				}
				++seen;
				EXPECT_EQ(e.tick, start_tick);
				EXPECT_EQ(e.actor, 1); // Cy
				EXPECT_EQ(e.other, 0); // Ana
				EXPECT_EQ(e.value, rig.host.world().raid_data().rules.down.revive_ticks);
				EXPECT_EQ(e.value2, 0); // ordinary squad revive, no stone
			}
			EXPECT_EQ(seen, 1);
			EXPECT_EQ(p->session->counters().mismatches, 0u);
		}
	};
	// First miss the start, then miss another 90 ticks of the same channel.
	for (const uint64_t target : {kReviveAt + 105, kReviveAt + 220}) {
		const auto snapshots = ana.session->counters().snapshots;
		ana.phase_us += 1500000;
		rig.run_until_host_at(target);
		rig.run_until_confirmed(target);
		ASSERT_GT(start_tick, 0u);
		ASSERT_GT(ana.session->counters().snapshots, snapshots);
		ASSERT_EQ(ana.session->confirmed_world().down_state().players[1].reviving, 0);
		check_starts();
	}
	rig.run_until_host_at(kRunTo);
	rig.run_until_confirmed(kRunTo);
	ASSERT_EQ(rig.host.world().down_state().players[0].down, 0);
	EXPECT_GT(rig.host.world().state().actors[0].hp, 0);
	check_starts();
	EXPECT_EQ(rig.differ, 0u);
}

TEST(DownOnline, GiveUpReachesTheHostAndEveryClientAgrees) {
	Rig rig("80", down_roster);
	Player &ana = rig.add(101, ana_gives_up, 0);
	Player &bo = rig.add(303, bo_downs_ana, 7000);
	rig.run_until_host_at(kGiveUpAt - 1, 40000);
	ASSERT_EQ(rig.host.world().down_state().players[0].down, 1);
	rig.run_until_host_at(kGiveUpRunTo, 40000);
	rig.run_until_confirmed(kGiveUpRunTo);
	const combat::World &host = rig.host.world();
	EXPECT_EQ(host.down_state().players[0].down, 0);
	EXPECT_EQ(host.raid_state().players[0].outcome, combat::RAID_DIED);
	EXPECT_GE(host.raid_state().players[0].outcome_tick, static_cast<int32_t>(kGiveUpAt));
	EXPECT_LT(host.raid_state().players[0].outcome_tick, static_cast<int32_t>(kGiveUpRunTo));
	for (const Player *p : {&ana, &bo}) {
		EXPECT_EQ(p->session->counters().mismatches, 0u) << p->session->local_actor();
		EXPECT_EQ(p->session->counters().resyncs, 0u) << p->session->local_actor();
	}
}

TEST(DownOnline, AClientJoiningAfterADownMatchesTheHostThroughTheRevive) {
	Rig rig("80", down_roster);
	Player &ana = rig.add(101, stand, 0);
	Player &bo = rig.add(303, bo_downs_ana, 7000);
	uint64_t down_tick = 0;   // the host's first tick with Ana down
	uint64_t revived_tick = 0; // and its first after it with her standing
	rig.on_host_tick = [&](uint64_t tick) {
		const combat::DownPlayer &p = rig.host.world().down_state().players[0];
		down_tick = down_tick == 0 && p.down != 0 ? tick : down_tick;
		revived_tick = down_tick != 0 && revived_tick == 0 && p.down == 0 ? tick : revived_tick;
	};
	// Cy's join waits out the load timeout: the host steps Ana and Bo, and Cy's actor stands.
	rig.run_until_host_at(kJoinAfter, 40000);
	ASSERT_GT(down_tick, 0u) << "Bo's attack never put Ana down";
	ASSERT_EQ(rig.host.world().down_state().players[0].down, 1);

	Player &cy = rig.add(202, cy_revives_ana, rig.clock.now_us());
	bool first_ready = true;
	uint64_t cy_first_confirmed = 0;
	uint64_t channel_checks = 0;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		if (i != 2 || !s.ready()) {
			return;
		}
		const combat::DownState &confirmed = s.confirmed_world().down_state();
		if (first_ready) { // the join's snapshot already holds the down
			first_ready = false;
			cy_first_confirmed = s.confirmed_tick();
			EXPECT_EQ(confirmed.ever, 1);
			EXPECT_EQ(confirmed.players[0].down, 1);
		}
		// Re-predicted from the confirmed channel each advance: at most one channel tick a predicted tick ahead.
		const combat::DownPlayer &c = confirmed.players[1];
		const combat::DownPlayer &p = s.world().down_state().players[1];
		if (c.reviving == 0 && p.reviving == 0) {
			++channel_checks;
			EXPECT_GE(p.channel_ticks, c.channel_ticks);
			EXPECT_LE(p.channel_ticks - c.channel_ticks, static_cast<int32_t>(s.present_tick() - s.confirmed_tick()))
					<< "tick " << s.confirmed_tick();
		}
	};
	rig.run_until_host_at(kReviveAt - 1);
	const combat::Vec3 target = rig.host.world().state().actors[0].pos;
	const combat::Vec3 reviver = rig.host.world().state().actors[1].pos;
	ASSERT_LT(std::hypot(reviver.x - target.x, reviver.z - target.z),
			rig.host.world().raid_data().rules.down.revive_reach_m)
			<< "Cy at (" << reviver.x << ", " << reviver.z << "), Ana at (" << target.x << ", " << target.z << ')';
	rig.run_until_host_at(kRunTo);
	rig.run_until_confirmed(kRunTo);

	EXPECT_GT(cy_first_confirmed, down_tick);
	for (const combat::Event &e : cy.sink.final_events) {
		EXPECT_NE(e.type, combat::EV_DOWN) << "joining an existing down must not replay it";
	}
	ASSERT_GT(revived_tick, kReviveAt) << "Cy's revive never finished";
	EXPECT_GT(channel_checks, 100u);
	const combat::World &host = rig.host.world();
	EXPECT_EQ(host.down_state().players[0].down, 0);
	EXPECT_GT(host.state().actors[0].hp, 0);
	EXPECT_EQ(host.raid_state().players[0].outcome, combat::RAID_RUNNING);
	for (const Player *p : {&ana, &bo, &cy}) {
		const ClientSession &s = *p->session;
		EXPECT_TRUE(s.ready());
		EXPECT_GE(s.confirmed_tick(), kRunTo);
		EXPECT_EQ(s.counters().mismatches, 0u) << s.local_actor();
		EXPECT_EQ(s.counters().resyncs, 0u) << s.local_actor();
		EXPECT_EQ(s.counters().snapshots, 1u) << s.local_actor(); // the join's
		EXPECT_GE(s.counters().last_match_tick, revived_tick) << s.local_actor();
		EXPECT_TRUE(s.log().empty()) << s.local_actor();
	}
	EXPECT_GT(cy.session->counters().hash_checks, (kRunTo - cy_first_confirmed) * 9 / 10);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, 3u * (kRunTo - kJoinAfter) * 9 / 10);
}

TEST(DownOnline, DeadSpectatorPinsPresentAndStaysInSyncWithLivingTeammate) {
	using namespace testrig;
	Rig rig("80", [](Roster &r) {
		r.players.clear();
		r.players.push_back({"ana", 1, 101, {}, combat::SpawnSpot{0, -12, 0}});
		r.players.push_back({"bo", 2, 202, {}, combat::SpawnSpot{0, -10.6f, 0}});
		r.players.push_back({"cy", 1, 303, {}, combat::SpawnSpot{6, -12, 0}});
	});

	bool ana_gave_up = false;
	Player *ana_ptr = nullptr;
	Player &ana = rig.add(
			101,
			[&](uint64_t) {
				LocalInput in;
				if (!ana_gave_up && ana_ptr && ana_ptr->session->ready() &&
						ana_ptr->session->confirmed_world().down_state().players[0].down != 0) {
					ana_gave_up = true;
					combat::RaidAction give_up{};
					give_up.op = combat::RAID_GIVE_UP;
					in.raid_action = give_up;
				}
				return in;
			},
			rig.clock.now_us());
	ana_ptr = &ana;

	rig.add(
			202,
			[](uint64_t tick) {
				LocalInput in;
				in.yaw = combat::Real(0);
				if (tick >= 20) {
					in.order = OrderInput{true, 0}; // Bo keeps Ana targeted through each wind-up.
					in.commands = bit(combat::CMD_LIGHT);
				}
				return in;
			},
			rig.clock.now_us());

	bool cy_move = false;
	rig.add(
			303,
			[&](uint64_t tick) {
				LocalInput in;
				if (cy_move) {
					in.move_x = combat::Real(0.7);
					in.move_z = combat::Real(-0.5);
					in.yaw = combat::Real(0.03) * combat::Real(tick % 100);
				}
				return in;
			},
			rig.clock.now_us());

	for (int ms = 0; ms < 25000 && !ana.session->is_dead_spectator(); ++ms) {
		rig.run_ms();
	}
	ASSERT_TRUE(ana.session->is_dead_spectator()) << "Ana should reach RAID_DIED after giving up while downed";

	// Drain any pre-death prediction lead monotonically so confirmed catches up 1:1 before spectator soak.
	const uint64_t drain_to = std::max(rig.host.world().tick(), ana.session->present_tick()) + 2;
	rig.run_until_host_at(drain_to);
	rig.run_until_confirmed(drain_to);
	const uint64_t spec_start_host = rig.host.world().tick();
	const uint64_t ana_conf_start = ana.session->confirmed_tick();
	const combat::Vec3 cy_start = rig.host.world().state().actors[2].pos;
	cy_move = true;

	size_t spec_checks = 0;
	rig.on_advance = [&](size_t i) {
		if (i != 0 || !ana.session->is_dead_spectator()) {
			return;
		}
		++spec_checks;
		EXPECT_EQ(ana.session->present_tick(), ana.session->confirmed_tick());
		EXPECT_TRUE(ana.session->corrections().empty());
		EXPECT_EQ(ana.steps.back(), 0);
	};

	const uint64_t target_tick = spec_start_host + 240;
	rig.run_until_host_at(target_tick);
	rig.run_until_confirmed(target_tick);

	EXPECT_GT(spec_checks, 150u);
	EXPECT_TRUE(ana.session->is_dead_spectator());
	EXPECT_GE(ana.session->confirmed_tick(), target_tick);
	EXPECT_GE(ana.session->confirmed_tick() - ana_conf_start, 200u);
	EXPECT_EQ(ana.session->counters().mismatches, 0u);
	EXPECT_EQ(ana.session->counters().resyncs, 0u);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_TRUE(ana.session->log().empty());

	const combat::Vec3 cy_in_ana = ana.session->world().state().actors[2].pos;
	EXPECT_GT(std::hypot(cy_in_ana.x - cy_start.x, cy_in_ana.z - cy_start.z), combat::Real(3.0))
			<< "dead spectator should track living teammate Cy moving cleanly across the dungeon";
	if (const auto it = rig.host_copies.find(ana.session->confirmed_tick()); it != rig.host_copies.end()) {
		const combat::Vec3 cy_on_host = it->second->state.actors[2].pos;
		EXPECT_NEAR(cy_in_ana.x, cy_on_host.x, 1e-4);
		EXPECT_NEAR(cy_in_ana.z, cy_on_host.z, 1e-4);
	}
}

} // namespace
} // namespace net
