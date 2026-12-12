#include "net/protocol.h"
#include "combat/command.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <bit>
#include <limits>
#include <memory>

namespace net {
namespace {

TEST(OrderInput, HavenNovaHealsNearbySquadOnlyAndCapsAtMaxHp) {
	auto world = std::make_unique<combat::World>();
	std::string err;
	ASSERT_TRUE(combat::load_pose_dir(*world, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(world->load_arena(R"({"schema":1,"gravity_mps2":9.81,"pillars":[]})", err)) << err;
	ASSERT_EQ(world->spawn("wizard", 1), 0);
	for (int i = 1; i <= 4; ++i) {
		ASSERT_EQ(world->spawn("player", i == 4 ? 2 : 1), i);
	}
	auto start = std::make_unique<combat::State>(world->state());
	for (int i = 0; i <= 4; ++i) {
		auto &s = start->actors[i];
		s.hp = s.max_hp - (i == 1 ? 20 : 250);
		s.pos = {i == 3 ? 7.f : float(i), 0, 0};
	}
	world->restore(*start);
	InputRecord frame;
	frame.actor = 0;
	frame.order = OrderInput{true, -1, true, 0, 3};
	for (int t = 1; t <= 30; ++t) {
		frame.tick = t;
		frame.commands = t == 1 ? 1u << combat::CMD_SKILL_R : 0;
		ASSERT_TRUE(apply(*world, frame));
		ASSERT_TRUE(world->step());
	}
	const auto &actors = world->state().actors;
	EXPECT_EQ(actors[0].hp, start->actors[0].hp + 150);
	EXPECT_EQ(actors[1].hp, actors[1].max_hp);
	EXPECT_EQ(actors[2].hp, start->actors[2].hp + 150);
	EXPECT_EQ(actors[3].hp, start->actors[3].hp);
	EXPECT_LT(actors[4].hp, start->actors[4].hp);
}

TEST(OrderInput, FrameKeepsExplicitNoTargetDistinctFromLegacy) {
	const OrderInput none{true};
	EXPECT_EQ(OrderInput::from_frame(false, 0, true, 1, 2), OrderInput{});
	EXPECT_EQ(OrderInput::from_frame(true, -1, false, 1, 2), none);
	EXPECT_EQ(OrderInput::from_frame(true, 0, true, 0, 0), (OrderInput{true, 0, true, 0, 0}));
	for (double bad : {-2., 0.5, double(combat::kMaxActors), 4294967296., std::numeric_limits<double>::quiet_NaN()}) {
		EXPECT_EQ(OrderInput::from_frame(true, bad, false, 0, 0), none);
	}
	for (double bad : {kMaxOrderCoordinate + 0.01, -kMaxOrderCoordinate - 0.01,
			std::numeric_limits<double>::infinity(), std::numeric_limits<double>::quiet_NaN()}) {
		EXPECT_EQ(OrderInput::from_frame(true, -1, true, 0, bad), none);
		EXPECT_EQ(OrderInput::from_frame(true, -1, true, bad, 0), none);
	}
}

TEST(OrderInput, RoundTripsOrdersAndClearsThemAcrossDeltaRecords) {
	InputsPacket packet;
	InputRecord frame;
	for (auto order : {OrderInput{true, 0, true, 4.125f, -37.5f}, OrderInput{true}, OrderInput{},
			OrderInput{true, combat::kMaxActors - 1, true, -kMaxOrderCoordinate, kMaxOrderCoordinate},
			OrderInput{true, -1, true, 0, 0}, OrderInput{}}) {
		frame.tick++;
		frame.order = order;
		packet.records.push_back(frame);
	}
	InputRecord &first = packet.records.front();
	first.commands = 1;
	first.has_raid_action = true;
	first.has_aim_yaw = true;
	first.aim_yaw = 123;
	ByteWriter w;
	ASSERT_TRUE(encode_inputs_packet(packet, w));
	ByteReader rd(w.data());
	MessageId id{};
	ASSERT_TRUE(read_id(rd, id));
	ASSERT_EQ(id, MessageId::kInputs);
	InputsPacket back;
	ASSERT_TRUE(decode_inputs_packet(rd, back));
	EXPECT_EQ(packet.records, back.records);

	TickPacket reply;
	reply.confirmed_through = 2;
	reply.records.assign(back.records.begin(), back.records.begin() + 2);
	reply.early.assign(back.records.begin() + 2, back.records.end());
	ByteWriter response;
	ASSERT_TRUE(encode_tick(reply, response));
	ByteReader reader(response.data());
	ASSERT_TRUE(read_id(reader, id));
	ASSERT_EQ(id, MessageId::kTick);
	TickPacket decoded;
	ASSERT_TRUE(decode_tick(reader, decoded));
	EXPECT_EQ(reply, decoded);
}

TEST(OrderInput, RejectsMalformedOrTruncatedRecords) {
	for (auto order : {OrderInput{false, 0}, OrderInput{false, -1, true}, OrderInput{true, -2},
			OrderInput{true, combat::kMaxActors}, OrderInput{true, 0, false, 1, 0},
			OrderInput{true, 0, true, 0, kMaxOrderCoordinate + 1},
			OrderInput{true, 0, true, std::numeric_limits<float>::infinity(), 0}}) {
		InputRecord r;
		r.tick = 1;
		r.order = order;
		ByteWriter w;
		EXPECT_FALSE(encode_inputs({&r, 1}, 0, w));
		EXPECT_EQ(w.size(), 0u);
	}
	// A single next-tick record from actor zero with the extended flag byte.
	const auto accepts = [](uint8_t flags, uint8_t target, float x, bool omit_z) {
		ByteWriter w;
		w.write_varint(1);
		w.write_u8(0x82);
		w.write_varint(0);
		w.write_u8(flags);
		if (flags & 4) w.write_u8(target);
		w.write_u32(std::bit_cast<uint32_t>(x));
		if (!omit_z) w.write_u32(0);
		ByteReader reader(w.data());
		std::vector<InputRecord> out;
		return decode_inputs(reader, 0, out);
	};
	EXPECT_TRUE(accepts(12, 1, 0, false));
	EXPECT_FALSE(accepts(8, 0, 0, false)); // point without order
	EXPECT_FALSE(accepts(12, combat::kMaxActors + 1, 0, false));
	EXPECT_FALSE(accepts(12, 1, std::numeric_limits<float>::quiet_NaN(), false));
	EXPECT_FALSE(accepts(12, 1, -kMaxOrderCoordinate - 1, false));
	EXPECT_FALSE(accepts(12, 1, 0, true));
}

TEST(OrderInput, DelayedOrdersStayWithTheirCommands) {
	const OrderInput delayed{true, 7, true, -2, 5};
	const OrderInput current{true, -1};
	EXPECT_EQ(merged_order(current, 0, delayed, 1), delayed);
	EXPECT_EQ(merged_order(current, 1, delayed, 0), current);
	EXPECT_EQ(merged_order(current, 2, delayed, 1), delayed);
	EXPECT_EQ(merged_order(delayed, 2, OrderInput{true, 3, true, 4, 5}, 1), delayed);
}

} // namespace
} // namespace net
