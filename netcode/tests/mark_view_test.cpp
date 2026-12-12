// SPEC-0022 AC-11/12. A mark message replaces all signals for one viewer.
#include "net/mark_view.h"
#include "net/protocol.h"

#include <gtest/gtest.h>

#include <limits>

namespace net {
namespace {

TEST(MarkView, RoundTripsAllSlotsAndClearsThePreviousView) {
	combat::MarkView full;
	full.marked = true;
	full.expires.fill(700);
	full.expires.front() = 101;
	full.openings.fill({0, 135});
	full.openings.back() = {100, 101};
	combat::MarkView received;
	uint64_t tick = 0;
	for (const combat::MarkView &sent : {full, combat::MarkView{}}) {
		ByteWriter w;
		ASSERT_TRUE(encode_mark_view(100, sent, w));
		ByteReader r(w.data());
		MessageId id{};
		ASSERT_TRUE(read_id(r, id));
		EXPECT_EQ(id, MessageId::kMarkView);
		ASSERT_TRUE(decode_mark_view(r, tick, received));
		EXPECT_EQ(tick, 100u);
		EXPECT_EQ(received, sent);
	}
}

TEST(MarkView, AnonymousFlagHasNoTargetOrOwnerFields) {
	combat::MarkView view;
	view.marked = true;
	ByteWriter w;
	ASSERT_TRUE(encode_mark_view(17, view, w));
	EXPECT_EQ(w.data(), (std::vector<uint8_t>{50, 17, 1, 0, 0}));
}

TEST(MarkView, SparseOpeningCarriesOnlyTargetSlotAndTiming) {
	combat::MarkView view;
	view.openings[2] = {10, 31};
	ByteWriter w;
	ASSERT_TRUE(encode_mark_view(17, view, w));
	EXPECT_EQ(w.data(), (std::vector<uint8_t>{50, 17, 0, 0, 1, 2, 10, 31}));
}

TEST(MarkView, RejectsExpiredAndDistantMarksBeforeWriting) {
	combat::MarkView view;
	view.expires.front() = 101;
	for (uint64_t expiry : {99u, 100u, 701u}) {
		view.expires.back() = expiry;
		ByteWriter w;
		EXPECT_FALSE(encode_mark_view(100, view, w));
		EXPECT_EQ(w.size(), 0u);
	}
}

void expect_invalid(const ByteWriter &body) {
	ByteReader r(body.data());
	uint64_t tick = 23;
	combat::MarkView preserved;
	preserved.marked = true;
	preserved.expires.back() = 99;
	preserved.openings.front() = {19, 42};
	combat::MarkView view = preserved;
	EXPECT_FALSE(decode_mark_view(r, tick, view));
	EXPECT_EQ(tick, 23u);
	EXPECT_EQ(view, preserved);
}

TEST(MarkView, RefusesMalformedOrAmbiguousReplacementsWithoutChangingThePreviousView) {
	const auto header = [](uint8_t marked, uint8_t count) {
		ByteWriter body;
		body.write_varint(100);
		body.write_u8(marked);
		body.write_u8(count);
		return body;
	};
	expect_invalid(header(2, 0));
	expect_invalid(header(0, combat::kMaxPlayers + 1));
	expect_invalid(header(0, 1));
	expect_invalid(header(0, 0)); // protocol 40 omitted the opening count
	ByteWriter trailing = header(0, 0);
	trailing.write_u8(0);
	trailing.write_u8(0);
	expect_invalid(trailing);
	ByteWriter outside = header(0, 1);
	outside.write_u8(combat::kMaxPlayers);
	outside.write_varint(101);
	outside.write_u8(0);
	expect_invalid(outside);
	ByteWriter duplicate = header(0, 2);
	for (uint64_t expiry : {101u, 700u}) {
		duplicate.write_u8(0);
		duplicate.write_varint(expiry);
	}
	duplicate.write_u8(0);
	expect_invalid(duplicate);
	for (uint64_t expiry : {0u, 99u, 100u, 701u}) {
		ByteWriter body = header(0, 1);
		body.write_u8(0);
		body.write_varint(expiry);
		body.write_u8(0);
		expect_invalid(body);
	}
}

TEST(MarkView, RejectsFutureExpiredAndPartialOpeningsBeforeWritingOrReplacing) {
	for (const auto window : {combat::OpeningWindow{101, 105}, combat::OpeningWindow{4, 99},
				 combat::OpeningWindow{50, 100}, combat::OpeningWindow{80, 0}}) {
		combat::MarkView view;
		view.expires.front() = 101;
		view.openings.back() = window;
		ByteWriter w;
		EXPECT_FALSE(encode_mark_view(100, view, w));
		EXPECT_EQ(w.size(), 0u);

		ByteWriter body;
		body.write_varint(100);
		body.write_u8(0);
		body.write_u8(0);
		body.write_u8(1);
		body.write_u8(0);
		body.write_varint(window.start);
		body.write_varint(window.expires);
		expect_invalid(body);
	}
}

TEST(MarkView, RejectsTruncatedDuplicateAndOutOfRangeOpenings) {
	const auto header = [](uint8_t count) {
		ByteWriter body;
		body.write_varint(100);
		body.write_u8(0);
		body.write_u8(0);
		body.write_u8(count);
		return body;
	};
	expect_invalid(header(combat::kMaxPlayers + 1));
	ByteWriter short_body = header(1);
	expect_invalid(short_body);
	short_body.write_u8(0);
	expect_invalid(short_body);
	short_body.write_varint(100);
	expect_invalid(short_body);
	short_body.write_u8(0x80);
	expect_invalid(short_body);
	ByteWriter duplicate = header(2);
	for (uint64_t start : {80u, 90u}) {
		duplicate.write_u8(1);
		duplicate.write_varint(start);
		duplicate.write_varint(120);
	}
	expect_invalid(duplicate);
	ByteWriter outside = header(1);
	outside.write_u8(combat::kMaxPlayers);
	outside.write_varint(90);
	outside.write_varint(120);
	expect_invalid(outside);
}

TEST(MarkView, ExpiryDoesNotWrapAtTheLargestTick) {
	constexpr uint64_t last = std::numeric_limits<uint64_t>::max();
	combat::MarkView view;
	view.expires.front() = last;
	view.openings.back() = {last - 1, last};
	ByteWriter w;
	ASSERT_TRUE(encode_mark_view(last - 1, view, w));
	ByteReader r(w.data());
	MessageId id{};
	ASSERT_TRUE(read_id(r, id));
	uint64_t tick = 0;
	combat::MarkView decoded;
	ASSERT_TRUE(decode_mark_view(r, tick, decoded));
	EXPECT_EQ(tick, last - 1);
	EXPECT_EQ(decoded, view);
	ByteWriter wrapped;
	wrapped.write_varint(last);
	wrapped.write_u8(0);
	wrapped.write_u8(1);
	wrapped.write_u8(0);
	wrapped.write_varint(1);
	wrapped.write_u8(0);
	expect_invalid(wrapped);
}

} // namespace
} // namespace net
