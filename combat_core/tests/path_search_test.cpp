// The path search (#622): plan_waypoint's A* finds a path as cheap as a plain Dijkstra search's (a side step 10, a
// corner 14) over the same area and free cells, every step legal (no cut corners); a search that cannot reach
// ends at the reached cell nearest the target, the plain search's; and its waypoint is the farthest path cell in
// sight by a full-scan line test (so line_clear through the level index too), looking at most
// paths.lookahead_cells past the first step. On the benchmark's floor and on the court.
#include "test_util.h"

#include "../cli/bench_level.h"
#include "../src/internal.h"

#include "combat/geometry.h"
#include "combat/path_stats.h"
#include "repo_dir.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <queue>
#include <sstream>
#include <utility>
#include <vector>

namespace combat::test {
namespace {

// ---------------------------------------------------------------------------
// The reference.

constexpr Real kLineSlack = Real(0.05);
constexpr int kStepX[8] = {0, 1, 0, -1, 1, 1, -1, -1};
constexpr int kStepZ[8] = {-1, 0, 1, 0, -1, 1, 1, -1};

struct CellBox {
	int ix0 = 0;
	int iz0 = 0;
	int ix1 = -1;
	int iz1 = -1;
	bool contains(int ix, int iz) const { return ix >= ix0 && ix <= ix1 && iz >= iz0 && iz <= iz1; }
	bool empty() const { return ix1 < ix0 || iz1 < iz0; }
};

CellBox room_cells(const WalkGrid &g, const RoomDef &room, int margin) {
	CellBox b;
	b.ix0 = static_cast<int>(std::lround((room.min_x - g.origin_x) / g.cell_m)) - margin;
	b.iz0 = static_cast<int>(std::lround((room.min_z - g.origin_z) / g.cell_m)) - margin;
	b.ix1 = static_cast<int>(std::lround((room.max_x - g.origin_x) / g.cell_m)) - 1 + margin;
	b.iz1 = static_cast<int>(std::lround((room.max_z - g.origin_z) / g.cell_m)) - 1 + margin;
	b.ix0 = std::max(b.ix0, 0);
	b.iz0 = std::max(b.iz0, 0);
	b.ix1 = std::min(b.ix1, g.nx - 1);
	b.iz1 = std::min(b.iz1, g.nz - 1);
	return b;
}

CellBox merge(const CellBox &a, const CellBox &b) {
	return CellBox{std::min(a.ix0, b.ix0), std::min(a.iz0, b.iz0), std::max(a.ix1, b.ix1), std::max(a.iz1, b.iz1)};
}

bool fits(const WalkGrid &g, int cell, int r_mm) {
	return g.clear_mm[cell] >= r_mm;
}

bool link_open(const WalkGrid &g, const RoomLink &l, int r_mm) {
	for (int k = 0; k < l.count; ++k) {
		if (fits(g, l.a_cell + k * l.stride, r_mm) && fits(g, l.b_cell + k * l.stride, r_mm)) {
			return true;
		}
	}
	return false;
}

int next_room(const WalkGrid &g, int room_count, int from, int to, int r_mm) {
	std::vector<int32_t> parent(static_cast<size_t>(room_count), -2);
	std::vector<int32_t> queue;
	parent[from] = -1;
	queue.push_back(from);
	for (size_t head = 0; head < queue.size(); ++head) {
		const int u = queue[head];
		if (u == to) {
			int v = to;
			while (parent[v] != from) {
				v = parent[v];
			}
			return v;
		}
		for (const RoomLink &l : g.links) {
			const int v = l.a == u ? l.b : (l.b == u ? l.a : -1);
			if (v < 0 || parent[v] != -2 || !link_open(g, l, r_mm)) {
				continue;
			}
			parent[v] = u;
			queue.push_back(v);
		}
	}
	return -1;
}

bool scan_line_clear(const ArenaDef &arena, Real r, Real x0, Real z0, Real x1, Real z1) {
	const Vec3 p{x0, 0, z0};
	const Vec3 q{x1, 0, z1};
	for (const WallSegment &w : arena.segments) {
		const Real m = w.radius + r;
		if (segment_segment_dist2(p, q, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz}) < m * m) {
			return false;
		}
	}
	for (const PillarDef &c : arena.pillars) {
		const Real m = c.radius + r;
		if (point_segment_dist2(Vec3{c.x, 0, c.z}, p, q) < m * m) {
			return false;
		}
	}
	if (arena.ring_radius > 0) {
		const Real lim = arena.ring_radius - r;
		if (x0 * x0 + z0 * z0 > lim * lim || x1 * x1 + z1 * z1 > lim * lim) {
			return false;
		}
	}
	return true;
}

// The reference search: plan_waypoint's area, goal and free cells, searched by a plain Dijkstra (no heuristic,
// a side step 10, a corner 14): the cheapest cost to each cell it reaches.
struct Reference {
	bool searched = false; // false: plan_waypoint walks straight without searching
	CellBox area;
	CellBox goal_box;
	CellBox from_box;
	int start = -1;
	int goal = -1;
	int tx = 0;
	int tz = 0;
	int r_mm = 0;
	bool reached = false;
	int32_t cost = 0;     // the cheapest goal cell's, when reached
	int best = -1;        // else the reached cell nearest the target (ties: the lower cell)
	uint64_t taken = 0;   // cells taken from the queue up to the first goal (or all of them)
	std::vector<int32_t> dist; // by cell index in the area, -1 unreached so far

	bool is_goal(const WalkGrid &g, int ix, int iz) const {
		if (!goal_box.empty()) {
			return goal_box.contains(ix, iz) && !from_box.contains(ix, iz);
		}
		return iz * g.nx + ix == goal;
	}
	bool open(const WalkGrid &g, int cell) const { return cell == start || cell == goal || fits(g, cell, r_mm); }
};

Reference reference_search(const GameData &data, const ActorState &s, Real x, Real z) {
	Reference ref;
	const WalkGrid &g = data.walk_grid;
	const ArenaDef &arena = data.arena;
	ref.r_mm = static_cast<int>(std::ceil(data.kinds[s.kind].push_radius * Real(1000)));
	ref.start = g.cell_at(s.pos.x, s.pos.z);
	if (ref.start < 0) {
		return ref;
	}
	const int margin = static_cast<int>(std::lround(data.rules.paths.opening_m / g.cell_m));
	if (arena.rooms.empty()) {
		ref.area = CellBox{0, 0, g.nx - 1, g.nz - 1};
	} else if (s.level_flags & LEVEL_NO_LEASH) {
		const int cur = arena.room_at(s.pos.x, s.pos.z);
		if (cur < 0) {
			return ref;
		}
		const int to = arena.room_at(x, z);
		const int next =
				(to >= 0 && to != cur) ? next_room(g, static_cast<int>(arena.rooms.size()), cur, to, ref.r_mm) : -1;
		if (next < 0) {
			ref.area = room_cells(g, arena.rooms[cur], margin);
		} else {
			ref.from_box = room_cells(g, arena.rooms[cur], 0);
			ref.area = merge(ref.from_box, room_cells(g, arena.rooms[next], 0));
			if (next != to) {
				ref.goal_box = room_cells(g, arena.rooms[next], 0);
			}
		}
	} else {
		const int room = s.home_room >= 0 ? s.home_room : arena.room_at(s.pos.x, s.pos.z);
		if (room < 0) {
			return ref;
		}
		ref.area = room_cells(g, arena.rooms[room], margin);
	}
	const int sx = ref.start % g.nx;
	const int sz = ref.start / g.nx;
	if (ref.area.empty() || !ref.area.contains(sx, sz)) {
		return ref;
	}
	ref.searched = true;
	ref.tx = static_cast<int>(std::floor((x - g.origin_x) / g.cell_m));
	ref.tz = static_cast<int>(std::floor((z - g.origin_z) / g.cell_m));
	ref.goal = (ref.goal_box.empty() && ref.area.contains(ref.tx, ref.tz)) ? ref.tz * g.nx + ref.tx : -1;
	const CellBox &area = ref.area;
	const int w = area.ix1 - area.ix0 + 1;
	const int h = area.iz1 - area.iz0 + 1;
	const auto local = [&](int cell) { return (cell / g.nx - area.iz0) * w + (cell % g.nx - area.ix0); };
	ref.dist.assign(static_cast<size_t>(w) * h, -1);
	using Entry = std::pair<int32_t, int32_t>; // cost, cell
	std::priority_queue<Entry, std::vector<Entry>, std::greater<Entry>> queue;
	ref.dist[local(ref.start)] = 0;
	queue.push({0, ref.start});
	int64_t best_d2 = INT64_MAX;
	while (!queue.empty()) {
		const auto [d, cell] = queue.top();
		queue.pop();
		if (d != ref.dist[local(cell)]) {
			continue;
		}
		const int ix = cell % g.nx;
		const int iz = cell / g.nx;
		++ref.taken;
		if (ref.is_goal(g, ix, iz)) {
			ref.reached = true;
			ref.cost = d;
			break;
		}
		const int64_t dx = ix - ref.tx;
		const int64_t dz = iz - ref.tz;
		if (dx * dx + dz * dz < best_d2 || (dx * dx + dz * dz == best_d2 && cell < ref.best)) {
			best_d2 = dx * dx + dz * dz;
			ref.best = cell;
		}
		for (int k = 0; k < 8; ++k) {
			const int nx = ix + kStepX[k];
			const int nz = iz + kStepZ[k];
			if (!area.contains(nx, nz)) {
				continue;
			}
			const int n = nz * g.nx + nx;
			if (!ref.open(g, n) || (k >= 4 && (!ref.open(g, iz * g.nx + nx) || !ref.open(g, nz * g.nx + ix)))) {
				continue;
			}
			const int32_t nd = d + (k < 4 ? 10 : 14);
			if (ref.dist[local(n)] < 0 || nd < ref.dist[local(n)]) {
				ref.dist[local(n)] = nd;
				queue.push({nd, n});
			}
		}
	}
	return ref;
}

// ---------------------------------------------------------------------------

int kind_id(const GameData &data, const std::string &name) {
	for (size_t k = 0; k < data.kinds.size(); ++k) {
		if (data.kinds[k].name == name) {
			return static_cast<int>(k);
		}
	}
	return -1;
}

// How often each answer came up, so both searches were held to every branch, and the cells each took.
struct Answers {
	int waypoint = 0;
	int straight = 0;
	int parked = 0;
	int capped = 0;           // waypoints the look-ahead cap stopped short of a farther visible cell
	uint64_t astar_cells = 0; // cells A* took from its queue, in searches that reach a goal
	uint64_t plain_cells = 0; // cells the plain search took up to its first goal, likewise
};

// One search from (x0, z0) to (x1, z1) by plan_waypoint (A*) and by the reference, failing the test where A*'s
// path is not a legal cheapest one or its waypoint not the capped walk's along it.
void expect_cheapest(const GameData &data, ActorState &s, Real x0, Real z0, Real x1, Real z1, Answers &n, int query) {
	s.pos = Vec3{x0, 0, z0};
	const WalkGrid &g = data.walk_grid;
	bool parked = false;
	detail::PathTrace trace;
	const uint64_t before = path_stats().cells_visited;
	const int wp = detail::plan_waypoint(data, s, x1, z1, parked, &trace);
	const Reference ref = reference_search(data, s, x1, z1);
	const auto where = [&] {
		std::ostringstream o;
		o << "query " << query << ": (" << x0 << ", " << z0 << ") to (" << x1 << ", " << z1 << "), flags "
		  << s.level_flags << ", home room " << s.home_room;
		return o.str();
	};
	if (!ref.searched) {
		ASSERT_EQ(wp, -1) << where();
		ASSERT_EQ(trace.end, -1) << where();
		++n.straight;
		return;
	}
	if (ref.reached) { // a search that cannot reach takes every cell it can reach, either way
		n.astar_cells += path_stats().cells_visited - before;
		n.plain_cells += ref.taken;
	}
	ASSERT_EQ(trace.reached, ref.reached) << where();
	if (ref.reached) {
		ASSERT_TRUE(ref.is_goal(g, trace.end % g.nx, trace.end / g.nx)) << where();
		ASSERT_EQ(trace.cost, ref.cost) << where();
	} else {
		ASSERT_EQ(trace.end, ref.best) << where();
	}
	if (trace.end == ref.start) {
		ASSERT_EQ(parked, !ref.reached) << where();
		ASSERT_EQ(wp, parked ? ref.start : -1) << where();
		n.parked += parked ? 1 : 0;
		n.straight += parked ? 0 : 1;
		return;
	}
	// The path: from the end back to the start, each step a legal one, its costs summing to the trace's.
	ASSERT_GE(trace.path.size(), 2u) << where();
	ASSERT_EQ(trace.path.front(), trace.end) << where();
	ASSERT_EQ(trace.path.back(), ref.start) << where();
	int32_t cost = 0;
	for (size_t k = trace.path.size() - 1; k > 0; --k) {
		const int a = trace.path[k];
		const int b = trace.path[k - 1];
		const int dx = b % g.nx - a % g.nx;
		const int dz = b / g.nx - a / g.nx;
		ASSERT_TRUE(std::abs(dx) <= 1 && std::abs(dz) <= 1 && (dx != 0 || dz != 0)) << where();
		ASSERT_TRUE(ref.area.contains(b % g.nx, b / g.nx) && ref.open(g, b)) << where();
		if (dx != 0 && dz != 0) {
			ASSERT_TRUE(ref.open(g, a + dx) && ref.open(g, a + dz * g.nx)) << where() << ": a cut corner";
		}
		cost += (dx != 0 && dz != 0) ? 14 : 10;
	}
	ASSERT_EQ(cost, trace.cost) << where();
	// The waypoint: the farthest path cell in sight (the full scan's line test), at most lookahead_cells past the
	// first step.
	const Real r_line = data.kinds[s.kind].push_radius - kLineSlack;
	const size_t first = trace.path.size() - 2;
	const size_t lookahead = static_cast<size_t>(data.rules.paths.lookahead_cells);
	const size_t last = first > lookahead ? first - lookahead : 0;
	int expect = trace.path[first];
	size_t k = first;
	while (k-- > last) {
		Real cx = 0;
		Real cz = 0;
		g.centre(trace.path[k], cx, cz);
		if (!scan_line_clear(data.arena, r_line, x0, z0, cx, cz)) {
			break;
		}
		expect = trace.path[k];
	}
	if (k + 1 == last && last > 0) {
		Real cx = 0;
		Real cz = 0;
		g.centre(trace.path[last - 1], cx, cz);
		n.capped += scan_line_clear(data.arena, r_line, x0, z0, cx, cz) ? 1 : 0;
	}
	ASSERT_FALSE(parked) << where();
	ASSERT_EQ(wp, expect) << where();
	++n.waypoint;
}

constexpr int kRooms = 15;
constexpr int kQueries = 3000;

TEST(PathSearch, AStarFindsACheapestPathAndItsCappedWaypointOnTheBenchFloor) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	const bench_level::Level lv = bench_level::make_level(kRooms, 1, 0, 1);
	ASSERT_TRUE(w.load_arena(bench_level::level_json(lv, kRooms, w.data().arena.gravity), err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	const GameData &data = w.data();
	ASSERT_TRUE(data.walk_grid.built);
	ASSERT_TRUE(data.level_index.built);
	const int grunt = kind_id(data, "grunt");
	ASSERT_GE(grunt, 0);
	const double span = std::ceil(std::sqrt(double(kRooms))) * bench_level::kCell;
	const int room_count = static_cast<int>(data.arena.rooms.size());
	bench_level::Rng rng(622);
	Answers hunter;
	Answers bound;
	for (int i = 0; i < kQueries; ++i) {
		// The hunter (any room to any point: its own room, the next, or farther) and a room-bound monster.
		ActorState s{};
		s.kind = grunt;
		const bool no_leash = (i & 1) == 0;
		s.level_flags = no_leash ? LEVEL_NO_LEASH : 0;
		s.home_room = no_leash ? -1 : static_cast<int32_t>(rng.next() % static_cast<uint32_t>(room_count));
		Real x0 = 0;
		Real z0 = 0;
		if (no_leash) {
			x0 = static_cast<Real>(rng.range(0, span));
			z0 = static_cast<Real>(rng.range(0, span));
		} else {
			const RoomDef &room = data.arena.rooms[s.home_room];
			x0 = static_cast<Real>(rng.range(room.min_x - 1, room.max_x + 1));
			z0 = static_cast<Real>(rng.range(room.min_z - 1, room.max_z + 1));
		}
		// The target: near (within a room's width), or anywhere on the floor and a little past it.
		Real x1 = 0;
		Real z1 = 0;
		if (rng.next() & 1u) {
			x1 = static_cast<Real>(x0 + rng.range(-bench_level::kCell, bench_level::kCell));
			z1 = static_cast<Real>(z0 + rng.range(-bench_level::kCell, bench_level::kCell));
		} else {
			x1 = static_cast<Real>(rng.range(-4, span + 4));
			z1 = static_cast<Real>(rng.range(-4, span + 4));
		}
		expect_cheapest(data, s, x0, z0, x1, z1, no_leash ? hunter : bound, i);
		if (HasFatalFailure()) {
			return;
		}
	}
	EXPECT_GT(hunter.waypoint, kQueries / 10);
	EXPECT_GT(hunter.straight, 0);
	EXPECT_GT(bound.waypoint, kQueries / 10);
	EXPECT_GT(bound.straight, 0);
	EXPECT_GT(hunter.capped + bound.capped, 0);
	// The heuristic's point: to a goal it can reach, A* takes well under half the cells the plain search does.
	EXPECT_LT(2 * (hunter.astar_cells + bound.astar_cells), hunter.plain_cells + bound.plain_cells);
}

TEST(PathSearch, AStarFindsACheapestPathAndItsCappedWaypointOnTheCourt) {
	// No rooms: the whole grid, the ring and the court's pillar.
	World w = make_world({"player", "grunt"});
	std::string err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	const GameData &data = w.data();
	ASSERT_TRUE(data.walk_grid.built);
	ASSERT_TRUE(data.arena.rooms.empty());
	const int grunt = kind_id(data, "grunt");
	ASSERT_GE(grunt, 0);
	const Real ring = data.arena.ring_radius > 0 ? data.arena.ring_radius : Real(12);
	bench_level::Rng rng(1622);
	Answers n;
	for (int i = 0; i < kQueries / 3; ++i) {
		ActorState s{};
		s.kind = grunt;
		const Real x0 = static_cast<Real>(rng.range(-ring, ring));
		const Real z0 = static_cast<Real>(rng.range(-ring, ring));
		const Real x1 = static_cast<Real>(rng.range(-ring - 2, ring + 2));
		const Real z1 = static_cast<Real>(rng.range(-ring - 2, ring + 2));
		expect_cheapest(data, s, x0, z0, x1, z1, n, i);
		if (HasFatalFailure()) {
			return;
		}
	}
	EXPECT_GT(n.waypoint, kQueries / 10); // the whole grid holds every start and goal: no straight answers here
}

} // namespace
} // namespace combat::test
