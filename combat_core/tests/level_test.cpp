// The level (#187): rock walls, rocks and roots, water, rooms, player_start,
// and the court (poses/arena.json) behaving as before.
#include "test_util.h"

#include "combat/data.h"
#include "combat/geometry.h"

#include <algorithm>
#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

json level(json walls, json pillars = json::array()) {
	return json{{"schema", 1}, {"gravity_mps2", 9.81}, {"walls", std::move(walls)}, {"pillars", std::move(pillars)}};
}

json wall(json points, bool closed = false, bool blocks_hits = true) {
	return json{{"points", std::move(points)}, {"closed", closed}, {"radius", 0.3}, {"blocks_hits", blocks_hits}};
}

// The real data on a level instead of the court; SKILL_SE starts a probe move
// (active on frame 1, hits anything within 20 m) with the given reaction.
World level_world(const json &lvl, const std::vector<std::string> &kinds = {"player", "dummy"},
		const char *reaction = "flinch") {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_moves(probe_move("probe", reaction, 0).dump(), err)) << err;
	json actors = authored_actors();
	actors["kinds"]["player"]["commands"]["SKILL_SE"] = json{{"moves", json::array({"probe"})}};
	EXPECT_TRUE(w.load_actors(actors.dump(), err)) << err;
	EXPECT_TRUE(w.load_arena(lvl.dump(), err)) << err;
	for (const std::string &k : kinds) {
		EXPECT_GE(w.spawn(k), 0) << w.last_error();
	}
	return w;
}

// The closest the actor's pushbox comes to any wall segment or pillar: 0 when
// touching, negative when overlapping.
Real clearance(const World &w, int a) {
	const ActorState &s = actor(w, a);
	const Real r = kind_of(w, a).push_radius;
	const Vec3 p{s.pos.x, 0, s.pos.z};
	Real best = Real(1e9);
	for (const WallSegment &seg : w.data().arena.segments) {
		const Real d = std::sqrt(point_segment_dist2(p, Vec3{seg.ax, 0, seg.az}, Vec3{seg.bx, 0, seg.bz}));
		best = std::min(best, d - seg.radius - r);
	}
	for (const PillarDef &c : w.data().arena.pillars) {
		const Real dx = s.pos.x - c.x;
		const Real dz = s.pos.z - c.z;
		best = std::min(best, std::sqrt(dx * dx + dz * dz) - c.radius - r);
	}
	return best;
}

// Steps n ticks and returns the smallest clearance seen after any of them.
Real walk_ticks(World &w, int a, int n) {
	Real worst = Real(1e9);
	for (int k = 0; k < n; ++k) {
		w.step();
		w.drain_events();
		worst = std::min(worst, clearance(w, a));
	}
	return worst;
}

constexpr Real kContact = Real(0.3) + Real(0.35); // wall radius + the player's pushbox

} // namespace

TEST(Level, WalkingIntoARockFaceStopsAtTheLinePlusBothRadii) {
	World w = level_world(level(json::array({wall({{-10, -3}, {10, -3}})})));
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	hold(w, P, 0, -1); // straight at the rock (-Z)
	const Real worst = walk_ticks(w, P, 120);
	EXPECT_NEAR(actor(w, P).pos.z, -3 + kContact, 1e-4f);
	EXPECT_NEAR(actor(w, P).pos.x, 0.0f, 1e-4f);
	EXPECT_GE(worst, -1e-4f) << "never inside the rock";
}

TEST(Level, OnlyTheAuthoredKeeperOpensTheRockInTheReplicatedState) {
	json gate = wall({{-6, -3}, {6, -3}});
	gate["opens_on_defeat"] = 1;
	json lvl = level(json::array({gate}));
	lvl["rooms"] = json::array({json{{"id", 0}, {"role", "start"}, {"min", {-60, -60}}, {"max", {60, 60}}}});
	lvl["spawns"] = json::array({grunt_at(0, -1, 0), grunt_at(48, -1, 0)});
	lvl["spawns"][1]["kind"] = "grunt_elite";
	World w = level_world(lvl, {"player"});
	ASSERT_EQ(w.spawn_level(), 2) << w.last_error();
	const auto closed = w.snapshot();
	EXPECT_EQ(w.state().keeper_defeated, 0);
	set_hp(w, 1, 1);
	press(w, P, CMD_SKILL_SE);
	ASSERT_EQ(count(steps(w, 4), EV_KO, 1), 1);
	EXPECT_EQ(w.state().keeper_defeated, 0);
	place(w, P, 48, 0);
	set_hp(w, 2, 1);
	press(w, P, CMD_SKILL_SE);
	ASSERT_EQ(count(steps(w, 4), EV_KO, 2), 1);
	EXPECT_EQ(w.state().keeper_defeated, 1);
	const auto open = w.snapshot();
	w.restore(closed);
	EXPECT_EQ(w.state().keeper_defeated, 0);
	w.restore(open);
	EXPECT_EQ(w.state().keeper_defeated, 1);
	place(w, P, 0, 0);
	hold(w, P, 0, -1);
	steps(w, 120);
	EXPECT_LT(actor(w, P).pos.z, -5);
}

TEST(Level, ARockFaceSlidesAndTheBodyRoundsItsCorner) {
	// Along z = -3 to x = 2, then the rock turns away down -Z: an outside corner.
	World w = level_world(level(json::array({wall({{-10, -3}, {2, -3}, {2, -12}})})));
	place(w, P, -4, -1);
	place(w, D, -8, 8);
	hold(w, P, 1, -1); // diagonally into the face, toward +X
	Real worst = walk_ticks(w, P, 60);
	EXPECT_NEAR(actor(w, P).pos.z, -3 + kContact, 1e-4f) << "held against the face";
	EXPECT_GT(actor(w, P).pos.x, -2.5f) << "slid along it";
	worst = std::min(worst, walk_ticks(w, P, 240));
	EXPECT_LT(actor(w, P).pos.z, -5.0f) << "round the corner and on down the far side";
	EXPECT_GE(actor(w, P).pos.x, 2 + kContact - 1e-4f);
	EXPECT_GE(worst, -1e-4f);
}

TEST(Level, AnInsideCornerHoldsTheBodyOutOfBothFaces) {
	World w = level_world(level(json::array({wall({{-10, -3}, {2, -3}, {2, 8}})})));
	place(w, P, -2, 2);
	place(w, D, -8, 8);
	hold(w, P, 1, -1); // into the corner
	const Real worst = walk_ticks(w, P, 180);
	EXPECT_NEAR(actor(w, P).pos.x, 2 - kContact, 1e-3f);
	EXPECT_NEAR(actor(w, P).pos.z, -3 + kContact, 1e-3f);
	EXPECT_GE(worst, -1e-4f);
}

TEST(Level, ATwoMetrePassageLetsABodyThroughAndANarrowGapDoesNot) {
	// Two rock faces on z = -3 with a 2 m gap between their lines' ends.
	World w = level_world(level(json::array({wall({{-10, -3}, {-1, -3}}), wall({{1, -3}, {10, -3}})})));
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	hold(w, P, 0, -1);
	EXPECT_GE(walk_ticks(w, P, 120), -1e-4f);
	EXPECT_LT(actor(w, P).pos.z, -5.0f) << "through the passage";

	// 1 m between the ends leaves 0.4 m of air for a 0.7 m body.
	World n = level_world(level(json::array({wall({{-10, -3}, {-0.5, -3}}), wall({{0.5, -3}, {10, -3}})})));
	place(n, P, 0, 0);
	place(n, D, 8, 8);
	hold(n, P, 0, -1);
	// Pinched between two ends, the two passes leave under a millimetre (it walks in again every tick).
	EXPECT_GE(walk_ticks(n, P, 120), -1e-3f);
	EXPECT_GT(actor(n, P).pos.z, -3.0f) << "the gap holds";
}

TEST(Level, AKnockbackIntoARockFaceStopsAtTheFace) {
	// A knockdown carries the dummy 1.5 m back (-Z, #426); the rock is 1.5 m behind it.
	World w = level_world(level(json::array({wall({{-10, -3.5}, {10, -3.5}})})), {"player", "dummy"}, "knockdown");
	face_off(w, 2.0f);
	press(w, P, CMD_SKILL_SE);
	Real worst = Real(1e9);
	int hits = 0;
	for (int k = 0; k < 120; ++k) {
		hits += count(step1(w), EV_HIT);
		worst = std::min(worst, clearance(w, D));
	}
	EXPECT_EQ(hits, 1);
	EXPECT_NEAR(actor(w, D).pos.z, -3.5f + kContact, 1e-3f);
	EXPECT_GE(worst, -1e-4f);
}

TEST(Level, NoBodyWalksIntoAPool) {
	const json pool = wall({{-2, -6}, {2, -6}, {2, -2}, {-2, -2}}, true, false);
	World w = level_world(level(json::array({pool})));
	place(w, P, 0, 0);
	place(w, D, 8, 8);
	hold(w, P, 0, -1);
	EXPECT_GE(walk_ticks(w, P, 120), -1e-4f);
	EXPECT_NEAR(actor(w, P).pos.z, -2 + kContact, 1e-4f) << "held at the pool's rim";
}

namespace {

// The player's probe at the dummy 4 m ahead; returns the hits and evades it gets.
int probe_hits(const json &lvl) {
	World w = level_world(lvl);
	face_off(w, 4.0f);
	press(w, P, CMD_SKILL_SE);
	const std::vector<Event> ev = steps(w, 3);
	return count(ev, EV_HIT) + count(ev, EV_EVADE);
}

} // namespace

TEST(Level, RockBetweenAttackerAndTargetTakesTheHit) {
	EXPECT_EQ(probe_hits(level(json::array())), 1) << "in the open";
	EXPECT_EQ(probe_hits(level(json::array({wall({{-3, -2}, {3, -2}})}))), 0) << "a rock wall between";
	EXPECT_EQ(probe_hits(level(json::array({wall({{0.25, -2}, {3, -2}})}))), 0)
			<< "the wall's radius counts: the line passes 0.25 m from its end";
	EXPECT_EQ(probe_hits(level(json::array({wall({{0.35, -2}, {3, -2}})}))), 1) << "0.35 m clears a 0.3 m wall";
	EXPECT_EQ(probe_hits(level(json::array({wall({{1, -6}, {1, 2}})}))), 1) << "a wall beside the line";
	const json stalagmite = json{{"x", 0}, {"z", -2}, {"radius", 0.6}, {"blocks_hits", true}};
	EXPECT_EQ(probe_hits(level(json::array(), json::array({stalagmite}))), 0) << "a pillar that blocks hits";
	const json root = json{{"x", 0}, {"z", -2}, {"radius", 0.6}};
	EXPECT_EQ(probe_hits(level(json::array(), json::array({root}))), 1) << "a pillar that blocks bodies only";
	const json pool = wall({{-2, -3}, {2, -3}, {2, -1}, {-2, -1}}, true, false);
	EXPECT_EQ(probe_hits(level(json::array({pool}))), 1) << "across a pool";
}

TEST(Level, RoomsAndThePlayerStart) {
	json lvl = level(json::array());
	lvl["rooms"] = json::array({
			json{{"id", 0}, {"role", "start"}, {"min", {-12, -12}}, {"max", {12, 12}}},
			json{{"id", 1}, {"role", "fight"}, {"min", {12, -12}}, {"max", {36, 12}}},
	});
	lvl["player_start"] = json{{"x", 1.5}, {"z", 6}, {"yaw_deg", 90}};
	lvl["exit"] = json{{"min", {30, -2}}, {"max", {34, 2}}};
	World w = level_world(lvl, {"player", "dummy"});
	EXPECT_EQ(w.room_at(0, 0), 0);
	EXPECT_EQ(w.room_at(20, -5), 1);
	EXPECT_EQ(w.room_at(12, 0), 0) << "a shared edge belongs to the first room in file order";
	EXPECT_EQ(w.room_at(40, 0), -1);
	EXPECT_EQ(w.room_at(0, 12.5f), -1);
	EXPECT_FLOAT_EQ(actor(w, P).pos.x, 1.5f);
	EXPECT_FLOAT_EQ(actor(w, P).pos.z, 6.0f);
	EXPECT_FLOAT_EQ(actor(w, P).in_yaw, 90 * kPi / 180);
	const ActorKindDef &dummy = kind_of(w, D);
	EXPECT_FLOAT_EQ(actor(w, D).pos.x, dummy.spawn_x) << "other kinds keep actors.json's spawn point";
	EXPECT_FLOAT_EQ(actor(w, D).pos.z, dummy.spawn_z);
	const ArenaDef &a = w.data().arena;
	ASSERT_TRUE(a.has_exit);
	EXPECT_FLOAT_EQ(a.exit_min_x, 30.0f);
	EXPECT_FLOAT_EQ(a.exit_max_z, 2.0f);
	EXPECT_EQ(a.rooms[1].role, RoomRole::Fight);
	EXPECT_FLOAT_EQ(a.ring_radius, 0.0f) << "no ring_radius, no ring";
}

namespace {

// A terrace over [-6, -2] x [-6, 6] at 3 m, a ramp east of it falling from 3 m at x = -2 to 0 at x = 4, and a
// later 1 m step inside the ramp that wins where they overlap.
json terraced() {
	json lvl = level(json::array());
	lvl["ground"] = json::array({
			json{{"min", {-6, -6}}, {"max", {-2, 6}}, {"y", 3}},
			json{{"min", {-2, -6}}, {"max", {4, 6}}, {"y", 3}, {"y_to", 0}, {"axis", "x"}},
			json{{"min", {2, 4}}, {"max", {3, 5}}, {"y", 1}},
	});
	return lvl;
}

} // namespace

TEST(Level, GroundTerracesAndRampsGiveEveryPointItsHeight) {
	World w = level_world(terraced());
	EXPECT_FLOAT_EQ(w.ground_at(-4, 0), 3.0f) << "on the terrace";
	EXPECT_FLOAT_EQ(w.ground_at(1, 0), 1.5f) << "half way down the ramp";
	EXPECT_FLOAT_EQ(w.ground_at(4, 0), 0.0f) << "the ramp's foot";
	EXPECT_FLOAT_EQ(w.ground_at(2.5f, 4.5f), 1.0f) << "the later box wins where boxes overlap";
	EXPECT_FLOAT_EQ(w.ground_at(10, 0), 0.0f) << "outside every box the ground is at 0";
	EXPECT_FLOAT_EQ(level_world(level(json::array())).ground_at(-4, 0), 0.0f) << "no ground: flat at 0";
}

TEST(Level, HurtboxesStandOnTheGroundAndBodiesOnOtherTerracesDoNotPush) {
	World w = level_world(terraced());
	place(w, P, 6, 0);
	place(w, D, -4, 0);
	EXPECT_FLOAT_EQ(actor(w, D).pos.y, 0.0f) << "pos.y stays the height above the ground";
	const WorldShape hurt = w.hurtbox(D);
	EXPECT_FLOAT_EQ(hurt.a.y, 3.0f + kind_of(w, D).hurt_radius) << "the hurtbox stands on the terrace";
	// Side by side across the terrace's south edge (z = 6): 0.2 m apart in XZ, 3 m apart in height.
	place(w, P, -4, 6.1f);
	place(w, D, -4, 5.9f);
	steps(w, 1);
	EXPECT_FLOAT_EQ(actor(w, P).pos.z, 6.1f) << "no push between bodies 3 m apart in height";
	EXPECT_FLOAT_EQ(actor(w, D).pos.z, 5.9f);
	// The same two on flat ground push apart.
	World flat = level_world(level(json::array()));
	place(flat, P, -4, 6.1f);
	place(flat, D, -4, 5.9f);
	steps(flat, 1);
	EXPECT_GT(actor(flat, P).pos.z - actor(flat, D).pos.z, 0.25f);
}

TEST(Level, TheLoaderBuildsSegmentsAndRejectsBadLevels) {
	GameData d;
	std::string err;
	json lvl = level(json::array({wall({{0, 0}, {4, 0}, {4, 4}}), wall({{0, 0}, {1, 0}, {1, 1}}, true, false)}));
	lvl["walls"][0].erase("blocks_hits");
	ASSERT_TRUE(load_arena_json(d, lvl.dump(), err)) << err;
	ASSERT_EQ(d.arena.segments.size(), 5u) << "two open segments, then three closed ones";
	EXPECT_TRUE(d.arena.segments[0].blocks_hits) << "a wall blocks hits unless it says not";
	EXPECT_FALSE(d.arena.segments[2].blocks_hits);
	EXPECT_FLOAT_EQ(d.arena.segments[4].ax, 1.0f) << "the closing segment, last point back to the first";
	EXPECT_FLOAT_EQ(d.arena.segments[4].bx, 0.0f);
	EXPECT_FLOAT_EQ(d.arena.segments[4].bz, 0.0f);
	EXPECT_TRUE(d.arena.blocks_hits);

	const auto rejects = [](const std::function<void(json &)> &edit, const char *what) {
		GameData g;
		std::string e;
		json bad = level(json::array({wall({{0, 0}, {4, 0}})}));
		edit(bad);
		EXPECT_FALSE(load_arena_json(g, bad.dump(), e)) << what;
	};
	rejects([](json &l) { l["doors"] = json::array(); }, "an unknown key");
	rejects([](json &l) { l["walls"][0]["height"] = 2; }, "an unknown wall key");
	rejects([](json &l) { l["walls"][0]["points"] = json::array({{0, 0}}); }, "one point");
	rejects([](json &l) {
		l["walls"][0]["closed"] = true;
	},
			"a closed wall of two points");
	rejects([](json &l) { l["walls"][0]["radius"] = 0; }, "radius 0");
	rejects([](json &l) { l["walls"][0].erase("radius"); }, "no radius");
	rejects([](json &l) { l["ring_radius"] = 0.5; }, "a ring under 1 m");
	rejects([](json &l) { l["rooms"] = json::array({json{{"id", 1}, {"role", "fight"}, {"min", {0, 0}}, {"max", {1, 1}}}}); },
			"room ids not dense from 0");
	rejects([](json &l) { l["rooms"] = json::array({json{{"id", 0}, {"role", "boss"}, {"min", {0, 0}}, {"max", {1, 1}}}}); },
			"an unknown role");
	rejects([](json &l) { l["exit"] = json{{"min", {2, 0}}, {"max", {1, 1}}}; }, "an exit with min past max");
	rejects([](json &l) { l["player_start"] = json{{"x", 0}, {"z", 0}}; }, "a player_start without yaw_deg");
	rejects([](json &l) { l["ground"] = json::array({json{{"min", {0, 0}}, {"max", {1, 1}}}}); }, "ground without y");
	rejects([](json &l) { l["ground"] = json::array({json{{"min", {0, 0}}, {"max", {1, 1}}, {"y", 1}, {"y_to", 2}}}); },
			"a ramp's y_to without its axis");
	rejects([](json &l) { l["ground"] = json::array({json{{"min", {0, 0}}, {"max", {1, 1}}, {"y", 1}, {"y_to", 2}, {"axis", "y"}}}); },
			"a ramp along y");
	rejects([](json &l) { l["ground"] = json::array({json{{"min", {0, 0}}, {"max", {1, 1}}, {"y", 1}, {"slope", 2}}}); },
			"an unknown ground key");
}

// The court keeps its numbers and its collision bit for bit: one pass over the
// pillars, then the ring, as before #187.
TEST(Level, TheCourtLoadsAndCollidesAsBefore) {
	World w = make_world();
	const ArenaDef &a = w.data().arena;
	EXPECT_FLOAT_EQ(a.ring_radius, 18.0f);
	ASSERT_EQ(a.pillars.size(), 2u);
	EXPECT_FALSE(a.pillars[0].blocks_hits);
	EXPECT_FALSE(a.pillars[1].blocks_hits);
	EXPECT_TRUE(a.segments.empty());
	EXPECT_TRUE(a.rooms.empty());
	EXPECT_FALSE(a.blocks_hits);
	EXPECT_FALSE(a.has_player_start);
	EXPECT_FALSE(a.has_exit);
	const ActorKindDef &pk = kind_of(w, P);
	EXPECT_FLOAT_EQ(actor(w, P).pos.x, pk.spawn_x);
	EXPECT_FLOAT_EQ(actor(w, P).pos.z, pk.spawn_z);
	EXPECT_EQ(w.room_at(0, 0), -1);

	const Real r = pk.push_radius;
	const auto legacy = [&](Real x, Real z) {
		for (const PillarDef &p : a.pillars) {
			Real dx = x - p.x;
			Real dz = z - p.z;
			const Real min_d = p.radius + r;
			const Real d2 = dx * dx + dz * dz;
			if (d2 >= min_d * min_d) {
				continue;
			}
			Real d = std::sqrt(d2);
			if (d < Real(1e-6)) {
				dx = 1;
				dz = 0;
				d = 1;
			}
			x = p.x + dx / d * min_d;
			z = p.z + dz / d * min_d;
		}
		const Real lim = a.ring_radius - r;
		const Real d2 = x * x + z * z;
		if (d2 > lim * lim) {
			const Real k = lim / std::sqrt(d2);
			x *= k;
			z *= k;
		}
		return std::pair<Real, Real>{x, z};
	};
	std::vector<std::pair<Real, Real>> spots = {{6, -6}, {17.9f, 0}, {19, 0}, {12.9f, 12.9f}, {-0.3f, -18.2f}};
	for (Real x = 4.9f; x <= 7.1f; x += 0.2f) {
		for (Real z = -7.1f; z <= -4.9f; z += 0.2f) {
			spots.emplace_back(x, z);
		}
	}
	for (const auto &[x, z] : spots) {
		place(w, P, x, z);
		place(w, D, -6, 2); // clear of the player and the pillars
		step1(w);
		const auto [ex, ez] = legacy(x, z);
		EXPECT_EQ(actor(w, P).pos.x, ex) << "at " << x << ", " << z;
		EXPECT_EQ(actor(w, P).pos.z, ez) << "at " << x << ", " << z;
	}
}

TEST(Level, EverySlotSpawnsAndOneHitReachesThemAll) {
	std::vector<std::string> kinds = {"player"};
	for (int k = 1; k < kMaxActors; ++k) {
		kinds.push_back("dummy");
	}
	World w = level_world(level(json::array()), kinds);
	ASSERT_EQ(w.state().actor_count, kMaxActors);
	EXPECT_EQ(w.spawn("dummy"), -1) << "kMaxActors reached";
	place(w, P, 0, 0);
	// A ring of 15 m: the dummies' pushboxes (0.35 m) clear each other, and the probe's 20 m sphere reaches them all.
	for (int k = 1; k < kMaxActors; ++k) {
		const Real ang = Real(2) * kPi * Real(k) / Real(kMaxActors - 1);
		place(w, k, Real(15) * det_cos(ang), Real(15) * det_sin(ang));
	}
	press(w, P, CMD_SKILL_SE);
	const std::vector<Event> ev = steps(w, 3);
	const std::vector<Event> hits = of_type(ev, EV_HIT);
	ASSERT_EQ(static_cast<int>(hits.size()), kMaxActors - 1);
	for (size_t k = 0; k < hits.size(); ++k) {
		EXPECT_EQ(hits[k].other, static_cast<int>(k) + 1) << "in target order";
	}
	const ActorMask &m = actor(w, P).hit_mask[0];
	EXPECT_EQ(m.words[0], 0xFFFFFFFEu) << "every target's bit, not the attacker's";
	for (int i = 1; i < kActorMaskWords; ++i) {
		EXPECT_EQ(m.words[i], 0xFFFFFFFFu) << "word " << i << ", the last slot included";
	}
	EXPECT_FALSE(m.test(P));
	EXPECT_TRUE(m.test(kMaxActors - 1));
}

namespace {

// A cave room: a rock outline open to the south, a stalagmite, a pool.
json cave() {
	json lvl = level(json::array({wall({{-10, 8}, {-10, -10}, {10, -10}, {10, 8}}),
							 wall({{-6, -2}, {-3, -2}, {-3, 1}, {-6, 1}}, true, false)}),
			json::array({json{{"x", 4}, {"z", -4}, {"radius", 0.8}, {"blocks_hits", true}}}));
	lvl["rooms"] = json::array({json{{"id", 0}, {"role", "fight"}, {"min", {-10, -10}}, {"max", {10, 10}}}});
	lvl["player_start"] = json{{"x", 0}, {"z", 5}, {"yaw_deg", 0}};
	return lvl;
}

// The player circles and attacks on a fixed timetable; the grunt's brain chases.
void drive(World &w, int n, int &hits) {
	for (int k = 0; k < n; ++k) {
		const uint64_t t = w.tick() + 1;
		if (t % 90 == 1) {
			const int leg = static_cast<int>(t / 90) % 4;
			const Real dirs[4][2] = {{-1, -1}, {1, -1}, {1, 1}, {-1, 1}};
			hold(w, P, dirs[leg][0], dirs[leg][1]);
		}
		if (t % 25 == 0) {
			press(w, P, CMD_LIGHT);
		}
		w.step();
		hits += count(w.drain_events(), EV_HIT);
	}
}

} // namespace

TEST(Level, SnapshotRestoreAndThreeHundredTicksMatchOnACave) {
	World a = level_world(cave(), {"player", "grunt"});
	int hits = 0;
	drive(a, 120, hits);
	const State mid = a.snapshot();
	drive(a, 300, hits);
	EXPECT_GT(hits, 0) << "the fight should actually fight";
	EXPECT_GE(clearance(a, P), -1e-4f);

	World b = level_world(cave(), {"player", "grunt"});
	b.restore(mid);
	int b_hits = 0;
	drive(b, 300, b_hits);
	EXPECT_EQ(b.tick(), a.tick());
	EXPECT_EQ(b.checksum(), a.checksum());
}
