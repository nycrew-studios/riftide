// The Weeping Falls objectives (#1209, objectives.h): the module's names, its numbers from raid.json's `objectives`
// block, a level's raid.objectives block, its checksum and its step. #1209 declares; the rules come in their own
// files, run from step_objectives (objectives.h names them).
#include "combat/objectives.h"

#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <initializer_list>
#include <string>
#include <utility>

namespace combat {

namespace {

using nlohmann::json;

const char *const kObjectiveKindNames[OBJECTIVE_KIND_COUNT] = {"lever", "reliquary", "hinged_door"};
const char *const kDoorPhaseNames[] = {"closed", "open"};
const char *const kSigilWhereNames[] = {"chest", "carried", "ground", "gone", "crumbled"};
const char *const kTollKindNames[TOLL_KIND_COUNT] = {"lever", "reliquary", "unsealed", "hold_done", "wake", "sigil_return", "carry"};
constexpr int kMaxObjectiveTicks = 60 * 60 * 60 * 4; // four hours of ticks: a bound on every objectives time, not a rule
constexpr double kMaxObjectiveMetres = 100;          // a bound on a reach or a radius, as raid.json's loot_reach_m
constexpr double kMaxLevelMetres = 100000;           // a bound on a level position: finite in simulation precision

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = where + ": " + what;
	return false;
}

bool only_keys(const json &o, std::initializer_list<const char *> keys, const std::string &where, std::string &err) {
	if (!o.is_object()) {
		return fail(err, where, "expected an object");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		if (std::none_of(keys.begin(), keys.end(), [&](const char *k) { return it.key() == k; })) {
			return fail(err, where, "unknown key \"" + it.key() + "\"");
		}
	}
	return true;
}

bool int_in(const json &o, const char *key, int lo, int hi, const std::string &where, int32_t &out, std::string &err) {
	const auto f = o.find(key);
	if (f == o.end()) {
		return fail(err, where, std::string("missing \"") + key + "\"");
	}
	const double v = f->is_number() ? f->get<double>() : -1;
	if (!f->is_number() || !(v >= lo && v <= hi) || std::floor(v) != v) {
		return fail(err, where + "." + key, "must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = static_cast<int32_t>(v);
	return true;
}

// A number in [lo, hi] (above lo when open_lo), finite in simulation precision.
bool real_in(const json &o, const char *key, double lo, double hi, bool open_lo, const std::string &where, Real &out,
		std::string &err) {
	const auto f = o.find(key);
	if (f == o.end()) {
		return fail(err, where, std::string("missing \"") + key + "\"");
	}
	const double v = f->is_number() ? f->get<double>() : lo - 1;
	const Real r = static_cast<Real>(v);
	if (!f->is_number() || !(v >= lo && v <= hi) || (open_lo && v == lo) || !std::isfinite(r)) {
		return fail(err, where + "." + key, std::string("must be a number in ") + (open_lo ? "(" : "[") + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = r;
	return true;
}

bool position(const json &o, const char *key, const std::string &where, Real &out, std::string &err) {
	return real_in(o, key, -kMaxLevelMetres, kMaxLevelMetres, false, where, out, err);
}

// The `objectives` block of raid.json: every key, each in bounds.
bool parse_rules(const json &o, ObjectivesDef &out, std::string &err) {
	const std::string w = "raid.objectives";
	constexpr int T = kMaxObjectiveTicks;
	if (!only_keys(o, {"interact_reach_m", "lever_channel_ticks", "door_open_ticks", "hold_ticks", "hold_radius_m", "reliquary_channel_ticks", "hit_pause_ticks", "toll_cooldown_ticks", "toll_marker_ticks", "sigil_return_ticks", "sigil_pulse_ticks", "spawn_cutoff_tick", "carry_speed_permille", "carry_toll_ground_ticks", "notes"},
				w, err) ||
			!real_in(o, "interact_reach_m", 0, kMaxObjectiveMetres, true, w, out.interact_reach_m, err) ||
			!int_in(o, "lever_channel_ticks", 1, T, w, out.lever_channel_ticks, err) ||
			!int_in(o, "door_open_ticks", 1, T, w, out.door_open_ticks, err) ||
			!int_in(o, "hold_ticks", 1, T, w, out.hold_ticks, err) ||
			!real_in(o, "hold_radius_m", 0, kMaxObjectiveMetres, true, w, out.hold_radius_m, err) ||
			!int_in(o, "reliquary_channel_ticks", 1, T, w, out.reliquary_channel_ticks, err) ||
			!int_in(o, "hit_pause_ticks", 0, T, w, out.hit_pause_ticks, err) ||
			!int_in(o, "toll_cooldown_ticks", 0, T, w, out.toll_cooldown_ticks, err) ||
			!int_in(o, "toll_marker_ticks", 0, T, w, out.toll_marker_ticks, err) ||
			!int_in(o, "sigil_return_ticks", 1, T, w, out.sigil_return_ticks, err) ||
			!int_in(o, "sigil_pulse_ticks", 1, T, w, out.sigil_pulse_ticks, err) ||
			!int_in(o, "spawn_cutoff_tick", 0, T, w, out.spawn_cutoff_tick, err) ||
			!int_in(o, "carry_speed_permille", 1, 1000, w, out.carry_speed_permille, err) ||
			!int_in(o, "carry_toll_ground_ticks", 0, T, w, out.carry_toll_ground_ticks, err)) {
		return false;
	}
	out.loaded = true;
	return true;
}

// An array of at most cap entries under key (none when the key is missing).
bool list_of(const json &o, const char *key, size_t cap, const std::string &where, const json *&out, std::string &err) {
	const auto f = o.find(key);
	out = nullptr;
	if (f == o.end()) {
		return true;
	}
	if (!f->is_array() || f->size() > cap) {
		return fail(err, where + "." + key, "expected a list of at most " + std::to_string(cap));
	}
	out = &*f;
	return true;
}

bool parse_door(const json &e, const std::string &where, ObjectiveDoorDef &out, std::string &err) {
	if (!only_keys(e, {"points", "radius", "portcullis_height_m", "hinged_height_m", "notes"}, where, err) ||
			!real_in(e, "radius", 0, kMaxObjectiveMetres, true, where, out.radius_m, err) ||
			(e.contains("portcullis_height_m") &&
					!real_in(e, "portcullis_height_m", 0, kMaxObjectiveMetres, true, where, out.portcullis_height_m, err)) ||
			(e.contains("hinged_height_m") &&
					!real_in(e, "hinged_height_m", 0, kMaxObjectiveMetres, true, where, out.hinged_height_m, err))) {
		return false;
	}
	if (out.portcullis_height_m > 0 && out.hinged_height_m > 0) {
		return fail(err, where, "a door either lifts or hinges");
	}
	const auto points = e.find("points");
	if (points == e.end() || !points->is_array() || points->size() != static_cast<size_t>(kDoorPoints)) {
		return fail(err, where + ".points", "expected the segment's " + std::to_string(kDoorPoints) + " ends, [x, z] each");
	}
	for (int p = 0; p < kDoorPoints; ++p) {
		const json &pt = (*points)[static_cast<size_t>(p)];
		const json xz = pt.is_array() && pt.size() == 2 ? json{{"x", pt[0]}, {"z", pt[1]}} : json::object();
		const std::string wp = where + ".points[" + std::to_string(p) + "]";
		if (!position(xz, "x", wp, out.points[p][0], err) || !position(xz, "z", wp, out.points[p][1], err)) {
			return false;
		}
	}
	if (out.points[0][0] == out.points[1][0] && out.points[0][1] == out.points[1][1]) {
		return fail(err, where + ".points", "the two ends must differ");
	}
	return true;
}

// A place: kind, x and z; a lever names its door and side, a reliquary its chest, and neither the other's keys.
bool parse_place(const json &e, const std::string &where, const std::vector<ObjectiveDoorDef> &doors, int chests, int spawns,
		ObjectivePlaceDef &out, std::string &err) {
	if (!only_keys(e, {"kind", "x", "z", "door", "side", "chest", "boss_spawn", "channel_ticks", "notes"}, where, err) ||
			!position(e, "x", where, out.x, err) || !position(e, "z", where, out.z, err)) {
		return false;
	}
	const auto kind = e.find("kind");
	out.kind = kind != e.end() && kind->is_string() ? objective_kind_from_name(kind->get<std::string>()) : -1;
	if (out.kind < 0) {
		return fail(err, where + ".kind", "must be lever, hinged_door or reliquary");
	}
	int32_t v = 0;
	if (out.kind != OBJECTIVE_RELIQUARY) {
		if (e.contains("chest") || e.contains("boss_spawn") || e.contains("channel_ticks")) {
			return fail(err, where, "a door interaction cannot use reliquary fields");
		}
		if (doors.empty()) {
			return fail(err, where + ".door", "a door interaction needs a door in objectives.doors");
		}
		if (!int_in(e, "door", 0, static_cast<int>(doors.size()) - 1, where, v, err)) {
			return false;
		}
		out.door = v;
		if ((out.kind == OBJECTIVE_HINGED_DOOR) != (doors[v].hinged_height_m > 0)) {
			return fail(err, where + ".door", "the interaction must match the door's mechanism");
		}
		if (!int_in(e, "side", 0, 1, where, v, err)) {
			return false;
		}
		out.side = v;
		return true;
	}
	if (e.contains("door") || e.contains("side")) {
		return fail(err, where, "a reliquary has no \"door\" or \"side\"");
	}
	if (chests == 0) {
		return fail(err, where + ".chest", "a reliquary needs a chest in raid.chests");
	}
	if (!int_in(e, "chest", 0, chests - 1, where, v, err)) {
		return false;
	}
	out.chest = v;
	if (e.contains("boss_spawn")) {
		if (!int_in(e, "boss_spawn", 0, spawns - 1, where, v, err)) {
			return false;
		}
		out.boss_spawn = v;
	}
	if (e.contains("channel_ticks")) {
		if (!int_in(e, "channel_ticks", 1, kMaxObjectiveTicks, where, v, err)) {
			return false;
		}
		out.channel_ticks = v;
	}
	return true;
}

bool parse_level(const json &o, int chests, int spawns, ObjectivesLevelDef &out, std::string &err) {
	const std::string w = "arena.raid.objectives";
	if (!only_keys(o, {"places", "hold", "ward", "sigils", "doors", "chasms", "notes"}, w, err)) {
		return false;
	}
	const json *list = nullptr;
	if (!list_of(o, "doors", kMaxDoors, w, list, err)) {
		return false;
	}
	for (size_t i = 0; list != nullptr && i < list->size(); ++i) {
		ObjectiveDoorDef d;
		if (!parse_door((*list)[i], w + ".doors[" + std::to_string(i) + "]", d, err)) {
			return false;
		}
		out.doors.push_back(d);
	}
	if (!list_of(o, "places", kMaxPlaces, w, list, err)) {
		return false;
	}
	for (size_t i = 0; list != nullptr && i < list->size(); ++i) {
		ObjectivePlaceDef p;
		if (!parse_place((*list)[i], w + ".places[" + std::to_string(i) + "]", out.doors, chests, spawns, p,
					err)) {
			return false;
		}
		out.places.push_back(p);
	}
	if (const auto hold = o.find("hold"); hold != o.end()) {
		const std::string wh = w + ".hold";
		if (!only_keys(*hold, {"x", "z", "notes"}, wh, err) || !position(*hold, "x", wh, out.hold_x, err) ||
				!position(*hold, "z", wh, out.hold_z, err)) {
			return false;
		}
		out.has_hold = true;
	}
	if (const auto ward = o.find("ward"); ward != o.end()) {
		const std::string ww = w + ".ward";
		int32_t spawn = -1;
		if (!only_keys(*ward, {"spawn", "notes"}, ww, err)) {
			return false;
		}
		if (spawns == 0) {
			return fail(err, ww + ".spawn", "the ward needs a monster in the level's spawns");
		}
		if (!int_in(*ward, "spawn", 0, spawns - 1, ww, spawn, err)) {
			return false;
		}
		out.ward_spawn = spawn;
	}
	if (!list_of(o, "sigils", kMaxSigils, w, list, err)) {
		return false;
	}
	for (size_t i = 0; list != nullptr && i < list->size(); ++i) {
		const json &e = (*list)[i];
		const std::string ws = w + ".sigils[" + std::to_string(i) + "]";
		ObjectiveSigilDef s;
		int32_t chest = 0;
		if (!only_keys(e, {"chest", "item", "notes"}, ws, err)) {
			return false;
		}
		if (chests == 0) {
			return fail(err, ws + ".chest", "a sigil needs a chest in raid.chests");
		}
		if (!int_in(e, "chest", 0, chests - 1, ws, chest, err)) {
			return false;
		}
		const auto item = e.find("item");
		if (item == e.end() || !item->is_string() || item->get<std::string>().empty()) {
			return fail(err, ws + ".item", "expected an item id from poses/items.json");
		}
		s.chest = chest;
		s.item = item->get<std::string>();
		out.sigils.push_back(std::move(s));
	}
	if (!list_of(o, "chasms", kMaxChasms, w, list, err)) {
		return false;
	}
	for (size_t i = 0; list != nullptr && i < list->size(); ++i) {
		const json &e = (*list)[i];
		const std::string wc = w + ".chasms[" + std::to_string(i) + "]";
		ObjectiveChasmDef c;
		if (!only_keys(e, {"min_x", "min_z", "max_x", "max_z", "notes"}, wc, err) ||
				!position(e, "min_x", wc, c.min_x, err) || !position(e, "min_z", wc, c.min_z, err) ||
				!position(e, "max_x", wc, c.max_x, err) || !position(e, "max_z", wc, c.max_z, err)) {
			return false;
		}
		if (!(c.min_x < c.max_x && c.min_z < c.max_z)) {
			return fail(err, wc, "min_x and min_z must be below max_x and max_z");
		}
		out.chasms.push_back(c);
	}
	for (const ObjectivePlaceDef &p : out.places) {
		if (p.boss_spawn < 0) {
			continue;
		}
		if (out.ward_spawn == p.boss_spawn || out.sigils.empty()) {
			return fail(err, w, "an ordinary boss reliquary needs an unwarded boss and a sigil");
		}
		for (const auto &sigil : out.sigils) {
			if (sigil.chest == p.chest) {
				return fail(err, w, "a reliquary cannot contain its own key");
			}
		}
	}
	out.has_objectives = true;
	return true;
}

} // namespace

const char *objective_kind_name(int kind) {
	return (kind >= 0 && kind < OBJECTIVE_KIND_COUNT) ? kObjectiveKindNames[kind] : "";
}

int objective_kind_from_name(std::string_view name) {
	for (int k = 0; k < OBJECTIVE_KIND_COUNT; ++k) {
		if (name == kObjectiveKindNames[k]) {
			return k;
		}
	}
	return -1;
}

const char *door_phase_name(int phase) {
	return (phase >= DOOR_CLOSED && phase <= DOOR_OPEN) ? kDoorPhaseNames[phase] : "";
}

const char *sigil_where_name(int where) {
	return (where >= SIGIL_CHEST && where <= SIGIL_CRUMBLED) ? kSigilWhereNames[where] : "";
}

const char *toll_kind_name(int kind) {
	return (kind >= 0 && kind < TOLL_KIND_COUNT) ? kTollKindNames[kind] : "";
}

bool load_objectives_rules(const RaidData &data, ObjectivesDef &out, std::string &err) {
	out = ObjectivesDef{};
	if (data.raid_text.empty()) {
		return true;
	}
	const json root = json::parse(data.raid_text, nullptr, false);
	const auto block = root.is_object() ? root.find("objectives") : root.end();
	if (block == root.end()) {
		return fail(err, "raid", "missing \"objectives\"");
	}
	ObjectivesDef check;
	if (!parse_rules(*block, check, err)) {
		return false;
	}
	json effect = *block;
	const std::string prefix = "raid.objectives.";
	for (const RaidTunable &t : data.tunables) {
		if (t.key.rfind(prefix, 0) == 0) {
			effect[t.key.substr(prefix.size())] = t.value; // the block is flat: a key is one name
		}
	}
	return parse_rules(effect, out, err);
}

bool load_level_objectives_json(ObjectivesLevelDef &out, std::string_view text, std::string &err) {
	const json root = json::parse(text, nullptr, false);
	if (!root.is_object()) {
		return fail(err, "arena", "expected a JSON object");
	}
	const auto raid = root.find("raid");
	const auto block = raid != root.end() && raid->is_object() ? raid->find("objectives") : root.end();
	if (raid == root.end() || !raid->is_object() || block == raid->end()) {
		out = ObjectivesLevelDef{};
		return true;
	}
	const auto chests = raid->find("chests");
	const auto spawns = root.find("spawns");
	const int chest_count = chests != raid->end() && chests->is_array() ? static_cast<int>(chests->size()) : 0;
	const int spawn_count = spawns != root.end() && spawns->is_array() ? static_cast<int>(spawns->size()) : 0;
	ObjectivesLevelDef level;
	if (!parse_level(*block, chest_count, spawn_count, level, err)) {
		return false;
	}
	out = std::move(level);
	return true;
}

// ---------------------------------------------------------------------------
// World

// load_arena's (#1209): the level's objectives block, after its raid block, parsed into a local; load_level then loads
// the level itself, and only once it did does the block replace the old one (#1213, from #1209's review): a new level
// starts its objectives over, on when it has a block. Any failure keeps the level's objectives as they were.
bool World::load_objectives_level(std::string_view json_text, std::string &err, const std::function<bool()> &load_level) {
	ObjectivesLevelDef level;
	if (!load_level_objectives_json(level, json_text, err) || !load_level()) {
		return false;
	}
	objectives_level_ = std::move(level);
	objectives_ = ObjectivesState{};
	objectives_.on = objectives_level_.has_objectives ? 1 : 0;
	return true;
}

uint64_t World::objectives_checksum() const {
	return fnv1a(&objectives_, sizeof(ObjectivesState)); // no padding (objectives.h): the bytes are well defined
}

// The first step of step_raid. Its rules join here in this order, each in its own file: the interact channel and the
// tolls (#1213), the ward and the bell hold (#1215), the sigils (#1221), the reliquary (#1222), the doors (#1224) and
// the clapper carry (#1226). Sigils are reconciled after raid deaths so their owner is current on the same tick.
void World::step_objectives(uint64_t t) {
	if (objectives_.on == 0 || !objectives_def_.loaded || !raid_data_.ready) {
		return;
	}
	step_portcullises(t);
	step_interact(t);
	step_ward(t); // #1215: the bell hold, and the ward's wake at the end of the tick it rings
}

} // namespace combat
