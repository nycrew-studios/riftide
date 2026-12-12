// Loaders for poses/ JSON. Exceptions are off in the GDExtension build
// (JSON_NOEXCEPTION in both builds), so every access checks the type first.
#include "combat/data.h"
#include "combat/stacks.h" // #1353, and raid.h through it

#include "internal.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <initializer_list>
#include <string>
#include <utility>

namespace combat {

namespace {

using json = nlohmann::json;

struct Reader {
	std::string *err;
	std::string where;

	bool fail(const std::string &msg) const {
		*err = where + ": " + msg;
		return false;
	}
	Reader at(const std::string &sub) const { return Reader{err, where + "." + sub}; }
};

bool parse_text(std::string_view text, json &out, const char *what, std::string &err) {
	out = json::parse(text.begin(), text.end(), nullptr, /*allow_exceptions=*/false, /*ignore_comments=*/false);
	if (out.is_discarded()) {
		err = std::string(what) + ": invalid JSON";
		return false;
	}
	return true;
}

bool check_keys(const json &o, std::initializer_list<const char *> allowed, const Reader &r) {
	if (!o.is_object()) {
		return r.fail("expected an object");
	}
	for (auto it = o.begin(); it != o.end(); ++it) {
		bool ok = false;
		for (const char *k : allowed) {
			if (it.key() == k) {
				ok = true;
				break;
			}
		}
		if (!ok) {
			return r.fail("unknown key \"" + it.key() + "\"");
		}
	}
	return true;
}

const json *member(const json &o, const char *key) {
	if (!o.is_object()) {
		return nullptr;
	}
	auto it = o.find(key);
	return it == o.end() ? nullptr : &*it;
}

bool to_int(const json &v, int &out, const Reader &r) {
	if (!v.is_number_integer()) {
		return r.fail("expected an integer");
	}
	const int64_t n = v.get<int64_t>();
	if (n < INT32_MIN || n > INT32_MAX) {
		return r.fail("integer out of range");
	}
	out = static_cast<int>(n);
	return true;
}

bool to_real(const json &v, Real &out, const Reader &r) {
	if (!v.is_number()) {
		return r.fail("expected a number");
	}
	out = static_cast<Real>(v.get<double>());
	return true;
}

bool req_int(const json &o, const char *key, int &out, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr) {
		return r.fail(std::string("missing \"") + key + "\"");
	}
	return to_int(*v, out, r.at(key));
}

bool opt_int(const json &o, const char *key, int &out, int def, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr || v->is_null()) {
		out = def;
		return true;
	}
	return to_int(*v, out, r.at(key));
}

bool req_real(const json &o, const char *key, Real &out, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr) {
		return r.fail(std::string("missing \"") + key + "\"");
	}
	return to_real(*v, out, r.at(key));
}

bool opt_real(const json &o, const char *key, Real &out, Real def, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr || v->is_null()) {
		out = def;
		return true;
	}
	return to_real(*v, out, r.at(key));
}

bool opt_bool(const json &o, const char *key, bool &out, bool def, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr || v->is_null()) {
		out = def;
		return true;
	}
	if (!v->is_boolean()) {
		return r.at(key).fail("expected true or false");
	}
	out = v->get<bool>();
	return true;
}

bool req_bool(const json &o, const char *key, bool &out, const Reader &r) {
	if (member(o, key) == nullptr) {
		return r.fail(std::string("missing \"") + key + "\"");
	}
	return opt_bool(o, key, out, false, r);
}

// Missing or null -> empty string.
bool opt_string(const json &o, const char *key, std::string &out, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr || v->is_null()) {
		out.clear();
		return true;
	}
	if (!v->is_string()) {
		return r.at(key).fail("expected a string or null");
	}
	out = v->get<std::string>();
	return true;
}

bool req_present(const json &o, const char *key, const Reader &r) {
	if (member(o, key) == nullptr) {
		return r.fail(std::string("missing \"") + key + "\"");
	}
	return true;
}

bool to_window(const json &v, FrameWindow &out, const Reader &r) {
	if (!v.is_array() || v.size() != 2 || !v[0].is_number_integer() || !v[1].is_number_integer()) {
		return r.fail("expected [first, last] frames");
	}
	if (!to_int(v[0], out.first, r) || !to_int(v[1], out.last, r)) {
		return false;
	}
	if (out.first < 1 || out.last < out.first) {
		return r.fail("frames must satisfy 1 <= first <= last");
	}
	return true;
}

bool req_window(const json &o, const char *key, FrameWindow &out, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr) {
		return r.fail(std::string("missing \"") + key + "\"");
	}
	return to_window(*v, out, r.at(key));
}

bool req_vec3(const json &o, const char *key, Vec3 &out, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr || !v->is_array() || v->size() != 3) {
		return r.at(key).fail("expected [right, up, forward]");
	}
	const Reader rr = r.at(key);
	return to_real((*v)[0], out.x, rr) && to_real((*v)[1], out.y, rr) && to_real((*v)[2], out.z, rr);
}

bool req_pair(const json &o, const char *key, Real &lo, Real &hi, const char *what, const Reader &r) {
	const json *v = member(o, key);
	if (v == nullptr || !v->is_array() || v->size() != 2) {
		return r.at(key).fail(std::string("expected ") + what);
	}
	const Reader rr = r.at(key);
	return to_real((*v)[0], lo, rr) && to_real((*v)[1], hi, rr);
}

bool string_list(const json &o, const char *key, std::vector<std::string> &out, const Reader &r) {
	out.clear();
	const json *v = member(o, key);
	if (v == nullptr) {
		return r.fail(std::string("missing \"") + key + "\"");
	}
	if (!v->is_array()) {
		return r.at(key).fail("expected an array of names");
	}
	for (const json &e : *v) {
		if (!e.is_string()) {
			return r.at(key).fail("expected an array of names");
		}
		out.push_back(e.get<std::string>());
	}
	return true;
}

bool check_schema(const json &o, const Reader &r) {
	int schema = 0;
	if (!req_int(o, "schema", schema, r)) {
		return false;
	}
	if (schema != kSchemaVersion) {
		return r.fail("schema " + std::to_string(schema) + " is not supported (expected " +
				std::to_string(kSchemaVersion) + ")");
	}
	return true;
}

bool window_in_move(const FrameWindow &w, int total, const Reader &r) {
	if (w.last > total) {
		return r.fail("frames [" + std::to_string(w.first) + ", " + std::to_string(w.last) +
				"] run past the move's last frame " + std::to_string(total));
	}
	return true;
}

// A motion ease by name; empty = linear.
bool parse_ease(const std::string &name, Ease &out, const Reader &r) {
	if (name.empty() || name == "linear") {
		out = Ease::Linear;
	} else if (name == "out") {
		out = Ease::Out;
	} else if (name == "in") {
		out = Ease::In;
	} else if (name == "in_out") {
		out = Ease::InOut;
	} else {
		return r.fail("ease must be \"linear\", \"out\", \"in\" or \"in_out\"");
	}
	return true;
}

// The array o[key] into out, each element read by parse(element, total, out entry, reader at key[i]); fails
// when the key is missing or not an array.
template <typename T, typename Parse>
bool parse_array(const json &o, const char *key, int total, std::vector<T> &out, const Reader &r, Parse parse) {
	const json *a = member(o, key);
	if (a == nullptr || !a->is_array()) {
		return r.fail(std::string("\"") + key + "\" must be an array");
	}
	for (size_t i = 0; i < a->size(); ++i) {
		T d;
		if (!parse((*a)[i], total, d, r.at(std::string(key) + "[" + std::to_string(i) + "]"))) {
			return false;
		}
		out.push_back(std::move(d));
	}
	return true;
}

bool parse_move_kind(const json &o, MoveDef &m, const Reader &r) {
	std::string kind;
	if (!opt_string(o, "kind", kind, r)) {
		return false;
	}
	if (kind == "attack") {
		m.kind = MoveKind::Attack;
	} else if (kind == "dodge") {
		m.kind = MoveKind::Dodge;
	} else if (kind == "jump") {
		m.kind = MoveKind::Jump;
	} else if (kind == "guard") {
		m.kind = MoveKind::Guard;
	} else {
		return r.fail("kind must be \"attack\", \"dodge\", \"jump\" or \"guard\"");
	}
	return true;
}

bool parse_phases(const json &o, MoveDef &m, const Reader &r) {
	const json *phases = member(o, "phases");
	if (phases == nullptr) {
		return r.fail("missing \"phases\"");
	}
	const Reader rp = r.at("phases");
	if (!check_keys(*phases, {"startup", "active", "recovery"}, rp) || !req_int(*phases, "startup", m.startup, rp) ||
			!req_int(*phases, "active", m.active, rp) || !req_int(*phases, "recovery", m.recovery, rp)) {
		return false;
	}
	if (m.startup < 0 || m.active < 0 || m.recovery < 0 || m.total() < 1) {
		return rp.fail("phase lengths must be >= 0 and sum to at least 1");
	}
	return true;
}

// from_idle, facing, damage, reaction, hitstop, cooldown and stamina.
bool parse_basics(const json &o, MoveDef &m, const Reader &r) {
	if (!opt_bool(o, "from_idle", m.from_idle, false, r)) {
		return false;
	}
	std::string facing;
	if (!opt_string(o, "facing", facing, r)) {
		return false;
	}
	if (facing.empty() || facing == "input") {
		m.facing = Facing::Input;
	} else if (facing == "away_from_input") {
		m.facing = Facing::AwayFromInput;
	} else if (facing == "command") {
		m.facing = Facing::Command;
	} else if (facing == "aim") {
		m.facing = Facing::Aim; // #594
	} else {
		return r.fail("facing must be \"input\", \"away_from_input\", \"command\" or \"aim\"");
	}
	// aim_frames (#594): optional, null or absent = only the first frame turns to the aim.
	const json *aim_frames = member(o, "aim_frames");
	if (aim_frames != nullptr && !aim_frames->is_null()) {
		if (m.facing != Facing::Aim) {
			return r.at("aim_frames").fail("only a move with \"facing\": \"aim\" has aim_frames");
		}
		if (!req_window(o, "aim_frames", m.aim_frames, r) || !window_in_move(m.aim_frames, m.total(), r.at("aim_frames"))) {
			return false;
		}
	}
	if (!req_int(o, "damage", m.damage, r) || !req_present(o, "reaction", r) ||
			!opt_string(o, "reaction", m.reaction_name, r) || !req_present(o, "hitstop", r) ||
			!opt_int(o, "hitstop", m.hitstop, -1, r)) {
		return false;
	}
	if (m.damage < 0) {
		return r.fail("damage must be >= 0");
	}
	if (m.hitstop < -1) {
		return r.fail("hitstop must be >= 0 or null");
	}
	if (!req_int(o, "cooldown_frames", m.cooldown_frames, r) || !opt_real(o, "stamina_cost", m.stamina_cost, 0, r)) {
		return false;
	}
	if (m.cooldown_frames < 0 || m.stamina_cost < 0) {
		return r.fail("cooldown_frames and stamina_cost must be >= 0");
	}
	return true;
}

// Target bonus (#132): optional, null or absent = none.
bool parse_target_bonus(const json &o, MoveDef &m, const Reader &r) {
	const json *bonus = member(o, "target_bonus");
	if (bonus == nullptr || bonus->is_null()) {
		return true;
	}
	const Reader rb = r.at("target_bonus");
	m.target_bonus.enabled = true;
	if (!check_keys(*bonus, {"reaction", "damage_mult"}, rb) ||
			!opt_string(*bonus, "reaction", m.target_bonus.reaction_name, rb) ||
			!req_real(*bonus, "damage_mult", m.target_bonus.damage_mult, rb)) {
		return false;
	}
	if (m.target_bonus.reaction_name.empty() || m.target_bonus.damage_mult < 0) {
		return rb.fail("needs a reaction and damage_mult >= 0");
	}
	return true;
}

bool parse_invulnerable(const json &o, MoveDef &m, const Reader &r) {
	const json *inv = member(o, "invulnerable");
	if (inv == nullptr || inv->is_null()) {
		return true;
	}
	return to_window(*inv, m.invulnerable, r.at("invulnerable")) &&
			window_in_move(m.invulnerable, m.total(), r.at("invulnerable"));
}

bool parse_hitbox(const json &h, int total, HitboxDef &hb, const Reader &rh) {
	std::string shape;
	if (!opt_string(h, "shape", shape, rh) || !req_window(h, "frames", hb.frames, rh) ||
			!window_in_move(hb.frames, total, rh) || !opt_int(h, "group", hb.group, 0, rh) ||
			!opt_string(h, "reaction", hb.reaction_name, rh)) {
		return false;
	}
	if (shape == "capsule") {
		hb.shape = Shape::Capsule;
		if (!check_keys(h, {"frames", "shape", "a", "b", "radius", "group", "bone", "reaction"}, rh) ||
				!req_vec3(h, "a", hb.a, rh) || !req_vec3(h, "b", hb.b, rh) || !req_real(h, "radius", hb.radius, rh)) {
			return false;
		}
	} else if (shape == "sphere") {
		hb.shape = Shape::Sphere;
		if (!check_keys(h, {"frames", "shape", "center", "radius", "group", "bone", "reaction"}, rh) ||
				!req_vec3(h, "center", hb.a, rh) || !req_real(h, "radius", hb.radius, rh)) {
			return false;
		}
		hb.b = hb.a;
	} else if (shape == "arc") {
		// #25, #176: "margin", "hit_margin" and "hit_margin_deg" are the animgen validator's (the blade's
		// sweep plus margin, and how far the arc may reach past that); the sim ignores them.
		hb.shape = Shape::Arc;
		Real margin = 0;
		Real hit_margin = 0;
		Real hit_margin_deg = 0;
		if (!check_keys(h, {"frames", "shape", "reach", "angles", "height", "margin", "hit_margin", "hit_margin_deg", "group", "reaction"}, rh) ||
				!req_pair(h, "reach", hb.inner, hb.radius, "[inner, outer] metres", rh) ||
				!req_pair(h, "angles", hb.angle_from, hb.angle_to, "[from, to] degrees", rh) ||
				!req_pair(h, "height", hb.y_lo, hb.y_hi, "[low, high] metres", rh) ||
				!opt_real(h, "margin", margin, 0, rh) || !opt_real(h, "hit_margin", hit_margin, 0, rh) ||
				!opt_real(h, "hit_margin_deg", hit_margin_deg, 0, rh)) {
			return false;
		}
		if (hit_margin < 0 || hit_margin_deg < 0) {
			return rh.at(hit_margin < 0 ? "hit_margin" : "hit_margin_deg").fail("must be >= 0");
		}
		if (hb.inner < 0 || hb.radius <= hb.inner) {
			return rh.at("reach").fail("must satisfy 0 <= inner < outer");
		}
		const Real span = hb.angle_to - hb.angle_from;
		if (span <= 0 || span > 360 || hb.angle_from < -360 || hb.angle_to > 360) {
			return rh.at("angles").fail("must satisfy from < to <= from + 360, within [-360, 360]");
		}
		if (hb.y_hi <= hb.y_lo) {
			return rh.at("height").fail("must satisfy low < high");
		}
		const Real k = kPi / Real(180);
		hb.from_r = det_sin(hb.angle_from * k);
		hb.from_f = det_cos(hb.angle_from * k);
		hb.to_r = det_sin(hb.angle_to * k);
		hb.to_f = det_cos(hb.angle_to * k);
		hb.a = Vec3{0, hb.y_lo, 0};
		hb.b = Vec3{0, hb.y_hi, 0};
	} else {
		return rh.fail("shape must be \"capsule\", \"sphere\" or \"arc\"");
	}
	if (hb.radius <= 0) {
		return rh.fail("radius must be > 0");
	}
	if (hb.group < 0 || hb.group >= kMaxHitGroups) {
		return rh.fail("group must be in [0, " + std::to_string(kMaxHitGroups - 1) + "]");
	}
	return true;
}

bool parse_root_motion(const json &e, int total, RootMotionDef &d, const Reader &re) {
	std::string ease;
	return check_keys(e, {"frames", "forward", "right", "ease"}, re) && req_window(e, "frames", d.frames, re) &&
			window_in_move(d.frames, total, re) && opt_real(e, "forward", d.forward, 0, re) &&
			opt_real(e, "right", d.right, 0, re) && opt_string(e, "ease", ease, re) && parse_ease(ease, d.ease, re);
}

bool parse_cancel(const json &e, int total, CancelDef &d, const Reader &re) {
	return check_keys(e, {"frames", "into"}, re) && req_window(e, "frames", d.frames, re) &&
			window_in_move(d.frames, total, re) && string_list(e, "into", d.into_names, re);
}

bool parse_armor(const json &e, int total, ArmorDef &d, const Reader &re) {
	return check_keys(e, {"frames", "ignores"}, re) && req_window(e, "frames", d.frames, re) &&
			window_in_move(d.frames, total, re) && string_list(e, "ignores", d.ignores_names, re);
}

// Hitboxes, root motion, cancels and armor: one array each, every entry inside the move's frames.
bool parse_windows(const json &o, MoveDef &m, const Reader &r) {
	const int total = m.total();
	return parse_array(o, "hitboxes", total, m.hitboxes, r, parse_hitbox) &&
			parse_array(o, "root_motion", total, m.root_motion, r, parse_root_motion) &&
			parse_array(o, "cancel", total, m.cancel, r, parse_cancel) &&
			parse_array(o, "armor", total, m.armor, r, parse_armor);
}

bool parse_charge(const json &o, MoveDef &m, const Reader &r) {
	const json *charge = member(o, "charge");
	if (charge == nullptr) {
		return r.fail("missing \"charge\" (null when the move has none)");
	}
	if (charge->is_null()) {
		return true;
	}
	const Reader rc = r.at("charge");
	m.charge.enabled = true;
	if (!check_keys(*charge, {"hold_frame", "max_hold_frames", "levels", "hold_on_skill"}, rc) ||
			!req_int(*charge, "hold_frame", m.charge.hold_frame, rc) ||
			!req_int(*charge, "max_hold_frames", m.charge.max_hold_frames, rc) ||
			!opt_bool(*charge, "hold_on_skill", m.charge.hold_on_skill, false, rc)) {
		return false;
	}
	if (m.charge.hold_frame < 1 || m.charge.hold_frame > m.startup) {
		return rc.fail("hold_frame must lie within startup");
	}
	const json *levels = member(*charge, "levels");
	if (levels == nullptr || !levels->is_array() || levels->empty()) {
		return rc.fail("\"levels\" must be a non-empty array");
	}
	std::vector<ChargeLevelDef> &lvs = m.charge.levels;
	const auto parse_level = [&lvs](const json &e, int, ChargeLevelDef &lv, const Reader &rl) {
		if (!check_keys(e, {"name", "hold_frames", "damage_mult", "hitstop", "reaction"}, rl) ||
				!opt_string(e, "name", lv.name, rl) || !req_int(e, "hold_frames", lv.hold_frames, rl) ||
				!req_real(e, "damage_mult", lv.damage_mult, rl) || !req_int(e, "hitstop", lv.hitstop, rl) ||
				!opt_string(e, "reaction", lv.reaction_name, rl)) {
			return false;
		}
		if ((lvs.empty() && lv.hold_frames != 0) || (!lvs.empty() && lv.hold_frames <= lvs.back().hold_frames)) {
			return rl.fail("levels must start at hold_frames 0 and increase");
		}
		if (lv.damage_mult < 0 || lv.hitstop < 0) {
			return rl.fail("damage_mult and hitstop must be >= 0");
		}
		return true;
	};
	if (!parse_array(*charge, "levels", 0, lvs, rc, parse_level)) {
		return false;
	}
	if (m.charge.max_hold_frames < m.charge.levels.back().hold_frames) {
		return rc.fail("max_hold_frames must be >= the last level's hold_frames");
	}
	return true;
}

// Move cancel (#69) and cast_walk_permille: optional, null or absent = runs out / planted.
bool parse_move_cancel(const json &o, MoveDef &m, const Reader &r) {
	if (!opt_int(o, "move_cancel", m.move_cancel, 0, r) ||
			!opt_int(o, "cast_walk_permille", m.cast_walk_permille, 0, r)) {
		return false;
	}
	if (m.cast_walk_permille < 0 || m.cast_walk_permille > 1000 ||
			(m.cast_walk_permille > 0 && m.kind != MoveKind::Attack && m.kind != MoveKind::Guard)) {
		return r.at("cast_walk_permille").fail("must be in [0, 1000] on kind \"attack\" or \"guard\"");
	}
	const int total = m.total();
	if (m.move_cancel != 0 && (m.move_cancel <= m.last_active() || m.move_cancel > total)) {
		return r.at("move_cancel").fail("must be a recovery frame (" + std::to_string(m.last_active() + 1) + " to " + std::to_string(total) + ") or null");
	}
	return true;
}

// Startup steering (#70): optional, null or absent = facing fixed at move start.
bool parse_steer(const json &o, MoveDef &m, const Reader &r) {
	const json *steer = member(o, "steer");
	if (steer == nullptr || steer->is_null()) {
		return true;
	}
	const Reader rs = r.at("steer");
	if (m.facing == Facing::Aim) {
		return rs.fail("a move with \"facing\": \"aim\" does not steer: it turns to the camera's yaw (aim_frames)");
	}
	if (!check_keys(*steer, {"frames", "max_deg_per_frame"}, rs) || !req_window(*steer, "frames", m.steer.frames, rs) ||
			!window_in_move(m.steer.frames, m.total(), rs) ||
			!req_real(*steer, "max_deg_per_frame", m.steer.max_deg_per_frame, rs)) {
		return false;
	}
	if (m.steer.max_deg_per_frame <= 0 || m.steer.max_deg_per_frame > 180) {
		return rs.fail("max_deg_per_frame must be in (0, 180]");
	}
	if (m.steer.frames.last > m.startup) {
		return rs.fail("steering must end within startup (frame " + std::to_string(m.startup) +
				"): hitboxes follow the facing");
	}
	m.steer.enabled = true;
	const Real rad = m.steer.max_deg_per_frame * kPi / Real(180);
	m.steer.cos_max = det_cos(rad);
	m.steer.sin_max = det_sin(rad);
	return true;
}

// Momentum (#71): optional, null or absent = a move starts from standing still.
bool parse_carry(const json &o, MoveDef &m, const Reader &r) {
	const json *carry = member(o, "carry");
	if (carry == nullptr || carry->is_null()) {
		return true;
	}
	const Reader rc = r.at("carry");
	if (!check_keys(*carry, {"fraction", "frames"}, rc) || !req_real(*carry, "fraction", m.carry.fraction, rc) ||
			!req_int(*carry, "frames", m.carry.frames, rc)) {
		return false;
	}
	const int total = m.total();
	if (m.carry.fraction <= 0 || m.carry.fraction > 1 || m.carry.frames < 1 || m.carry.frames > total) {
		return rc.fail("fraction must be in (0, 1] and frames in [1, " + std::to_string(total) + "]");
	}
	m.carry.enabled = true;
	return true;
}

// Jump (#96): required for kind "jump", rejected otherwise.
bool parse_jump(const json &o, MoveDef &m, const Reader &r) {
	const json *jump = member(o, "jump");
	if (m.kind != MoveKind::Jump) {
		if (jump != nullptr && !jump->is_null()) {
			return r.at("jump").fail("only kind \"jump\" has a jump block");
		}
		return true;
	}
	const Reader rj = r.at("jump");
	if (jump == nullptr || jump->is_null()) {
		return r.fail("kind \"jump\" needs a \"jump\" block");
	}
	if (!check_keys(*jump, {"takeoff_mps", "air_steer_mps2", "gravity_mps2", "from_move_cancel", "in_air"}, rj) ||
			!req_real(*jump, "takeoff_mps", m.jump.takeoff_mps, rj) || !req_real(*jump, "air_steer_mps2", m.jump.air_steer_mps2, rj) ||
			!opt_real(*jump, "gravity_mps2", m.jump.gravity_mps2, 0, rj) ||
			!opt_bool(*jump, "from_move_cancel", m.jump.from_move_cancel, false, rj) || !opt_bool(*jump, "in_air", m.jump.in_air, false, rj)) {
		return false;
	}
	if (m.jump.takeoff_mps <= 0 || m.jump.air_steer_mps2 < 0 || m.jump.gravity_mps2 < 0) {
		return rj.fail("takeoff_mps must be > 0, air_steer_mps2 and gravity_mps2 >= 0");
	}
	if (m.active < 1 || m.recovery < 1) {
		return r.at("phases").fail("a jump needs active (the flight) and recovery (the landing) frames");
	}
	if (!m.root_motion.empty() || !m.hitboxes.empty() || m.charge.enabled || m.steer.enabled || m.carry.enabled) {
		return r.fail("a jump has no root_motion, hitboxes, charge, steer or carry (its flight moves it)");
	}
	m.jump.enabled = true;
	return true;
}

// Drop (#294): optional, null or absent = the move keeps its height.
bool parse_drop(const json &o, MoveDef &m, const Reader &r) {
	const json *drop = member(o, "drop");
	if (drop == nullptr || drop->is_null()) {
		return true;
	}
	const Reader rd = r.at("drop");
	if (m.kind != MoveKind::Attack) {
		return rd.fail("only kind \"attack\" has a drop block");
	}
	std::string ease;
	if (!check_keys(*drop, {"frames", "ease", "min_height_m", "boost_m", "lift_frames"}, rd) ||
			!req_window(*drop, "frames", m.drop.frames, rd) || !window_in_move(m.drop.frames, m.total(), rd) ||
			!opt_string(*drop, "ease", ease, rd) || !parse_ease(ease, m.drop.ease, rd) ||
			!opt_real(*drop, "min_height_m", m.drop.min_height_m, 0, rd) || !opt_real(*drop, "boost_m", m.drop.boost_m, 0, rd) ||
			!opt_int(*drop, "lift_frames", m.drop.lift_frames, 0, rd)) {
		return false;
	}
	if (m.drop.frames.first != 1 || m.drop.min_height_m < 0 || m.drop.boost_m < 0 || m.drop.lift_frames < 0) {
		return rd.fail("a drop starts on frame 1 with non-negative lift/boost/min_height");
	}
	m.drop.enabled = true;
	return true;
}

// Hazards (v1): optional, null or absent = none.
bool parse_hazards(const json &o, MoveDef &m, const Reader &r) {
	const int total = m.total();
	const json *hazards = member(o, "hazards");
	if (hazards != nullptr && !hazards->is_null()) {
		if (!hazards->is_array()) {
			return r.fail("\"hazards\" must be an array");
		}
		for (size_t i = 0; i < hazards->size(); ++i) {
			const json &e = (*hazards)[i];
			const Reader rz = r.at("hazards[" + std::to_string(i) + "]");
			HazardDef d;
			std::string aim;
			if (!check_keys(e, {"frame", "count", "radius", "fuse_frames", "damage", "reaction", "hitstop", "ring_m", "aim", "aim_max_m", "from_height_m", "notes"}, rz) ||
					!req_int(e, "frame", d.frame, rz) || !opt_int(e, "count", d.count, 1, rz) ||
					!req_real(e, "radius", d.radius, rz) || !req_int(e, "fuse_frames", d.fuse_frames, rz) ||
					!req_int(e, "damage", d.damage, rz) || !opt_string(e, "reaction", d.reaction_name, rz) ||
					!opt_int(e, "hitstop", d.hitstop, -1, rz) || !opt_string(e, "aim", aim, rz)) {
				return false;
			}
			if (aim == "ground") {
				// #594: where the caster's aim meets the ground, from its chest, at most aim_max_m away.
				d.aim_ground = true;
				if (!req_real(e, "aim_max_m", d.aim_max_m, rz) || !req_real(e, "from_height_m", d.from_height_m, rz)) {
					return false;
				}
				if (!(d.aim_max_m > 0) || !(d.from_height_m > 0)) {
					return rz.fail("a ground-aimed hazard needs aim_max_m > 0 and from_height_m > 0");
				}
			} else if (!aim.empty()) {
				return rz.at("aim").fail("must be \"ground\" or absent");
			} else if (member(e, "aim_max_m") != nullptr || member(e, "from_height_m") != nullptr) {
				return rz.fail("aim_max_m and from_height_m belong to a hazard with \"aim\": \"ground\"");
			}
			if (member(e, "ring_m") != nullptr && !req_pair(e, "ring_m", d.ring_min, d.ring_max, "[min, max] metres", rz)) {
				return false;
			}
			if (d.frame < 1 || d.frame > total) {
				return rz.at("frame").fail("must be a frame of the move (1 to " + std::to_string(total) + ")");
			}
			if (d.count < 1 || d.count > kMaxHazards || !(d.radius > 0) || d.fuse_frames < 1 || d.damage < 0 ||
					d.hitstop < -1 || d.ring_min < 0 || d.ring_max < d.ring_min) {
				return rz.fail("1 <= count <= " + std::to_string(kMaxHazards) +
						", radius > 0, fuse_frames >= 1, damage >= 0, hitstop >= 0 or null, 0 <= ring_m[0] <= ring_m[1]");
			}
			m.hazards.push_back(std::move(d));
		}
	}

	return true;
}

// Projectiles (#593): optional, null or absent = none. gravity, reaction, hitstop and from_forward_m are optional.
bool parse_projectiles(const json &o, MoveDef &m, const Reader &r) {
	const json *projectiles = member(o, "projectiles");
	if (projectiles == nullptr || projectiles->is_null()) {
		return true;
	}
	if (!projectiles->is_array()) {
		return r.fail("\"projectiles\" must be an array");
	}
	const int total = m.total();
	for (size_t i = 0; i < projectiles->size(); ++i) {
		const json &e = (*projectiles)[i];
		const Reader rp = r.at("projectiles[" + std::to_string(i) + "]");
		ProjectileDef d;
		if (!check_keys(e, {"frame", "speed_mps", "radius", "lifetime_frames", "gravity", "damage", "reaction", "hitstop", "from_height_m", "from_forward_m", "right_m", "yaw_deg", "pitch_deg", "hit_group", "pierce_count", "notes"}, rp) ||
				!req_int(e, "frame", d.frame, rp) || !req_real(e, "speed_mps", d.speed_mps, rp) ||
				!req_real(e, "radius", d.radius, rp) || !req_int(e, "lifetime_frames", d.lifetime_frames, rp) ||
				!opt_real(e, "gravity", d.gravity, 0, rp) || !req_int(e, "damage", d.damage, rp) ||
				!opt_string(e, "reaction", d.reaction_name, rp) || !opt_int(e, "hitstop", d.hitstop, -1, rp) ||
				!req_real(e, "from_height_m", d.from_height_m, rp) || !opt_real(e, "from_forward_m", d.from_forward_m, 0, rp) ||
				!opt_real(e, "right_m", d.right_m, 0, rp) || !opt_real(e, "yaw_deg", d.yaw_deg, 0, rp) ||
				!opt_real(e, "pitch_deg", d.pitch_deg, 0, rp) || !opt_int(e, "hit_group", d.hit_group, -1, rp) ||
				!opt_int(e, "pierce_count", d.pierce_count, 0, rp)) {
			return false;
		}
		if (d.frame < 1 || d.frame > total) {
			return rp.at("frame").fail("must be a frame of the move (1 to " + std::to_string(total) + ")");
		}
		if (!(d.speed_mps > 0) || !(d.radius > 0) || d.lifetime_frames < 1 || d.gravity < 0 || d.damage < 0 ||
				d.hitstop < -1 || d.from_height_m < 0 || d.from_forward_m < 0 || d.hit_group < -1 ||
				d.hit_group >= kMaxHitGroups || d.pierce_count < 0) {
			return rp.fail("speed_mps > 0, radius > 0, lifetime_frames >= 1, gravity >= 0, damage >= 0, hitstop >= 0 or null");
		}
		m.projectiles.push_back(std::move(d));
	}
	return true;
}

// v1: what a guard does with this move's hits ("vs_guard"; #492's "unblockable": true is "unblockable"), and the
// move's mana.
bool parse_vs_guard(const json &o, MoveDef &m, const Reader &r) {
	std::string vs;
	bool unblockable = false;
	if (!opt_string(o, "vs_guard", vs, r) || !opt_bool(o, "unblockable", unblockable, false, r) ||
			!opt_real(o, "mana_cost", m.mana_cost, 0, r)) {
		return false;
	}
	if (vs.empty() || vs == "block") {
		m.vs_guard = VsGuard::Block;
	} else if (vs == "break") {
		m.vs_guard = VsGuard::Break;
	} else if (vs == "unblockable") {
		m.vs_guard = VsGuard::Unblockable;
	} else {
		return r.fail("vs_guard must be \"block\", \"break\" or \"unblockable\"");
	}
	if (unblockable) {
		if (!vs.empty() && vs != "unblockable") {
			return r.fail("\"unblockable\": true contradicts \"vs_guard\"");
		}
		m.vs_guard = VsGuard::Unblockable;
	}
	if (m.mana_cost < 0) {
		return r.fail("mana_cost must be >= 0");
	}
	return true;
}

// The guard (#492): required for kind "guard", rejected otherwise.
bool parse_guard(const json &o, MoveDef &m, const Reader &r) {
	const json *guard = member(o, "guard");
	if (m.kind != MoveKind::Guard) {
		if (guard != nullptr && !guard->is_null()) {
			return r.at("guard").fail("only kind \"guard\" has a guard block");
		}
		return true;
	}
	const Reader rg = r.at("guard");
	if (guard == nullptr || guard->is_null()) {
		return r.fail("kind \"guard\" needs a \"guard\" block");
	}
	GuardDef &g = m.guard;
	if (!check_keys(*guard, {"from_frame", "hold_frame", "arc_deg", "stamina_per_damage", "chip_permille", "pushback_m", "pushback_frames", "break_reaction", "break_stagger_frames", "attack_cancel_from", "reaction_cancels", "notes"}, rg) ||
			!req_int(*guard, "from_frame", g.from_frame, rg) || !req_int(*guard, "hold_frame", g.hold_frame, rg) ||
			!req_real(*guard, "arc_deg", g.arc_deg, rg) ||
			!req_real(*guard, "stamina_per_damage", g.stamina_per_damage, rg) || !req_int(*guard, "chip_permille", g.chip_permille, rg) ||
			!req_real(*guard, "pushback_m", g.pushback_m, rg) ||
			!req_int(*guard, "pushback_frames", g.pushback_frames, rg) ||
			!opt_string(*guard, "break_reaction", g.break_reaction_name, rg) ||
			!req_int(*guard, "break_stagger_frames", g.break_stagger_frames, rg) ||
			!opt_int(*guard, "attack_cancel_from", g.attack_cancel_from, 0, rg) ||
			(member(*guard, "reaction_cancels") != nullptr &&
					!string_list(*guard, "reaction_cancels", g.reaction_cancel_names, rg))) {
		return false;
	}
	const int total = m.total();
	if (g.from_frame < 1 || g.hold_frame < g.from_frame || g.hold_frame > total) {
		return rg.fail("needs 1 <= from_frame <= hold_frame <= the move's length (" + std::to_string(total) + ")");
	}
	if (g.arc_deg <= 0 || g.arc_deg > 360 || g.stamina_per_damage < 0 || g.pushback_m < 0 || g.pushback_frames < 1 ||
			g.break_stagger_frames < 1 || g.attack_cancel_from < 0 || g.chip_permille < 0 || g.chip_permille > 1000) {
		return rg.fail("arc_deg in (0, 360], chip_permille in [0, 1000], stamina_per_damage, pushback_m and attack_cancel_from >= 0, "
					   "pushback_frames and break_stagger_frames >= 1");
	}
	if (g.break_reaction_name.empty()) {
		return rg.fail("needs a break_reaction");
	}
	if (!m.hitboxes.empty() || !m.root_motion.empty() || m.charge.enabled || m.steer.enabled || m.carry.enabled ||
			m.move_cancel != 0 || m.damage != 0) {
		return r.fail("a guard has no hitboxes, root_motion, charge, steer, carry, move_cancel or damage (it stands)");
	}
	g.cos_half = det_cos(g.arc_deg * Real(0.5) * kPi / Real(180));
	g.enabled = true;
	return true;
}

// The heal (#493): optional, null or absent = none.
bool parse_heal(const json &o, MoveDef &m, const Reader &r) {
	const json *heal = member(o, "heal");
	if (heal == nullptr || heal->is_null()) {
		return true;
	}
	const Reader rh = r.at("heal");
	if (m.kind != MoveKind::Attack) {
		return rh.fail("only kind \"attack\" has a heal block");
	}
	if (!check_keys(*heal, {"amount", "frame", "ticks", "cooldown_frames", "interrupt_on_damage", "notes"}, rh) ||
			!req_int(*heal, "amount", m.heal.amount, rh) || !req_int(*heal, "frame", m.heal.frame, rh) ||
			!opt_int(*heal, "ticks", m.heal.ticks, 1, rh) ||
			!opt_int(*heal, "cooldown_frames", m.heal.cooldown_frames, 0, rh) ||
			!opt_bool(*heal, "interrupt_on_damage", m.heal.interrupt_on_damage, false, rh)) {
		return false;
	}
	const int total = m.total();
	if (m.heal.amount < 1 || m.heal.amount > kMaxRegenDose || m.heal.cooldown_frames < 0 || m.heal.frame < 2 ||
			m.heal.frame > total) {
		return rh.fail("amount in [1, " + std::to_string(kMaxRegenDose) + "], cooldown_frames >= 0, frame in [2, " +
				std::to_string(total) + "]");
	}
	if (m.heal.ticks < 1 || m.heal.ticks > kMaxRegenTicks) { // SPEC-0002
		return rh.at("ticks").fail("must be in [1, " + std::to_string(kMaxRegenTicks) + "]");
	}
	m.heal.enabled = true;
	return true;
}

// The belt (#591): optional "belt_slot" in [0, kBeltSlots), on a move with a heal (its heal frame takes one).
bool parse_belt_slot(const json &o, MoveDef &m, const Reader &r) {
	if (!opt_int(o, "belt_slot", m.belt_slot, -1, r)) {
		return false;
	}
	if (m.belt_slot == -1) {
		return true;
	}
	if (m.belt_slot < 0 || m.belt_slot >= kBeltSlots) {
		return r.at("belt_slot").fail("must be in [0, " + std::to_string(kBeltSlots - 1) + "]");
	}
	if (!m.heal.enabled) {
		return r.at("belt_slot").fail("needs a heal block: the heal frame takes one from the belt");
	}
	return true;
}

// SPEC-0002: a heal over time (heal.ticks > 1) is a drink's: only a belt move commits a regen.
bool check_regen_heal(const MoveDef &m, const Reader &r) {
	if (m.heal.enabled && m.heal.ticks > 1 && m.belt_slot < 0) {
		return r.at("heal").at("ticks").fail("above 1 needs a belt_slot: only a drink heals over time");
	}
	return true;
}

bool parse_move(const json &o, MoveDef &m, std::string &err) {
	Reader r{&err, "move"};
	if (!o.is_object()) {
		return r.fail("expected an object");
	}
	std::string name;
	if (!opt_string(o, "move", name, r)) {
		return false;
	}
	if (name.empty()) {
		return r.fail("missing \"move\" name");
	}
	r.where = "move " + name;
	m = MoveDef{};
	m.name = name;
	// Gameplay keys plus the animation half (M1d), which only tools/animgen reads: rig, keys,
	// follow_through, events. The sim ignores them.
	if (!check_keys(o, {"schema", "move", "kind", "fps", "phases", "from_idle", "facing", "damage", "reaction", "hitstop", "target_bonus", "cooldown_frames", "stamina_cost", "invulnerable", "hitboxes", "root_motion", "cancel", "armor", "charge", "move_cancel", "cast_walk_permille", "steer", "carry", "jump", "drop", "unblockable", "guard", "heal", "hazards", "projectiles", "vs_guard", "mana_cost", "belt_slot", "aim_frames", "scales_with", "notes", "rig", "keys", "follow_through", "events"},
				r)) {
		return false;
	}
	if (!check_schema(o, r)) {
		return false;
	}
	int fps = 60;
	if (!opt_int(o, "fps", fps, 60, r)) {
		return false;
	}
	if (fps != 60) {
		return r.fail("fps must be 60");
	}
	// In this order: later blocks check earlier ones. "unblockable" (#492) and "vs_guard" (v1) are optional,
	// absent = a guard stops it.
	return parse_move_kind(o, m, r) && parse_phases(o, m, r) && parse_basics(o, m, r) &&
			parse_target_bonus(o, m, r) && parse_invulnerable(o, m, r) && parse_windows(o, m, r) &&
			parse_charge(o, m, r) && parse_move_cancel(o, m, r) && parse_steer(o, m, r) && parse_carry(o, m, r) &&
			parse_jump(o, m, r) && parse_drop(o, m, r) && parse_hazards(o, m, r) && parse_projectiles(o, m, r) &&
			parse_vs_guard(o, m, r) &&
			parse_guard(o, m, r) && parse_heal(o, m, r) && parse_belt_slot(o, m, r) && check_regen_heal(m, r) && parse_scales_with(o.contains("scales_with") ? (o["scales_with"].is_string() ? o["scales_with"].get<std::string>() : std::string("?")) : std::string("none"), m, err); // #1336
}

bool parse_reaction(const json &o, ReactionDef &d, const Reader &r) {
	if (!check_keys(o, {"hitstop", "knockback_m", "control_lost", "knockback_frames", "launch", "arc", "down_frames", "getup_frames", "getup_invulnerable", "blend", "counts_as", "notes"},
				r) ||
			!opt_string(o, "counts_as", d.counts_as_name, r)) {
		return false;
	}
	if (!req_int(o, "hitstop", d.hitstop, r) || !req_real(o, "knockback_m", d.knockback_m, r)) {
		return false;
	}
	if (d.hitstop < 0 || d.knockback_m < 0) {
		return r.fail("hitstop and knockback_m must be >= 0");
	}
	const json *launch = member(o, "launch");
	const json *arc = member(o, "arc");
	if (launch != nullptr && arc != nullptr) {
		return r.fail("a reaction has either \"launch\" or \"arc\", not both");
	}
	if (launch != nullptr) {
		d.type = ReactionType::Launch;
		const Reader rl = r.at("launch");
		if (!check_keys(*launch, {"height_m", "apex_hold_frames"}, rl) ||
				!req_real(*launch, "height_m", d.launch_height_m, rl) ||
				!req_int(*launch, "apex_hold_frames", d.apex_hold_frames, rl)) {
			return false;
		}
		if (d.launch_height_m <= 0 || d.apex_hold_frames < 0) {
			return rl.fail("height_m > 0, apex_hold_frames >= 0");
		}
	} else if (arc != nullptr) {
		d.type = ReactionType::Knockdown;
		const Reader ra = r.at("arc");
		if (!check_keys(*arc, {"frames", "height_m", "bounces", "restitution"}, ra) ||
				!req_int(*arc, "frames", d.arc_frames, ra) || !req_real(*arc, "height_m", d.arc_height_m, ra) ||
				!req_int(*arc, "bounces", d.bounces, ra) || !req_real(*arc, "restitution", d.restitution, ra)) {
			return false;
		}
		if (d.arc_frames < 1 || d.arc_height_m <= 0 || d.bounces < 0 || d.restitution < 0 || d.restitution >= 1) {
			return ra.fail("frames >= 1, height_m > 0, bounces >= 0, 0 <= restitution < 1");
		}
	} else {
		d.type = ReactionType::Slide;
		if (!req_int(o, "control_lost", d.control_lost, r)) {
			return false;
		}
		if (d.control_lost < 1) {
			return r.fail("control_lost must be >= 1");
		}
		if (member(o, "knockback_frames") != nullptr) {
			if (!req_int(o, "knockback_frames", d.knockback_frames, r)) {
				return false;
			}
			if (d.knockback_frames < 1 || d.knockback_frames > d.control_lost) {
				return r.fail("knockback_frames must be 1..control_lost");
			}
		}
	}
	if (d.type != ReactionType::Slide) {
		if (member(o, "knockback_frames") != nullptr) {
			return r.fail("\"knockback_frames\" applies to slide reactions only");
		}
		if (!req_int(o, "down_frames", d.down_frames, r) || !req_int(o, "getup_frames", d.getup_frames, r)) {
			return false;
		}
		if (d.down_frames < 0 || d.getup_frames < 0) {
			return r.fail("down_frames and getup_frames must be >= 0");
		}
		if (member(o, "control_lost") != nullptr) {
			return r.fail("\"control_lost\" applies to slide reactions only; airborne ones end on landing");
		}
		if (!opt_bool(o, "getup_invulnerable", d.getup_invulnerable, false, r)) {
			return false;
		}
	} else if (member(o, "getup_invulnerable") != nullptr) {
		return r.fail("\"getup_invulnerable\" applies to launch and knockdown reactions only");
	}
	return true;
}

// The monster brain (#212): optional, null or absent = no brain. Command names
// are resolved at link, against the kind's own command map.
bool parse_attacks(const json &o, std::vector<BrainAttackDef> &attacks, int &total_weight, const Reader &r) {
	const json *list = member(o, "attacks");
	const Reader ra = r.at("attacks");
	if (list == nullptr || !list->is_array() || list->empty()) {
		return ra.fail("expected a non-empty array of attacks");
	}
	attacks.clear();
	total_weight = 0;
	for (size_t i = 0; i < list->size(); ++i) {
		const json &e = (*list)[i];
		const Reader re = ra.at(std::to_string(i));
		BrainAttackDef a;
		if (!check_keys(e, {"command", "weight", "range_m"}, re) || !opt_string(e, "command", a.command_name, re) ||
				!req_int(e, "weight", a.weight, re) ||
				!req_pair(e, "range_m", a.range_min, a.range_max, "[min, max] metres", re)) {
			return false;
		}
		if (a.command_name.empty()) {
			return re.fail("missing \"command\"");
		}
		if (a.weight < 1 || a.weight > 1000000 || a.range_min < 0 || a.range_max < a.range_min) {
			return re.fail("1 <= weight <= 1000000 and 0 <= range_m[0] <= range_m[1]");
		}
		total_weight += a.weight;
		attacks.push_back(std::move(a));
	}
	return true;
}

bool parse_brain(const json &o, BrainDef &b, const Reader &r) {
	if (!check_keys(o, {"sight_m", "melee_m", "roll_every_frames", "attacks", "keep_m", "phases", "notes"}, r) ||
			!req_real(o, "sight_m", b.sight_m, r) || !req_real(o, "melee_m", b.melee_m, r) ||
			!req_int(o, "roll_every_frames", b.roll_every_frames, r)) {
		return false;
	}
	if (b.sight_m <= 0 || b.melee_m <= 0 || b.melee_m > b.sight_m || b.roll_every_frames < 1) {
		return r.fail("sight_m > 0, 0 < melee_m <= sight_m, roll_every_frames >= 1");
	}
	if (const json *keep = member(o, "keep_m"); keep != nullptr && !keep->is_null()) {
		if (!req_pair(o, "keep_m", b.keep_min, b.keep_max, "[min, max] metres", r)) {
			return false;
		}
		if (!(b.keep_min > 0) || b.keep_max < b.keep_min || b.keep_max > b.sight_m) {
			return r.at("keep_m").fail("0 < min <= max <= sight_m");
		}
		b.keep = true;
	}
	b.phases.clear();
	if (const json *phases = member(o, "phases"); phases != nullptr && !phases->is_null()) {
		if (!phases->is_array()) {
			return r.at("phases").fail("expected an array of phases");
		}
		for (size_t i = 0; i < phases->size(); ++i) {
			const json &e = (*phases)[i];
			const Reader rp = r.at("phases[" + std::to_string(i) + "]");
			BrainPhaseDef p;
			if (!check_keys(e, {"hp_below", "attacks", "roll_every_frames", "transition_move", "damage_mult", "notes"}, rp) ||
					!req_real(e, "hp_below", p.hp_below, rp) ||
					!opt_int(e, "roll_every_frames", p.roll_every_frames, b.roll_every_frames, rp) ||
					!opt_string(e, "transition_move", p.transition_move_name, rp) ||
					!opt_real(e, "damage_mult", p.damage_mult, 1, rp) || !parse_attacks(e, p.attacks, p.total_weight, rp)) {
				return false;
			}
			const Real prev = b.phases.empty() ? Real(1) : b.phases.back().hp_below;
			if (!(p.hp_below > 0) || !(p.hp_below < prev) || p.roll_every_frames < 1 || !(p.damage_mult >= 0)) {
				return rp.fail("0 < hp_below < the previous phase's (1 for the first), roll_every_frames >= 1, "
							   "damage_mult >= 0");
			}
			b.phases.push_back(std::move(p));
		}
	}
	if (!parse_attacks(o, b.attacks, b.total_weight, r)) {
		return false;
	}
	b.enabled = true;
	return true;
}

bool parse_kind(const json &o, ActorKindDef &k, const Reader &r) {
	if (!opt_string(o, "equipment_class", k.equipment_class, r) || !check_keys(o, {"equipment_class", "player", "max_hp", "infinite_hp", "hurtbox", "pushbox", "run_speed_mps", "walk_speed_mps", "movement", "sprint", "stamina", "mana", "spawn", "death", "brain", "input", "commands", "scale", "damage_mult", "poise", "stagger_permille", "shrug", "travel_block", "combat_stance_ticks", "archer", "class", "lunge_stop", "stagger_limit", "notes", "hit_sprint_lock_frames"}, r)) {
		return false;
	}
	if (const json *cl = member(o, "class"); cl != nullptr) { // #1758
		const Reader rc = r.at("class");
		if (!cl->is_object()) {
			return rc.fail("expected an object");
		}
		if (!check_keys(*cl, {"moves", "skills", "skill_cancels", "notes"}, rc) ||
				(member(*cl, "moves") != nullptr && !string_list(*cl, "moves", k.cls.move_names, rc)) ||
				(member(*cl, "skills") != nullptr && !string_list(*cl, "skills", k.cls.skill_names, rc)) ||
				(member(*cl, "skill_cancels") != nullptr &&
						!string_list(*cl, "skill_cancels", k.cls.skill_cancel_names, rc))) {
			return false;
		}
	}
	if (const json *ar = member(o, "archer"); ar != nullptr && !ar->is_null()) {
		if (std::string aerr; !parse_archer_def_json(ar->dump(), k.archer, aerr)) {
			return r.at("archer").fail(aerr);
		}
	}
	if (std::string lerr; !parse_lunge_stop_json(o.value("lunge_stop", json()).dump(), k.lunge_stop, lerr)) { // #1585
		return r.at("lunge_stop").fail(lerr);
	}
	if (member(o, "poise") != nullptr && !string_list(o, "poise", k.poise_names, r)) {
		return false;
	}
	if (!opt_int(o, "stagger_permille", k.stagger_permille, 1000, r)) {
		return false;
	}
	if (k.stagger_permille < 0 || k.stagger_permille > 4000) {
		return r.fail("stagger_permille must be 0..4000");
	}
	if (member(o, "shrug") != nullptr && !string_list(o, "shrug", k.shrug_names, r)) {
		return false;
	}
	if (const json *sl = member(o, "stagger_limit"); sl != nullptr && !sl->is_null()) { // #2147; null: none
		const Reader rl = r.at("stagger_limit");
		StaggerLimitDef &d = k.stagger_limit;
		if (!sl->is_object()) {
			return rl.fail("expected an object");
		}
		if (!check_keys(*sl, {"count", "reactions", "cooldown_frames", "reset_frames", "notes"}, rl) ||
				!req_int(*sl, "count", d.count, rl) || !string_list(*sl, "reactions", d.reaction_names, rl) ||
				!req_int(*sl, "cooldown_frames", d.cooldown_frames, rl) ||
				!req_int(*sl, "reset_frames", d.reset_frames, rl)) {
			return false;
		}
		if (d.count < 1 || d.reaction_names.empty() || d.cooldown_frames < 1 || d.reset_frames < 1) {
			return rl.fail("count, cooldown_frames and reset_frames >= 1, and at least one reaction");
		}
	}
	if (!opt_real(o, "scale", k.scale, 1, r) || !opt_real(o, "damage_mult", k.damage_mult, 1, r)) {
		return false;
	}
	if (!(k.scale > 0) || !(k.damage_mult >= 0)) {
		return r.fail("scale > 0 and damage_mult >= 0");
	}
	if (!req_bool(o, "player", k.player, r) || !req_int(o, "max_hp", k.max_hp, r) ||
			!req_bool(o, "infinite_hp", k.infinite_hp, r) || !req_real(o, "run_speed_mps", k.run_speed, r) ||
			!req_real(o, "walk_speed_mps", k.walk_speed, r)) {
		return false;
	}
	if (k.max_hp < 1 || k.walk_speed < 0 || k.run_speed < k.walk_speed) {
		return r.fail("max_hp >= 1 and 0 <= walk_speed_mps <= run_speed_mps");
	}
	// Movement weight (#155).
	const json *mv = member(o, "movement");
	const Reader rmv = r.at("movement");
	if (mv == nullptr || !check_keys(*mv, {"accel_mps2", "decel_mps2", "turn_deg_per_s", "reverse_deg"}, rmv) ||
			!req_real(*mv, "accel_mps2", k.accel_mps2, rmv) || !req_real(*mv, "decel_mps2", k.decel_mps2, rmv) ||
			!req_real(*mv, "turn_deg_per_s", k.turn_deg_per_s, rmv) || !req_real(*mv, "reverse_deg", k.reverse_deg, rmv)) {
		return mv == nullptr ? r.fail("missing \"movement\"") : false;
	}
	if (k.accel_mps2 <= 0 || k.decel_mps2 <= 0 || k.turn_deg_per_s <= 0 || k.turn_deg_per_s * kDt > 180 ||
			k.reverse_deg <= 0 || k.reverse_deg > 180) {
		return rmv.fail("accel_mps2 > 0, decel_mps2 > 0, 0 < turn_deg_per_s <= 10800, 0 < reverse_deg <= 180");
	}
	{
		const Real rad = k.turn_deg_per_s * kDt * kPi / Real(180);
		k.turn_cos = det_cos(rad);
		k.turn_sin = det_sin(rad);
		k.reverse_cos = det_cos(k.reverse_deg * kPi / Real(180));
	}
	const json *hurt = member(o, "hurtbox");
	const Reader rh = r.at("hurtbox");
	if (hurt == nullptr || !check_keys(*hurt, {"radius", "height"}, rh) ||
			!req_real(*hurt, "radius", k.hurt_radius, rh) || !req_real(*hurt, "height", k.hurt_height, rh)) {
		return hurt == nullptr ? r.fail("missing \"hurtbox\"") : false;
	}
	if (k.hurt_radius <= 0 || k.hurt_height < 2 * k.hurt_radius) {
		return rh.fail("radius > 0 and height >= 2 * radius");
	}
	// #25: body collision has its own radius, so a wider hurtbox does not hold actors apart.
	const json *push = member(o, "pushbox");
	const Reader rpb = r.at("pushbox");
	if (push == nullptr || !check_keys(*push, {"radius"}, rpb) || !req_real(*push, "radius", k.push_radius, rpb)) {
		return push == nullptr ? r.fail("missing \"pushbox\"") : false;
	}
	if (k.push_radius <= 0 || k.push_radius > k.hurt_radius) {
		return rpb.fail("radius must be > 0 and <= hurtbox.radius");
	}
	// #214: the kind's size scales its body (its moves scale where they apply).
	k.hurt_radius *= k.scale;
	k.hurt_height *= k.scale;
	k.push_radius *= k.scale;
	// Sprint (#175): optional, null or absent = the kind cannot sprint. Checked against the stamina below.
	const json *spr = member(o, "sprint");
	const Reader rspr = r.at("sprint");
	if (spr != nullptr && !spr->is_null()) {
		if (!check_keys(*spr, {"speed_mps", "accel_mps2", "stamina_per_s", "min_stamina"}, rspr) ||
				!req_real(*spr, "speed_mps", k.sprint_speed, rspr) ||
				!req_real(*spr, "accel_mps2", k.sprint_accel_mps2, rspr) ||
				!req_real(*spr, "stamina_per_s", k.sprint_stamina_per_s, rspr) ||
				!req_real(*spr, "min_stamina", k.sprint_min_stamina, rspr)) {
			return false;
		}
		if (k.sprint_speed < k.run_speed || k.sprint_speed <= 0 || k.sprint_accel_mps2 <= 0 ||
				k.sprint_stamina_per_s < 0 || k.sprint_min_stamina < 0) {
			return rspr.fail("speed_mps >= run_speed_mps and > 0, accel_mps2 > 0, stamina_per_s >= 0, min_stamina >= 0");
		}
	}
	// The sprint lock after a hit (P6, #2149): optional, absent = 0 (none); wall-clock ticks, not stretched.
	if (!opt_int(o, "hit_sprint_lock_frames", k.hit_sprint_lock_frames, 0, r)) {
		return false;
	}
	if (k.hit_sprint_lock_frames < 0 || k.hit_sprint_lock_frames > 600) {
		return r.fail("hit_sprint_lock_frames must be 0..600");
	}
	const json *st = member(o, "stamina");
	const Reader rs = r.at("stamina");
	if (st == nullptr || !check_keys(*st, {"max", "regen_per_s", "regen_delay_frames"}, rs) ||
			!req_real(*st, "max", k.stamina_max, rs) || !req_real(*st, "regen_per_s", k.stamina_regen_per_s, rs) ||
			!req_int(*st, "regen_delay_frames", k.stamina_regen_delay, rs)) {
		return st == nullptr ? r.fail("missing \"stamina\"") : false;
	}
	if (k.stamina_max < 0 || k.stamina_regen_per_s < 0 || k.stamina_regen_delay < 0) {
		return rs.fail("values must be >= 0");
	}
	if (k.sprint_speed > 0 && k.sprint_min_stamina > k.stamina_max) {
		return rspr.fail("min_stamina must be <= stamina.max");
	}
	// Mana (v1): optional, absent = none.
	const json *mana = member(o, "mana");
	if (mana != nullptr && !mana->is_null()) {
		const Reader rm = r.at("mana");
		if (!check_keys(*mana, {"max", "regen_per_s", "regen_delay_frames"}, rm) || !req_real(*mana, "max", k.mana_max, rm) ||
				!req_real(*mana, "regen_per_s", k.mana_regen_per_s, rm) ||
				!req_int(*mana, "regen_delay_frames", k.mana_regen_delay, rm)) {
			return false;
		}
		if (k.mana_max < 0 || k.mana_regen_per_s < 0 || k.mana_regen_delay < 0) {
			return rm.fail("values must be >= 0");
		}
	}
	const json *sp = member(o, "spawn");
	const Reader rsp = r.at("spawn");
	if (sp == nullptr || !check_keys(*sp, {"x", "z", "yaw_deg"}, rsp) || !req_real(*sp, "x", k.spawn_x, rsp) ||
			!req_real(*sp, "z", k.spawn_z, rsp) || !req_real(*sp, "yaw_deg", k.spawn_yaw_deg, rsp)) {
		return sp == nullptr ? r.fail("missing \"spawn\"") : false;
	}
	// Death (#208): optional. Absent: a knockdown, and the actor never respawns;
	// respawn_frames null or absent: never. The reaction is checked at link.
	const json *death = member(o, "death");
	const Reader rd = r.at("death");
	if (death != nullptr && !death->is_null()) {
		if (!check_keys(*death, {"reaction", "respawn_frames", "settle_frames"}, rd) ||
				!opt_string(*death, "reaction", k.death_reaction_name, rd) ||
				!opt_int(*death, "respawn_frames", k.respawn_frames, 0, rd) ||
				!opt_int(*death, "settle_frames", k.settle_frames, 0, rd)) {
			return false;
		}
		if (k.settle_frames < 0) {
			return rd.fail("settle_frames must be >= 0 (0: the body keeps its slot)");
		}
		if (k.death_reaction_name.empty()) {
			k.death_reaction_name = "knockdown";
		}
		const json *rf = member(*death, "respawn_frames");
		if (rf != nullptr && !rf->is_null() && k.respawn_frames < 1) {
			return rd.fail("respawn_frames must be >= 1, or null for never");
		}
	}
	// The combat stance (#497): optional, null or absent = never in combat (the dummy).
	if (!opt_int(o, "combat_stance_ticks", k.combat_stance_ticks, 0, r)) {
		return false;
	}
	if (k.combat_stance_ticks < 0) {
		return r.at("combat_stance_ticks").fail("must be >= 0");
	}
	const json *brain = member(o, "brain");
	if (brain != nullptr && !brain->is_null() && !parse_brain(*brain, k.brain, r.at("brain"))) {
		return false;
	}
	// Travelling attacks drive the target (#478): optional, null or absent = off. The move names are checked at link.
	const json *tb = member(o, "travel_block");
	const Reader rtb = r.at("travel_block");
	if (tb != nullptr && !tb->is_null()) {
		std::string mode;
		std::string reeling;
		if (!check_keys(*tb, {"mode", "moves", "reeling", "downed", "notes"}, rtb) ||
				!opt_string(*tb, "mode", mode, rtb) || !string_list(*tb, "moves", k.travel_block.move_names, rtb) ||
				!opt_string(*tb, "reeling", reeling, rtb)) {
			return false;
		}
		if (mode != "drive") {
			return rtb.at("mode").fail("expected \"drive\"");
		}
		if (k.travel_block.move_names.empty()) {
			return rtb.at("moves").fail("expected at least one move");
		}
		// #486: optional, absent = #478's rule for reeling and lying bodies.
		if (!reeling.empty() && reeling != "drive_standing") {
			return rtb.at("reeling").fail("expected \"drive_standing\"");
		}
		k.travel_block.drive_standing = !reeling.empty();
		const json *dn = member(*tb, "downed");
		const Reader rdn = rtb.at("downed");
		if (dn != nullptr && !dn->is_null()) {
			if (!check_keys(*dn, {"pass", "getup_push_m"}, rdn) ||
					!req_bool(*dn, "pass", k.travel_block.downed_pass, rdn) ||
					!req_real(*dn, "getup_push_m", k.travel_block.getup_push_m, rdn)) {
				return false;
			}
			if (!(k.travel_block.getup_push_m > 0)) {
				return rdn.at("getup_push_m").fail("must be > 0");
			}
		}
		k.travel_block.enabled = true;
	}
	const json *in = member(o, "input");
	const Reader ri = r.at("input");
	if (in == nullptr ||
			!check_keys(*in,
					{"buffer_frames", "queue_abilities", "queue_sequence", "hold_to_repeat", "chord_frames",
							"double_tap_frames"},
					ri) ||
			!req_int(*in, "buffer_frames", k.buffer_frames, ri) ||
			!opt_bool(*in, "queue_abilities", k.queue_abilities, true, ri) ||
			!opt_bool(*in, "queue_sequence", k.queue_sequence, false, ri) ||
			!opt_bool(*in, "hold_to_repeat", k.hold_to_repeat, true, ri) || !req_int(*in, "chord_frames", k.chord_frames, ri) ||
			!req_int(*in, "double_tap_frames", k.double_tap_frames, ri)) {
		return in == nullptr ? r.fail("missing \"input\"") : false;
	}
	if (k.buffer_frames < 1 || k.chord_frames < 0 || k.double_tap_frames < 1) {
		return ri.fail("buffer_frames >= 1, chord_frames >= 0, double_tap_frames >= 1");
	}
	const json *cmds = member(o, "commands");
	const Reader rc = r.at("commands");
	if (cmds == nullptr || !cmds->is_object()) {
		return rc.fail("expected an object of command bindings");
	}
	for (auto it = cmds->begin(); it != cmds->end(); ++it) {
		const int cmd = command_from_name(it.key());
		const Reader rb = rc.at(it.key());
		if (cmd < 0) {
			return rb.fail("unknown command");
		}
		if (cmd == CMD_GUARD_RELEASE) {
			return rb.fail("GUARD_RELEASE lowers the guard and cannot start a move");
		}
		if (cmd == CMD_LIGHT_HOLD || cmd == CMD_LIGHT_RELEASE) {
			return rb.fail("LIGHT_HOLD and LIGHT_RELEASE only mark the button held; bind LIGHT");
		}
		if (cmd == CMD_WALK_TOGGLE) {
			return rb.fail("WALK_TOGGLE flips the walk/run mode and cannot start a move");
		}
		if (cmd == CMD_SPRINT_HOLD || cmd == CMD_SPRINT_RELEASE) {
			return rb.fail("SPRINT_HOLD and SPRINT_RELEASE only mark Shift + W held and cannot start a move");
		}
		if (cmd == CMD_LEAVE) {
			return rb.fail("LEAVE ends the descent and cannot start a move");
		}
		if (cmd == CMD_SKILL_RELEASE) {
			return rb.fail("SKILL_RELEASE releases a held skill's charge and cannot start a move");
		}
		CommandBinding &b = k.commands[cmd];
		const json &v = it.value();
		if (!check_keys(v, {"moves", "upgrades", "dir"}, rb) || !string_list(v, "moves", b.move_names, rb)) {
			return false;
		}
		if (member(v, "upgrades") != nullptr && !string_list(v, "upgrades", b.upgrade_names, rb)) {
			return false;
		}
		const json *dir = member(v, "dir");
		if (dir != nullptr) {
			if (!dir->is_array() || dir->size() != 2 || !to_real((*dir)[0], b.dir_x, rb.at("dir")) ||
					!to_real((*dir)[1], b.dir_z, rb.at("dir"))) {
				return rb.at("dir").fail("expected [x, z]");
			}
			b.has_dir = true;
		}
	}
	return true;
}

} // namespace

bool load_moves_json(GameData &data, std::string_view text, std::string &err) {
	json root;
	if (!parse_text(text, root, "moves", err)) {
		return false;
	}
	std::vector<const json *> items;
	if (root.is_array()) {
		for (const json &e : root) {
			items.push_back(&e);
		}
	} else if (const json *list = member(root, "moves"); list != nullptr && list->is_array() && root.size() == 1) {
		for (const json &e : *list) {
			items.push_back(&e);
		}
	} else {
		items.push_back(&root);
	}
	std::vector<MoveDef> parsed;
	for (const json *e : items) {
		MoveDef m;
		if (!parse_move(*e, m, err)) {
			return false;
		}
		parsed.push_back(std::move(m));
	}
	auto upsert = [](std::vector<MoveDef> &into, MoveDef m) {
		auto it = std::find_if(into.begin(), into.end(), [&](const MoveDef &x) { return x.name == m.name; });
		if (it != into.end()) {
			*it = std::move(m);
		} else {
			into.push_back(std::move(m));
		}
	};
	for (MoveDef &m : parsed) {
		upsert(data.authored_moves, m);
		upsert(data.moves, std::move(m));
	}
	data.linked = false;
	return true;
}

bool load_reactions_json(GameData &data, std::string_view text, std::string &err) {
	json root;
	if (!parse_text(text, root, "reactions", err)) {
		return false;
	}
	const Reader r{&err, "reactions"};
	if (!check_keys(root, {"schema", "reactions", "juggle", "control", "returns", "notes"}, r) ||
			!check_schema(root, r)) {
		return false;
	}
	ReactionTable table;
	const json *list = member(root, "reactions");
	if (list == nullptr || !list->is_object() || list->empty()) {
		return r.fail("\"reactions\" must be a non-empty object");
	}
	for (auto it = list->begin(); it != list->end(); ++it) {
		ReactionDef d;
		d.name = it.key();
		if (!parse_reaction(it.value(), d, r.at(it.key()))) {
			return false;
		}
		table.reactions.push_back(std::move(d));
	}
	if (static_cast<int>(table.reactions.size()) > kMaxReactions) {
		return r.fail("more than " + std::to_string(kMaxReactions) + " reactions");
	}
	const json *juggle = member(root, "juggle");
	const Reader rj = r.at("juggle");
	if (juggle == nullptr || !check_keys(*juggle, {"lift_mps", "gravity_per_hit", "max_lift_hits"}, rj) ||
			!req_real(*juggle, "lift_mps", table.juggle.lift_mps, rj) ||
			!req_real(*juggle, "gravity_per_hit", table.juggle.gravity_per_hit, rj) ||
			!req_int(*juggle, "max_lift_hits", table.juggle.max_lift_hits, rj)) {
		return juggle == nullptr ? r.fail("missing \"juggle\"") : false;
	}
	if (table.juggle.lift_mps < 0 || table.juggle.gravity_per_hit < 0 || table.juggle.max_lift_hits < 0) {
		return rj.fail("values must be >= 0");
	}
	// The control limit (#587): optional, absent or null = off. Wall-clock ticks: link() does not scale it.
	const json *control = member(root, "control");
	if (control != nullptr && !control->is_null()) {
		const Reader rc = r.at("control");
		ControlDef &c = table.control;
		if (!check_keys(*control, {"limit_frames", "immune_frames", "drain_per_tick", "notes"}, rc) ||
				!req_int(*control, "limit_frames", c.limit_frames, rc) ||
				!req_int(*control, "immune_frames", c.immune_frames, rc) ||
				!req_int(*control, "drain_per_tick", c.drain_per_tick, rc)) {
			return false;
		}
		if (c.limit_frames < 1 || c.immune_frames < 1 || c.drain_per_tick < 0) {
			return rc.fail("limit_frames >= 1, immune_frames >= 1, drain_per_tick >= 0");
		}
	}
	// Diminishing returns on crowd control (#2212, ReturnsDef): optional, absent or null = off. Wall-clock ticks.
	const json *returns = member(root, "returns");
	if (returns != nullptr && !returns->is_null()) {
		const Reader rr = r.at("returns");
		ReturnsDef &d = table.returns;
		if (!returns->is_object()) {
			return rr.fail("expected an object");
		}
		if (!check_keys(*returns, {"reactions", "window_frames", "second_permille", "refuse_from", "notes"}, rr) ||
				!string_list(*returns, "reactions", d.reaction_names, rr) ||
				!req_int(*returns, "window_frames", d.window_frames, rr) ||
				!req_int(*returns, "second_permille", d.second_permille, rr) ||
				!req_int(*returns, "refuse_from", d.refuse_from, rr)) {
			return false;
		}
		if (d.reaction_names.empty() || d.window_frames < 1 || d.second_permille < 0 || d.second_permille > 1000 ||
				d.refuse_from < 2 || d.refuse_from > 3) {
			return rr.fail("at least one reaction, window_frames >= 1, second_permille 0..1000, refuse_from 2 or 3");
		}
	}
	table.loaded = true;
	data.authored_reactions = table.reactions;
	data.reactions = std::move(table);
	data.linked = false;
	return true;
}

namespace {

// Tempo (#495): frame data authored at 60 Hz stretches by 1000 / permille, preserving window order.
struct Tempo {
	int permille = 1000;

	int at(int b) const { return (b * 2000 + permille) / (2 * permille); }
	int frame(int f) const { return f <= 0 ? f : at(f - 1) + 1; }
	FrameWindow window(const FrameWindow &w) const {
		return w.empty() ? w : FrameWindow{at(w.first - 1) + 1, at(w.last)};
	}
};

} // namespace

bool load_actors_json(GameData &data, std::string_view text, std::string &err) {
	json root;
	if (!parse_text(text, root, "actors", err)) {
		return false;
	}
	const Reader r{&err, "actors"};
	if (!check_keys(root, {"schema", "tempo", "kinds", "notes"}, r) || !check_schema(root, r)) {
		return false;
	}
	// #495: one tempo for every attack and reaction, applied by link().
	Real tempo = 1;
	if (!opt_real(root, "tempo", tempo, 1, r)) {
		return false;
	}
	if (!(tempo >= Real(0.25) && tempo <= Real(2))) {
		return r.fail("tempo must be in [0.25, 2]");
	}
	const int tempo_permille = static_cast<int>(tempo * Real(1000) + Real(0.5));
	const json *kinds = member(root, "kinds");
	if (kinds == nullptr || !kinds->is_object() || kinds->empty()) {
		return r.fail("\"kinds\" must be a non-empty object");
	}
	std::vector<ActorKindDef> parsed;
	for (auto it = kinds->begin(); it != kinds->end(); ++it) {
		ActorKindDef k;
		k.name = it.key();
		const Reader rk = r.at(it.key());
		if (k.name.starts_with("structure:")) {
			return rk.fail("structure: is reserved for level pillars");
		}
		// #214: a kind with a "base" starts from that kind's object, and its own
		// top-level keys replace the base's (one level: the base has no base). Its class is its own (#1758).
		const json *obj = &it.value();
		json merged;
		if (const json *base = member(*obj, "base"); base != nullptr) {
			if (!base->is_string()) {
				return rk.at("base").fail("expected a kind name");
			}
			const std::string base_name = base->get<std::string>();
			const json *from = member(*kinds, base_name.c_str());
			if (from == nullptr) {
				return rk.at("base").fail("unknown kind \"" + base_name + "\"");
			}
			if (!from->is_object() || member(*from, "base") != nullptr) {
				return rk.at("base").fail("kind \"" + base_name + "\" has a base of its own: one level only");
			}
			merged = *from;
			merged.erase("class");
			for (auto kv = obj->begin(); kv != obj->end(); ++kv) {
				if (kv.key() != "base") {
					merged[kv.key()] = kv.value();
				}
			}
			obj = &merged;
		}
		if (!parse_kind(*obj, k, rk)) {
			return false;
		}
		// #508: the regen pause stretches with the tempo like the move frames (36 -> 48 at 0.75).
		k.stamina_regen_delay = Tempo{tempo_permille}.at(k.stamina_regen_delay);
		parsed.push_back(std::move(k));
	}
	// Hot-reloading poses must not drop an id held by a live map structure.
	for (const ActorKindDef &k : data.kinds) {
		if (k.structure) {
			parsed.push_back(k);
		}
	}
	data.kinds = std::move(parsed);
	data.tempo_permille = tempo_permille;
	data.linked = false;
	return true;
}

namespace {

// A wall's points: an array of at least two [x, z] pairs (three when closed).
bool parse_wall(const json &e, WallDef &w, const Reader &r) {
	if (!check_keys(e, {"points", "closed", "radius", "blocks_hits", "opens_on_defeat", "top_y"}, r) ||
			!opt_bool(e, "closed", w.closed, false, r) || !req_real(e, "radius", w.radius, r) ||
			!opt_bool(e, "blocks_hits", w.blocks_hits, true, r) || !opt_real(e, "top_y", w.top_y, kWallNoTop, r)) {
		return false;
	}
	if (member(e, "opens_on_defeat") != nullptr && (!req_int(e, "opens_on_defeat", w.opens_on_defeat, r) || w.opens_on_defeat < 0)) {
		return r.fail("opens_on_defeat must name a level spawn");
	}
	if (w.radius <= 0) {
		return r.fail("radius must be > 0");
	}
	const json *points = member(e, "points");
	const size_t min_points = w.closed ? 3 : 2;
	if (points == nullptr || !points->is_array() || points->size() < min_points) {
		return r.at("points").fail("expected at least " + std::to_string(min_points) + " [x, z] points");
	}
	for (size_t k = 0; k < points->size(); ++k) {
		const json &pt = (*points)[k];
		const Reader rp = r.at("points[" + std::to_string(k) + "]");
		Real x = 0;
		Real z = 0;
		if (!pt.is_array() || pt.size() != 2) {
			return rp.fail("expected [x, z]");
		}
		if (!to_real(pt[0], x, rp) || !to_real(pt[1], z, rp)) {
			return false;
		}
		w.points.push_back(x);
		w.points.push_back(z);
	}
	return true;
}

bool parse_box(const json &e, Real &min_x, Real &min_z, Real &max_x, Real &max_z, const Reader &r) {
	if (!req_pair(e, "min", min_x, min_z, "[x, z]", r) || !req_pair(e, "max", max_x, max_z, "[x, z]", r)) {
		return false;
	}
	if (!(min_x < max_x && min_z < max_z)) {
		return r.fail("min must be below max on both axes");
	}
	return true;
}

bool parse_room(const json &e, int index, RoomDef &room, const Reader &r) {
	int id = -1;
	std::string role;
	if (!check_keys(e, {"id", "role", "min", "max"}, r) || !req_int(e, "id", id, r) || !opt_string(e, "role", role, r)) {
		return false;
	}
	if (id != index) {
		return r.fail("id must be " + std::to_string(index) + ": room ids are dense from 0, in file order");
	}
	if (role == "start") {
		room.role = RoomRole::Start;
	} else if (role == "fight") {
		room.role = RoomRole::Fight;
	} else if (role == "tunnel") {
		room.role = RoomRole::Tunnel;
	} else if (role == "side") {
		room.role = RoomRole::Side;
	} else if (role == "exit") {
		room.role = RoomRole::Exit;
	} else {
		return r.at("role").fail("expected start, fight, tunnel, side or exit");
	}
	return parse_box(e, room.min_x, room.min_z, room.max_x, room.max_z, r);
}

bool parse_ground(const json &e, GroundDef &g, const Reader &r) {
	std::string axis;
	if (!check_keys(e, {"min", "max", "y", "y_to", "axis"}, r) || !req_real(e, "y", g.y, r) ||
			!opt_string(e, "axis", axis, r) || !parse_box(e, g.min_x, g.min_z, g.max_x, g.max_z, r)) {
		return false;
	}
	if (axis.empty()) {
		g.axis = 0;
		if (member(e, "y_to") != nullptr) {
			return r.fail("\"y_to\" needs an \"axis\" (x or z): a ramp");
		}
		g.y_to = g.y;
		return true;
	}
	if (axis != "x" && axis != "z") {
		return r.at("axis").fail("expected x or z");
	}
	g.axis = axis == "x" ? 1 : 2;
	return req_real(e, "y_to", g.y_to, r);
}

// An integer that may be written as an integral float (2.0): levels and run
// plans that went through Godot's JSON, which parses every number as a float.
bool to_index(const json &v, int &out, const Reader &r) {
	if (v.is_number_integer()) {
		return to_int(v, out, r);
	}
	if (!v.is_number_float()) {
		return r.fail("expected an integer");
	}
	const double d = v.get<double>();
	if (d != static_cast<double>(static_cast<int64_t>(d)) || d < INT32_MIN || d > INT32_MAX) {
		return r.fail("expected an integer");
	}
	out = static_cast<int>(d);
	return true;
}

bool parse_ground_mesh(const json &mesh, GroundMesh &out, const Reader &r) {
	if (!check_keys(mesh, {"vertices", "triangles", "cell_m"}, r) || !req_real(mesh, "cell_m", out.cell_m, r) || out.cell_m <= 0) {
		return r.fail("ground mesh needs a positive cell_m");
	}
	const json *vertices = member(mesh, "vertices"), *faces = member(mesh, "triangles");
	if (vertices == nullptr || faces == nullptr || !vertices->is_array() || !faces->is_array() ||
			vertices->empty() || faces->empty() || vertices->size() > 1200000 || faces->size() > 2000000) {
		return r.fail("ground mesh needs bounded nonempty vertices and triangles");
	}
	std::vector<Vec3> points;
	Real min_x = Real(1e6), min_z = Real(1e6), max_x = Real(-1e6), max_z = Real(-1e6);
	for (const auto &v : *vertices) {
		Vec3 point;
		if (!v.is_array() || v.size() != 3 || !to_real(v[0], point.x, r) || !to_real(v[1], point.y, r) || !to_real(v[2], point.z, r) ||
				std::abs(point.x) > Real(1e6) || std::abs(point.y) > Real(1e6) || std::abs(point.z) > Real(1e6)) {
			return r.fail("invalid ground mesh vertex");
		}
		points.push_back(point);
		min_x = std::min(min_x, point.x);
		max_x = std::max(max_x, point.x);
		min_z = std::min(min_z, point.z);
		max_z = std::max(max_z, point.z);
	}
	const double left = std::floor(double(min_x) / out.cell_m), top = std::floor(double(min_z) / out.cell_m);
	const double columns = std::floor(double(max_x) / out.cell_m) - left + 1;
	const double rows = std::floor(double(max_z) / out.cell_m) - top + 1;
	if (!std::isfinite(left) || !std::isfinite(top) || std::abs(left) > INT32_MAX || std::abs(top) > INT32_MAX ||
			columns < 1 || rows < 1 || columns * rows > (1 << 20) || std::abs(left + columns - 1) > INT32_MAX || std::abs(top + rows - 1) > INT32_MAX) {
		return r.fail("ground mesh exceeds the index capacity");
	}
	out.origin_x = static_cast<int>(left);
	out.origin_z = static_cast<int>(top);
	out.columns = static_cast<int>(columns);
	out.rows = static_cast<int>(rows);
	out.bins.resize(out.columns * out.rows);
	size_t references = 0;
	for (const auto &face : *faces) {
		int ids[3];
		if (!face.is_array() || face.size() != 3) {
			return r.fail("ground mesh triangle needs three indices");
		}
		for (int i = 0; i < 3; ++i) {
			if (!to_index(face[i], ids[i], r) || ids[i] < 0 || ids[i] >= static_cast<int>(points.size())) {
				return r.fail("ground mesh vertex index out of range");
			}
		}
		GroundTriangle triangle{points[ids[0]], points[ids[1]], points[ids[2]]};
		const auto &a = triangle.a, &b = triangle.b, &c = triangle.c;
		const Real determinant = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
		if (!std::isfinite(determinant) || std::abs(determinant) < Real(1e-8)) {
			return r.fail("ground mesh triangle must have a nondegenerate x/z projection");
		}
		const int x0 = static_cast<int>(std::floor(double(std::min({a.x, b.x, c.x})) / out.cell_m)) - out.origin_x;
		const int x1 = static_cast<int>(std::floor(double(std::max({a.x, b.x, c.x})) / out.cell_m)) - out.origin_x;
		const int z0 = static_cast<int>(std::floor(double(std::min({a.z, b.z, c.z})) / out.cell_m)) - out.origin_z;
		const int z1 = static_cast<int>(std::floor(double(std::max({a.z, b.z, c.z})) / out.cell_m)) - out.origin_z;
		references += size_t(x1 - x0 + 1) * size_t(z1 - z0 + 1);
		if (references > (1 << 22)) {
			return r.fail("ground mesh exceeds the triangle index capacity");
		}
		for (int z = z0; z <= z1; ++z) {
			for (int x = x0; x <= x1; ++x) {
				out.bins[z * out.columns + x].push_back(static_cast<int>(out.triangles.size()));
			}
		}
		out.triangles.push_back(triangle);
	}
	return true;
}

// One of the level's spawns (#191); `room` must name one of the level's rooms.
bool parse_spawn(const json &e, int room_count, LevelSpawnDef &sp, const Reader &r) {
	if (!check_keys(e, {"kind", "x", "z", "yaw_deg", "room", "group", "hidden", "no_leash", "hp_mult", "haul_mult", "wake", "wander", "notes"},
				r) ||
			!opt_string(e, "kind", sp.kind_name, r) || !req_real(e, "x", sp.x, r) || !req_real(e, "z", sp.z, r) ||
			!opt_real(e, "yaw_deg", sp.yaw_deg, 0, r) || !opt_bool(e, "hidden", sp.hidden, false, r) ||
			!opt_bool(e, "no_leash", sp.no_leash, false, r) || !opt_real(e, "hp_mult", sp.hp_mult, 1, r) ||
			!opt_real(e, "haul_mult", sp.haul_mult, 1, r)) {
		return false;
	}
	if (sp.kind_name.empty()) {
		return r.fail("missing \"kind\"");
	}
	if (sp.kind_name.starts_with("structure:")) {
		return r.fail("define a structure on its pillar, not in spawns");
	}
	const json *room = member(e, "room");
	if (room == nullptr) {
		return r.fail("missing \"room\"");
	}
	if (!to_index(*room, sp.room, r.at("room"))) {
		return false;
	}
	if (sp.room < 0 || sp.room >= room_count) {
		return r.at("room").fail("must be one of the level's rooms (0 .. " + std::to_string(room_count - 1) + ")");
	}
	if (const json *group = member(e, "group"); group != nullptr && !group->is_null()) {
		if (!to_index(*group, sp.group, r.at("group"))) {
			return false;
		}
		if (sp.group < 0) {
			return r.at("group").fail("must be >= 0");
		}
	}
	if (!(sp.hp_mult > 0)) {
		return r.at("hp_mult").fail("must be > 0");
	}
	if (!(sp.haul_mult >= 0) || sp.haul_mult > 1000) {
		return r.at("haul_mult").fail("must be in [0, 1000]");
	}
	if (const json *wake = member(e, "wake"); wake != nullptr && !wake->is_null()) {
		const Reader rw = r.at("wake");
		if (!check_keys(*wake, {"min", "max"}, rw) ||
				!parse_box(*wake, sp.wake_min_x, sp.wake_min_z, sp.wake_max_x, sp.wake_max_z, rw)) {
			return false;
		}
		sp.has_wake = true;
	}
	return member(e, "wander") == nullptr || parse_wander_points_json(member(e, "wander")->dump(), sp.wander, *r.err) || r.at("wander").fail(*r.err); // terrain M32
}

// Every spawn of a group shares the group's one wake box.
bool share_wake_boxes(std::vector<LevelSpawnDef> &spawns, const Reader &r) {
	for (size_t i = 0; i < spawns.size(); ++i) {
		const LevelSpawnDef &a = spawns[i];
		if (!a.has_wake) {
			continue;
		}
		for (size_t j = 0; j < spawns.size(); ++j) {
			LevelSpawnDef &b = spawns[j];
			if (j == i || b.room != a.room || b.group != a.group) {
				continue;
			}
			if (b.has_wake && (b.wake_min_x != a.wake_min_x || b.wake_min_z != a.wake_min_z || b.wake_max_x != a.wake_max_x || b.wake_max_z != a.wake_max_z)) {
				return r.at("spawns[" + std::to_string(j) + "].wake")
						.fail("differs from spawns[" + std::to_string(i) + "]'s: a group has one wake box");
			}
			b.has_wake = true;
			b.wake_min_x = a.wake_min_x;
			b.wake_min_z = a.wake_min_z;
			b.wake_max_x = a.wake_max_x;
			b.wake_max_z = a.wake_max_z;
		}
	}
	return true;
}

// Each wall's segments in point order, the closing one last.
void wall_segments(const WallDef &w, std::vector<WallSegment> &out) {
	const size_t n = w.points.size() / 2;
	const size_t count = w.closed ? n : n - 1;
	for (size_t k = 0; k < count; ++k) {
		const size_t next = (k + 1) % n;
		out.push_back(WallSegment{w.points[2 * k], w.points[2 * k + 1], w.points[2 * next], w.points[2 * next + 1],
				w.radius, w.blocks_hits, w.opens_on_defeat >= 0, w.top_y});
	}
}

} // namespace

bool load_arena_json(GameData &data, std::string_view text, std::string &err) {
	json root;
	if (!parse_text(text, root, "arena", err)) {
		return false;
	}
	const Reader r{&err, "arena"};
	// #591: the player's gear and skills moved from the level to the spawn's loadout.
	if (member(root, "player_kind") != nullptr) {
		return r.fail("\"player_kind\" is gone (#591): spawn \"player\" with a loadout (damage_permille, "
					  "armour_permille, max_hp) instead");
	}
	if (member(root, "player_locks") != nullptr) {
		return r.fail("\"player_locks\" is gone (#591): the spawn's loadout \"locks\", or World::set_locks");
	}
	if (!check_keys(root, {"schema", "ring_radius", "gravity_mps2", "pillars", "walls", "rooms", "ground", "ground_mesh", "player_start", "exit", "spawns", "pack_seed", "room_wake", "notes"}, r) ||
			!check_schema(root, r)) {
		return false;
	}
	ArenaDef arena;
	if (!opt_real(root, "ring_radius", arena.ring_radius, 0, r) || !req_real(root, "gravity_mps2", arena.gravity, r) || (member(root, "pack_seed") != nullptr && !parse_pack_seed_json(member(root, "pack_seed")->dump(), arena.pack_seed, err)) || (member(root, "room_wake") != nullptr && !parse_room_wake_json(member(root, "room_wake")->dump(), arena.room_wake, err))) {
		return false;
	}
	if (arena.ring_radius != 0 && arena.ring_radius <= 1) {
		return r.fail("ring_radius must be 0 (no ring) or > 1");
	}
	if (arena.gravity <= 0) {
		return r.fail("gravity_mps2 must be > 0");
	}
	if (const json *pillars = member(root, "pillars"); pillars != nullptr) {
		if (!pillars->is_array()) {
			return r.fail("\"pillars\" must be an array");
		}
		for (size_t i = 0; i < pillars->size(); ++i) {
			const Reader rp = r.at("pillars[" + std::to_string(i) + "]");
			PillarDef p;
			const json &e = (*pillars)[i];
			if (!check_keys(e, {"x", "z", "radius", "blocks_hits", "team", "max_hp"}, rp) || !req_real(e, "x", p.x, rp) ||
					!req_real(e, "z", p.z, rp) || !req_real(e, "radius", p.radius, rp) ||
					!opt_bool(e, "blocks_hits", p.blocks_hits, false, rp)) {
				return false;
			}
			if (p.radius <= 0) {
				return rp.fail("radius must be > 0");
			}
			if (member(e, "team") || member(e, "max_hp")) {
				if (!req_int(e, "team", p.team, rp) || !opt_int(e, "max_hp", p.max_hp, 500, rp)) {
					return false;
				}
				if (p.team < 0 || p.team > kMaxSquad || p.max_hp <= 0 || p.max_hp > 1000000000) {
					return rp.fail("structure requires a valid team and max_hp in [1, 1000000000]");
				}
				if (!(p.radius >= Real(0.001) && p.radius <= Real(10000))) {
					return rp.fail("structure radius must be in [0.001, 10000] metres");
				}
			}
			arena.blocks_hits = arena.blocks_hits || p.blocks_hits;
			arena.pillars.push_back(p);
		}
	}
	if (const json *walls = member(root, "walls"); walls != nullptr) {
		if (!walls->is_array()) {
			return r.fail("\"walls\" must be an array");
		}
		for (size_t i = 0; i < walls->size(); ++i) {
			WallDef w;
			if (!parse_wall((*walls)[i], w, r.at("walls[" + std::to_string(i) + "]"))) {
				return false;
			}
			if (w.opens_on_defeat >= 0) {
				if (arena.keeper_spawn >= 0 && arena.keeper_spawn != w.opens_on_defeat) {
					return r.fail("encounter gates must share a keeper spawn");
				}
				arena.keeper_spawn = w.opens_on_defeat;
			}
			wall_segments(w, arena.segments);
			arena.blocks_hits = arena.blocks_hits || w.blocks_hits;
			arena.walls.push_back(std::move(w));
		}
	}
	if (const json *rooms = member(root, "rooms"); rooms != nullptr) {
		if (!rooms->is_array()) {
			return r.fail("\"rooms\" must be an array");
		}
		for (size_t i = 0; i < rooms->size(); ++i) {
			RoomDef room;
			if (!parse_room((*rooms)[i], static_cast<int>(i), room, r.at("rooms[" + std::to_string(i) + "]"))) {
				return false;
			}
			arena.rooms.push_back(room);
		}
	}
	if (const json *ground = member(root, "ground"); ground != nullptr) {
		if (!ground->is_array()) {
			return r.fail("\"ground\" must be an array");
		}
		for (size_t i = 0; i < ground->size(); ++i) {
			GroundDef g;
			if (!parse_ground((*ground)[i], g, r.at("ground[" + std::to_string(i) + "]"))) {
				return false;
			}
			arena.grounds.push_back(g);
		}
	}
	if (const json *mesh = member(root, "ground_mesh"); mesh != nullptr && !parse_ground_mesh(*mesh, arena.ground_mesh, r.at("ground_mesh"))) {
		return false;
	}
	if (const json *start = member(root, "player_start"); start != nullptr) {
		const Reader rs = r.at("player_start");
		if (!check_keys(*start, {"x", "z", "yaw_deg"}, rs) || !req_real(*start, "x", arena.start_x, rs) ||
				!req_real(*start, "z", arena.start_z, rs) || !req_real(*start, "yaw_deg", arena.start_yaw_deg, rs)) {
			return false;
		}
		arena.has_player_start = true;
	}
	if (const json *exit = member(root, "exit"); exit != nullptr) {
		const Reader rx = r.at("exit");
		if (!check_keys(*exit, {"min", "max"}, rx) ||
				!parse_box(*exit, arena.exit_min_x, arena.exit_min_z, arena.exit_max_x, arena.exit_max_z, rx)) {
			return false;
		}
		arena.has_exit = true;
	}
	if (const json *spawns = member(root, "spawns"); spawns != nullptr) {
		if (!spawns->is_array()) {
			return r.fail("\"spawns\" must be an array");
		}
		if (spawns->size() > static_cast<size_t>(kMaxActors)) {
			return r.fail("more than " + std::to_string(kMaxActors) + " spawns");
		}
		for (size_t i = 0; i < spawns->size(); ++i) {
			LevelSpawnDef sp;
			if (!parse_spawn((*spawns)[i], static_cast<int>(arena.rooms.size()), sp,
						r.at("spawns[" + std::to_string(i) + "]"))) {
				return false;
			}
			arena.spawns.push_back(std::move(sp));
		}
		if (!share_wake_boxes(arena.spawns, r)) {
			return false;
		}
	}
	if (arena.keeper_spawn >= static_cast<int>(arena.spawns.size())) {
		return r.fail("opens_on_defeat is outside the level spawns");
	}
	// Append after authored spawns: their encounter/ward indices stay stable.
	// Counting structures in the plan reserves their slots before pack extras.
	for (size_t i = 0; i < arena.pillars.size(); ++i) {
		const PillarDef &p = arena.pillars[i];
		if (p.team < 0) {
			continue;
		}
		if (arena.spawns.size() >= static_cast<size_t>(kMaxActors)) {
			return r.fail("spawns and structures exceed kMaxActors");
		}
		LevelSpawnDef sp;
		sp.structure_pillar = static_cast<int>(i);
		sp.kind_name = "structure:" + std::to_string(static_cast<int>(std::round(p.radius * 1000)));
		sp.x = p.x;
		sp.z = p.z;
		sp.room = -1;
		sp.no_leash = true;
		sp.haul_mult = 0;
		arena.spawns.push_back(std::move(sp));
	}
	arena.loaded = true;
	data.arena = std::move(arena);
	data.linked = false;
	return true;
}

static bool read_innate(const json &passives, InnateDef &out, const Reader &r) {
	if (!check_keys(passives, {"innate", "ranger_mark"}, r)) {
		return false;
	}
	const json *innate = member(passives, "innate");
	const json *mark = member(passives, "ranger_mark");
	if (!innate || !mark) {
		return r.fail("expected innate and ranger_mark");
	}
	const Reader ri = r.at("innate");
	const Reader rm = r.at("ranger_mark");
	if (!check_keys(*innate, {"window_ticks", "max_stacks"}, ri) ||
			!req_int(*innate, "window_ticks", out.window_ticks, ri) ||
			!req_int(*innate, "max_stacks", out.max_stacks, ri) ||
			!check_keys(*mark, {"bonus_permille"}, rm) ||
			!req_int(*mark, "bonus_permille", out.mark_bonus_permille, rm)) {
		return false;
	}
	if (out.window_ticks < 60 || out.window_ticks > 600) {
		return ri.fail("window_ticks must be in 60..600");
	}
	if (out.max_stacks < 1 || out.max_stacks > 5) {
		return ri.fail("max_stacks must be in 1..5");
	}
	if (out.mark_bonus_permille < 0 || out.mark_bonus_permille > 200) {
		return rm.fail("bonus_permille must be in 0..200");
	}
	return true;
}

bool load_rules_json(GameData &data, std::string_view text, std::string &err) {
	json root;
	if (!parse_text(text, root, "rules", err)) {
		return false;
	}
	const Reader r{&err, "rules"};
	if (!check_keys(root, {"schema", "leash", "paths", "haul", "index_cell_m", "wander", "pack_steer", "pack_group", "aggro", "notes", "passives"}, r) || !check_schema(root, r)) {
		return false;
	}
	RulesDef rules;
	if (const json *p = member(root, "passives"); p && !read_innate(*p, rules.innate, r.at("passives"))) {
		return false;
	}
	const json *leash = member(root, "leash");
	const Reader rl = r.at("leash");
	if (leash == nullptr) {
		return r.fail("missing \"leash\"");
	}
	LeashDef &ld = rules.leash;
	if (!check_keys(*leash, {"lost_sight_frames", "sight_m", "sight_every_ticks", "radius_m", "arrive_m"}, rl) ||
			!req_int(*leash, "lost_sight_frames", ld.lost_sight_frames, rl) || !req_real(*leash, "sight_m", ld.sight_m, rl) ||
			!req_int(*leash, "sight_every_ticks", ld.sight_every_ticks, rl) ||
			!req_real(*leash, "radius_m", ld.radius_m, rl) || !req_real(*leash, "arrive_m", ld.arrive_m, rl)) {
		return false;
	}
	if (ld.lost_sight_frames < 1 || !(ld.sight_m > 0) || ld.sight_every_ticks < 1 || !(ld.radius_m > 0) ||
			!(ld.arrive_m > 0)) {
		return rl.fail("lost_sight_frames >= 1, sight_m > 0, sight_every_ticks >= 1, radius_m > 0 and arrive_m > 0");
	}
	if (const json *paths = member(root, "paths"); paths != nullptr) {
		const Reader rp = r.at("paths");
		PathsDef &pd = rules.paths;
		if (!check_keys(*paths, {"cell_m", "replan_frames", "opening_m", "lookahead_cells"}, rp) ||
				!req_real(*paths, "cell_m", pd.cell_m, rp) || !req_int(*paths, "replan_frames", pd.replan_frames, rp) ||
				!req_real(*paths, "opening_m", pd.opening_m, rp) || !req_int(*paths, "lookahead_cells", pd.lookahead_cells, rp)) {
			return false;
		}
		if (!(pd.cell_m >= Real(0.1)) || pd.replan_frames < 1 || !(pd.opening_m >= 0) || pd.lookahead_cells < 1) {
			return rp.fail("cell_m >= 0.1, replan_frames >= 1, opening_m >= 0 and lookahead_cells >= 1");
		}
		pd.enabled = true;
	}
	if (const json *haul = member(root, "haul"); haul != nullptr) {
		const Reader rh = r.at("haul");
		HaulDef &hd = rules.haul;
		if (!check_keys(*haul, {"per_kind", "loss_on_fall", "loss_on_leave"}, rh) ||
				!req_real(*haul, "loss_on_fall", hd.loss_on_fall, rh) ||
				!req_real(*haul, "loss_on_leave", hd.loss_on_leave, rh)) {
			return false;
		}
		if (!(hd.loss_on_fall >= 0 && hd.loss_on_fall <= 1) || !(hd.loss_on_leave >= 0 && hd.loss_on_leave <= 1)) {
			return rh.fail("loss_on_fall and loss_on_leave must be in [0, 1]");
		}
		// Keyed by kind name: rules load before and apart from actors.json, so a name no kind has is kept and
		// never pays (a kind another stream adds later needs nothing here).
		const json *per_kind = member(*haul, "per_kind");
		const Reader rk = rh.at("per_kind");
		if (per_kind == nullptr || !per_kind->is_object()) {
			return rk.fail("expected an object of kind name -> haul");
		}
		for (auto it = per_kind->begin(); it != per_kind->end(); ++it) {
			int n = 0;
			if (!to_int(it.value(), n, rk.at(it.key()))) {
				return false;
			}
			if (n < 0 || n > 1000000) {
				return rk.at(it.key()).fail("must be in [0, 1000000]");
			}
			hd.per_kind.emplace_back(it.key(), n);
		}
	}
	// The level index's cell (#596): any size gives the same results; it only sets how much a query visits.
	if (!opt_real(root, "index_cell_m", rules.index_cell_m, Real(4), r) || (member(root, "wander") != nullptr && !parse_wander_rules_json(member(root, "wander")->dump(), rules.wander, err)) ||
			(member(root, "pack_steer") != nullptr && !parse_pack_steer_json(member(root, "pack_steer")->dump(), rules.pack_steer, err)) || (member(root, "pack_group") != nullptr && !parse_pack_group_json(member(root, "pack_group")->dump(), rules.pack_group, err)) || (member(root, "aggro") != nullptr && !parse_aggro_json(member(root, "aggro")->dump(), rules.aggro, err))) {
		return false;
	}
	if (!(rules.index_cell_m >= Real(0.5))) {
		return r.at("index_cell_m").fail("must be >= 0.5");
	}
	rules.loaded = true;
	data.rules = rules;
	data.linked = false; // the walk grid is rebuilt from the new paths block
	return true;
}

// Sides (#586): every row of the table, each with every field; nothing to link.
bool load_sides_json(GameData &data, std::string_view text, std::string &err) {
	json root;
	if (!parse_text(text, root, "sides", err)) {
		return false;
	}
	const Reader r{&err, "sides"};
	static constexpr const char *kRows[REL_COUNT] = {"same_squad", "other_squad", "squad_dungeon", "dungeon_dungeon"};
	if (!check_keys(root, {"schema", "relations", "notes"}, r) || !check_schema(root, r)) {
		return false;
	}
	const json *rel = member(root, "relations");
	const Reader rr = r.at("relations");
	if (rel == nullptr) {
		return r.fail("missing \"relations\"");
	}
	if (!check_keys(*rel, {kRows[0], kRows[1], kRows[2], kRows[3]}, rr)) {
		return false;
	}
	SidesDef sides;
	for (int i = 0; i < REL_COUNT; ++i) {
		const json *row = member(*rel, kRows[i]);
		const Reader rw = rr.at(kRows[i]);
		if (row == nullptr) {
			return rr.fail(std::string("missing \"") + kRows[i] + "\"");
		}
		RelationDef &d = sides.rows[i];
		if (!check_keys(*row, {"hits", "damage_mult", "blocks_body", "brain_targets"}, rw) ||
				!req_bool(*row, "hits", d.hits, rw) || !req_real(*row, "damage_mult", d.damage_mult, rw) ||
				!req_bool(*row, "blocks_body", d.blocks_body, rw) ||
				!req_bool(*row, "brain_targets", d.brain_targets, rw)) {
			return false;
		}
		if (!(d.damage_mult >= 0 && d.damage_mult <= 10)) {
			return rw.at("damage_mult").fail("must be in [0, 10]");
		}
	}
	sides.loaded = true;
	data.sides = sides;
	return true;
}

// ---------------------------------------------------------------------------
// Linking

int GameData::find_move(std::string_view name) const {
	for (size_t i = 0; i < moves.size(); ++i) {
		if (moves[i].name == name) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

int GameData::find_reaction(std::string_view name) const {
	for (size_t i = 0; i < reactions.reactions.size(); ++i) {
		if (reactions.reactions[i].name == name) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

int GameData::find_kind(std::string_view name) const {
	for (size_t i = 0; i < kinds.size(); ++i) {
		if (kinds[i].name == name) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

namespace {

// Puts items in id order: the names in `ids` keep their index, names without
// one follow, sorted. Fails if a name in `ids` is gone (a live State may hold
// its id). Writes the resulting id table to `out`.
template <class T>
bool order_by_id(std::vector<T> &items, const std::vector<std::string> &ids, std::vector<std::string> &out,
		const char *what, std::string &err) {
	out = ids;
	std::vector<std::string> fresh;
	for (const T &it : items) {
		if (std::find(ids.begin(), ids.end(), it.name) == ids.end()) {
			fresh.push_back(it.name);
		}
	}
	std::sort(fresh.begin(), fresh.end());
	out.insert(out.end(), fresh.begin(), fresh.end());
	auto find = [&](const std::string &name) {
		return std::find_if(items.begin(), items.end(), [&](const T &x) { return x.name == name; });
	};
	for (const std::string &name : ids) {
		if (find(name) == items.end()) {
			err = std::string("link: ") + what + " \"" + name + "\" was removed; ids already handed out stay (#145)";
			return false;
		}
	}
	std::vector<T> ordered;
	ordered.reserve(items.size());
	for (const std::string &name : out) {
		ordered.push_back(std::move(*find(name)));
	}
	items = std::move(ordered);
	return true;
}

// Attack/guard frame fields stretched by Tempo; dodge, jumps, hit-stop, cooldowns and charge holds stay real-time.
MoveDef scaled_move(const MoveDef &a, const Tempo &t) {
	MoveDef m = a;
	if (t.permille == 1000 || m.kind == MoveKind::Dodge || m.kind == MoveKind::Jump) {
		return m;
	}
	m.startup = t.at(a.startup);
	m.active = t.at(a.startup + a.active) - m.startup;
	m.recovery = t.at(a.total()) - m.startup - m.active;
	m.invulnerable = t.window(a.invulnerable);
	for (HitboxDef &h : m.hitboxes) {
		h.frames = t.window(h.frames);
	}
	for (RootMotionDef &r : m.root_motion) {
		r.frames = t.window(r.frames);
	}
	for (CancelDef &c : m.cancel) {
		c.frames = t.window(c.frames);
	}
	for (ArmorDef &ar : m.armor) {
		ar.frames = t.window(ar.frames);
	}
	if (m.charge.enabled) {
		m.charge.hold_frame = t.frame(a.charge.hold_frame);
	}
	m.move_cancel = t.frame(a.move_cancel);
	if (m.steer.enabled) {
		m.steer.frames = t.window(a.steer.frames);
		m.steer.max_deg_per_frame = a.steer.max_deg_per_frame * Real(t.permille) / Real(1000);
		const Real rad = m.steer.max_deg_per_frame * kPi / Real(180);
		m.steer.cos_max = det_cos(rad);
		m.steer.sin_max = det_sin(rad);
	}
	if (m.carry.enabled) {
		m.carry.frames = t.at(a.carry.frames);
	}
	if (m.drop.enabled) {
		m.drop.frames = t.window(a.drop.frames);
		m.drop.lift_frames = a.drop.lift_frames > 0 ? std::min(t.frame(a.drop.lift_frames), m.drop.frames.last - 1) : 0;
	}
	if (m.guard.enabled) {
		m.guard.from_frame = t.frame(a.guard.from_frame);
		m.guard.hold_frame = t.frame(a.guard.hold_frame);
		m.guard.attack_cancel_from = t.frame(a.guard.attack_cancel_from);
		m.guard.pushback_frames = t.at(a.guard.pushback_frames);
		m.guard.break_stagger_frames = t.at(a.guard.break_stagger_frames);
	}
	if (m.heal.enabled) {
		m.heal.frame = t.frame(a.heal.frame);
	}
	for (size_t h = 0; h < m.hazards.size(); ++h) {
		// v1: a hazard's spawn frame and its fuse, attack timing like the rest (a flight's speed stays).
		m.hazards[h].frame = t.frame(a.hazards[h].frame);
		m.hazards[h].fuse_frames = t.at(a.hazards[h].fuse_frames);
	}
	for (size_t p = 0; p < m.projectiles.size(); ++p) {
		// #593: the spawn frame is attack timing; the flight (speed, lifetime, gravity) is real time.
		m.projectiles[p].frame = t.frame(a.projectiles[p].frame);
	}
	m.aim_frames = t.window(a.aim_frames); // #594: attack timing, as the projectiles' frames
	return m;
}

// A reaction's lost control, slide, apex hold, knockdown arc, time down and
// get-up stretch alike; hit-stop and distances stay, and a launch still flies
// under the arena's gravity (as the jump does).
ReactionDef scaled_reaction(const ReactionDef &a, const Tempo &t) {
	ReactionDef d = a;
	d.control_lost = t.at(a.control_lost);
	d.knockback_frames = t.at(a.knockback_frames);
	d.apex_hold_frames = t.at(a.apex_hold_frames);
	d.arc_frames = t.at(a.arc_frames);
	d.down_frames = t.at(a.down_frames);
	d.getup_frames = t.at(a.getup_frames);
	return d;
}

// A faster tempo can round a window or a phase away: fail rather than play a
// move with an empty active window. Order is kept by construction.
bool tempo_kept(const MoveDef &a, const MoveDef &m, const Tempo &t, std::string &err) {
	auto lost = [](const FrameWindow &from, const FrameWindow &to) { return !from.empty() && to.empty(); };
	bool bad = (a.startup > 0 && m.startup < 1) || (a.active > 0 && m.active < 1) || (a.recovery > 0 && m.recovery < 1) ||
			lost(a.invulnerable, m.invulnerable);
	for (size_t i = 0; i < m.hitboxes.size(); ++i) {
		bad = bad || lost(a.hitboxes[i].frames, m.hitboxes[i].frames);
	}
	for (size_t i = 0; i < m.root_motion.size(); ++i) {
		bad = bad || lost(a.root_motion[i].frames, m.root_motion[i].frames);
	}
	for (size_t i = 0; i < m.cancel.size(); ++i) {
		bad = bad || lost(a.cancel[i].frames, m.cancel[i].frames);
	}
	for (size_t i = 0; i < m.armor.size(); ++i) {
		bad = bad || lost(a.armor[i].frames, m.armor[i].frames);
	}
	if (bad) {
		err = "link: move " + m.name + " loses a window or a phase at tempo " + std::to_string(t.permille) +
				"/1000; use a slower tempo";
		return false;
	}
	return true;
}

} // namespace

bool GameData::link(std::string &err) {
	linked = false;
	if (moves.empty()) {
		err = "link: no moves loaded";
		return false;
	}
	if (!reactions.loaded) {
		err = "link: reactions.json not loaded";
		return false;
	}
	if (kinds.empty()) {
		err = "link: actors.json not loaded";
		return false;
	}
	if (!arena.loaded) {
		err = "link: arena.json not loaded";
		return false;
	}
	if (static_cast<int>(moves.size()) > kMaxMoves) {
		err = "link: more than " + std::to_string(kMaxMoves) + " moves";
		return false;
	}
	// The tempo (#495), from the authored copies, so a relink never scales twice.
	const Tempo tempo{tempo_permille};
	for (MoveDef &m : moves) {
		auto it = std::find_if(authored_moves.begin(), authored_moves.end(), [&](const MoveDef &x) { return x.name == m.name; });
		if (it != authored_moves.end()) {
			m = scaled_move(*it, tempo);
			if (!tempo_kept(*it, m, tempo, err)) {
				return false;
			}
		}
	}
	for (ReactionDef &d : reactions.reactions) {
		auto it = std::find_if(authored_reactions.begin(), authored_reactions.end(),
				[&](const ReactionDef &x) { return x.name == d.name; });
		if (it != authored_reactions.end()) {
			d = scaled_reaction(*it, tempo);
		}
	}
	// Ids: the first link sorts by name, so they do not depend on load order;
	// later links keep every existing id and append new names (#145). The
	// tables are committed only when the whole link succeeds.
	std::vector<std::string> new_move_ids;
	std::vector<std::string> new_reaction_ids;
	std::vector<std::string> new_kind_ids;
	for (const LevelSpawnDef &sp : arena.spawns) {
		if (sp.structure_pillar < 0) {
			continue;
		}
		const PillarDef &p = arena.pillars[sp.structure_pillar];
		const int id = find_kind(sp.kind_name);
		if (id >= 0) {
			if (!kinds[id].structure) {
				err = "link: structure kind conflicts with actors.json: " + sp.kind_name;
				return false;
			}
			continue;
		}
		ActorKindDef k;
		k.name = sp.kind_name;
		k.structure = true;
		k.max_hp = p.max_hp;
		// The damageable surface precedes the solid pillar by 1 cm. Projectiles
		// normally resolve exact ties in favour of terrain, even for allies.
		k.hurt_radius = std::round(p.radius * 1000) / 1000 + Real(0.01);
		k.hurt_height = 2 * k.hurt_radius + Real(2);
		kinds.push_back(std::move(k));
	}
	if (!order_by_id(moves, move_ids, new_move_ids, "move", err) ||
			!order_by_id(reactions.reactions, reaction_ids, new_reaction_ids, "reaction", err) ||
			!order_by_id(kinds, kind_ids, new_kind_ids, "kind", err)) {
		return false;
	}

	auto reaction_ref = [&](const std::string &name, int &out, const std::string &where) {
		if (name.empty()) {
			out = -1;
			return true;
		}
		out = find_reaction(name);
		if (out < 0) {
			err = "link: " + where + " names unknown reaction \"" + name + "\"";
			return false;
		}
		return true;
	};
	for (ReactionDef &d : reactions.reactions) { // #2212
		if (!reaction_ref(d.counts_as_name, d.counts_as, "reaction " + d.name + " counts_as")) {
			return false;
		}
	}
	reactions.returns.mask = 0; // #2212
	for (const std::string &n : reactions.returns.reaction_names) {
		int idx = -1;
		if (!reaction_ref(n, idx, "reactions returns")) {
			return false;
		}
		reactions.returns.mask |= 1u << idx;
	}
	auto move_ref = [&](const std::string &name, int &out, const std::string &where) {
		out = find_move(name);
		if (out < 0) {
			err = "link: " + where + " unknown move \"" + name + "\"";
			return false;
		}
		return true;
	};
	auto move_mask = [&](const std::vector<std::string> &names, MoveMask &mask, const std::string &where) {
		mask = 0;
		for (const std::string &n : names) {
			int idx = -1;
			if (!move_ref(n, idx, where)) {
				return false;
			}
			mask |= move_bit(idx);
		}
		return true;
	};

	idle_mask = 0, walk_out_mask = 0, air_mask = 0, class_only_mask = 0, loadout_skill_mask = 0;
	for (size_t i = 0; i < moves.size(); ++i) {
		MoveDef &m = moves[i];
		if (m.from_idle) {
			idle_mask |= move_bit(static_cast<int>(i));
		}
		if (m.drop.enabled || (m.jump.enabled && m.jump.in_air)) {
			air_mask |= move_bit(static_cast<int>(i));
		}
		if (m.jump.enabled) {
			if (m.jump.from_move_cancel) {
				walk_out_mask |= move_bit(static_cast<int>(i));
			}
			// The clip is authored on the move's frames: the flight must fill active exactly.
			const int flight = detail::flight_ticks(m.jump.takeoff_mps, detail::jump_gravity(m.jump, arena.gravity));
			if (flight - 1 != m.active) {
				err = "link: move " + m.name + " flies " + std::to_string(flight - 1) + " active frames at takeoff_mps " +
						std::to_string(m.jump.takeoff_mps) + " and gravity_mps2 " + std::to_string(detail::jump_gravity(m.jump, arena.gravity)) +
						" (its own, else arena.json's), but phases.active is " + std::to_string(m.active);
				return false;
			}
		}
		if (m.guard.enabled) {
			const std::string where = "move " + m.name + " guard.";
			if (!reaction_ref(m.guard.break_reaction_name, m.guard.break_reaction, where + "break_reaction")) {
				return false;
			}
			if (reactions.reactions[m.guard.break_reaction].type != ReactionType::Slide) {
				err = "link: " + where + "break_reaction must be a slide (it lasts break_stagger_frames)";
				return false;
			}
			m.guard.reaction_cancel_mask = 0; // #570: the light reactions it cancels, slides only
			for (const std::string &n : m.guard.reaction_cancel_names) {
				int idx = -1;
				if (!reaction_ref(n, idx, where + "reaction_cancels")) {
					return false;
				}
				if (reactions.reactions[idx].type != ReactionType::Slide) {
					err = "link: " + where + "reaction_cancels names \"" + n + "\", not a slide";
					return false;
				}
				m.guard.reaction_cancel_mask |= 1u << idx;
			}
		}
		if (!reaction_ref(m.reaction_name, m.reaction, "move " + m.name) ||
				!reaction_ref(m.target_bonus.reaction_name, m.target_bonus.reaction,
						"move " + m.name + " target_bonus")) {
			return false;
		}
		if (m.hitstop < 0 && m.reaction < 0 && !m.hitboxes.empty()) {
			err = "link: move " + m.name + " has hitboxes but neither hitstop nor reaction";
			return false;
		}
		for (CancelDef &c : m.cancel) {
			if (!move_mask(c.into_names, c.into_mask, "move " + m.name + " cancels into")) {
				return false;
			}
		}
		for (ArmorDef &a : m.armor) {
			a.ignores_mask = 0;
			for (const std::string &n : a.ignores_names) {
				int idx = -1;
				if (!reaction_ref(n, idx, "move " + m.name + " armor")) {
					return false;
				}
				a.ignores_mask |= 1u << idx;
			}
		}
		for (ChargeLevelDef &lv : m.charge.levels) {
			if (!reaction_ref(lv.reaction_name, lv.reaction, "move " + m.name + " charge level " + lv.name)) {
				return false;
			}
		}
		for (size_t h = 0; h < m.hitboxes.size(); ++h) {
			HitboxDef &hb = m.hitboxes[h];
			if (!reaction_ref(hb.reaction_name, hb.reaction, "move " + m.name + " hitboxes[" + std::to_string(h) + "]")) {
				return false;
			}
		}
		for (HazardDef &h : m.hazards) {
			if (!reaction_ref(h.reaction_name, h.reaction, "move " + m.name + " hazard")) {
				return false;
			}
			if (h.hitstop < 0 && h.reaction < 0) {
				err = "link: move " + m.name + " has a hazard with neither hitstop nor reaction";
				return false;
			}
		}
		for (ProjectileDef &p : m.projectiles) {
			if (!reaction_ref(p.reaction_name, p.reaction, "move " + m.name + " projectile")) {
				return false;
			}
			if (p.hitstop < 0 && p.reaction < 0) {
				err = "link: move " + m.name + " has a projectile with neither hitstop nor reaction";
				return false;
			}
		}
	}
	for (ActorKindDef &k : kinds) {
		if (k.structure) {
			k.death_reaction = -1;
			k.shrug_mask = UINT32_MAX;
			continue;
		}
		if (!reaction_ref(k.death_reaction_name, k.death_reaction, "kind " + k.name + " death")) {
			return false;
		}
		if (reactions.reactions[k.death_reaction].type != ReactionType::Knockdown) {
			err = "link: kind " + k.name + " death reaction \"" + k.death_reaction_name + "\" must be a knockdown";
			return false;
		}
		k.poise_mask = 0;
		for (const std::string &n : k.poise_names) {
			int idx = -1;
			if (!reaction_ref(n, idx, "kind " + k.name + " poise")) {
				return false;
			}
			k.poise_mask |= 1u << idx;
		}
		k.shrug_mask = 0;
		for (const std::string &n : k.shrug_names) {
			int idx = -1;
			if (!reaction_ref(n, idx, "kind " + k.name + " shrug")) {
				return false;
			}
			k.shrug_mask |= idx >= 0 ? 1u << idx : 0u;
		}
		k.stagger_limit.mask = 0; // #2147
		for (const std::string &n : k.stagger_limit.reaction_names) {
			int idx = -1;
			if (!reaction_ref(n, idx, "kind " + k.name + " stagger_limit")) {
				return false;
			}
			k.stagger_limit.mask |= 1u << idx;
		}
		for (int c = 0; c < CMD_COUNT; ++c) {
			CommandBinding &b = k.commands[c];
			const std::string where = "kind " + k.name + " command " + command_name(c);
			b.moves.clear();
			for (const std::string &n : b.move_names) {
				int idx = -1;
				if (!move_ref(n, idx, where + " names")) {
					return false;
				}
				b.moves.push_back(idx);
			}
			if (!move_mask(b.upgrade_names, b.upgrades_mask, where + " upgrades")) {
				return false;
			}
		}
		if (!move_mask(k.travel_block.move_names, k.travel_block.moves_mask, "kind " + k.name + " travel_block names")) {
			return false;
		}
		if (!move_mask(k.cls.move_names, k.cls.moves_mask, "kind " + k.name + " class moves") ||
				!move_mask(k.cls.skill_names, k.cls.skills_mask, "kind " + k.name + " class skills") ||
				!move_mask(k.cls.skill_cancel_names, k.cls.skill_cancels_mask, "kind " + k.name + " class skill_cancels")) {
			return false;
		}
		k.archer.camo_move = -1;
		if (!k.archer.camo_move_name.empty() &&
				!move_ref(k.archer.camo_move_name, k.archer.camo_move, "kind " + k.name + " archer camo_move")) {
			return false;
		}
		if ((k.cls.moves_mask | k.cls.skills_mask) != 0 && !k.player) {
			err = "link: kind " + k.name + " has class moves or skills but is not a player kind";
			return false;
		}
		if ((class_only_mask & k.cls.moves_mask) != 0) {
			err = "link: kind " + k.name + " class moves name a move another class already owns";
			return false;
		}
		class_only_mask |= k.cls.moves_mask;
		// The brain's attacks (#212): each command must start one of this kind's
		// moves from idle; the brain checks that move's cooldown before it sends.
		auto link_attacks = [&](std::vector<BrainAttackDef> &attacks, const std::string &what) {
			for (BrainAttackDef &a : attacks) {
				const std::string where = "link: kind " + k.name + " " + what + " attack " + a.command_name;
				a.command = command_from_name(a.command_name);
				if (a.command < 0) {
					err = where + ": unknown command";
					return false;
				}
				a.move = -1;
				for (int m : k.commands[a.command].moves) {
					if (idle_mask & move_bit(m)) {
						a.move = m;
						break;
					}
				}
				if (a.move < 0) {
					err = where + ": the kind binds no move to it that starts from idle";
					return false;
				}
			}
			return true;
		};
		if (!link_attacks(k.brain.attacks, "brain")) {
			return false;
		}
		for (size_t p = 0; p < k.brain.phases.size(); ++p) {
			BrainPhaseDef &ph = k.brain.phases[p];
			if (!link_attacks(ph.attacks, "brain phase " + std::to_string(p + 1))) {
				return false;
			}
			ph.transition_move = -1;
			if (!ph.transition_move_name.empty()) {
				ph.transition_move = find_move(ph.transition_move_name);
				if (ph.transition_move < 0) {
					err = "link: kind " + k.name + " brain phase " + std::to_string(p + 1) +
							" names unknown transition_move \"" + ph.transition_move_name + "\"";
					return false;
				}
			}
		}
	}
	MoveMask bound = 0;
	for (const ActorKindDef &k : kinds) {
		for (const CommandBinding &b : k.commands) {
			for (int m : b.moves) {
				bound |= move_bit(m);
			}
		}
		loadout_skill_mask |= k.cls.skills_mask;
	}
	loadout_skill_mask &= ~bound;
	WalkGrid grid;
	if (!detail::build_walk_grid(*this, grid, err)) {
		return false;
	}
	walk_grid = std::move(grid);
	detail::build_level_index(*this, level_index);
	move_ids = std::move(new_move_ids);
	reaction_ids = std::move(new_reaction_ids);
	kind_ids = std::move(new_kind_ids);
	linked = true;
	return true;
}

// ---------------------------------------------------------------------------
// The raid's data (#601, raid.h): poses/items.json, poses/raid.json, a level's "raid" block and the override file
// (#623). The raid is rebuilt from its texts whenever one of them changes, so a preset or an override is a merge of
// JSON before the one parser runs, and every number goes through the same checks whatever set it.

namespace {

// Objects merge key by key; anything else replaces (a preset over raid.json).
void merge_into(json &base, const json &patch) {
	if (!base.is_object() || !patch.is_object()) {
		base = patch;
		return;
	}
	for (auto it = patch.begin(); it != patch.end(); ++it) {
		auto b = base.find(it.key());
		if (b == base.end()) {
			base[it.key()] = it.value();
		} else {
			merge_into(*b, it.value());
		}
	}
}

// An override (#623) sets numbers that poses/ already has, and nothing else. An integral number written as a float
// (60.0) stays an integer where the file has one.
bool override_numbers(json &target, const json &patch, const Reader &r) {
	if (patch.is_object()) {
		if (!target.is_object()) {
			return r.fail("not a group of numbers in poses/");
		}
		for (auto it = patch.begin(); it != patch.end(); ++it) {
			auto t = target.find(it.key());
			if (t == target.end()) {
				return r.at(it.key()).fail("no such number in poses/");
			}
			if (!override_numbers(*t, it.value(), r.at(it.key()))) {
				return false;
			}
		}
		return true;
	}
	if (!patch.is_number() || !target.is_number()) {
		return r.fail("an override is a number in place of a number in poses/");
	}
	if (target.is_number_integer() && patch.is_number_float()) {
		const double v = patch.get<double>();
		// In range before the cast (#651): a double outside int64 (or NaN) has no integer to cast to. 2^63 is exact
		// as a double, so the open upper bound keeps every value that casts.
		constexpr double kInt64Lo = -9223372036854775808.0;
		constexpr double kInt64Hi = 9223372036854775808.0;
		if (!(v >= kInt64Lo && v < kInt64Hi)) {
			return r.fail("expected an integer in the 64-bit range");
		}
		if (v != static_cast<double>(static_cast<int64_t>(v))) {
			return r.fail("expected an integer");
		}
		target = static_cast<int64_t>(v);
		return true;
	}
	target = patch;
	return true;
}

// items.json's "items" list addressed by id, as override files and tunable keys address it.
json *item_by_id(json &items_root, const std::string &id) {
	auto list = items_root.find("items");
	if (list == items_root.end() || !list->is_array()) {
		return nullptr;
	}
	for (json &e : *list) {
		auto f = e.find("id");
		if (f != e.end() && f->is_string() && f->get<std::string>() == id) {
			return &e;
		}
	}
	return nullptr;
}

bool override_items(json &items_root, const json &patch, const Reader &r) {
	if (!patch.is_object()) {
		return r.fail("expected an object");
	}
	for (auto it = patch.begin(); it != patch.end(); ++it) {
		if (it.key() != "items") {
			if (!override_numbers(items_root, json{{it.key(), it.value()}}, r)) {
				return false;
			}
			continue;
		}
		const Reader ri = r.at("items");
		if (!it->is_object()) {
			return ri.fail("expected the items by id");
		}
		for (auto e = it->begin(); e != it->end(); ++e) {
			json *item = item_by_id(items_root, e.key());
			if (item == nullptr) {
				return ri.at(e.key()).fail("no such item in poses/items.json");
			}
			if (!override_numbers(*item, e.value(), ri.at(e.key()))) {
				return false;
			}
		}
	}
	return true;
}

// Every number under `def`, keyed by its path, with the value at the same path in `cur` (#623's tunables).
void list_numbers(const json &def, const json &cur, const std::string &key, std::vector<RaidTunable> &out) {
	if (def.is_number()) {
		out.push_back(RaidTunable{key, cur.is_number() ? cur.get<double>() : def.get<double>(), def.get<double>()});
		return;
	}
	if (!def.is_object()) {
		return; // names and lists of names are not tunables
	}
	for (auto it = def.begin(); it != def.end(); ++it) {
		if (it.key() == "schema" || it.key() == "presets") {
			continue;
		}
		auto c = cur.is_object() ? cur.find(it.key()) : cur.end();
		list_numbers(it.value(), (cur.is_object() && c != cur.end()) ? *c : it.value(), key + "." + it.key(), out);
	}
}

void list_item_numbers(const json &def, const json &cur, std::vector<RaidTunable> &out) {
	json def_rest = def;
	def_rest.erase("items");
	json cur_rest = cur;
	cur_rest.erase("items");
	if (auto list = def.find("items"); list != def.end() && list->is_array()) {
		for (const json &e : *list) {
			auto id = e.find("id");
			if (id == e.end() || !id->is_string()) {
				continue;
			}
			json cur_item = cur;
			const json *c = item_by_id(cur_item, id->get<std::string>());
			list_numbers(e, c != nullptr ? *c : e, "items.items." + id->get<std::string>(), out);
		}
	}
	list_numbers(def_rest, cur_rest, "items", out);
}

bool int_in(const json &o, const char *key, int &out, int lo, int hi, const Reader &r) {
	if (!req_int(o, key, out, r)) {
		return false;
	}
	if (out < lo || out > hi) {
		return r.at(key).fail("must be in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	return true;
}

// A distance in metres: (0, hi], or [0, hi] when zero_ok.
bool metres(const json &o, const char *key, Real &out, Real hi, bool zero_ok, const Reader &r) {
	if (!req_real(o, key, out, r)) {
		return false;
	}
	if (!(out >= 0 && out <= hi) || (!zero_ok && out == 0)) {
		return r.at(key).fail(std::string(zero_ok ? "must be in [0, " : "must be in (0, ") +
				std::to_string(static_cast<int>(hi)) + "]");
	}
	return true;
}

constexpr int kMaxRaidTicks = 60 * 60 * 60 * 4; // four hours of ticks: a bound on every raid time, not a rule

bool parse_raid_rules(const json &root, RaidRulesDef &out, const Reader &r) {
	if (!check_keys(root, {"schema", "bag_slots", "worn_slots", "stash_slots", "container_slots", "loot_reach_m", "pile_merge_m", "timer_ticks", "seam", "run_through", "down", "weight", "bulk", "bots", "search", "objectives", "channel_interrupts", "regen", "presets", "notes"},
				r) ||
			!check_schema(root, r)) {
		return false;
	}
	// SPEC-0002 §4: how a second drink meets a running regen. One rule so far, refresh_max (regen.cpp: the fresh dose
	// replaces what is left unless that is larger); the key names it so a second one is a data change.
	if (const json *regen = member(root, "regen"); regen != nullptr) {
		const Reader rr = r.at("regen");
		std::string stack;
		if (!check_keys(*regen, {"stack", "notes"}, rr) || !opt_string(*regen, "stack", stack, rr)) {
			return false;
		}
		if (stack != "refresh_max") {
			return rr.at("stack").fail("expected refresh_max");
		}
	}
	RaidRulesDef rules;
	std::vector<std::string> worn;
	Real pile_merge_m = 0; // #602: checked here, read through the tunables (RaidRulesDef has no field for it)
	if (!int_in(root, "bag_slots", rules.bag_slots, 1, kMaxBagSlots, r) ||
			!int_in(root, "stash_slots", rules.stash_slots, 1, 10000, r) ||
			!int_in(root, "container_slots", rules.container_slots, 1, kMaxContainerSlots, r) ||
			!metres(root, "loot_reach_m", rules.loot_reach_m, 100, false, r) ||
			!metres(root, "pile_merge_m", pile_merge_m, 100, false, r) ||
			!int_in(root, "timer_ticks", rules.timer_ticks, 1, kMaxRaidTicks, r) ||
			!string_list(root, "worn_slots", worn, r)) {
		return false;
	}
	bool worn_ok = worn.size() == static_cast<size_t>(kWornSlots);
	for (int w = 0; worn_ok && w < kWornSlots; ++w) {
		worn_ok = worn[static_cast<size_t>(w)] == worn_slot_name(w);
	}
	if (!worn_ok) {
		return r.at("worn_slots").fail("must be the sim's worn slots, in order: weapon, head, body, hands, feet, utility_1 to utility_4");
	}
	const json *seam = member(root, "seam");
	if (seam == nullptr) {
		return r.fail("missing \"seam\"");
	}
	const Reader rs = r.at("seam");
	SeamDef &sd = rules.seam;
	if (!check_keys(*seam, {"channel_ticks", "charge_ticks", "open_ticks", "shut_ticks", "first_tear_tick", "reach_m", "extract_radius_m", "sound_m", "light_m", "notes"},
				rs) ||
			!int_in(*seam, "channel_ticks", sd.channel_ticks, 1, kMaxRaidTicks, rs) ||
			!opt_int(*seam, "charge_ticks", sd.charge_ticks, 0, rs) ||
			!int_in(*seam, "open_ticks", sd.open_ticks, 1, kMaxRaidTicks, rs) ||
			!int_in(*seam, "shut_ticks", sd.shut_ticks, 0, kMaxRaidTicks, rs) ||
			!int_in(*seam, "first_tear_tick", sd.first_tear_tick, 0, kMaxRaidTicks, rs) ||
			!metres(*seam, "reach_m", sd.reach_m, 100, false, rs) ||
			!metres(*seam, "extract_radius_m", sd.extract_radius_m, 100, false, rs) ||
			!metres(*seam, "sound_m", sd.sound_m, 10000, true, rs) ||
			!metres(*seam, "light_m", sd.light_m, 10000, true, rs)) {
		return false;
	}
	if (sd.charge_ticks > kMaxRaidTicks) {
		return rs.at("charge_ticks").fail("must be in [0, " + std::to_string(kMaxRaidTicks) + "]");
	}
	if (const json *presets = member(root, "presets"); presets != nullptr) {
		if (!presets->is_object()) {
			return r.at("presets").fail("expected an object of presets by name");
		}
		for (auto it = presets->begin(); it != presets->end(); ++it) {
			if (!it->is_object() || it->contains("presets") || it->contains("schema")) {
				return r.at("presets").at(it.key()).fail("expected a part of raid.json (no schema, no presets)");
			}
			rules.presets.push_back(it.key());
		}
	}
	out = std::move(rules);
	return true;
}

bool parse_item(const json &e, ItemDef &out, const Reader &r) {
	if (!check_keys(e, {"id", "name", "kind", "slot", "rarity", "stats", "value", "stack", "mass_g", "tier", "armor_class", "powers", "text", "class", "model", "market", "two_handed", "quiver", "mythic_passive", "gadget_kind", "gadget_duration_ticks", "gadget_radius_cm", "cooldown_ticks", "default_lives", "is_charter", "consume_on_revive", "notes"}, r)) {
		return false;
	}
	ItemDef it;
	std::string kind;
	std::string slot;
	std::string rarity;
	std::string mythic_name;
	std::string gadget_name;
	int parsed_lives = -1;
	if (!opt_string(e, "class", it.equipment_class, r) || !opt_string(e, "id", it.id, r) || !opt_string(e, "kind", kind, r) || !opt_string(e, "slot", slot, r) ||
			!opt_string(e, "rarity", rarity, r) || !int_in(e, "value", it.value, 0, 10000000, r) || !opt_int(e, "stack", it.stack, 1, r) || !int_in(e, "mass_g", it.mass_g, 0, 100000, r) ||
			!opt_bool(e, "two_handed", it.two_handed, false, r) || !opt_bool(e, "quiver", it.quiver, false, r) ||
			!opt_string(e, "mythic_passive", mythic_name, r) || !opt_string(e, "gadget_kind", gadget_name, r) ||
			!opt_int(e, "gadget_duration_ticks", it.gadget_duration_ticks, 0, r) ||
			!opt_int(e, "gadget_radius_cm", it.gadget_radius_cm, 0, r) ||
			!opt_int(e, "cooldown_ticks", it.cooldown_ticks, 0, r) ||
			!opt_int(e, "default_lives", parsed_lives, -1, r) ||
			!opt_bool(e, "is_charter", it.is_charter, false, r)) {
		return false;
	}
	if (it.id.empty() || it.id.find('.') != std::string::npos) {
		return r.at("id").fail("expected a name without dots");
	}
	if (rarity == "common") {
		it.rarity = RARITY_COMMON;
		it.default_rarity = phase1::RARITY_COMMON;
	} else if (rarity == "uncommon") {
		it.rarity = RARITY_UNCOMMON;
		it.default_rarity = phase1::RARITY_UNCOMMON;
	} else if (rarity == "magic") {
		it.rarity = RARITY_MAGIC;
		it.default_rarity = phase1::RARITY_MAGIC;
	} else if (rarity == "rare") {
		it.rarity = RARITY_RARE;
		it.default_rarity = phase1::RARITY_RARE;
	} else if (rarity == "mythic") {
		it.rarity = RARITY_MYTHIC;
		it.default_rarity = phase1::RARITY_MYTHIC;
	} else {
		return r.at("rarity").fail("expected common, uncommon, magic, rare or mythic");
	}
	if (!mythic_name.empty()) {
		it.mythic_passive_id = phase1::mythic_passive_from_name(mythic_name);
		if (it.mythic_passive_id == phase1::MYTHIC_NONE) {
			return r.at("mythic_passive").fail("expected spellblade, phantom_step or rift_executioner");
		}
	}
	if (!gadget_name.empty()) {
		if (gadget_name == "flare" || gadget_name == "vision_flare") {
			it.gadget_kind = GADGET_VISION_FLARE;
		} else if (gadget_name == "smoke" || gadget_name == "smoke_vial") {
			it.gadget_kind = GADGET_SMOKE_VIAL;
		} else if (gadget_name == "haste_stim" || gadget_name == "stim") {
			it.gadget_kind = GADGET_HASTE_STIM;
		} else if (gadget_name == "heal_potion" || gadget_name == "potion") {
			it.gadget_kind = GADGET_HEAL_POTION;
		} else {
			return r.at("gadget_kind").fail("expected flare, smoke, haste_stim or heal_potion");
		}
	}
	// The stat each kind carries (items.cpp names the kinds), and the worn slots it fits.
	it.kind = item_kind_from_name(kind);
	if (it.kind < 0) {
		return r.at("kind").fail("expected weapon, armour, potion, valuable, key or gadget");
	}
	const char *const kStats[ITEM_KIND_COUNT] = {"damage", "armor", "heal", nullptr, nullptr, nullptr};
	const char *stat = kStats[it.kind];
	const int named = worn_slot_from_name(slot);
	if (slot == "weapon" && it.kind == ITEM_WEAPON) {
		it.slot = WORN_WEAPON;
	} else if (it.kind == ITEM_ARMOUR && worn_takes_armour(named) && worn_group(named) == named) {
		it.slot = named;
	} else if ((slot == "utility" || slot == "utility_1") && (it.kind == ITEM_POTION || it.kind == ITEM_GADGET)) {
		it.slot = WORN_UTILITY;
	} else if (slot == "none" && (it.kind == ITEM_VALUABLE || it.kind == ITEM_KEY)) {
		it.slot = WORN_NONE;
	} else {
		return r.at("slot").fail("a weapon goes in weapon; armour in head, body, hands or feet; a potion or gadget in utility; a valuable or a key in none");
	}
	if (parsed_lives >= 0) {
		if (parsed_lives > phase1::kMaxDurabilityLives) {
			return r.at("default_lives").fail("default_lives out of range [0, 4]");
		}
		it.default_lives = parsed_lives;
	} else if (!it.is_charter && (it.kind == ITEM_WEAPON || it.kind == ITEM_ARMOUR)) {
		it.default_lives = (it.default_rarity >= phase1::RARITY_RARE) ? phase1::kMaxDurabilityLives : phase1::kMinDurabilityLives;
	}
	const json *stats = member(e, "stats");
	if (stats == nullptr) {
		return r.fail("missing \"stats\" ({} for a valuable, key or gadget)");
	}
	const Reader rs = r.at("stats");
	if (it.id == "healing_stone" || member(e, "consume_on_revive") != nullptr) {
		if (it.kind != ITEM_GADGET || it.gadget_kind != GADGET_NONE) {
			return r.fail("a revive item must be a passive utility gadget");
		}
		bool consumed = false;
		if (!req_bool(e, "consume_on_revive", consumed, r) ||
				!check_keys(*stats, {"revive_ticks_squadmate"}, rs) ||
				!int_in(*stats, "revive_ticks_squadmate", it.revive_ticks_squadmate, 1, kMaxRaidTicks, rs)) {
			return false;
		}
		if (!consumed) {
			return r.at("consume_on_revive").fail("must be true");
		}
	} else if (stat == nullptr) {
		if (!check_keys(*stats, {}, rs)) {
			return false;
		}
	} else if (!check_keys(*stats, {stat, it.kind == ITEM_POTION ? "heal_ticks" : stat, "max_hp_permille", "max_stamina", "stamina_regen_centi", "max_mana_permille", "mana_regen_permille"}, rs)) {
		return false;
	} else if (it.kind == ITEM_WEAPON) {
		if (!int_in(*stats, "damage", it.damage_permille, 1, 10000, rs)) {
			return false;
		}
	} else if (it.kind == ITEM_ARMOUR) {
		if (!int_in(*stats, "armor", it.armor, 0, 100000, rs)) { // #1335: hundredths of a point (gear_tiers.h)
			return false;
		}
	} else if (!int_in(*stats, "heal", it.heal, 1, kMaxRegenDose, rs)) {
		return false;
	} else if (member(*stats, "heal_ticks") != nullptr && !int_in(*stats, "heal_ticks", it.heal_ticks, 1, kMaxRegenTicks, rs)) {
		return false; // SPEC-0002: 1 (absent) instant
	}
	out = std::move(it);
	return true;
}

bool parse_table(const std::string &name, const json &o, const ItemsDef &items, LootTableDef &out, const Reader &r) {
	if (!check_keys(o, {"every_item", "rolls", "weights", "exclude", "draws", "notes"}, r)) {
		return false;
	}
	LootTableDef t;
	t.name = name;
	if (const json *draws = member(o, "draws"); draws != nullptr) { // #1854: one list a slot, nothing else
		std::string err = "draws takes no every_item, rolls, weights or exclude";
		if (o.contains("every_item") || o.contains("rolls") || o.contains("weights") || o.contains("exclude") ||
				!parse_loot_draws(draws->dump(), items, t, err)) {
			return r.at("draws").fail(err);
		}
		out = std::move(t);
		return true;
	}
	if (!opt_bool(o, "every_item", t.every_item, false, r)) {
		return false;
	}
	std::vector<std::string> exclude;
	if (member(o, "exclude") != nullptr && !string_list(o, "exclude", exclude, r)) {
		return false;
	}
	for (const std::string &id : exclude) {
		const int d = items.find(id);
		if (d < 0) {
			return r.at("exclude").fail("unknown item \"" + id + "\"");
		}
		t.exclude.push_back(d);
	}
	if (t.every_item) {
		if (o.contains("rolls") || o.contains("weights")) {
			return r.fail("every_item takes no rolls or weights");
		}
		out = std::move(t);
		return true;
	}
	if (!int_in(o, "rolls", t.rolls, 1, kMaxContainerSlots, r)) {
		return false;
	}
	const json *w = member(o, "weights");
	if (w == nullptr) {
		return r.fail("missing \"weights\"");
	}
	const Reader rw = r.at("weights");
	if (!check_keys(*w, {"common", "uncommon", "magic", "rare", "mythic"}, rw)) {
		return false;
	}
	auto opt_weight = [&](const char *k, int r_idx) {
		if (w->contains(k)) {
			return int_in(*w, k, t.weight[r_idx], 0, 1000000, rw);
		}
		t.weight[r_idx] = 0;
		return true;
	};
	if (!int_in(*w, "common", t.weight[RARITY_COMMON], 0, 1000000, rw) ||
			!opt_weight("uncommon", RARITY_UNCOMMON) ||
			!opt_weight("magic", RARITY_MAGIC) ||
			!int_in(*w, "rare", t.weight[RARITY_RARE], 0, 1000000, rw) ||
			!opt_weight("mythic", RARITY_MYTHIC)) {
		return false;
	}
	int64_t total = 0;
	for (int d = 0; d < static_cast<int>(items.items.size()); ++d) {
		total += t.eligible(items.items, d) ? t.weight[items.items[d].rarity] : 0;
	}
	if (total <= 0) {
		return r.fail("no item left to draw (every weight 0, or every item excluded)");
	}
	out = std::move(t);
	return true;
}

bool parse_items(const json &root, ItemsDef &out, const Reader &r) {
	if (!check_keys(root, {"schema", "items", "tables", "sell_rate_permille", "starting_gold", "trader_stock", "loadout_permille", "drops", "gear_tiers", "notes"},
				r) ||
			!check_schema(root, r)) {
		return false;
	}
	ItemsDef items;
	const json *list = member(root, "items");
	if (list == nullptr || !list->is_array() || list->empty() || list->size() > static_cast<size_t>(kMaxItemDefs)) {
		return r.at("items").fail("expected 1 to " + std::to_string(kMaxItemDefs) + " items");
	}
	for (size_t i = 0; i < list->size(); ++i) {
		ItemDef it;
		if (!parse_item((*list)[i], it, r.at("items[" + std::to_string(i) + "]"))) {
			return false;
		}
		if (items.find(it.id) >= 0) {
			return r.at("items[" + std::to_string(i) + "]").fail("duplicate id \"" + it.id + "\"");
		}
		items.items.push_back(std::move(it));
	}
	if (!int_in(root, "sell_rate_permille", items.sell_rate_permille, 0, 1000, r) ||
			!int_in(root, "starting_gold", items.starting_gold, 0, 1000000000, r)) {
		return false;
	}
	// The spawn loadout's damage_permille and armour_permille range (#651): checked here, read through the tunables
	// by World::spawn (ItemsDef has no field for it).
	if (const json *lp = member(root, "loadout_permille"); lp != nullptr) {
		const Reader rl = r.at("loadout_permille");
		int lo = 0;
		int hi = 0;
		if (!check_keys(*lp, {"min", "max", "notes"}, rl) ||
				!int_in(*lp, "min", lo, 0, detail::kMaxLoadoutPermille, rl) ||
				!int_in(*lp, "max", hi, 0, detail::kMaxLoadoutPermille, rl)) {
			return false;
		}
		if (lo > hi) {
			return rl.fail("min is more than max");
		}
	}
	std::vector<std::string> stock;
	if (!string_list(root, "trader_stock", stock, r)) {
		return false;
	}
	for (const std::string &id : stock) {
		const int d = items.find(id);
		if (d < 0) {
			return r.at("trader_stock").fail("unknown item \"" + id + "\"");
		}
		items.trader_stock.push_back(d);
	}
	const json *tables = member(root, "tables");
	if (tables == nullptr || !tables->is_object()) {
		return r.at("tables").fail("expected an object of loot tables by name");
	}
	for (auto it = tables->begin(); it != tables->end(); ++it) { // sorted by name
		LootTableDef t;
		if (!parse_table(it.key(), it.value(), items, t, r.at("tables").at(it.key()))) {
			return false;
		}
		items.tables.push_back(std::move(t));
	}
	out = std::move(items);
	return true;
}

bool parse_spot(const json &o, RaidSpotDef &out, const Reader &r) {
	if (!req_real(o, "x", out.x, r) || !req_real(o, "z", out.z, r) || !opt_real(o, "yaw_deg", out.yaw_deg, 0, r)) {
		return false;
	}
	if (!std::isfinite(out.x) || !std::isfinite(out.z) || !std::isfinite(out.yaw_deg)) {
		return r.fail("x, z and yaw_deg must be finite in simulation precision");
	}
	return true;
}

} // namespace

int ItemsDef::find(std::string_view id) const {
	for (size_t i = 0; i < items.size(); ++i) {
		if (items[i].id == id) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

int ItemsDef::find_table(std::string_view name) const {
	for (size_t i = 0; i < tables.size(); ++i) {
		if (tables[i].name == name) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

bool load_level_raid_json(RaidLevelDef &level, std::string_view text, std::string &arena_text, std::string &err) {
	arena_text.clear();
	json root;
	if (!parse_text(text, root, "arena", err)) {
		return false;
	}
	const json *raid = member(root, "raid");
	if (raid == nullptr) {
		level = RaidLevelDef{};
		return true;
	}
	const Reader r{&err, "arena.raid"};
	if (member(root, "exit") != nullptr) {
		return r.fail("a level with a \"raid\" block has no \"exit\": the raid's ways out are its seams (#601)");
	}
	if (!check_keys(*raid, {"preset", "seams", "chests", "objectives", "squad_starts", "notes"}, r)) {
		return false;
	}
	RaidLevelDef lvl;
	lvl.has_raid = true;
	if (const json *starts = member(*raid, "squad_starts")) {
		if (!starts->is_array() || starts->empty() || starts->size() > static_cast<size_t>(kMaxSquad)) {
			return r.at("squad_starts").fail("expected one entry per supported team");
		}
		for (const auto &team : *starts) {
			const Reader group = r.at("squad_starts[" + std::to_string(lvl.squad_starts.size()) + "]");
			if (!team.is_array() || team.empty() || team.size() > static_cast<size_t>(kMaxActors)) {
				return group.fail("expected a nonempty array of seats within the actor limit");
			}
			auto &seats = lvl.squad_starts.emplace_back();
			for (const auto &point : team) {
				const Reader seat = group.at(std::to_string(seats.size()));
				if (!check_keys(point, {"x", "z", "yaw_deg", "notes"}, seat) || !parse_spot(point, seats.emplace_back(), seat)) {
					return false;
				}
			}
		}
	}
	if (!opt_string(*raid, "preset", lvl.preset, r)) {
		return false;
	}
	if (lvl.preset.empty()) {
		lvl.preset = "normal";
	}
	const json *seams = member(*raid, "seams");
	if (seams == nullptr || !seams->is_array() || seams->size() != static_cast<size_t>(kSeams)) {
		return r.at("seams").fail("expected exactly " + std::to_string(kSeams) + " seams");
	}
	for (int i = 0; i < kSeams; ++i) {
		const Reader ri = r.at("seams[" + std::to_string(i) + "]");
		if (!check_keys((*seams)[i], {"x", "z", "yaw_deg", "notes"}, ri) || !parse_spot((*seams)[i], lvl.seams[i], ri)) {
			return false;
		}
	}
	if (const json *chests = member(*raid, "chests"); chests != nullptr) {
		if (!chests->is_array() || chests->size() > static_cast<size_t>(kMaxChests)) {
			return r.at("chests").fail("expected at most " + std::to_string(kMaxChests) + " chests");
		}
		for (size_t i = 0; i < chests->size(); ++i) {
			const Reader ri = r.at("chests[" + std::to_string(i) + "]");
			RaidChestDef c;
			if (!check_keys((*chests)[i], {"x", "z", "yaw_deg", "table", "notes"}, ri) ||
					!parse_spot((*chests)[i], c.spot, ri) || !opt_string((*chests)[i], "table", c.table, ri)) {
				return false;
			}
			if (c.table.empty()) {
				return ri.fail("missing \"table\" (a loot table in poses/items.json)");
			}
			lvl.chests.push_back(std::move(c));
		}
	}
	root.erase("raid");
	arena_text = root.dump();
	level = std::move(lvl);
	return true;
}

bool build_raid_data(RaidData &data, std::string &err) {
	RaidData next = data;
	next.items = ItemsDef{};
	next.rules = RaidRulesDef{};
	next.tunables.clear();
	next.tuned = false;
	json overrides = json::object();
	if (!next.overrides_text.empty()) {
		if (!parse_text(next.overrides_text, overrides, "raid overrides", err)) {
			return false;
		}
		if (!check_keys(overrides, {"raid", "items", "notes"}, Reader{&err, "raid overrides"})) {
			return false;
		}
	}
	for (const char *part : {"raid", "items"}) {
		const json *o = member(overrides, part);
		if (o != nullptr && (!o->is_object() || o->contains("schema") || o->contains("presets"))) {
			err = std::string("raid overrides.") + part + ": expected an object of numbers (no schema, no presets)";
			return false;
		}
	}
	std::vector<RaidTunable> tunables;
	// raid.json, then the level's preset (when the level has a raid), then the overrides.
	if (!next.raid_text.empty()) {
		json base;
		if (!parse_text(next.raid_text, base, "raid", err)) {
			return false;
		}
		const Reader r{&err, "raid"};
		RaidRulesDef check;
		if (!parse_raid_rules(base, check, r)) {
			return false;
		}
		for (const std::string &name : check.presets) { // every preset, not only the level's, gives valid rules
			json merged = base;
			merge_into(merged, base["presets"][name]);
			RaidRulesDef preset_rules;
			if (!parse_raid_rules(merged, preset_rules, r.at("presets").at(name))) {
				return false;
			}
		}
		if (next.level.has_raid) {
			const json *presets = member(base, "presets");
			const json *preset = presets != nullptr ? member(*presets, next.level.preset.c_str()) : nullptr;
			if (preset == nullptr) {
				err = "arena.raid.preset: no preset \"" + next.level.preset + "\" in poses/raid.json";
				return false;
			}
			const json patch = *preset;
			merge_into(base, patch);
		}
		json cur = base;
		const json *o = member(overrides, "raid");
		const Reader ro{&err, "raid overrides.raid"};
		if (o != nullptr && !override_numbers(cur, *o, ro)) {
			return false;
		}
		if (!parse_raid_rules(cur, next.rules, o != nullptr ? ro : r)) {
			return false;
		}
		list_numbers(base, cur, "raid", tunables);
	}
	if (!next.items_text.empty()) {
		json base;
		if (!parse_text(next.items_text, base, "items", err)) {
			return false;
		}
		const Reader r{&err, "items"};
		ItemsDef check;
		if (!parse_items(base, check, r)) {
			return false;
		}
		json cur = base;
		const json *o = member(overrides, "items");
		const Reader ro{&err, "raid overrides.items"};
		if (o != nullptr && !override_items(cur, *o, ro)) {
			return false;
		}
		if (!parse_items(cur, next.items, o != nullptr ? ro : r)) {
			return false;
		}
		list_item_numbers(base, cur, tunables);
	}
	next.ready = !next.raid_text.empty() && !next.items_text.empty();
	if (next.ready) {
		for (const LootTableDef &t : next.items.tables) {
			if (t.every_item && t.eligible_count(next.items.items) > next.rules.container_slots) {
				err = "items.tables." + t.name + ": every_item needs " + std::to_string(t.eligible_count(next.items.items)) + " slots, raid.json container_slots is " + std::to_string(next.rules.container_slots);
				return false;
			}
			if (!t.every_item && t.rolls > next.rules.container_slots) {
				err = "items.tables." + t.name + ": rolls is more than raid.json container_slots";
				return false;
			}
		}
		for (size_t i = 0; i < next.level.chests.size(); ++i) {
			RaidChestDef &c = next.level.chests[i];
			c.table_id = next.items.find_table(c.table);
			if (c.table_id < 0) {
				err = "arena.raid.chests[" + std::to_string(i) + "]: no loot table \"" + c.table + "\" in poses/items.json";
				return false;
			}
		}
	}
	for (const RaidTunable &t : tunables) {
		next.tuned = next.tuned || t.value != t.def;
	}
	next.tunables = std::move(tunables);
	if (!load_down_rules(next, err) || !load_channel_interrupts(next, err) || !check_item_stacks(next, err) || !load_weight_rules(next, err) || !load_bulk_rules(next, err) || !load_gear_tiers(next, err) || !load_run_through(next, err)) {
		return false; // #836: raid.json's down block (downed.cpp), in effect; #660 (seams.cpp); #1353 (stacks.cpp); #1333, #1334 (weight.cpp); #1335 (gear_tiers.cpp); #1796 (run_through.cpp)
	}
	if (next.ready) {
		for (const ItemDef &item : next.items.items) {
			if (item.revive_ticks_squadmate > 0 && item.revive_ticks_squadmate >= next.rules.down.revive_ticks) {
				err = "items." + item.id + ".stats.revive_ticks_squadmate must be shorter than down.revive_ticks";
				return false;
			}
		}
	}
	data = std::move(next);
	return true;
}

} // namespace combat
