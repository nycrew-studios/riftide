// WsTransport over 127.0.0.1 (Epic 4B, #9): RFC 6455 binary framing, both channels, large packets,
// reliable delivery before disconnect, AND full Lobby + RaidHost + ClientSession running unmodified over WS.
#include "net/ws_transport.h"

#include "net/client_session.h"
#include "net/event_ledger.h"
#include "net/lobby.h"
#include "net/protocol.h"
#include "net/raid_host.h"
#include "net/saves.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include <arpa/inet.h>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <netinet/in.h>
#include <sys/socket.h>
#include <thread>
#include <unistd.h>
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

TEST(WsTransport, ListenOnLoopbackWorksAndRejectsInvalidHost) {
	WsTransport bad;
	EXPECT_FALSE(bad.listen_on("not-a-valid-ipv4", 0));

	Side server;
	Side client;
	ASSERT_TRUE(server.transport.listen_on("127.0.0.1", 0));
	const uint16_t port = server.transport.local_port();
	ASSERT_NE(port, 0);

	client.peer = client.transport.connect("127.0.0.1", port);
	ASSERT_NE(client.peer, kNoPeer);
	ASSERT_TRUE(pump(server, client, [&] { return server.connected && client.connected; }));

	const uint8_t msg[] = {7, kChannelReliable};
	ASSERT_TRUE(client.transport.send(client.peer, kChannelReliable, msg));
	ASSERT_TRUE(pump(server, client, [&] { return server.reliable.size() == 1u; }));
	EXPECT_EQ(server.reliable[0], 7);
}

namespace {

int connect_raw_ws_client(uint16_t port, Side &server) {
	const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
	if (fd < 0) {
		return -1;
	}
	sockaddr_in addr{};
	addr.sin_family = AF_INET;
	addr.sin_port = htons(port);
	::inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);
	if (::connect(fd, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) != 0) {
		::close(fd);
		return -1;
	}
	const std::string req =
			"GET / HTTP/1.1\r\n"
			"Host: 127.0.0.1:" + std::to_string(port) + "\r\n"
			"Upgrade: websocket\r\n"
			"Connection: Upgrade\r\n"
			"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
			"Sec-WebSocket-Version: 13\r\n\r\n";
	if (::send(fd, req.data(), req.size(), 0) != static_cast<ssize_t>(req.size())) {
		::close(fd);
		return -1;
	}
	const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
	while (!server.connected && std::chrono::steady_clock::now() < deadline) {
		server.poll();
		std::this_thread::sleep_for(std::chrono::milliseconds(1));
	}
	if (!server.connected) {
		::close(fd);
		return -1;
	}
	// Drain the server's 101 Switching Protocols response
	timeval tv{1, 0};
	::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
	char resp[512];
	const ssize_t got = ::recv(fd, resp, sizeof(resp), 0);
	if (got <= 0 || std::string_view(resp, static_cast<size_t>(got)).find("101") == std::string_view::npos) {
		::close(fd);
		return -1;
	}
	return fd;
}

void expect_server_drops_raw_frame(const std::vector<uint8_t> &frame, const char *label) {
	Side server;
	ASSERT_TRUE(server.transport.listen_on("127.0.0.1", 0)) << label;
	const int fd = connect_raw_ws_client(server.transport.local_port(), server);
	ASSERT_GE(fd, 0) << label;

	ASSERT_EQ(::send(fd, frame.data(), frame.size(), 0), static_cast<ssize_t>(frame.size())) << label;
	const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
	while (!server.disconnected && std::chrono::steady_clock::now() < deadline) {
		server.poll();
		std::this_thread::sleep_for(std::chrono::milliseconds(1));
	}
	::close(fd);
	EXPECT_TRUE(server.disconnected) << "Server failed to drop peer for: " << label;
}

class StubRaidStarter final : public RaidStarter {
public:
	void start(const RaidRequest &) override {}
	bool reissue(uint32_t, const std::string &, uint16_t &, uint64_t &) override { return false; }
	void poll(std::vector<RaidReport> &) override {}
};

struct RawLobbyClient {
	WsTransport ws;
	PeerId peer = kNoPeer;
	bool connected = false;
	bool disconnected = false;
	std::vector<LobbyMessage> messages;

	void poll() {
		std::vector<NetEvent> events;
		ws.poll(events);
		for (const NetEvent &e : events) {
			if (e.kind == NetEvent::Kind::kConnected) {
				connected = true;
			} else if (e.kind == NetEvent::Kind::kDisconnected) {
				disconnected = true;
			} else if (e.kind == NetEvent::Kind::kPacket) {
				LobbyMessage msg;
				if (decode_lobby(e.bytes, msg)) {
					messages.push_back(std::move(msg));
				}
			}
		}
	}

	const LobbyMessage *find(MessageId id) const {
		for (const LobbyMessage &m : messages) {
			if (m.id == id) {
				return &m;
			}
		}
		return nullptr;
	}
};

} // namespace

TEST(WsTransport, ServerDropsMalformedRfc6455Frames) {
	// 1) Unmasked client->server binary frame (RFC 6455 §5.1 violation)
	expect_server_drops_raw_frame({0x82, 0x02, 0x00, 0x42}, "unmasked binary frame");

	// 2) Non-zero RSV1 bit on a masked binary frame (0x80 | 0x40 | 0x02 = 0xC2)
	expect_server_drops_raw_frame({0xC2, 0x82, 0x11, 0x22, 0x33, 0x44, 0x11, 0x60}, "non-zero RSV1 bit");

	// 3) Oversized Ping control frame (len == 126 > 125, RFC 6455 §5.5 violation)
	std::vector<uint8_t> big_ping(8u + 126u, 0x55);
	const uint8_t ping_hdr[8] = {0x89, 0xFE, 0x00, 0x7E, 0x01, 0x02, 0x03, 0x04};
	std::memcpy(big_ping.data(), ping_hdr, sizeof(ping_hdr));
	expect_server_drops_raw_frame(big_ping, "oversized Ping control frame");

	// 4) Text frame (opcode 0x01) rejected on strictly binary WsTransport
	expect_server_drops_raw_frame({0x81, 0x81, 0x00, 0x00, 0x00, 0x00, 'a'}, "text frame");
}

TEST(WsTransport, LobbyFileSaveStoreBearerTokenAuth) {
	namespace fs = std::filesystem;
	const fs::path tmp = fs::temp_directory_path() /
			("riftide_ws_auth_test_" + std::to_string(::getpid()) + "_" +
					std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
	struct Cleanup {
		fs::path dir;
		~Cleanup() {
			std::error_code ec;
			fs::remove_all(dir, ec);
		}
	} cleanup{tmp};

	combat::PoseTexts texts;
	LobbyConfig lcfg;
	SaveRules rules;
	std::string err;
	ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, err)) << err;
	ASSERT_TRUE(load_lobby_config(repo_dir::poses() + "/net.json", lcfg, err)) << err;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;

	FileSaveStore saves((tmp / "saves").string(), std::move(rules), [] { return int64_t{1700000000}; });
	StubRaidStarter starter;
	WsTransport server_ws;
	ASSERT_TRUE(server_ws.listen_on("127.0.0.1", 0));
	const uint16_t port = server_ws.local_port();
	Lobby lobby(server_ws, starter, saves, lcfg, texts);

	auto send_hello = [&](RawLobbyClient &c, const std::string &name, const std::string &join_code) {
		c.peer = c.ws.connect("127.0.0.1", port);
		ASSERT_NE(c.peer, kNoPeer);
		const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
		while (!c.connected && std::chrono::steady_clock::now() < deadline) {
			lobby.update();
			c.poll();
			std::this_thread::sleep_for(std::chrono::milliseconds(1));
		}
		ASSERT_TRUE(c.connected);
		LobbyMessage hello;
		hello.id = MessageId::kHello;
		hello.hello = make_hello(name, join_code, texts);
		ASSERT_TRUE(c.ws.send(c.peer, kChannelReliable, encode_lobby(hello)));
	};

	auto pump_until = [&](auto pred, std::vector<RawLobbyClient *> clients) {
		const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
		while (!pred() && std::chrono::steady_clock::now() < deadline) {
			lobby.update();
			for (RawLobbyClient *c : clients) {
				c->poll();
			}
			std::this_thread::sleep_for(std::chrono::milliseconds(1));
		}
		return pred();
	};

	// 1) First login as "kael" with bearer token binds auth_hash on disk and strips it from welcome JSON
	RawLobbyClient kael1;
	send_hello(kael1, "kael", ":token_secret_1234567890");
	ASSERT_TRUE(pump_until([&] { return kael1.find(MessageId::kWelcome) != nullptr; }, {&kael1}));
	const LobbyMessage *w1 = kael1.find(MessageId::kWelcome);
	ASSERT_NE(w1, nullptr);
	EXPECT_EQ(w1->name, "kael");
	const nlohmann::json welcome_json = nlohmann::json::parse(w1->text, nullptr, false);
	ASSERT_TRUE(welcome_json.is_object());
	EXPECT_FALSE(welcome_json.contains("auth_hash")) << "auth_hash must never be sent to clients";

	const nlohmann::json disk_json = nlohmann::json::parse(std::ifstream(tmp / "saves" / "kael.json"), nullptr, false);
	ASSERT_TRUE(disk_json.is_object());
	ASSERT_TRUE(disk_json.contains("auth_hash"));
	ASSERT_TRUE(disk_json["auth_hash"].is_string());
	EXPECT_EQ(disk_json["auth_hash"].get<std::string>().size(), 64u);

	// 2) Connecting as "kael" with empty token is refused with "auth" and does NOT kick kael1
	RawLobbyClient no_token;
	send_hello(no_token, "kael", "");
	ASSERT_TRUE(pump_until([&] { return no_token.find(MessageId::kRefused) != nullptr; }, {&kael1, &no_token}));
	const LobbyMessage *r_empty = no_token.find(MessageId::kRefused);
	ASSERT_NE(r_empty, nullptr);
	EXPECT_EQ(r_empty->about, MessageId::kHello);
	EXPECT_EQ(r_empty->text, "auth");
	EXPECT_EQ(kael1.find(MessageId::kRefused), nullptr);
	EXPECT_EQ(lobby.online(), 1u);

	// 3) Connecting as "kael" with wrong token is refused with "auth" and does NOT kick kael1
	RawLobbyClient wrong_token;
	send_hello(wrong_token, "kael", ":wrong_token_1234567890");
	ASSERT_TRUE(pump_until([&] { return wrong_token.find(MessageId::kRefused) != nullptr; }, {&kael1, &wrong_token}));
	const LobbyMessage *r_wrong = wrong_token.find(MessageId::kRefused);
	ASSERT_NE(r_wrong, nullptr);
	EXPECT_EQ(r_wrong->about, MessageId::kHello);
	EXPECT_EQ(r_wrong->text, "auth");
	EXPECT_EQ(kael1.find(MessageId::kRefused), nullptr);
	EXPECT_EQ(lobby.online(), 1u);

	// 4) Reconnecting as "kael" with the matching token succeeds and replaces kael1
	RawLobbyClient kael2;
	send_hello(kael2, "kael", ":token_secret_1234567890");
	ASSERT_TRUE(pump_until(
			[&] { return kael2.find(MessageId::kWelcome) != nullptr && kael1.find(MessageId::kRefused) != nullptr; },
			{&kael1, &kael2}));
	const LobbyMessage *w2 = kael2.find(MessageId::kWelcome);
	ASSERT_NE(w2, nullptr);
	EXPECT_EQ(w2->name, "kael");
	const nlohmann::json welcome2_json = nlohmann::json::parse(w2->text, nullptr, false);
	ASSERT_TRUE(welcome2_json.is_object());
	EXPECT_FALSE(welcome2_json.contains("auth_hash"));
	EXPECT_EQ(kael1.find(MessageId::kRefused)->text, "replaced");
}

} // namespace
} // namespace net
