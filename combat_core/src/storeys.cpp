// Storeys (#739, traversal.h): floors over one another, laid side by side in the sim's plane. The rule runs after
// the tick's combat. Every actor falls at a drop and is stopped at a ledge too high to step up; only players are
// handed from one storey to another (monsters keep to theirs: the level walls a hand-over zone's far side), and only
// onto the other storey's ground mesh where its body clears the rock and the ground is not over its head (#1277: a
// body handed onto a wall's line was pushed off the mesh). Handed over lower ground (a body on a zone's edge reads
// the lip it stands on), it falls: it hovered there before. The safety net (#1277): an actor off the ground mesh and more than
// rescue_below_m under the ground it last stood on is put back there.
// Positions change here and nowhere else in the module; its own state is last tick's spot, the fall and the last
// spot it stood on.
#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <limits>

namespace combat {
using namespace detail;

namespace {
constexpr Real kFootingSlackM = Real(0.05); // lands(): how far into a wall's reach a hand-over may still land
} // namespace

int StoreysDef::storey_at(Real x) const {
	if (pitch_m <= 0 || !std::isfinite(x)) {
		return -1;
	}
	const double k = std::floor((double(x) + double(pitch_m) / 2) / double(pitch_m));
	return k >= 0 && k < double(count) ? static_cast<int>(k) : -1;
}

void World::step_storeys(uint64_t tick) {
	const StoreysDef &def = traversal_def_.storeys;
	if (def.pitch_m <= 0) {
		return;
	}
	for (int actor = 0; actor < state_.actor_count; ++actor) {
		ActorState &s = state_.actors[actor];
		StoreyActor &rec = storeys_.actors[actor];
		if (rec.generation != s.generation) {
			rec = StoreyActor{};
			rec.generation = s.generation;
		}
		const int storey = def.storey_at(s.pos.x);
		if (!s.active || storey < 0) {
			rec.known = 0;
			rec.falling = 0;
			continue;
		}
		Real ground = data_.arena.ground_at(s.pos.x, s.pos.z);
		// A ledge: ground more than a step over the feet stops the actor, along x, along z, or both.
		const Real feet = rec.ground_m + s.pos.y;
		// A pill in the air (pill.h) gets onto higher ground only with its feet over it: a face stops it.
		const bool pill_air = traversal_def_.pill.enabled && data_.kinds[s.kind].player && s.pos.y > 0;
		const Real step = pill_air ? traversal_def_.pill.air_step_m : def.climb_step_m;
		if (rec.known != 0 && ground - feet > step) {
			const Real along_x = data_.arena.ground_at(s.pos.x, rec.z);
			const Real along_z = data_.arena.ground_at(rec.x, s.pos.z);
			if (along_x - feet <= step) {
				s.pos.z = rec.z;
				ground = along_x;
			} else if (along_z - feet <= step) {
				s.pos.x = rec.x;
				ground = along_z;
			} else {
				s.pos.x = rec.x;
				s.pos.z = rec.z;
				ground = rec.ground_m;
			}
		}
		// The hand-over: the same world spot on another storey, at the same world height, where the body can stand.
		if (data_.kinds[s.kind].player) {
			for (const StoreyZone &zone : def.zones) {
				if (s.pos.x < zone.min_x || s.pos.x > zone.max_x || s.pos.z < zone.min_z || s.pos.z > zone.max_z) {
					continue;
				}
				const Real shift = def.pitch_m * Real(zone.to - storey);
				Real there = 0;
				if (!lands(s.pos.x + shift, s.pos.z, data_.kinds[s.kind].push_radius, there) ||
						there - ground > def.climb_step_m) {
					break; // no footing there, or ground over its head: it stays on this storey's copy of the spot
				}
				const Real height = s.pos.y + ground - there;
				s.pos.x += shift;
				s.move_origin.x += shift;
				s.pos.y = height > 0 ? height : Real(0);
				// The bookkeeping moves with the actor: the ground it left is the same world ground there.
				rec.ground_m += there - ground;
				if (ground - there > def.fall_step_m && rec.falling == 0) {
					rec.falling = 1; // handed over a drop (a lip at a zone's edge): it falls from its world height
					rec.fall_mps = 0;
				}
				ground = there;
				Event e = make_event(tick, EV_STOREY, actor, -1, -1, zone.to);
				e.x = s.pos.x;
				e.z = s.pos.z;
				emit(e);
				break;
			}
		}
		// Ground rising under a body in the air (#1278: a jump onto a table top): it keeps its world height, and lands
		// when the ground reaches its feet.
		if (rec.known != 0 && s.pos.y > 0 && ground > rec.ground_m) {
			const Real rise = ground - rec.ground_m;
			s.pos.y = s.pos.y > rise ? s.pos.y - rise : Real(0);
			if (s.pos.y <= 0 && s.vel.y > 0) {
				s.vel.y = 0; // on the top: no rise left to lift it off again
			}
		}
		// A drop: the ground fell away under the actor, who keeps its world height and falls.
		if (rec.known != 0 && rec.ground_m - ground > def.fall_step_m) {
			s.pos.y += rec.ground_m - ground;
			if (rec.falling == 0 && !(traversal_def_.pill.enabled && data_.kinds[s.kind].player)) { // a pill falls itself
				rec.falling = 1;
				rec.fall_mps = 0;
			}
		}
		if (rec.falling != 0) {
			rec.fall_mps += data_.arena.gravity * kDt;
			s.pos.y -= rec.fall_mps * kDt;
			if (s.pos.y <= 0) {
				s.pos.y = 0;
				rec.falling = 0;
				rec.fall_mps = 0;
			}
		}
		rescue(tick, actor, ground);
		rec.ground_m = ground;
		rec.x = s.pos.x;
		rec.z = s.pos.z;
		rec.known = 1;
	}
}

// The actor's feet's world height for the low walls (#1278): a low wall stops a body on the ground, never one in the
// air (a jump, a fall, a launch: over every top; where it comes down is the ledge rule's), and the ground's height is last
// tick's, from the storey bookkeeping (this tick's move may already stand past a wall, over other ground), else
// where it stands. -infinity on a level whose walls have no tops, where nothing reads it.
Real World::feet_m(int actor) const {
	if (!data_.level_index.low_walls) {
		return -kWallNoTop;
	}
	const ActorState &s = state_.actors[actor];
	const StoreyActor &rec = storeys_.actors[actor];
	const bool pill = traversal_def_.pill.enabled && data_.kinds[s.kind].player;
	if (!pill && (s.pos.y > 0 || rec.falling != 0)) {
		return std::numeric_limits<Real>::max(); // over every low wall, under kWallNoTop; a pill uses its real height
	}
	if (traversal_def_.storeys.pitch_m > 0 && rec.known != 0 && rec.generation == s.generation) {
		return rec.ground_m + s.pos.y;
	}
	return data_.arena.ground_at(s.pos.x, s.pos.z) + s.pos.y;
}

// True when a body of radius r stands at (x, z) on the ground mesh, clear of the rock; `ground` gets the height.
// A level without a mesh has no footing to check: always true.
bool World::lands(Real x, Real z, Real r, Real &ground) const {
	ground = data_.arena.ground_at(x, z);
	if (data_.arena.ground_mesh.bins.empty()) {
		return true;
	}
	Real mesh = 0;
	// kFootingSlackM: a body slid along a wall on both storeys sits at its reach, which rounding may put a hair inside.
	return data_.arena.ground_mesh.height_at(x, z, mesh) &&
			!terrain_path_touches(Vec3{x, 0, z}, Vec3{x, 0, z}, r - kFootingSlackM);
}

// The safety net (#1277), after the tick's storey rule: an actor over no ground mesh whose feet are more than
// rescue_below_m under the ground it last stood on goes back to that spot, on the ground, and the event names where
// it fell. Otherwise a spot on the mesh, on the ground and not falling is the new last spot it stood on.
void World::rescue(uint64_t tick, int actor, Real &ground) {
	const StoreysDef &def = traversal_def_.storeys;
	const GroundMesh &mesh = data_.arena.ground_mesh;
	ActorState &s = state_.actors[actor];
	StoreyActor &rec = storeys_.actors[actor];
	if (def.rescue_below_m <= 0 || mesh.bins.empty()) {
		return;
	}
	Real height = 0;
	if (mesh.height_at(s.pos.x, s.pos.z, height)) {
		if (rec.falling == 0 && s.pos.y <= 0) {
			rec.stood = 1;
			rec.stood_x = s.pos.x;
			rec.stood_z = s.pos.z;
		}
		return;
	}
	if (rec.stood == 0) {
		return;
	}
	const Real stood_ground = data_.arena.ground_at(rec.stood_x, rec.stood_z);
	if (stood_ground - (s.pos.y + ground) <= def.rescue_below_m) {
		return;
	}
	Event e = make_event(tick, EV_GROUND_RESCUE, actor, -1, -1, def.storey_at(s.pos.x), def.storey_at(rec.stood_x));
	e.x = s.pos.x;
	e.z = s.pos.z;
	s.move_origin.x += rec.stood_x - s.pos.x;
	s.move_origin.z += rec.stood_z - s.pos.z;
	s.pos.x = rec.stood_x;
	s.pos.z = rec.stood_z;
	s.pos.y = 0;
	s.vel = Vec3{}; // a knockback or a jump's carry would take it straight back over the edge
	rec.falling = 0;
	rec.fall_mps = 0;
	ground = stood_ground;
	emit(e);
}

bool World::storey_restore(const StoreyState &snapshot) {
	for (const StoreyActor &actor : snapshot.actors) {
		if ((actor.known != 0 && actor.known != 1) || (actor.falling != 0 && actor.falling != 1) ||
				!std::isfinite(actor.ground_m) || !std::isfinite(actor.fall_mps) || actor.fall_mps < 0 ||
				!std::isfinite(actor.x) || !std::isfinite(actor.z) || (actor.stood != 0 && actor.stood != 1) ||
				!std::isfinite(actor.stood_x) || !std::isfinite(actor.stood_z)) {
			return false;
		}
	}
	storeys_ = snapshot;
	return true;
}

} // namespace combat
