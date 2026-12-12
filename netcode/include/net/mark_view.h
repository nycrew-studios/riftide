// SPEC-0022 AC-11/12. A host replaces one viewer's signals on the reliable channel.
#pragma once

#include "combat/mark_view.h"
#include "net/bytes.h"

namespace net {

// The encoder writes the id, tick, anonymous flag and two counted lists.
// Each mark carries a slot and expiry. Each opening carries a slot, start and expiry.
// The lists are independent. A player can appear in both.
bool encode_mark_view(uint64_t tick, const combat::MarkView &view, ByteWriter &w);
// read_id consumed the id. Invalid messages leave both outputs unchanged.
bool decode_mark_view(ByteReader &r, uint64_t &tick, combat::MarkView &view);

} // namespace net
