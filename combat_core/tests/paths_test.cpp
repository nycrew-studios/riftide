// Paths round rock (#194): monsters walk round walls to their target and home,
// and the hunter follows the player through passages; the court's grunt, with a
// clear line, walks straight and keeps no path.
#include "test_util.h"

#include "combat/data.h"
#include "combat/path_stats.h"
#include "repo_dir.h"

#include <cmath>

using namespace combat;
using namespace combat::test;

namespace {

const std::string kRepo = repo_dir::poses() + "/..";

// rules.json's leash with or without its paths block.
json rules(bool paths) {
	json r = json::parse(authored_rules_text());
	if (!paths) {
		r.erase("paths");
	}
	return r;
}

// The real data on a level: the player (actor 0, at the level's player_start),
// then the level's spawns (1, 2, ...).
World level_world(const json &level, const json &rules_json) {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.load_arena(level.dump(), err)) << err;
	EXPECT_TRUE(w.load_rules(rules_json.dump(), err)) << err;
	EXPECT_EQ(w.spawn("player"), P) << w.last_error();
	EXPECT_GE(w.spawn_level(), 1) << w.last_error();
	return w;
}

// game/tests/levels/paths_round_rock.json: one room, a rock wall along z 0 from x -6 to
// 6, the player at (0, 4) south of it, a grunt at (0, -4) north of it.
json wall_level() {
	return json::parse(read_text(kRepo + "/game/tests/levels/paths_round_rock.json"));
}

// Three rooms in a column, x -12 .. 12, inside one rock outline: room 0 z -36
// .. -12, room 1 z -12 .. 12, room 2 z 12 .. 36. The rock between rooms 0 and 1
// leaves a passage at the east end (x 6 .. 12), the rock between 1 and 2 one at
// the west end (x -12 .. -6), so no straight line joins rooms 0 and 2. The
// player starts in room 0; a no_leash grunt (the hunter) sleeps there at (-6, -24).
json three_rooms() {
	return json{
			{"schema", 1},
			{"gravity_mps2", 9.81},
			{"rooms", json::array({
							  json{{"id", 0}, {"role", "start"}, {"min", {-12, -36}}, {"max", {12, -12}}},
							  json{{"id", 1}, {"role", "tunnel"}, {"min", {-12, -12}}, {"max", {12, 12}}},
							  json{{"id", 2}, {"role", "fight"}, {"min", {-12, 12}}, {"max", {12, 36}}},
					  })},
			{"walls", json::array({
							  json{{"points", json::array({json::array({-12, -36}), json::array({12, -36}), json::array({12, 36}), json::array({-12, 36})})}, {"closed", true}, {"radius", 0.3}},
							  json{{"points", json::array({json::array({-12, -12}), json::array({6, -12})})}, {"radius", 0.3}},
							  json{{"points", json::array({json::array({-6, 12}), json::array({12, 12})})}, {"radius", 0.3}},
					  })},
			{"player_start", {{"x", 6}, {"z", -30}, {"yaw_deg", 0}}},
			{"spawns", json::array({json{{"kind", "grunt"}, {"x", -6}, {"z", -24}, {"yaw_deg", 180}, {"room", 0}, {"group", 0}, {"no_leash", true}}})},
	};
}

Real seg(Real ax, Real az, Real bx, Real bz) {
	return std::sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
}

// Ticks to walk `metres` at the kind's run speed, plus 20 % (#194's bound).
uint64_t bound_ticks(const ActorKindDef &kd, Real metres) {
	return static_cast<uint64_t>(std::ceil(metres / kd.run_speed * Real(60) * Real(1.2)));
}

// Round the wall's east end from (0, -4) to (0, 4): past (6.65, 0), the end
// plus the rock's 0.3 m and the grunt's 0.35 m pushbox (a little longer than the
// shortest way, which bends round the end).
Real wall_path_m() {
	return seg(0, -4, 6.65, 0) + seg(6.65, 0, 0, 4);
}

void set_home(World &w, int a, Real x, Real z) {
	State s = w.snapshot();
	s.actors[a].pos = Vec3{x, 0, z};
	s.actors[a].wake = WAKE_HOME;
	s.actors[a].leash_target = -1;
	w.restore(s);
}

} // namespace

TEST(Paths, TheRulesHoldThePathsBlockAndRefuseWhatTheyDoNotKnow) {
	World w;
	std::string err;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	const PathsDef &pd = w.data().rules.paths;
	EXPECT_TRUE(pd.enabled);
	EXPECT_EQ(pd.cell_m, Real(0.5));
	EXPECT_EQ(pd.replan_frames, 10);
	EXPECT_EQ(pd.opening_m, Real(2));
	EXPECT_EQ(pd.lookahead_cells, 16);
	json bad = rules(true);
	bad["paths"]["diagonal"] = true;
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	bad = rules(true);
	bad["paths"]["cell_m"] = 0;
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	bad = rules(true);
	bad["paths"]["replan_frames"] = 0;
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	bad = rules(true);
	bad["paths"].erase("opening_m");
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	bad = rules(true);
	bad["paths"]["lookahead_cells"] = 0;
	EXPECT_FALSE(w.load_rules(bad.dump(), err));
	// Without the block monsters walk straight: no grid.
	ASSERT_TRUE(w.load_rules(rules(false).dump(), err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	EXPECT_FALSE(w.data().walk_grid.built);
}

TEST(Paths, TheWalkGridBlocksCellsWhereAPushboxWouldTouchRockOrAPillar) {
	World w = level_world(wall_level(), rules(true));
	const WalkGrid &g = w.data().walk_grid;
	ASSERT_TRUE(g.built);
	EXPECT_EQ(g.nx, 48); // one 24 m room: 48 x 48 cells
	EXPECT_EQ(g.nz, 48);
	EXPECT_EQ(g.origin_x, -12);
	EXPECT_EQ(g.origin_z, -12);
	const int r_mm = static_cast<int>(std::ceil(kind_of(w, 1).push_radius * 1000));
	auto free_at = [&](Real x, Real z) { return g.clear_mm[g.cell_at(x, z)] >= r_mm; };
	EXPECT_FALSE(free_at(0, Real(0.1)));    // on the rock
	EXPECT_FALSE(free_at(0, Real(-0.4)));   // centre 0.25 m from the line: 0.3 rock + 0.35 pushbox
	EXPECT_TRUE(free_at(0, Real(-0.8)));    // centre 0.75 m from it
	EXPECT_FALSE(free_at(Real(6.3), 0));    // round the end
	EXPECT_TRUE(free_at(Real(6.8), Real(0.1)));
	EXPECT_TRUE(free_at(-10, -10));
	EXPECT_EQ(g.cell_at(-13, 0), -1); // off the grid
	EXPECT_TRUE(g.links.empty());     // one room

	// The court: the ring's square, its two pillars.
	World court = make_world({"player", "grunt"});
	const WalkGrid &cg = court.data().walk_grid;
	ASSERT_TRUE(cg.built);
	EXPECT_EQ(cg.nx, 72);
	EXPECT_EQ(cg.nz, 72);
	EXPECT_LT(cg.clear_mm[cg.cell_at(6, -6)], 0);           // inside the pillar at (6, -6)
	EXPECT_LT(cg.clear_mm[cg.cell_at(Real(17.9), 0)], r_mm); // against the ring
	EXPECT_GE(cg.clear_mm[cg.cell_at(0, 0)], r_mm);
}

TEST(Paths, AMonsterBehindARockWallReachesThePlayerWithinThePathAtItsRunSpeedPlus20Percent) {
	World w = level_world(wall_level(), rules(true));
	ASSERT_EQ(actor(w, P).pos.z, 4);
	const uint64_t bound = bound_ticks(kind_of(w, 1), wall_path_m());
	EXPECT_EQ(bound, 373u);
	const Real melee = kind_of(w, 1).brain.melee_m;
	uint64_t reached = 0;
	bool planned = false;
	while (w.tick() < bound && reached == 0) {
		const std::vector<Event> ev = step1(w);
		if (w.tick() == 1) {
			ASSERT_EQ(count(ev, EV_PACK_WOKE), 1);
		}
		planned = planned || actor(w, 1).brain_plan != 0;
		if (dist_xz(actor(w, 1), actor(w, P)) <= melee) {
			reached = w.tick();
		}
	}
	EXPECT_TRUE(planned);
	ASSERT_GT(reached, 0u) << "the grunt is at (" << actor(w, 1).pos.x << ", " << actor(w, 1).pos.z << ")";
	EXPECT_LE(reached, bound);
	EXPECT_GT(actor(w, 1).pos.z, 0); // it came round to the player's side

	// Walking straight (no paths block), it is still behind the rock.
	World straight = level_world(wall_level(), rules(false));
	steps(straight, static_cast<int>(bound));
	EXPECT_LT(actor(straight, 1).pos.z, 0);
	EXPECT_GT(dist_xz(actor(straight, 1), actor(straight, P)), melee);
}

TEST(Paths, ALeashingMonsterGetsHomeRoundTheSameWall) {
	World w = level_world(wall_level(), rules(true));
	step1(w); // wakes
	ASSERT_EQ(actor(w, 1).wake, WAKE_AWAKE);
	// It gave up on the player's side of the wall; the player stands off in a corner.
	set_home(w, 1, 0, 4);
	place(w, P, -10, 10);
	const uint64_t start = w.tick();
	const uint64_t bound = bound_ticks(kind_of(w, 1), wall_path_m());
	uint64_t home = 0;
	while (w.tick() - start < bound && home == 0) {
		step1(w);
		if (actor(w, 1).wake == WAKE_ASLEEP) {
			home = w.tick() - start;
		}
	}
	ASSERT_GT(home, 0u) << "the grunt is at (" << actor(w, 1).pos.x << ", " << actor(w, 1).pos.z << ")";
	EXPECT_LE(home, bound);
	EXPECT_LE(dist_xz(actor(w, 1), 0, -4), w.data().rules.leash.arrive_m);
	EXPECT_EQ(actor(w, 1).hp, actor(w, 1).max_hp);
	EXPECT_EQ(actor(w, 1).brain_plan, 0); // asleep, no path kept

	// Walking straight, it presses against the rock on the wrong side.
	World straight = level_world(wall_level(), rules(false));
	step1(straight);
	set_home(straight, 1, 0, 4);
	place(straight, P, -10, 10);
	steps(straight, static_cast<int>(bound));
	EXPECT_EQ(actor(straight, 1).wake, WAKE_HOME);
	EXPECT_GT(actor(straight, 1).pos.z, 0);
}

TEST(Paths, AHunterFollowsThePlayerThroughTwoPassagesIntoAThirdRoom) {
	World w = level_world(three_rooms(), rules(true));
	ASSERT_EQ(w.data().walk_grid.links.size(), 2u); // rooms 0-1 and 1-2 share an edge; 0 and 2 do not
	EXPECT_EQ(w.data().walk_grid.links[0].a, 0);
	EXPECT_EQ(w.data().walk_grid.links[0].b, 1);
	EXPECT_EQ(w.data().walk_grid.links[1].a, 1);
	EXPECT_EQ(w.data().walk_grid.links[1].b, 2);
	ASSERT_EQ(count(step1(w), EV_PACK_WOKE), 1); // the player starts in its room
	place(w, P, 6, 24);                          // and is now in room 2
	ASSERT_EQ(w.room_at(6, 24), 2);
	// Through the east passage (6.65, -12), the west one (-6.65, 12), to the player.
	const Real route = seg(-6, -24, 6.65, -12) + seg(6.65, -12, -6.65, 12) + seg(-6.65, 12, 6, 24);
	const uint64_t bound = bound_ticks(kind_of(w, 1), route);
	const Real melee = kind_of(w, 1).brain.melee_m;
	uint64_t in_1 = 0;
	uint64_t in_2 = 0;
	uint64_t reached = 0;
	const uint64_t start = w.tick();
	while (w.tick() - start < bound && reached == 0) {
		const std::vector<Event> ev = step1(w);
		EXPECT_EQ(count(ev, EV_LEASHED), 0);
		const int room = w.room_at(actor(w, 1).pos.x, actor(w, 1).pos.z);
		if (room == 1 && in_1 == 0) {
			in_1 = w.tick();
			EXPECT_GT(actor(w, 1).pos.x, 6); // through the east passage
		}
		if (room == 2 && in_2 == 0) {
			in_2 = w.tick();
			EXPECT_LT(actor(w, 1).pos.x, -6); // through the west passage
		}
		if (room == 2 && dist_xz(actor(w, 1), actor(w, P)) <= melee) {
			reached = w.tick();
		}
	}
	ASSERT_GT(in_1, 0u);
	ASSERT_GT(in_2, in_1);
	ASSERT_GT(reached, 0u) << "the hunter is at (" << actor(w, 1).pos.x << ", " << actor(w, 1).pos.z << ")";
	EXPECT_LE(reached - start, bound);
	EXPECT_EQ(actor(w, 1).wake, WAKE_AWAKE);
}

TEST(Paths, ASnapshotAtTick200AndARestoreGiveTheUnbrokenRunsChecksum) {
	World w = level_world(three_rooms(), rules(true));
	step1(w);
	place(w, P, 6, 24);
	steps(w, 199);
	ASSERT_EQ(w.tick(), 200u);
	ASSERT_NE(actor(w, 1).brain_plan, 0); // mid-path in room 0
	const State mid = w.snapshot();
	steps(w, 300);
	const uint64_t unbroken = w.checksum();
	// A fresh world on the same data, restored from the snapshot.
	World again = level_world(three_rooms(), rules(true));
	steps(again, 37);
	again.restore(mid);
	steps(again, 300);
	EXPECT_EQ(again.tick(), 500u);
	EXPECT_EQ(again.checksum(), unbroken);
}

TEST(Paths, OnTheCourtAClearLineKeepsNoPathAndAPillarIsWalkedRound) {
	// The court's grunt fight (m2b_grunt_fight's start): the line is clear, so
	// it walks straight and its path fields stay 0 (the committed checksums hold).
	World w = make_world({"player", "grunt"});
	for (int t = 0; t < 240; ++t) {
		step1(w);
		ASSERT_EQ(actor(w, 1).brain_plan, 0) << t;
		ASSERT_EQ(actor(w, 1).brain_step, 0) << t;
		ASSERT_EQ(actor(w, 1).brain_aux, 0) << t;
	}
	// The player straight behind the pillar at (6, -6): the grunt goes round it.
	World p = make_world({"player", "grunt"});
	place(p, P, 6, -3);
	place(p, 1, 6, -9, 0, 1);
	const Real melee = kind_of(p, 1).brain.melee_m;
	const uint64_t bound = bound_ticks(kind_of(p, 1), seg(6, -9, Real(6.9), -6) + seg(Real(6.9), -6, 6, -3));
	bool planned = false;
	uint64_t reached = 0;
	while (p.tick() < bound && reached == 0) {
		step1(p);
		planned = planned || actor(p, 1).brain_plan != 0;
		if (dist_xz(actor(p, 1), actor(p, P)) <= melee) {
			reached = p.tick();
		}
	}
	EXPECT_TRUE(planned);
	EXPECT_GT(reached, 0u) << "the grunt is at (" << actor(p, 1).pos.x << ", " << actor(p, 1).pos.z << ")";
}

TEST(Paths, TheD1PathsScriptBringsTheGruntRoundTheWall) {
	const Script s = load_script("paths_round_rock.json");
	std::string err;
	ASSERT_EQ(s.level, "game/tests/levels/paths_round_rock.json");
	World w;
	ASSERT_TRUE(load_authored_poses(w, err)) << err;
	ASSERT_TRUE(load_script_level(w, s, kRepo, err)) << err;
	std::vector<Event> ev;
	for (const std::string &k : s.spawn) {
		ASSERT_GE(w.spawn(k), 0) << w.last_error();
	}
	ASSERT_EQ(w.spawn_level(), 1) << w.last_error();
	while (w.tick() < s.ticks) {
		apply_script_tick(w, s, w.tick() + 1);
		ASSERT_TRUE(w.step()) << w.last_error();
		std::vector<Event> e = w.drain_events();
		ev.insert(ev.end(), e.begin(), e.end());
	}
	const Event *woke = first(ev, EV_PACK_WOKE);
	ASSERT_NE(woke, nullptr);
	EXPECT_EQ(woke->tick, 1u);
	EXPECT_GT(actor(w, 1).pos.z, 0); // the grunt is on the player's side of the rock
	EXPECT_LE(dist_xz(actor(w, 1), actor(w, P)), Real(3));
	EXPECT_GE(count(ev, EV_MOVE_START, 1), 1); // and attacking
}

namespace {

// The court with the player at (6, -3) and the grunt in `slot` at (6, -9), the
// pillar at (6, -6) between them, the grunt holding a stale waypoint straight
// behind it at (6, -12) planned for the player's cell: nothing but the periodic
// re-plan replaces it (the target keeps its cell, the waypoint is 3 m off, and
// walking at it keeps the pillar on the line).
World stale_plan_world(int slot) {
	std::vector<std::string> kinds = {"player"};
	for (int k = 1; k < slot; ++k) {
		kinds.push_back("dummy");
	}
	kinds.push_back("grunt");
	World w = make_world(kinds);
	for (int k = 1; k < slot; ++k) {
		place(w, k, Real(-12), Real(k)); // out of the way, no target for the grunt
	}
	place(w, P, 6, -3);
	place(w, slot, 6, -9, 0, 1);
	const WalkGrid &g = w.data().walk_grid;
	State s = w.snapshot();
	s.actors[slot].brain_plan = g.cell_at(6, -12) + 1;
	s.actors[slot].brain_step = g.cell_at(6, -3) + 1;
	s.actors[slot].brain_aux = 0;
	w.restore(s);
	return w;
}

// The tick on which the grunt in `slot` first drops its stale waypoint, or 0.
uint64_t first_replan(World &w, int slot, uint64_t limit) {
	const int32_t stale = actor(w, slot).brain_plan;
	while (w.tick() < limit) {
		step1(w);
		if (actor(w, slot).brain_plan != stale) {
			return w.tick();
		}
	}
	return 0;
}

} // namespace

TEST(Paths, ThePeriodicReplanFallsOnEachSlotsOwnTick) {
	// #617: (tick + slot) % replan_frames == 0, so slots 1 and 2 re-plan one tick
	// apart (9 and 8 at 10 frames), not every monster on tick 10.
	const uint64_t frames = static_cast<uint64_t>(make_world({"player"}).data().rules.paths.replan_frames);
	ASSERT_GE(frames, 3u);
	for (int slot = 1; slot <= 2; ++slot) {
		World w = stale_plan_world(slot);
		ASSERT_TRUE(w.data().walk_grid.built);
		ASSERT_EQ(actor(w, slot).brain_plan, w.data().walk_grid.cell_at(6, -12) + 1);
		const uint64_t want = frames - static_cast<uint64_t>(slot) % frames;
		const uint64_t got = first_replan(w, slot, frames);
		EXPECT_EQ(got, want) << "slot " << slot;
		EXPECT_EQ((got + static_cast<uint64_t>(slot)) % frames, 0u) << "slot " << slot;
		EXPECT_NE(actor(w, slot).brain_plan, 0) << "slot " << slot; // still behind the pillar: a new waypoint
	}
}

TEST(Paths, ATargetChangingCellWaitsForTheSlotsTick) {
	// #622: the stale plan was made for another of the player's cells, so the
	// target has changed cell; the re-plan still waits for the slot's tick (it
	// came on tick 1 before), and the counters see that one search, by slot.
	const uint64_t frames = static_cast<uint64_t>(make_world({"player"}).data().rules.paths.replan_frames);
	ASSERT_GE(frames, 3u);
	for (int slot = 1; slot <= 2; ++slot) {
		World w = stale_plan_world(slot);
		const WalkGrid &g = w.data().walk_grid;
		State s = w.snapshot();
		s.actors[slot].brain_step = g.cell_at(4, -3) + 1;
		w.restore(s);
		ASSERT_NE(actor(w, slot).brain_step, g.cell_at(actor(w, P).pos.x, actor(w, P).pos.z) + 1);
		path_stats() = PathStats{};
		const uint64_t got = first_replan(w, slot, frames);
		EXPECT_EQ(got, frames - static_cast<uint64_t>(slot) % frames) << "slot " << slot;
		const PathStats &n = path_stats();
		EXPECT_EQ(n.searches, 1u) << "slot " << slot;
		EXPECT_EQ(n.by_slot, 1u) << "slot " << slot;
		EXPECT_EQ(n.by_no_plan + n.by_reached, 0u) << "slot " << slot;
		EXPECT_GE(n.straight_lines, got) << "slot " << slot; // one a tick while it walks
		EXPECT_GT(n.cells_visited, 0u) << "slot " << slot;
		EXPECT_GE(n.area_cells, n.cells_visited) << "slot " << slot;
	}
}

TEST(Paths, TwoWorldsSteppedInTurnOnOneThreadEachEndOnItsOwnChecksum) {
	// #617: the searches' scratch is shared by every world on a thread and reset
	// by each search, so taking turns with a world searching other areas changes nothing.
	const auto hunter = [] {
		World w = level_world(three_rooms(), rules(true));
		step1(w); // wakes the hunter in room 0
		place(w, P, 6, 24);
		return w;
	};
	const auto court = [] {
		World w = make_world({"player", "grunt"});
		place(w, P, 6, -3);
		place(w, 1, 6, -9, 0, 1);
		return w;
	};
	World a = hunter();
	steps(a, 300);
	World b = court();
	steps(b, 300);
	World a2 = hunter();
	World b2 = court();
	for (int k = 0; k < 300; ++k) {
		step1(a2);
		step1(b2);
	}
	EXPECT_EQ(a2.checksum(), a.checksum());
	EXPECT_EQ(b2.checksum(), b.checksum());
}
