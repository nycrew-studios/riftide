// net::Bot (#682, docs/architecture-online.md section 9): one player of a raid with no person behind it, as
// combat_bench's players are: a ClientSession fed a seeded input pattern read off its own predicted world. The soak
// (combat_net_soak) runs 15 of them in one process on a virtual clock; combat_bot runs one over ENet against a real
// combat_server raid.
//
// The pattern, in cycles of kCycleTicks from a phase the seed picks: for the first kFightTicks it walks toward the
// nearest live actor it may hit (another team's player, or a monster), and within kSwingRangeM chains lights,
// blocks now and then (the guard held, then let go) and dodges at random; for the rest of the cycle it walks to the nearest
// chest (or, every other cycle, the nearest seam) and, once within reach, takes from it (or starts tearing it) once.
// The camera turns every tick: a seeded wobble round the heading, the move vector turned back against it so the walk
// still goes where the pattern means. Its inputs are a function of the seed and of what the predicted world shows,
// so the same seed on the same route plays the same raid.
#pragma once

#include "net/client_session.h"

#include <cstdint>
#include <string_view>

namespace net {

class Bot {
public:
	static constexpr uint64_t kCycleTicks = 600;  // 10 s
	static constexpr uint64_t kFightTicks = 480;  // then 2 s of looting
	static constexpr double kSwingRangeM = 2.2;   // stops walking and swings this close to its target
	static constexpr double kReachM = 2.0;        // inside raid.json's loot_reach_m and seam.reach_m (2.5)

	// `sink` and `transport` outlive the bot.
	Bot(Transport &transport, combat::PoseTexts texts, ClientConfig config, EventSink &sink, uint32_t seed);

	bool join(std::string_view host, uint16_t port, uint64_t ticket) { return session_.join(host, port, ticket); }
	// One rendered tick: this tick's input from the predicted world, the session's advance, and the level reported
	// built once the session is ready. Returns what ClientSession::advance does.
	int advance();

	ClientSession &session() { return session_; }
	const ClientSession &session() const { return session_; }
	uint64_t takes() const { return takes_; } // raid actions sent: takes from a chest
	uint64_t tears() const { return tears_; } // and seams torn

private:
	LocalInput think();
	uint32_t next(); // the pattern's xorshift32
	double unit() { return double(next() >> 8) * (1.0 / 16777216.0); } // [0, 1)

	ClientSession session_;
	uint32_t rng_;
	uint64_t phase_;
	double wobble_ = 0;       // the camera's turn off the heading, radians
	double wander_yaw_ = 0;   // the heading when nothing is in sight
	uint64_t block_until_ = 0; // the guard is held until this tick
	bool blocking_ = false;
	uint64_t acted_cycle_ = ~uint64_t{0}; // the cycle whose raid action went out
	uint64_t takes_ = 0;
	uint64_t tears_ = 0;
};

} // namespace net
