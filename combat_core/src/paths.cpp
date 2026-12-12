// Paths (#194, docs/gdd-dungeon.md "Rooms wake, monsters leash"): a free monster
// walks round rock, water and pillars to its target and, going home, to its
// spawn point. When nothing lies on the straight line it walks straight (the
// court's grunt, and most of a room). Otherwise it walks at a waypoint from an
// A* search on the walk grid (#622; rules.json paths.cell_m squares; a cell is
// blocked when the monster's pushbox centred there would touch a wall, a pillar
// or the ring), 8 neighbours in a fixed order, integer costs (a side 10, a corner
// 14) and an octile heuristic toward the goal, ties in a fixed order:
//   room graph   a level monster (from spawn_level, the hunter included): with
//                its target, or its spawn point going home, in another room, a
//                breadth-first search over the room graph (rooms whose boxes
//                share an edge, through the passages its body fits) gives the
//                next room; it searches that room and its own, toward the
//                target in it or else into the next room. In its own room, or
//                with the target in no room, it searches the room it stands in
//                plus paths.opening_m past its edges, through the openings.
//                #1275: a pack chases while it sees its target, so it follows
//                between rooms as the hunter always did
//   room-bound   any other monster: a court monster with no rooms searches the
//                whole grid; a spawn() monster in a level the room it is in,
//                plus paths.opening_m
// The waypoint is the farthest cell along the found path with a clear line from
// the monster, looking at most paths.lookahead_cells cells past the first step.
// If the target cannot be reached, the path ends at the reached cell nearest it
// (the search has then taken every cell of its area it can reach: bounded work);
// if that is where the monster stands, it waits there facing the target ("parked").
//
// ActorState keeps the plan (state.h): brain_plan the waypoint cell + 1 (0 =
// none, walking straight), brain_step the target's cell + 1 when it was planned,
// brain_aux 1 when parked. It re-plans with no waypoint, on ticks where (tick +
// its actor slot) % paths.replan_frames is 0 (#617: the slots spread the
// periodic re-plans over replan_frames ticks instead of every monster searching
// on one), and on reaching the waypoint (unless parked). A target changing cell
// waits for the slot's tick (#622: every hunter of a walking player re-planned
// on the tick it crossed a cell, most of a slow tick's searches), so a plan
// follows a moving target at most replan_frames ticks late; with a clear line
// the monster walks straight at the target itself. Nothing else is kept between
// ticks: the searches' scratch (SearchScratch below) is never read where this
// search has not written it.
#include "combat/world.h"

#include "combat/geometry.h"
#include "combat/path_stats.h"

#include "internal.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <string>
#include <type_traits>
#include <vector>

namespace combat {

using namespace detail;

namespace {

// The straight-line and waypoint tests use the pushbox less this, so a body
// already pressed against a wall (exactly at its radius) still sees along it.
constexpr Real kLineSlack = Real(0.05);
constexpr Real kEdgeEps = Real(1e-3); // two room edges this close are one shared edge
// A level of storeys (#739) lays its floors side by side, so its grid spans them all: Weeping Falls' five are about
// 4.7 million cells of 0.5 m (9.5 MB of clearance). The cap keeps a broken level from asking for much more.
constexpr Real kMaxGridCells = Real(1 << 23);

// The 8 neighbours, in this order: the four sides (north first, clockwise), then the corners.
constexpr int kStepX[8] = {0, 1, 0, -1, 1, 1, -1, -1};
constexpr int kStepZ[8] = {-1, 0, 1, 0, -1, 1, 1, -1};

// A step's cost: a side 10, a corner 14 (about 10 x sqrt 2), integers compared exactly (#622).
constexpr int32_t kSideCost = 10;
constexpr int32_t kCornerCost = 14;

// The octile cost of dx columns and dz rows with no rock: the corners first, then the sides.
int32_t octile(int dx, int dz) {
	const int32_t ax = dx < 0 ? -dx : dx;
	const int32_t az = dz < 0 ? -dz : dz;
	return kSideCost * std::max(ax, az) + (kCornerCost - kSideCost) * std::min(ax, az);
}

// A cell in plan_waypoint's queue: g the cost from the start when it was queued, the cell, its column and row.
struct SearchNode {
	int32_t g;
	int32_t cell;
	int32_t ix;
	int32_t iz;
};

// plan_waypoint's queue is a bucket per f = g + heuristic, in a ring (#622). A step changes g by a side or a
// corner cost and the heuristic by at most as much (it is consistent), so a queued cell's f is never below the
// f being taken and at most two corner costs above it: every queued f fits one turn of the ring. The lowest f
// is taken first; within one f the cell queued last (a stack), a fixed order on every platform.
constexpr int kBuckets = 32;
static_assert(kBuckets > 2 * kCornerCost, "the ring holds every f a search can have queued at once");

// Takes the next stamp for `marks` (grown to n, new entries 0): no entry holds it
// yet, so every entry reads as unmarked without a fill. When the count wraps,
// the marks are cleared once and the count starts again at 1.
uint32_t next_stamp(uint32_t &count, std::vector<uint32_t> &marks, size_t n) {
	if (marks.size() < n) {
		marks.resize(n, 0);
	}
	if (++count == 0) {
		std::fill(marks.begin(), marks.end(), 0);
		count = 1;
	}
	return count;
}

// The searches' working vectors (#617), kept between calls so a search allocates
// only when an area is larger than any before it on this thread. Nothing passes
// from one search, world or tick to the next: no state, no checksum. A search
// clears its queue and path, and marks the cells it visits with its own stamp
// (#622: one per walk-grid cell, so it fills nothing; a cell's parent is read
// only when the cell holds the search's stamp, so only after this search wrote
// it). line_clear marks the level items it has tested the same way. One per
// thread, so worlds stepped on different threads share none.
struct SearchScratch {
	std::vector<int32_t> room_parent; // next_room's
	std::vector<int32_t> room_queue;
	std::vector<uint32_t> stamp;      // plan_waypoint's, one per walk-grid cell
	std::vector<int32_t> parent;      // read only where stamp is this search's
	std::vector<int32_t> cost;        // likewise: the cheapest cost from the start found so far
	uint32_t searches = 0;
	std::vector<SearchNode> buckets[kBuckets];
	std::vector<int32_t> path;
	std::vector<uint32_t> item_stamp; // line_clear's, one per level item
	uint32_t lines = 0;

	// The stamp for a new search on a grid of n cells.
	uint32_t next_search(size_t n) {
		if (parent.size() < n) {
			parent.resize(n);
			cost.resize(n);
		}
		return next_stamp(searches, stamp, n);
	}
};

// Made on a thread's first search and never destroyed (#1832): a thread_local with a destructor runs it from the
// DLL's TLS callback at process exit under MinGW, after the runtime has freed the thread's TLS block, and Windows
// Godot crashed on every quit after monsters had searched (0xC0000005). A pointer registers no destructor; the OS
// takes the memory back at exit. A thread that ends earlier leaks its scratch: the game steps the sim on one thread.
SearchScratch &search_scratch() {
	thread_local SearchScratch *scratch = nullptr;
	if (scratch == nullptr) {
		scratch = new SearchScratch();
	}
	return *scratch;
}

// Calls f(item) for each level item listed in an index cell that the band within m
// of the XZ segment (x0, z0)-(x1, z1) reaches, each item once, in no set order,
// until f returns true; returns whether it did (#622). Row by row it visits only
// the cells beside the segment's own stretch of that row, not its whole box (a
// long diagonal line's box is mostly cells far from it). Every point within m of
// the segment lies in a visited cell, and an item within its radius plus m of the
// segment lists itself in a cell holding such a point (the index's reach boxes,
// with kIndexEps to spare for rounding), so f sees every item it could accept.
template <class F>
bool any_item_beside(const LevelIndex &g, Real x0, Real z0, Real x1, Real z1, Real m, F f) {
	const Real lo_x = std::min(x0, x1);
	const Real hi_x = std::max(x0, x1);
	const Real lo_z = std::min(z0, z1);
	const Real hi_z = std::max(z0, z1);
	const IndexCells q = index_cells(g, lo_x - m, lo_z - m, hi_x + m, hi_z + m);
	SearchScratch &sc = search_scratch();
	const uint32_t line = next_stamp(sc.lines, sc.item_stamp, g.item_cells.size() / 4);
	uint32_t *tested = sc.item_stamp.data();
	const Real dz = z1 - z0;
	for (int iz = q.iz0; iz <= q.iz1; ++iz) {
		// The segment's stretch within m of this row (in z), and its x span (all of it when it runs along x).
		const Real row_z = g.origin_z + Real(iz) * g.cell_m;
		const Real za = std::max(lo_z, row_z - m);
		const Real zb = std::min(hi_z, row_z + g.cell_m + m);
		if (za > zb) {
			continue;
		}
		Real xa = lo_x;
		Real xb = hi_x;
		if (dz != 0) {
			const Real ua = x0 + (x1 - x0) * ((za - z0) / dz);
			const Real ub = x0 + (x1 - x0) * ((zb - z0) / dz);
			xa = std::max(lo_x, std::min(ua, ub));
			xb = std::min(hi_x, std::max(ua, ub));
		}
		const IndexCells row = index_cells(g, xa - m, row_z, xb + m, row_z);
		const int ix1 = std::min(row.ix1, q.ix1);
		for (int ix = std::max(row.ix0, q.ix0); ix <= ix1; ++ix) {
			const int cell = iz * g.nx + ix;
			for (int32_t k = g.cell_first[cell]; k < g.cell_first[cell + 1]; ++k) {
				const int32_t item = g.items[k];
				if (tested[item] == line) {
					continue;
				}
				tested[item] = line;
				if (f(item)) {
					return true;
				}
			}
		}
	}
	return false;
}

int mm_up(Real m) {
	return static_cast<int>(std::ceil(m * Real(1000)));
}

// An inclusive box of grid cells; empty when ix1 < ix0 or iz1 < iz0.
struct CellBox {
	int ix0 = 0;
	int iz0 = 0;
	int ix1 = -1;
	int iz1 = -1;
	bool contains(int ix, int iz) const { return ix >= ix0 && ix <= ix1 && iz >= iz0 && iz <= iz1; }
	bool empty() const { return ix1 < ix0 || iz1 < iz0; }
};

CellBox whole(const WalkGrid &g) {
	return CellBox{0, 0, g.nx - 1, g.nz - 1};
}

// The cells inside a room's box (a cell belongs to it when the box covers most
// of it), grown by `margin` cells on every side, clipped to the grid.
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

// A passage between two rooms is open to a body when some cell pair across
// their shared edge has room for it on both sides.
bool link_open(const WalkGrid &g, const RoomLink &l, int r_mm) {
	for (int k = 0; k < l.count; ++k) {
		if (fits(g, l.a_cell + k * l.stride, r_mm) && fits(g, l.b_cell + k * l.stride, r_mm)) {
			return true;
		}
	}
	return false;
}

// The first room after `from` on a shortest room-graph route to `to` (links in
// file order), or -1 when no open passages join them.
int next_room(const WalkGrid &g, int room_count, int from, int to, int r_mm) {
	++path_stats().room_searches;
	SearchScratch &sc = search_scratch();
	std::vector<int32_t> &parent = sc.room_parent;
	std::vector<int32_t> &queue = sc.room_queue;
	parent.assign(static_cast<size_t>(room_count), -2);
	queue.clear();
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

// Lowers a cell's clearance to d metres (stored in whole millimetres, rounded down).
void lower_clear(WalkGrid &g, int cell, Real d) {
	const Real mm = std::floor(d * Real(1000));
	const int v = mm < -WalkGrid::kClearCapMm ? -WalkGrid::kClearCapMm : static_cast<int>(mm);
	if (v < g.clear_mm[cell]) {
		g.clear_mm[cell] = static_cast<int16_t>(v);
	}
}

// Every cell whose centre lies within the cap of the box [x0, x1] x [z0, z1]
// gets dist(centre) as a clearance candidate.
template <class Dist>
void lower_near(WalkGrid &g, Real x0, Real z0, Real x1, Real z1, Dist dist) {
	const Real cap = Real(WalkGrid::kClearCapMm) / Real(1000);
	const int ix0 = std::max(0, static_cast<int>(std::floor((x0 - cap - g.origin_x) / g.cell_m)));
	const int iz0 = std::max(0, static_cast<int>(std::floor((z0 - cap - g.origin_z) / g.cell_m)));
	const int ix1 = std::min(g.nx - 1, static_cast<int>(std::floor((x1 + cap - g.origin_x) / g.cell_m)));
	const int iz1 = std::min(g.nz - 1, static_cast<int>(std::floor((z1 + cap - g.origin_z) / g.cell_m)));
	for (int iz = iz0; iz <= iz1; ++iz) {
		for (int ix = ix0; ix <= ix1; ++ix) {
			const int cell = iz * g.nx + ix;
			Real cx = 0;
			Real cz = 0;
			g.centre(cell, cx, cz);
			lower_clear(g, cell, dist(cx, cz));
		}
	}
}

// Rooms whose boxes share an edge, each with the cell pairs across it.
void find_links(const ArenaDef &arena, WalkGrid &g) {
	const auto same = [](Real u, Real v) { return std::fabs(u - v) <= kEdgeEps; };
	const auto index = [&](Real v, Real origin) { return static_cast<int>(std::lround((v - origin) / g.cell_m)); };
	for (size_t a = 0; a < arena.rooms.size(); ++a) {
		for (size_t b = a + 1; b < arena.rooms.size(); ++b) {
			const RoomDef &A = arena.rooms[a];
			const RoomDef &B = arena.rooms[b];
			RoomLink l;
			l.a = static_cast<int>(a);
			l.b = static_cast<int>(b);
			if (same(A.max_x, B.min_x) || same(B.max_x, A.min_x)) {
				// A north-south edge: one column either side, rows along the overlap.
				const bool a_west = same(A.max_x, B.min_x);
				const int east = index(a_west ? A.max_x : A.min_x, g.origin_x);
				const int iz0 = std::max(0, index(std::max(A.min_z, B.min_z), g.origin_z));
				const int iz1 = std::min(g.nz - 1, index(std::min(A.max_z, B.max_z), g.origin_z) - 1);
				if (east < 1 || east >= g.nx || iz1 < iz0) {
					continue;
				}
				l.a_cell = iz0 * g.nx + (a_west ? east - 1 : east);
				l.b_cell = iz0 * g.nx + (a_west ? east : east - 1);
				l.stride = g.nx;
				l.count = iz1 - iz0 + 1;
			} else if (same(A.max_z, B.min_z) || same(B.max_z, A.min_z)) {
				// An east-west edge: one row either side, columns along the overlap.
				const bool a_north = same(A.max_z, B.min_z);
				const int south = index(a_north ? A.max_z : A.min_z, g.origin_z);
				const int ix0 = std::max(0, index(std::max(A.min_x, B.min_x), g.origin_x));
				const int ix1 = std::min(g.nx - 1, index(std::min(A.max_x, B.max_x), g.origin_x) - 1);
				if (south < 1 || south >= g.nz || ix1 < ix0) {
					continue;
				}
				l.a_cell = (a_north ? south - 1 : south) * g.nx + ix0;
				l.b_cell = (a_north ? south : south - 1) * g.nx + ix0;
				l.stride = 1;
				l.count = ix1 - ix0 + 1;
			} else {
				continue;
			}
			g.links.push_back(l);
		}
	}
}

} // namespace

namespace detail {

// The waypoint cell for a body at s walking to (x, z), or -1 to walk straight
// at the point (it stands outside its search area, or already in the goal).
// parked: the path ends where it stands (the target cannot be reached).
int plan_waypoint(const GameData &data, const ActorState &s, Real x, Real z, bool &parked, PathTrace *trace) {
	parked = false;
	const WalkGrid &g = data.walk_grid;
	const ArenaDef &arena = data.arena;
	const Real r = data.kinds[s.kind].push_radius;
	const int r_mm = mm_up(r);
	const int start = g.cell_at(s.pos.x, s.pos.z);
	if (start < 0) {
		return -1;
	}
	const int margin = static_cast<int>(std::lround(data.rules.paths.opening_m / g.cell_m));
	CellBox area;
	CellBox goal_box; // the hunter's next room, when the target is beyond it
	CellBox from_box; // the hunter's own room, left out of goal_box
	if (arena.rooms.empty()) {
		area = whole(g);
	} else if (data.kinds[s.kind].player || s.wake != WAKE_NONE || (s.level_flags & LEVEL_NO_LEASH)) {
		const int cur = arena.room_at(s.pos.x, s.pos.z);
		if (cur < 0) {
			return -1;
		}
		const int to = arena.room_at(x, z);
		const int next =
				(to >= 0 && to != cur) ? next_room(g, static_cast<int>(arena.rooms.size()), cur, to, r_mm) : -1;
		if (next < 0) {
			area = room_cells(g, arena.rooms[cur], margin);
		} else {
			from_box = room_cells(g, arena.rooms[cur], 0);
			area = merge(from_box, room_cells(g, arena.rooms[next], 0));
			if (next != to) {
				goal_box = room_cells(g, arena.rooms[next], 0);
			}
		}
	} else {
		const int room = s.home_room >= 0 ? s.home_room : arena.room_at(s.pos.x, s.pos.z);
		if (room < 0) {
			return -1;
		}
		area = room_cells(g, arena.rooms[room], margin);
	}
	const int sx = start % g.nx;
	const int sz = start / g.nx;
	if (area.empty() || !area.contains(sx, sz)) {
		return -1;
	}
	// The target's cell, in grid coordinates even when it lies off the grid.
	const int tx = static_cast<int>(std::floor((x - g.origin_x) / g.cell_m));
	const int tz = static_cast<int>(std::floor((z - g.origin_z) / g.cell_m));
	const int goal = (goal_box.empty() && area.contains(tx, tz)) ? tz * g.nx + tx : -1;
	const auto is_goal = [&](int ix, int iz) {
		if (!goal_box.empty()) {
			return goal_box.contains(ix, iz) && !from_box.contains(ix, iz);
		}
		return iz * g.nx + ix == goal;
	};
	// The heuristic: the octile cost to the goal cell, or to the next room's box (every goal cell lies in it), so
	// never more than the true cost. With no goal in the area the search takes every cell it can reach anyway.
	const auto heuristic = [&](int ix, int iz) -> int32_t {
		if (!goal_box.empty()) {
			return octile(std::max({goal_box.ix0 - ix, ix - goal_box.ix1, 0}),
					std::max({goal_box.iz0 - iz, iz - goal_box.iz1, 0}));
		}
		return goal >= 0 ? octile(ix - tx, iz - tz) : 0;
	};
	// The start and the goal cell count as free: a body pressed against rock, a target beside it.
	const int16_t *clear = g.clear_mm.data();
	const auto open = [&](int cell) { return cell == start || cell == goal || clear[cell] >= r_mm; };
	const int w = area.ix1 - area.ix0 + 1;
	const int h = area.iz1 - area.iz0 + 1;
	SearchScratch &sc = search_scratch();
	const uint32_t search = sc.next_search(g.clear_mm.size());
	uint32_t *stamp = sc.stamp.data();
	int32_t *parent = sc.parent.data();
	int32_t *cost = sc.cost.data();
	std::vector<SearchNode> *buckets = sc.buckets;
	for (int b = 0; b < kBuckets; ++b) {
		buckets[b].clear();
	}
	stamp[start] = search;
	parent[start] = -1;
	cost[start] = 0;
	int32_t f_now = heuristic(sx, sz);
	buckets[f_now % kBuckets].push_back(SearchNode{0, start, sx, sz});
	size_t queued = 1;
	int found = -1;
	int best = start;
	int64_t best_d2 = INT64_MAX;
	uint64_t taken = 0;
	while (queued > 0) {
		while (buckets[f_now % kBuckets].empty()) {
			++f_now;
		}
		std::vector<SearchNode> &bucket = buckets[f_now % kBuckets];
		const SearchNode cur = bucket.back();
		bucket.pop_back();
		--queued;
		if (cur.g != cost[cur.cell]) {
			continue; // a stale entry: the cell was reached more cheaply after it was queued
		}
		++taken;
		if (is_goal(cur.ix, cur.iz)) {
			found = cur.cell;
			break;
		}
		// The reached cell nearest the target, for a search that never reaches it (ties: the lower cell).
		const int64_t dx = cur.ix - tx;
		const int64_t dz = cur.iz - tz;
		const int64_t d2 = dx * dx + dz * dz;
		if (d2 < best_d2 || (d2 == best_d2 && cur.cell < best)) {
			best_d2 = d2;
			best = cur.cell;
		}
		for (int k = 0; k < 8; ++k) {
			const int nx = cur.ix + kStepX[k];
			const int nz = cur.iz + kStepZ[k];
			if (!area.contains(nx, nz)) {
				continue;
			}
			const int side_x = cur.cell + kStepX[k];     // (nx, iz)
			const int side_z = cur.cell + kStepZ[k] * g.nx; // (ix, nz)
			const int n = side_x + kStepZ[k] * g.nx;
			const int32_t ng = cur.g + (k < 4 ? kSideCost : kCornerCost);
			if ((stamp[n] == search && cost[n] <= ng) || !open(n)) {
				continue;
			}
			// A corner step needs both side cells free: no cutting round the end of a wall.
			if (k >= 4 && (!open(side_x) || !open(side_z))) {
				continue;
			}
			stamp[n] = search;
			parent[n] = cur.cell;
			cost[n] = ng;
			buckets[(ng + heuristic(nx, nz)) % kBuckets].push_back(SearchNode{ng, n, nx, nz});
			++queued;
		}
	}
	const int end = found >= 0 ? found : best;
	PathStats &ps = path_stats();
	ps.area_cells += static_cast<uint64_t>(w) * static_cast<uint64_t>(h);
	ps.cells_visited += taken;
	ps.unreached += found < 0 ? 1 : 0;
	if (trace != nullptr) {
		trace->end = end;
		trace->reached = found >= 0;
		trace->cost = cost[end];
	}
	if (end == start) {
		parked = found < 0;
		return parked ? start : -1;
	}
	std::vector<int32_t> &path = sc.path;
	path.clear();
	for (int c = end; c >= 0; c = parent[c]) {
		path.push_back(c);
	}
	// path runs from the end back to the start: the waypoint is the farthest cell
	// the body sees in a straight line (at least the first step), looking at most
	// paths.lookahead_cells cells past the first step.
	const Real r_line = r - kLineSlack;
	const size_t first = path.size() - 2;
	const size_t last = first > static_cast<size_t>(data.rules.paths.lookahead_cells)
			? first - static_cast<size_t>(data.rules.paths.lookahead_cells)
			: 0;
	int wp = path[first];
	for (size_t k = first; k-- > last;) {
		const int cell = path[k];
		Real cx = 0;
		Real cz = 0;
		g.centre(cell, cx, cz);
		++ps.walk_lines;
		if (!line_clear(data, r_line, s.pos.x, s.pos.z, cx, cz)) {
			break;
		}
		wp = cell;
	}
	if (trace != nullptr) {
		trace->path = path;
	}
	return wp;
}

} // namespace detail

int WalkGrid::cell_at(Real x, Real z) const {
	if (!built) {
		return -1;
	}
	const Real fx = std::floor((x - origin_x) / cell_m);
	const Real fz = std::floor((z - origin_z) / cell_m);
	if (!(fx >= 0 && fz >= 0 && fx < Real(nx) && fz < Real(nz))) {
		return -1;
	}
	return static_cast<int>(fz) * nx + static_cast<int>(fx);
}

void WalkGrid::centre(int cell, Real &x, Real &z) const {
	x = origin_x + (Real(cell % nx) + Real(0.5)) * cell_m;
	z = origin_z + (Real(cell / nx) + Real(0.5)) * cell_m;
}

namespace detail {

bool build_walk_grid(const GameData &data, WalkGrid &grid, std::string &err) {
	grid = WalkGrid{};
	const PathsDef &pd = data.rules.paths;
	const ArenaDef &arena = data.arena;
	if (!data.rules.loaded || !pd.enabled) {
		return true;
	}
	// The extent: the rooms, or with none the ring, the walls and the pillars.
	bool any = false;
	Real x0 = 0;
	Real z0 = 0;
	Real x1 = 0;
	Real z1 = 0;
	const auto add = [&](Real ax, Real az, Real bx, Real bz) {
		x0 = any ? std::min(x0, ax) : ax;
		z0 = any ? std::min(z0, az) : az;
		x1 = any ? std::max(x1, bx) : bx;
		z1 = any ? std::max(z1, bz) : bz;
		any = true;
	};
	if (!arena.rooms.empty()) {
		for (const RoomDef &room : arena.rooms) {
			add(room.min_x, room.min_z, room.max_x, room.max_z);
		}
	} else {
		if (arena.ring_radius > 0) {
			add(-arena.ring_radius, -arena.ring_radius, arena.ring_radius, arena.ring_radius);
		}
		for (const WallSegment &w : arena.segments) {
			add(std::min(w.ax, w.bx) - w.radius, std::min(w.az, w.bz) - w.radius, std::max(w.ax, w.bx) + w.radius,
					std::max(w.az, w.bz) + w.radius);
		}
		for (const PillarDef &p : arena.pillars) {
			add(p.x - p.radius, p.z - p.radius, p.x + p.radius, p.z + p.radius);
		}
	}
	if (!any) {
		return true;
	}
	for (const ActorKindDef &k : data.kinds) {
		if (k.brain.enabled && mm_up(k.push_radius) >= WalkGrid::kClearCapMm) {
			err = "link: kind \"" + k.name + "\" has a brain and a pushbox of " + std::to_string(k.push_radius) +
					" m, too wide for the walk grid (#194: under " + std::to_string(WalkGrid::kClearCapMm) + " mm)";
			return false;
		}
	}
	const Real c = pd.cell_m;
	grid.cell_m = c;
	grid.origin_x = std::floor(x0 / c) * c;
	grid.origin_z = std::floor(z0 / c) * c;
	const Real wx = std::max(Real(1), std::ceil((x1 - grid.origin_x) / c));
	const Real wz = std::max(Real(1), std::ceil((z1 - grid.origin_z) / c));
	if (wx * wz > kMaxGridCells) {
		err = "link: the walk grid (rules.json paths.cell_m " + std::to_string(c) + ") would hold more than " +
				std::to_string(static_cast<int>(kMaxGridCells)) + " cells";
		return false;
	}
	grid.nx = static_cast<int>(wx);
	grid.nz = static_cast<int>(wz);
	grid.clear_mm.assign(static_cast<size_t>(grid.nx) * grid.nz, static_cast<int16_t>(WalkGrid::kClearCapMm));
	if (arena.ring_radius > 0) {
		for (int cell = 0; cell < grid.nx * grid.nz; ++cell) {
			Real cx = 0;
			Real cz = 0;
			grid.centre(cell, cx, cz);
			lower_clear(grid, cell, arena.ring_radius - std::sqrt(cx * cx + cz * cz));
		}
	}
	for (const WallSegment &w : arena.segments) {
		lower_near(grid, std::min(w.ax, w.bx) - w.radius, std::min(w.az, w.bz) - w.radius,
				std::max(w.ax, w.bx) + w.radius, std::max(w.az, w.bz) + w.radius, [&](Real cx, Real cz) {
					return std::sqrt(point_segment_dist2(Vec3{cx, 0, cz}, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz})) -
							w.radius;
				});
	}
	for (const PillarDef &p : arena.pillars) {
		lower_near(grid, p.x - p.radius, p.z - p.radius, p.x + p.radius, p.z + p.radius, [&](Real cx, Real cz) {
			const Real dx = cx - p.x;
			const Real dz = cz - p.z;
			return std::sqrt(dx * dx + dz * dz) - p.radius;
		});
	}
	find_links(arena, grid);
	grid.built = true;
	return true;
}

bool line_clear(const GameData &data, Real r, Real x0, Real z0, Real x1, Real z1) {
	const ArenaDef &arena = data.arena;
	const LevelIndex &g = data.level_index;
	const Vec3 p{x0, 0, z0};
	const Vec3 q{x1, 0, z1};
	// One wall segment or pillar within r of the line (#596: through the level index, the full scan's answer).
	const auto near = [&](int32_t k) {
		const int32_t n = static_cast<int32_t>(arena.segments.size());
		if (k < n) {
			const WallSegment &w = arena.segments[k];
			const Real m = w.radius + r;
			return segment_segment_dist2(p, q, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz}) < m * m;
		}
		const PillarDef &c = arena.pillars[k - n];
		const Real m = c.radius + r;
		return point_segment_dist2(Vec3{c.x, 0, c.z}, p, q) < m * m;
	};
	if (g.built) {
		const Real m = std::fabs(r) + kIndexEps; // |r|: r - kLineSlack can be below 0
		if (any_item_beside(g, x0, z0, x1, z1, m, near)) {
			return false;
		}
	} else {
		const int32_t n_items = static_cast<int32_t>(arena.segments.size() + arena.pillars.size());
		for (int32_t k = 0; k < n_items; ++k) {
			if (near(k)) {
				return false;
			}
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

} // namespace detail

// Trivially destructible, so its thread_local registers no exit destructor (#1832, search_scratch above).
static_assert(std::is_trivially_destructible_v<PathStats>);

PathStats &path_stats() {
	thread_local PathStats stats;
	return stats;
}

// A free monster's walk toward (x, z) this tick: straight when the line is
// clear, else at its path's waypoint (re-planned as the header says), or, when
// parked, standing and facing the point. Returns whether the line was clear.
// The periodic re-plan falls on the ticks where (t + i) % replan_frames is 0:
// slot i's turn, so with N monsters about N / replan_frames search on a tick.
bool World::brain_walk_to(int i, Real x, Real z) {
	ActorState &s = state_.actors[i];
	const WalkGrid &g = data_.walk_grid;
	const Real r = data_.kinds[s.kind].push_radius;
	path_stats().straight_lines += g.built ? 1 : 0;
	if (!g.built || detail::line_clear(data_, r - kLineSlack, s.pos.x, s.pos.z, x, z)) {
		clear_path(s);
		steer_toward(i, x, z);
		return true;
	}
	const int goal = g.cell_at(x, z);
	const uint64_t t = state_.tick + 1;
	int wp = s.brain_plan - 1;
	PathStats &ps = path_stats();
	const bool no_plan = wp < 0 || wp >= g.nx * g.nz;
	const bool slot = (t + static_cast<uint64_t>(i)) % static_cast<uint64_t>(data_.rules.paths.replan_frames) == 0;
	bool replan = no_plan || slot || (data_.kinds[s.kind].player && s.brain_step != goal + 1);
	if (!replan && s.brain_aux == 0) {
		Real wx = 0;
		Real wz = 0;
		g.centre(wp, wx, wz);
		const Real dx = wx - s.pos.x;
		const Real dz = wz - s.pos.z;
		const Real reach = g.cell_m * Real(0.5);
		replan = dx * dx + dz * dz <= reach * reach;
	}
	if (replan) {
		++ps.searches;
		ps.by_no_plan += no_plan ? 1 : 0;
		ps.by_slot += !no_plan && slot ? 1 : 0;
		ps.by_reached += !no_plan && !slot ? 1 : 0;
		bool parked = false;
		wp = plan_waypoint(data_, s, x, z, parked);
		s.brain_plan = wp + 1;
		s.brain_step = goal + 1;
		s.brain_aux = parked ? 1 : 0;
	}
	if (wp < 0) {
		steer_toward(i, x, z);
		return false;
	}
	if (s.brain_aux != 0) {
		steer_toward(i, x, z);
		PendingInput *p = pending_for(i, t);
		if (p != nullptr) {
			p->move_z = 0;
		}
		return false;
	}
	Real wx = 0;
	Real wz = 0;
	g.centre(wp, wx, wz);
	steer_toward(i, wx, wz);
	return false;
}

} // namespace combat
