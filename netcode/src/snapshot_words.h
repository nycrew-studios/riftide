// The snapshot's word codec and state_hash's step (#676), private to netcode/src: protocol.cpp codes State, RaidState
// and DownState with them, protocol_drops.cpp DropsState (#951), SearchState (#1011) and BotsState (#1019), so the one
// codec and the one hash serve every state.
#pragma once

#include "net/bytes.h"

#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>

namespace net::words {

static_assert(std::endian::native == std::endian::little, "the snapshot and the hash read the states' words as bytes");

// A count up to `max`, false past it or when the reader fails.
inline bool read_count(ByteReader &r, size_t max, size_t &out) {
	const uint64_t v = r.read_varint();
	if (!r.ok() || v > max) {
		return false;
	}
	out = static_cast<size_t>(v);
	return true;
}

template <typename T>
uint32_t word_at(const T &value, size_t i) {
	uint32_t word;
	std::memcpy(&word, reinterpret_cast<const uint8_t *>(&value) + i * 4, 4);
	return word;
}

// The words of `value` XORed with a default T's: a zero run as its count, then a run of other words, raw.
template <typename T>
void encode_words(const T &value, ByteWriter &w) {
	static_assert(sizeof(T) % 4 == 0, "the snapshot codec reads a state as 4-byte words");
	const auto base = std::make_unique<T>();
	constexpr size_t n = sizeof(T) / 4;
	size_t i = 0;
	while (i < n) {
		size_t zeros = 0;
		while (i + zeros < n && word_at(value, i + zeros) == word_at(*base, i + zeros)) {
			++zeros;
		}
		i += zeros;
		size_t words = 0;
		while (i + words < n && word_at(value, i + words) != word_at(*base, i + words)) {
			++words;
		}
		w.write_varint(zeros);
		w.write_varint(words);
		for (size_t k = 0; k < words; ++k) {
			w.write_u32(word_at(value, i + k) ^ word_at(*base, i + k));
		}
		i += words;
	}
}

// encode_words' inverse; writes `out` only on success.
template <typename T>
bool decode_words(ByteReader &r, T &out) {
	static_assert(sizeof(T) % 4 == 0, "the snapshot codec reads a state as 4-byte words");
	auto value = std::make_unique<T>();
	auto *bytes = reinterpret_cast<uint8_t *>(value.get());
	constexpr size_t n = sizeof(T) / 4;
	size_t i = 0;
	while (i < n) {
		size_t zeros = 0;
		size_t words = 0;
		if (!read_count(r, n - i, zeros) || !read_count(r, n - i - zeros, words) || zeros + words == 0) {
			return false;
		}
		i += zeros;
		for (size_t k = 0; k < words; ++k, ++i) {
			const uint32_t word = word_at(*value, i) ^ r.read_u32();
			std::memcpy(bytes + i * 4, &word, 4);
		}
		if (!r.ok()) {
			return false;
		}
	}
	std::memcpy(static_cast<void *>(&out), value.get(), sizeof(T));
	return true;
}

// state_hash's step: xor in 8 bytes, multiply by an odd constant, fold the high half down. Each part is a bijection
// of h, so one changed word always changes the result.
constexpr uint64_t kHashSeed = 0xCBF29CE484222325ull;
constexpr uint64_t kHashMultiplier = 0x9E3779B97F4A7C15ull;

inline uint64_t hash_words(uint64_t h, const void *data, size_t bytes) {
	const auto *p = static_cast<const uint8_t *>(data);
	for (size_t i = 0; i < bytes; i += 8) {
		uint64_t word = 0; // a last step of 4 bytes (DownState's 676) is zero-padded
		std::memcpy(&word, p + i, std::min<size_t>(8, bytes - i));
		h ^= word;
		h *= kHashMultiplier;
		h ^= h >> 32;
	}
	return h;
}

} // namespace net::words
