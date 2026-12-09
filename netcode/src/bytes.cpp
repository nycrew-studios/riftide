#include "net/bytes.h"

namespace net {

void ByteWriter::write_fixed(uint64_t value, int bytes) {
	for (int i = 0; i < bytes; ++i) {
		data_.push_back(static_cast<uint8_t>(value >> (8 * i)));
	}
}

void ByteWriter::write_u8(uint8_t value) { data_.push_back(value); }
void ByteWriter::write_u16(uint16_t value) { write_fixed(value, 2); }
void ByteWriter::write_u32(uint32_t value) { write_fixed(value, 4); }
void ByteWriter::write_u64(uint64_t value) { write_fixed(value, 8); }

void ByteWriter::write_varint(uint64_t value) {
	while (value >= 0x80) {
		data_.push_back(static_cast<uint8_t>(value | 0x80));
		value >>= 7;
	}
	data_.push_back(static_cast<uint8_t>(value));
}

void ByteWriter::write_zigzag(int64_t value) {
	const uint64_t bits = static_cast<uint64_t>(value);
	write_varint((bits << 1) ^ (value < 0 ? ~uint64_t{0} : uint64_t{0}));
}

bool ByteWriter::write_flags(uint32_t bits, int count) {
	if (count < 1 || count > kMaxFlags) {
		return false;
	}
	const uint32_t mask = count == kMaxFlags ? ~uint32_t{0} : (uint32_t{1} << count) - 1;
	write_fixed(bits & mask, (count + 7) / 8);
	return true;
}

void ByteWriter::write_bytes(std::span<const uint8_t> bytes) { data_.insert(data_.end(), bytes.begin(), bytes.end()); }

bool ByteReader::take(size_t count) {
	if (!ok_ || count > bytes_.size() - at_) {
		ok_ = false;
		return false;
	}
	return true;
}

uint64_t ByteReader::read_fixed(int bytes) {
	if (!take(static_cast<size_t>(bytes))) {
		return 0;
	}
	uint64_t value = 0;
	for (int i = 0; i < bytes; ++i) {
		value |= uint64_t{bytes_[at_ + static_cast<size_t>(i)]} << (8 * i);
	}
	at_ += static_cast<size_t>(bytes);
	return value;
}

uint8_t ByteReader::read_u8() { return static_cast<uint8_t>(read_fixed(1)); }
uint16_t ByteReader::read_u16() { return static_cast<uint16_t>(read_fixed(2)); }
uint32_t ByteReader::read_u32() { return static_cast<uint32_t>(read_fixed(4)); }
uint64_t ByteReader::read_u64() { return read_fixed(8); }

uint64_t ByteReader::read_varint() {
	uint64_t value = 0;
	for (int i = 0; i < kMaxVarintBytes; ++i) {
		const uint8_t byte = read_u8();
		if (!ok_) {
			return 0;
		}
		// The tenth byte holds bit 63 only: anything more is an overlong or overflowing varint.
		if (i == kMaxVarintBytes - 1 && byte > 1) {
			break;
		}
		value |= uint64_t{byte & 0x7fu} << (7 * i);
		if ((byte & 0x80) == 0) {
			return value;
		}
	}
	ok_ = false;
	return 0;
}

int64_t ByteReader::read_zigzag() {
	const uint64_t bits = read_varint();
	return static_cast<int64_t>(bits >> 1) ^ -static_cast<int64_t>(bits & 1);
}

uint32_t ByteReader::read_flags(int count) {
	if (count < 1 || count > kMaxFlags) {
		ok_ = false;
		return 0;
	}
	const uint64_t bits = read_fixed((count + 7) / 8);
	const uint64_t mask = (uint64_t{1} << count) - 1;
	if ((bits & ~mask) != 0) { // a set bit past `count` is not a packet we wrote
		ok_ = false;
		return 0;
	}
	return static_cast<uint32_t>(bits);
}

std::span<const uint8_t> ByteReader::read_bytes(size_t count) {
	if (!take(count)) {
		return {};
	}
	const std::span<const uint8_t> out = bytes_.subspan(at_, count);
	at_ += count;
	return out;
}

} // namespace net
