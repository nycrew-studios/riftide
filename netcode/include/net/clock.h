// Clocks for the netcode (#675, docs/architecture-online.md section 9): every transport and the latency simulator
// read time through a Clock, so a test runs a raid's networking on a VirtualClock it advances itself, with no
// socket and no wall-clock wait, and gets the same result every run.
#pragma once

#include <chrono>
#include <cstdint>

namespace net {

class Clock {
public:
	virtual ~Clock() = default;
	virtual int64_t now_us() const = 0;
};

// Time stands still until the test moves it.
class VirtualClock final : public Clock {
public:
	int64_t now_us() const override { return now_us_; }
	void advance_us(int64_t delta_us) { now_us_ += delta_us > 0 ? delta_us : 0; }
	void advance_ms(int64_t delta_ms) { advance_us(delta_ms * 1000); }

private:
	int64_t now_us_ = 0;
};

// The machine's monotonic clock, for real sockets.
class SteadyClock final : public Clock {
public:
	int64_t now_us() const override {
		const auto since = std::chrono::steady_clock::now().time_since_epoch();
		return std::chrono::duration_cast<std::chrono::microseconds>(since).count();
	}
};

} // namespace net
