// The snapshot's and state_hash's DropsState (#951, after #928), SearchState (#1011, after #1010) and BotsState
// (#1019, after #1014): see net/protocol.h. protocol.cpp only calls these, as it codes the other states, through the
// same word codec and hash step (snapshot_words.h).
#include "net/protocol.h"

#include "snapshot_words.h"

namespace net {

static_assert(sizeof(combat::DropsState) % 8 == 0, "state_hash reads DropsState 8 bytes a step");
static_assert(sizeof(combat::SearchState) % 8 == 0, "state_hash reads SearchState 8 bytes a step");
static_assert(sizeof(combat::BotsState) % 8 == 0, "state_hash reads BotsState 8 bytes a step");
static_assert(sizeof(combat::ArcherState) % 8 == 0, "state_hash reads ArcherState 8 bytes a step");

void encode_drops(const combat::DropsState &drops, ByteWriter &w) {
	words::encode_words(drops, w);
}

bool decode_drops(ByteReader &r, combat::DropsState &drops) {
	return words::decode_words(r, drops);
}

uint64_t hash_drops(uint64_t h, const combat::DropsState &drops) {
	return drops.ever != 0 ? words::hash_words(h, &drops, sizeof(drops)) : h;
}

void encode_search(const combat::SearchState &search, ByteWriter &w) {
	words::encode_words(search, w);
}

bool decode_search(ByteReader &r, combat::SearchState &search) {
	return words::decode_words(r, search);
}

uint64_t hash_search(uint64_t h, const combat::SearchState &search) {
	return search.ever != 0 ? words::hash_words(h, &search, sizeof(search)) : h;
}

void encode_bots(const combat::BotsState &bots, ByteWriter &w) {
	words::encode_words(bots, w);
}

bool decode_bots(ByteReader &r, combat::BotsState &bots) {
	return words::decode_words(r, bots);
}

uint64_t hash_bots(uint64_t h, const combat::BotsState &bots) {
	return bots.ever != 0 ? words::hash_words(h, &bots, sizeof(bots)) : h;
}

} // namespace net
