// The aim yaw (#1067): a second yaw in the move input, apart from the camera yaw. Movement, facing from the movement
// keys and melee keep the camera yaw (in_yaw); projectiles, ground-aimed hazards and facing "aim" moves take the aim
// yaw (in_aim_yaw) with the pitch. An input that gives none aims along its camera yaw, as before.
// The real data at tempo 1 with a brainless grunt (it stands where it is put).
#include "repo_dir.h"
#include "test_util.h"

#include <cmath>
#include <cstring>

namespace {

using namespace combat;
using namespace combat::test;

const Real kAim = Real(20.0 * 3.14159265358979323846 / 180.0);

World caster_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["grunt"].erase("brain");
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	for (const char *k : {"wizard", "grunt"}) { // the spells are the wizard's (#2062)
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	place(w, D, 0, -30); // far out of the way
	w.drain_events();
	return w;
}

// Walks forward (camera-relative) with camera yaw 0 and aim yaw `aim` for the next tick.
void walk(World &w, Real aim) {
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, -1, 0, 0, aim, true));
}

} // namespace

TEST(AimYaw, AnInputWithoutOneAimsAlongTheCameraYaw) {
	World w = caster_world();
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, 0, Real(0.7), 0));
	step1(w);
	EXPECT_FLOAT_EQ(actor(w, P).in_aim_yaw, Real(0.7));
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, 0, Real(0.7), 0, Real(-0.2), true));
	step1(w);
	EXPECT_FLOAT_EQ(actor(w, P).in_yaw, Real(0.7));
	EXPECT_FLOAT_EQ(actor(w, P).in_aim_yaw, Real(-0.2));
	step1(w);
	EXPECT_FLOAT_EQ(actor(w, P).in_aim_yaw, Real(-0.2)) << "it persists until the next input";
	EXPECT_FLOAT_EQ(caster_world().state().actors[P].in_aim_yaw, caster_world().state().actors[P].in_yaw)
			<< "a spawn aims along its yaw";
}

TEST(AimYaw, TheCasterWalksAlongTheCameraYawWhileItsBoltFliesAlongTheAimYaw) {
	World w = caster_world();
	const Vec3 from = actor(w, P).pos;
	for (int i = 0; i < 40; ++i) {
		walk(w, kAim);
		step1(w);
	}
	const ActorState &s = actor(w, P);
	EXPECT_NEAR(s.pos.x, from.x, 1e-5f) << "walked straight along yaw 0 (-Z)";
	EXPECT_LT(s.pos.z, from.z - 1.0f);
	EXPECT_NEAR(s.face_x, 0.0f, 1e-5f) << "the movement keys turn it along the camera yaw";
	walk(w, kAim);
	press(w, P, CMD_SPELL_1);
	std::vector<Event> all;
	for (int i = 0; i < 90 && first(all, EV_PROJECTILE, P) == nullptr; ++i) {
		walk(w, kAim);
		std::vector<Event> e = step1(w);
		all.insert(all.end(), e.begin(), e.end());
	}
	const Event *sp = first(all, EV_PROJECTILE, P);
	ASSERT_NE(sp, nullptr) << "the bolt never spawned";
	const ProjectileState &pr = w.state().projectiles[sp->value];
	const Real flat = std::sqrt(pr.vel.x * pr.vel.x + pr.vel.z * pr.vel.z);
	ASSERT_GT(flat, 0.0f);
	EXPECT_NEAR(pr.vel.x / flat, -std::sin(kAim), 1e-4f) << "the bolt flies along the aim yaw";
	EXPECT_NEAR(pr.vel.z / flat, -std::cos(kAim), 1e-4f);
	EXPECT_NEAR(actor(w, P).face_x, -std::sin(kAim), 1e-4f) << "a facing \"aim\" spell turns to the aim yaw";
	EXPECT_FLOAT_EQ(actor(w, P).in_yaw, 0.0f) << "the movement frame never turned";
}

TEST(AimYaw, ThePillarLandsAlongTheAimYaw) {
	World w = caster_world();
	const Vec3 at = actor(w, P).pos;
	ASSERT_TRUE(w.set_move_input(P, w.tick() + 1, 0, 0, 0, Real(-0.3), Real(0.5), true));
	press(w, P, CMD_SPELL_2);
	const std::vector<Event> ev = steps(w, move_def(w, "flame_pillar").hazards[0].frame + 1);
	const Event *spawn = first(ev, EV_HAZARD, P);
	ASSERT_NE(spawn, nullptr) << "the pillar never landed";
	const Real dx = spawn->x - at.x;
	const Real dz = spawn->z - at.z;
	const Real r = std::sqrt(dx * dx + dz * dz);
	ASSERT_GT(r, 0.5f);
	EXPECT_NEAR(dx / r, -std::sin(Real(0.5)), 1e-3f);
	EXPECT_NEAR(dz / r, -std::cos(Real(0.5)), 1e-3f);
}

// No aim yaw given = today's positions, facing and projectile paths: the same run with the aim yaw given equal to
// the camera yaw on every input leaves byte-identical state.
TEST(AimYaw, NoAimYawGivenIsTheSameRunAsAnAimYawEqualToTheCameraYaw) {
	World a = caster_world();
	World b = caster_world();
	place(a, D, 0, -6);
	place(b, D, 0, -6);
	const int cmds[] = {CMD_SPELL_1, CMD_LIGHT, CMD_SPELL_2, CMD_DODGE_LEFT, CMD_SPELL_1};
	for (int t = 1; t <= 400; ++t) {
		const Real yaw = Real(0.3) * std::sin(Real(t) * Real(0.05));
		const Real mx = (t / 40) % 2 == 0 ? Real(0) : Real(0.7);
		ASSERT_TRUE(a.set_move_input(P, a.tick() + 1, mx, -1, yaw, Real(-0.1)));
		ASSERT_TRUE(b.set_move_input(P, b.tick() + 1, mx, -1, yaw, Real(-0.1), yaw, true));
		if (t % 70 == 0) {
			press(a, P, cmds[(t / 70) % 5]);
			press(b, P, cmds[(t / 70) % 5]);
		}
		step1(a);
		step1(b);
	}
	EXPECT_EQ(std::memcmp(&a.state(), &b.state(), sizeof(State)), 0);
	EXPECT_EQ(a.checksum(), b.checksum());
}
