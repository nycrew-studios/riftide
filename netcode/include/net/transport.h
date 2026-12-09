// The transport interface (#675, docs/architecture-online.md section 2): one endpoint of the game's connections.
// Two channels: 0 reliable and ordered (lobby, raid start, snapshots, results), 1 unreliable (inputs up, tick
// packets down). EnetTransport is UDP through the vendored ENet; LoopTransport is in memory on a Clock for tests;
// NetSim wraps either one and adds latency, jitter, loss and duplicates.
//
// Everything that crosses this interface is checked: an unknown peer, a channel past 1 or a packet past
// kMaxPacketBytes is refused (send returns false), never narrowed or used as an index.
#pragma once

#include "net/clock.h"

#include <cstddef>
#include <cstdint>
#include <span>
#include <string_view>
#include <vector>

namespace net {

using PeerId = uint32_t;
constexpr PeerId kNoPeer = 0; // peer ids start at 1

constexpr uint8_t kChannelReliable = 0;   // reliable and ordered
constexpr uint8_t kChannelUnreliable = 1; // may be lost, duplicated or late
constexpr uint8_t kChannels = 2;
constexpr size_t kMaxPacketBytes = 1 << 20; // 1 MiB: a whole raid start fits; anything larger is refused
constexpr uint32_t kPeerTimeoutMs = 5000;   // a raid peer that has loaded, silent this long, is disconnected
// Connecting peers and idle lobby connections tolerate a main-thread stall (#881). ENet gives up on its
// connection handshake after about 31 s.
constexpr uint32_t kPatientTimeoutMs = 30000;
// Between a raid ticket and the loaded floor, both sockets must survive the main-thread stall. Two clients
// loading the normal Falls map during a build took 83 s (#1229). The host still starts at load_timeout_s,
// and a loaded raid socket returns to the ordinary 5 s timeout.
constexpr uint32_t kLoadingTimeoutMs = 120000;

struct NetEvent {
	enum class Kind : uint8_t { kConnected,
		kDisconnected,
		kPacket };
	Kind kind = Kind::kPacket;
	PeerId peer = kNoPeer;
	uint8_t channel = kChannelReliable; // kPacket only
	std::vector<uint8_t> bytes;         // kPacket only
};

class Transport {
public:
	virtual ~Transport() = default;

	// Accept connections on `port`. False when the endpoint is already open or the port cannot be bound.
	virtual bool listen(uint16_t port) = 0;
	// Start connecting; the peer's id now, its kConnected event once the other side answers. kNoPeer on failure.
	virtual PeerId connect(std::string_view host, uint16_t port) = 0;
	// Append what happened since the last poll to `events`, oldest first, and send what is queued.
	virtual void poll(std::vector<NetEvent> &events) = 0;
	virtual bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) = 0;
	// The round trip to `peer` in milliseconds as the transport measures it; -1 for an unknown peer.
	virtual int rtt_ms(PeerId peer) const = 0;
	// How long `peer` may be silent before it is disconnected, from now on: kPatientTimeoutMs for a new peer, at
	// either end, until its owner sets kPeerTimeoutMs (a raid peer that has loaded). False for an unknown peer or 0.
	virtual bool set_timeout_ms(PeerId peer, uint32_t ms) = 0;
	// Start closing, after every reliable packet already sent to `peer` is delivered (a refusal sent just before);
	// both ends see kDisconnected, the packets first.
	virtual void disconnect(PeerId peer) = 0;
	// The clock this endpoint runs on (NetSim times its queues on it).
	virtual const Clock &clock() const = 0;
};

} // namespace net
