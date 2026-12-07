// The passive module's data (skills_v2 step 7, passives.h; docs/research/skill-loadout.md 6.1, 6.2, 6.8):
// poses/skills/rules.json, every class's tree in poses/skills/ and poses/expedition/classes.json's kind -> tree, parsed
// into PassiveData and linked against the loaded moves and reactions; and spawn's refusals for a learned set. Loading
// only: nothing here runs in the tick (passives.cpp does).
#include "combat/world.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <cstdint>
#include <initializer_list>
#include <iterator>
#include <map>
#include <string>
#include <vector>

namespace combat {

namespace {

using nlohmann::json;

// The closed vocabulary (passives.h), in enum order: a name's index is its enum value.
constexpr const char *kNodeTypeNames[] = {"active", "upgrade", "passive", "ultimate"};
constexpr const char *kTriggerNames[PT_COUNT] = {
		"dodge", "evade", "block", "guard_break", "hit_landed", "hit_taken", "kill", "skill"};
constexpr const char *kEffectNames[PE_COUNT] = {"damage_bonus_permille", "damage_taken_permille", "cooldown_permille",
		"stamina_cost_permille", "mana_cost_permille", "guard_cost_permille", "move_speed_permille", "reach_permille",
		"reaction", "armour_frames", "cooldown_refund_permille", "cooldown_cut_ticks", "stamina_restore",
		"mana_restore", "heal_permille", "stack_add", "stack_clear", "regen_delay_ticks", "move_distance_mm",
		"guard_save", "apply_status"};
constexpr const char *kConditionNames[PC_COUNT] = {"self_hp_above_permille", "self_hp_below_permille",
		"self_mana_above_permille", "self_stamina_full", "target_hp_above_permille", "target_hp_below_permille",
		"target_in_reaction", "target_guarding", "from_behind", "self_guarding", "distance_above_mm",
		"distance_below_mm", "in_combat", "out_of_combat", "within_after", "stacks_at_least", "stacks_below"};
static_assert(sizeof(kNodeTypeNames) / sizeof(kNodeTypeNames[0]) == PN_ULTIMATE + 1, "one name per node type");

// Value ranges (docs/research/skill-loadout.md 6.2; the checker, tools/skills/check_trees.py, holds the same).
constexpr int64_t kQueryPermilleMax = 500;   // a query effect's permille, either sign
constexpr int64_t kStacksMax = 100;          // a counter's cap, a stack_add's add, a consume, a stacks condition
constexpr int64_t kCounterTicksMax = 36000;  // a counter's duration_ticks, a within_after's ticks
constexpr int64_t kDistanceMmMax = 100000;
constexpr int64_t kCutTicksMax = 600;
constexpr int kTreeCount = 2;
constexpr int kMaxRow = 5;
constexpr int kMaxCol = 4;

bool fail(std::string &err, const std::string &where, const std::string &what) {
	err = where + ": " + what;
	return false;
}

int name_index(const char *const *names, int count, const json &v) {
	if (!v.is_string()) {
		return -1;
	}
	const std::string &s = v.get_ref<const std::string &>();
	for (int i = 0; i < count; ++i) {
		if (s == names[i]) {
			return i;
		}
	}
	return -1;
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

bool integer_value(const json &v, const std::string &key, int64_t lo, int64_t hi, const std::string &where,
		int32_t &out, std::string &err) {
	if (!v.is_number_integer() || v.get<int64_t>() < lo || v.get<int64_t>() > hi) {
		return fail(err, where,
				"\"" + key + "\" must be an integer in [" + std::to_string(lo) + ", " + std::to_string(hi) + "]");
	}
	out = static_cast<int32_t>(v.get<int64_t>());
	return true;
}

// o[key], required, an integer in [lo, hi].
bool integer(const json &o, const char *key, int64_t lo, int64_t hi, const std::string &where, int32_t &out,
		std::string &err) {
	const auto f = o.find(key);
	if (f == o.end()) {
		return fail(err, where, "\"" + std::string(key) + "\" missing");
	}
	return integer_value(*f, key, lo, hi, where, out, err);
}

// o[key], required, a non-empty string.
bool string_key(const json &o, const char *key, const std::string &where, std::string &out, std::string &err) {
	const auto f = o.find(key);
	if (f == o.end() || !f->is_string() || f->get_ref<const std::string &>().empty()) {
		return fail(err, where, "\"" + std::string(key) + "\" must be a non-empty string");
	}
	out = f->get<std::string>();
	return true;
}

bool true_flag(const json &o, const char *key, const std::string &where, bool &out, std::string &err) {
	const auto f = o.find(key);
	if (f == o.end()) {
		return true;
	}
	if (!f->is_boolean() || !f->get<bool>()) {
		return fail(err, where, "\"" + std::string(key) + "\" must be true when present");
	}
	out = true;
	return true;
}

// ---------------------------------------------------------------------------
// One class file

// What a mod resolves against: the kind's moves and the tree's counters.
struct TreeContext {
	const GameData &data;
	int kind = -1;
	const PassiveTable &table;
};

int counter_index(const PassiveTable &t, const json &v) {
	for (size_t i = 0; v.is_string() && i < t.counters.size(); ++i) {
		if (t.counters[i].id == v.get_ref<const std::string &>()) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

bool reaction_bit(const TreeContext &c, const json &v, int32_t &mask) {
	const int r = v.is_string() ? c.data.find_reaction(v.get_ref<const std::string &>()) : -1;
	if (r < 0 || r >= 31) {
		return false;
	}
	mask |= int32_t(1) << r;
	return true;
}

// "moves": "parent" (an upgrade's mods only), "any", "skills", "attacks" or a list of move names.
bool parse_moves(const TreeContext &c, const json &v, int parent_move, PassiveModDef &m, const std::string &where,
		std::string &err) {
	if (v.is_string()) {
		const std::string &s = v.get_ref<const std::string &>();
		if (s == "any") {
			m.any_move = true;
		} else if (s == "skills") {
			m.moves = c.data.kinds[c.kind].cls.skills_mask;
		} else if (s == "attacks") {
			m.moves = c.table.attacks;
		} else if (s == "parent" && parent_move >= 0) {
			m.moves = move_bit(parent_move);
		} else if (s == "parent") {
			return fail(err, where, "\"moves\": \"parent\" is only for an upgrade's mods");
		} else {
			return fail(err, where, "\"moves\" must be \"parent\", \"any\", \"skills\", \"attacks\" or a list of moves");
		}
		return true;
	}
	if (!v.is_array() || v.empty()) {
		return fail(err, where, "\"moves\" must be \"parent\", \"any\", \"skills\", \"attacks\" or a list of moves");
	}
	for (const json &n : v) {
		const int mv = n.is_string() ? c.data.find_move(n.get_ref<const std::string &>()) : -1;
		if (mv < 0) {
			return fail(err, where, "\"moves\": unknown move " + n.dump());
		}
		m.moves |= move_bit(mv);
	}
	return true;
}

// "source": "melee", "projectile", "hazard" or a list of them.
bool parse_sources(const json &v, PassiveModDef &m, const std::string &where, std::string &err) {
	const json list = v.is_array() ? v : json::array({v});
	m.sources = 0;
	for (const json &s : list) {
		const std::string name = s.is_string() ? s.get<std::string>() : std::string();
		const int32_t bit = name == "melee" ? PSRC_MELEE
				: name == "projectile"      ? PSRC_PROJECTILE
				: name == "hazard"          ? (PSRC_HAZARD | PSRC_HAZARD_RING)
				: name == "hazard_ring"     ? PSRC_HAZARD_RING
											: 0;
		if (bit == 0) {
			return fail(err, where, "\"source\" must be \"melee\", \"projectile\", \"hazard\", \"hazard_ring\" or a list of them");
		}
		m.sources |= bit;
	}
	if (m.sources == 0) {
		return fail(err, where, "\"source\" must be \"melee\", \"projectile\", \"hazard\", \"hazard_ring\" or a list of them");
	}
	return true;
}

// A condition's value: its range by kind, or a reaction-bit mask, or none.
bool condition_value(const json &c, PassiveCondDef &out, const std::string &where, std::string &err) {
	const auto v = c.find("value");
	const bool none = out.kind == PC_SELF_STAMINA_FULL || out.kind == PC_TARGET_GUARDING ||
			out.kind == PC_SELF_GUARDING || out.kind == PC_IN_COMBAT || out.kind == PC_OUT_OF_COMBAT;
	if (none) {
		return v == c.end() || fail(err, where, "takes no \"value\"");
	}
	if (v == c.end()) {
		return fail(err, where, "\"value\" missing");
	}
	if (out.kind == PC_TARGET_IN_REACTION) {
		if (!v->is_array() || v->empty()) {
			return fail(err, where, "\"value\" must be a list of \"slide\", \"stagger\", \"air\" and \"down\"");
		}
		for (const json &n : *v) {
			const std::string s = n.is_string() ? n.get<std::string>() : std::string();
			const int32_t bit = s == "slide" ? kReactionBitSlide : s == "air" ? kReactionBitAir
					: s == "down"                                             ? kReactionBitDown
					: s == "stagger"                                          ? kReactionBitStagger
																			  : 0;
			if (bit == 0) {
				return fail(err, where, "\"value\" must be a list of \"slide\", \"stagger\", \"air\" and \"down\"");
			}
			out.value |= bit;
		}
		return true;
	}
	int64_t lo = 0;
	int64_t hi = 1000; // permille
	if (out.kind == PC_DISTANCE_ABOVE || out.kind == PC_DISTANCE_BELOW) {
		hi = kDistanceMmMax;
	} else if (out.kind == PC_FROM_BEHIND) {
		lo = 1;
		hi = 360;
	} else if (out.kind == PC_WITHIN_AFTER) {
		lo = 1;
		hi = kCounterTicksMax;
	} else if (out.kind == PC_STACKS_AT_LEAST || out.kind == PC_STACKS_BELOW) {
		lo = 1;
		hi = kStacksMax;
	}
	return integer_value(*v, "value", lo, hi, where, out.value, err);
}

// {"if": name, "value"?, "counter"? (stacks_*), "trigger"? (within_after)}.
bool parse_condition(const TreeContext &c, const json &o, PassiveCondDef &out, const std::string &where,
		std::string &err) {
	if (!only_keys(o, {"if", "value", "counter", "trigger"}, where, err)) {
		return false;
	}
	const auto name = o.find("if");
	out.kind = name == o.end() ? -1 : name_index(kConditionNames, PC_COUNT, *name);
	if (out.kind < 0) {
		return fail(err, where, "unknown condition " + (name == o.end() ? std::string("(no \"if\")") : name->dump()));
	}
	if (!condition_value(o, out, where, err)) {
		return false;
	}
	const bool stacks = out.kind == PC_STACKS_AT_LEAST || out.kind == PC_STACKS_BELOW;
	const auto counter = o.find("counter");
	if (stacks != (counter != o.end())) {
		return fail(err, where, stacks ? "\"counter\" missing" : "takes no \"counter\"");
	}
	if (stacks && (out.counter = counter_index(c.table, *counter)) < 0) {
		return fail(err, where, "unknown counter " + counter->dump());
	}
	const bool after = out.kind == PC_WITHIN_AFTER;
	const auto trigger = o.find("trigger");
	if (after != (trigger != o.end())) {
		return fail(err, where, after ? "\"trigger\" missing" : "takes no \"trigger\"");
	}
	if (after && (out.trigger = name_index(kTriggerNames, PT_COUNT, *trigger)) < 0) {
		return fail(err, where, "unknown trigger " + trigger->dump());
	}
	return true;
}

// The effect's "value": its range, a reaction name, or a list of reaction names; none for stack_add and stack_clear.
bool mod_value(const TreeContext &c, const json &o, PassiveModDef &m, const std::string &where, std::string &err) {
	const auto v = o.find("value");
	if (m.effect == PE_STACK_ADD || m.effect == PE_STACK_CLEAR) {
		return v == o.end() || fail(err, where, "takes no \"value\"");
	}
	if (v == o.end()) {
		return fail(err, where, "\"value\" missing");
	}
	if (m.effect == PE_REACTION) {
		m.value = v->is_string() ? c.data.find_reaction(v->get_ref<const std::string &>()) : -1;
		return m.value >= 0 || fail(err, where, "\"value\" must be a reaction name (reactions.json)");
	}
	if (m.effect == PE_ARMOUR_FRAMES) {
		if (!v->is_array() || v->empty()) {
			return fail(err, where, "\"value\" must be a list of reaction names (reactions.json)");
		}
		for (const json &r : *v) {
			if (!reaction_bit(c, r, m.value)) {
				return fail(err, where, "\"value\": unknown reaction " + r.dump());
			}
		}
		return true;
	}
	if (m.effect == PE_REGEN_DELAY) {
		return integer_value(*v, "value", -kCutTicksMax, 0, where, m.value, err);
	}
	if (m.effect == PE_MOVE_DISTANCE) {
		return integer_value(*v, "value", 1, kDistanceMmMax, where, m.value, err);
	}
	if (m.effect == PE_APPLY_STATUS || m.effect == PE_GUARD_SAVE) {
		return integer_value(*v, "value", 1, m.effect == PE_APPLY_STATUS ? kQueryPermilleMax : 1000, where, m.value, err);
	}
	if (!passive_effect_triggered(m.effect)) {
		return integer_value(*v, "value", -kQueryPermilleMax, kQueryPermilleMax, where, m.value, err);
	}
	const int64_t hi = m.effect == PE_COOLDOWN_CUT ? kCutTicksMax : 1000;
	return integer_value(*v, "value", 1, hi, where, m.value, err);
}

// "scope" (refunds, cuts, the guard cost), "frames" (armour_frames) and "add" (stack_add): required where the effect
// takes one, refused elsewhere.
bool mod_effect_keys(const json &o, PassiveModDef &m, const std::string &where, std::string &err) {
	const bool slots = m.effect == PE_COOLDOWN_REFUND || m.effect == PE_COOLDOWN_CUT;
	const bool guard = m.effect == PE_GUARD_COST;
	const auto scope = o.find("scope");
	if ((slots || guard) != (scope != o.end())) {
		return fail(err, where, slots || guard ? "\"scope\" missing" : "takes no \"scope\"");
	}
	if (scope != o.end()) {
		const std::string s = scope->is_string() ? scope->get<std::string>() : std::string();
		m.scope = slots ? (s == "own" ? PS_OWN : s == "others" ? PS_OTHERS
										  : s == "bar"         ? PS_BAR
															   : PS_NONE)
						: (s == "self" ? PS_SELF : s == "target" ? PS_TARGET
																 : PS_NONE);
		if (m.scope == PS_NONE) {
			return fail(err, where, slots ? "\"scope\" must be \"own\", \"others\" or \"bar\"" : "\"scope\" must be \"self\" or \"target\"");
		}
	}
	const bool armour = m.effect == PE_ARMOUR_FRAMES;
	const auto frames = o.find("frames");
	if (armour != (frames != o.end())) {
		return fail(err, where, armour ? "\"frames\" missing" : "takes no \"frames\"");
	}
	if (armour) {
		const std::string s = frames->is_string() ? frames->get<std::string>() : std::string();
		m.frames = s == "startup" ? kArmourStartup : s == "active" ? kArmourActive
				: s == "startup_active"                            ? (kArmourStartup | kArmourActive)
																   : 0;
		if (m.frames == 0) {
			return fail(err, where, "\"frames\" must be \"startup\", \"active\" or \"startup_active\"");
		}
	}
	const bool adds = m.effect == PE_STACK_ADD;
	const auto add = o.find("add");
	if (adds != (add != o.end())) {
		return fail(err, where, adds ? "\"add\" missing" : "takes no \"add\"");
	}
	return !adds || integer_value(*add, "add", 1, kStacksMax, where, m.add, err);
}

// "on", "counter", "per_stack", "consume" and "once_per_use": which effects take them and what each needs.
bool mod_trigger_keys(const TreeContext &c, const json &o, PassiveModDef &m, const std::string &where,
		std::string &err) {
	const bool triggered = passive_effect_triggered(m.effect);
	const auto on = o.find("on");
	if (triggered != (on != o.end())) {
		return fail(err, where, triggered ? "\"on\" missing (a triggered effect)" : "takes no \"on\" (a query effect)");
	}
	if (triggered && (m.on = name_index(kTriggerNames, PT_COUNT, *on)) < 0) {
		return fail(err, where, "unknown trigger " + on->dump());
	}
	if (const auto counter = o.find("counter"); counter != o.end() && (m.counter = counter_index(c.table, *counter)) < 0) {
		return fail(err, where, "unknown counter " + counter->dump());
	}
	if (!true_flag(o, "per_stack", where, m.per_stack, err) || !true_flag(o, "once_per_use", where, m.once_per_use, err)) {
		return false;
	}
	if (const auto consume = o.find("consume");
			consume != o.end() && !integer_value(*consume, "consume", 1, kStacksMax, where, m.consume, err)) {
		return false;
	}
	if ((m.effect == PE_STACK_ADD || m.effect == PE_STACK_CLEAR || m.per_stack || m.consume > 0) && m.counter < 0) {
		return fail(err, where, "\"counter\" missing");
	}
	if (triggered && (m.per_stack || m.consume > 0)) {
		return fail(err, where, "\"per_stack\" and \"consume\" are for query effects only");
	}
	if (m.consume > 0 && m.effect != PE_DAMAGE_BONUS) {
		return fail(err, where, "\"consume\" is for damage_bonus_permille only (the one hook that takes stacks)");
	}
	if (!true_flag(o, "once_per_target", where, m.once_per_target, err)) {
		return false;
	}
	if (m.once_per_target && m.on != PT_HIT_LANDED) {
		return fail(err, where, "once_per_target is for hit_landed only");
	}
	if (!triggered && m.once_per_use) {
		return fail(err, where, "\"once_per_use\" is for triggered effects only");
	}
	return true;
}

bool timed_keys(const json &o, PassiveModDef &m, const std::string &where, std::string &err) {
	const bool status = m.effect == PE_APPLY_STATUS;
	const bool timed = status || m.effect == PE_GUARD_SAVE;
	if (timed != o.contains("duration_ticks") || status != o.contains("status")) {
		return fail(err, where, "duration_ticks is required for guard_save or apply_status, status only for apply_status");
	}
	if (timed && !integer(o, "duration_ticks", 1, kCounterTicksMax, where, m.duration_ticks, err)) {
		return false;
	}
	if (!status) {
		return true;
	}
	if (o["status"] == "slow" && m.on == PT_HIT_LANDED) {
		m.status_type = static_cast<int32_t>(StatusType::Slow);
		return true;
	}
	if (o["status"] == "fortify" && m.on == PT_BLOCK) {
		m.status_type = static_cast<int32_t>(StatusType::Fortify);
		return true;
	}
	return fail(err, where, "apply_status supports slow on hit_landed or fortify on block");
}

bool parse_mod(const TreeContext &c, const json &o, int parent_move, PassiveModDef &m, const std::string &where,
		std::string &err) {
	if (!only_keys(o, {"effect", "value", "on", "when", "moves", "source", "per_stack", "consume", "once_per_use", "once_per_target", "counter", "scope", "frames", "add", "notes", "duration_ticks", "status"},
				where, err)) {
		return false;
	}
	const auto effect = o.find("effect");
	m.effect = effect == o.end() ? -1 : name_index(kEffectNames, PE_COUNT, *effect);
	if (m.effect < 0) {
		return fail(err, where, "unknown effect " + (effect == o.end() ? std::string("(no \"effect\")") : effect->dump()));
	}
	const auto moves = o.find("moves");
	if (moves == o.end()) {
		return fail(err, where, "\"moves\" missing");
	}
	if (!mod_value(c, o, m, where, err) || !mod_effect_keys(o, m, where, err) || !mod_trigger_keys(c, o, m, where, err) ||
			!parse_moves(c, *moves, parent_move, m, where, err) || !timed_keys(o, m, where, err)) {
		return false;
	}
	if (const auto source = o.find("source"); source != o.end() && !parse_sources(*source, m, where, err)) {
		return false;
	}
	const auto when = o.find("when");
	if (when == o.end()) {
		return true;
	}
	if (!when->is_array()) {
		return fail(err, where, "\"when\" must be a list of conditions");
	}
	m.when.resize(when->size());
	for (size_t i = 0; i < when->size(); ++i) {
		const std::string at = where + ": when[" + std::to_string(i) + "]";
		if (!parse_condition(c, (*when)[i], m.when[i], at, err)) {
			return false;
		}
		const int k = m.when[i].kind;
		const bool target = k == PC_TARGET_HP_ABOVE || k == PC_TARGET_HP_BELOW || k == PC_TARGET_IN_REACTION ||
				k == PC_TARGET_GUARDING || k == PC_FROM_BEHIND;
		if (target && m.on >= 0) {
			return fail(err, at, "\"" + std::string(kConditionNames[k]) + "\" is for query effects only (a trigger has no target)");
		}
	}
	return true;
}

// A node's own fields (pass 1): id, tree, type, cell and an active's move; an upgrade's parent id goes to parent_id.
bool parse_node_fields(const TreeContext &c, const json &o, const std::string (&trees)[kTreeCount],
		PassiveNodeDef &n, std::string &parent_id, const std::string &file, std::string &err) {
	const std::string at = file + ": node " + (o.is_object() && o.contains("id") ? o["id"].dump() : std::string("?"));
	if (!only_keys(o, {"id", "name", "tree", "type", "role", "move", "parent", "row", "col", "icon", "cd_proposed", "text", "note", "kind", "mods"},
				at, err) ||
			!string_key(o, "id", at, n.id, err)) {
		return false;
	}
	const auto tree = o.find("tree");
	n.tree = -1;
	for (int t = 0; t < kTreeCount && tree != o.end() && tree->is_string(); ++t) {
		n.tree = tree->get_ref<const std::string &>() == trees[t] ? t : n.tree;
	}
	const auto type = o.find("type");
	n.type = type == o.end() ? -1 : name_index(kNodeTypeNames, PN_ULTIMATE + 1, *type);
	if (n.tree < 0) {
		return fail(err, at, "\"tree\" must be one of the file's two trees");
	}
	if (n.type < 0) {
		return fail(err, at, "\"type\" must be \"active\", \"upgrade\", \"passive\" or \"ultimate\"");
	}
	if (!integer(o, "row", 0, kMaxRow, at, n.row, err) || !integer(o, "col", 0, kMaxCol, at, n.col, err)) {
		return false;
	}
	const bool active = n.type == PN_ACTIVE;
	const bool upgrade = n.type == PN_UPGRADE;
	if (active != o.contains("move")) {
		return fail(err, at, active ? "an active needs \"move\"" : "only an active has \"move\"");
	}
	if (upgrade != o.contains("parent")) {
		return fail(err, at, upgrade ? "an upgrade needs \"parent\"" : "only an upgrade has \"parent\"");
	}
	if (active && o.contains("mods")) {
		return fail(err, at, "an active has no \"mods\"");
	}
	if (upgrade && !string_key(o, "parent", at, parent_id, err)) {
		return false;
	}
	if (active) {
		const json &mv = o["move"];
		n.move = mv.is_string() ? c.data.find_move(mv.get_ref<const std::string &>()) : -1;
		if (n.move < 0) {
			return fail(err, at, "\"move\": unknown move " + mv.dump());
		}
		if ((c.data.kinds[c.kind].cls.skills_mask & move_bit(n.move)) == 0) {
			return fail(err, at, "\"move\": " + mv.dump() + " is not a skill of kind \"" + c.data.kinds[c.kind].name + "\" (actors.json class.skills)");
		}
	}
	return true;
}

// Pass 2: an upgrade's parent (an active of its own tree), then every node's mods.
bool link_nodes(const TreeContext &c, const json &nodes, const std::vector<std::string> &parents, PassiveTable &t,
		const std::string &file, std::string &err) {
	for (size_t i = 0; i < t.nodes.size(); ++i) {
		PassiveNodeDef &n = t.nodes[i];
		const std::string at = file + ": node \"" + n.id + "\"";
		if (n.type == PN_UPGRADE) {
			const auto p = std::find_if(t.nodes.begin(), t.nodes.end(), [&](const PassiveNodeDef &o) { return o.id == parents[i]; });
			if (p == t.nodes.end() || p->type != PN_ACTIVE || p->tree != n.tree) {
				return fail(err, at, "\"parent\": \"" + parents[i] + "\" must be an active of the same tree");
			}
			n.parent = static_cast<int32_t>(p - t.nodes.begin());
		}
		const auto mods = nodes[i].find("mods");
		if (mods == nodes[i].end()) {
			continue;
		}
		if (!mods->is_array()) {
			return fail(err, at, "\"mods\" must be a list");
		}
		const int parent_move = n.parent >= 0 ? t.nodes[static_cast<size_t>(n.parent)].move : -1;
		n.mods.resize(mods->size());
		for (size_t m = 0; m < mods->size(); ++m) {
			if (!parse_mod(c, (*mods)[m], parent_move, n.mods[m], at + ": mod " + std::to_string(m), err)) {
				return false;
			}
		}
	}
	return true;
}

// root.base_moves: each a loaded move; the attacks among them are "moves": "attacks".
bool parse_root(const GameData &data, const json &root, PassiveTable &t, const std::string &file, std::string &err) {
	const auto base = root.is_object() ? root.find("base_moves") : root.end();
	if (!root.is_object() || base == root.end() || !base->is_array()) {
		return fail(err, file, "\"root\" must be an object with \"base_moves\", a list of moves");
	}
	for (const json &n : *base) {
		const int m = n.is_string() ? data.find_move(n.get_ref<const std::string &>()) : -1;
		if (m < 0) {
			return fail(err, file, "root.base_moves: unknown move " + n.dump());
		}
		if (data.moves[static_cast<size_t>(m)].kind == MoveKind::Attack) {
			t.attacks |= move_bit(m);
		}
	}
	return true;
}

bool parse_counters(const json &root, PassiveTable &t, const std::string &file, std::string &err) {
	const auto list = root.find("counters");
	if (list == root.end()) {
		return true;
	}
	if (!list->is_array() || list->size() > static_cast<size_t>(kMaxPassiveCounters)) {
		return fail(err, file, "\"counters\" must be a list of at most " + std::to_string(kMaxPassiveCounters));
	}
	for (size_t i = 0; i < list->size(); ++i) {
		const json &o = (*list)[i];
		const std::string at = file + ": counters[" + std::to_string(i) + "]";
		PassiveCounterDef c;
		if (!only_keys(o, {"id", "cap", "duration_ticks"}, at, err) || !string_key(o, "id", at, c.id, err) ||
				!integer(o, "cap", 1, kStacksMax, at, c.cap, err) ||
				!integer(o, "duration_ticks", 0, kCounterTicksMax, at, c.duration_ticks, err)) {
			return false;
		}
		if (std::any_of(t.counters.begin(), t.counters.end(), [&](const PassiveCounterDef &o2) { return o2.id == c.id; })) {
			return fail(err, at, "counter \"" + c.id + "\" is listed twice");
		}
		t.counters.push_back(std::move(c));
	}
	return true;
}

bool parse_trees(const json &root, std::string (&trees)[kTreeCount], const std::string &file, std::string &err) {
	const auto list = root.find("trees");
	if (list == root.end() || !list->is_array() || list->size() != static_cast<size_t>(kTreeCount)) {
		return fail(err, file, "\"trees\" must list exactly two trees");
	}
	for (int t = 0; t < kTreeCount; ++t) {
		const json &o = (*list)[static_cast<size_t>(t)];
		const std::string at = file + ": trees[" + std::to_string(t) + "]";
		if (!o.is_object()) {
			return fail(err, at, "expected an object");
		}
		if (!string_key(o, "id", at, trees[t], err)) {
			return false;
		}
	}
	if (trees[0] == trees[1]) {
		return fail(err, file, "the two trees share the id \"" + trees[0] + "\"");
	}
	return true;
}

// ---------------------------------------------------------------------------
// classes.json

// classes[]: each class's kind (an actors.json kind) and tree ("skills/<file>", a file of `trees`); every other key
// of a class is the game's.
bool parse_classes(const GameData &data, std::string_view text, const std::map<std::string, std::string> &trees,
		PassiveData &next, std::string &err) {
	const std::string file = "expedition/classes.json";
	const json root = json::parse(text.begin(), text.end(), nullptr, false, false);
	const auto classes = root.is_object() ? root.find("classes") : root.end();
	if (!root.is_object() || classes == root.end() || !classes->is_array()) {
		return fail(err, file, "expected an object with \"classes\", a list");
	}
	next.kind_table.assign(data.kinds.size(), -1);
	for (size_t i = 0; i < classes->size(); ++i) {
		const json &c = (*classes)[i];
		const std::string at = file + ": classes[" + std::to_string(i) + "]";
		std::string kind_name;
		std::string tree;
		if (!c.is_object()) {
			return fail(err, at, "expected an object");
		}
		if (!string_key(c, "kind", at, kind_name, err) || !string_key(c, "tree", at, tree, err)) {
			return false;
		}
		const int kind = data.find_kind(kind_name);
		if (kind < 0) {
			return fail(err, at, "kind \"" + kind_name + "\" is not in actors.json");
		}
		if (next.kind_table[static_cast<size_t>(kind)] >= 0) {
			return fail(err, at, "kind \"" + kind_name + "\" already has a class");
		}
		const std::string prefix = "skills/";
		const std::string name = tree.rfind(prefix, 0) == 0 ? tree.substr(prefix.size()) : std::string();
		const auto found = name.find('/') == std::string::npos ? trees.find(name) : trees.end();
		if (name.empty() || found == trees.end()) {
			return fail(err, at, "tree \"" + tree + "\" is not a file in poses/skills/");
		}
		PassiveTable table;
		if (!parse_passive_tree(tree, found->second, data, kind, next, table, err)) {
			return false;
		}
		next.kind_table[static_cast<size_t>(kind)] = static_cast<int32_t>(next.tables.size());
		next.tables.push_back(std::move(table));
	}
	return true;
}

} // namespace

bool parse_passive_rules(std::string_view text, PassiveData &out, std::string &err) {
	const std::string file = "skills/rules.json";
	const json root = json::parse(text.begin(), text.end(), nullptr, false, false);
	if (root.is_discarded() || !root.is_object()) {
		return fail(err, file, "invalid JSON object");
	}
	if (!only_keys(root, {"schema", "notes", "node_points", "row_gate", "ultimate_gate_points", "skills_epoch", "caps", "phrases"},
				file, err)) {
		return false;
	}
	int32_t schema = 0;
	int32_t epoch = 0; // the saves' (skill_tree.gd, saves_skills.cpp); the sim only checks it
	int32_t node_points = 0;
	int32_t gate_points = 0;
	if (!integer(root, "schema", kSkillRulesSchema, kSkillRulesSchema, file, schema, err) || !integer(root, "node_points", 1, 10, file, node_points, err) ||
			!integer(root, "ultimate_gate_points", 0, 100, file, gate_points, err) ||
			!integer(root, "skills_epoch", 0, INT32_MAX, file, epoch, err)) {
		return false;
	}
	const auto gate = root.find("row_gate");
	if (gate == root.end() || *gate != kSkillRowGate) {
		return fail(err, file, std::string("\"row_gate\" must be \"") + kSkillRowGate + "\"");
	}
	const auto caps = root.find("caps");
	const std::string at = file + ": caps";
	PassiveCaps c;
	if (caps == root.end()) {
		return fail(err, file, "\"caps\" missing");
	}
	if (!caps->is_object()) {
		return fail(err, at, "expected an object");
	}
	for (auto it = caps->begin(); it != caps->end(); ++it) {
		if (std::none_of(std::begin(kPassiveCapKeys), std::end(kPassiveCapKeys),
					[&](const PassiveCapKey &k) { return it.key() == k.name; })) {
			return fail(err, at, "unknown key \"" + it.key() + "\"");
		}
	}
	for (const PassiveCapKey &key : kPassiveCapKeys) {
		if (!integer(*caps, key.name, 0, kCapPermilleMax, at, c.*key.field, err)) {
			return false;
		}
	}
	// The tooltips' phrases (the game's and the checker's): the sim only checks they are strings.
	if (const auto phrases = root.find("phrases"); phrases != root.end()) {
		if (!phrases->is_object()) {
			return fail(err, file, "\"phrases\" must be an object of strings");
		}
		for (auto it = phrases->begin(); it != phrases->end(); ++it) {
			if (!it->is_string()) {
				return fail(err, file, "phrases.\"" + it.key() + "\" must be a string");
			}
		}
	}
	out.node_points = node_points;
	out.ultimate_gate_points = gate_points;
	out.caps = c;
	out.loaded = true; // the rules are in: trees may load against them
	return true;
}

bool parse_passive_tree(std::string_view file, std::string_view text, const GameData &data, int kind,
		const PassiveData &rules, PassiveTable &out, std::string &err) {
	const std::string f(file);
	if (!rules.loaded) {
		return fail(err, f, "skills/rules.json is not loaded");
	}
	if (kind < 0 || kind >= static_cast<int>(data.kinds.size())) {
		return fail(err, f, "no such actor kind");
	}
	const json root = json::parse(text.begin(), text.end(), nullptr, false, false);
	if (root.is_discarded() || !root.is_object()) {
		return fail(err, f, "invalid JSON object");
	}
	if (!only_keys(root, {"schema", "notes", "id", "name", "weapon", "crest", "summary", "source", "root", "trees", "nodes", "parked", "builds", "marrow_refunds", "counters"},
				f, err)) {
		return false;
	}
	PassiveTable t;
	t.file = f;
	t.kind = kind;
	int32_t schema = 0;
	std::string trees[kTreeCount];
	const auto root_obj = root.find("root");
	if (!integer(root, "schema", 2, 2, f, schema, err) || !parse_trees(root, trees, f, err) ||
			!parse_root(data, root_obj == root.end() ? json() : *root_obj, t, f, err) || !parse_counters(root, t, f, err)) {
		return false;
	}
	const auto nodes = root.find("nodes");
	if (nodes == root.end() || !nodes->is_array() || nodes->size() > static_cast<size_t>(kMaxPassiveNodes)) {
		return fail(err, f, "\"nodes\" must be a list of at most " + std::to_string(kMaxPassiveNodes));
	}
	const TreeContext c{data, kind, t};
	std::vector<std::string> parents(nodes->size());
	t.nodes.resize(nodes->size());
	for (size_t i = 0; i < nodes->size(); ++i) {
		if (!parse_node_fields(c, (*nodes)[i], trees, t.nodes[i], parents[i], f, err)) {
			return false;
		}
		for (size_t j = 0; j < i; ++j) {
			if (t.nodes[j].id == t.nodes[i].id) {
				return fail(err, f + ": node \"" + t.nodes[i].id + "\"", "the id is used twice");
			}
		}
	}
	if (!link_nodes(c, *nodes, parents, t, f, err)) {
		return false;
	}
	out = std::move(t);
	return true;
}

// ---------------------------------------------------------------------------
// World

bool World::load_passives(std::string_view classes_json, std::string_view rules_json,
		const std::map<std::string, std::string> &trees, std::string &err) {
	PassiveData next;
	if (!ensure_linked(err) || !parse_passive_rules(rules_json, next, err) || !parse_classes(data_, classes_json, trees, next, err)) {
		last_error_ = err;
		return false;
	}
	passive_data_ = std::move(next);
	return true;
}

bool World::load_passive_tree(std::string_view kind, std::string_view file, std::string_view text, std::string &err) {
	if (!passive_data_.loaded) {
		err = "no poses/skills/rules.json loaded (the passive module's rules)";
		last_error_ = err;
		return false;
	}
	if (!ensure_linked(err)) {
		return false;
	}
	const int k = data_.find_kind(kind);
	PassiveTable table;
	if (k < 0) {
		err = "unknown kind \"" + std::string(kind) + "\"";
		last_error_ = err;
		return false;
	}
	// Only before the first tick and before any actor of the kind spawned: a live actor's learned bits index the
	// table it spawned with, so swapping it under them would re-read every node (and a replay would diverge).
	const int at_before = passive_data_.table_of(k);
	bool in_use = state_.tick > 0;
	for (int i = 0; i < state_.actor_count && !in_use; ++i) {
		const ActorState &a = state_.actors[i];
		in_use = a.active != 0 && (a.kind == k || (at_before >= 0 && passive_data_.table_of(a.kind) == at_before));
	}
	if (in_use) {
		err = "load_passive_tree: the world has stepped or an actor already uses the " + std::string(kind) +
				" table; load a test tree before tick 0 and before spawning";
		last_error_ = err;
		return false;
	}
	if (!parse_passive_tree(file, text, data_, k, passive_data_, table, err)) {
		last_error_ = err;
		return false;
	}
	const int at = passive_data_.table_of(k);
	if (at >= 0) {
		passive_data_.tables[static_cast<size_t>(at)] = std::move(table);
		return true;
	}
	if (passive_data_.kind_table.size() < data_.kinds.size()) {
		passive_data_.kind_table.resize(data_.kinds.size(), -1);
	}
	passive_data_.kind_table[static_cast<size_t>(k)] = static_cast<int32_t>(passive_data_.tables.size());
	passive_data_.tables.push_back(std::move(table));
	return true;
}

int World::passive_node(int kind, std::string_view id) const {
	const int t = passive_data_.table_of(kind);
	if (t < 0) {
		return -1;
	}
	const std::vector<PassiveNodeDef> &nodes = passive_data_.tables[static_cast<size_t>(t)].nodes;
	for (size_t i = 0; i < nodes.size(); ++i) {
		if (nodes[i].id == id) {
			return static_cast<int>(i);
		}
	}
	return -1;
}

// The learned set's gates (docs/research/skill-loadout.md 4, 6.8), the server's and the offline copy's in the same
// order: the parent, the row gate, the ultimate gate (no build damage budget: dropped 2026-11-29, docs/decisions.md).
bool World::check_passives(int kind, const Loadout &loadout, std::string &err) const {
	if (!loadout.has_passives) {
		return true;
	}
	const int ti = passive_data_.table_of(kind);
	const bool known = kind >= 0 && kind < static_cast<int>(data_.kinds.size());
	if (ti < 0) {
		err = "spawn: passives on kind \"" + (known ? data_.kinds[kind].name : std::to_string(kind)) +
				"\", which has no skill tree (skills_v2 step 7)";
		return false;
	}
	const PassiveTable &t = passive_data_.tables[static_cast<size_t>(ti)];
	if (loadout.passive_count < 0 || loadout.passive_count > kMaxPassiveNodes) {
		err = "spawn: passive_count " + std::to_string(loadout.passive_count) + " is outside [0, " +
				std::to_string(kMaxPassiveNodes) + "]";
		return false;
	}
	bool learned[kMaxPassiveNodes] = {};
	for (int i = 0; i < loadout.passive_count; ++i) {
		const int n = loadout.passives[i];
		if (n < 0 || n >= static_cast<int>(t.nodes.size())) {
			err = "spawn: passives[" + std::to_string(i) + "] = " + std::to_string(n) + " is not a node of " + t.file;
			return false;
		}
		if (learned[n]) {
			err = "spawn: node \"" + t.nodes[static_cast<size_t>(n)].id + "\" is learned twice";
			return false;
		}
		learned[n] = true;
	}
	int32_t tree_points[kTreeCount] = {};
	bool row_held[kTreeCount][kMaxRow + 1] = {};
	for (size_t n = 0; n < t.nodes.size(); ++n) {
		const PassiveNodeDef &d = t.nodes[n];
		if (learned[n]) {
			tree_points[d.tree] += d.type == PN_ULTIMATE ? 0 : passive_data_.node_points;
			row_held[d.tree][d.row] = true;
		}
	}
	for (size_t n = 0; n < t.nodes.size(); ++n) {
		const PassiveNodeDef &d = t.nodes[n];
		if (!learned[n]) {
			continue;
		}
		if (d.type == PN_UPGRADE && !learned[d.parent]) {
			err = "spawn: node \"" + d.id + "\" needs its parent \"" + t.nodes[static_cast<size_t>(d.parent)].id + "\"";
			return false;
		}
		if (d.row > 0 && !row_held[d.tree][d.row - 1]) {
			err = "spawn: node \"" + d.id + "\" needs a learned node in row " + std::to_string(d.row - 1) + " of its tree";
			return false;
		}
		if (d.type == PN_ULTIMATE && tree_points[d.tree] < passive_data_.ultimate_gate_points) {
			err = "spawn: ultimate \"" + d.id + "\" needs " + std::to_string(passive_data_.ultimate_gate_points) +
					" points in its tree (" + std::to_string(tree_points[d.tree]) + " now)";
			return false;
		}
	}
	return true;
}

} // namespace combat
