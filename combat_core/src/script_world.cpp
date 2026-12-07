// A replay script's "world" list (#589, #674): world spawns and despawns at their ticks.
#include "script_world.h"

#include <algorithm>
#include <utility>

namespace combat::detail {

namespace {

using json = nlohmann::json;

// A world spawn (#589): {"kind", "x", "z"} required; "yaw_deg" 0, "team" 0, "hp_mult" 1, "damage_mult" 1,
// "group" 0, "room" -1 (the room at x, z), "flags" [] ("hidden", "no_leash") and "notes" optional.
bool parse_world_spawn(const json &o, const std::string &where, WorldSpawn &out, std::string &err) {
	if (!o.is_object()) {
		err = where + " must be an object";
		return false;
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		const std::string &k = it.key();
		if (k != "kind" && k != "x" && k != "z" && k != "yaw_deg" && k != "team" && k != "hp_mult" &&
				k != "damage_mult" && k != "group" && k != "room" && k != "flags" && k != "notes") {
			err = where + ": unknown key \"" + k + "\"";
			return false;
		}
	}
	auto kind = o.find("kind");
	if (kind == o.end() || !kind->is_string()) {
		err = where + ": \"kind\" must be a kind name";
		return false;
	}
	out = WorldSpawn{};
	out.kind = kind->get<std::string>();
	const auto real = [&](const char *key, Real &v, bool required) {
		auto f = o.find(key);
		if (f == o.end()) {
			if (required) {
				err = where + ": missing \"" + key + "\"";
			}
			return !required;
		}
		if (!f->is_number()) {
			err = where + ": \"" + key + "\" must be a number";
			return false;
		}
		v = static_cast<Real>(f->get<double>());
		return true;
	};
	const auto integer = [&](const char *key, int &v, int lo, int hi) {
		auto f = o.find(key);
		if (f == o.end()) {
			return true;
		}
		if (!f->is_number_integer() || f->get<int64_t>() < lo || f->get<int64_t>() > hi) {
			err = where + ": \"" + key + "\" must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) +
					"]";
			return false;
		}
		v = static_cast<int>(f->get<int64_t>());
		return true;
	};
	if (!real("x", out.x, true) || !real("z", out.z, true) || !real("yaw_deg", out.yaw_deg, false) ||
			!real("hp_mult", out.hp_mult, false) || !real("damage_mult", out.damage_mult, false) ||
			!integer("team", out.team, 0, kMaxSquad) || !integer("group", out.group, 0, 1 << 20) ||
			!integer("room", out.room, -1, 1 << 20)) {
		return false;
	}
	if (!(out.hp_mult > 0 && out.hp_mult <= 1000) || !(out.damage_mult >= 0 && out.damage_mult <= 1000)) {
		err = where + ": hp_mult must be in (0, 1000] and damage_mult in [0, 1000]";
		return false;
	}
	if (auto f = o.find("flags"); f != o.end()) {
		if (!f->is_array()) {
			err = where + ": \"flags\" must be an array of \"hidden\" and \"no_leash\"";
			return false;
		}
		for (const json &n : *f) {
			const std::string name = n.is_string() ? n.get<std::string>() : std::string();
			if (name == "hidden") {
				out.flags |= LEVEL_HIDDEN;
			} else if (name == "no_leash") {
				out.flags |= LEVEL_NO_LEASH;
			} else {
				err = where + ": unknown flag " + n.dump();
				return false;
			}
		}
	}
	return true;
}

} // namespace

bool parse_script_world(const json &world, std::vector<ScriptWorldEntry> &out, uint64_t &last_tick, std::string &err) {
	if (!world.is_array()) {
		err = "script: \"world\" must be an array";
		return false;
	}
	for (size_t i = 0; i < world.size(); ++i) {
		const json &e = world[i];
		const std::string where = "script: world[" + std::to_string(i) + "]";
		if (!e.is_object()) {
			err = where + " must be an object";
			return false;
		}
		for (auto it = e.begin(); it != e.end(); ++it) {
			if (it.key() != "tick" && it.key() != "spawn" && it.key() != "despawn" && it.key() != "notes") {
				err = where + ": unknown key \"" + it.key() + "\"";
				return false;
			}
		}
		auto tick = e.find("tick");
		if (tick == e.end() || !tick->is_number_unsigned() || tick->get<uint64_t>() == 0) {
			err = where + ": tick must be an integer >= 1";
			return false;
		}
		auto spawn = e.find("spawn");
		auto despawn = e.find("despawn");
		if ((spawn == e.end()) == (despawn == e.end())) {
			err = where + ": one of \"spawn\" or \"despawn\" (one command per entry)";
			return false;
		}
		ScriptWorldEntry we;
		we.tick = tick->get<uint64_t>();
		if (spawn != e.end()) {
			we.cmd.type = WCMD_SPAWN;
			if (!parse_world_spawn(*spawn, where + ".spawn", we.cmd.spawn, err)) {
				return false;
			}
		} else {
			if (!despawn->is_number_integer() || despawn->get<int64_t>() < 0 || despawn->get<int64_t>() >= kMaxActors) {
				err = where + ": \"despawn\" must be an actor in [0, " + std::to_string(kMaxActors - 1) + "]";
				return false;
			}
			we.cmd.type = WCMD_DESPAWN;
			we.cmd.actor = static_cast<int>(despawn->get<int64_t>());
		}
		last_tick = std::max(last_tick, we.tick);
		out.push_back(std::move(we));
	}
	std::stable_sort(out.begin(), out.end(),
			[](const ScriptWorldEntry &a, const ScriptWorldEntry &b) { return a.tick < b.tick; });
	return true;
}

} // namespace combat::detail
