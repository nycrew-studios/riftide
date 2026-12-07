// Analytic shape tests for hitboxes and hurtboxes. No engine physics.
#pragma once

#include "combat/types.h"

namespace combat {

struct Capsule {
	Vec3 a;
	Vec3 b;
	Real radius = 0;
};

struct Sphere {
	Vec3 c;
	Real radius = 0;
};

// A swing arc (#25): a ring sector around a vertical axis, over a height band.
// Angles are measured in the horizontal plane from `forward`, positive toward
// right = (-forward.z, forward.x); the sector runs clockwise (seen from above)
// from the `from` edge to the `to` edge. Edge directions are local [right,
// forward] unit vectors.
struct Arc {
	Vec3 base;    // the axis at the bottom of the band
	Real top = 0; // the band's top (world y)
	Real inner = 0;
	Real outer = 0;
	Real forward_x = 0; // unit XZ
	Real forward_z = -1;
	Real from_r = 0;
	Real from_f = 1;
	Real to_r = 0;
	Real to_f = 1;
	Real span_deg = 0; // to - from, in (0, 360]
};

// Horizontal distance from world point (x, z) to the arc's ring sector (0 inside).
Real arc_distance_xz(const Arc &arc, Real x, Real z);
// True when a vertical capsule touches the arc: its height range [low end - r,
// high end + r] meets the band and its axis is within r of the ring sector.
bool overlap(const Arc &arc, const Capsule &vertical);

// The point of segment [a, b] closest to p.
Vec3 closest_on_segment(Vec3 p, Vec3 a, Vec3 b);
// Squared distance between point p and segment [a, b].
Real point_segment_dist2(Vec3 p, Vec3 a, Vec3 b);
// Squared distance between segments [p1, q1] and [p2, q2] (Ericson, RTCD 5.1.9).
Real segment_segment_dist2(Vec3 p1, Vec3 q1, Vec3 p2, Vec3 q2);

bool overlap(const Capsule &x, const Capsule &y);
bool overlap(const Sphere &s, const Capsule &c);

} // namespace combat
