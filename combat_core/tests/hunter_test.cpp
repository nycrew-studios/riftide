// The hunter Irregular (#200, poses/dungeon/irregulars.json): the dungeon
// director adds an elite grunt with no_leash to the pack of the room after the
// start. It wakes with that room, keeps the player who woke it as its target
// wherever they go, walks at them through the passages (#194) with the plain
// brain (#212), attacks when it gets there, and never leashes; the room's
// plain grunt, woken with it, gives up as usual. No new sim behaviour: this
// shows the pieces #191, #194, #212 and #214 already give it are enough.
#include "test_util.h"

#include "combat/data.h"

#include <algorithm>
#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr int H = 1; // the hunter (grunt_elite, no_leash)
constexpr int G = 2; // the room's plain grunt, in the hunter's group

// Four rooms in a column, x -24 .. 24, inside one rock outline, 48 m each
// (the room kit's cell since 2026-11-10): room 0 (start) z -120 .. -72, room 1
// (fight) z -72 .. -24, room 2 (tunnel) z -24 .. 24, room 3 (fight)
// z 24 .. 72. The rock between rooms 0 and 1 leaves a passage in the middle
// (x -6 .. 6), between 1 and 2 one at the east end (x 12 .. 24), between 2 and
// 3 one at the west end (x -24 .. -12), so no straight line joins rooms 1 and
// 3. The player starts in room 0; room 1's pack, group 0, is the hunter at
// (12, -48) and a grunt at (-12, -48).
json hunter_level() {
	auto pt = [](Real x, Real z) { return json::array({x, z}); };
	auto rock = [](const json &a, const json &b) { return json{{"points", json::array({a, b})}, {"radius", 0.3}}; };
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "start"}, {"min", {-24, -120}}, {"max", {24, -72}}},
							  json{{"id", 1}, {"role", "fight"}, {"min", {-24, -72}}, {"max", {24, -24}}},
							  json{{"id", 2}, {"role", "tunnel"}, {"min", {-24, -24}}, {"max", {24, 24}}},
							  json{{"id", 3}, {"role", "fight"}, {"min", {-24, 24}}, {"max", {24, 72}}},
					  })},
			{"walls", json::array({
							  json{{"points", json::array({pt(-24, -120), pt(24, -120), pt(24, 72), pt(-24, 72)})}, {"closed", true}, {"radius", 0.3}},
							  rock(pt(-24, -72), pt(-6, -72)),
							  rock(pt(6, -72), pt(24, -72)),
							  rock(pt(-24, -24), pt(12, -24)),
							  rock(pt(-12, 24), pt(24, 24)),
					  })},
			{"player_start", {{"x", 0}, {"z", -96}, {"yaw_deg", 0}}},
			{"spawns", json::array({
							   json{{"kind", "grunt_elite"}, {"x", 12}, {"z", -48}, {"yaw_deg", 180}, {"room", 1}, {"group", 0}, {"no_leash", true}},
							   json{{"kind", "grunt"}, {"x", -12}, {"z", -48}, {"yaw_deg", 180}, {"room", 1}, {"group", 0}},
					   })},
	};
}

// The real data and rules on hunter_level: the player (actor 0), the hunter (1), the grunt (2).
World hunter_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(hunter_level().dump(), err)) << err;
	EXPECT_TRUE(w.load_rules(authored_rules_text(), err)) << err;
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	EXPECT_EQ(w.spawn_level(), 2) << w.last_error();
	return w;
}

Real seg(Real ax, Real az, Real bx, Real bz) {
	return std::sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
}

} // namespace

TEST(Hunter, WokenInTheRoomAfterTheStartItFollowsThroughTwoPassagesAttacksInTheThirdRoomAndNeverLeashes) {
	World w = hunter_world();
	ASSERT_EQ(actor(w, H).kind, w.data().find_kind("grunt_elite"));
	ASSERT_NE(actor(w, H).level_flags & LEVEL_NO_LEASH, 0);
	ASSERT_EQ(actor(w, G).level_flags & LEVEL_NO_LEASH, 0);
	const LeashDef &leash = w.data().rules.leash;

	// Asleep while the player stands in the start room; one pack_woke wakes both when it steps into room 1.
	EXPECT_EQ(count(steps(w, 30), EV_PACK_WOKE), 0);
	EXPECT_EQ(actor(w, H).wake, WAKE_ASLEEP);
	place(w, P, 0, -64);
	ASSERT_EQ(w.room_at(0, -64), 1);
	const std::vector<Event> woke = step1(w);
	ASSERT_EQ(count(woke, EV_PACK_WOKE), 1);
	EXPECT_EQ(actor(w, H).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, G).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, H).leash_target, P);

	// The player is now in room 3, two passages from room 1 and 96 m from the hunter's spawn point.
	place(w, P, 12, 48);
	ASSERT_EQ(w.room_at(12, 48), 3);
	// Through the east passage, the west one, to the player (the corners: the rock's end, its 0.3 m and the
	// elite's 0.455 m pushbox), at its run speed, plus 50 % and two seconds to turn and attack.
	const Real corner = Real(12) + Real(0.3) + kind_of(w, H).push_radius;
	const Real route = seg(12, -48, corner, -24) + seg(corner, -24, -corner, 24) + seg(-corner, 24, 12, 48);
	const uint64_t bound = static_cast<uint64_t>(std::ceil(route / kind_of(w, H).run_speed * Real(60) * Real(1.5))) + 120;
	uint64_t in_2 = 0;
	uint64_t in_3 = 0;
	uint64_t attacked = 0;
	int grunt_leashed = 0;
	Real farthest = 0;
	const uint64_t start = w.tick();
	while (w.tick() - start < bound && attacked == 0) {
		const std::vector<Event> ev = step1(w);
		EXPECT_EQ(count(ev, EV_LEASHED, H), 0) << "tick " << w.tick();
		grunt_leashed += count(ev, EV_LEASHED, G);
		const ActorState &h = actor(w, H);
		farthest = std::max(farthest, dist_xz(h, 12, -48));
		const int room = w.room_at(h.pos.x, h.pos.z);
		if (room == 2 && in_2 == 0) {
			in_2 = w.tick();
			EXPECT_GT(h.pos.x, 12); // through the east passage
		}
		if (room == 3 && in_3 == 0) {
			in_3 = w.tick();
			EXPECT_LT(h.pos.x, -12); // through the west passage
		}
		if (room == 3 && count(ev, EV_MOVE_START, H) > 0) {
			attacked = w.tick();
		}
	}
	ASSERT_GT(in_2, 0u) << "the hunter is at (" << actor(w, H).pos.x << ", " << actor(w, H).pos.z << ")";
	ASSERT_GT(in_3, in_2);
	ASSERT_GT(attacked, in_3) << "the hunter is at (" << actor(w, H).pos.x << ", " << actor(w, H).pos.z << ")";
	EXPECT_LE(attacked - start, bound);
	// Both leash rules would have sent a plain monster home long before: the player out of its sight for
	// lost_sight_frames, and the hunter past radius_m from its spawn point. The grunt woken with it did go.
	EXPECT_GT(attacked - start, static_cast<uint64_t>(leash.lost_sight_frames));
	EXPECT_GT(farthest, leash.radius_m);
	EXPECT_EQ(grunt_leashed, 1);
	EXPECT_EQ(actor(w, H).wake, WAKE_AWAKE);
	EXPECT_EQ(actor(w, H).leash_target, P);
	EXPECT_EQ(actor(w, H).brain_target, P);

	// Two more seconds in room 3: still on the player, still no leash.
	const std::vector<Event> after = steps(w, 120);
	EXPECT_EQ(count(after, EV_LEASHED, H), 0);
	EXPECT_EQ(actor(w, H).wake, WAKE_AWAKE);
	EXPECT_EQ(w.room_at(actor(w, H).pos.x, actor(w, H).pos.z), 3);
}
