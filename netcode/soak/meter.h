// The soak's meter (#682): a Transport between an endpoint and its route that counts what crosses it a second of
// its clock, by channel and direction, and hands every packet it receives to an optional look (the blind window's
// sniffer). It changes nothing that passes.
#pragma once

#include "net/transport.h"

#include <algorithm>
#include <cstdint>
#include <functional>
#include <span>
#include <vector>

namespace net::soak {

struct Second {
	uint64_t bytes_in = 0;
	uint64_t bytes_out = 0;
	uint64_t packets_in = 0;
	uint64_t packets_out = 0;
};

class Meter final : public Transport {
public:
	explicit Meter(Transport &inner) :
			inner_(inner) {}

	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override { return inner_.connect(host, port); }
	void poll(std::vector<NetEvent> &events) override {
		const size_t from = events.size();
		inner_.poll(events);
		Second &s = second();
		for (size_t i = from; i < events.size(); ++i) {
			if (events[i].kind == NetEvent::Kind::kPacket) {
				s.bytes_in += events[i].bytes.size();
				++s.packets_in;
				if (look) {
					look(events[i]);
				}
			}
		}
	}
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		const bool sent = inner_.send(peer, channel, bytes);
		if (sent) {
			Second &s = second();
			s.bytes_out += bytes.size();
			++s.packets_out;
			if (channel == kChannelUnreliable) {
				++unreliable_out;
				unreliable_out_bytes += bytes.size();
				largest_unreliable_out = std::max<uint64_t>(largest_unreliable_out, bytes.size());
			}
		}
		return sent;
	}
	int rtt_ms(PeerId peer) const override { return inner_.rtt_ms(peer); }
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override { inner_.disconnect(peer); }
	const Clock &clock() const override { return inner_.clock(); }

	const std::vector<Second> &seconds() const { return seconds_; }

	std::function<void(const NetEvent &)> look; // every packet received, after it is counted
	uint64_t unreliable_out = 0;                 // channel 1 packets sent, their bytes, the largest
	uint64_t unreliable_out_bytes = 0;
	uint64_t largest_unreliable_out = 0;

private:
	Second &second() {
		const size_t at = static_cast<size_t>(inner_.clock().now_us() / 1000000);
		if (seconds_.size() <= at) {
			seconds_.resize(at + 1);
		}
		return seconds_[at];
	}

	Transport &inner_;
	std::vector<Second> seconds_; // by the clock's whole second
};

} // namespace net::soak
