// LoopTransport (#675): the in-memory pair and star the netcode tests run on.
#include "net/loop_transport.h"

#include <gtest/gtest.h>

namespace net {
namespace {

std::vector<NetEvent> drain(Transport &t) {
	std::vector<NetEvent> events;
	t.poll(events);
	return events;
}

TEST(LoopTransport, StarRoutesEachPacketToItsPeer) {
	VirtualClock clock;
	LoopNetwork network(clock);
	auto server = network.endpoint();
	ASSERT_TRUE(server->listen(7000));
	EXPECT_FALSE(network.endpoint()->listen(7000)); // the port is taken
	auto a = network.endpoint();
	auto b = network.endpoint();
	EXPECT_EQ(a->connect("loop", 7001), kNoPeer); // nobody listens there
	const PeerId a_server = a->connect("loop", 7000);
	const PeerId b_server = b->connect("loop", 7000);
	ASSERT_NE(a_server, kNoPeer);
	ASSERT_NE(b_server, kNoPeer);

	EXPECT_TRUE(drain(*server).empty()); // the listener hears of a connect once the connecting end polls
	EXPECT_EQ(drain(*a).at(0).kind, NetEvent::Kind::kConnected);
	drain(*b);
	const auto joined = drain(*server);
	ASSERT_EQ(joined.size(), 2u);
	EXPECT_EQ(joined[0].kind, NetEvent::Kind::kConnected);
	const PeerId server_a = joined[0].peer;
	const PeerId server_b = joined[1].peer;
	EXPECT_NE(server_a, server_b);

	const uint8_t to_a[] = {1};
	const uint8_t to_b[] = {2};
	ASSERT_TRUE(server->send(server_a, kChannelReliable, to_a));
	ASSERT_TRUE(server->send(server_b, kChannelUnreliable, to_b));
	EXPECT_FALSE(server->send(99, kChannelReliable, to_a));  // unknown peer
	EXPECT_FALSE(server->send(server_a, kChannels, to_a));   // no such channel
	const auto at_a = drain(*a);
	const auto at_b = drain(*b);
	ASSERT_EQ(at_a.size(), 1u);
	ASSERT_EQ(at_b.size(), 1u);
	EXPECT_EQ(at_a[0].peer, a_server);
	EXPECT_EQ(at_a[0].bytes, std::vector<uint8_t>{1});
	EXPECT_EQ(at_b[0].channel, kChannelUnreliable);
	EXPECT_EQ(at_b[0].bytes, std::vector<uint8_t>{2});

	a->disconnect(a_server);
	EXPECT_EQ(drain(*a).at(0).kind, NetEvent::Kind::kDisconnected);
	const auto left = drain(*server);
	ASSERT_EQ(left.size(), 1u);
	EXPECT_EQ(left[0].kind, NetEvent::Kind::kDisconnected);
	EXPECT_EQ(left[0].peer, server_a);
	EXPECT_EQ(server->rtt_ms(server_a), -1);
	EXPECT_EQ(server->rtt_ms(server_b), 0);

	b.reset(); // a closed endpoint disconnects its peers
	EXPECT_EQ(drain(*server).at(0).peer, server_b);
}

// ENet's timeouts (#881): an endpoint that does not poll for longer than a link's timeout loses the link at both
// ends; kPatientTimeoutMs until its owner sets another.
TEST(LoopTransport, AStalledEndpointLosesItsLinksAfterTheirTimeout) {
	VirtualClock clock;
	LoopNetwork network(clock);
	auto server = network.endpoint();
	ASSERT_TRUE(server->listen(7000));
	auto a = network.endpoint();
	auto b = network.endpoint();
	const PeerId a_server = a->connect("loop", 7000);
	const PeerId b_server = b->connect("loop", 7000);
	const uint8_t early[] = {1};
	EXPECT_FALSE(a->send(a_server, kChannelReliable, early)); // not before its kConnected
	drain(*a);
	drain(*b);
	const auto joined = drain(*server);
	ASSERT_EQ(joined.size(), 2u);
	const PeerId server_a = joined[0].peer;
	EXPECT_TRUE(server->set_timeout_ms(server_a, kPeerTimeoutMs));
	EXPECT_FALSE(server->set_timeout_ms(99, kPeerTimeoutMs));
	EXPECT_FALSE(server->set_timeout_ms(server_a, 0));

	// a stalls 12 s: past the 5 s its link to the server was given there. b, as patient as a new link is, stalls 12 s
	// too and keeps its link; it loses it past kPatientTimeoutMs.
	for (int s = 0; s < 12; ++s) {
		clock.advance_ms(1000);
		drain(*server);
	}
	EXPECT_EQ(server->rtt_ms(server_a), -1);
	const auto at_a = drain(*a);
	ASSERT_EQ(at_a.size(), 1u);
	EXPECT_EQ(at_a[0].kind, NetEvent::Kind::kDisconnected);
	EXPECT_TRUE(drain(*b).empty());
	EXPECT_EQ(b->rtt_ms(b_server), 0);
	clock.advance_ms(kPatientTimeoutMs + 1);
	const auto at_b = drain(*b);
	ASSERT_EQ(at_b.size(), 1u);
	EXPECT_EQ(at_b[0].kind, NetEvent::Kind::kDisconnected);

	// A connect the listener never heard of (the connecting end never polled) ends silently there.
	auto c = network.endpoint();
	c->connect("loop", 7000);
	clock.advance_ms(kPatientTimeoutMs + 1);
	EXPECT_EQ(drain(*server).size(), 1u); // b's link, dropped at b's poll above
	const auto at_c = drain(*c);
	ASSERT_EQ(at_c.size(), 2u); // its kConnected, then the timeout
	EXPECT_EQ(at_c[1].kind, NetEvent::Kind::kDisconnected);
}

} // namespace
} // namespace net
