// The raid result's body (#681): see net/protocol.h, kResult. Beside protocol.cpp, which is at its size limit.
#include "net/protocol.h"

#include <algorithm>
#include <iterator>

namespace net {

namespace {

bool valid_raid_result(const RaidResultBody &b) {
	if (b.outcome <= combat::RAID_RUNNING || b.outcome > combat::RAID_TIMED_OUT) {
		return false;
	}
	return std::all_of(std::begin(b.home), std::end(b.home), [](const combat::ItemRef &i) {
		return i.def >= -1 && i.def < combat::kMaxItemDefs && i.owner >= -1 && i.owner < combat::kMaxPlayers;
	});
}

// A signed varint in [lo, hi]; false outside it or when the reader failed.
bool read_ranged(ByteReader &r, int64_t lo, int64_t hi, int64_t &out) {
	out = r.read_zigzag();
	return r.ok() && out >= lo && out <= hi;
}

} // namespace

bool operator==(const RaidResultBody &a, const RaidResultBody &b) {
	return a.outcome == b.outcome && a.tick == b.tick &&
			std::equal(std::begin(a.home), std::end(a.home), std::begin(b.home),
					[](const combat::ItemRef &x, const combat::ItemRef &y) {
						return x.def == y.def && x.flags == y.flags && x.owner == y.owner && x.uid == y.uid &&
								x.rarity == y.rarity && x.lives_remaining == y.lives_remaining &&
								x.max_lives == y.max_lives && x.mythic_passive_id == y.mythic_passive_id &&
								x.perks[0] == y.perks[0] && x.perks[1] == y.perks[1] &&
								x.perks[2] == y.perks[2] && x.meta_flags == y.meta_flags;
					});
}

bool encode_raid_result(const RaidResultBody &body, ByteWriter &w) {
	if (!valid_raid_result(body)) {
		return false;
	}
	write_id(w, MessageId::kResult);
	w.write_u8(static_cast<uint8_t>(body.outcome));
	w.write_varint(body.tick);
	for (const combat::ItemRef &i : body.home) {
		w.write_zigzag(i.def);
		w.write_u8(i.flags);
		w.write_zigzag(i.owner);
		w.write_varint(i.uid); // #1994
		w.write_u8(i.rarity);
		w.write_u8(i.lives_remaining);
		w.write_u8(i.max_lives);
		w.write_u8(i.mythic_passive_id);
		w.write_u8(i.perks[0]);
		w.write_u8(i.perks[1]);
		w.write_u8(i.perks[2]);
		w.write_u8(i.meta_flags);
	}
	return true;
}

bool decode_raid_result(ByteReader &r, RaidResultBody &out) {
	RaidResultBody b;
	b.outcome = r.read_u8();
	b.tick = r.read_varint();
	for (combat::ItemRef &i : b.home) {
		int64_t def = -1;
		int64_t owner = -1;
		if (!read_ranged(r, -1, combat::kMaxItemDefs - 1, def)) {
			return false;
		}
		i.flags = r.read_u8();
		if (!read_ranged(r, -1, combat::kMaxPlayers - 1, owner)) {
			return false;
		}
		i.def = static_cast<int16_t>(def);
		i.owner = static_cast<int8_t>(owner);
		const uint64_t uid = r.read_varint(); // #1994
		i.rarity = r.read_u8();
		i.lives_remaining = r.read_u8();
		i.max_lives = r.read_u8();
		i.mythic_passive_id = r.read_u8();
		i.perks[0] = r.read_u8();
		i.perks[1] = r.read_u8();
		i.perks[2] = r.read_u8();
		i.meta_flags = r.read_u8();
		if (!r.ok() || uid > UINT32_MAX) {
			return false;
		}
		i.uid = static_cast<uint32_t>(uid);
	}
	if (!r.done() || !valid_raid_result(b)) {
		return false;
	}
	out = b;
	return true;
}

} // namespace net
