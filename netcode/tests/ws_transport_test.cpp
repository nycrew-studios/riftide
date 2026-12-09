// WsTransport over 127.0.0.1 (Epic 4B, #9): RFC 6455 binary framing, both channels, large packets,
// reliable delivery before disconnect, AND full Lobby + RaidHost + ClientSession running unmodified over WS.
#include "net/ws_transport.h"

#include "net/client_session.h"
#include "net/event_ledger.h"
#include "net/lobby.h"
#include "net/protocol.h"
#include "net/raid_host.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <chrono>
#include <cstring>
#include <thread>
#include <vector>

namespace net {
namespace {

constexpr int kPackets = 80;
constexpr int64_t kGiveUpUs = 10'000'000;

struct Side {
	WsTransport transport;
	PeerId peer = kNoPeer;
	bool connected = false;
	bool disconnected = false;
	size_t reliable_when_gone = 0;
	std::vector<uint8_t> reliable;
	std::vector<uint8_t> unreliable;
	std::vector<std::vector<uint8_t>> large_reliable;

	void poll() {
		std::vector<NetEvent> events;
		transport.poll(events);
		for (const NetEvent &event : events) {
			if (event.kind == NetEvent::Kind::kConnected) {
				connected = true;
				peer = event.peer;
			} else if (event.kind == NetEvent::Kind::kDisconnected) {
				disconnected = true;
				reliable_when_gone = reliable.size();
			} else if (event.bytes.size() == 2 && event.bytes[1] == event.channel) {
				(event.channel == kChannelReliable ? reliable : unreliable).push_back(event.bytes[0]);
			} else if (event.channel == kChannelReliable && event.bytes.size() > 2) {
				large_reliable.push_back(event.bytes);
			}
		}
	}
};

template <typename Done>
bool pump(Side &a, Side &b, Done done) {
	const int64_t until_us = a.transport.clock().now_us() + kGiveUpUs;
	while (!done()) {
		if (a.transport.clock().now_us() > until_us) {
			return false;
		}
		a.poll();
		b.poll();
		std::this_thread::sleep_for(std::chrono::milliseconds(1));
	}
	return true;
}

TEST(WsTransport, LocalhostBothChannelsLargeFramesAndDisconnect) {
	Side server;
	Side client;
	ASSERT_TRUE(server.transport.listen(0));
	const uint16_t port = server.transport.local_port();
	ASSERT_NE(port, 0);

	client.peer = client.transport.connect("127.0.0.1", port);
	ASSERT_NE(client.peer, kNoPeer);
	ASSERT_TRUE(pump(server, client, [&] { return server.connected && client.connected; })) << "WS handshake failed";
	EXPECT_GE(client.transport.rtt_ms(client.peer), 0);

	// Both channels, both directions
	for (int i = 0; i < kPackets; ++i) {
		const uint8_t r[] = {static_cast<uint8_t>(i), kChannelReliable};
		const uint8_t u[] = {static_cast<uint8_t>(i), kChannelUnreliable};
		ASSERT_TRUE(server.transport.send(server.peer, kChannelReliable, r));
		ASSERT_TRUE(client.transport.send(client.peer, kChannelReliable, r));
		ASSERT_TRUE(server.transport.send(server.peer, kChannelUnreliable, u));
		ASSERT_TRUE(client.transport.send(client.peer, kChannelUnreliable, u));
	}
	ASSERT_TRUE(pump(server, client, [&] {
		return server.reliable.size() == kPackets && client.reliable.size() == kPackets;
	})) << "reliable packets lost";
	for (int i = 0; i < kPackets; ++i) {
		EXPECT_EQ(server.reliable[i], i);
		EXPECT_EQ(client.reliable[i], i);
	}
	// Channel 1 unreliable packets delivered (may coalesce under burst, at least some arrive)
	EXPECT_GT(server.unreliable.size(), 0u);
	EXPECT_GT(client.unreliable.size(), 0u);

	// Large 128 KiB payload (64-bit extended length framing test, bigger than raid snapshots)
	std::vector<uint8_t> big(131072);
	for (size_t i = 0; i < big.size(); ++i) {
		big[i] = static_cast<uint8_t>((i * 37u + 13u) & 0xFFu);
	}
	ASSERT_TRUE(server.transport.send(server.peer, kChannelReliable, big));
	ASSERT_TRUE(pump(server, client, [&] { return client.large_reliable.size() == 1u; })) << "large frame failed";
	EXPECT_EQ(client.large_reliable[0], big);

	// Boundary checks
	EXPECT_FALSE(client.transport.send(client.peer, kChannels, big));
	EXPECT_FALSE(client.transport.send(999999u, kChannelReliable, big));
	EXPECT_FALSE(client.transport.set_timeout_ms(client.peer, 0));
	EXPECT_TRUE(client.transport.set_timeout_ms(client.peer, kPeerTimeoutMs));

	// Abandoned connect before handshake
	WsTransport quitter;
	const PeerId abandoned = quitter.connect("127.0.0.1", port);
	ASSERT_NE(abandoned, kNoPeer);
	quitter.disconnect(abandoned);
	std::vector<NetEvent> quit_events;
	quitter.poll(quit_events);
	ASSERT_EQ(quit_events.size(), 1u);
	EXPECT_EQ(quit_events[0].kind, NetEvent::Kind::kDisconnected);
	EXPECT_EQ(quit_events[0].peer, abandoned);
	EXPECT_EQ(quitter.rtt_ms(abandoned), -1);

	// Clean disconnect
	client.transport.disconnect(client.peer);
	ASSERT_TRUE(pump(server, client, [&] { return server.disconnected && client.disconnected; })) << "no disconnect";
	EXPECT_EQ(server.transport.rtt_ms(server.peer), -1);
}

TEST(WsTransport, DisconnectDeliversReliablePacketsSentBeforeIt) {
	Side server;
	Side client;
	ASSERT_TRUE(server.transport.listen(0));
	client.peer = client.transport.connect("127.0.0.1", server.transport.local_port());
	ASSERT_NE(client.peer, kNoPeer);
	ASSERT_TRUE(pump(server, client, [&] { return server.connected && client.connected; }));

	const uint8_t refusal[] = {42, kChannelReliable};
	ASSERT_TRUE(server.transport.send(server.peer, kChannelReliable, refusal));
	server.transport.disconnect(server.peer);
	ASSERT_TRUE(pump(server, client, [&] { return server.disconnected && client.disconnected; }));
	EXPECT_EQ(client.reliable, std::vector<uint8_t>{42});
	EXPECT_EQ(client.reliable_when_gone, 1u);
}

TEST(WsTransport, RaidHostAndClientSessionRunUnmodifiedOverWebSocket) {
	combat::PoseTexts texts;
	std::string err;
	ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, err)) << err;

	RaidConfig rcfg;
	ClientConfig ccfg;
	EventConfig ecfg;
	ASSERT_TRUE(load_raid_config(repo_dir::poses() + "/net.json", rcfg, err)) << err;
	ASSERT_TRUE(load_client_config(repo_dir::poses() + "/net.json", ccfg, err)) << err;
	ASSERT_TRUE(load_event_config(repo_dir::poses() + "/net.json", ecfg, err)) << err;

	Roster roster;
	roster.raid_id = 77;
	roster.seed = 4242;
	roster.floor = "sunken_vault";
	roster.level_file = "web/public/maps/sunken_vault.arena.json";
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + roster.level_file, roster.level, err)) << err;
	roster.texts = texts;
	roster.players = {
			{"ana", 1, 1001, {}, combat::SpawnSpot{0, 14, 0}, "player"},
			{"[BOT] Rival", 2, 1002, {}, std::nullopt, "player", combat::BOT_NORMAL, true},
	};

	WsTransport server_ws;
	ASSERT_TRUE(server_ws.listen(0));
	const uint16_t port = server_ws.local_port();

	RaidHost host(server_ws, rcfg);
	ASSERT_TRUE(host.start(roster, err)) << err;

	WsTransport client_ws;
	EventLedger ledger(ecfg);
	ClientSession client(client_ws, texts, ccfg, ledger);
	ASSERT_TRUE(client.join("127.0.0.1", port, 1001));

	const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(8);
	bool sent_loaded = false;
	while (std::chrono::steady_clock::now() < deadline && client.confirmed_tick() < 60u) {
		host.tick();
		if (client.ready() && !sent_loaded) {
			ASSERT_TRUE(client.loaded());
			sent_loaded = true;
		}
		LocalInput in;
		if (client.present_tick() >= 5 && client.present_tick() < 40) {
			in.move_z = combat::Real(-1.0f);
		}
		if (client.present_tick() == 15) {
			in.commands = 1u << combat::CMD_LIGHT;
		}
		client.advance(in);
		std::this_thread::sleep_for(std::chrono::milliseconds(5));
	}

	EXPECT_TRUE(client.ready());
	EXPECT_FALSE(client.dropped());
	EXPECT_GE(client.confirmed_tick(), 60u);
	EXPECT_EQ(client.counters().mismatches, 0u);
	EXPECT_EQ(client.counters().bad_packets, 0u);
	EXPECT_EQ(client.hello().floor, "sunken_vault");
	EXPECT_EQ(client.hello().players.size(), 2u);
}

} // namespace
} // namespace net
