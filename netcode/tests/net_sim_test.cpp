// NetSim (#675, docs/architecture-online.md section 9), all on LoopTransport and a VirtualClock: what the
// simulator does to each channel, the same packets for the same seed, and the profiles of poses/net.json.
#include "net/bytes.h"
#include "net/loop_transport.h"
#include "net/net_sim.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <utility>

namespace net {
namespace {

constexpr uint16_t kPort = 7000;

NetProfiles poses_profiles() {
	NetProfiles profiles;
	std::string error;
	EXPECT_TRUE(load_net_profiles((repo_dir::poses() + "/net.json"), profiles, error)) << error;
	return profiles;
}

// A client behind a NetSim and a plain server, connected, both sides' connect events taken.
struct Pair {
	VirtualClock clock;
	LoopNetwork network{clock};
	std::unique_ptr<LoopTransport> server = network.endpoint();
	std::unique_ptr<LoopTransport> client_wire = network.endpoint();
	NetSim client;
	PeerId to_server = kNoPeer;
	PeerId to_client = kNoPeer;

	Pair(const NetSimConfig &config, uint64_t seed) :
			client(*client_wire, config, seed) {
		EXPECT_TRUE(server->listen(kPort));
		to_server = client.connect("loop", kPort);
		std::vector<NetEvent> events;
		client.poll(events); // answers the handshake: the server hears of the connect
		std::vector<NetEvent> joined;
		server->poll(joined);
		to_client = joined.at(0).peer;
		for (uint32_t ms = 0; ms <= kMaxNetDelayMs && events.empty(); ++ms) {
			client.poll(events);
			clock.advance_ms(1);
		}
		EXPECT_EQ(events.size(), 1u); // the client's connect event, after its down delay
	}
	// One millisecond: the client sends what is due, the server takes what arrived.
	void step(std::vector<NetEvent> &at_server) {
		std::vector<NetEvent> at_client;
		client.poll(at_client);
		server->poll(at_server);
		clock.advance_ms(1);
	}
};

std::vector<uint8_t> stamped(uint32_t index, int64_t sent_us) {
	ByteWriter w;
	w.write_varint(index);
	w.write_u64(static_cast<uint64_t>(sent_us));
	return w.data();
}

// 1,000 unreliable packets, one a millisecond, up through the simulator: (index, ms late) of each that arrived.
std::vector<std::pair<uint32_t, int64_t>> send_thousand(const NetSimConfig &config, uint64_t seed) {
	Pair pair(config, seed);
	std::vector<std::pair<uint32_t, int64_t>> arrived;
	std::vector<NetEvent> at_server;
	for (uint32_t i = 0; i < 1100; ++i) { // 100 ms after the last, for the latest to land
		if (i < 1000) {
			EXPECT_TRUE(pair.client.send(pair.to_server, kChannelUnreliable, stamped(i, pair.clock.now_us())));
		}
		pair.step(at_server);
		for (const NetEvent &event : at_server) {
			ByteReader r(event.bytes);
			const uint32_t index = static_cast<uint32_t>(r.read_varint());
			const int64_t sent_us = static_cast<int64_t>(r.read_u64());
			EXPECT_TRUE(r.done());
			arrived.emplace_back(index, (pair.clock.now_us() - sent_us) / 1000 - 1); // stepped once since
		}
		at_server.clear();
	}
	return arrived;
}

// Done when: 1,000 unreliable packets at 40 ms, 5 ms jitter, 1 % loss arrive 35 to 45 ms late, 980 to 998 of
// them, and the same ones for the same seed.
TEST(NetSim, UnreliableAtFortyMsJitterAndLoss) {
	const auto config = NetSim::parse("40,5,1", {});
	ASSERT_TRUE(config.has_value());
	const auto arrived = send_thousand(*config, 675);
	EXPECT_GE(arrived.size(), 980u);
	EXPECT_LE(arrived.size(), 998u);
	int64_t earliest = 1000, latest = 0;
	for (const auto &[index, late_ms] : arrived) {
		earliest = std::min(earliest, late_ms);
		latest = std::max(latest, late_ms);
	}
	EXPECT_GE(earliest, 35);
	EXPECT_LE(latest, 45);
	EXPECT_LT(earliest, 37); // the jitter spreads them over the window, not a constant
	EXPECT_GT(latest, 43);

	EXPECT_EQ(send_thousand(*config, 675), arrived);
	EXPECT_NE(send_thousand(*config, 676), arrived);
}

// Done when: a reliable 100 KB message arrives whole and in order under 5 % loss. Sent once whole and once in
// 100 pieces a millisecond apart with 20 ms of jitter, so the pieces would overtake each other if channel 0 let
// them; unreliable traffic shares the wire and loses its 5 %.
TEST(NetSim, ReliableHundredKilobytesUnderLoss) {
	const auto config = NetSim::parse("40,20,5,2", {});
	ASSERT_TRUE(config.has_value());
	Pair pair(*config, 7);
	std::vector<uint8_t> message(100 * 1024);
	for (size_t i = 0; i < message.size(); ++i) {
		message[i] = static_cast<uint8_t>(i * 31 + 7);
	}
	ASSERT_TRUE(pair.client.send(pair.to_server, kChannelReliable, message));
	std::vector<NetEvent> at_server;
	for (int ms = 0; ms < 100; ++ms) {
		const std::span<const uint8_t> piece(message.data() + ms * 1024, 1024);
		ASSERT_TRUE(pair.client.send(pair.to_server, kChannelReliable, piece));
		const uint8_t noise[] = {static_cast<uint8_t>(ms)};
		ASSERT_TRUE(pair.client.send(pair.to_server, kChannelUnreliable, noise));
		pair.step(at_server);
	}
	for (int ms = 0; ms < 200; ++ms) {
		pair.step(at_server);
	}
	std::vector<std::vector<uint8_t>> reliable;
	size_t unreliable = 0;
	for (const NetEvent &event : at_server) {
		ASSERT_EQ(event.kind, NetEvent::Kind::kPacket);
		if (event.channel == kChannelReliable) {
			reliable.push_back(event.bytes);
		} else {
			++unreliable;
		}
	}
	ASSERT_EQ(reliable.size(), 101u);
	EXPECT_EQ(reliable[0], message);
	std::vector<uint8_t> joined;
	for (size_t i = 1; i < reliable.size(); ++i) {
		joined.insert(joined.end(), reliable[i].begin(), reliable[i].end());
	}
	EXPECT_EQ(joined, message);
	EXPECT_GT(unreliable, 85u); // 100 sent, 5 % lost, 2 % duplicated
	EXPECT_LT(unreliable, 110u);
}

TEST(NetSim, DisconnectFollowsQueuedReliablePackets) {
	Pair pair(*NetSim::parse("30,10,0", {}), 1);
	const uint8_t last[] = {9};
	ASSERT_TRUE(pair.client.send(pair.to_server, kChannelReliable, last));
	pair.client.disconnect(pair.to_server);
	std::vector<NetEvent> at_server;
	for (int ms = 0; ms < 100; ++ms) {
		pair.step(at_server);
	}
	ASSERT_EQ(at_server.size(), 2u);
	EXPECT_EQ(at_server[0].kind, NetEvent::Kind::kPacket);
	EXPECT_EQ(at_server[1].kind, NetEvent::Kind::kDisconnected);
	EXPECT_EQ(pair.client.rtt_ms(pair.to_server), -1);
}

// Review of #675: with jitter, an unreliable packet sent the moment a peer connects must not reach the game
// before that peer's kConnected, nor one sent just before a disconnect after its kDisconnected.
TEST(NetSim, ConnectionEventsBracketPackets) {
	const NetSimConfig config = *NetSim::parse("40,20,0", {});
	VirtualClock clock;
	LoopNetwork network(clock);
	auto server = network.endpoint();
	auto wire = network.endpoint();
	NetSim client(*wire, config, 3);
	ASSERT_TRUE(server->listen(kPort));
	const PeerId to_server = client.connect("loop", kPort);
	const uint8_t early[] = {1};
	EXPECT_FALSE(client.send(to_server, kChannelReliable, early)); // not connected yet, as far as the game knows

	std::vector<NetEvent> at_client;
	client.poll(at_client); // answers the handshake
	std::vector<NetEvent> at_server;
	server->poll(at_server);
	const PeerId to_client = at_server.at(0).peer;
	for (int i = 0; i < 50; ++i) {
		ASSERT_TRUE(server->send(to_client, kChannelUnreliable, early));
	}
	server->disconnect(to_client);
	for (int ms = 0; ms < 200; ++ms) {
		client.poll(at_client);
		clock.advance_ms(1);
	}
	ASSERT_EQ(at_client.size(), 52u);
	EXPECT_EQ(at_client.front().kind, NetEvent::Kind::kConnected);
	EXPECT_EQ(at_client.back().kind, NetEvent::Kind::kDisconnected);
	EXPECT_FALSE(client.send(to_server, kChannelReliable, early)); // gone
}

TEST(NetSim, ParsesProfilesAndLists) {
	const NetProfiles profiles = poses_profiles();
	const auto eighty = NetSim::parse("80", profiles);
	ASSERT_TRUE(eighty.has_value());
	EXPECT_EQ(eighty->up.delay_ms, 40u);
	EXPECT_EQ(eighty->up.jitter_ms, 5u);
	EXPECT_EQ(eighty->up.loss_pct, 1u);
	EXPECT_EQ(eighty->down.delay_ms, 40u);
	const auto bad = NetSim::parse("bad", profiles);
	ASSERT_TRUE(bad.has_value());
	EXPECT_EQ(bad->down.delay_ms, 75u);
	EXPECT_EQ(bad->down.jitter_ms, 20u);
	EXPECT_EQ(bad->down.loss_pct, 5u);

	const auto listed = NetSim::parse("40,5,1", profiles);
	ASSERT_TRUE(listed.has_value());
	EXPECT_EQ(listed->up.delay_ms, eighty->up.delay_ms);
	EXPECT_EQ(listed->up.loss_pct, eighty->up.loss_pct);
	EXPECT_EQ(NetSim::parse("40,5,1,3", profiles)->up.dup_pct, 3u);

	for (const char *refused : {"", "81", "40", "40,5", "40,5,1,0,0", "40,50,1", "40,5,101", "40,,1", "40,5,1,", " 40,5,1", "-40,5,1", "9000,0,0"}) {
		EXPECT_FALSE(NetSim::parse(refused, profiles).has_value()) << refused;
	}
}

TEST(NetSim, ProfilesRefuseBadData) {
	NetProfiles profiles;
	std::string error;
	EXPECT_FALSE(parse_net_profiles("{", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"profiles": {"x": {"delay_ms": 4, "jitter_ms": 0, "loss_pct": 0, "dup_pct": 0}}})", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profile": {}})", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profiles": {}})", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profiles": {"x": {"delay_ms": 40, "jitter_ms": 5, "loss_pct": 1}}})", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profiles": {"x": {"delay_ms": 40, "jitter_ms": 5, "loss_pct": 1, "dup_pct": 0, "extra": 1}}})", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profiles": {"x": {"delay_ms": -1, "jitter_ms": 0, "loss_pct": 1, "dup_pct": 0}}})", profiles, error));
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profiles": {"x": {"delay_ms": 4, "jitter_ms": 5, "loss_pct": 1, "dup_pct": 0}}})", profiles, error));
	EXPECT_NE(error.find("\"x\""), std::string::npos);
	EXPECT_TRUE(parse_net_profiles(R"({"schema": 1, "profiles": {"x": {"delay_ms": 4, "jitter_ms": 0, "loss_pct": 0, "dup_pct": 0, "notes": "a"}}})", profiles, error));
	EXPECT_EQ(profiles.size(), 1u);
	EXPECT_FALSE(parse_net_profiles(R"({"schema": 1, "profiles": {"y": {"delay_ms": 4}}})", profiles, error));
	EXPECT_TRUE(profiles.contains("x")); // a refused file leaves the last good profiles alone
}

} // namespace
} // namespace net
