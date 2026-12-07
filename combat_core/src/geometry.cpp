#include "combat/geometry.h"

#include <algorithm>
#include <cmath>

namespace combat {

namespace {

Real clamp01(Real v) {
	return std::min(std::max(v, Real(0)), Real(1));
}

constexpr Real kEps = Real(1e-8);

} // namespace

Vec3 closest_on_segment(Vec3 p, Vec3 a, Vec3 b) {
	const Vec3 ab = b - a;
	const Real len2 = dot(ab, ab);
	Real t = 0;
	if (len2 > kEps) {
		t = clamp01(dot(p - a, ab) / len2);
	}
	return a + ab * t;
}

Real point_segment_dist2(Vec3 p, Vec3 a, Vec3 b) {
	const Vec3 d = p - closest_on_segment(p, a, b);
	return dot(d, d);
}

Real segment_segment_dist2(Vec3 p1, Vec3 q1, Vec3 p2, Vec3 q2) {
	const Vec3 d1 = q1 - p1;
	const Vec3 d2 = q2 - p2;
	const Vec3 r = p1 - p2;
	const Real a = dot(d1, d1);
	const Real e = dot(d2, d2);
	const Real f = dot(d2, r);
	Real s = 0;
	Real t = 0;
	if (a <= kEps && e <= kEps) {
		return dot(r, r);
	}
	if (a <= kEps) {
		t = clamp01(f / e);
	} else {
		const Real c = dot(d1, r);
		if (e <= kEps) {
			s = clamp01(-c / a);
		} else {
			const Real b = dot(d1, d2);
			const Real denom = a * e - b * b;
			if (denom > kEps) {
				s = clamp01((b * f - c * e) / denom);
			}
			t = (b * s + f) / e;
			if (t < 0) {
				t = 0;
				s = clamp01(-c / a);
			} else if (t > 1) {
				t = 1;
				s = clamp01((b - c) / a);
			}
		}
	}
	const Vec3 c1 = p1 + d1 * s;
	const Vec3 c2 = p2 + d2 * t;
	const Vec3 d = c1 - c2;
	return dot(d, d);
}

bool overlap(const Capsule &x, const Capsule &y) {
	const Real r = x.radius + y.radius;
	return segment_segment_dist2(x.a, x.b, y.a, y.b) <= r * r;
}

bool overlap(const Sphere &s, const Capsule &c) {
	const Real r = s.radius + c.radius;
	return point_segment_dist2(s.c, c.a, c.b) <= r * r;
}

Real arc_distance_xz(const Arc &arc, Real x, Real z) {
	// Into the attacker's frame: lr along right, lf along forward.
	const Real dx = x - arc.base.x;
	const Real dz = z - arc.base.z;
	const Real lr = -dx * arc.forward_z + dz * arc.forward_x;
	const Real lf = dx * arc.forward_x + dz * arc.forward_z;
	// cross(u, v) < 0 when v lies clockwise of u (angles grow from forward toward right).
	const auto cross = [](Real ur, Real uf, Real vr, Real vf) { return ur * vf - uf * vr; };
	bool inside = true;
	if (arc.span_deg < Real(360)) {
		if (arc.span_deg <= Real(180)) {
			inside = cross(arc.from_r, arc.from_f, lr, lf) <= 0 && cross(lr, lf, arc.to_r, arc.to_f) <= 0;
		} else {
			// Outside only strictly inside the gap from `to` round to `from` (under 180 degrees).
			inside = !(cross(arc.to_r, arc.to_f, lr, lf) < 0 && cross(lr, lf, arc.from_r, arc.from_f) < 0);
		}
	}
	if (inside) {
		const Real d = std::sqrt(lr * lr + lf * lf);
		if (d < arc.inner) {
			return arc.inner - d;
		}
		return d > arc.outer ? d - arc.outer : Real(0);
	}
	const Vec3 p{lr, 0, lf};
	const Real d_from = point_segment_dist2(p, Vec3{arc.from_r * arc.inner, 0, arc.from_f * arc.inner},
			Vec3{arc.from_r * arc.outer, 0, arc.from_f * arc.outer});
	const Real d_to = point_segment_dist2(p, Vec3{arc.to_r * arc.inner, 0, arc.to_f * arc.inner},
			Vec3{arc.to_r * arc.outer, 0, arc.to_f * arc.outer});
	return std::sqrt(std::min(d_from, d_to));
}

bool overlap(const Arc &arc, const Capsule &vertical) {
	const Real lo = std::min(vertical.a.y, vertical.b.y) - vertical.radius;
	const Real hi = std::max(vertical.a.y, vertical.b.y) + vertical.radius;
	if (hi < arc.base.y || lo > arc.top) {
		return false;
	}
	return arc_distance_xz(arc, vertical.a.x, vertical.a.z) <= vertical.radius;
}

} // namespace combat
