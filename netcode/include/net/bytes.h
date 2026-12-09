// Packet bytes (#675): ByteWriter builds a packet, ByteReader takes one apart. Fixed-width integers are little
// endian; a varint is LEB128 (7 bits a byte, at most 10 bytes for 64 bits); zig-zag maps a signed value onto a
// varint so small negatives stay small; flags pack up to 32 booleans into whole bytes.
//
// A reader is the line a peer's packet crosses: every read is bounds-checked, and the first one that would run
// past the end, or an overlong varint, fails the reader. A failed reader returns zeros from then on and ok() is
// false; the caller checks ok() once after reading a whole message and drops the packet.
#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

namespace net {

constexpr int kMaxVarintBytes = 10;
constexpr int kMaxFlags = 32;

class ByteWriter {
public:
	void write_u8(uint8_t value);
	void write_u16(uint16_t value);
	void write_u32(uint32_t value);
	void write_u64(uint64_t value);
	void write_varint(uint64_t value);
	void write_zigzag(int64_t value);
	// The low `count` bits of `bits`, in (count + 7) / 8 bytes. False, writing nothing, for a count outside 1..32.
	bool write_flags(uint32_t bits, int count);
	void write_bytes(std::span<const uint8_t> bytes);

	const std::vector<uint8_t> &data() const { return data_; }
	size_t size() const { return data_.size(); }

private:
	void write_fixed(uint64_t value, int bytes);
	std::vector<uint8_t> data_;
};

class ByteReader {
public:
	explicit ByteReader(std::span<const uint8_t> bytes) :
			bytes_(bytes) {}

	uint8_t read_u8();
	uint16_t read_u16();
	uint32_t read_u32();
	uint64_t read_u64();
	uint64_t read_varint();
	int64_t read_zigzag();
	uint32_t read_flags(int count);
	// The next `count` bytes; empty, and the reader failed, when fewer remain.
	std::span<const uint8_t> read_bytes(size_t count);

	bool ok() const { return ok_; }
	size_t remaining() const { return ok_ ? bytes_.size() - at_ : 0; }
	// Read whole: nothing failed and nothing is left over.
	bool done() const { return ok_ && at_ == bytes_.size(); }

private:
	uint64_t read_fixed(int bytes);
	bool take(size_t count);
	std::span<const uint8_t> bytes_;
	size_t at_ = 0;
	bool ok_ = true;
};

} // namespace net
