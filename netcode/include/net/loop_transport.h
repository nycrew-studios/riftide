// The in-memory transport (#675, docs/architecture-online.md section 9): endpoints of one LoopNetwork reach each
// other by port, a pair or a star (one listener, many clients), on the network's Clock. A packet is in the other
// endpoint's next poll: channel 0 never loses or reorders, and channel 1 does not either on its own; wrap an
// endpoint in NetSim for latency, jitter, loss and duplicates. No socket, no thread, no wall clock.
//
// The handshake and the timeouts are ENet's (#881): the connecting endpoint's kConnected is in its next poll, the
// listener's in the poll after the connecting endpoint's next one (its answer), and neither end sends before its own.
// An endpoint that has not polled for longer than a link's timeout (set_timeout_ms; a stalled main thread) loses that
// link at either end's next poll, and both see kDisconnected; a listener that never reported the link sees nothing.
//
// The network outlives its endpoints. Destroying an endpoint disconnects its peers.
#pragma once

#include "net/transport.h"

#include <map>
#include <memory>

namespace net {

class LoopNetwork;

class LoopTransport final : public Transport {
public:
	~LoopTransport() override;
	LoopTransport(const LoopTransport &) = delete;
	LoopTransport &operator=(const LoopTransport &) = delete;

	// `host` is not looked at: every endpoint of the network is at one address.
	bool listen(uint16_t port) override;
	PeerId connect(std::string_view host, uint16_t port) override;
	void poll(std::vector<NetEvent> &events) override;
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override;
	int rtt_ms(PeerId peer) const override; // 0: delivery is immediate
	bool set_timeout_ms(PeerId peer, uint32_t ms) override;
	void disconnect(PeerId peer) override;
	const Clock &clock() const override;

private:
	friend class LoopNetwork;
	struct Link {
		LoopTransport *remote = nullptr;
		PeerId remote_peer = kNoPeer; // the id the remote end knows this endpoint by
		bool dialed = false;          // this endpoint connected
		bool up = false;              // this end may send: its kConnected is given or in the listener's inbox
		int64_t since_us = 0;         // silence counts from here or the endpoint's last poll, the later
		uint32_t timeout_ms = kPatientTimeoutMs;
	};
	explicit LoopTransport(LoopNetwork &network) :
			network_(network) {}
	PeerId add_link(LoopTransport *remote, PeerId remote_peer, bool dialed);
	void report_connected(PeerId peer);
	void drop_link(PeerId peer);
	void expire(int64_t now_us);

	LoopNetwork &network_;
	uint16_t port_ = 0; // 0: not listening
	PeerId next_peer_ = 1;
	std::map<PeerId, Link> links_;
	std::vector<NetEvent> inbox_;
	int64_t polled_us_ = -1; // the last poll, -1 before the first
};

class LoopNetwork {
public:
	explicit LoopNetwork(const Clock &clock) :
			clock_(clock) {}
	std::unique_ptr<LoopTransport> endpoint();
	const Clock &clock() const { return clock_; }

private:
	friend class LoopTransport;
	const Clock &clock_;
	std::map<uint16_t, LoopTransport *> listeners_;
};

} // namespace net
