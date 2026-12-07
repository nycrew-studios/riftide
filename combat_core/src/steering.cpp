// Pack steering (steering.h, #2207): the rules block at load, and the sideways nudge brain.cpp gives a chasing
// monster's walk.
#include "combat/steering.h"

#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <nlohmann/json.hpp>

namespace combat {
using namespace detail;

namespace {
bool steer_real(const nlohmann::json &o, const char *key, Real &out, Real lo, Real hi, std::string &err) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number() || !std::isfinite(it->get<double>()) || it->get<double>() < lo ||
			it->get<double>() > hi) {
		err = std::string("pack_steer.") + key + " is a number in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]";
		return false;
	}
	out = it->get<Real>();
	return true;
}
} // namespace

bool parse_pack_steer_json(const std::string &text, PackSteerDef &out, std::string &err) {
	const nlohmann::json o = nlohmann::json::parse(text, nullptr, false);
	if (o.is_discarded() || !o.is_object()) {
		err = "pack_steer must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		const std::string &k = it.key();
		if (k != "separation_widths" && k != "separation_weight" && k != "pocket_share" && k != "notes") {
			err = "pack_steer: unknown key " + k;
			return false;
		}
	}
	PackSteerDef d;
	if (!steer_real(o, "separation_widths", d.separation_widths, Real(1.01), 10, err) ||
			!steer_real(o, "separation_weight", d.separation_weight, Real(0.01), 10, err) ||
			!steer_real(o, "pocket_share", d.pocket_share, 0, 1, err)) {
		return false;
	}
	d.enabled = true;
	out = d;
	return true;
}

// The nudge on this tick's walk (steering.h): `in` holds the walk's move (forward under a camera yaw that looks
// where it goes, steer_toward); a walk that stands (no move) is left alone. Squadmates in id order.
void World::pack_steer(int i, PendingInput &in) {
	const PackSteerDef &ps = data_.rules.pack_steer;
	if (!ps.enabled || in.move_z == 0) {
		return;
	}
	const ActorState &s = state_.actors[i];
	const Real radius_m = data_.kinds[s.kind].push_radius;
	const bool grouped = (s.level_flags & LEVEL_GROUPED) != 0; // #2216: its own grouped pack keeps a tighter spread
	// Its slot's side, right (+1) for an odd slot: the tie-break for a squadmate dead ahead and for a pocket.
	const Real slot_side = (i & 1) ? Real(1) : Real(-1);
	Real fx = 0;
	Real fz = 0;
	yaw_forward(in.yaw, fx, fz);
	Real net = 0;   // the nudges summed, signed: > 0 to the right of the walk
	Real total = 0; // their sizes summed
	for (int j = 0; j < state_.actor_count; ++j) {
		const ActorState &o = state_.actors[j];
		const ActorKindDef &ko = data_.kinds[o.kind];
		if (j == i || !o.active || o.ko || o.team != s.team || ko.player || !ko.brain.enabled || concealed(o)) {
			continue; // a squadmate is a live monster of its side: never a player or a brainless kind
		}
		const Real touch_m = radius_m + ko.push_radius;
		const bool packmate = grouped && (o.level_flags & LEVEL_GROUPED) != 0 && o.home_room == s.home_room &&
				o.level_group == s.level_group;
		const Real reach_m = touch_m * (packmate ? data_.rules.pack_group.separation_widths : ps.separation_widths);
		const Real ax = s.pos.x - o.pos.x;
		const Real az = s.pos.z - o.pos.z;
		const Real d2 = ax * ax + az * az;
		if (d2 >= reach_m * reach_m) {
			continue;
		}
		const Real dist_m = std::sqrt(d2);
		const Real close = dist_m <= touch_m ? Real(1) : (reach_m - dist_m) / (reach_m - touch_m);
		// Away from the squadmate, as a cosine against the walk: -1 when it stands dead ahead.
		const Real along = dist_m > kMoveDeadZone ? (ax * fx + az * fz) / dist_m : Real(-1);
		const Real size = close * (Real(1) - along) * Real(0.5);
		// Sideways, away from it: the sign of (away . right of the walk) picks the side; dead ahead, its slot does.
		const Real cross = az * fx - ax * fz;
		const Real side = cross > 0 ? Real(1) : cross < 0 ? Real(-1)
														  : slot_side;
		net += size * side;
		total += size;
	}
	if (!(total > 0)) {
		return;
	}
	// Squadmates on both sides (ahead: a gap too narrow for its body) would cancel their nudges and walk it into the
	// gap: when the signed sum is under pocket_share of the sizes, the whole push goes to its slot's side, which no
	// tick-to-tick wobble of the sum can flip. This also fires abreast, in the middle of a line, where it turns
	// the walker toward a neighbour: measured over 19 layouts, the ahead-only test blocked 770 ticks against this
	// one's 520 (#2207). Right of (fx, fz) is (-fz, fx).
	const bool pocket = std::abs(net) < total * ps.pocket_share;
	const Real push = (pocket ? slot_side * total : net) * ps.separation_weight;
	Real dx = 0;
	Real dz = 0;
	if (!normalize_xz(fx - fz * push, fz + fx * push, dx, dz)) {
		return;
	}
	in.yaw = det_atan2(-dx, -dz);
}

} // namespace combat
