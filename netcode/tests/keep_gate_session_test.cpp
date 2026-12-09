#include "combat/objectives.h"
#include "raid_rig.h"

namespace net {
namespace {
using namespace testrig;

TEST(KeepGateOnline, LateJoinSeesTheRaisedGateAndBothSidesCanReopenIt) {
	Rig rig("80", [](Roster &roster) {
		std::string err;
		ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/fixtures/levels/raid_keep_gate.json", roster.level, err)) << err;
		roster.players = {{"ana", 1, 101, {}, combat::SpawnSpot{0, -1.5, 0}},
				{"bo", 1, 202, {}, combat::SpawnSpot{0, 1.5, 0}}};
		roster.director.clear();
	});
	auto pull = [](uint64_t at, int index) {
		return [=](uint64_t tick) {
			LocalInput input;
			if (tick == at) {
				combat::RaidAction action;
				action.op = combat::RAID_INTERACT;
				action.index = index;
				input.raid_action = action;
			}
			return input;
		};
	};
	Player &ana = rig.add(101, pull(100, 1), 0);
	rig.run_until_host_at(350);
	auto phase = [](const combat::World &world) { return world.objectives_state().doors[0].phase; };
	ASSERT_EQ(phase(rig.host.world()), combat::DOOR_OPEN);
	Player &bo = rig.add(202, pull(4000, 0), rig.clock.now_us());
	for (const auto &[tick, expected] : std::vector<std::pair<uint64_t, int>>{
				 {500, combat::DOOR_OPEN}, {3950, combat::DOOR_CLOSED}, {4250, combat::DOOR_OPEN}}) {
		rig.run_until_host_at(tick, 80000);
		rig.run_until_confirmed(tick);
		EXPECT_EQ(phase(rig.host.world()), expected) << tick;
		for (Player *player : {&ana, &bo}) {
			ASSERT_TRUE(player->session->ready());
			EXPECT_GE(player->session->confirmed_tick(), tick);
			EXPECT_EQ(phase(player->session->confirmed_world()), expected) << tick;
			EXPECT_EQ(player->session->counters().mismatches, 0u);
			EXPECT_EQ(player->session->counters().resyncs, 0u);
		}
	}
	EXPECT_EQ(rig.differ, 0u);
}
} // namespace
} // namespace net
