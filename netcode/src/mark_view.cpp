#include "net/mark_view.h"

#include "net/protocol.h"

namespace net {
namespace {

static_assert(combat::kMaxPlayers <= 255);

bool valid_expiry(uint64_t tick, uint64_t expiry) {
	// Test before subtraction so even ticks near UINT64_MAX cannot wrap.
	return expiry > tick && expiry - tick <= 600;
}

bool valid_opening(uint64_t tick, const combat::OpeningWindow &window) {
	return window.start <= tick && tick < window.expires;
}

} // namespace

bool encode_mark_view(uint64_t tick, const combat::MarkView &view, ByteWriter &w) {
	uint8_t count = 0;
	for (uint64_t expiry : view.expires) {
		if (expiry == 0) {
			continue;
		}
		if (!valid_expiry(tick, expiry)) {
			return false;
		}
		++count;
	}
	uint8_t opening_count = 0;
	for (const auto &window : view.openings) {
		if (window.start == 0 && window.expires == 0) {
			continue;
		}
		if (!valid_opening(tick, window)) {
			return false;
		}
		++opening_count;
	}
	write_id(w, MessageId::kMarkView);
	w.write_varint(tick);
	w.write_u8(view.marked ? 1 : 0);
	w.write_u8(count);
	for (size_t slot = 0; slot < view.expires.size(); ++slot) {
		if (view.expires[slot] != 0) {
			w.write_u8(static_cast<uint8_t>(slot));
			w.write_varint(view.expires[slot]);
		}
	}
	w.write_u8(opening_count);
	for (size_t slot = 0; slot < view.openings.size(); ++slot) {
		const auto &window = view.openings[slot];
		if (window.expires != 0) {
			w.write_u8(static_cast<uint8_t>(slot));
			w.write_varint(window.start);
			w.write_varint(window.expires);
		}
	}
	return true;
}

bool decode_mark_view(ByteReader &r, uint64_t &tick, combat::MarkView &view) {
	const uint64_t at = r.read_varint();
	const uint8_t marked = r.read_u8();
	const uint8_t count = r.read_u8();
	combat::MarkView next;
	if (!r.ok() || marked > 1 || count > next.expires.size()) {
		return false;
	}
	next.marked = marked != 0;
	for (int i = 0; i < count; ++i) {
		const uint8_t slot = r.read_u8();
		const uint64_t expiry = r.read_varint();
		if (!r.ok() || slot >= next.expires.size() || next.expires[slot] != 0 || !valid_expiry(at, expiry)) {
			return false;
		}
		next.expires[slot] = expiry;
	}
	const uint8_t opening_count = r.read_u8();
	if (!r.ok() || opening_count > next.openings.size()) {
		return false;
	}
	for (int i = 0; i < opening_count; ++i) {
		const uint8_t slot = r.read_u8();
		const combat::OpeningWindow window{r.read_varint(), r.read_varint()};
		if (!r.ok() || slot >= next.openings.size() || next.openings[slot].expires != 0 || !valid_opening(at, window)) {
			return false;
		}
		next.openings[slot] = window;
	}
	if (!r.done()) {
		return false;
	}
	tick = at;
	view = next;
	return true;
}

} // namespace net
