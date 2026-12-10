// Team pings (playtest item 9): a map location one player marks for their squad. Presentation only: the host relays
// it to the sender's teammates and nothing reaches a world, a hash or a recording.
//
// kTeamPing, reliable. Client to host: x and z in decimetres (zig-zag varints). Host to client: the sender's actor,
// then x and z the same way.
#pragma once

#include "net/bytes.h"

#include <cstddef>
#include <cstdint>

namespace net {

constexpr int32_t kTeamPingMaxDm = 100000;     // 10 km either way of the origin; a farther ping is refused
constexpr int64_t kTeamPingMinGapUs = 250000;  // a peer's pings closer together than this are dropped
constexpr size_t kMaxQueuedTeamPings = 32;     // a client keeps at most this many not yet taken

struct TeamPing {
	int32_t actor = -1; // host to client only: who marked it
	int32_t x_dm = 0;
	int32_t z_dm = 0;
};

// Each encoder writes the id and the body; it refuses (writing nothing) a coordinate past kTeamPingMaxDm.
bool encode_team_ping_request(const TeamPing &ping, ByteWriter &w);
bool encode_team_ping_relay(const TeamPing &ping, ByteWriter &w);
// read_id has taken the id. False for a body out of range or with bytes left over.
bool decode_team_ping_request(ByteReader &r, TeamPing &out);
bool decode_team_ping_relay(ByteReader &r, TeamPing &out);

} // namespace net
