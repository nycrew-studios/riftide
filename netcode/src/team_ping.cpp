#include "net/team_ping.h"

#include "net/protocol.h"

namespace net {
namespace {

bool in_range(int64_t v) {
	return v >= -kTeamPingMaxDm && v <= kTeamPingMaxDm;
}

bool read_xz(ByteReader &r, TeamPing &out) {
	const int64_t x = r.read_zigzag();
	const int64_t z = r.read_zigzag();
	if (!r.done() || !in_range(x) || !in_range(z)) {
		return false;
	}
	out.x_dm = static_cast<int32_t>(x);
	out.z_dm = static_cast<int32_t>(z);
	return true;
}

} // namespace

bool encode_team_ping_request(const TeamPing &ping, ByteWriter &w) {
	if (!in_range(ping.x_dm) || !in_range(ping.z_dm)) {
		return false;
	}
	write_id(w, MessageId::kTeamPing);
	w.write_zigzag(ping.x_dm);
	w.write_zigzag(ping.z_dm);
	return true;
}

bool encode_team_ping_relay(const TeamPing &ping, ByteWriter &w) {
	if (ping.actor < 0 || ping.actor >= combat::kMaxActors || !in_range(ping.x_dm) || !in_range(ping.z_dm)) {
		return false;
	}
	write_id(w, MessageId::kTeamPing);
	w.write_varint(static_cast<uint64_t>(ping.actor));
	w.write_zigzag(ping.x_dm);
	w.write_zigzag(ping.z_dm);
	return true;
}

bool decode_team_ping_request(ByteReader &r, TeamPing &out) {
	out.actor = -1;
	return read_xz(r, out);
}

bool decode_team_ping_relay(ByteReader &r, TeamPing &out) {
	const uint64_t actor = r.read_varint();
	if (!r.ok() || actor >= static_cast<uint64_t>(combat::kMaxActors)) {
		return false;
	}
	out.actor = static_cast<int32_t>(actor);
	return read_xz(r, out);
}

} // namespace net
