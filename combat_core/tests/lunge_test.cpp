// Lunges stop at weapon range (#1585, a kind's lunge_stop; the player's since Hiran's sign-off, 2026-11-20): while
// the player runs an attack, its forward step stops once a body it can hit, in front within half_angle_deg, is
// reach_share of the move's reach away along its facing. It never steps back; a body to the side or further away,
// or one lying that the player steps over, leaves the step as it was.
#include "test_util.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

constexpr Real kShare = Real(0.7);
constexpr Real kEps = Real(1e-3);

void lunge_off(json &a) {
	a["kinds"]["player"].erase("lunge_stop");
}

// Light 1's reach (its arc's outer radius) times the share: the nearest the player comes to a body ahead.
Real stop_at(const World &w) {
	return move_def(w, "light_1").hitboxes[0].radius * kShare;
}

// The player at the origin facing -Z, the dummy at (x, z); Light 1 pressed and played to its first hit frame.
// Returns how far the player went along -Z.
Real light_1_travel(World &w, Real x, Real z) {
	place(w, P, 0, 0, 0, -1);
	place(w, D, x, z, 0, 1);
	const int m = move_id(w, "light_1");
	const int hit = move_def(w, "light_1").hitboxes[0].frames.first;
	press(w, P, CMD_LIGHT);
	for (int t = 0; t < 120; ++t) {
		step1(w);
		const ActorState &p = actor(w, P);
		if (p.move == m && p.move_frame >= hit) {
			break;
		}
	}
	return -actor(w, P).pos.z;
}

} // namespace

TEST(LungeStop, ThePlayersAndOffWhenRemoved) {
	World on = make_world();
	const LungeStopDef &ls = kind_of(on, P).lunge_stop;
	EXPECT_TRUE(ls.enabled);
	EXPECT_NEAR(ls.reach_share, kShare, kEps);
	EXPECT_NEAR(ls.cos_half, std::cos(kPi / 4), Real(1e-4));
	World off = make_custom_world({}, lunge_off, {"player", "dummy"});
	EXPECT_FALSE(kind_of(off, P).lunge_stop.enabled);
}

TEST(LungeStop, BadValuesFailTheLoad) {
	for (const json &bad : {json{{"reach_share", 0}, {"half_angle_deg", 45}}, json{{"reach_share", 0.7}},
				 json{{"reach_share", 0.7}, {"half_angle_deg", 120}}, json{{"reach_share", 0.7}, {"half_angle_deg", 45}, {"far", 1}}}) {
		World w;
		std::string err;
		ASSERT_TRUE(load_real_poses(w, err)) << err;
		json actors = authored_actors();
		actors["kinds"]["player"]["lunge_stop"] = bad;
		EXPECT_FALSE(w.load_actors(actors.dump(), err)) << bad.dump();
		EXPECT_NE(err.find("lunge_stop"), std::string::npos) << err;
	}
}

TEST(LungeStop, TheLungeStopsAtReachShareOfTheReach) {
	World off = make_custom_world({}, lunge_off, {"player", "dummy"});
	const Real free = light_1_travel(off, 0, -1.9f);
	World on = make_world();
	const Real cut = light_1_travel(on, 0, -1.9f);
	EXPECT_GT(free, Real(1.9) - stop_at(on) + Real(0.2)) << "without the rule Light 1 goes past the stop";
	EXPECT_NEAR(cut, Real(1.9) - stop_at(on), kEps);
}

TEST(LungeStop, ABodyAlreadyInsideTheStopHoldsThePlayerWithoutPullingBack) {
	World on = make_world();
	EXPECT_NEAR(light_1_travel(on, 0, -1.0f), 0, kEps);
}

TEST(LungeStop, ABodyToTheSideOrFarAwayLeavesTheStep) {
	World off = make_custom_world({}, lunge_off, {"player", "dummy"});
	const Real free = light_1_travel(off, 0, -10);
	World side = make_world();
	EXPECT_NEAR(light_1_travel(side, 1.6f, -1.0f), free, kEps) << "58 degrees off the facing";
	World far = make_world();
	EXPECT_NEAR(light_1_travel(far, 0, -10), free, kEps);
}

TEST(LungeStop, ALyingBodyIsSteppedOver) {
	World off = make_custom_world({}, lunge_off, {"player", "dummy"});
	const Real free = light_1_travel(off, 0, -10);
	World w = make_world();
	place(w, D, 0, 10, 0, 1);
	force(w, D, "knockdown");
	for (int t = 0; t < 120 && actor(w, D).react_phase != RP_DOWN; ++t) {
		step1(w);
	}
	ASSERT_EQ(actor(w, D).react_phase, RP_DOWN);
	State s = w.snapshot();
	s.actors[D].react_len = move_def(w, "light_1").total() + 30;
	w.restore(s);
	const Vec3 lying = actor(w, D).pos;
	EXPECT_NEAR(light_1_travel(w, lying.x, -Real(1.2)), free, kEps) << "#486: the player steps over it";
}
