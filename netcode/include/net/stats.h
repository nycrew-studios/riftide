// The client session's numbers (#679, docs/architecture-online.md section 7), updated every advance: what the F3
// overlay and the soak (#682) read. Ticks are the sim's (combat::kTickRate a second).
#pragma once

#include <cstdint>

namespace net {

struct NetStats {
	int32_t rtt_ticks = 0;      // the transport's round trip, rounded up
	int32_t margin_ticks = 0;   // the newest tick packet's: how early the host got this client's inputs
	int64_t lead_ticks = 0;     // the present minus the host's tick as estimated now (newest + half the round trip)
	uint64_t window_ticks = 0;  // the prediction window: the present minus the confirmed tick
	uint64_t resimulated_ticks = 0; // the predicted world's steps this advance
	int64_t resimulated_us = -1;    // their cost, on the session's clock when it is a SteadyClock; else -1
	uint64_t bytes_in_per_s = 0;    // the last whole second's, on the session's clock
	uint64_t bytes_out_per_s = 0;
	uint64_t packets_in_per_s = 0;
	uint64_t packets_out_per_s = 0;
	uint64_t mismatches = 0;     // hash mismatches
	uint64_t late_inputs = 0;    // this player's records the host applied after their tick (its count)
	uint64_t dropped_inputs = 0; // of those, the ones that lost their commands or never landed (its count)
	uint64_t stalls = 0;         // times the present stopped max_span_ticks past the confirmed tick
	uint64_t skipped = 0;        // advances that stepped none to shed lead
	uint64_t doubled = 0;        // advances that stepped two to gain it
};

} // namespace net
