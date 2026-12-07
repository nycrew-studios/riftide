// Aimed spells (#594; decided 2026-11-10: spells aim with the camera and crosshair, never at a target): the bolt is
// a projectile along the aim (in_yaw, in_pitch), the pillar lands where the aim meets the ground (hazards.cpp,
// ground_aim), "facing": "aim" turns the caster to the camera's yaw on frame 1 and on its aim_frames (world.cpp),
// so the channel's beam follows the camera, and who a spell hits comes from the sides table. Nothing homes.
// The real data at tempo 1 with a brainless grunt (it stands where it is put).
#include "repo_dir.h"
#include "test_util.h"

#include <cmath>

namespace {

using namespace combat;
using namespace combat::test;

constexpr int G = D;

// Sets an actor's aim for the next tick (no walking).
void aim(World &w, int a, Real yaw, Real pitch) {
	ASSERT_TRUE(w.set_move_input(a, w.tick() + 1, 0, 0, yaw, pitch));
}

// The player and a brainless grunt on `level` (the court when null).
World spell_world(const json &level = json()) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	json actors = authored_actors();
	actors["kinds"]["grunt"].erase("brain");
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	if (!level.is_null()) {
		EXPECT_TRUE(w.load_arena(level.dump(), err)) << err;
	}
	for (const char *k : {"wizard", "grunt"}) { // the spells are the wizard's (#2062)
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	w.drain_events();
	return w;
}

// A wall across z = -5 from x = -3 to 3, 0.3 m round, that blocks hits.
json wall_level() {
	return json{{"schema", 1}, {"gravity_mps2", 9.81},
			{"walls", json::array({json{{"points", {{-3, -5}, {3, -5}}}, {"closed", false}, {"radius", 0.3}, {"blocks_hits", true}}})},
			{"pillars", json::array()}};
}

const HazardDef &pillar(const World &w) {
	return move_def(w, "flame_pillar").hazards[0];
}

// Casts the pillar aimed at (yaw, pitch) and returns its hazard event (the spawn).
Event cast_pillar(World &w, Real yaw, Real pitch) {
	aim(w, P, yaw, pitch);
	press(w, P, CMD_SPELL_2);
	const std::vector<Event> ev = steps(w, pillar(w).frame + 1);
	const Event *spawn = first(ev, EV_HAZARD, P);
	EXPECT_NE(spawn, nullptr) << "the pillar never landed";
	return spawn != nullptr ? *spawn : Event{};
}

json move_file(const char *name) {
	return json::parse(read_text(poses_path(std::string("moves/") + name + ".json")));
}

} // namespace

TEST(AimedSpells, TheSpellsFaceTheAimAndTheReleaseIsAnAimFrame) {
	World w = make_real_world(); // the game's tempo: the aim frames scale as the release does
	for (const char *name : {"ember_bolt", "flame_pillar", "searing_channel"}) {
		EXPECT_EQ(move_def(w, name).facing, Facing::Aim) << name;
		EXPECT_FALSE(move_def(w, name).steer.enabled) << name;
	}
	const MoveDef &bolt = move_def(w, "ember_bolt");
	ASSERT_EQ(bolt.projectiles.size(), 1u);
	EXPECT_TRUE(bolt.hazards.empty()) << "the bolt is a projectile, not a hazard";
	EXPECT_TRUE(bolt.aim_frames.contains(bolt.projectiles[0].frame));
	const MoveDef &pil = move_def(w, "flame_pillar");
	ASSERT_EQ(pil.hazards.size(), 1u);
	EXPECT_TRUE(pil.hazards[0].aim_ground);
	EXPECT_TRUE(pil.aim_frames.contains(pil.hazards[0].frame));
	const MoveDef &channel = move_def(w, "searing_channel");
	EXPECT_EQ(channel.aim_frames.first, channel.first_active());
	EXPECT_EQ(channel.aim_frames.last, channel.last_active());
}

TEST(AimedSpells, TheLoaderRefusesAimFieldsWhereTheyDoNotBelong) {
	World w;
	std::string err;
	json m = move_file("ember_bolt");
	m["steer"] = json{{"frames", {1, 4}}, {"max_deg_per_frame", 8}};
	EXPECT_FALSE(w.load_moves(m.dump(), err)) << "an aimed move does not steer";
	m = move_file("grunt_slash");
	m["aim_frames"] = {2, 2};
	EXPECT_FALSE(w.load_moves(m.dump(), err)) << "aim_frames without \"facing\": \"aim\"";
	m = move_file("ember_bolt");
	m["aim_frames"] = {30, 60};
	EXPECT_FALSE(w.load_moves(m.dump(), err)) << "aim_frames past the move";
	m = move_file("flame_pillar");
	m["hazards"][0].erase("aim_max_m");
	EXPECT_FALSE(w.load_moves(m.dump(), err)) << "a ground aim with no range";
	m = move_file("flame_pillar");
	m["hazards"][0]["aim"] = "target";
	EXPECT_FALSE(w.load_moves(m.dump(), err)) << "nothing aims at a target";
	m = move_file("flame_pillar");
	m["hazards"][0].erase("aim");
	EXPECT_FALSE(w.load_moves(m.dump(), err)) << "aim_max_m without \"aim\": \"ground\"";
	EXPECT_TRUE(w.load_moves(move_file("flame_pillar").dump(), err)) << err;
}

TEST(AimedSpells, TheCasterTurnsToTheAimOnTheFirstFrameAndOnTheRelease) {
	World w = spell_world();
	place(w, P, 0, 0, 1, 0); // facing +X
	place(w, G, 20, 20, 0, 1);
	aim(w, P, 0, 0); // the camera looks along -Z
	press(w, P, CMD_SPELL_1);
	step1(w);
	EXPECT_NEAR(actor(w, P).face_x, 0, 1e-5f);
	EXPECT_NEAR(actor(w, P).face_z, -1, 1e-5f) << "frame 1 faces the aim";
	const int release = move_def(w, "ember_bolt").projectiles[0].frame;
	aim(w, P, kPi * Real(0.5), 0); // the camera turns to -X during the gather
	steps(w, release - 2);
	ASSERT_EQ(actor(w, P).move_frame, release - 1);
	EXPECT_NEAR(actor(w, P).face_z, -1, 1e-5f) << "the gather holds the first frame's facing";
	const std::vector<Event> ev = step1(w);
	EXPECT_NEAR(actor(w, P).face_x, -1, 1e-5f) << "the release turns to the aim";
	EXPECT_NEAR(actor(w, P).face_z, 0, 1e-5f);
	ASSERT_EQ(count(ev, EV_PROJECTILE, P), 1);
	const ProjectileState &pr = w.state().projectiles[first(ev, EV_PROJECTILE, P)->value];
	EXPECT_LT(pr.vel.x, 0);
	EXPECT_NEAR(pr.vel.z, 0, 1e-3f) << "it flies along the aim on the release frame";
}

TEST(AimedSpells, TheBoltHitsAMonsterOnTheAim) {
	World w = spell_world();
	face_off(w, 6.0f);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	const std::vector<Event> ev = steps(w, 60);
	ASSERT_EQ(count(ev, EV_PROJECTILE, P), 1);
	EXPECT_EQ(count(ev, EV_HAZARD), 0) << "the bolt is a projectile";
	ASSERT_EQ(count(ev, EV_HIT, P), 1);
	const Event hit = *first(ev, EV_HIT, P);
	EXPECT_EQ(hit.other, G);
	EXPECT_EQ(hit.move, move_id(w, "ember_bolt"));
	EXPECT_GE(hit.projectile, 0);
	EXPECT_EQ(hit.reaction, reaction_id(w, "heavy_flinch"));
	EXPECT_EQ(hit.value, move_def(w, "ember_bolt").projectiles[0].damage);
	EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp - hit.value);
	EXPECT_EQ(first(ev, EV_PROJECTILE_END, P)->detail, PROJ_END_ACTOR);
}

TEST(AimedSpells, TheBoltMissesAMonsterThirtyDegreesOffTheAim) {
	World w = spell_world();
	place(w, P, 0, 0, 0, -1);
	const Real off = kPi / Real(6);
	place(w, G, Real(6) * std::sin(off), Real(-6) * std::cos(off), 0, 1); // 6 m away, 30 degrees right of the aim
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	const std::vector<Event> ev = steps(w, 90);
	ASSERT_EQ(count(ev, EV_PROJECTILE, P), 1);
	ASSERT_EQ(count(ev, EV_PROJECTILE_END, P), 1);
	EXPECT_NE(first(ev, EV_PROJECTILE_END, P)->detail, PROJ_END_ACTOR);
	EXPECT_EQ(count(ev, EV_HIT), 0) << "nothing homes: the bolt flies past";
	EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp);
}

TEST(AimedSpells, ThePillarLandsWhereTheAimMeetsTheGround) {
	World w = spell_world();
	place(w, P, 0, 0, 0, -1);
	place(w, G, 20, 20, 0, 1);
	const Real pitch = Real(-0.3);
	const Event spawn = cast_pillar(w, 0, pitch);
	const Real want = pillar(w).from_height_m * kind_of(w, P).scale / std::tan(-pitch); // about 3.9 m on flat ground
	EXPECT_NEAR(spawn.x, 0, 0.01f);
	EXPECT_NEAR(spawn.z, -want, 0.01f);
	EXPECT_NEAR(w.state().hazards[spawn.value2].x, spawn.x, 1e-5f);
	EXPECT_NEAR(w.state().hazards[spawn.value2].z, spawn.z, 1e-5f);
}

TEST(AimedSpells, ThePillarAimedPastItsRangeLandsAtItsRange) {
	for (const Real pitch : {Real(-0.05), Real(0), Real(0.4)}) {
		World w = spell_world();
		place(w, P, 0, 0, 0, -1);
		place(w, G, 20, 20, 0, 1);
		const Real yaw = Real(0.5);
		const Event spawn = cast_pillar(w, yaw, pitch); // -0.05 down meets the ground about 24 m out
		const Real range = pillar(w).aim_max_m;
		EXPECT_NEAR(spawn.x, -std::sin(yaw) * range, 0.01f) << "pitch " << pitch;
		EXPECT_NEAR(spawn.z, -std::cos(yaw) * range, 0.01f) << "pitch " << pitch;
	}
}

TEST(AimedSpells, ThePillarStopsOnTheNearSideOfRock) {
	World w = spell_world(wall_level());
	place(w, P, 0, 0, 0, -1);
	place(w, G, 20, 20, 0, 1);
	const Event spawn = cast_pillar(w, 0, 0); // level: 12 m, through the wall 5 m ahead
	EXPECT_NEAR(spawn.x, 0, 0.01f);
	EXPECT_NEAR(spawn.z, Real(-4.7), 0.01f) << "the wall's line at z = -5 less its 0.3 m radius";
}

TEST(AimedSpells, ThePillarEruptsUnderTheAimedFoe) {
	World w = spell_world();
	face_off(w, 4.0f);
	const Real pitch = -std::atan(pillar(w).from_height_m / Real(4)); // the grunt's feet, 4 m ahead
	cast_pillar(w, 0, pitch);
	const std::vector<Event> ev = steps(w, pillar(w).fuse_frames + 2);
	ASSERT_EQ(count(ev, EV_HIT, P), 1);
	EXPECT_EQ(first(ev, EV_HIT, P)->move, move_id(w, "flame_pillar"));
	EXPECT_EQ(first(ev, EV_HIT, P)->reaction, reaction_id(w, "launch"));
	EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp - pillar(w).damage);
}

TEST(AimedSpells, TheChannelsBeamFollowsAYawThatTurnsDuringIt) {
	World w = spell_world();
	place(w, P, 0, 0, 0, -1);
	place(w, G, -4, 0, 1, 0); // 4 m west of the caster, who looks north
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_3);
	const MoveDef &md = move_def(w, "searing_channel");
	std::vector<Event> ev = steps(w, md.first_active() + 3); // the first burn (frames 17-18) goes north
	EXPECT_EQ(count(ev, EV_HIT, P), 0) << "the beam looks north, the grunt is west";
	aim(w, P, kPi * Real(0.5), 0); // the camera turns west
	ev = steps(w, md.total());
	EXPECT_EQ(count(ev, EV_HIT, P), 3) << "the three later burns (frames 29, 41, 53) follow the camera";
	EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp - 3 * md.damage);
}

TEST(AimedSpells, TheChannelHitsFourTimesOnTheAim) {
	World w = spell_world();
	face_off(w, 4.0f);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_3);
	steps(w, move_def(w, "searing_channel").total() + 8);
	EXPECT_EQ(actor(w, G).hp, kind_of(w, G).max_hp - 4 * move_def(w, "searing_channel").damage);
}

// Who a spell hits is the sides table's (#586): the bolt passes a squadmate in its path and hits a team-2 player
// behind it; the pillar's burst spares the squadmate standing in it.
TEST(AimedSpells, ASpellDamagesAnotherSquadAndPassesASquadmate) {
	World w = make_world({"wizard", "player"}); // a caster and a player spawned with no team: squad 1, squadmates
	ASSERT_GE(w.spawn("player", 2), 0) << w.last_error();
	w.drain_events();
	constexpr int mate = 1;
	constexpr int foe = 2;
	place(w, P, 0, 0, 0, -1);
	place(w, mate, 0, -3, 0, 1);
	place(w, foe, 0, -7, 0, 1);
	aim(w, P, 0, 0);
	press(w, P, CMD_SPELL_1);
	std::vector<Event> ev = steps(w, 60);
	ASSERT_EQ(count(ev, EV_HIT, P), 1);
	EXPECT_EQ(first(ev, EV_HIT, P)->other, foe);
	EXPECT_EQ(count(ev, EV_EVADE), 0);
	EXPECT_EQ(actor(w, mate).hp, kind_of(w, mate).max_hp) << "the bolt flew through its squadmate";
	EXPECT_EQ(actor(w, foe).hp, kind_of(w, foe).max_hp - move_def(w, "ember_bolt").projectiles[0].damage);

	World v = make_world({"wizard", "player"});
	ASSERT_GE(v.spawn("player", 2), 0) << v.last_error();
	v.drain_events();
	place(v, P, 0, 0, 0, -1);
	place(v, mate, -1, -4, 0, 1);
	place(v, foe, 1, -4, 0, 1);
	const Real pitch = -std::atan(pillar(v).from_height_m / Real(4));
	cast_pillar(v, 0, pitch); // between the two, 4 m ahead: both stand in its circle
	ev = steps(v, pillar(v).fuse_frames + 2);
	ASSERT_EQ(count(ev, EV_HAZARD_BURST, P), 1);
	ASSERT_EQ(count(ev, EV_HIT, P), 1);
	EXPECT_EQ(first(ev, EV_HIT, P)->other, foe);
	EXPECT_EQ(actor(v, mate).hp, kind_of(v, mate).max_hp) << "the burst spares the squad";
}
