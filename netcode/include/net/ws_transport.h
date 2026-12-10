// Browser-compatible WebSocket transport (Epic 4B, #9): RFC 6455 binary framing over POSIX TCP sockets.
//
// Preserves net::Transport's two-channel contract:
//   - Byte 0 of every binary WS frame is the channel/control tag:
//       0x00 = kChannelReliable   (ordered, never dropped)
//       0x01 = kChannelUnreliable (low-latency tick/input; stale queued frames dropped under backpressure)
//       0x02 = kWsControlPing     (8-byte LE timestamp us; echoed as 0x03 for RTT & liveness)
//       0x03 = kWsControlPong     (8-byte LE timestamp us)
//
// Zero external dependencies (embedded RFC 3174 SHA-1 + Base64 for the RFC 6455 handshake).
// One endpoint is a server (listen) or a client (connect), polled on one thread on SteadyClock.
#pragma once

#include "net/transport.h"

#include <cstdint>
#include <deque>
#include <map>
#include <string>
#include <vector>

namespace net {

constexpr uint8_t kWsTagReliable = 0x00;
constexpr uint8_t kWsTagUnreliable = 0x01;
constexpr uint8_t kWsTagPing = 0x02;
constexpr uint8_t kWsTagPong = 0x03;

constexpr size_t kMaxWsPeers = 512;
constexpr size_t kMaxWsPendingUnreliable = 4; // drop oldest queued ch1 packets beyond this to prevent bufferbloat
constexpr uint32_t kWsHandshakeTimeoutMs = 5000; // server-side handshake deadline (defeats Slowloris)
constexpr size_t kMaxWsPendingReliableBytes = 8 * 1024 * 1024; // 8 MiB per-peer reliable outbound cap
constexpr size_t kMaxWsInBufBytes = 2 * (kMaxPacketBytes + 64); // per-peer inbound buffer cap

class WsTransport final : public Transport {
public:
	WsTransport();
	~WsTransport() override;
	WsTransport(const WsTransport &) = delete;
	WsTransport &operator=(const WsTransport &) = delete;

	bool available() const { return true; }
	uint16_t local_port() const { return local_port_; }

	bool listen(uint16_t port) override;
	bool listen_on(std::string_view bind_host, uint16_t port);
	PeerId connect(std::string_view host, uint16_t port) override;
	void poll(std::vector<NetEvent> &events) override;
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override;
	int rtt_ms(PeerId peer) const override;
	bool set_timeout_ms(PeerId peer, uint32_t ms) override;
	void disconnect(PeerId peer) override;
	const Clock &clock() const override { return clock_; }

private:
	enum class PeerState : uint8_t {
		kTcpConnecting,
		kHandshake,
		kOpen,
		kClosing,
	};

	struct OutFrame {
		uint8_t channel = kChannelReliable;
		std::vector<uint8_t> raw; // full encoded RFC 6455 frame
	};

	struct Peer {
		PeerId id = kNoPeer;
		int fd = -1;
		bool is_client = false;
		PeerState state = PeerState::kHandshake;
		std::string expected_accept; // client side: expected Sec-WebSocket-Accept
		std::string connect_host;
		uint16_t connect_port = 0;

		std::vector<uint8_t> in_buf;
		std::vector<uint8_t> frag_buf;
		uint8_t frag_opcode = 0;
		bool in_frag = false;

		std::deque<OutFrame> out_reliable;
		std::deque<OutFrame> out_unreliable;
		size_t out_reliable_bytes = 0;
		std::vector<uint8_t> active_out;
		size_t active_out_off = 0;

		int64_t created_us = 0;
		int64_t last_recv_us = 0;
		int64_t last_ping_us = 0;
		uint32_t timeout_ms = kPatientTimeoutMs;
		int rtt_ms = 0;
		bool has_rtt = false;
		bool emitted_connected = false;
		bool close_frame_queued = false;
		bool overflowed = false;
	};

	void accept_new(int64_t now_us);
	void service_peer(Peer &p, int64_t now_us, short revents, std::vector<NetEvent> &events, bool &remove);
	bool handle_server_handshake(Peer &p, int64_t now_us, std::vector<NetEvent> &events);
	bool handle_client_handshake(Peer &p, int64_t now_us, std::vector<NetEvent> &events);
	bool parse_frames(Peer &p, int64_t now_us, std::vector<NetEvent> &events);
	void handle_app_message(Peer &p, int64_t now_us, std::span<const uint8_t> msg, std::vector<NetEvent> &events);
	bool queue_ws_frame(Peer &p, uint8_t opcode, uint8_t channel, std::span<const uint8_t> payload, bool prefix_tag, uint8_t tag);
	bool flush_outbound(Peer &p);
	void close_peer(Peer &p, std::vector<NetEvent> &events);

	SteadyClock clock_;
	int listen_fd_ = -1;
	uint16_t local_port_ = 0;
	bool is_server_ = false;
	bool is_open_ = false;
	PeerId next_peer_ = 1;
	uint32_t mask_rng_ = 0x51A7F3C9u;
	std::map<PeerId, Peer> peers_;
	std::vector<NetEvent> pending_events_;
};

} // namespace net
