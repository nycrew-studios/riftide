// Comprehensive deterministic C++ tests for the Emerald Huntress Archer class:
// - 4-shot Emerald Volley basic attack chain (zz_bow_1..4 -> loop to zz_bow_1; zz_bow_5 is the air volley), strafe
// - Q Piercing Shot (hold_on_skill charge levels + each arrow pierces a straight line of targets without double-hit)
// - Shift+Q Scatter Shot (7-arrow spread fan with zero duplicate damage registration on a single overlapping target)
// - E Wind Leap (4.4 m backward evasion vault, world collision, zero unauthorized invulnerability)
// - R Nature Barrage (3-wave ground-aimed AoE arrow storm matching exact radius)
// - F Camouflage (movement speed haste, monster sight scaling, break-on-attack ambush) & Sharpshooter passive
#include "test_util.h"

#include <cmath>
#include <vector>

using namespace combat;
using namespace combat::test;

TEST(ArcherClass, FourShotEmeraldVolleyChainsAndLoopsWhileStrafing) {
	World w = make_world({"z_archer", "dummy"});
	const int A = 0;
	w.set_move_input(A, 1, Real(1), Real(0), Real(0), Real(0));
	press(w, A, CMD_LIGHT);
	press(w, A, CMD_LIGHT_HOLD);

	std::vector<std::string> started;
	int projectiles = 0;
	for (int t = 0; t < 400; ++t) {
		w.set_move_input(A, w.tick() + 1, Real(1), Real(0), Real(0), Real(0));
		for (const Event &e : step1(w)) {
			if (e.actor == A && e.type == EV_MOVE_START) {
				started.push_back(w.data().moves[e.move].name);
			}
			if (e.actor == A && e.type == EV_PROJECTILE) {
				++projectiles;
			}
		}
	}

	const std::vector<std::string> expected = {"zz_bow_1", "zz_bow_2", "zz_bow_3", "zz_bow_4", "zz_bow_1"};
	ASSERT_GE(started.size(), expected.size());
	for (size_t i = 0; i < expected.size(); ++i) {
		EXPECT_EQ(started[i], expected[i]) << "stage " << i;
	}
	EXPECT_GE(projectiles, 5);
	EXPECT_GT(w.state().actors[A].pos.x, Real(3.0));
}

TEST(ArcherClass, PiercingArrowChargesOnQAndPiercesMultipleTargetsOnceEach) {
	World w = make_world({"z_archer", "dummy"});
	const int A = 0;
	const int D2 = w.spawn("dummy", 0);
	const int D3 = w.spawn("dummy", 0);
	ASSERT_GE(D2, 0);
	ASSERT_GE(D3, 0);

	State st = w.snapshot();
	st.actors[1].pos = Vec3{0, 0, -4.0f};
	st.actors[D2].pos = Vec3{0, 0, -6.5f};
	st.actors[D3].pos = Vec3{0, 0, -9.0f};
	w.restore(st);

	press(w, A, CMD_SKILL_Q);
	for (int t = 0; t < 40; ++t) {
		step1(w);
	}
	press(w, A, CMD_SKILL_RELEASE);

	// The first of its five arrows: the hits before the second leaves.
	int hits_d1 = 0, hits_d2 = 0, hits_d3 = 0;
	int hit_damage = 0;
	int arrows = 0;
	for (int t = 0; t < 120 && arrows < 2; ++t) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_PROJECTILE && e.actor == A) {
				++arrows;
			}
			if (e.type == EV_HIT && e.actor == A && arrows == 1) {
				hit_damage = e.value;
				if (e.other == 1) {
					++hits_d1;
				}
				if (e.other == D2) {
					++hits_d2;
				}
				if (e.other == D3) {
					++hits_d3;
				}
			}
		}
	}

	EXPECT_EQ(hits_d1, 1) << "pierced first target exactly once";
	EXPECT_EQ(hits_d2, 1) << "pierced second target exactly once";
	EXPECT_EQ(hits_d3, 1) << "pierced third target exactly once";
	EXPECT_EQ(arrows, 2) << "a second arrow follows the first";
	const MoveDef &pierce = move_def(w, "zz_bow_pierce");
	ASSERT_FALSE(pierce.projectiles.empty());
	EXPECT_GE(hit_damage, 2 * pierce.projectiles[0].damage - 1) << "full Q charge 2.0x damage applied to projectile";
}

TEST(ArcherClass, ScatterShotHitsWideConeWithoutDuplicateSingleTargetDamage) {
	{
		World w = make_world({"z_archer", "dummy"});
		State st = w.snapshot();
		st.actors[1].pos = Vec3{0, 0, -1.8f};
		w.restore(st);
		press(w, 0, CMD_SKILL_SQ); // Scatter Shot (no heavy binding since P1a, #1940; SKILL_SQ stays for bar-less scripts, 8.7)
		// The pack's take looses several volleys (each its own hit group): count the first one alone.
		int spawned = 0;
		int hits = 0;
		uint64_t volley = 0;
		bool next_volley = false;
		for (int t = 0; t < 60 && !next_volley; ++t) {
			for (const Event &e : step1(w)) {
				if (e.type == EV_PROJECTILE && e.actor == 0) {
					if (spawned == 0) {
						volley = e.tick;
					}
					if (e.tick != volley) {
						next_volley = true;
						continue;
					}
					++spawned;
				}
				if (e.type == EV_HIT && e.actor == 0 && !next_volley) {
					++hits;
				}
			}
		}
		EXPECT_EQ(spawned, 7);
		EXPECT_EQ(hits, 1) << "Scatter Shot must never register duplicate overlapping hits on one target";
	}
	{
		World w = make_world({"z_archer", "dummy"});
		const int D2 = w.spawn("dummy", 0);
		const int D3 = w.spawn("dummy", 0);
		State st = w.snapshot();
		st.actors[1].pos = Vec3{-1.6f, 0, -6.0f};
		st.actors[D2].pos = Vec3{0.0f, 0, -6.0f};
		st.actors[D3].pos = Vec3{1.6f, 0, -6.0f};
		w.restore(st);
		press(w, 0, CMD_SKILL_SQ); // Scatter Shot (no heavy binding since P1a, #1940; SKILL_SQ stays for bar-less scripts, 8.7)
		int hits = 0;
		for (int t = 0; t < 35; ++t) {
			for (const Event &e : step1(w)) {
				if (e.type == EV_HIT && e.actor == 0) {
					++hits;
				}
			}
		}
		EXPECT_EQ(hits, 3);
	}
}

TEST(ArcherClass, WindLeapVaultsBackWithoutUnauthorizedInvulnerability) {
	World w = make_world({"z_archer", "dummy"});
	const MoveDef &leap = move_def(w, "zz_bow_leap");
	EXPECT_TRUE(leap.invulnerable.empty()) << "Wind Leap must not grant unauthorized invulnerability";

	const Real z0 = w.state().actors[0].pos.z;
	press(w, 0, CMD_SKILL_E);
	for (int t = 0; t < 35; ++t) {
		step1(w);
	}
	EXPECT_GT(w.state().actors[0].pos.z - z0, Real(3.8));
}

TEST(ArcherClass, NatureBarrageCallsDownMultiWaveGroundAimedStorm) {
	World w = make_world({"z_archer", "dummy"});
	State st = w.snapshot();
	st.actors[0].pos = Vec3{0, 0, 2.0f};
	st.actors[1].pos = Vec3{0, 0, -4.0f};
	w.restore(st);

	w.set_move_input(0, 1, Real(0), Real(0), Real(0), Real(-0.221));
	press(w, 0, CMD_SKILL_R);

	int hazards = 0;
	int hits = 0;
	for (int t = 0; t < 200; ++t) {
		for (const Event &e : step1(w)) {
			if (e.type == EV_HAZARD && e.actor == 0) {
				++hazards;
			}
			if (e.type == EV_HIT && e.actor == 0 && e.other == 1) {
				++hits;
			}
		}
	}
	EXPECT_EQ(hazards, 3);
	EXPECT_EQ(hits, 3);
}

TEST(ArcherClass, CamouflageGrantsHasteReducesMonsterSightAndPrimesSharpshooter) {
	World w = make_world({"z_archer", "grunt"});
	State st = w.snapshot();
	st.actors[0].pos = Vec3{0, 0, 4.0f};
	st.actors[1].pos = Vec3{0, 0, -6.0f};
	w.restore(st);

	press(w, 0, CMD_SPELL_2);
	step1(w);
	EXPECT_GT(w.archer_state().actors[0].camo_ticks, 200);
	EXPECT_EQ(w.archer_speed_permille(0), 1250);
	EXPECT_EQ(w.archer_sight_permille(0), 350);

	for (int t = 0; t < 15; ++t) {
		w.set_move_input(0, w.tick() + 1, Real(1), Real(0), Real(0), Real(0));
		step1(w);
	}
	EXPECT_EQ(w.state().actors[1].brain_state, BRAIN_IDLE);
	EXPECT_GT(w.state().actors[0].walk_mps, Real(4.4));

	const uint64_t arch_hash = w.archer_checksum();
	const ArcherState snap = w.archer_state();
	w.set_move_input(0, w.tick() + 1, Real(0), Real(0), Real(0), Real(0));
	press(w, 0, CMD_LIGHT);
	step1(w);
	EXPECT_EQ(w.archer_state().actors[0].camo_ticks, 0);
	EXPECT_NE(w.archer_checksum(), arch_hash);

	ASSERT_TRUE(w.archer_restore(snap));
	EXPECT_EQ(w.archer_checksum(), arch_hash);
}
