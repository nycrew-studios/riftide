// Sight (#1068): whether a ball flies clear along a straight line, by the rock and ground test a projectile's
// flight uses (projectiles.cpp's enter_rock and enter_ground). The camera's blocked-shot mark asks it for the
// caster's line to the point under the crosshair, so the mark and the bolt agree. Read-only: it reads the level
// and nothing else, changes no state and moves no checksum.
//
// Rock (wall segments and pillars, as tall as the sky) is tested once along the whole line: a straight path meets
// it where a bolt flying the same line would. The ground is tested in steps no longer than kSightStepM, as the
// bolt meets it a tick's segment at a time (each segment takes the ground as linear between its ends), so a
// ledge or a raised storey across the line stops it.
#include "combat/world.h"

#include "internal.h"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

namespace {

// The ground's step along the line, metres: under a bolt's flight per tick (staff_1: 28 m/s, about 0.47 m).
constexpr Real kSightStepM = Real(0.25);
// The most ground steps one line takes (a line of a kilometre at kSightStepM): a longer line takes longer steps.
constexpr int kMaxSightSteps = 4096;

} // namespace

bool World::line_clear(Real x0, Real y0, Real z0, Real x1, Real y1, Real z1, Real r, Vec3 &blocked) const {
	const Vec3 p{x0, y0, z0};
	Vec3 d{x1 - x0, y1 - y0, z1 - z0};
	// An actor query to a structure sees its near surface, never through it.
	// Only the synthesized tail of the spawn list can contain these anchors.
	const auto &spawns = data_.arena.spawns;
	for (auto it = spawns.rbegin(); it != spawns.rend() && it->structure_pillar >= 0; ++it) {
		if (it->x == x1 && it->z == z1) {
			const Real span = std::sqrt(d.x * d.x + d.z * d.z);
			const Real edge = data_.arena.pillars[it->structure_pillar].radius + r + Real(0.001);
			if (span > edge) {
				d = d * ((span - edge) / span);
			}
			break;
		}
	}
	Real stop = enter_terrain_rock(p, d, r);
	const Real span = length(d);
	// Written so a span that is not finite takes the most steps rather than casting it to an int.
	const int steps = span < kSightStepM * Real(kMaxSightSteps)
			? std::max(1, static_cast<int>(std::ceil(span / kSightStepM)))
			: kMaxSightSteps;
	const Real du = Real(1) / Real(steps);
	for (int k = 0; k < steps; ++k) {
		const Real u0 = Real(k) * du;
		if (u0 >= stop) {
			break;
		}
		const Real g = enter_ground(data_.arena, p + d * u0, d * du, r);
		if (g <= 1) {
			stop = std::min(stop, u0 + g * du);
			break;
		}
	}
	if (stop > 1) {
		return true;
	}
	blocked = p + d * stop;
	return false;
}

} // namespace combat
