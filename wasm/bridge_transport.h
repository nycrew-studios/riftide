// In-memory bridge implementing net::Transport for Emscripten WASM (Epic 4C, #10).
//
// JavaScript owns the real browser WebSocket (or Node WebSocket in tests):
//   - On WS open:    JS calls on_connected(peer)
//   - On WS message: JS calls on_packet(peer, channel, bytes)
//   - On WS close:   JS calls on_disconnected(peer)
//   - Each frame:    JS updates clock_us, runs ClientSession::advance / lobby poll,
//                    and drains pop_outbound() frames to send over WebSocket.
#pragma once

#include "net/clock.h"
#include "net/transport.h"

#include <cstdint>
#include <deque>
#include <map>
#include <string>
#include <vector>

namespace net {

struct BridgeOutbound {
	PeerId peer = kNoPeer;
	uint8_t channel = kChannelReliable;
	bool disconnect = false;
	std::vector<uint8_t> bytes;
};

class BridgeClock final : public Clock {
public:
	int64_t now_us() const override { return now_us_; }
	void set(int64_t t) {
		if (t >= now_us_) {
			now_us_ = t;
		}
	}
	void reset() { now_us_ = 0; }

private:
	int64_t now_us_ = 0;
};

class BridgeTransport final : public Transport {
public:
	BridgeTransport() = default;

	void set_time_us(int64_t now_us) { clock_.set(now_us); }

	bool listen(uint16_t) override { return false; }

	PeerId connect(std::string_view host, uint16_t port) override {
		if (port == 0 || host.empty()) {
			return kNoPeer;
		}
		const PeerId id = next_peer_++;
		PeerState ps;
		ps.host = std::string(host);
		ps.port = port;
		peers_[id] = std::move(ps);
		return id;
	}

	// Host-side JS hooks
	void on_connected(PeerId peer) {
		auto it = peers_.find(peer);
		if (it == peers_.end()) {
			return;
		}
		it->second.connected = true;
		inbound_.push_back(NetEvent{NetEvent::Kind::kConnected, peer, kChannelReliable, {}});
	}

	void on_disconnected(PeerId peer) {
		auto it = peers_.find(peer);
		if (it == peers_.end()) {
			return;
		}
		peers_.erase(it);
		inbound_.push_back(NetEvent{NetEvent::Kind::kDisconnected, peer, kChannelReliable, {}});
	}

	void on_packet(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) {
		if (channel >= kChannels || bytes.size() > kMaxPacketBytes) {
			return;
		}
		if (peers_.find(peer) == peers_.end()) {
			return;
		}
		inbound_.push_back(NetEvent{
				NetEvent::Kind::kPacket,
				peer,
				channel,
				std::vector<uint8_t>(bytes.begin(), bytes.end()),
		});
	}

	void set_rtt_ms(PeerId peer, int ms) {
		auto it = peers_.find(peer);
		if (it != peers_.end() && ms >= 0) {
			it->second.rtt_ms = ms;
		}
	}

	void poll(std::vector<NetEvent> &events) override {
		if (!inbound_.empty()) {
			events.insert(events.end(), std::make_move_iterator(inbound_.begin()),
					std::make_move_iterator(inbound_.end()));
			inbound_.clear();
		}
	}

	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		if (channel >= kChannels || bytes.size() > kMaxPacketBytes) {
			return false;
		}
		if (peers_.find(peer) == peers_.end()) {
			return false;
		}
		outbound_.push_back(BridgeOutbound{
				peer,
				channel,
				false,
				std::vector<uint8_t>(bytes.begin(), bytes.end()),
		});
		return true;
	}

	int rtt_ms(PeerId peer) const override {
		auto it = peers_.find(peer);
		return it == peers_.end() ? -1 : it->second.rtt_ms;
	}

	bool set_timeout_ms(PeerId peer, uint32_t ms) override {
		if (ms == 0) {
			return false;
		}
		auto it = peers_.find(peer);
		if (it == peers_.end()) {
			return false;
		}
		it->second.timeout_ms = ms;
		return true;
	}

	void disconnect(PeerId peer) override {
		auto it = peers_.find(peer);
		if (it == peers_.end()) {
			return;
		}
		peers_.erase(it);
		outbound_.push_back(BridgeOutbound{peer, kChannelReliable, true, {}});
		inbound_.push_back(NetEvent{NetEvent::Kind::kDisconnected, peer, kChannelReliable, {}});
	}

	const Clock &clock() const override { return clock_; }

	bool pop_outbound(BridgeOutbound &out) {
		if (outbound_.empty()) {
			return false;
		}
		out = std::move(outbound_.front());
		outbound_.pop_front();
		return true;
	}

	void reset() {
		peers_.clear();
		inbound_.clear();
		outbound_.clear();
		next_peer_ = 1;
		clock_.reset();
	}

private:
	struct PeerState {
		std::string host;
		uint16_t port = 0;
		bool connected = false;
		int rtt_ms = 20;
		uint32_t timeout_ms = kPatientTimeoutMs;
	};

	BridgeClock clock_;
	PeerId next_peer_ = 1;
	std::map<PeerId, PeerState> peers_;
	std::vector<NetEvent> inbound_;
	std::deque<BridgeOutbound> outbound_;
};

} // namespace net
