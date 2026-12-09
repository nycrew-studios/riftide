// net::Bot (#682) on the test raid level, in virtual time: three bots in two squads at 80 ms over LoopTransport and
// NetSim against a RaidHost. They join, fight (the host applies their lights), never disagree with the host, and the
// same seeds play the same raid twice. The full raid is make net-soak's.
#include "raid_rig.h"

#include "bot.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <memory>
#include <vector>

namespace net {
namespace {

using namespace testrig;

struct BotRun {
	uint64_t checksum = 0;
	uint64_t lights = 0;   // records the host applied with a light press
	uint64_t mismatches = 0;
	bool all_ready = true;
};

BotRun run_bots(uint64_t ticks) {
	VirtualClock clock;
	LoopNetwork network(clock);
	std::unique_ptr<LoopTransport> server = network.endpoint();
	RaidHost host(*server, raid_config());
	Roster roster = test_roster();
	roster.players.push_back({"cy", 1, 303, {}, combat::SpawnSpot{-1.5, -12, 0}});
	std::string err;
	EXPECT_TRUE(server->listen(kRaidPort));
	EXPECT_TRUE(host.start(roster, err)) << err;
	NetProfiles profiles;
	EXPECT_TRUE(load_net_profiles((repo_dir::poses() + "/net.json"), profiles, err)) << err;
	const std::optional<NetSimConfig> profile = NetSim::parse("80", profiles);
	EXPECT_TRUE(profile.has_value());

	struct Seat {
		std::unique_ptr<LoopTransport> wire;
		std::unique_ptr<NetSim> sim;
		Recorder sink;
		std::unique_ptr<Bot> bot;
		int64_t phase_us = 0;
		uint64_t frames = 0;
	};
	std::vector<std::unique_ptr<Seat>> seats;
	for (size_t i = 0; i < roster.players.size(); ++i) {
		auto seat = std::make_unique<Seat>();
		seat->wire = network.endpoint();
		seat->sim = std::make_unique<NetSim>(*seat->wire, *profile, 31 + i);
		seat->bot = std::make_unique<Bot>(*seat->sim, pose_texts(), client_config(), seat->sink, 5 + uint32_t(i));
		seat->phase_us = int64_t(i) * 5000;
		EXPECT_TRUE(seat->bot->join("loop", kRaidPort, roster.players[i].ticket));
		seats.push_back(std::move(seat));
	}
	for (int64_t ms = 0; ms < int64_t(ticks) * 20 && host.world().tick() < ticks; ++ms) {
		host.tick();
		for (auto &seat : seats) {
			if (clock.now_us() >= seat->phase_us + int64_t(seat->frames) * 1000000 / combat::kTickRate) {
				++seat->frames;
				seat->bot->advance();
			}
		}
		clock.advance_ms(1);
	}
	BotRun out;
	EXPECT_EQ(host.world().tick(), ticks);
	out.checksum = host.world().checksum();
	for (const TickLog &log : host.recording()) {
		for (const InputRecord &r : log.inputs) {
			out.lights += (r.commands & bit(combat::CMD_LIGHT)) != 0 ? 1 : 0;
		}
	}
	for (const auto &seat : seats) {
		out.mismatches += seat->bot->session().counters().mismatches;
		out.all_ready = out.all_ready && seat->bot->session().ready();
	}
	return out;
}

TEST(Bot, ThreeBotsAt80msFightWithoutAMismatchAndReplayTheSameRaid) {
	const BotRun a = run_bots(900);
	EXPECT_TRUE(a.all_ready);
	EXPECT_EQ(a.mismatches, 0u);
	EXPECT_GT(a.lights, 10u);
	const BotRun b = run_bots(900);
	EXPECT_EQ(a.checksum, b.checksum);
	EXPECT_EQ(a.lights, b.lights);
}

} // namespace
} // namespace net
