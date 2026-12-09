// Snapshot tail for the learned sets, statuses and skill bar (skills_v2, protocol 31).
#include "net/protocol.h"

#include "snapshot_words.h"

namespace net {

static_assert(sizeof(combat::PassiveState) % 8 == 0);
static_assert(sizeof(combat::StatusState) % 8 == 0);

namespace {

// A status can only be applied by a learned passive. The wire gains an additional block when one is used. Encode, decode
// and hash agree (the #2069 review): the statuses travel and hash only with the passives, and a block the wire does
// not carry decodes as the default state (ever 0), as the skill bar's does.
constexpr uint32_t kPassivesPresent = 1;
constexpr uint32_t kStatusesPresent = 2;
constexpr uint32_t kBothPresent = kPassivesPresent | kStatusesPresent;

template <class T>
bool decode_state(ByteReader &r, std::unique_ptr<T> &out) {
	out = std::make_unique<T>();
	return words::decode_words(r, *out) && out->ever == 1;
}

} // namespace

void encode_snapshot_tail(const combat::PassiveState *passives, const combat::SkillBarState *skill_bar,
		ByteWriter &w, const combat::StatusState *statuses) {
	const bool has_passives = passives != nullptr && passives->ever != 0;
	const bool has_statuses = has_passives && statuses != nullptr && statuses->ever != 0;
	w.write_u32(has_passives ? (has_statuses ? kBothPresent : kPassivesPresent) : 0);
	if (has_passives) {
		words::encode_words(*passives, w);
	}
	if (has_statuses) {
		words::encode_words(*statuses, w);
	}
	if (skill_bar && skill_bar->ever != 0) {
		words::encode_words(*skill_bar, w);
	}
}

bool decode_snapshot_tail(ByteReader &r, combat::PassiveState *passives, combat::SkillBarState *skill_bar,
		combat::StatusState *statuses) {
	if (passives == nullptr && skill_bar == nullptr && statuses == nullptr) {
		return true; // a prefix: the caller stops before the presence word
	}
	const uint32_t presence = r.read_u32();
	if (!r.ok() || (presence != 0 && presence != kPassivesPresent && presence != kBothPresent)) {
		return false;
	}
	std::unique_ptr<combat::PassiveState> pa;
	std::unique_ptr<combat::StatusState> st;
	std::unique_ptr<combat::SkillBarState> sb;
	if (((presence & kPassivesPresent) && !decode_state(r, pa)) ||
			((presence & kStatusesPresent) && !decode_state(r, st)) ||
			(skill_bar != nullptr && !r.done() && !decode_state(r, sb))) {
		return false;
	}
	if (skill_bar != nullptr) {
		*skill_bar = sb != nullptr ? *sb : combat::SkillBarState{};
	}
	if (passives != nullptr) {
		*passives = pa != nullptr ? *pa : combat::PassiveState{};
	}
	if (statuses != nullptr) {
		*statuses = st != nullptr ? *st : combat::StatusState{};
	}
	return true;
}

uint64_t hash_snapshot_tail(uint64_t h, const combat::PassiveState *passives,
		const combat::SkillBarState *skill_bar, const combat::StatusState *statuses) {
	const bool has_passives = passives != nullptr && passives->ever != 0;
	if (has_passives) {
		h = words::hash_words(h, passives, sizeof(*passives));
	}
	if (has_passives && statuses != nullptr && statuses->ever != 0) {
		h = words::hash_words(h, statuses, sizeof(*statuses));
	}
	return skill_bar && skill_bar->ever != 0 ? words::hash_words(h, skill_bar, sizeof(*skill_bar)) : h;
}

} // namespace net
