// The client session (#678), in virtual time on the test raid level (netcode/tests/fixtures/levels/raid_test.json): a RaidHost
// and two ClientSessions in one process over LoopTransport and NetSim, each client advanced once a rendered tick
// from a script. The confirmed worlds equal the host's byte for byte; a local press shows on its own tick; another
// player's press shows after the blind window at the right move frame; a corrupted hash resyncs; 5 % loss holds.
#include "raid_rig.h"
#include "repo_dir.h"

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cstring>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>

namespace net {
namespace {

using namespace testrig;

void expect_clean(const Rig &rig, const Player &p, uint64_t through) {
	const ClientSession &s = *p.session;
	EXPECT_TRUE(s.ready());
	EXPECT_GE(s.confirmed_tick(), through);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_EQ(s.counters().resyncs, 0u);
	EXPECT_EQ(s.counters().snapshots, 1u); // the join's
	EXPECT_EQ(s.counters().bad_packets, 0u);
	EXPECT_EQ(s.counters().unsent_inputs, 0u);
	EXPECT_GT(s.counters().hash_checks, through * 9 / 10);
	EXPECT_GE(s.counters().last_match_tick + 10, through);
	EXPECT_TRUE(s.log().empty());
	EXPECT_FALSE(s.dropped());
	(void)rig;
}

TEST(ClientSession, TwoClientsSeeTheKeeperReleaseTheMultiStoreyRaidSeal) {
	Rig rig("80", [](Roster &r) {
		using json = nlohmann::json;
		auto level = json::parse(r.level);
		auto keeper = level["spawns"].back();
		keeper["room"] = 0;
		keeper["x"] = 0;
		keeper["z"] = -13.3;
		keeper["hp_mult"] = 0.001;
		level["spawns"] = json::array({keeper});
		level["walls"].push_back({{"points", {{-3, -16}, {3, -16}}}, {"closed", false}, {"radius", 0.2}, {"opens_on_defeat", 0}});
		r.level = json{{"level", level}, {"storeys", {{"pitch_m", 100}, {"count", 2}, {"climb_step_m", 0.6}, {"fall_step_m", 0.6}, {"zones", json::array()}}}}.dump();
		r.players[1].spot = combat::SpawnSpot{12, -12, 0};
		r.director.clear();
	});
	ASSERT_EQ(rig.host.world().state().keeper_defeated, 0);
	auto &a = rig.add(101, attack_once(2, 4), 0);
	auto &b = rig.add(202, [](uint64_t) { return LocalInput{}; }, 0);
	rig.run_until_host_at(180);
	rig.run_until_confirmed(180);
	ASSERT_EQ(rig.host.world().state().keeper_defeated, 1) << "keeper health " << rig.host.world().state().actors[2].hp << " at " << rig.host.world().state().actors[2].pos.z;
	for (const auto *peer : {&a, &b}) {
		expect_clean(rig, *peer, 180);
		EXPECT_EQ(peer->session->confirmed_world().state().keeper_defeated, 1);
		EXPECT_EQ(peer->session->world().state().keeper_defeated, 1);
		EXPECT_EQ(peer->session->world().traversal_data().storeys.count, 2);
	}
}

TEST(ClientSession, RiftideCitadelGroundsMapAgreesWithTheHost) {
	Rig rig("80", [](Roster &r) {
		r.floor = "citadel_grounds";
		r.level_file = "web/public/maps/citadel_grounds.arena.json";
		std::string err;
		ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + r.level_file, r.level, err)) << err;
		r.players = {
				{"ana", 1, 101, {}, combat::SpawnSpot{-2, 2, 0}},
				{"bo", 2, 202, {}, combat::SpawnSpot{2, 2, 0}},
				{"cy", 3, 303, {}, combat::SpawnSpot{0, -2, 0}},
		};
		r.director.clear();
	});
	const auto &a = rig.add(101, [](uint64_t tick) {
		LocalInput input;
		input.move_x = tick >= 20 && tick < 200 ? 1 : 0;
		input.commands = tick == 60 ? bit(combat::CMD_LIGHT) : tick == 100 ? bit(combat::CMD_SKILL_E) : 0;
		return input; }, 0);
	const auto &b = rig.add(202, [](uint64_t tick) {
		LocalInput input;
		input.move_z = tick >= 20 && tick < 200 ? -1 : 0;
		return input; }, 7000);
	const auto &c = rig.add(303, [](uint64_t tick) {
		LocalInput input;
		input.move_x = tick >= 20 && tick < 200 ? -1 : 0;
		return input; }, 14000);
	constexpr uint64_t through = 240;
	rig.run_until_host_at(through);
	rig.run_until_confirmed(through);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, 3u * through * 8 / 10);
	for (const Player *peer : {&a, &b, &c}) {
		SCOPED_TRACE(peer->session->local_actor());
		expect_clean(rig, *peer, through);
		EXPECT_EQ(peer->session->hello().floor, "citadel_grounds");
	}
}

TEST(ClientSession, TwoClientsAt80msFor1800TicksMatchTheHostByteForByte) {
	Rig rig("80");
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	rig.run_until_host_at(1800);
	rig.run_until_confirmed(1800);
	expect_clean(rig, a, 1800);
	expect_clean(rig, b, 1800);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, 2u * 1500); // both clients, nearly every advance
	EXPECT_EQ(a.session->local_actor(), 0);
	EXPECT_EQ(b.session->local_actor(), 1);
	// The prediction runs ahead of the confirmed world, and the fight happened.
	EXPECT_GT(a.session->present_tick(), a.session->confirmed_tick());
	const combat::State &st = rig.host.world().state();
	EXPECT_GT(st.actors[0].stats.hits_landed + st.actors[1].stats.hits_landed, 0);
	EXPECT_FALSE(a.sink.final_events.empty());
	EXPECT_EQ(rig.host.recording()[200].world.size(), 1u); // the director's spawn reached the clients' worlds too
}

TEST(ClientSession, OwnLightStartsOnItsTickOnTheClientAndOnTheHost) {
	constexpr uint64_t kT = 150;
	Rig rig("80");
	Player &a = rig.add(101, attack_once(1, kT), 0);
	rig.add(202, press_once(combat::CMD_LIGHT, 100000), 7000);
	const int light_1 = rig.host.world().data().find_move("light_1");
	ASSERT_GE(light_1, 0);
	int host_move = -2;
	int host_frame = -1;
	rig.on_host_tick = [&](uint64_t tick) {
		if (tick == kT) {
			host_move = rig.host.world().state().actors[0].move;
			host_frame = rig.host.world().state().actors[0].move_frame;
		}
	};
	int before = -2;
	int client_move = -2;
	int client_frame = -1;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		if (i != 0) {
			return;
		}
		if (s.present_tick() == kT - 1) {
			before = s.world().state().actors[0].move;
		} else if (s.present_tick() == kT) {
			ASSERT_EQ(s.world().tick(), kT);
			client_move = s.world().state().actors[0].move;
			client_frame = s.world().state().actors[0].move_frame;
		}
	};
	rig.run_until_host_at(kT + 5);
	ASSERT_GT(a.session->present_tick(), kT);
	EXPECT_NE(before, light_1);
	EXPECT_EQ(client_move, light_1);
	EXPECT_EQ(client_frame, 1);
	EXPECT_EQ(host_move, light_1);
	EXPECT_EQ(host_frame, 1);
	const std::vector<InputRecord> &applied = rig.host.recording()[kT].inputs; // it reached the host in time
	EXPECT_TRUE(std::any_of(applied.begin(), applied.end(),
			[](const InputRecord &r) { return r.actor == 0 && r.commands == bit(combat::CMD_LIGHT) && r.order.target == 1; }));
}

TEST(ClientSession, UntargetedLightNeverAnimatesEvenDuringPrediction) {
	Rig rig("80");
	rig.add(101, press_once(combat::CMD_LIGHT, 100), 0);
	rig.add(202, [](uint64_t) { return LocalInput{}; }, 7000);
	bool saw_press = false;
	rig.on_advance = [&](size_t i) {
		const auto &s = *rig.players[i]->session;
		if (i == 0 && s.present_tick() == 100) {
			saw_press = true;
			EXPECT_EQ(s.world().state().actors[0].move, -1);
		}
	};
	rig.run_until_host_at(105);
	EXPECT_TRUE(saw_press);
	EXPECT_EQ(rig.host.world().state().actors[0].move, -1);
}

TEST(ClientSession, AnotherPlayersDodgeShowsAfterTheBlindWindowAtTheRightFrame) {
	constexpr uint64_t kT = 200;
	Rig rig("80");
	rig.add(101, press_once(combat::CMD_LIGHT, 100000), 0);
	rig.add(202, press_once(combat::CMD_DODGE_BACK, kT), 7000);
	using MoveFrame = std::pair<int, int>;
	std::map<uint64_t, MoveFrame> bo_sees_bo;  // Bo's own predicted move and frame, by tick
	std::map<uint64_t, MoveFrame> ana_sees_bo; // Ana's, by her present
	uint64_t ana_present_at_press = 0;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		const combat::ActorState &bo = s.world().state().actors[1];
		(i == 1 ? bo_sees_bo : ana_sees_bo)[s.present_tick()] = {bo.move, bo.move_frame};
		if (i == 1 && s.present_tick() == kT) {
			ana_present_at_press = rig.players[0]->session->present_tick();
		}
	};
	rig.run_until_host_at(kT + 40);
	const MoveFrame pressed = bo_sees_bo.at(kT);
	ASSERT_GE(pressed.first, 0); // Bo's own world starts the dodge on its tick
	EXPECT_EQ(pressed.second, 1);
	ASSERT_GT(ana_present_at_press, 0u);
	// Ana's world lacks it until the record arrives, then shows it, every advance, at the frame Bo's own world had
	// on that tick.
	uint64_t seen = 0;
	int absent = 0;
	int matched = 0;
	for (auto it = ana_sees_bo.lower_bound(kT); it != ana_sees_bo.end(); ++it) {
		if (seen == 0 && it->second.first != pressed.first) {
			++absent;
			continue;
		}
		seen = seen == 0 ? it->first : seen;
		if (it->second.first != pressed.first) {
			break; // the dodge is over
		}
		ASSERT_EQ(it->second, bo_sees_bo.at(it->first)) << "Ana's present " << it->first;
		++matched;
	}
	ASSERT_GT(seen, 0u);
	EXPECT_GT(absent, 0);
	EXPECT_GT(matched, 5);
	const uint64_t blind = seen - ana_present_at_press;
	EXPECT_GE(blind, 3u);
	EXPECT_LE(blind, 9u);
}

TEST(ClientSession, WanderersKeepTheirRouteThroughPredictionAndResync) {
	Rig rig("80", [](Roster &roster) {
		std::string error;
		std::string fixture;
		ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/wander.json", fixture, error)) << error;
		auto level = nlohmann::json::parse(fixture);
		auto raid = nlohmann::json::parse(roster.level).at("raid");
		raid["seams"][2]["z"] = -22;
		level["raid"] = std::move(raid);
		roster.level = level.dump();
		roster.players[0].spot = combat::SpawnSpot{-20, 20, 0};
		roster.players[1].spot = combat::SpawnSpot{-18, 20, 0};
		roster.director.clear();
	});
	Player &a = rig.add(101, [](uint64_t) { return LocalInput{}; }, 0, uint64_t{300});
	Player &b = rig.add(202, [](uint64_t) { return LocalInput{}; }, 7000);
	std::map<uint64_t, combat::WanderState> predicted;
	size_t comparisons = 0;
	rig.on_advance = [&](size_t peer) {
		const ClientSession &session = *a.session;
		if (peer == 0 && session.world().tick() > rig.host.world().tick()) {
			predicted[session.world().tick()] = session.world().wander_state();
		}
	};
	rig.on_host_tick = [&](uint64_t tick) {
		if (const auto it = predicted.find(tick); it != predicted.end()) {
			const combat::WanderState &authoritative = rig.host.world().wander_state();
			EXPECT_EQ(std::memcmp(&authoritative, &it->second, sizeof(authoritative)), 0) << "predicted tick " << tick;
			predicted.erase(it);
			++comparisons;
		}
	};
	rig.run_until_host_at(600);
	rig.run_until_confirmed(600);
	EXPECT_EQ(rig.host.world().wander_state().ever, 1);
	EXPECT_GT(rig.host.world().wander_state().actors[2].legs, 0);
	EXPECT_GT(comparisons, 100u);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_EQ(a.session->counters().mismatches, 1u);
	EXPECT_EQ(a.session->counters().snapshots, 2u);
	EXPECT_GE(a.session->counters().last_match_tick, 600u);
	expect_clean(rig, b, 600);
	if (!a.session->desyncs().empty()) {
		std::filesystem::remove(test_dir() + "/desync_" + std::to_string(a.session->desyncs()[0].tick) + ".bin");
	}
}

TEST(ClientSession, ACorruptedHashCountsOneMismatchResyncsAndMatchesWithin30Ticks) {
	Rig rig("80");
	Player &a = rig.add(101, walk_and_swing_ana, 0, uint64_t{300});
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	uint64_t first_match = 0; // the first tick whose hash matched after the desync
	rig.on_advance = [&](size_t i) {
		const ClientSession &c = *rig.players[i]->session;
		if (i == 0 && first_match == 0 && !c.desyncs().empty() && c.counters().last_match_tick > c.desyncs()[0].tick) {
			first_match = c.counters().last_match_tick;
		}
	};
	rig.run_until_host_at(400);
	const ClientSession &s = *a.session;
	ASSERT_GT(a.tamper->tampered_tick, 0u);
	ASSERT_EQ(s.desyncs().size(), 1u);
	const Desync &d = s.desyncs()[0];
	EXPECT_EQ(d.tick, a.tamper->tampered_tick);
	EXPECT_EQ(d.ours ^ d.host, 0x5a5a5a5au);
	EXPECT_EQ(s.counters().mismatches, 1u);
	EXPECT_EQ(s.counters().resyncs, 1u);
	EXPECT_EQ(s.counters().snapshots, 2u); // the join's and the resync's
	EXPECT_GT(first_match, d.tick);
	EXPECT_LE(first_match, d.tick + 30);
	ASSERT_EQ(s.log().size(), 1u);
	EXPECT_NE(s.log()[0].find("desync at tick " + std::to_string(d.tick)), std::string::npos);
	const std::string dump = test_dir() + "/desync_" + std::to_string(d.tick) + ".bin";
	EXPECT_TRUE(std::filesystem::exists(dump)) << dump;
	std::filesystem::remove(dump);

	rig.run_until_host_at(600);
	rig.run_until_confirmed(600);
	EXPECT_EQ(s.counters().mismatches, 1u);
	EXPECT_EQ(rig.differ, 0u);
	expect_clean(rig, b, 600);
}

TEST(ClientSession, FivePercentLossFor600TicksHasNoMismatch) {
	Rig rig("40,5,5");
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	rig.run_until_host_at(600);
	rig.run_until_confirmed(600);
	expect_clean(rig, a, 600);
	expect_clean(rig, b, 600);
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, 2u * 450);
	EXPECT_GT(rig.host.counters().late_kept + rig.host.counters().duplicates, 0u); // the loss did bite
}

// #881: Bo's main thread stalls 12 s loading the floor right after the raid's hello (no frame, no poll), as the
// Windows game over \\wsl.localhost does. He keeps his connection, the raid starts once he has loaded, and his
// worlds match the host's. Once loaded, silence counts again: a 6 s stall then drops him.
TEST(ClientSession, AClientStalled12sLoadingTheFloorJoinsWithNoMismatch) {
	Rig rig("80");
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	b.load_stall_us = 12000000;
	rig.run_until_host_at(1);
	EXPECT_GE(rig.clock.now_us(), 12000000);
	EXPECT_LT(rig.clock.now_us(), int64_t{raid_config().load_timeout_s} * 1000000); // his loaded started it
	rig.run_until_host_at(600);
	rig.run_until_confirmed(600);
	expect_clean(rig, a, 600);
	expect_clean(rig, b, 600);
	EXPECT_EQ(rig.differ, 0u);

	b.phase_us += 6000000;
	rig.run_until_host_at(rig.host.world().tick() + 7 * 60);
	EXPECT_TRUE(b.session->dropped());
	EXPECT_FALSE(a.session->dropped());
}

// #890: Bo's floor scene becomes current and building it stalls his main thread 30 s (the Windows game over
// \\wsl.localhost on a busy machine). The game sends loaded only after the floor's first frames, so all of it is
// loading: past the absent-player deadline, inside kLoadingTimeoutMs. Both actors wait safely at tick zero.
TEST(ClientSession, AClientStalled30sBuildingTheFloorIsNotDropped) {
	// Keep both clients in combat for the whole 45s. This rig has no result
	// handler and should test loading and sync, not a raid ending mid-check.
	Rig rig("80", [](Roster &r) {
		for (auto &player : r.players) player.loadout.max_hp = 5000;
	});
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	b.load_stall_us = 30000000;
	rig.run_until_host_at(1);
	ASSERT_GE(rig.clock.now_us(), 30000000); // no damage or clock advance before both can control their actors
	ASSERT_EQ(rig.host.world().tick(), 1u);
	rig.run_until_host_at(45 * combat::kTickRate);
	rig.run_until_confirmed(45 * combat::kTickRate);
	for (int i : {0, 1}) EXPECT_GT(rig.host.world().state().actors[i].hp, 0);
	expect_clean(rig, a, 45 * combat::kTickRate);
	const ClientSession &s = *b.session;
	EXPECT_FALSE(s.dropped());
	EXPECT_GE(s.confirmed_tick(), 45u * combat::kTickRate);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_GT(s.counters().last_match_tick + 10, 45u * combat::kTickRate);
	EXPECT_EQ(rig.differ, 0u);
}

// #890: a client that does not load within kLoadingTimeoutMs counts as dropped. (The host's own kLoadingTimeoutMs is
// the 30 s test's: without it the host's end of the link expires at kPatientTimeoutMs and Bo is dropped there.)
TEST(ClientSession, AClientStalledPastTheLoadingTimeoutIsDropped) {
	// Keep the healthy client alive beyond the grace in a normal raid without encounters.
	Rig rig("80", [](Roster &r) {
		std::string err;
		r.level_file = "netcode/tests/fixtures/levels/raid_loot.json";
		EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + r.level_file, r.level, err)) << err;
		r.director.clear();
	});
	const auto stand = [](uint64_t) { return LocalInput{}; };
	Player &a = rig.add(101, stand, 0);
	Player &b = rig.add(202, stand, 7000);
	b.load_stall_us = int64_t{kLoadingTimeoutMs} * 1000 + 1000000;
	rig.run_until_host_at(1, kLoadingTimeoutMs + 1000);
	ASSERT_EQ(rig.host.world().tick(), 1u);
	EXPECT_GE(rig.clock.now_us(), int64_t{kLoadingTimeoutMs} * 1000);
	rig.run_until_host_at(10 * combat::kTickRate);
	EXPECT_TRUE(b.session->dropped());
	EXPECT_FALSE(a.session->dropped());
}

// #907: Bo's loaded goes out at the start of the frame right after a 12 s stall building the floor, before that
// frame's advance reads the packets that waited through it (the game's Net steps before SimDriver). ENet checks the
// timeout before it reads the acks, so loaded reads them first: he keeps his connection and his worlds match.
TEST(ClientSession, ALoadedSentRightAfterA12sStallKeepsTheConnection) {
	Rig rig("80");
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	b.loaded_first = true;
	b.load_stall_us = 12000000;
	rig.run_until_host_at(1);
	EXPECT_FALSE(b.session->dropped());
	EXPECT_GE(rig.clock.now_us(), 12000000);
	rig.run_until_host_at(600);
	rig.run_until_confirmed(600);
	expect_clean(rig, a, 600);
	expect_clean(rig, b, 600);
	EXPECT_EQ(rig.differ, 0u);
}

} // namespace
} // namespace net
