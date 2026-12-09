// ByteWriter and ByteReader (#675): every field round-trips, and a reader refuses a packet that is cut short or
// malformed instead of reading past its end.
#include "net/bytes.h"

#include <gtest/gtest.h>

#include <limits>

namespace net {
namespace {

ByteWriter sample() {
	ByteWriter w;
	w.write_u8(0xab);
	w.write_u16(0xbeef);
	w.write_u32(0xdeadbeef);
	w.write_u64(0x0123456789abcdefull);
	w.write_varint(300);
	w.write_varint(std::numeric_limits<uint64_t>::max());
	w.write_zigzag(-1);
	w.write_zigzag(std::numeric_limits<int64_t>::min());
	EXPECT_TRUE(w.write_flags(0b101, 3));
	EXPECT_TRUE(w.write_flags(0x8000'0001u, 32));
	const uint8_t tail[] = {1, 2, 3};
	w.write_bytes(tail);
	return w;
}

TEST(Bytes, EveryFieldRoundTrips) {
	const ByteWriter w = sample();
	ByteReader r(w.data());
	EXPECT_EQ(r.read_u8(), 0xab);
	EXPECT_EQ(r.read_u16(), 0xbeef);
	EXPECT_EQ(r.read_u32(), 0xdeadbeefu);
	EXPECT_EQ(r.read_u64(), 0x0123456789abcdefull);
	EXPECT_EQ(r.read_varint(), 300u);
	EXPECT_EQ(r.read_varint(), std::numeric_limits<uint64_t>::max());
	EXPECT_EQ(r.read_zigzag(), -1);
	EXPECT_EQ(r.read_zigzag(), std::numeric_limits<int64_t>::min());
	EXPECT_EQ(r.read_flags(3), 0b101u);
	EXPECT_EQ(r.read_flags(32), 0x8000'0001u);
	const auto tail = r.read_bytes(3);
	ASSERT_EQ(tail.size(), 3u);
	EXPECT_EQ(tail[2], 3);
	EXPECT_TRUE(r.done());
}

TEST(Bytes, SmallValuesStaySmall) {
	ByteWriter w;
	w.write_varint(127);
	w.write_zigzag(-64);
	w.write_zigzag(63);
	EXPECT_EQ(w.size(), 3u);
	EXPECT_EQ(w.data()[0], 0x7f);
	EXPECT_FALSE(w.write_flags(1, 0));
	EXPECT_FALSE(w.write_flags(1, 33));
	EXPECT_EQ(w.size(), 3u);
}

// Done when: a reader refuses a truncated packet. Every cut of the sample fails, and never reads past it.
TEST(Bytes, ReaderRefusesATruncatedPacket) {
	const ByteWriter w = sample();
	for (size_t keep = 0; keep < w.size(); ++keep) {
		ByteReader r(std::span<const uint8_t>(w.data().data(), keep));
		r.read_u8();
		r.read_u16();
		r.read_u32();
		r.read_u64();
		r.read_varint();
		r.read_varint();
		r.read_zigzag();
		r.read_zigzag();
		r.read_flags(3);
		r.read_flags(32);
		EXPECT_TRUE(r.read_bytes(3).empty()) << "kept " << keep;
		EXPECT_FALSE(r.ok()) << "kept " << keep;
		EXPECT_EQ(r.remaining(), 0u);
		EXPECT_EQ(r.read_u32(), 0u); // a failed reader stays failed
	}
}

TEST(Bytes, ReaderRefusesMalformedFields) {
	const uint8_t overlong[] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02};
	ByteReader varint(overlong);
	EXPECT_EQ(varint.read_varint(), 0u);
	EXPECT_FALSE(varint.ok());

	const uint8_t stray_flag[] = {0b1000};
	ByteReader flags(stray_flag);
	flags.read_flags(3);
	EXPECT_FALSE(flags.ok());

	const uint8_t one[] = {1};
	ByteReader bad_count(one);
	bad_count.read_flags(0);
	EXPECT_FALSE(bad_count.ok());

	ByteReader huge(one);
	EXPECT_TRUE(huge.read_bytes(std::numeric_limits<size_t>::max()).empty());
	EXPECT_FALSE(huge.ok());
}

} // namespace
} // namespace net
