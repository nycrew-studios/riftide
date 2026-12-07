// Phase 1's layout (#585, docs/architecture.md "Part 2: the layout, once"):
// 128 actor slots with four-word hit and evade masks, kMaxPlayers player slots (24 since M34) that
// index damage_from, and the new fields at their spawn values.
#include "test_util.h"

#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int kPlayers = kMaxPlayers;

// kPlayers players (ids 0 .. kPlayers - 1), then grunts up to kMaxActors, on a grid 2.5 m apart.
World full_world() {
	std::vector<std::string> kinds;
	for (int i = 0; i < kMaxActors; ++i) {
		kinds.push_back(i < kPlayers ? "player" : "grunt");
	}
	World w = make_world(kinds);
	State s = w.snapshot();
	for (int i = 0; i < s.actor_count; ++i) {
		s.actors[i].pos = Vec3{Real(i % 12) * Real(2.5) - Real(13.75), 0, Real(i / 12) * Real(2.5) - Real(13.75)};
	}
	w.restore(s);
	return w;
}

} // namespace

TEST(Layout, OneHundredTwentyEightActorsSpawnAndStepSixHundredTicks) {
	World w = full_world();
	ASSERT_EQ(w.state().actor_count, kMaxActors) << w.last_error();
	EXPECT_EQ(w.spawn("grunt"), -1) << "kMaxActors reached";
	int hits = 0;
	for (int t = 0; t < 600; ++t) {
		if (t % 30 == 0) {
			for (int p = 0; p < kPlayers; ++p) {
				press(w, p, CMD_LIGHT);
			}
		}
		hits += count(step1(w), EV_HIT);
	}
	EXPECT_EQ(w.tick(), 600u);
	EXPECT_EQ(w.state().actor_count, kMaxActors);
	for (int i = 0; i < kMaxActors; ++i) {
		EXPECT_TRUE(actor(w, i).active) << i;
	}
	EXPECT_GT(hits, 0) << "the grunts reach the players";
}

TEST(Layout, SpawnGivesTeamsAndPlayerSlotsAndNeutralFields) {
	World w = make_world({"grunt", "player", "dummy", "player"});
	const int slots[] = {-1, 0, -1, 1};
	const int teams[] = {0, 1, 0, 1};
	for (int i = 0; i < 4; ++i) {
		const ActorState &s = actor(w, i);
		EXPECT_EQ(s.player_slot, slots[i]) << i;
		EXPECT_EQ(s.team, teams[i]) << i;
		EXPECT_EQ(s.generation, 0) << i;
		EXPECT_EQ(s.control_meter, 0) << i;
		EXPECT_EQ(s.control_immune, 0) << i;
		EXPECT_EQ(skill_locked(s), MoveMask(0)) << i;
		EXPECT_EQ(s.damage_permille, 1000) << i;
		EXPECT_EQ(s.armour_permille, 1000) << i;
		for (int b : s.belt) {
			EXPECT_EQ(b, 0) << i;
		}
		EXPECT_EQ(s.in_pitch, Real(0)) << i;
	}
	const State &st = w.state();
	EXPECT_EQ(st.body_count, 0);
	for (const ProjectileState &p : st.projectiles) {
		EXPECT_EQ(p.active, 0);
	}
	for (const BodyState &b : st.bodies) {
		EXPECT_EQ(b.active, 0);
	}
}

TEST(Layout, TheSeventeenthPlayerIsRefused) {
	std::vector<std::string> kinds(kMaxPlayers, "player");
	World w = make_world(kinds);
	ASSERT_EQ(w.state().actor_count, kMaxPlayers);
	EXPECT_EQ(actor(w, kMaxPlayers - 1).player_slot, kMaxPlayers - 1);
	EXPECT_EQ(w.spawn("player"), -1);
	EXPECT_EQ(w.last_error(), "spawn: kMaxPlayers reached");
	EXPECT_EQ(w.state().actor_count, kMaxPlayers) << "a refused spawn takes no slot";
	EXPECT_GE(w.spawn("grunt"), 0) << "a monster needs no player slot";
}

TEST(Layout, DamageIsCreditedToTheAttackersPlayerSlot) {
	// The player is actor 1 but player slot 0: its probe's 1 damage on the grunt lands in damage_from[0].
	const auto patch = [](json &a) {
		a["kinds"]["grunt"].erase("brain");
		a["kinds"]["player"]["commands"]["SKILL_SQ"] = json{{"moves", json::array({"probe"})}};
	};
	World w = make_custom_world({probe_move("probe", "flinch", 0)}, patch, {"grunt", "player"});
	ASSERT_EQ(actor(w, 1).player_slot, 0);
	const int hp = actor(w, 0).hp;
	press(w, 1, CMD_SKILL_SQ);
	ASSERT_EQ(count(steps(w, 3), EV_HIT, 1), 1);
	EXPECT_EQ(actor(w, 0).hp, hp - 1);
	EXPECT_EQ(actor(w, 0).damage_from[0], 1);
	EXPECT_EQ(actor(w, 0).damage_from[1], 0);
}
