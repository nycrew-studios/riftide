// The level (#187): bodies against rock, water and the ring; hits blocked by
// rock; which room holds a point. The loader is load_arena_json (data.cpp).
#include "combat/world.h"

#include "combat/geometry.h"

#include "internal.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <limits>
#include <vector>

namespace combat {

using namespace detail;

namespace {

// Pushes the point (x, z) out of the disc of radius min_d around (cx, cz), the
// shortest way, or along (nx, nz) when it sits on its centre. False if it was
// outside it.
bool push_out(Real &x, Real &z, Real cx, Real cz, Real min_d, Real nx, Real nz) {
	Real dx = x - cx;
	Real dz = z - cz;
	const Real d2 = dx * dx + dz * dz;
	if (d2 >= min_d * min_d) {
		return false;
	}
	Real d = std::sqrt(d2);
	if (d < Real(1e-6)) {
		dx = nx;
		dz = nz;
		d = 1;
	}
	x = cx + dx / d * min_d;
	z = cz + dz / d * min_d;
	return true;
}

// Out of a thick segment: away from its closest point, so a body walking into
// a rock face slides along it. On the line itself, out to the segment's left.
bool push_out(Real &x, Real &z, const WallSegment &w, Real r) {
	const Vec3 c = closest_on_segment(Vec3{x, 0, z}, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz});
	Real nx = -(w.bz - w.az);
	Real nz = w.bx - w.ax;
	const Real len = std::sqrt(nx * nx + nz * nz);
	if (len > Real(1e-6)) {
		nx /= len;
		nz /= len;
	} else {
		nx = 1;
		nz = 0;
	}
	return push_out(x, z, c.x, c.z, w.radius + r, nx, nz);
}

// Item k of the level index (a wall segment, then a pillar), pushed against.
// A wall pushes a body unless it is a low wall (#1278) the feet are over, or a low wall the body sits exactly on
// (its line or its end: no side to push it to, where full walls on the 0.5 m grid often hold a body; pushed "to the
// left" it could leave the ground).
bool wall_pushes(const WallSegment &w, Real x, Real z, Real feet) {
	if (w.top_y >= kWallNoTop) {
		return true;
	}
	const Vec3 c = closest_on_segment(Vec3{x, 0, z}, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz});
	return feet < w.top_y && (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) >= Real(1e-12);
}

bool push_item(const ArenaDef &arena, int32_t k, Real r, Real &x, Real &z, bool gate_open, Real feet) {
	const int32_t n = static_cast<int32_t>(arena.segments.size());
	if (k < n) {
		const WallSegment &wall = arena.segments[k];
		return !(gate_open && wall.keeper_gate) && wall_pushes(wall, x, z, feet) && push_out(x, z, wall, r);
	}
	const PillarDef &p = arena.pillars[k - n];
	return push_out(x, z, p.x, p.z, p.radius + r, 1, 0);
}

// The tests, one item each, as the full scans run them.
bool segment_within(const WallSegment &w, Vec3 p, Vec3 q, Real reach) {
	return segment_segment_dist2(p, q, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz}) < reach * reach;
}

bool pillar_within(const PillarDef &c, Vec3 p, Vec3 q, Real reach) {
	return point_segment_dist2(Vec3{c.x, 0, c.z}, p, q) < reach * reach;
}

// A sub-step's share of the thinnest reach (#224). A body that starts outside a
// wall or pillar and moves less than its reach (its radius plus the pushbox)
// cannot cross its line, so the push sends it back out the near side.
constexpr Real kSweepFraction = Real(0.9);

// The longest sub-step a move takes against this level: 0.585 m for the
// player on a Dungeon floor (0.3 m walls), 0.81 m on the court; 0 with no rock.
// Kept per kind in the level index, computed at link (#596).
Real sweep_step(const ArenaDef &arena, Real r) {
	Real reach = 0;
	for (const WallSegment &w : arena.segments) {
		reach = reach > 0 ? std::min(reach, w.radius + r) : w.radius + r;
	}
	for (const PillarDef &p : arena.pillars) {
		reach = reach > 0 ? std::min(reach, p.radius + r) : p.radius + r;
	}
	return reach * kSweepFraction;
}

// collide_rock's pushes look up the items near the start point once: while the point stays within this of where
// it started (the pushes of a tick move a body by centimetres), no item outside the looked-up cells can reach it.
// A point pushed further is put back and pushed against the whole level, as the full scan would.
constexpr Real kCollideSlack = Real(0.5);
constexpr int kMaxMergeCells = 16; // collide_rock merges at most this many cells' lists; more: the full scan

constexpr int64_t kMaxIndexCells = int64_t(1) << 20;

// The cell column (or row) holding coordinate v, unclipped; -1 for anything below the grid (and NaN).
int cell_coord(Real v, Real origin, Real cell, int n) {
	const Real f = std::floor((v - origin) / cell);
	if (!(f >= 0)) {
		return -1;
	}
	return f >= Real(n) ? n : static_cast<int>(f);
}

} // namespace

namespace detail {

IndexCells index_cells(const LevelIndex &g, Real x0, Real z0, Real x1, Real z1) {
	IndexCells q;
	q.ix0 = std::max(0, cell_coord(x0, g.origin_x, g.cell_m, g.nx));
	q.iz0 = std::max(0, cell_coord(z0, g.origin_z, g.cell_m, g.nz));
	q.ix1 = std::min(g.nx - 1, cell_coord(x1, g.origin_x, g.cell_m, g.nx));
	q.iz1 = std::min(g.nz - 1, cell_coord(z1, g.origin_z, g.cell_m, g.nz));
	return q;
}

// The grid covers every item's reach box with a cell to spare on each side, so no item sits on the grid's edge.
void build_level_index(const GameData &data, LevelIndex &g) {
	g = LevelIndex{};
	const ArenaDef &arena = data.arena;
	g.sweep_step.reserve(data.kinds.size());
	for (const ActorKindDef &k : data.kinds) {
		g.sweep_step.push_back(sweep_step(arena, k.push_radius));
	}
	for (const WallSegment &w : arena.segments) {
		g.low_walls = g.low_walls || w.top_y < kWallNoTop;
	}
	const size_t n_seg = arena.segments.size();
	const size_t n_items = n_seg + arena.pillars.size();
	if (n_items == 0) {
		return;
	}
	std::vector<Real> boxes; // x0, z0, x1, z1 per item
	boxes.reserve(n_items * 4);
	for (const WallSegment &w : arena.segments) {
		const Real m = std::fabs(w.radius) + kIndexEps;
		boxes.insert(boxes.end(), {std::min(w.ax, w.bx) - m, std::min(w.az, w.bz) - m, std::max(w.ax, w.bx) + m, std::max(w.az, w.bz) + m});
	}
	for (const PillarDef &p : arena.pillars) {
		const Real m = std::fabs(p.radius) + kIndexEps;
		boxes.insert(boxes.end(), {p.x - m, p.z - m, p.x + m, p.z + m});
	}
	Real x0 = boxes[0];
	Real z0 = boxes[1];
	Real x1 = boxes[2];
	Real z1 = boxes[3];
	for (size_t k = 1; k < n_items; ++k) {
		x0 = std::min(x0, boxes[k * 4]);
		z0 = std::min(z0, boxes[k * 4 + 1]);
		x1 = std::max(x1, boxes[k * 4 + 2]);
		z1 = std::max(z1, boxes[k * 4 + 3]);
	}
	const Real c = data.rules.index_cell_m;
	const Real wx = std::floor((x1 - x0) / c) + 3;
	const Real wz = std::floor((z1 - z0) / c) + 3;
	if (!(wx * wz <= Real(kMaxIndexCells))) {
		return; // too large for the index (or not finite): the full scans
	}
	g.cell_m = c;
	g.origin_x = x0 - c;
	g.origin_z = z0 - c;
	g.nx = static_cast<int>(wx);
	g.nz = static_cast<int>(wz);
	const size_t cells = static_cast<size_t>(g.nx) * static_cast<size_t>(g.nz);
	g.item_cells.resize(n_items * 4);
	std::vector<int32_t> count(cells + 1, 0);
	for (size_t k = 0; k < n_items; ++k) {
		const IndexCells q = index_cells(g, boxes[k * 4], boxes[k * 4 + 1], boxes[k * 4 + 2], boxes[k * 4 + 3]);
		int32_t *box = &g.item_cells[k * 4];
		box[0] = q.ix0;
		box[1] = q.iz0;
		box[2] = q.ix1;
		box[3] = q.iz1;
		for (int iz = q.iz0; iz <= q.iz1; ++iz) {
			for (int ix = q.ix0; ix <= q.ix1; ++ix) {
				++count[static_cast<size_t>(iz) * g.nx + ix + 1];
			}
		}
	}
	for (size_t cell = 0; cell < cells; ++cell) {
		count[cell + 1] += count[cell];
	}
	g.cell_first = count;
	g.items.resize(static_cast<size_t>(count[cells]));
	for (size_t k = 0; k < n_items; ++k) {
		const int32_t *box = &g.item_cells[k * 4];
		for (int iz = box[1]; iz <= box[3]; ++iz) {
			for (int ix = box[0]; ix <= box[2]; ++ix) {
				g.items[static_cast<size_t>(count[static_cast<size_t>(iz) * g.nx + ix]++)] = static_cast<int32_t>(k);
			}
		}
	}
	g.built = true;
}

// The pushes look up the cells within kCollideSlack and the pushbox of the start point and merge their lists in
// item order (each list is in item order; an item in several cells is pushed once), so the items run in the full
// scan's order and the ones left out are ones the point is outside of, which the full scan pushes not at all.
void collide_rock(const GameData &data, Real r, Real &x, Real &z, bool gate_open, Real feet) {
	const ArenaDef &arena = data.arena;
	const LevelIndex &g = data.level_index;
	const int passes = arena.segments.empty() ? 1 : 2;
	if (g.built) {
		const Real x_start = x;
		const Real z_start = z;
		const Real m = kCollideSlack + std::fabs(r);
		const IndexCells q = index_cells(g, x - m, z - m, x + m, z + m);
		if (q.ix1 < q.ix0 || q.iz1 < q.iz0) {
			return; // off the grid: no item reaches the box, so every push is none
		}
		if ((q.ix1 - q.ix0 + 1) * (q.iz1 - q.iz0 + 1) <= kMaxMergeCells) {
			bool left = false; // pushed out of the slack box: the full scan below
			for (int pass = 0; pass < passes && !left; ++pass) {
				const int32_t *cur[kMaxMergeCells];
				const int32_t *end[kMaxMergeCells];
				int n = 0;
				for (int iz = q.iz0; iz <= q.iz1; ++iz) {
					for (int ix = q.ix0; ix <= q.ix1; ++ix) {
						const int cell = iz * g.nx + ix;
						if (g.cell_first[cell] < g.cell_first[cell + 1]) {
							cur[n] = g.items.data() + g.cell_first[cell];
							end[n] = g.items.data() + g.cell_first[cell + 1];
							++n;
						}
					}
				}
				for (;;) {
					int32_t item = std::numeric_limits<int32_t>::max();
					for (int c = 0; c < n; ++c) {
						if (cur[c] != end[c] && *cur[c] < item) {
							item = *cur[c];
						}
					}
					if (item == std::numeric_limits<int32_t>::max()) {
						break;
					}
					for (int c = 0; c < n; ++c) {
						if (cur[c] != end[c] && *cur[c] == item) {
							++cur[c];
						}
					}
					if (push_item(arena, item, r, x, z, gate_open, feet) &&
							(std::fabs(x - x_start) > kCollideSlack || std::fabs(z - z_start) > kCollideSlack)) {
						left = true;
						break;
					}
				}
			}
			if (!left) {
				return;
			}
			x = x_start;
			z = z_start;
		}
	}
	for (int pass = 0; pass < passes; ++pass) {
		for (const WallSegment &w : arena.segments) {
			if (!(gate_open && w.keeper_gate) && wall_pushes(w, x, z, feet)) {
				push_out(x, z, w, r);
			}
		}
		for (const PillarDef &p : arena.pillars) {
			push_out(x, z, p.x, p.z, p.radius + r, 1, 0);
		}
	}
}

bool path_touches(const GameData &data, Real x0, Real z0, Real x1, Real z1, Real r, bool gate_open) {
	const ArenaDef &arena = data.arena;
	const LevelIndex &g = data.level_index;
	const Vec3 p{x0, 0, z0};
	const Vec3 q{x1, 0, z1};
	const auto touches = [&](int32_t k) {
		const int32_t n = static_cast<int32_t>(arena.segments.size());
		if (k < n) {
			const WallSegment &seg = arena.segments[k];
			return !(gate_open && seg.keeper_gate) && segment_within(seg, p, q, seg.radius + r);
		}
		const PillarDef &c = arena.pillars[k - n];
		return pillar_within(c, p, q, c.radius + r);
	};
	if (g.built) {
		const Real m = std::fabs(r) + kIndexEps; // |r|: a reach of radius + r never exceeds radius + |r|
		return any_item(g, index_cells(g, std::min(x0, x1) - m, std::min(z0, z1) - m, std::max(x0, x1) + m, std::max(z0, z1) + m),
				touches);
	}
	const int32_t n_items = static_cast<int32_t>(arena.segments.size() + arena.pillars.size());
	for (int32_t k = 0; k < n_items; ++k) {
		if (touches(k)) {
			return true;
		}
	}
	return false;
}

bool rock_between(const GameData &data, Real x0, Real z0, Real x1, Real z1, bool gate_open) {
	const ArenaDef &arena = data.arena;
	const LevelIndex &g = data.level_index;
	if (!arena.blocks_hits) {
		return false;
	}
	const Vec3 p{x0, 0, z0};
	const Vec3 q{x1, 0, z1};
	const auto blocks = [&](int32_t k) {
		const int32_t n = static_cast<int32_t>(arena.segments.size());
		if (k < n) {
			const WallSegment &w = arena.segments[k];
			return w.blocks_hits && !(gate_open && w.keeper_gate) && segment_within(w, p, q, w.radius);
		}
		const PillarDef &c = arena.pillars[k - n];
		// A hit ending at a structure's anchor reaches its own face. The same
		// pillar still blocks attacks directed through it at another actor.
		if (c.team >= 0 && c.x == x1 && c.z == z1) {
			return false;
		}
		return c.blocks_hits && pillar_within(c, p, q, c.radius);
	};
	if (g.built) {
		return any_item(g,
				index_cells(g, std::min(x0, x1) - kIndexEps, std::min(z0, z1) - kIndexEps, std::max(x0, x1) + kIndexEps,
						std::max(z0, z1) + kIndexEps),
				blocks);
	}
	const int32_t n_items = static_cast<int32_t>(arena.segments.size() + arena.pillars.size());
	for (int32_t k = 0; k < n_items; ++k) {
		if (blocks(k)) {
			return true;
		}
	}
	return false;
}

} // namespace detail

bool World::door_wall(int index, WallSegment &wall) const {
	const ObjectiveDoorDef &door = objectives_level_.doors[index];
	const ObjectiveDoorState &state = objectives_.doors[index];
	if (door.hinged_height_m > 0 && state.phase == DOOR_OPEN) {
		// Match the ninety-degree stop of the installed leaf.
		const Real x = door.points[0][0], z = door.points[0][1];
		const Real dx = door.points[1][0] - x, dz = door.points[1][1] - z;
		wall = {x, z, x - dz, z + dx, door.radius_m};
		return true;
	}
	if ((door.hinged_height_m <= 0 && door.portcullis_height_m <= 0) || state.phase == DOOR_OPEN) {
		return false;
	}
	// For a body exactly on the line, push_out uses the left normal. Orient the
	// segment so it points toward the last lever's side in that tie.
	const int a = state.last_side == 1 ? 1 : 0;
	const int b = 1 - a;
	wall = {door.points[a][0], door.points[a][1], door.points[b][0], door.points[b][1], door.radius_m};
	return true;
}

void World::step_portcullises(uint64_t tick) {
	for (int index = 0; index < static_cast<int>(objectives_level_.doors.size()); ++index) {
		ObjectiveDoorState &door = objectives_.doors[index];
		if (objectives_level_.doors[index].portcullis_height_m <= 0 || door.phase != DOOR_OPEN || --door.ticks_left > 0) {
			continue;
		}
		door.phase = DOOR_CLOSED;
		emit(make_event(tick, EV_DOOR, -1, -1, -1, index, 0, -1, DOOR_CLOSED));
		clear_door_overlap(index);
	}
}

void World::clear_door_overlap(int index) {
	WallSegment wall;
	if (!door_wall(index, wall)) {
		return;
	}
	for (int actor = 0; actor < state_.actor_count; ++actor) {
		ActorState &body = state_.actors[actor];
		if (body.active && !data_.kinds[body.kind].structure) {
			push_out(body.pos.x, body.pos.z, wall, data_.kinds[body.kind].push_radius);
		}
	}
}

bool World::terrain_path_touches(Vec3 from, Vec3 to, Real radius) const {
	from.y = to.y = 0;
	for (int index = 0; index < static_cast<int>(objectives_level_.doors.size()); ++index) {
		WallSegment wall;
		if (door_wall(index, wall) && segment_within(wall, from, to, wall.radius + radius)) {
			return true;
		}
	}
	return path_touches(data_, from.x, from.z, to.x, to.z, radius, state_.keeper_defeated != 0);
}

// The level's rock (collide_rock: walls, then pillars, in file order; with
// walls the pass runs twice, so a push out of one segment into another, a
// corner, is undone; the court, no walls, runs it once, as before #187, and
// keeps its positions bit for bit), then the ring, if any. A low wall (#1278)
// does not push a body whose feet are over its top (feet_m).
void World::collide_world(int i) {
	ActorState &s = state_.actors[i];
	if (data_.kinds[s.kind].structure) {
		// Structures are anchored, including during hit-stop and after KO.
		s.pos = Vec3{s.home_x, 0, s.home_z};
		return;
	}
	const ArenaDef &arena = data_.arena;
	const Real r = data_.kinds[s.kind].push_radius;
	collide_rock(data_, r, s.pos.x, s.pos.z, state_.keeper_defeated != 0, feet_m(i));
	for (int index = 0; index < static_cast<int>(objectives_level_.doors.size()); ++index) {
		WallSegment wall;
		if (door_wall(index, wall)) {
			push_out(s.pos.x, s.pos.z, wall, r);
		}
	}
	if (arena.ring_radius > 0) {
		const Real lim = arena.ring_radius - r;
		const Real d2 = s.pos.x * s.pos.x + s.pos.z * s.pos.z;
		if (d2 > lim * lim) {
			const Real k = lim / std::sqrt(d2);
			s.pos.x *= k;
			s.pos.z *= k;
		}
	}
}

// The tick's move, from `from` to where the actor stands now, against the
// level (#224). A move no longer than sweep_step, or whose path comes within
// reach of no wall or pillar, is collide_world as before, bit for bit: today's
// fastest steps (a dodge, a grunt's lunge) stay under 0.5 m a tick, below every
// level's sweep_step. A longer one into rock is replayed in equal
// sub-steps, each pushed out, so a fast knockback stops on the near side of a
// thin wall instead of passing through it.
void World::sweep_world(int i, Vec3 from) {
	ActorState &s = state_.actors[i];
	const Real r = data_.kinds[s.kind].push_radius;
	const Real dx = s.pos.x - from.x;
	const Real dz = s.pos.z - from.z;
	const Real d2 = dx * dx + dz * dz;
	Real step = data_.level_index.sweep_step[s.kind];
	for (int index = 0; index < static_cast<int>(objectives_level_.doors.size()); ++index) {
		WallSegment wall;
		if (door_wall(index, wall)) {
			const Real door_step = (wall.radius + r) * kSweepFraction;
			step = step > 0 ? std::min(step, door_step) : door_step;
		}
	}
	if (step <= 0 || !(d2 > step * step) || !terrain_path_touches(from, s.pos, r)) {
		collide_world(i);
		return;
	}
	const int n = static_cast<int>(std::ceil(std::sqrt(d2) / step));
	const Real sx = dx / Real(n);
	const Real sz = dz / Real(n);
	s.pos.x = from.x;
	s.pos.z = from.z;
	for (int k = 0; k < n; ++k) {
		s.pos.x += sx;
		s.pos.z += sz;
		collide_world(i);
	}
}

// The line between the two positions (XZ) passes within the radius of a wall
// segment or pillar that blocks hits. Water and the court's pillars do not.
bool World::rock_between(Vec3 from, Vec3 to) const {
	from.y = to.y = 0;
	for (int index = 0; index < static_cast<int>(objectives_level_.doors.size()); ++index) {
		WallSegment wall;
		if (door_wall(index, wall) && segment_within(wall, from, to, wall.radius)) {
			return true;
		}
	}
	return detail::rock_between(data_, from.x, from.z, to.x, to.z, state_.keeper_defeated != 0);
}

int World::room_at(Real x, Real z) const {
	return data_.arena.room_at(x, z);
}

int ArenaDef::room_at(Real x, Real z) const {
	for (size_t i = 0; i < rooms.size(); ++i) {
		const RoomDef &room = rooms[i];
		if (x >= room.min_x && x <= room.max_x && z >= room.min_z && z <= room.max_z) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

Real ArenaDef::ground_at(Real x, Real z) const {
	Real mesh_height = 0;
	if (ground_mesh.height_at(x, z, mesh_height)) {
		return mesh_height;
	}
	for (size_t i = grounds.size(); i-- > 0;) {
		const GroundDef &g = grounds[i];
		if (x < g.min_x || x > g.max_x || z < g.min_z || z > g.max_z) {
			continue;
		}
		if (g.axis == 0) {
			return g.y;
		}
		const Real span = g.axis == 1 ? g.max_x - g.min_x : g.max_z - g.min_z;
		const Real along = g.axis == 1 ? x - g.min_x : z - g.min_z;
		return g.y + (g.y_to - g.y) * (along / span);
	}
	return 0;
}

bool GroundMesh::height_at(Real x, Real z, Real &height) const {
	if (bins.empty() || !std::isfinite(x) || !std::isfinite(z)) {
		return false;
	}
	const double gx = std::floor(double(x) / cell_m) - origin_x;
	const double gz = std::floor(double(z) / cell_m) - origin_z;
	if (gx < 0 || gz < 0 || gx >= columns || gz >= rows) {
		return false;
	}
	for (int index : bins[static_cast<int>(gz) * columns + static_cast<int>(gx)]) {
		const auto &t = triangles[index];
		const Real bx = t.b.x - t.a.x, bz = t.b.z - t.a.z;
		const Real cx = t.c.x - t.a.x, cz = t.c.z - t.a.z;
		const Real px = x - t.a.x, pz = z - t.a.z;
		const Real determinant = bx * cz - bz * cx;
		const Real u = (px * cz - pz * cx) / determinant;
		const Real v = (bx * pz - bz * px) / determinant;
		if (u >= Real(-1e-5) && v >= Real(-1e-5) && u + v <= Real(1.00001)) {
			height = t.a.y + u * (t.b.y - t.a.y) + v * (t.c.y - t.a.y);
			return true;
		}
	}
	return false;
}

Real World::ground_at(Real x, Real z) const {
	return data_.arena.ground_at(x, z);
}

} // namespace combat
