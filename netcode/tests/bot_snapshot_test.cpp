// In-sim bots online (#1019, part A): the snapshot, the state hash and the client's restore carry BotsState. The
// session rig (raid_rig.h) at 80 ms on the test raid level: Ana is a person, Bo a Normal bot with no connection
// (RosterPlayer::bot). The raid starts on Ana's loaded alone; Ana's world takes Bo's brain from the join's snapshot,
// then her frames stall for 1.5 s mid-raid (over resync_after_ticks), the host sends her a snapshot, and her world
// restores every bot from it: her confirmed world equals the host's (BotsState included) byte for byte on every
// advance, with no hash mismatch, and the host's recording replays the bot to its checksums.
#include "raid_rig.h"

#include "combat/bots.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <cstring>
#include <memory>

namespace net {
namespace {

using namespace testrig;

constexpr uint64_t kStallAt = 300;           // Ana's frames stop once the host is here
constexpr int64_t kStallUs = 1500 * 1000;    // for 90 ticks: past resync_after_ticks (64), inside kPeerTimeoutMs
constexpr uint64_t kRunTo = 900;

// The host's recording through parse_script and run_script, as combat_replay runs it: the host's checksums.
void expect_recording_replays(const RaidHost &host) {
	std::string text;
	std::string err;
	ASSERT_TRUE(host.recording_script(text, err)) << err;
	EXPECT_NE(text.find("\"bot\":\"normal\""), std::string::npos);
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto world = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*world, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*world, script, err)) << err;
	EXPECT_EQ(world->checksum(), host.world().checksum());
	EXPECT_EQ(world->raid_checksum(), host.world().raid_checksum());
}

void bo_is_a_bot(Roster &r) {
	r.level_file = "netcode/tests/fixtures/levels/raid_test.json";
	r.players[1].bot = combat::BOT_NORMAL;
}

TEST(BotsOnline, AResyncMidRaidRestoresTheBotsWithNoMismatch) {
	Rig rig("80", bo_is_a_bot);
	Player &ana = rig.add(101, walk_and_swing_ana, 0);
	const combat::World &host = rig.host.world();
	ASSERT_TRUE(host.is_bot(1));
	const combat::ActorState bo_at_start = host.state().actors[1];
	const int bo_slot = bo_at_start.player_slot;
	const auto bots_at_start = std::make_unique<combat::BotsState>(host.bots_state());

	uint64_t resync_confirmed = 0; // Ana's confirmed tick when the resync's snapshot landed
	bool stalled = false;
	rig.on_advance = [&](size_t) {
		const ClientSession &s = *ana.session;
		if (!s.ready()) {
			return;
		}
		if (s.counters().snapshots == 1) { // the join's: Bo's brain is already in it
			EXPECT_EQ(s.confirmed_world().bots_state().ever, 1);
			EXPECT_TRUE(s.confirmed_world().is_bot(1));
		}
		if (s.counters().snapshots == 2 && resync_confirmed == 0) {
			resync_confirmed = s.confirmed_tick();
		}
		if (!stalled && rig.host.world().tick() >= kStallAt) { // the next frames come 1.5 s later
			stalled = true;
			ana.phase_us += kStallUs;
		}
	};
	rig.run_until_host_at(kRunTo);
	rig.run_until_confirmed(kRunTo);

	ASSERT_TRUE(stalled);
	const ClientSession &s = *ana.session;
	EXPECT_GT(resync_confirmed, kStallAt) << "the host never sent the stalled client a snapshot";
	EXPECT_EQ(s.counters().snapshots, 2u); // the join's and the resync's
	EXPECT_EQ(s.counters().resyncs, 0u);   // the host's, not a request after a mismatch
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_GE(s.counters().last_match_tick, kRunTo - 10);
	EXPECT_TRUE(s.log().empty());
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, (kRunTo - kStallAt) / 2);

	// Bo's brain ran on the host and in Ana's world alike: it moved and drew, and her copy is the host's.
	const combat::ActorState &bo = host.state().actors[1];
	EXPECT_TRUE(bo.pos.x != bo_at_start.pos.x || bo.pos.z != bo_at_start.pos.z) << "the bot never moved";
	EXPECT_NE(host.bots_state().players[bo_slot].rng, bots_at_start->players[bo_slot].rng) << "the bot never drew";

	expect_recording_replays(rig.host);
}

// #1019's fill: a bot with no spot and its kit stands in the level's room farthest from the start (raid_test.json's
// fight room), clear of rock, and the recording keeps that spot and the kit, so it replays to the host's checksums.
TEST(BotsOnline, ABotWithNoSpotStandsInAFarRoomAndTheRecordingReplaysIt) {
	Rig rig("80", [](Roster &r) {
		bo_is_a_bot(r);
		r.players[1].spot.reset();
		r.players[1].kit = true;
	});
	rig.add(101, walk_and_swing_ana, 0);
	const combat::World &host = rig.host.world();
	const combat::Vec3 bo = host.state().actors[1].pos;
	EXPECT_LT(bo.z, -24.0f) << "Bo stands in the fight room (z -72 to -24), not the start room";
	rig.run_until_host_at(400);
	rig.run_until_confirmed(400);
	EXPECT_EQ(rig.players[0]->session->counters().mismatches, 0u);
	EXPECT_EQ(rig.differ, 0u);
	expect_recording_replays(rig.host);
}

// A filled raid as the lobby makes one (#1019): Ana and Bo, then three bot squads of wizards, archers and swordsmen
// with their kits and no spots. Ana stalls 10 s building the floor and both stall again mid-raid, so every client
// world is rebuilt from snapshots; it must match the host's on every hash (the archers' ArcherState travels too: a
// game playthrough with archer bots desynced 4 times before it did).
TEST(BotsOnline, AFilledRaidWithArcherBotsResyncsWithNoMismatch) {
	Rig rig("80", [](Roster &r) {
		r.level_file = "netcode/tests/fixtures/levels/raid_test.json";
		const char *kinds[] = {"wizard", "wizard", "z_archer", "player", "z_archer", "wizard", "wizard", "z_archer", "player"};
		for (int i = 0; i < 9; ++i) {
			RosterPlayer bot{"[BOT] b" + std::to_string(i), 3 + i / 3, uint64_t(500 + i), {}, std::nullopt, kinds[i]};
			bot.bot = combat::BOT_NORMAL;
			bot.kit = true;
			r.players.push_back(bot);
		}
	});
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000);
	a.load_stall_us = 10000000;
	b.load_stall_us = 900000;
	bool first = false;
	bool second = false;
	rig.on_advance = [&](size_t) {
		const uint64_t t = rig.host.world().tick();
		if (!first && t >= 300) {
			first = true;
			a.phase_us += 1125000;
			b.phase_us += 1500000;
		}
		if (!second && t >= 700) {
			second = true;
			a.phase_us += 1500000;
		}
	};
	rig.run_until_host_at(1200);
	rig.run_until_confirmed(1200);
	for (const Player *p : {&a, &b}) {
		const ClientSession &s = *p->session;
		EXPECT_GE(s.counters().snapshots, 2u) << s.local_actor();
		EXPECT_EQ(s.counters().mismatches, 0u) << s.local_actor();
		EXPECT_TRUE(s.log().empty()) << s.local_actor();
	}
	EXPECT_EQ(rig.differ, 0u);
	EXPECT_GT(rig.compared, 1000u);
}

// A bot's ticket is no seat: its actor is its brain's.
TEST(BotsOnline, AJoinWithABotsTicketIsRefused) {
	Rig rig("80", bo_is_a_bot);
	rig.add(202, walk_and_swing_bo, 0);
	rig.run_until_host_at(1, 2000);
	EXPECT_FALSE(rig.players[0]->session->ready());
	EXPECT_EQ(rig.host.counters().refused_tickets, 1u);
}

// The snapshot's bot and archer words round-trip; one changed bot word changes the hash once a bot has been set, one
// changed archer word always.
TEST(BotsOnline, TheSnapshotCarriesBotsStateAndTheHashSeesIt) {
	Rig rig("80", bo_is_a_bot);
	const combat::World &w = rig.host.world();
	ByteWriter bytes;
	encode_snapshot(w.state(), w.raid_state(), w.down_state(), w.drops_state(), w.search_state(), bytes, nullptr,
			nullptr, nullptr, &w.bots_state(), &w.archer_state());
	auto state = std::make_unique<combat::State>();
	combat::RaidState raid;
	combat::DownState down;
	auto drops = std::make_unique<combat::DropsState>();
	auto search = std::make_unique<combat::SearchState>();
	auto bots = std::make_unique<combat::BotsState>();
	auto archer = std::make_unique<combat::ArcherState>();
	ByteReader rd(bytes.data());
	auto passives = std::make_unique<combat::PassiveState>(); // skills_v2 step 7: its presence word ends the bytes
	ASSERT_TRUE(decode_snapshot(rd, *state, raid, down, *drops, *search, nullptr, nullptr, nullptr, bots.get(),
			archer.get(), nullptr, passives.get()));
	EXPECT_TRUE(rd.done());
	EXPECT_EQ(std::memcmp(bots.get(), &w.bots_state(), sizeof(combat::BotsState)), 0);
	EXPECT_EQ(std::memcmp(archer.get(), &w.archer_state(), sizeof(combat::ArcherState)), 0);
	const auto hash = [&] {
		return state_hash(*state, raid, down, *drops, *search, nullptr, nullptr, nullptr, bots.get(), archer.get());
	};
	const uint64_t h = hash();
	EXPECT_EQ(h, state_hash(w));
	archer->actors[0].precision_stacks ^= 1; // the archers' state is always in it
	EXPECT_NE(h, hash());
	archer->actors[0].precision_stacks ^= 1;
	bots->players[w.state().actors[1].player_slot].rng ^= 1;
	EXPECT_NE(h, hash());
	bots->ever = 0; // no bot set: the hash skips the state, as World::raid_checksum() does
	EXPECT_EQ(state_hash(*state, raid, down, *drops, *search, nullptr, nullptr, nullptr, nullptr, archer.get()), hash());
}

} // namespace
} // namespace net
