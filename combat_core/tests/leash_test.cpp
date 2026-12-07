// The leash on lost sight (#1275, poses/dungeon/rules.json "leash"): an awake
// pack monster chases the player who woke it out of its room and into the next
// while it sees them, gives up once it has not seen them for lost_sight_frames
// ticks in a row (walls and rock block sight, low walls do not), and gives up
// past radius_m from its spawn point whatever it sees.
#include "test_util.h"

#include "combat/data.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int G = 1; // the grunt, room 0's pack

// Two 48 m rooms inside one rock outline, x -24 .. 24: room 0 z -48 .. 0, the
// grunt's, and room 1 z 0 .. 48. The rock between them leaves a doorway in the
// middle (x -3 .. 3). In room 1 a closed rock pocket (x -20 .. -12, z 32 .. 40)
// and a closed low-wall pocket (x 12 .. 20, z 32 .. 40, top 1 m: no body walks
// in, a hit or a look goes over it). The grunt sleeps at (0, -20).
json leash_level() {
	auto pt = [](Real x, Real z) { return json::array({x, z}); };
	auto rock = [](const json &a, const json &b) { return json{{"points", json::array({a, b})}, {"radius", 0.3}}; };
	auto pocket = [&](Real x0, Real z0, Real x1, Real z1) {
		return json{{"points", json::array({pt(x0, z0), pt(x1, z0), pt(x1, z1), pt(x0, z1)})}, {"closed", true},
				{"radius", 0.3}};
	};
	json low = pocket(12, 32, 20, 40);
	low["top_y"] = 1.0;
	low["blocks_hits"] = false;
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "fight"}, {"min", {-24, -48}}, {"max", {24, 0}}},
							  json{{"id", 1}, {"role", "fight"}, {"min", {-24, 0}}, {"max", {24, 48}}},
					  })},
			{"walls", json::array({
							  pocket(-24, -48, 24, 48),
							  rock(pt(-24, 0), pt(-3, 0)),
							  rock(pt(3, 0), pt(24, 0)),
							  pocket(-20, 32, -12, 40),
							  low,
					  })},
			{"player_start", {{"x", 0}, {"z", -40}, {"yaw_deg", 0}}},
			{"spawns", json::array({grunt_at(0, -20, 0)})},
	};
}

// The real data on leash_level, the committed rules or `rules_json`: the player (actor 0), the grunt (1), woken
// from (0, -12) and then the player moved to (x, z) with health enough not to fall while the grunt hits it.
World woken_world(Real x, Real z, const json *rules_json = nullptr) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(leash_level().dump(), err)) << err;
	const std::string rules = rules_json != nullptr ? rules_json->dump() : authored_rules_text();
	EXPECT_TRUE(w.load_rules(rules, err)) << err;
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	EXPECT_EQ(w.spawn_level(), 1) << w.last_error();
	place(w, P, 0, -12);
	EXPECT_EQ(count(step1(w), EV_PACK_WOKE), 1);
	EXPECT_EQ(actor(w, G).wake, WAKE_AWAKE);
	place(w, P, x, z);
	set_hp(w, P, 1000000);
	return w;
}

} // namespace

// The old rule sent it home 180 ticks after the player left the room; now it follows through the doorway.
TEST(Leash, AMonsterFollowsThePlayerThroughADoorwayWhileItSeesThem) {
	World w = woken_world(0, 8); // room 1, 28 m from the grunt, the line through the doorway
	ASSERT_EQ(w.room_at(0, 8), 1);
	const LeashDef &leash = w.data().rules.leash;
	const uint64_t start = w.tick();
	uint64_t entered = 0;
	int attacks = 0;
	while (w.tick() < start + 3 * static_cast<uint64_t>(leash.lost_sight_frames)) {
		const std::vector<Event> ev = step1(w);
		ASSERT_EQ(count(ev, EV_LEASHED, G), 0) << "tick " << w.tick();
		const ActorState &g = actor(w, G);
		if (entered == 0 && w.room_at(g.pos.x, g.pos.z) == 1) {
			entered = w.tick();
		}
		attacks += count(ev, EV_MOVE_START, G);
	}
	EXPECT_GT(entered, 0u) << "the grunt is at (" << actor(w, G).pos.x << ", " << actor(w, G).pos.z << ")";
	EXPECT_GT(attacks, 0);
	EXPECT_EQ(actor(w, G).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, G).leash_target, P);
	EXPECT_EQ(actor(w, G).leash_frames, 0);
	EXPECT_EQ(w.room_at(actor(w, G).pos.x, actor(w, G).pos.z), 1);
}

// Shut in a rock pocket the grunt can neither reach nor see into, the player is gone after lost_sight_frames
// (counted from the first sight test that misses, at most sight_every_ticks - 1 ticks after the move).
TEST(Leash, BehindRockItGoesHomeAfterLosingSightForTheSetTime) {
	World w = woken_world(0, 8);
	steps(w, 480); // it follows into room 1
	const ActorState &g0 = actor(w, G);
	ASSERT_EQ(w.room_at(g0.pos.x, g0.pos.z), 1);
	ASSERT_EQ(g0.wake, WAKE_AWAKE);
	place(w, P, -16, 36);
	const LeashDef &leash = w.data().rules.leash;
	const uint64_t hidden = w.tick();
	uint64_t leashed = 0;
	Real away = 0;
	while (w.tick() < hidden + leash.lost_sight_frames + 60 && leashed == 0) {
		const std::vector<Event> ev = step1(w);
		if (const Event *e = first(ev, EV_LEASHED, G); e != nullptr) {
			EXPECT_EQ(e->detail, LEASH_LOST_SIGHT);
			EXPECT_EQ(e->value, 0);
			leashed = w.tick();
			away = dist_xz(actor(w, G), -16, 36);
		}
	}
	ASSERT_GT(leashed, 0u);
	EXPECT_GE(leashed, hidden + leash.lost_sight_frames);
	EXPECT_LT(leashed, hidden + leash.lost_sight_frames + leash.sight_every_ticks);
	EXPECT_LT(away, leash.sight_m); // the rock hid it, not the distance
	EXPECT_EQ(actor(w, G).wake, WAKE_HOME);
	EXPECT_EQ(actor(w, G).leash_target, -1);
}

// A low wall (#1278) stops bodies but not sight: the grunt waits at the pocket and keeps the player.
TEST(Leash, ALowWallDoesNotHideThePlayer) {
	World w = woken_world(0, 8);
	steps(w, 480);
	place(w, P, 16, 36);
	const std::vector<Event> ev = steps(w, 1200); // a path round to the pocket: 20 s, far past lost_sight_frames
	EXPECT_EQ(count(ev, EV_LEASHED, G), 0);
	EXPECT_EQ(actor(w, G).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, G).leash_target, P);
	EXPECT_LT(dist_xz(actor(w, G), 16, 36), Real(8)); // it came round to the pocket
}

// Seen all the way, it still gives up past radius_m from its spawn point.
TEST(Leash, PastTheRadiusCapItGoesHomeWhileItStillSeesThePlayer) {
	json rules = json::parse(authored_rules_text());
	rules["leash"]["radius_m"] = 22;
	World w = woken_world(0, 8, &rules);
	uint64_t leashed = 0;
	while (w.tick() < 900 && leashed == 0) {
		const std::vector<Event> ev = step1(w);
		if (const Event *e = first(ev, EV_LEASHED, G); e != nullptr) {
			EXPECT_EQ(e->detail, LEASH_RADIUS);
			leashed = w.tick();
		}
	}
	ASSERT_GT(leashed, 0u);
	EXPECT_GT(dist_xz(actor(w, G), 0, -20), Real(22));
	EXPECT_EQ(actor(w, G).wake, WAKE_HOME);
}

TEST(Leash, TheRulesRefuseABadSightNumberAndTheOldRoomRule) {
	World w;
	std::string err;
	json rules = json::parse(authored_rules_text());
	ASSERT_TRUE(w.load_rules(rules.dump(), err)) << err;
	EXPECT_EQ(w.data().rules.leash.lost_sight_frames, 180);
	EXPECT_EQ(w.data().rules.leash.sight_m, 30);
	EXPECT_EQ(w.data().rules.leash.sight_every_ticks, 6);
	for (const char *key : {"lost_sight_frames", "sight_m", "sight_every_ticks"}) {
		json bad = rules;
		bad["leash"][key] = 0;
		EXPECT_FALSE(w.load_rules(bad.dump(), err)) << key;
		bad["leash"].erase(key);
		EXPECT_FALSE(w.load_rules(bad.dump(), err)) << key;
	}
	json old = rules;
	old["leash"]["out_of_room_frames"] = 180;
	EXPECT_FALSE(w.load_rules(old.dump(), err));
}
