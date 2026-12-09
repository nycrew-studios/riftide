// The UDP transport (#675, docs/architecture-online.md section 2): the vendored ENet 1.3.18
// (netcode/third_party/enet/), two channels, a silent peer dropped after its timeout (transport.h: 30 s, 5 s once its
// owner says so). One endpoint is a server (listen) or a client (connect), on the machine's SteadyClock. Not
// thread-safe: one thread polls it.
#pragma once

#include "net/transport.h"

#include <map>

struct _ENetHost;
struct _ENetPeer;

namespace net {

constexpr size_t kMaxEnetPeers = 64; // a raid's players and spectators, with room

class EnetTransport final : public Transport {
public:
	EnetTransport();
	~EnetTransport() override;
	EnetTransport(const EnetTransport &) = delete;
	EnetTransport &operator=(const EnetTransport &) = delete;

	// False when ENet could not start (no sockets), so a test can tell "unavailable" from "failed".
	bool available() const { return initialized_; }
	// The port this endpoint is bound to (listen(0) takes a free one); 0 before listen or connect.
	uint16_t local_port() const;

	bool listen(uint16_t port) override;
	PeerId connect(std::string_view host, uint16_t port) override;
	void poll(std::vector<NetEvent> &events) override;
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override;
	int rtt_ms(PeerId peer) const override;
	bool set_timeout_ms(PeerId peer, uint32_t ms) override;
	void disconnect(PeerId peer) override;
	const Clock &clock() const override { return clock_; }

private:
	PeerId adopt(_ENetPeer *peer);
	_ENetPeer *find(PeerId peer) const;

	SteadyClock clock_;
	bool initialized_ = false;
	_ENetHost *host_ = nullptr;
	PeerId next_peer_ = 1;
	std::map<PeerId, _ENetPeer *> peers_;
	std::vector<NetEvent> reported_; // events ENet does not raise itself, for the next poll
};

} // namespace net
