// The level index (#596): collide_rock, path_touches, rock_between and line_clear through the index give the full
// scan's results bit for bit. The full scans live here only, as level.cpp and paths.cpp ran them before the index.
#include "test_util.h"

#include "../cli/bench_level.h"
#include "../src/internal.h"

#include "combat/geometry.h"
#include "repo_dir.h"

#include <bit>
#include <cstdint>

namespace combat::test {
namespace {

// ---------------------------------------------------------------------------
// The full scans, as before the index.

void scan_push_disc(Real &x, Real &z, Real cx, Real cz, Real min_d, Real nx, Real nz) {
	Real dx = x - cx;
	Real dz = z - cz;
	const Real d2 = dx * dx + dz * dz;
	if (d2 >= min_d * min_d) {
		return;
	}
	Real d = std::sqrt(d2);
	if (d < Real(1e-6)) {
		dx = nx;
		dz = nz;
		d = 1;
	}
	x = cx + dx / d * min_d;
	z = cz + dz / d * min_d;
}

void scan_push_wall(Real &x, Real &z, const WallSegment &w, Real r) {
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
	scan_push_disc(x, z, c.x, c.z, w.radius + r, nx, nz);
}

void scan_collide(const ArenaDef &arena, Real r, Real &x, Real &z) {
	const int passes = arena.segments.empty() ? 1 : 2;
	for (int pass = 0; pass < passes; ++pass) {
		for (const WallSegment &w : arena.segments) {
			scan_push_wall(x, z, w, r);
		}
		for (const PillarDef &p : arena.pillars) {
			scan_push_disc(x, z, p.x, p.z, p.radius + r, 1, 0);
		}
	}
}

bool scan_path_touches(const ArenaDef &arena, Real x0, Real z0, Real x1, Real z1, Real r) {
	const Vec3 p{x0, 0, z0};
	const Vec3 q{x1, 0, z1};
	for (const WallSegment &w : arena.segments) {
		const Real reach = w.radius + r;
		if (segment_segment_dist2(p, q, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz}) < reach * reach) {
			return true;
		}
	}
	for (const PillarDef &c : arena.pillars) {
		const Real reach = c.radius + r;
		if (point_segment_dist2(Vec3{c.x, 0, c.z}, p, q) < reach * reach) {
			return true;
		}
	}
	return false;
}

bool scan_rock_between(const ArenaDef &arena, Real x0, Real z0, Real x1, Real z1) {
	if (!arena.blocks_hits) {
		return false;
	}
	const Vec3 p{x0, 0, z0};
	const Vec3 q{x1, 0, z1};
	for (const WallSegment &w : arena.segments) {
		if (w.blocks_hits && segment_segment_dist2(p, q, Vec3{w.ax, 0, w.az}, Vec3{w.bx, 0, w.bz}) < w.radius * w.radius) {
			return true;
		}
	}
	for (const PillarDef &c : arena.pillars) {
		if (c.blocks_hits && point_segment_dist2(Vec3{c.x, 0, c.z}, p, q) < c.radius * c.radius) {
			return true;
		}
	}
	return false;
}

bool scan_line_clear(const ArenaDef &arena, Real r, Real x0, Real z0, Real x1, Real z1) {
	if (scan_path_touches(arena, x0, z0, x1, z1, r)) {
		return false;
	}
	if (arena.ring_radius > 0) {
		const Real lim = arena.ring_radius - r;
		if (x0 * x0 + z0 * z0 > lim * lim || x1 * x1 + z1 * z1 > lim * lim) {
			return false;
		}
	}
	return true;
}

// ---------------------------------------------------------------------------

constexpr int kRooms = 15;
constexpr int kQueries = 10000;

// The benchmark's floor (make bench ROOMS=15, seed 1), with the real poses, rules.json's index_cell_m replaced
// when cell > 0.
World bench_world(Real cell = 0) {
	World w;
	std::string err;
	EXPECT_TRUE(load_real_poses(w, err)) << err;
	const bench_level::Level lv = bench_level::make_level(kRooms, 1, 0, 1);
	EXPECT_TRUE(w.load_arena(bench_level::level_json(lv, kRooms, w.data().arena.gravity), err)) << err;
	if (cell > 0) {
		json rules = json::parse(read_text(poses_path("dungeon/rules.json")));
		rules["index_cell_m"] = cell;
		EXPECT_TRUE(w.load_rules(rules.dump(), err)) << err;
	}
	EXPECT_TRUE(w.ensure_linked(err)) << err;
	return w;
}

bool same_bits(Real a, Real b) {
	return std::bit_cast<uint32_t>(a) == std::bit_cast<uint32_t>(b);
}

// A point near the level's rock: half beside a random wall segment or pillar (within 2 m of it, often inside
// its reach), half anywhere on the floor (and a little past it).
void near_rock(const ArenaDef &arena, bench_level::Rng &rng, Real &x, Real &z) {
	if (rng.next() & 1u) {
		const double span = std::ceil(std::sqrt(double(kRooms))) * bench_level::kCell;
		x = static_cast<Real>(rng.range(-4, span + 4));
		z = static_cast<Real>(rng.range(-4, span + 4));
		return;
	}
	const size_t n = arena.segments.size() + arena.pillars.size();
	const size_t k = rng.next() % n;
	double cx = 0;
	double cz = 0;
	if (k < arena.segments.size()) {
		const WallSegment &w = arena.segments[k];
		const double t = rng.unit();
		cx = w.ax + (w.bx - w.ax) * t;
		cz = w.az + (w.bz - w.az) * t;
	} else {
		const PillarDef &p = arena.pillars[k - arena.segments.size()];
		cx = p.x;
		cz = p.z;
	}
	x = static_cast<Real>(cx + rng.range(-2, 2));
	z = static_cast<Real>(cz + rng.range(-2, 2));
}

// Every query kind on kQueries seeded queries, indexed against the full scan. Counts make sure both answers
// (moved and not, hit and not) were exercised.
void check_against_scan(const World &w) {
	const GameData &data = w.data();
	const ArenaDef &arena = data.arena;
	ASSERT_TRUE(data.level_index.built);
	ASSERT_GT(arena.segments.size(), 500u); // 15 rooms of about 40 segments
	const Real radii[] = {0, Real(0.3), Real(0.35), Real(0.5), Real(1.2), Real(-0.04)};
	bench_level::Rng rng(596);
	int pushed = 0;
	int touched = 0;
	int blocked = 0;
	int clear = 0;
	for (int i = 0; i < kQueries; ++i) {
		const Real r = radii[rng.next() % 6];
		Real x0 = 0;
		Real z0 = 0;
		near_rock(arena, rng, x0, z0);
		// collide_rock: the same point, bit for bit.
		Real ix = x0;
		Real iz = z0;
		Real sx = x0;
		Real sz = z0;
		detail::collide_rock(data, r, ix, iz);
		scan_collide(arena, r, sx, sz);
		ASSERT_TRUE(same_bits(ix, sx) && same_bits(iz, sz))
				<< "collide query " << i << " at (" << x0 << ", " << z0 << ") r " << r << ": index (" << ix << ", "
				<< iz << "), scan (" << sx << ", " << sz << ")";
		pushed += (sx != x0 || sz != z0) ? 1 : 0;
		// A path or a line from there: a step, a room's length, or across the floor.
		const int reach_kind = static_cast<int>(rng.next() % 3);
		const double len = reach_kind == 0 ? rng.range(0, 2) : (reach_kind == 1 ? rng.range(0, 30) : rng.range(0, 200));
		const double a = rng.range(0, 2 * 3.14159265358979323846);
		const Real x1 = static_cast<Real>(x0 + len * std::cos(a));
		const Real z1 = static_cast<Real>(z0 + len * std::sin(a));
		const bool touches = detail::path_touches(data, x0, z0, x1, z1, r);
		ASSERT_EQ(touches, scan_path_touches(arena, x0, z0, x1, z1, r)) << "path query " << i;
		touched += touches ? 1 : 0;
		const bool rock = detail::rock_between(data, x0, z0, x1, z1);
		ASSERT_EQ(rock, scan_rock_between(arena, x0, z0, x1, z1)) << "rock query " << i;
		blocked += rock ? 1 : 0;
		const bool line = detail::line_clear(data, r, x0, z0, x1, z1);
		ASSERT_EQ(line, scan_line_clear(arena, r, x0, z0, x1, z1)) << "line query " << i;
		clear += line ? 1 : 0;
	}
	EXPECT_GT(pushed, kQueries / 10);
	EXPECT_LT(pushed, kQueries);
	EXPECT_GT(touched, kQueries / 10);
	EXPECT_LT(touched, kQueries);
	EXPECT_GT(blocked, kQueries / 10);
	EXPECT_LT(blocked, kQueries);
	EXPECT_GT(clear, kQueries / 10);
}

TEST(LevelIndex, QueriesMatchTheFullScanOnTheBenchFloor) {
	const World w = bench_world();
	EXPECT_EQ(w.data().level_index.cell_m, Real(4)); // rules.json's index_cell_m
	check_against_scan(w);
}

// Small cells (the collide box spans more than 16: the full scan) and large ones (one cell holds a room's rock).
TEST(LevelIndex, QueriesMatchTheFullScanAtOtherCellSizes) {
	for (const Real cell : {Real(0.5), Real(1), Real(64)}) {
		SCOPED_TRACE(cell);
		const World w = bench_world(cell);
		EXPECT_EQ(w.data().level_index.cell_m, cell);
		check_against_scan(w);
	}
}

// The sweep's sub-step per kind, at link: the scan over the level's thinnest reach, times 0.9.
TEST(LevelIndex, SweepStepIsKeptPerKind) {
	const World w = bench_world();
	const GameData &data = w.data();
	ASSERT_EQ(data.level_index.sweep_step.size(), data.kinds.size());
	for (size_t k = 0; k < data.kinds.size(); ++k) {
		// The floor's thinnest rock is its 0.3 m walls (pillars are 0.8 to 1.4 m).
		EXPECT_EQ(data.level_index.sweep_step[k], (Real(0.3) + data.kinds[k].push_radius) * Real(0.9));
	}
}

TEST(LevelIndex, RulesIndexCellIsOptionalAndAtLeastHalfAMetre) {
	World w;
	std::string err;
	ASSERT_TRUE(load_real_poses(w, err)) << err;
	json rules = json::parse(read_text(poses_path("dungeon/rules.json")));
	rules.erase("index_cell_m");
	ASSERT_TRUE(w.load_rules(rules.dump(), err)) << err;
	EXPECT_EQ(w.data().rules.index_cell_m, Real(4));
	rules["index_cell_m"] = 0.25;
	EXPECT_FALSE(w.load_rules(rules.dump(), err));
}

} // namespace
} // namespace combat::test
