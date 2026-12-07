// Attack facing (Pablo 2026-11-30, after #2062, #1585 and #460): every attack of the sword
// player, the light chain and the skills (Q, E, R), turns to the aim yaw on its first frame
// and holds it, whatever the keys hold (facing "aim", aim_frames [1, 1]); none steers. The
// game sends the camera's yaw as the aim, or the character's with Settings > Camera > Attack
// direction on Character (CameraAim.character_yaw); the sim sees only the yaw.
// Walking and dodges go the keys' way, the camera alone never turns an idle
// character, and the grunts' moves face their input and steer. No attack
// turns or steps toward an enemy (#390). The grunt's brain is taken out of the
// data so it stands where it is placed and takes the test's input.
#include "script_checks.h"
#include "test_util.h"

#include "combat/data.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

Real rad(Real deg) {
	return deg * kPi / Real(180);
}

World still_grunt_world(const std::vector<std::string> &kinds) {
	return make_custom_world({}, [](json &a) { a["kinds"]["grunt"].erase("brain"); }, kinds);
}

// A point `dist` metres from the origin, `deg` degrees right of -Z.
void at_angle(World &w, int a, Real dist, Real deg) {
	place(w, a, dist * det_sin(rad(deg)), -dist * det_cos(rad(deg)), 0, 1);
}

// The camera yaw whose forward points from the origin at `deg` degrees right of
// -Z (yaw 0 looks down -Z; forward is (-sin yaw, -cos yaw)).
Real yaw_toward(Real deg) {
	return -rad(deg);
}

void expect_facing(const World &w, int a, Real fx, Real fz, const char *what) {
	EXPECT_NEAR(actor(w, a).face_x, fx, 1e-5f) << what;
	EXPECT_NEAR(actor(w, a).face_z, fz, 1e-5f) << what;
}

// The sword player's light chain and skills (#2062's allowlist, sword_allowlist_test.cpp).
bool sword_attack(const std::string &name) {
	return name == "light_1" || name == "light_2" || name == "light_3" || name == "gap_closer" ||
			name == "guard_break" || name == "spinning_attack";
}

// The old sword moves no command reaches since the clean slate (#2062): their files stay until they are deleted,
// with the facing they had.
bool parked_sword(const std::string &name) {
	return name.rfind("light_", 0) == 0 || name.rfind("zzy_sw_", 0) == 0 || name.rfind("zzz_sw_", 0) == 0 ||
			name == "heavy" || name == "finisher" || name == "launcher" || name == "recovery_slash" ||
			name == "backstep_slash";
}

// Every attack command a standing sword player can start (the right mouse is the block, not an attack; S + left mouse
// is the light chain).
const int kAttackCommands[] = {CMD_LIGHT, CMD_BACKSTEP_SLASH, CMD_SKILL_Q, CMD_SKILL_E, CMD_SKILL_R};

} // namespace

// The aim block (#293's cone and step-in) is gone: actors.json may not carry one.
TEST(Aim, TheAimBlockIsGone) {
	const json base = authored_actors();
	ASSERT_FALSE(base["kinds"]["player"].contains("aim"));
	auto loads = [&](const std::function<void(json &)> &patch) {
		json a = base;
		patch(a["kinds"]["player"]);
		GameData d;
		std::string err;
		return load_actors_json(d, a.dump(), err);
	};
	EXPECT_TRUE(loads([](json &) {}));
	EXPECT_FALSE(loads([](json &k) {
		k["aim"] = json::parse(R"({"range_m": 3.0, "half_angle_deg": 60, "step_max_m": 0.5, "stop_gap_m": 0.7})");
	})) << "an aim block is an unknown key now";
}

// The sword player's attacks face the aim on their first frame, unsteered (Pablo 2026-11-30); the air string faces
// the keys,
// unsteered; the dodge keeps the command's
// direction; the block keeps the facing (#492); jumps face the input, unsteered; spells, the wizard's aimed
// casts/shots (#594, #816, #879), the archer's shots, the Assassin's moves (#1759) and the Spear Warrior's attacks
// (#1767) face the camera's yaw, unsteered. The monsters' attacks
// face their input and steer.
TEST(Aim, TheSwordAttacksFaceTheKeysAndTheOtherClassesTheCamera) {
	const World w = make_world({"player"});
	for (const MoveDef &m : w.data().moves) {
		SCOPED_TRACE(m.name);
		const bool wizard_aimed = m.name.rfind("staff_", 0) == 0 || m.name.rfind("wz_", 0) == 0 ||
				m.name.rfind("z_staff_", 0) == 0 || m.name.rfind("zzz_wz_", 0) == 0;
		const bool archer_aimed = m.name.rfind("zz_bow_", 0) == 0 || m.name.rfind("zzz_ar_", 0) == 0;
		const bool assassin_aimed = m.name.rfind("zzzz_as_", 0) == 0;
		const bool spear_aimed = m.name.rfind("zzzz_sp_", 0) == 0 && m.name != "zzzz_sp_guard";
		if (m.name == "ember_bolt" || m.name == "flame_pillar" || m.name == "searing_channel" || wizard_aimed ||
				archer_aimed || assassin_aimed || spear_aimed) {
			EXPECT_EQ(m.facing, Facing::Aim);
			EXPECT_FALSE(m.steer.enabled);
		} else if (m.name == "dodge" || m.name == "roll") { // v1's roll goes the command's way, as the dodge
			EXPECT_EQ(m.facing, Facing::Command);
		} else if (m.name == "drink_tonic" || m.name == "bell_roar") {
			// v1 (merged with dev): the tonic and the Bellwarden's roar face the keys and never steer (no swing).
			EXPECT_EQ(m.facing, Facing::Input);
			EXPECT_FALSE(m.steer.enabled);
		} else if (m.name == "block") { // the Rig v2 sandbox's guard turns to the camera while it strafes (#2039)
			EXPECT_EQ(m.facing, Facing::Aim);
			EXPECT_FALSE(m.steer.enabled);
		} else if (m.name == "zzzz_sp_guard" || m.name == "zzzzz_as_guard") { // #1767, the dagger guard
			EXPECT_EQ(m.facing, Facing::Command) << "no direction: the facing holds (#492)";
			EXPECT_FALSE(m.steer.enabled);
		} else if (sword_attack(m.name)) {
			EXPECT_EQ(m.facing, Facing::Aim);
			EXPECT_FALSE(m.steer.enabled);
		} else if (parked_sword(m.name)) {
			continue;
		} else {
			EXPECT_EQ(m.facing, Facing::Input);
			const bool unsteered = m.name == "air_slash" || m.name == "air_slash_2" || m.name == "air_slash_3" ||
					m.name == "air_slash_4" || m.name == "air_plunge";
			EXPECT_EQ(m.steer.enabled, m.kind != MoveKind::Jump && !unsteered);
		}
	}
}

// The loader refuses a facing it does not know, such as the "camera" facing
// removed in #460 (the camera never turns the character).
TEST(Aim, AnUnknownFacingIsRefused) {
	json m = json::parse(read_text(poses_path("moves/light_1.json")));
	GameData d;
	std::string err;
	EXPECT_TRUE(load_moves_json(d, m.dump(), err)) << err;
	m["facing"] = "camera";
	m["steer"] = nullptr;
	EXPECT_FALSE(load_moves_json(d, m.dump(), err));
	EXPECT_NE(err.find("facing must be"), std::string::npos) << err;
}

// Every attack (the light chain and Q, E, R) turns the body to the camera on its first frame, whatever the keys hold,
// and holds that facing while the camera keeps turning (aim_frames [1, 1]; Pablo 2026-11-30).
TEST(Aim, AnAttackTurnsTheBodyToTheCamera) {
	for (int cmd : kAttackCommands) {
		SCOPED_TRACE(testing::Message() << "command " << cmd);
		World w = make_world({"player"});
		place(w, P, 0, 0);                    // facing -Z
		hold(w, P, -1, 0, yaw_toward(90.0f)); // A held, the camera down +X
		press(w, P, cmd);
		step1(w);
		ASSERT_GE(actor(w, P).move, 0);
		EXPECT_TRUE(sword_attack(w.data().moves[actor(w, P).move].name));
		expect_facing(w, P, 1, 0, "frame 1 faces the camera, not A or the old facing");
		const MoveDef &md = w.data().moves[actor(w, P).move];
		for (int f = 1; f < md.startup; ++f) {
			hold(w, P, 1, 0, yaw_toward(90.0f + Real(6 * f)));
			step1(w);
		}
		expect_facing(w, P, 1, 0, "the facing holds through the startup");
	}
}

// A key pressed after the attack started does not steer it: Light 1 has no steer
// frames, and its facing stays on frame 1's.
TEST(Aim, AKeyHeldAfterTheFirstFrameDoesNotSteerTheAttack) {
	World w = make_world({"player"});
	place(w, P, 0, 0); // facing -Z
	hold(w, P, 0, 0, 0);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	expect_facing(w, P, 0, -1, "no key on frame 1");
	EXPECT_FALSE(move_def(w, "light_1").steer.enabled);
	const int startup = move_def(w, "light_1").startup;
	for (int f = 1; f < startup; ++f) {
		hold(w, P, 1, 0, 0); // D with the camera down -Z: +X
		step1(w);
	}
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	expect_facing(w, P, 0, -1, "D through the startup does not turn it");
}

// Case 3: a dodge goes the key's way, camera-relative, whatever the facing.
TEST(Aim, ADodgeGoesTheKeysWay) {
	World w = make_world({"player"});
	place(w, P, 0, 0); // facing -Z
	hold(w, P, -1, 0, 0);
	press(w, P, CMD_DODGE_LEFT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
	expect_facing(w, P, -1, 0, "A with the camera down -Z");

	World v = make_world({"player"});
	place(v, P, 0, 0, 0, 1); // facing +Z
	hold(v, P, -1, 0, yaw_toward(90.0f)); // the camera down +X: A is -Z
	press(v, P, CMD_DODGE_LEFT);
	step1(v);
	expect_facing(v, P, 0, -1, "A with the camera down +X");
}

// Case 4: a grunt's attack is unchanged: with no key held it keeps its facing
// whatever its camera yaw says, and a key held from its frame 2 steers it at
// grunt_slash's 8 degrees a frame.
TEST(Aim, AGruntsAttackStillFacesItsInputAndSteers) {
	const MoveDef slash = move_def(make_world({"player", "grunt"}), "grunt_slash");
	ASSERT_TRUE(slash.steer.enabled);
	World w = still_grunt_world({"player", "grunt"});
	place(w, P, 0, 8);
	place(w, D, 0, 0, 0, 1); // the grunt faces +Z
	hold(w, D, 0, 0, yaw_toward(90.0f));
	press(w, D, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, D).move, move_id(w, "grunt_slash"));
	expect_facing(w, D, 0, 1, "no key: the grunt keeps its facing, not its camera's");
	hold(w, D, 1, 0, 0); // D: +X
	step1(w);
	const Real a = rad(slash.steer.max_deg_per_frame);
	EXPECT_NEAR(actor(w, D).face_x, det_sin(a), 1e-5f) << "one steer step toward +X";
	EXPECT_NEAR(actor(w, D).face_z, det_cos(a), 1e-5f) << "one steer step toward +X";

	World v = still_grunt_world({"player", "grunt"});
	place(v, P, 0, 8);
	place(v, D, 0, 0, 0, 1);
	hold(v, D, 1, 0, yaw_toward(90.0f)); // D with the camera down +X: +Z
	press(v, D, CMD_LIGHT);
	step1(v);
	expect_facing(v, D, 0, 1, "a held key turns the grunt's move, camera-relative");
}

// A chain link takes the camera when it starts: the camera turns to +X during Light 1, which keeps its direction
// (-Z), and Light 2 starts facing +X, whatever key is held.
TEST(Aim, AChainLinkFacesTheCameraWhenItStarts) {
	World w = make_world({"player"});
	place(w, P, 0, 0);
	hold(w, P, 0, 0, 0);
	press(w, P, CMD_LIGHT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_1"));
	hold(w, P, -1, 0, yaw_toward(90.0f)); // A held, the camera down +X
	press(w, P, CMD_LIGHT);
	for (int t = 0; t < 30 && actor(w, P).move == move_id(w, "light_1"); ++t) {
		expect_facing(w, P, 0, -1, "Light 1 keeps its direction");
		hold(w, P, -1, 0, yaw_toward(90.0f));
		step1(w);
	}
	ASSERT_EQ(actor(w, P).move, move_id(w, "light_2"));
	expect_facing(w, P, 1, 0, "Light 2 faces the camera");
	steps(w, move_def(w, "light_2").startup);
	expect_facing(w, P, 1, 0, "through Light 2's startup");
}

// A Shift skill that replaces a dodge (#100, shift_e_chord) faces as if it had started first:
// the camera (-Z), not the held key (A, -X) the dodge took.
TEST(Aim, AShiftSkillReplacingADodgeFacesTheCamera) {
	World w = make_custom_world({}, shift_e_chord, {"player"});
	place(w, P, 0, 0, 0, 1); // facing +Z
	hold(w, P, -1, 0, 0);    // A, the camera down -Z
	press(w, P, CMD_DODGE_LEFT);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "dodge"));
	expect_facing(w, P, -1, 0, "the dodge goes A");
	press(w, P, CMD_SKILL_SE);
	step1(w);
	ASSERT_EQ(actor(w, P).move, move_id(w, "spinning_attack"));
	expect_facing(w, P, 0, -1, "the skill faces the camera");
}

// A grunt 2 m away and 50 degrees right of the facing (outside the
// player's lunge_stop cone, 45), no key held: the attack neither turns nor steps
// toward it. Through its startup it faces and moves exactly as the same attack
// with no grunt there.
TEST(Aim, AnEnemyOffTheFacingDoesNotTurnOrPullTheAttack) {
	for (int cmd : {CMD_LIGHT, CMD_SKILL_Q, CMD_SKILL_E}) {
		SCOPED_TRACE(testing::Message() << "command " << cmd);
		auto run = [cmd](bool grunt, int &startup) {
			World w = still_grunt_world(grunt ? std::vector<std::string>{"player", "grunt"}
											  : std::vector<std::string>{"player"});
			place(w, P, 0, 0); // facing -Z
			if (grunt) {
				at_angle(w, D, 2.0f, 50.0f);
			}
			hold(w, P, 0, 0, 0); // the camera ahead, nothing held
			press(w, P, cmd);
			step1(w);
			EXPECT_GE(actor(w, P).move, 0);
			startup = actor(w, P).move >= 0 ? w.data().moves[actor(w, P).move].startup : 0;
			expect_facing(w, P, 0, -1, "frame 1 keeps the facing");
			steps(w, startup > 1 ? startup - 1 : 0);
			expect_facing(w, P, 0, -1, "the startup's end keeps the facing");
			return actor(w, P).pos;
		};
		int startup = 0;
		int startup_alone = 0;
		const Vec3 with = run(true, startup);
		const Vec3 alone = run(false, startup_alone);
		ASSERT_EQ(startup, startup_alone);
		EXPECT_NEAR(with.x, alone.x, 1e-6f) << "no step toward the grunt";
		EXPECT_NEAR(with.z, alone.z, 1e-6f) << "no step toward the grunt";
	}
}

// WASD walking turns the character, camera-relative: D with the camera down
// -Z faces +X; W with the camera turned 90 degrees left (looking down -X) faces -X.
TEST(Aim, WalkingFacesTheMovementKeysCameraRelative) {
	World w = make_world({"player"});
	place(w, P, 0, 0); // facing -Z
	hold(w, P, 1, 0, 0);
	step1(w);
	expect_facing(w, P, 1, 0, "D, camera yaw 0");

	World v = make_world({"player"});
	place(v, P, 0, 0);
	hold(v, P, 0, -1, rad(90));
	step1(v);
	expect_facing(v, P, -1, 0, "W, camera yaw 90");
}

// The camera alone never turns the character (#98): idle, a camera that turns
// all the way round leaves the facing where it was.
TEST(Aim, TheCameraAloneNeverTurnsTheCharacter) {
	World w = make_world({"player"});
	place(w, P, 0, 0, 0, -1);
	for (int f = 0; f < 60; ++f) {
		hold(w, P, 0, 0, rad(Real(f) * 6));
		step1(w);
	}
	expect_facing(w, P, 0, -1, "idle while the camera turns");
}

// skill_faces_camera.json: Q, E and R each turn the body to the camera's yaw on their first frame, whatever the keys
// hold (Pablo 2026-11-30).
SCRIPT_CHECK(SkillScript, EachSkillTurnsToTheCamera, "skill_faces_camera.json") {
	const World &w = r.w;
	auto expect_skill_facing = [&](uint64_t tick, const char *move, Real fx, Real fz) {
		r.run_to(tick);
		ASSERT_EQ(actor(w, P).move, move_id(w, move)) << "tick " << tick;
		EXPECT_EQ(actor(w, P).move_frame, 1) << move;
		EXPECT_NEAR(actor(w, P).face_x, fx, 1e-3f) << move;
		EXPECT_NEAR(actor(w, P).face_z, fz, 1e-3f) << move;
	};
	r.run_to(19);
	EXPECT_NEAR(actor(w, P).face_z, -1.0f, 1e-5f) << "the camera alone does not turn the body";
	expect_skill_facing(20, "gap_closer", -1, 0);
	expect_skill_facing(80, "guard_break", 0, -1);
	expect_skill_facing(140, "spinning_attack", 1, 0);
}
