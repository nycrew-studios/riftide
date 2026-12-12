// SPEC-0019 AC-6 / AC-9. Public transitions survive the snapshot without revealing the hidden carrier.
#include "../src/raid_host_objectives.h"
#include "net/protocol.h"

#include <gtest/gtest.h>
#include <memory>

namespace net {
namespace {

TEST(ReliquaryCulling, HiddenCarrierKeepsPublicBellAndBossCreditOnTheWire) {
	auto state = std::make_unique<combat::State>();
	state->actor_count = 4;
	state->actors[3].active = 1;
	state->actors[3].player_slot = 1; // slot IDs and actor IDs need not match
	combat::ObjectivesState source{};
	source.on = 1;
	source.places[0].channeller = 3;
	source.places[0].boss_defeated = 1;
	source.places[0].last_toll_tick = 125;
	source.sigils[0].where = combat::SIGIL_CARRIED;
	source.sigils[0].holder_slot = 1;
	PeerVisibility vis;
	vis.viewer_slot = 0;
	vis.actors.set(1);
	const auto filtered = detail::peer_objectives(source, *state, vis);
	auto raid = std::make_unique<combat::RaidState>();
	auto drops = std::make_unique<combat::DropsState>();
	auto search = std::make_unique<combat::SearchState>();
	combat::DownState down{};
	*state = combat::State{};
	ByteWriter w;
	encode_snapshot(*state, *raid, down, *drops, *search, w, nullptr, &filtered);
	ByteReader r(w.data());
	combat::ObjectivesState decoded;
	ASSERT_TRUE(decode_snapshot(r, *state, *raid, down, *drops, *search, nullptr, &decoded));
	EXPECT_EQ(decoded.places[0].boss_defeated, 1);
	EXPECT_EQ(decoded.places[0].last_toll_tick, 125);
	EXPECT_EQ(decoded.places[0].channeller, -1);
	EXPECT_EQ(decoded.sigils[0].holder_slot, combat::kHiddenSigilHolder);
	EXPECT_EQ(source.places[0].channeller, 3);
	EXPECT_EQ(source.sigils[0].holder_slot, 1);
}

TEST(ReliquaryCulling, VisibleCarrierParticipatesInLocalReplay) {
	auto state = std::make_unique<combat::State>();
	state->actor_count = 4;
	state->actors[3].active = 1;
	state->actors[3].player_slot = 1;
	combat::ObjectivesState source{};
	source.on = 1;
	source.places[0].channeller = 3;
	source.sigils[0].where = combat::SIGIL_CARRIED;
	source.sigils[0].holder_slot = 1;
	PeerVisibility vis;
	vis.actors.set(3);
	const auto filtered = detail::peer_objectives(source, *state, vis);
	EXPECT_EQ(filtered.places[0].channeller, 3);
	EXPECT_EQ(filtered.sigils[0].holder_slot, 1);
}

TEST(ReliquaryCulling, SendAtTransitionsWithoutSendingEveryProgressTick) {
	combat::ObjectivesState before{};
	before.on = 1;
	auto after = before;
	after.places[0].boss_defeated = 1;
	EXPECT_TRUE(detail::objective_transition(before, after));
	before = after;
	after.places[0].last_toll_tick = 60;
	EXPECT_TRUE(detail::objective_transition(before, after));
	before = after;
	after.places[0].progress_ticks++;
	EXPECT_FALSE(detail::objective_transition(before, after));
	before = after;
	after.places[0].completion_tick = 959;
	EXPECT_TRUE(detail::objective_transition(before, after));
	before = after;
	after.sigils[0].where = combat::SIGIL_CRUMBLED;
	EXPECT_TRUE(detail::objective_transition(before, after));
}

} // namespace
} // namespace net
