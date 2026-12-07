// Squads of 1 to 4 (M34, docs/decisions.md 2026-11-22): five full squads of four are 20 players, so the sim keeps
// 24 player slots (kMaxPlayers). raid_squads_of_four.json plays them on the raid test level; the script runner
// checks its checksums (replay_test.cpp), and this check looks at what the run shows of the slots past the
// old 16: each of the 20 players has its own slot at the start, and players in slots 16 to 19 fight, die and leave a
// raid outcome (a dead player's actor leaves the world, so the slots are counted on the first tick).
#include "script_checks.h"
#include "test_util.h"

#include <set>

namespace combat::test {
namespace {

constexpr int kSquads = 5;
constexpr int kSquadSize = 4;
constexpr int kOldSlots = 16; // kMaxPlayers before M34

} // namespace

static_assert(kSquads * kSquadSize <= kMaxPlayers, "five squads of four fit the player slots");
static_assert(kMaxPlayers % 8 == 0, "raid.h keeps the player arrays whole 8-byte words");

SCRIPT_CHECK(SquadsOfFour, TwentyPlayersTakeTheirOwnSlotsAndThosePastSixteenFightAndDie, "raid_squads_of_four.json") {
	const World &w = r.w;
	r.run_to(1);
	std::set<int> slots;
	int per_team[kSquads + 1] = {};
	for (int i = 0; i < w.state().actor_count; ++i) {
		const ActorState &a = w.state().actors[i];
		if (a.player_slot >= 0) {
			slots.insert(a.player_slot);
			ASSERT_GE(a.team, 1);
			ASSERT_LE(a.team, kSquads);
			++per_team[a.team];
		}
	}
	EXPECT_EQ(slots.size(), static_cast<size_t>(kSquads * kSquadSize));
	EXPECT_EQ(*slots.rbegin(), kSquads * kSquadSize - 1) << "slots 0 to 19, the lowest free at each spawn";
	for (int t = 1; t <= kSquads; ++t) {
		EXPECT_EQ(per_team[t], kSquadSize) << "team " << t;
	}

	r.run_to_end();
	int landed = 0;
	int died = 0;
	for (int i = 0; i < w.state().actor_count; ++i) {
		const ActorState &a = w.state().actors[i];
		if (a.player_slot >= kOldSlots) {
			landed += a.stats.hits_landed;
		}
	}
	for (int slot = kOldSlots; slot < kSquads * kSquadSize; ++slot) {
		died += w.raid_state().players[slot].outcome == RAID_DIED ? 1 : 0;
	}
	EXPECT_GT(landed, 0) << "the bots in slots 16 to 19 land hits";
	EXPECT_GT(died, 0) << "a player in slots 16 to 19 dies and its raid record says so";
}

} // namespace combat::test
