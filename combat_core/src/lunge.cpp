// Lunges stop at weapon range (#1585, combat/lunge.h).
#include "combat/lunge.h"

#include "combat/world.h"

#include "internal.h"
#include "nlohmann/json.hpp"

#include <algorithm>
#include <cmath>

namespace combat {

using namespace detail;

namespace {

// The furthest a move's hitboxes reach ahead of the body: an arc's outer radius, else a capsule's or sphere's
// furthest forward end plus its radius.
Real far_reach(const MoveDef &md) {
	Real reach = 0;
	for (const HitboxDef &h : md.hitboxes) {
		reach = std::max(reach, h.shape == Shape::Arc ? h.radius : std::max(h.a.z, h.b.z) + h.radius);
	}
	return reach;
}

} // namespace

bool parse_lunge_stop_json(std::string_view json_text, LungeStopDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(json_text, nullptr, false);
	if (o.is_null()) {
		out = LungeStopDef{};
		return true;
	}
	if (o.is_discarded() || !o.is_object()) {
		err = "must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (it.key() != "reach_share" && it.key() != "half_angle_deg" && it.key() != "notes") {
			err = "unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	const auto share = o.find("reach_share");
	const auto half = o.find("half_angle_deg");
	if (share == o.end() || !share->is_number() || half == o.end() || !half->is_number()) {
		err = "needs reach_share and half_angle_deg (numbers)";
		return false;
	}
	LungeStopDef d;
	d.enabled = true;
	d.reach_share = static_cast<Real>(share->get<double>());
	d.half_angle_deg = static_cast<Real>(half->get<double>());
	if (!(d.reach_share > 0 && d.reach_share <= 2)) {
		err = "reach_share must be in (0, 2]";
		return false;
	}
	if (!(d.half_angle_deg > 0 && d.half_angle_deg <= 90)) {
		err = "half_angle_deg must be in (0, 90]";
		return false;
	}
	d.cos_half = det_cos(d.half_angle_deg * kPi / Real(180));
	out = d;
	return true;
}

// Actor i's step this tick (root motion plus carry, as apply_root_motion takes it), cut along its facing so it ends
// no nearer than its kind's lunge_stop allows to any body it can hit in front of it, other than a lying body it
// steps over (#486). Bodies in index order; the nearest limit wins.
void World::stop_lunge(int i, Vec3 &d) const {
	const ActorState &s = state_.actors[i];
	const ActorKindDef &kd = data_.kinds[s.kind];
	if (!kd.lunge_stop.enabled || s.move < 0 || data_.moves[s.move].hitboxes.empty()) {
		return;
	}
	const Real step = d.x * s.face_x + d.z * s.face_z;
	if (!(step > 0)) {
		return;
	}
	const Real stop_at = far_reach(data_.moves[s.move]) * kd.scale * kd.lunge_stop.reach_share;
	Real room = step;
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		if (j == i || !o.active || o.ko || concealed(o) || !relation(i, j).hits || passes_over(j, i)) {
			continue;
		}
		const Real dx = o.pos.x - s.pos.x;
		const Real dz = o.pos.z - s.pos.z;
		const Real ahead = dx * s.face_x + dz * s.face_z;
		if (!(ahead > 0) || ahead < std::sqrt(dx * dx + dz * dz) * kd.lunge_stop.cos_half) {
			continue;
		}
		room = std::min(room, std::max(Real(0), ahead - stop_at));
	}
	if (room < step) {
		d.x -= s.face_x * (step - room);
		d.z -= s.face_z * (step - room);
	}
}

} // namespace combat
