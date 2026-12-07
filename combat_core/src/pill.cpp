// The pill (pill.h): a player's tick on a floor whose traversal config has a "pill" block. update_actor hands the
// tick here when the player is free (no move, no reaction); the walk is the kind's own (World::walk), the air and the
// jumps are this file's. Positions change by the walk, the flight and the sweep, as for any actor; the storeys rule
// (storeys.cpp) then reads the ground under the new spot.
#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <nlohmann/json.hpp>

namespace combat {
using namespace detail;

namespace {
bool real_in(const nlohmann::json &o, const char *key, Real &out, Real lo, Real hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number() || !std::isfinite(it->get<double>()) || it->get<double>() < lo ||
			it->get<double>() > hi) {
		err = std::string("pill.") + key + " is a number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = it->get<Real>();
	return true;
}

bool int_in(const nlohmann::json &o, const char *key, int &out, int lo, int hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number_integer() || it->get<int64_t>() < lo || it->get<int64_t>() > hi) {
		err = std::string("pill.") + key + " is a whole number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = static_cast<int>(it->get<int64_t>());
	return true;
}
} // namespace

bool parse_pill_def_json(const std::string &text, PillDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(text, nullptr, false);
	if (o.is_discarded() || !o.is_object()) {
		err = "pill must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		static const char *const known[] = {"gravity_mps2", "jump_mps", "air_jump_mps", "jumps", "hop_mps",
				"air_accel_mps2", "coyote_ticks", "buffer_ticks", "air_step_m", "slide_min_deg", "slide_max_mps", "slide_steer_mps2", "notes"};
		bool found = false;
		for (const char *k : known) {
			found = found || it.key() == k;
		}
		if (!found) {
			err = "pill: unknown key " + it.key();
			return false;
		}
	}
	PillDef d;
	Real slide_deg = 0;
	if (!real_in(o, "gravity_mps2", d.gravity_mps2, 1, 100, err) || !real_in(o, "jump_mps", d.jump_mps, Real(0.1), 50, err) ||
			!real_in(o, "air_jump_mps", d.air_jump_mps, 0, 50, err) || !int_in(o, "jumps", d.jumps, 1, 8, err) ||
			!real_in(o, "hop_mps", d.hop_mps, 0, 50, err) || !real_in(o, "air_accel_mps2", d.air_accel_mps2, 0, 200, err) ||
			!int_in(o, "coyote_ticks", d.coyote_ticks, 0, 60, err) || !int_in(o, "buffer_ticks", d.buffer_ticks, 0, 60, err) ||
			!real_in(o, "air_step_m", d.air_step_m, 0, 1, err) || !real_in(o, "slide_min_deg", slide_deg, 1, 89, err) ||
			!real_in(o, "slide_max_mps", d.slide_max_mps, 0, 50, err) ||
			!real_in(o, "slide_steer_mps2", d.slide_steer_mps2, 0, 200, err)) {
		return false;
	}
	// Loading only: rounded to 1e-6 so a platform's last bit of tan never decides a slope.
	d.slide_slope = Real(std::round(std::tan(double(slide_deg) * 3.14159265358979323846 / 180.0) * 1e6) / 1e6);
	d.enabled = true;
	out = d;
	return true;
}

bool ground_gradient(const GroundMesh &mesh, Real x, Real z, Real &dx, Real &dz) {
	if (mesh.bins.empty() || !std::isfinite(x) || !std::isfinite(z)) {
		return false;
	}
	const double gx = std::floor(double(x) / mesh.cell_m) - mesh.origin_x;
	const double gz = std::floor(double(z) / mesh.cell_m) - mesh.origin_z;
	if (gx < 0 || gz < 0 || gx >= mesh.columns || gz >= mesh.rows) {
		return false;
	}
	// The same triangle, the same tolerances as GroundMesh::height_at (level.cpp).
	for (int index : mesh.bins[static_cast<int>(gz) * mesh.columns + static_cast<int>(gx)]) {
		const GroundTriangle &t = mesh.triangles[index];
		const Real bx = t.b.x - t.a.x, by = t.b.y - t.a.y, bz = t.b.z - t.a.z;
		const Real cx = t.c.x - t.a.x, cy = t.c.y - t.a.y, cz = t.c.z - t.a.z;
		const Real px = x - t.a.x, pz = z - t.a.z;
		const Real determinant = bx * cz - bz * cx;
		const Real u = (px * cz - pz * cx) / determinant;
		const Real v = (bx * pz - bz * px) / determinant;
		if (u >= Real(-1e-5) && v >= Real(-1e-5) && u + v <= Real(1.00001)) {
			dx = (by * cz - cy * bz) / determinant;
			dz = (cy * bx - by * cx) / determinant;
			return true;
		}
	}
	return false;
}

bool World::pill_on(int i) const {
	const ActorState &s = state_.actors[i];
	if (!traversal_def_.pill.enabled || !data_.kinds[s.kind].player || s.move >= 0 || s.react_phase != RP_NONE) {
		return false;
	}
	// Terrain M32: on the ground a buffered move command (an attack, a skill, a spell, a dodge) takes the tick, so the
	// class's moves start on a terrain floor as anywhere; the jumps and the air stay the pill's.
	if (s.pos.y <= 0 && s.vel.y <= 0) {
		for (const BufferedCommand &b : s.buffer) {
			if (b.cmd >= 0 && b.frames_left > 0 && b.cmd != CMD_JUMP && b.cmd != CMD_JUMP_RELEASE) {
				return false;
			}
		}
	}
	return true;
}

// One free tick of a pill: the jump input, the walk on the ground or the flight in the air, the landing, the sweep.
// In the air, commands that start moves are not read: the buffer is emptied (pill_on hands a grounded pill with a move
// command to the moves first, terrain M32).
void World::step_pill(int i, uint64_t t, const Vec3 &from) {
	ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	const PillDef &pd = traversal_def_.pill;
	PillActor &a = pill_.actors[i];
	if (a.generation != s.generation) {
		a = PillActor{};
		a.generation = s.generation;
	}
	const PendingInput &p = pending_[i][t % kInputRing];
	if (p.tick == t && state_.descent == DESCENT_RUNNING) {
		if (p.commands & bit(CMD_JUMP)) {
			a.buffer = pd.buffer_ticks + 1; // usable this tick and buffer_ticks more
			a.held = 1;
		}
		if (p.commands & bit(CMD_JUMP_RELEASE)) {
			a.held = 0;
		}
	}
	for (BufferedCommand &b : s.buffer) {
		b = BufferedCommand{};
	}
	const bool grounded = s.pos.y <= 0 && s.vel.y <= 0;
	if (grounded) {
		a.jumps_used = 0;
		a.coyote = pd.coyote_ticks + 1;
		a.rising = 0;
		s.vel.y = 0;
	} else if (!a.airborne) {
		// Off an edge (the storeys rule lifted it over the drop): the walk's speed carries into the fall.
		s.vel.x = s.face_x * s.walk_mps;
		s.vel.z = s.face_z * s.walk_mps;
	}
	if (a.coyote > 0) {
		--a.coyote;
	}
	bool jumped = false;
	if (a.buffer > 0) {
		--a.buffer;
		if ((grounded || a.coyote > 0) && a.jumps_used == 0) {
			s.vel.y = pd.jump_mps;
			jumped = true;
		} else if (std::max(a.jumps_used, 1) < pd.jumps && pd.air_jump_mps > 0) {
			a.jumps_used = std::max(a.jumps_used, 1); // a jump in the air after walking off spends the ground's too
			s.vel.y = pd.air_jump_mps;
			jumped = true;
		}
		if (jumped) {
			++a.jumps_used;
			a.buffer = 0;
			a.coyote = 0;
			a.rising = 1;
			if (grounded) {
				s.vel.x = s.face_x * s.walk_mps;
				s.vel.z = s.face_z * s.walk_mps;
			}
		}
	}
	if (a.rising && !a.held && s.vel.y > pd.hop_mps) {
		s.vel.y = pd.hop_mps; // let go while rising: a short hop
		a.rising = 0;
	}
	if (grounded && !jumped && slide(i)) {
		a.sliding = 1;
	} else if (grounded && !jumped) {
		a.sliding = 0;
		walk(i);
		if (!s.walking) {
			s.walk_mps = 0;
		}
	} else {
		a.sliding = 0;
		// The air: toward the held direction at the walk's full speed (never below the speed it flies at, up to the
		// sprint), at most air_accel_mps2; facing turns to the held direction.
		Real wx = 0;
		Real wz = 0;
		rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
		const Real l2 = wx * wx + wz * wz;
		const Real flying = std::sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z);
		Real tx = 0;
		Real tz = 0;
		if (l2 > kMoveDeadZone * kMoveDeadZone) {
			const Real l = std::sqrt(l2);
			const Real top = std::min(std::max(full_speed(s, kd), flying), std::max(kd.run_speed, kd.sprint_speed));
			const Real speed = top * (l > Real(1) ? Real(1) : l);
			tx = wx / l * speed;
			tz = wz / l * speed;
			s.face_x = wx / l;
			s.face_z = wz / l;
		} else {
			tx = s.vel.x; // no key: it keeps its flight
			tz = s.vel.z;
		}
		const Real dx = tx - s.vel.x;
		const Real dz = tz - s.vel.z;
		const Real d = std::sqrt(dx * dx + dz * dz);
		const Real cap = pd.air_accel_mps2 * kDt;
		const Real k = d > cap ? cap / d : Real(1);
		s.vel.x += dx * k;
		s.vel.z += dz * k;
		s.pos.x += s.vel.x * kDt;
		s.pos.z += s.vel.z * kDt;
		integrate_vertical(s, pd.gravity_mps2);
		s.walk_mps = 0;
		if (s.vel.x != 0 || s.vel.z != 0) {
			s.moved = 1;
		}
		if (touched_ground(s)) {
			// Landed: no lock; the walk goes on at the flight's speed along the way it flies.
			s.pos.y = 0;
			s.vel.y = 0;
			a.rising = 0;
			const Real v = std::sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z);
			if (v > 0) {
				s.face_x = s.vel.x / v;
				s.face_z = s.vel.z / v;
			}
			s.walk_mps = std::min(v, std::max(kd.run_speed, kd.sprint_speed));
		}
	}
	a.airborne = s.pos.y > 0 ? 1 : 0;
	sweep_world(i, from);
}

// A grounded pill on ground steeper than slide_slope: it slides downhill, never up, and the walk is not read; false
// (nothing done) on gentler ground; a held key steers it a little across the slope. Its speed carries in (the walk's along its facing, on the first tick) and out (walk_mps and
// the facing follow the slide, so walking off the bottom, or onto gentle ground, goes on at the slide's speed).
bool World::slide(int i) {
	ActorState &s = state_.actors[i];
	const PillDef &pd = traversal_def_.pill;
	Real gx = 0;
	Real gz = 0;
	if (!ground_gradient(data_.arena.ground_mesh, s.pos.x, s.pos.z, gx, gz)) {
		return false;
	}
	const Real slope2 = gx * gx + gz * gz;
	if (slope2 <= pd.slide_slope * pd.slide_slope) {
		return false;
	}
	if (pill_.actors[i].sliding == 0) {
		s.vel.x = s.face_x * s.walk_mps;
		s.vel.z = s.face_z * s.walk_mps;
	}
	// Never uphill: the part of its speed up the slope is gone (a jump's carry, the walk's), the rest is kept. Then
	// downhill at g sin a cos a = g tan a / (1 + tan^2 a), horizontally; the top speed is along the ground.
	const Real slope = std::sqrt(slope2);
	const Real up = (s.vel.x * gx + s.vel.z * gz) / slope;
	if (up > 0) {
		s.vel.x -= gx / slope * up;
		s.vel.z -= gz / slope * up;
	}
	const Real acc = pd.gravity_mps2 * slope / (Real(1) + slope2) * kDt;
	s.vel.x -= gx / slope * acc;
	s.vel.z -= gz / slope * acc;
	// A little steering across the slope: the held direction's part across it, toward the run's speed, at most
	// slide_steer_mps2; never up or down it. No key: the slide keeps its sideways speed.
	Real wx = 0;
	Real wz = 0;
	rotate_by_yaw(s.in_move_x, s.in_move_z, s.in_yaw, wx, wz);
	const Real l2 = wx * wx + wz * wz;
	if (l2 > kMoveDeadZone * kMoveDeadZone) {
		const Real l = std::sqrt(l2);
		const Real sx = gz / slope; // across the slope (the gradient turned a quarter)
		const Real sz = -gx / slope;
		const Real target = (wx * sx + wz * sz) / l * data_.kinds[s.kind].run_speed * (l > Real(1) ? Real(1) : l);
		const Real d = target - (s.vel.x * sx + s.vel.z * sz);
		const Real cap = pd.slide_steer_mps2 * kDt;
		const Real k = d > cap ? cap : (d < -cap ? -cap : d);
		s.vel.x += sx * k;
		s.vel.z += sz * k;
	}
	Real v = std::sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z);
	const Real top = pd.slide_max_mps / std::sqrt(Real(1) + slope2); // horizontally
	if (v > top) {
		s.vel.x *= top / v;
		s.vel.z *= top / v;
		v = top;
	}
	s.pos.x += s.vel.x * kDt;
	s.pos.z += s.vel.z * kDt;
	if (v > 0) {
		s.face_x = s.vel.x / v;
		s.face_z = s.vel.z / v;
		s.moved = 1;
	}
	s.walk_mps = v;
	s.walking = 0;
	return true;
}

uint64_t World::pill_checksum(uint64_t sum) const {
	return traversal_def_.pill.enabled ? fnv1a(&pill_, sizeof(pill_), sum) : sum;
}

} // namespace combat
