#include "combat/world.h"

#include "internal.h"

#include <cmath>
#include <nlohmann/json.hpp>
#include <set>

namespace combat {
using namespace detail;
using nlohmann::json;

namespace {
bool number(const json &o, const char *key, Real &out) {
	const auto it = o.find(key);
	if (it == o.end() || !it->is_number()) {
		return false;
	}
	out = it->get<Real>();
	return std::isfinite(out);
}

bool keys(const json &o, std::initializer_list<const char *> allowed) {
	if (!o.is_object()) {
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		bool found = false;
		for (const char *key : allowed) {
			found = found || it.key() == key;
		}
		if (!found) {
			return false;
		}
	}
	return true;
}

// "storeys": {"pitch_m", "count", "fall_step_m", "climb_step_m", "rescue_below_m" (optional, #1277),
// "zones": [[min_x, min_z, max_x, max_z, to], ...]}: pitch_m is how far apart along x the storeys lie and count how
// many there are; a zone lies inside one storey's strip of the plane and hands to another storey.
bool parse_storeys(const json &o, StoreysDef &out) {
	Real count = 0;
	if (o.contains("rescue_below_m") && (!number(o, "rescue_below_m", out.rescue_below_m) || out.rescue_below_m <= 0)) {
		return false;
	}
	if (!keys(o, {"pitch_m", "count", "fall_step_m", "climb_step_m", "rescue_below_m", "zones", "bot_approaches"}) ||
			!number(o, "pitch_m", out.pitch_m) ||
			!number(o, "count", count) || !number(o, "fall_step_m", out.fall_step_m) ||
			!number(o, "climb_step_m", out.climb_step_m) || out.pitch_m <= 0 || count < 2 || count > kMaxStoreys ||
			count != std::floor(count) || out.fall_step_m <= 0 || out.climb_step_m <= 0 || !o.contains("zones") ||
			!o["zones"].is_array()) {
		return false;
	}
	out.count = static_cast<int>(count);
	for (const auto &z : o["zones"]) {
		if (!z.is_array() || z.size() != 5) {
			return false;
		}
		Real v[5];
		for (size_t i = 0; i < 5; ++i) {
			if (!z[i].is_number()) {
				return false;
			}
			v[i] = z[i].get<Real>();
			if (!std::isfinite(v[i])) {
				return false;
			}
		}
		if (v[0] > v[2] || v[1] > v[3] || v[4] != std::floor(v[4]) || v[4] < 0 || v[4] >= count) {
			return false;
		}
		const StoreyZone zone{v[0], v[1], v[2], v[3], static_cast<int>(v[4])};
		const int from = out.storey_at(zone.min_x);
		if (from < 0 || from != out.storey_at(zone.max_x) || from == zone.to) {
			return false;
		}
		out.zones.push_back(zone);
	}
	if (o.contains("bot_approaches")) {
		const auto &points = o["bot_approaches"];
		if (!points.is_array() || points.size() != out.zones.size()) {
			return false;
		}
		for (size_t i = 0; i < points.size(); ++i) {
			const auto &p = points[i];
			if (!p.is_array() || p.size() != 2 || !p[0].is_number() || !p[1].is_number()) {
				return false;
			}
			const Real x = p[0].get<Real>();
			const Real z = p[1].get<Real>();
			if (!std::isfinite(z) || out.storey_at(x) != out.storey_at(out.zones[i].min_x)) {
				return false;
			}
			out.bot_approaches.push_back(Vec3{x, 0, z});
		}
	}
	return true;
}
} // namespace

bool World::load_traversal(std::string_view text, std::string &err) {
	const json root = json::parse(text, nullptr, false);
	TraversalDef next;
	auto fail = [&]() { err = "invalid traversal config (realm or checkpoint markers)"; last_error_ = err; return false; };
	if (root.is_discarded() || !keys(root, {"realm", "checkpoints", "storeys", "pill"})) {
		return fail();
	}
	if (!root.contains("realm") || !root["realm"].is_string()) {
		return fail();
	}
	next.realm = root["realm"].get<std::string>();
	if (next.realm != "dungeon") {
		return fail();
	}
	if (root.contains("checkpoints")) {
		if (!root["checkpoints"].is_array()) {
			return fail();
		}
		std::set<std::string> ids;
		for (const auto &c : root["checkpoints"]) {
			CheckpointDef marker;
			if (!keys(c, {"id", "x", "z", "radius"}) || !c.contains("id") || !c["id"].is_string() ||
					!number(c, "x", marker.x) || !number(c, "z", marker.z) || !number(c, "radius", marker.radius) || marker.radius <= 0) {
				return fail();
			}
			marker.id = c["id"].get<std::string>();
			if (marker.id.empty() || !ids.insert(marker.id).second) {
				return fail();
			}
			next.checkpoints.push_back(marker);
		}
	}
	if (root.contains("storeys") && !parse_storeys(root["storeys"], next.storeys)) {
		err = "invalid traversal config (storeys: pitch_m, count, fall_step_m, climb_step_m and zones inside one storey)";
		last_error_ = err;
		return false;
	}
	if (root.contains("pill") && !parse_pill_def_json(root["pill"].dump(), next.pill, err)) {
		err = "invalid traversal config (" + err + ")";
		last_error_ = err;
		return false;
	}
	traversal_def_ = std::move(next);
	traversal_ = TraversalState{};
	storeys_ = StoreyState{};
	pill_ = PillState{};
	return true;
}

void World::finish_traversal(uint64_t tick) {
	if (traversal_def_.realm.empty()) {
		return;
	}
	for (int actor = 0; actor < state_.actor_count; ++actor) {
		const auto &s = state_.actors[actor];
		auto &record = traversal_.actors[actor];
		if (record.generation != s.generation) {
			record = TraversalActor{};
			record.generation = s.generation;
		}
		if (!s.active || s.ko || !data_.kinds[s.kind].player || s.move >= 0 ||
				s.react_phase != RP_NONE || s.freeze > 0 || s.pos.y > 0) {
			continue;
		}
		for (size_t index = 0; index < traversal_def_.checkpoints.size(); ++index) {
			const auto &c = traversal_def_.checkpoints[index];
			const Real dx = s.pos.x - c.x, dz = s.pos.z - c.z;
			if (dx * dx + dz * dz <= c.radius * c.radius && traversal_.actors[actor].checkpoint != static_cast<int>(index)) {
				traversal_.actors[actor].checkpoint = static_cast<int>(index);
				emit(make_event(tick, EV_CHECKPOINT, actor, -1, -1, static_cast<int>(index)));
			}
		}
	}
}

uint64_t World::traversal_checksum() const {
	const uint64_t sum = fnv1a(&traversal_, sizeof(traversal_));
	return pill_checksum(traversal_def_.storeys.pitch_m > 0 ? fnv1a(&storeys_, sizeof(storeys_), sum) : sum);
}

bool World::traversal_restore(const TraversalState &snapshot) {
	for (const auto &actor : snapshot.actors) {
		if (actor.checkpoint < -1 ||
				actor.checkpoint >= static_cast<int>(traversal_def_.checkpoints.size())) {
			return false;
		}
	}
	traversal_ = snapshot;
	return true;
}

} // namespace combat
