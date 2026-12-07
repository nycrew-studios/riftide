#include "combat/geometry.h"
#include "combat/types.h"

#include <gtest/gtest.h>

using namespace combat;

TEST(Geometry, PointSegmentDistance) {
	EXPECT_FLOAT_EQ(point_segment_dist2({0, 1, 0}, {-1, 0, 0}, {1, 0, 0}), 1.0f);
	EXPECT_FLOAT_EQ(point_segment_dist2({3, 0, 0}, {-1, 0, 0}, {1, 0, 0}), 4.0f); // past the end
	EXPECT_FLOAT_EQ(point_segment_dist2({2, 5, 0}, {2, 5, 0}, {2, 5, 0}), 0.0f);  // degenerate segment
}

TEST(Geometry, SegmentSegmentDistance) {
	// Crossing segments one unit apart vertically.
	EXPECT_FLOAT_EQ(segment_segment_dist2({-1, 0, 0}, {1, 0, 0}, {0, 1, -1}, {0, 1, 1}), 1.0f);
	// Parallel, offset by 2.
	EXPECT_FLOAT_EQ(segment_segment_dist2({0, 0, 0}, {0, 2, 0}, {2, 0, 0}, {2, 2, 0}), 4.0f);
	// Disjoint along the same line: end to end distance 1.
	EXPECT_FLOAT_EQ(segment_segment_dist2({0, 0, 0}, {1, 0, 0}, {2, 0, 0}, {3, 0, 0}), 1.0f);
}

TEST(Geometry, CapsuleOverlapUsesSumOfRadii) {
	const Capsule hurt{{0, 0.35f, -1}, {0, 1.45f, -1}, 0.35f};
	// A vertical slash 0.85 forward, radius 0.45: reaches a target centred 1.0 away.
	EXPECT_TRUE(overlap(Capsule{{0, 0.5f, -0.85f}, {0, 2.3f, -0.85f}, 0.45f}, hurt));
	// Same slash, target centred 1.7 away (surface 1.35 > reach 1.3): no hit.
	const Capsule far{{0, 0.35f, -1.7f}, {0, 1.45f, -1.7f}, 0.35f};
	EXPECT_FALSE(overlap(Capsule{{0, 0.5f, -0.85f}, {0, 2.3f, -0.85f}, 0.45f}, far));
}

TEST(Geometry, SphereCapsuleOverlap) {
	const Capsule hurt{{1.9f, 0.35f, 0}, {1.9f, 1.45f, 0}, 0.35f};
	EXPECT_TRUE(overlap(Sphere{{0, 1, 0}, 1.6f}, hurt));   // 1.9 <= 1.6 + 0.35
	EXPECT_FALSE(overlap(Sphere{{0, 1, 0}, 1.5f}, hurt));  // 1.9 > 1.5 + 0.35
}

// --- Arcs (#25) -------------------------------------------------------------

namespace {

Arc make_arc(Real from_deg, Real to_deg, Real inner, Real outer) {
	Arc a;
	a.base = Vec3{0, 0.5f, 0};
	a.top = 2.0f;
	a.inner = inner;
	a.outer = outer;
	a.forward_x = 0; // facing -Z
	a.forward_z = -1;
	const Real k = kPi / Real(180);
	a.from_r = det_sin(from_deg * k);
	a.from_f = det_cos(from_deg * k);
	a.to_r = det_sin(to_deg * k);
	a.to_f = det_cos(to_deg * k);
	a.span_deg = to_deg - from_deg;
	return a;
}

// World XZ of a point `r` metres out at `deg` from a -Z facing (right of -Z is +X).
void at(Real deg, Real r, Real &x, Real &z) {
	const Real k = kPi / Real(180);
	x = det_sin(deg * k) * r;  // right of a -Z facing is +X
	z = -det_cos(deg * k) * r; // forward is -Z
}

} // namespace

TEST(Geometry, ArcDistanceInsideAndRadial) {
	const Arc a = make_arc(-30, 40, 0.2f, 1.5f);
	Real x = 0;
	Real z = 0;
	at(0, 1.0f, x, z);
	EXPECT_FLOAT_EQ(arc_distance_xz(a, x, z), 0.0f);
	at(10, 2.0f, x, z);
	EXPECT_NEAR(arc_distance_xz(a, x, z), 0.5f, 1e-5f); // past the outer radius
	at(10, 0.05f, x, z);
	EXPECT_NEAR(arc_distance_xz(a, x, z), 0.15f, 1e-5f); // inside the inner radius
}

TEST(Geometry, ArcDistanceOffTheEdgesIsToTheNearestEdge) {
	const Arc a = make_arc(-30, 40, 0, 1.5f);
	Real x = 0;
	Real z = 0;
	// 90 degrees right at 1 m: 50 degrees past the 40-degree edge -> sin(50) m from it.
	at(90, 1.0f, x, z);
	EXPECT_NEAR(arc_distance_xz(a, x, z), det_sin(50 * kPi / 180), 1e-5f);
	at(-90, 1.0f, x, z);
	EXPECT_NEAR(arc_distance_xz(a, x, z), det_sin(60 * kPi / 180), 1e-5f);
	// Straight behind: nearest is the inner end of an edge (the centre, inner = 0): 1 m.
	at(180, 1.0f, x, z);
	EXPECT_NEAR(arc_distance_xz(a, x, z), 1.0f, 1e-5f);
	// Just inside each edge.
	at(39.5f, 1.0f, x, z);
	EXPECT_FLOAT_EQ(arc_distance_xz(a, x, z), 0.0f);
	at(-29.5f, 1.0f, x, z);
	EXPECT_FLOAT_EQ(arc_distance_xz(a, x, z), 0.0f);
}

TEST(Geometry, ArcWiderThanAHalfCircleAndFullCircles) {
	const Arc wide = make_arc(-150, 120, 0, 1.5f); // 270 degrees: the gap is 120..210
	Real x = 0;
	Real z = 0;
	at(-100, 1.0f, x, z);
	EXPECT_FLOAT_EQ(arc_distance_xz(wide, x, z), 0.0f);
	at(100, 1.0f, x, z);
	EXPECT_FLOAT_EQ(arc_distance_xz(wide, x, z), 0.0f);
	at(165, 1.0f, x, z); // the gap's middle, 45 degrees from both edges
	EXPECT_NEAR(arc_distance_xz(wide, x, z), det_sin(45 * kPi / 180), 1e-5f);
	const Arc full = make_arc(-180, 180, 0, 1.5f);
	at(180, 1.0f, x, z);
	EXPECT_FLOAT_EQ(arc_distance_xz(full, x, z), 0.0f);
	at(77, 1.9f, x, z);
	EXPECT_NEAR(arc_distance_xz(full, x, z), 0.4f, 1e-5f);
}

TEST(Geometry, ArcOverlapNeedsTheHeightBand) {
	const Arc a = make_arc(-30, 40, 0, 1.5f); // band 0.5 .. 2.0
	// A standing hurtbox 1.8 m tall, radius 0.45, its axis 1.9 m ahead: 0.4 m from the arc.
	Capsule c{{0, 0.45f, -1.9f}, {0, 1.35f, -1.9f}, 0.45f};
	EXPECT_TRUE(overlap(a, c));
	c.a.z = c.b.z = -1.96f; // 0.46 m away
	EXPECT_FALSE(overlap(a, c));
	// Raised so its feet (axis bottom - radius) are just above the band's top.
	Capsule high{{0, 2.46f, -1.0f}, {0, 3.36f, -1.0f}, 0.45f};
	EXPECT_FALSE(overlap(a, high));
	high.a.y = 2.44f;
	EXPECT_TRUE(overlap(a, high));
}
