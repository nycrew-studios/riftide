// The latency simulator (#675, docs/architecture-online.md section 9): wraps any Transport and holds what goes
// through it on the wrapped transport's clock. Per direction (up: what this endpoint sends, down: what it
// receives) a delay, a uniform jitter of up to +-jitter_ms around it, a loss and a duplicate rate, drawn from a
// seeded xorshift, so the same seed on the same clock drops and delays the same packets every run.
//
// Channel 1 (unreliable) is delayed, jittered, lost and duplicated. Channel 0 (reliable, ordered) and the
// connection events are delayed and jittered but never lost, duplicated or reordered: what ENet's retransmission
// gives the game. Profiles are named in poses/net.json; `--netsim=80` or `--netsim=40,5,1` picks one (parse).
#pragma once

#include "net/transport.h"

#include <map>
#include <optional>
#include <set>
#include <string>
#include <utility>

namespace net {

struct NetDirection {
	uint32_t delay_ms = 0;
	uint32_t jitter_ms = 0; // at most delay_ms: a packet is never early
	uint32_t loss_pct = 0;  // channel 1 only
	uint32_t dup_pct = 0;   // channel 1 only
};

struct NetSimConfig {
	NetDirection up;   // what this endpoint sends
	NetDirection down; // what it receives
};

constexpr uint32_t kMaxNetDelayMs = kPeerTimeoutMs; // a longer delay is a disconnect

// The profiles of poses/net.json, by name.
using NetProfiles = std::map<std::string, NetDirection, std::less<>>;
bool parse_net_profiles(std::string_view json_text, NetProfiles &out, std::string &error);
bool load_net_profiles(const std::string &path, NetProfiles &out, std::string &error);

class NetSim final : public Transport {
public:
	NetSim(Transport &inner, const NetSimConfig &config, uint64_t seed);

	// A profile name from `profiles` ("80", "bad"), or "delay,jitter,loss[,dup]" in ms and percent, both
	// directions alike. Nothing for an unknown name, a malformed list or a number out of range.
	static std::optional<NetSimConfig> parse(std::string_view spec, const NetProfiles &profiles);

	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override { return inner_.connect(host, port); }
	void poll(std::vector<NetEvent> &events) override;
	// Only to a peer whose kConnected this endpoint's poll has given and that has not ended: a send the wrapped
	// transport would refuse when it is released is refused now.
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override;
	int rtt_ms(PeerId peer) const override; // the wrapped transport's, plus both delays
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override;  // after everything already queued going up
	const Clock &clock() const override { return inner_.clock(); }
	// A new route from now on (#679's tests); what is queued keeps its time.
	void set_config(const NetSimConfig &config) { config_ = config; }

private:
	// One direction's queue, released in (time, arrival) order. A queued kDisconnected going up is a disconnect
	// to pass on. Channel 0 never overtakes itself; nothing overtakes a connection event, and a connection event
	// overtakes nothing, so no packet comes before its peer's kConnected or after its kDisconnected.
	struct Lane {
		std::map<std::pair<int64_t, uint64_t>, NetEvent> queue;
		int64_t last_ordered_us = 0;    // the latest channel 0 packet or connection event
		int64_t last_connection_us = 0; // the latest connection event
		int64_t last_any_us = 0;        // the latest of anything
	};
	void hold(Lane &lane, const NetDirection &direction, NetEvent event);
	void queue(Lane &lane, int64_t at_us, NetEvent event);
	int64_t release_us(const NetDirection &direction);
	uint32_t roll(uint32_t below);

	Transport &inner_;
	NetSimConfig config_;
	uint64_t rng_;
	uint64_t arrivals_ = 0;
	Lane up_;
	Lane down_;
	std::vector<NetEvent> taken_; // the wrapped transport's events of this poll
	std::set<PeerId> live_;       // peers whose kConnected this endpoint has handed out, until their end
};

} // namespace net
