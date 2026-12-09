// #1400 / #1229: stack counts are part of the raw raid snapshot and hash, including late-join recovery.
#include "net/protocol.h"

#include "combat/stacks.h"

#include <gtest/gtest.h>
#include <memory>

namespace net {

TEST(StackProtocol, SnapshotAndHashKeepCountsAndMarks) {
	auto state = std::make_unique<combat::State>();
	auto raid = std::make_unique<combat::RaidState>();
	combat::DownState down;
	auto drops = std::make_unique<combat::DropsState>();
	auto search = std::make_unique<combat::SearchState>();
	raid->players[0].bag[0] = combat::stacked(combat::ItemRef{7, combat::ITEM_FOUND_IN_RAID, 0, 0}, 5);
	ByteWriter bytes;
	encode_snapshot(*state, *raid, down, *drops, *search, bytes);
	auto restored = std::make_unique<combat::RaidState>();
	ByteReader reader(bytes.data());
	auto passives = std::make_unique<combat::PassiveState>(); // skills_v2 step 7: its presence word ends the bytes
	ASSERT_TRUE(decode_snapshot(reader, *state, *restored, down, *drops, *search, nullptr, nullptr, nullptr, nullptr,
			nullptr, nullptr, passives.get()));
	ASSERT_TRUE(reader.done());
	const auto &item = restored->players[0].bag[0];
	EXPECT_EQ(combat::item_count(item), 5);
	EXPECT_EQ(item.flags & combat::ITEM_FOUND_IN_RAID, combat::ITEM_FOUND_IN_RAID);
	const auto hash = state_hash(*state, *raid, down, *drops, *search);
	EXPECT_EQ(hash, state_hash(*state, *restored, down, *drops, *search));
	combat::set_item_count(restored->players[0].bag[0], 4);
	EXPECT_NE(hash, state_hash(*state, *restored, down, *drops, *search));
}

TEST(StackProtocol, ExtractedResultKeepsTheFullCountByte) {
	RaidResultBody result;
	result.outcome = combat::RAID_EXTRACTED;
	result.home[combat::kWornSlots] = combat::stacked(combat::ItemRef{7, combat::ITEM_FOUND_IN_RAID, 0, 0}, 3);
	ByteWriter bytes;
	ASSERT_TRUE(encode_raid_result(result, bytes));
	ByteReader reader(bytes.data());
	MessageId id;
	ASSERT_TRUE(read_id(reader, id));
	ASSERT_EQ(id, MessageId::kResult);
	RaidResultBody restored;
	ASSERT_TRUE(decode_raid_result(reader, restored));
	EXPECT_EQ(restored, result);
	EXPECT_EQ(combat::item_count(restored.home[combat::kWornSlots]), 3);
}

} // namespace net
