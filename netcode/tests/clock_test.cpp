// Time sync (#679, docs/architecture-online.md section 7), in virtual time on the session rig: the client's present
// steered by the host's margin report through a fast clock and a route that changes, the stall when the host goes
// quiet, and the session's numbers at 80 ms. Run combat_net_tests --gtest_filter='TimeSync*' to see them.
#include "raid_rig.h"

#include <algorithm>
#include <cstdint>
#include <nlohmann/json.hpp>
#include <optional>

namespace net {
namespace {

using namespace testrig;

constexpr int64_t kMsPerSecond = 1000;

// The newest tick packet's margin, read after every advance from `from_ms` on.
struct MarginLog {
	std::vector<std::pair<int64_t, int32_t>> readings; // (ms, margin)

	int32_t lo(int64_t from_ms, int64_t to_ms) const { return pick(from_ms, to_ms, false); }
	int32_t hi(int64_t from_ms, int64_t to_ms) const { return pick(from_ms, to_ms, true); }
	// The most readings in a row outside 1 to 4, from `from_ms` on, and how many there were in all.
	std::pair<size_t, size_t> outside(int64_t from_ms) const {
		size_t run = 0;
		size_t longest = 0;
		size_t all = 0;
		for (const auto &[ms, margin] : readings) {
			const bool out = ms >= from_ms && (margin < 1 || margin > 4);
			run = out ? run + 1 : 0;
			longest = std::max(longest, run);
			all += out ? 1 : 0;
		}
		return {longest, all};
	}
	int32_t pick(int64_t from_ms, int64_t to_ms, bool high) const {
		int32_t out = high ? INT32_MIN : INT32_MAX;
		for (const auto &[ms, margin] : readings) {
			if (ms >= from_ms && ms < to_ms) {
				out = high ? std::max(out, margin) : std::min(out, margin);
			}
		}
		return out;
	}
};

// The test level with a 20-minute raid (the normal preset) and nobody to fight: Ana stands it out.
void calm(Roster &roster) {
	nlohmann::json level = nlohmann::json::parse(roster.level, nullptr, false);
	ASSERT_TRUE(level.is_object());
	level["raid"]["preset"] = "normal";
	level["spawns"] = nlohmann::json::array();
	roster.level = level.dump();
	roster.director.clear();
}

void alone(Roster &roster) { roster.players.resize(1); }

int64_t now_ms(const Rig &rig) { return rig.clock.now_us() / 1000; }

void log_margins(Rig &rig, MarginLog &log) {
	rig.on_advance = [&rig, &log](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		if (s.present_tick() > 0) {
			log.readings.emplace_back(now_ms(rig), s.stats().margin_ticks);
		}
	};
}

// The fewest advances between two that skipped or doubled, from the start on (before it every advance steps none).
uint64_t closest_corrections(const std::vector<int> &steps) {
	uint64_t closest = UINT64_MAX;
	std::optional<size_t> last;
	for (size_t i = static_cast<size_t>(std::find(steps.begin(), steps.end(), 1) - steps.begin()); i < steps.size();
			++i) {
		if (steps[i] != 1) {
			closest = last ? std::min<uint64_t>(closest, i - *last) : closest;
			last = i;
		}
	}
	return closest;
}

// Drops every unreliable packet both ways between from_us and to_us: the host goes quiet and hears nothing.
class Blackout final : public Transport {
public:
	Blackout(Transport &inner, int64_t from_us, int64_t to_us) :
			inner_(inner), from_us_(from_us), to_us_(to_us) {}
	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override { return inner_.connect(host, port); }
	void poll(std::vector<NetEvent> &events) override {
		const size_t from = events.size();
		inner_.poll(events);
		if (dark()) {
			events.erase(std::remove_if(events.begin() + static_cast<std::ptrdiff_t>(from), events.end(),
								 [](const NetEvent &e) { return e.channel == kChannelUnreliable; }),
					events.end());
		}
	}
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		return (dark() && channel == kChannelUnreliable) || inner_.send(peer, channel, bytes);
	}
	int rtt_ms(PeerId peer) const override { return inner_.rtt_ms(peer); }
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override { inner_.disconnect(peer); }
	const Clock &clock() const override { return inner_.clock(); }

private:
	bool dark() const { return inner_.clock().now_us() >= from_us_ && inner_.clock().now_us() < to_us_; }
	Transport &inner_;
	int64_t from_us_;
	int64_t to_us_;
};

TEST(TimeSync, AClockRunningFastFor10MinutesKeepsTheMarginIn1To4) {
	Rig rig("80", [](Roster &r) {
		calm(r);
		r.players.resize(1); // Ana alone: the raid starts when she has loaded
	});
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	a.fast_ppm = 1000; // 0.1 %
	MarginLog log;
	log_margins(rig, log);
	rig.run_until_host_at(2 * combat::kTickRate);
	const int64_t settled_ms = now_ms(rig);
	rig.run_until_host_at(10 * 60 * combat::kTickRate + 2 * combat::kTickRate, 11 * 60 * kMsPerSecond);
	const ClientSession &s = *a.session;
	const NetStats &n = s.stats();
	const auto [longest, outside] = log.outside(settled_ms);
	// The margin steps over 4 only to be seen there: the skip it calls for brings it back a round trip later.
	EXPECT_GE(log.lo(settled_ms, INT64_MAX), 1);
	EXPECT_LE(log.hi(settled_ms, INT64_MAX), 5);
	EXPECT_LE(longest, kCorrectionAdvances); // back before another correction could come
	EXPECT_LE(outside * 100, log.readings.size()); // 99 % of advances in 1 to 4
	EXPECT_GE(closest_corrections(a.steps), kCorrectionAdvances);
	EXPECT_GE(n.skipped, 30u); // 36 extra frames in 10 minutes: the lead is shed, not let grow
	EXPECT_EQ(n.stalls, 0u);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_EQ(rig.differ, 0u);
}

TEST(TimeSync, ARouteFrom80ToBadAndBackIsCaughtWithin3Seconds) {
	Rig rig("80", alone);
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	const std::optional<NetSimConfig> bad = NetSim::parse("bad", rig.profiles);
	ASSERT_TRUE(bad.has_value());
	MarginLog log;
	log_margins(rig, log);
	rig.run_until_host_at(combat::kTickRate);
	const uint64_t dropped_at_1s = rig.host.counters().late_dropped;
	rig.run_until_host_at(5 * combat::kTickRate);
	const int64_t to_bad_ms = now_ms(rig);
	a.sim->set_config(*bad);
	rig.run_until_host_at(15 * combat::kTickRate);
	const int64_t to_80_ms = now_ms(rig);
	a.sim->set_config(*rig.profile);
	rig.run_until_host_at(25 * combat::kTickRate);
	const int64_t end_ms = now_ms(rig);
	const NetStats &n = a.session->stats();
	EXPECT_GE(log.lo(to_bad_ms + 3000, to_80_ms), 1);
	EXPECT_LE(log.hi(to_bad_ms + 3000, to_80_ms), 4);
	EXPECT_GE(log.lo(to_80_ms + 3000, end_ms), 1);
	EXPECT_LE(log.hi(to_80_ms + 3000, end_ms), 4);
	EXPECT_EQ(rig.host.counters().late_dropped, dropped_at_1s); // no input dropped after the first second
	EXPECT_EQ(n.dropped_inputs, rig.host.counters().late_dropped); // the host's count reached the client
	EXPECT_EQ(a.session->counters().mismatches, 0u);
	EXPECT_EQ(rig.differ, 0u);
}

constexpr int64_t kDarkUs = 5000000; // when the 500 ms without packets starts

TEST(TimeSync, HalfASecondWithoutPacketsStallsAt24TicksAndResumes) {
	Rig rig("80", alone);
	bool dodged = false; // Ana dodges once while stalled: the press waits for the next tick stamped
	const Script dodge_when_stalled = [&rig, &dodged](uint64_t tick) {
		LocalInput in = walk_and_swing_ana(tick);
		if (!dodged && !rig.players.empty() && rig.players[0]->session->stalled()) {
			in.commands |= bit(combat::CMD_DODGE_BACK);
			dodged = true;
		}
		return in;
	};
	Player &a = rig.add(101, dodge_when_stalled, 0, {}, [](Transport &route) {
		return std::make_unique<Blackout>(route, kDarkUs, kDarkUs + 500000);
	});
	uint64_t widest = 0;
	uint64_t stalled_advances = 0;
	uint64_t stalled_steps = 0;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		widest = std::max(widest, s.stats().window_ticks);
		stalled_advances += s.stalled() ? 1 : 0;
		stalled_steps += s.stalled() ? static_cast<uint64_t>(rig.players[i]->steps.back()) : 0;
	};
	rig.run_until_host_at(10 * combat::kTickRate);
	rig.run_until_confirmed(10 * combat::kTickRate);
	const ClientSession &s = *a.session;
	EXPECT_EQ(widest, 24u);
	ASSERT_TRUE(dodged);
	uint64_t dodges = 0;
	for (const TickLog &log : rig.host.recording()) {
		for (const InputRecord &r : log.inputs) {
			dodges += r.actor == 0 && (r.commands & bit(combat::CMD_DODGE_BACK)) != 0 ? 1 : 0;
		}
	}
	EXPECT_EQ(dodges, 1u);
	EXPECT_GT(stalled_advances, 5u);
	EXPECT_EQ(stalled_steps, 0u);
	EXPECT_EQ(s.stats().stalls, 1u);
	EXPECT_FALSE(s.stalled());
	EXPECT_LE(s.stats().window_ticks, 12u);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_EQ(s.counters().resyncs, 0u);
	EXPECT_GT(s.counters().last_match_tick + 10, 10u * combat::kTickRate);
	EXPECT_EQ(rig.differ, 0u);
}

TEST(TimeSync, ThreeSecondsWithoutTickPacketsAskForASnapshotOnceASecond) {
	Rig rig("80", alone);
	Player &a = rig.add(101, walk_and_swing_ana, 0, {}, [](Transport &route) {
		return std::make_unique<Blackout>(route, kDarkUs, kDarkUs + 3000000); // the reliable channel still runs
	});
	rig.run_until_host_at(12 * combat::kTickRate);
	rig.run_until_confirmed(12 * combat::kTickRate);
	const ClientSession &s = *a.session;
	EXPECT_EQ(s.counters().resyncs, 2u); // 64 advances after the last tick packet, then a second later
	EXPECT_EQ(s.counters().snapshots, 3u); // the join's and the two answers
	EXPECT_FALSE(s.stalled());
	EXPECT_LE(s.stats().window_ticks, 12u);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_GT(s.counters().last_match_tick + 10, 12u * combat::kTickRate);
	EXPECT_EQ(rig.differ, 0u);
}

TEST(TimeSync, TheSessionsNumbersAt80ms) {
	Rig rig("80");
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	rig.add(202, walk_and_swing_bo, 7000);
	std::vector<uint64_t> windows;
	rig.on_advance = [&](size_t i) {
		const ClientSession &s = *rig.players[i]->session;
		if (i == 0 && rig.host.world().tick() > 2 * combat::kTickRate) {
			windows.push_back(s.stats().window_ticks);
		}
	};
	rig.run_until_host_at(30 * combat::kTickRate);
	ASSERT_FALSE(windows.empty());
	std::sort(windows.begin(), windows.end());
	const uint64_t inside = static_cast<uint64_t>(std::count_if(
			windows.begin(), windows.end(), [](uint64_t w) { return w >= 7 && w <= 9; }));
	const NetStats &n = a.session->stats();
	EXPECT_GE(windows[windows.size() / 2], 7u);
	EXPECT_LE(windows[windows.size() / 2], 9u);
	EXPECT_GE(inside * 10, windows.size() * 9); // nine in ten advances
	EXPECT_EQ(n.rtt_ticks, 5);
	EXPECT_EQ(n.resimulated_ticks, n.window_ticks);
	EXPECT_EQ(n.resimulated_us, -1); // a virtual clock times nothing
	EXPECT_GT(n.packets_in_per_s, 50u);
	EXPECT_GT(n.packets_out_per_s, 50u);
	EXPECT_GT(n.bytes_in_per_s, n.packets_in_per_s);
	EXPECT_EQ(a.session->counters().mismatches, 0u);
	EXPECT_EQ(rig.differ, 0u);
}

// The round trip as ENet's estimate reads it (netcode/third_party/enet/protocol.c): a reliable packet in flight across
// a stall is acknowledged at the next poll, and that sample (the stall) moves the estimate an eighth of the way; each
// 500 ms ping after it moves the estimate an eighth back toward the route's.
class EnetRtt final : public Transport {
public:
	explicit EnetRtt(Transport &inner) :
			inner_(inner) {}
	bool listen(uint16_t port) override { return inner_.listen(port); }
	PeerId connect(std::string_view host, uint16_t port) override {
		peer_ = inner_.connect(host, port);
		return peer_;
	}
	void poll(std::vector<NetEvent> &events) override {
		const int64_t now = inner_.clock().now_us();
		const int route = std::max(inner_rtt(), 0);
		rtt_ms_ = rtt_ms_ == 0 ? route : rtt_ms_; // ENet's first sample sets it
		if (last_poll_us_ >= 0 && now - last_poll_us_ >= kStallUs) {
			rtt_ms_ += (static_cast<int>((now - last_poll_us_) / 1000) + route - rtt_ms_) / 8;
			next_ping_us_ = now + kPingUs;
		} else if (now >= next_ping_us_) {
			rtt_ms_ -= (rtt_ms_ - route) / 8;
			next_ping_us_ = now + kPingUs;
		}
		last_poll_us_ = now;
		inner_.poll(events);
	}
	bool send(PeerId peer, uint8_t channel, std::span<const uint8_t> bytes) override {
		return inner_.send(peer, channel, bytes);
	}
	int rtt_ms(PeerId peer) const override { return inner_.rtt_ms(peer) < 0 ? -1 : std::max(rtt_ms_, 0); }
	bool set_timeout_ms(PeerId peer, uint32_t ms) override { return inner_.set_timeout_ms(peer, ms); }
	void disconnect(PeerId peer) override {
		inner_.disconnect(peer);
		peer_ = kNoPeer;
	}
	const Clock &clock() const override { return inner_.clock(); }

private:
	static constexpr int64_t kStallUs = 100000;
	static constexpr int64_t kPingUs = 500000;
	int inner_rtt() const { return peer_ == kNoPeer ? 0 : inner_.rtt_ms(peer_); }
	Transport &inner_;
	PeerId peer_ = kNoPeer; // the session's one peer
	int rtt_ms_ = 0;
	int64_t last_poll_us_ = -1;
	int64_t next_ping_us_ = 0;
};

// One player's frames around a stall its engine catches up (#870): the margin read after every advance, when the
// frames came back and when they were on time again.
struct StallLog {
	MarginLog margins;
	std::vector<int64_t> frames_ms; // every advance after the stall
	int64_t resume_ms = -1;      // the first frame after the stall
	int64_t caught_up_ms = -1;   // the first frame on time again (more than a millisecond after the one before)

	// When the margin last read outside 1 to 4, from the frames' return on (resume_ms when never).
	int64_t settled_ms() const {
		int64_t last = resume_ms;
		for (const auto &[ms, margin] : margins.readings) {
			last = ms >= resume_ms && (margin < 1 || margin > 4) ? ms : last;
		}
		return last;
	}
	// Frames from the catch-up's end to `ms`.
	size_t frames_to(int64_t ms) const {
		return static_cast<size_t>(std::count_if(frames_ms.begin(), frames_ms.end(),
				[&](int64_t f) { return f > caught_up_ms && f <= ms; }));
	}
};

void log_stall(Rig &rig, size_t player, StallLog &log) {
	rig.on_advance = [&rig, &log, player](size_t i) {
		const Player &p = *rig.players[i];
		if (i != player || p.frozen_until_us == 0 || rig.clock.now_us() < p.frozen_until_us) {
			return;
		}
		const int64_t ms = now_ms(rig);
		if (log.resume_ms < 0) {
			log.resume_ms = ms;
		} else if (log.caught_up_ms < 0 && ms - log.frames_ms.back() > 1) {
			log.caught_up_ms = ms;
		}
		log.frames_ms.push_back(ms);
		const ClientSession &s = *p.session;
		if (s.present_tick() > 0) {
			log.margins.readings.emplace_back(ms, s.stats().margin_ticks);
		}
	};
}

// #870: the floor's first frames stall 1.4 s after loaded, and the engine runs the 84 frames it missed back to back.
// The margin is back in 1 to 4 within 60 frames of the catch-up, with no input late or dropped.
TEST(TimeSync, A1400msStallAfterLoadedSettlesWithin60Frames) {
	Rig rig("80", alone);
	Player &a = rig.add(101, walk_and_swing_ana, 0, {}, [](Transport &route) { return std::make_unique<EnetRtt>(route); });
	a.loaded_stall_us = 1400000;
	a.catch_up = true;
	StallLog log;
	log_stall(rig, 0, log);
	rig.run_until_host_at(12 * combat::kTickRate);
	const ClientSession &s = *a.session;
	ASSERT_GE(log.caught_up_ms, 0);
	EXPECT_LE(log.frames_to(log.settled_ms()), 60u);
	EXPECT_GT(now_ms(rig), log.settled_ms() + 5000); // and it held for the rest of the run
	EXPECT_EQ(s.stats().late_inputs, 0u);
	EXPECT_EQ(s.stats().dropped_inputs, 0u);
	EXPECT_EQ(rig.host.counters().late_kept + rig.host.counters().late_dropped, 0u);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_EQ(rig.differ, 0u);
}

// #870 with #882's 12 s load: Bo's floor takes 12 s to build while Ana waits, the raid starts at his loaded, and his
// engine then runs the 720 frames it missed back to back while ENet's round trip still reads the stall.
TEST(TimeSync, A12sLoadCaughtUpSettlesWithin60Frames) {
	Rig rig("80");
	Player &a = rig.add(101, walk_and_swing_ana, 0);
	Player &b = rig.add(202, walk_and_swing_bo, 7000, {}, [](Transport &route) { return std::make_unique<EnetRtt>(route); });
	b.load_stall_us = 12000000;
	b.catch_up = true;
	StallLog log;
	log_stall(rig, 1, log);
	rig.run_until_host_at(15 * combat::kTickRate, 120000);
	const ClientSession &s = *b.session;
	ASSERT_GE(log.caught_up_ms, 0);
	EXPECT_LE(log.frames_to(log.settled_ms()), 60u);
	EXPECT_GT(now_ms(rig), log.settled_ms() + 5000);
	EXPECT_EQ(s.stats().late_inputs, 0u);
	EXPECT_EQ(s.stats().dropped_inputs, 0u);
	EXPECT_EQ(a.session->stats().late_inputs + a.session->stats().dropped_inputs, 0u);
	EXPECT_EQ(s.counters().mismatches, 0u);
	EXPECT_EQ(a.session->counters().mismatches, 0u);
	EXPECT_EQ(rig.differ, 0u);
}

TEST(TimeSync, ClientConfigComesFromNetJson) {
	const ClientConfig c = client_config();
	EXPECT_EQ(c.max_span_ticks, 24u);
	EXPECT_EQ(c.input_delay_ticks, 0u);
	EXPECT_EQ(c.raid.input_margin_ticks, 2u);
	ClientConfig out;
	std::string err;
	const std::string raid = R"("raid": {"input_margin_ticks": 2, "late_max_ticks": 6, "load_timeout_s": 20, )"
							 R"("resync_after_ticks": 64})";
	EXPECT_TRUE(parse_client_config("{" + raid + R"(, "client": {"max_span_ticks": 48, "input_delay_ticks": 16}})",
			out, err))
			<< err;
	for (const char *client : {R"("client": {"max_span_ticks": 60, "input_delay_ticks": 5})", R"("client": {"max_span_ticks": 24})", R"("client": {"max_span_ticks": 0, "input_delay_ticks": 0})",
				 R"("client": {"max_span_ticks": 24, "input_delay_ticks": 17})",
				 R"("client": {"max_span_ticks": 24, "input_delay_ticks": 0, "x": 1})"}) {
		EXPECT_FALSE(parse_client_config("{" + raid + ", " + client + "}", out, err)) << client;
	}
	EXPECT_FALSE(parse_client_config("{" + raid + "}", out, err));
}

} // namespace
} // namespace net
