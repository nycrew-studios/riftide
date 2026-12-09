// EnetTransport over 127.0.0.1 (#675): connect, 100 packets each way on both channels, disconnect. The one netcode
// test on a real socket and the machine's clock; skipped, saying why, where sockets are unavailable.
#include "net/enet_transport.h"

#include <gtest/gtest.h>

#include <chrono>
#include <thread>

namespace net {
namespace {

constexpr int kPackets = 100;
constexpr int64_t kGiveUpUs = 10'000'000; // a hung exchange fails here, not at the tier's time limit

struct Side {
	EnetTransport transport;
	PeerId peer = kNoPeer;
	bool connected = false;
	bool disconnected = false;
	size_t reliable_when_gone = 0;   // how many reliable packets had arrived when kDisconnected did
	std::vector<uint8_t> reliable;   // the first byte of each, in arrival order
	std::vector<uint8_t> unreliable;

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
			}
		}
	}
};

// Poll both sides until `done` or the give-up time; true when done.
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

void send_all(Side &side) {
	for (int i = 0; i < kPackets; ++i) {
		for (uint8_t channel = 0; channel < kChannels; ++channel) {
			const uint8_t bytes[] = {static_cast<uint8_t>(i), channel};
			EXPECT_TRUE(side.transport.send(side.peer, channel, bytes));
		}
	}
}

TEST(EnetTransport, LocalhostBothChannelsBothWays) {
	Side server;
	Side client;
	if (!server.transport.available() || !server.transport.listen(0)) {
		GTEST_SKIP() << "sockets unavailable: ENet could not start or bind a UDP port on this machine";
	}
	const uint16_t port = server.transport.local_port();
	ASSERT_NE(port, 0);
	client.peer = client.transport.connect("127.0.0.1", port);
	ASSERT_NE(client.peer, kNoPeer);
	ASSERT_TRUE(pump(server, client, [&] { return server.connected && client.connected; })) << "no connection";
	EXPECT_GE(client.transport.rtt_ms(client.peer), 0);

	send_all(server);
	send_all(client);
	const auto all_in = [&] {
		return server.reliable.size() == kPackets && client.reliable.size() == kPackets &&
				server.unreliable.size() == kPackets && client.unreliable.size() == kPackets;
	};
	ASSERT_TRUE(pump(server, client, all_in)) << "server got " << server.reliable.size() << " reliable, "
											  << server.unreliable.size() << " unreliable; client got "
											  << client.reliable.size() << ", " << client.unreliable.size();
	for (int i = 0; i < kPackets; ++i) {
		EXPECT_EQ(server.reliable[i], i);
		EXPECT_EQ(client.reliable[i], i);
	}

	// A connect abandoned before its handshake: ENet resets the peer silently, the transport still reports it.
	EnetTransport quitter;
	const PeerId abandoned = quitter.connect("127.0.0.1", port);
	ASSERT_NE(abandoned, kNoPeer);
	quitter.disconnect(abandoned);
	std::vector<NetEvent> quit_events;
	quitter.poll(quit_events);
	ASSERT_EQ(quit_events.size(), 1u);
	EXPECT_EQ(quit_events[0].kind, NetEvent::Kind::kDisconnected);
	EXPECT_EQ(quit_events[0].peer, abandoned);
	EXPECT_EQ(quitter.rtt_ms(abandoned), -1);

	client.transport.disconnect(client.peer);
	ASSERT_TRUE(pump(server, client, [&] { return server.disconnected && client.disconnected; })) << "no disconnect";
	EXPECT_EQ(server.transport.rtt_ms(server.peer), -1);
	EXPECT_FALSE(client.transport.send(client.peer, kChannelReliable, std::vector<uint8_t>{1}));
}

// #859: the lobby's refusal is a reliable packet sent and then a disconnect in the same breath; the client must get it.
TEST(EnetTransport, DisconnectDeliversReliablePacketsSentBeforeIt) {
	Side server;
	Side client;
	if (!server.transport.available() || !server.transport.listen(0)) {
		GTEST_SKIP() << "sockets unavailable: ENet could not start or bind a UDP port on this machine";
	}
	client.peer = client.transport.connect("127.0.0.1", server.transport.local_port());
	ASSERT_NE(client.peer, kNoPeer);
	ASSERT_TRUE(pump(server, client, [&] { return server.connected && client.connected; })) << "no connection";

	const uint8_t refusal[] = {7, kChannelReliable};
	ASSERT_TRUE(server.transport.send(server.peer, kChannelReliable, refusal));
	server.transport.disconnect(server.peer);
	ASSERT_TRUE(pump(server, client, [&] { return server.disconnected && client.disconnected; })) << "no disconnect";
	EXPECT_EQ(client.reliable, std::vector<uint8_t>{7}) << "the packet sent before the disconnect was dropped";
	EXPECT_EQ(client.reliable_when_gone, 1u) << "the disconnect came before the packet";
}

} // namespace
} // namespace net
