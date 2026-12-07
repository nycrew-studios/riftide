// Camouflage and Vanish against monsters (#1437, #1759; Hiran 2026-11-21: "When I go stealth ... monsters will still
// agro to me"): a hidden player is seen only inside camo_sight_permille of a monster's sight_m, by an awake monster
// too. One already chasing her loses her and its leash sends it home; one that close keeps her; a sleeping pack
// lets a hidden archer walk into its room and wakes when she comes that close.
#include "test_util.h"

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = 1; // the grunt, room 0's pack

// Two 48 m rooms side by side, x -24 .. 24: room 0 z -48 .. 0 (the grunt sleeps at (0, -20)), room 1 z 0 .. 48.
json two_rooms() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "fight"}, {"min", {-24, -48}}, {"max", {24, 0}}},
							  json{{"id", 1}, {"role", "fight"}, {"min", {-24, 0}}, {"max", {24, 48}}},
					  })},
			{"player_start", {{"x", 0}, {"z", 20}, {"yaw_deg", 0}}},
			{"spawns", json::array({grunt_at(0, -20, 0)})},
	};
}

// `kind` (actor 0) in room 1 and the grunt asleep in room 0, on the committed rules.
World level_world(const std::string &kind) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(two_rooms().dump(), err)) << err;
	EXPECT_TRUE(w.load_rules(authored_rules_text(), err)) << err;
	EXPECT_EQ(w.spawn(kind), 0) << w.last_error();
	EXPECT_EQ(w.spawn_level(), 1) << w.last_error();
	place(w, 0, 0, 20);
	set_hp(w, 0, 1000000);
	return w;
}

// The Assassin woken the grunt and is `away` m from it when she vanishes.
World chased_world(Real away) {
	World w = level_world("z_assassin");
	place(w, 0, 0, -12);
	EXPECT_EQ(count(step1(w), EV_PACK_WOKE), 1);
	steps(w, 30);
	EXPECT_EQ(actor(w, G).brain_target, 0) << "it chases her";
	const ActorState &g = actor(w, G);
	place(w, 0, g.pos.x, g.pos.z + away);
	press(w, 0, CMD_SKILL_E);
	step1(w);
	EXPECT_GT(w.archer_state().actors[0].camo_ticks, 0) << "vanished";
	return w;
}

} // namespace

TEST(Stealth, AnAwakeMonsterLosesAVanishedAssassinAndItsLeashSendsItHome) {
	World w = chased_world(Real(6));
	const LeashDef &leash = w.data().rules.leash;
	const uint64_t hidden = w.tick();
	uint64_t leashed = 0;
	bool lost = false;
	while (w.tick() < hidden + leash.lost_sight_frames + leash.sight_every_ticks + 2 && leashed == 0) {
		const std::vector<Event> ev = step1(w);
		lost = lost || actor(w, G).brain_target == -1;
		EXPECT_EQ(count(ev, EV_HIT, G), 0) << "tick " << w.tick();
		if (const Event *e = first(ev, EV_LEASHED, G); e != nullptr) {
			EXPECT_EQ(e->detail, LEASH_LOST_SIGHT);
			leashed = w.tick();
		}
	}
	EXPECT_TRUE(lost) << "it lets go of her at once";
	ASSERT_GT(leashed, 0u) << "it gave up before Vanish ran out";
	EXPECT_GT(w.archer_state().actors[0].camo_ticks, 0);
	EXPECT_EQ(actor(w, G).wake, WAKE_HOME);
	EXPECT_EQ(actor(w, G).leash_target, -1);
}

// The chase, the loss and the walk home replay to one checksum (determinism; replay scripts cannot load the level
// rules this needs: the arena's grunt, game/tests/scripts/stealth_vanish_grunt.json, takes another path).
TEST(Stealth, TheLostChaseReplaysToOneChecksum) {
	World a = chased_world(Real(6));
	World b = chased_world(Real(6));
	steps(a, 240);
	steps(b, 240);
	EXPECT_EQ(a.checksum(), b.checksum());
	EXPECT_EQ(actor(a, G).brain_target, -1);
}

TEST(Stealth, InsideItsShareOfSightTheMonsterKeepsHer) {
	World w = chased_world(Real(6));
	steps(w, 20);
	ASSERT_EQ(actor(w, G).brain_target, -1);
	const ActorState &g = actor(w, G);
	const Real near = w.data().kinds[g.kind].brain.sight_m * Real(0.1); // Vanish leaves 15%
	place(w, 0, g.pos.x, g.pos.z + near);
	steps(w, 2);
	EXPECT_EQ(actor(w, G).brain_target, 0) << near << " m off it sees her";
	EXPECT_EQ(actor(w, G).wake, WAKE_AWAKE);
}

TEST(Stealth, AHiddenArcherWalksIntoASleepingPacksRoomAndWakesItOnlyUpClose) {
	World w = level_world("z_archer");
	press(w, 0, CMD_SPELL_2);
	step1(w);
	ASSERT_GT(w.archer_state().actors[0].camo_ticks, 200);
	const Real sight = w.data().kinds[actor(w, G).kind].brain.sight_m;
	const Real hidden_at = sight * Real(0.35) + Real(2); // Camouflage leaves 35%
	place(w, 0, 0, -20 + hidden_at);
	ASSERT_EQ(w.room_at(0, -20 + hidden_at), 0);
	EXPECT_EQ(count(steps(w, 60), EV_PACK_WOKE), 0);
	EXPECT_EQ(actor(w, G).wake, WAKE_ASLEEP);
	place(w, 0, 0, -20 + sight * Real(0.25));
	EXPECT_EQ(count(steps(w, 2), EV_PACK_WOKE), 1);
	EXPECT_EQ(actor(w, G).wake, WAKE_AWAKE);
}

TEST(Stealth, OutOfCamouflageTheSameStepWakesIt) {
	World w = level_world("z_archer");
	const Real sight = w.data().kinds[actor(w, G).kind].brain.sight_m;
	place(w, 0, 0, -20 + sight * Real(0.35) + Real(2));
	EXPECT_EQ(count(steps(w, 2), EV_PACK_WOKE), 1);
}
