#include "net/skills.h"

#include "combat/balance.h"
#include "combat/passives.h"
#include "combat/replay.h"
#include "combat/skill_bar.h"

#include <algorithm>
#include <iterator>
#include <limits>
#include <nlohmann/json.hpp>
#include <set>
#include <string>

namespace net {

namespace {

using nlohmann::json;

constexpr int64_t kTreeSchema = 2;
using combat::kCapPermilleMax;
using combat::kPassiveCapKeys;
using combat::kSkillRowGate;
using combat::kSkillRulesSchema;

// poses_dir/rel with poses/balance.json's numbers in it (#2078).
bool read_doc(const std::string &poses_dir, const std::string &rel, json &out, std::string &err) {
	std::string text;
	if (!combat::read_pose_file(poses_dir, rel, text, err)) {
		return false;
	}
	out = json::parse(text, nullptr, false);
	if (!out.is_object()) {
		err = poses_dir + "/" + rel + ": not a JSON object";
		return false;
	}
	return true;
}

json parse_object(std::string_view text) {
	json doc = json::parse(text.begin(), text.end(), nullptr, false);
	return doc.is_object() ? doc : json();
}

// A list of non-empty strings.
bool strings(const json &v, std::vector<std::string> &out) {
	if (!v.is_array()) {
		return false;
	}
	out.clear();
	for (const json &s : v) {
		if (!s.is_string() || s.get<std::string>().empty()) {
			return false;
		}
		out.push_back(s.get<std::string>());
	}
	return true;
}

bool text_of(const json &obj, const char *key, std::string &out) {
	const auto it = obj.find(key);
	if (it == obj.end() || !it->is_string() || it->get<std::string>().empty()) {
		return false;
	}
	out = it->get<std::string>();
	return true;
}

bool cell_of(const json &obj, const char *key, int32_t &out) {
	const auto it = obj.find(key);
	if (it == obj.end() || !it->is_number_integer() || it->get<int64_t>() < 0 ||
			it->get<int64_t>() > std::numeric_limits<int32_t>::max()) {
		return false;
	}
	out = static_cast<int32_t>(it->get<int64_t>());
	return true;
}

bool has(const std::vector<std::string> &list, std::string_view id) {
	return std::find(list.begin(), list.end(), id) != list.end();
}

// A whole number within [lo, hi].
bool whole_in(const json &v, int64_t lo, int64_t hi) {
	return v.is_number_integer() && v.get<int64_t>() >= lo && v.get<int64_t>() <= hi;
}

// rules.json's caps (skills_v2 step 7): exactly the sim's kPassiveCapKeys (combat/passives.h), each a whole number in
// [0, kCapPermilleMax]; checked, not kept (the sim applies them).
bool caps_ok(const json &doc) {
	const json caps = doc.value("caps", json());
	bool ok = caps.is_object() && caps.size() == std::size(kPassiveCapKeys);
	for (const combat::PassiveCapKey &key : kPassiveCapKeys) {
		ok = ok && whole_in(caps.value(key.name, json()), 0, kCapPermilleMax);
	}
	return ok;
}

// The caps' names for an error, "a, b and c".
std::string cap_names() {
	std::string out;
	const size_t n = std::size(kPassiveCapKeys);
	for (size_t i = 0; i < n; ++i) {
		out += (i == 0 ? "" : i + 1 == n ? " and "
										 : ", ") +
				std::string(kPassiveCapKeys[i].name);
	}
	return out;
}

// rules.json's phrases (skills_v2 step 7): the tooltips' words, read by the game; here only their shape.
bool phrases_ok(const json &doc) {
	const json phrases = doc.value("phrases", json::object());
	return phrases.is_object() &&
			std::all_of(phrases.begin(), phrases.end(), [](const json &p) { return p.is_string(); });
}

// The root, the trees and the parked moves of a class doc.
bool read_frame(const json &doc, const std::string &label, ClassTree &out, std::string &err) {
	const json root = doc.value("root", json());
	if (!root.is_object() || !strings(root.value("base_moves", json()), out.base_moves)) {
		err = label + ": needs a root with base_moves (move names)";
		return false;
	}
	const json trees = doc.value("trees", json());
	for (const json &t : trees.is_array() ? trees : json::array()) {
		std::string id;
		std::string name;
		if (!t.is_object() || !text_of(t, "id", id) || !text_of(t, "name", name) || has(out.tree_ids, id)) {
			err = label + ": each tree is {id (once), name}";
			return false;
		}
		out.tree_ids.push_back(id);
		out.tree_names.push_back(name);
	}
	if (out.tree_ids.empty()) {
		err = label + ": needs \"trees\"";
		return false;
	}
	const json parked = doc.value("parked", json::array());
	if (!parked.is_array()) {
		err = label + ": parked is a list";
		return false;
	}
	for (const json &p : parked) {
		std::string move;
		if (!p.is_object() || !text_of(p, "move", move)) {
			err = label + ": each parked entry has a move";
			return false;
		}
		out.parked_moves.push_back(move);
	}
	return true;
}

bool read_node(const json &n, const std::string &label, ClassTree &tree, SkillNode &node, std::string &err) {
	static const std::map<std::string, SkillNode::Type> types{{"active", SkillNode::Type::kActive},
			{"upgrade", SkillNode::Type::kUpgrade}, {"passive", SkillNode::Type::kPassive},
			{"ultimate", SkillNode::Type::kUltimate}};
	std::string type;
	std::string tree_id;
	if (!n.is_object() || !text_of(n, "id", node.id) || !text_of(n, "type", type) || !text_of(n, "tree", tree_id) ||
			!cell_of(n, "row", node.row) || !cell_of(n, "col", node.col)) {
		err = label + ": a node needs id, type, tree, row and col (whole numbers from 0)";
		return false;
	}
	const std::string where = label + ": node " + node.id + ": ";
	if (n.contains("points") || n.contains("requires")) {
		err = where + "points and requires are schema 1 (node_points and parent replace them)";
		return false;
	}
	if (types.count(type) == 0) {
		err = where + "type is active, upgrade, passive or ultimate";
		return false;
	}
	node.type = types.at(type);
	const auto t = std::find(tree.tree_ids.begin(), tree.tree_ids.end(), tree_id);
	if (t == tree.tree_ids.end()) {
		err = where + "tree " + tree_id + " is not one of the file's trees";
		return false;
	}
	node.tree = static_cast<size_t>(t - tree.tree_ids.begin());
	if (!text_of(n, "name", node.name)) {
		node.name = node.id;
	}
	if (node.type == SkillNode::Type::kActive && (!text_of(n, "move", node.move) || has(tree.base_moves, node.move))) {
		err = where + "an active needs a move that is not one of the root's base_moves";
		return false;
	}
	if (node.type == SkillNode::Type::kUpgrade && !text_of(n, "parent", node.parent)) {
		err = where + "an upgrade needs a parent";
		return false;
	}
	return true;
}

const ClassTree *tree_of(const SkillRules &rules, const std::string &class_id) {
	const auto it = rules.trees.find(class_id);
	return it == rules.trees.end() ? nullptr : &it->second;
}

const SkillNode *node_in(const ClassTree &tree, std::string_view id) {
	const auto it = std::find_if(tree.nodes.begin(), tree.nodes.end(), [id](const SkillNode &n) { return n.id == id; });
	return it == tree.nodes.end() ? nullptr : &*it;
}

std::string names_of(const std::vector<std::string> &names) {
	std::string out;
	for (const std::string &n : names) {
		out += (out.empty() ? "" : " and ") + n;
	}
	return out;
}

// The points spent in `node`'s tree that an ultimate's gate counts: its learned non-ultimate nodes x node_points.
int64_t points_in_tree(const SkillRules &rules, const ClassTree &tree, size_t tree_index,
		const std::vector<std::string> &learned) {
	int64_t count = 0;
	for (const SkillNode &m : tree.nodes) {
		count += m.tree == tree_index && m.type != SkillNode::Type::kUltimate && has(learned, m.id) ? 1 : 0;
	}
	return count * rules.node_points;
}

// Learn's gates past "already learned", in its order (parent, row, ultimate): "" when `node` may stand on `learned`.
std::string gate_refusal(const SkillRules &rules, const ClassTree &tree, const SkillNode &node,
		const std::vector<std::string> &learned) {
	if (node.type == SkillNode::Type::kUpgrade && !has(learned, node.parent)) {
		return "Learn " + node_in(tree, node.parent)->name + " first.";
	}
	const std::string &tree_name = tree.tree_names[node.tree];
	if (node.row > 0 && std::none_of(tree.nodes.begin(), tree.nodes.end(), [&](const SkillNode &m) {
			return m.tree == node.tree && m.row == node.row - 1 && has(learned, m.id);
		})) {
		return "Learn a skill in row " + std::to_string(node.row) + " of " + tree_name + " first.";
	}
	if (node.type != SkillNode::Type::kUltimate) {
		return {};
	}
	const int64_t spent = points_in_tree(rules, tree, node.tree, learned);
	if (spent < rules.ultimate_gate_points) {
		return "Spend " + std::to_string(rules.ultimate_gate_points) + " points in " + tree_name + " first (" +
				std::to_string(spent) + " now).";
	}
	return {};
}

std::string learn(const SkillRules &rules, const ClassTree &tree, SkillSave &save, const SkillNode &node) {
	if (has(save.learned, node.id)) {
		return "Already learned.";
	}
	std::string refusal = gate_refusal(rules, tree, node, save.learned);
	if (!refusal.empty()) {
		return refusal;
	}
	const int64_t free = skill_points_free(rules, save);
	if (free < rules.node_points) {
		return "Not enough skill points (need " + std::to_string(rules.node_points) + ", have " +
				std::to_string(free) + ").";
	}
	save.learned.push_back(node.id);
	return {};
}

std::string unlearn(const SkillRules &rules, const ClassTree &tree, SkillSave &save, const SkillNode &node) {
	if (!has(save.learned, node.id)) {
		return "Not learned.";
	}
	std::vector<std::string> rest = save.learned;
	rest.erase(std::remove(rest.begin(), rest.end(), node.id), rest.end());
	std::vector<std::string> stranded;
	for (const SkillNode &other : tree.nodes) {
		if (other.id != node.id && has(rest, other.id) && !gate_refusal(rules, tree, other, rest).empty()) {
			stranded.push_back(other.name);
		}
	}
	if (!stranded.empty()) {
		return "Unlearn " + names_of(stranded) + " first.";
	}
	save.learned = std::move(rest);
	return {};
}

bool bindable(const ClassTree *tree, const SkillSave &save, std::string_view id) {
	const SkillNode *node = tree != nullptr ? node_in(*tree, id) : nullptr;
	return node != nullptr && node->type == SkillNode::Type::kActive && has(save.learned, node->id);
}

} // namespace

bool parse_skill_tree(std::string_view text, const std::string &label, ClassTree &out, std::string &err) {
	const json doc = parse_object(text);
	if (!doc.is_object() || doc.value("schema", json()) != kTreeSchema) {
		err = label + ": needs a JSON object with schema " + std::to_string(kTreeSchema);
		return false;
	}
	ClassTree tree;
	if (!read_frame(doc, label, tree, err)) {
		return false;
	}
	const json nodes = doc.value("nodes", json());
	if (!nodes.is_array() || nodes.empty()) {
		err = label + ": needs \"nodes\"";
		return false;
	}
	for (const json &n : nodes) {
		SkillNode node;
		if (!read_node(n, label, tree, node, err)) {
			return false;
		}
		if (node_in(tree, node.id) != nullptr) {
			err = label + ": node " + node.id + " twice";
			return false;
		}
		tree.nodes.push_back(std::move(node));
	}
	for (const SkillNode &node : tree.nodes) {
		const SkillNode *parent = node.parent.empty() ? nullptr : node_in(tree, node.parent);
		if (!node.parent.empty() &&
				(parent == nullptr || parent->type != SkillNode::Type::kActive || parent->tree != node.tree)) {
			err = label + ": node " + node.id + ": its parent " + node.parent + " is not an active of its tree";
			return false;
		}
	}
	out = std::move(tree);
	return true;
}

bool parse_skill_tree_rules(std::string_view text, SkillRules &out, std::string &err) {
	const json doc = parse_object(text);
	if (!doc.is_object()) {
		err = "skill rules: not a JSON object";
		return false;
	}
	const std::set<std::string> known{"schema", "notes", "node_points", "row_gate", "ultimate_gate_points",
			"skills_epoch", "caps", "phrases"};
	for (auto it = doc.begin(); it != doc.end(); ++it) {
		if (known.count(it.key()) == 0) {
			err = "skill rules: unknown key \"" + it.key() + "\"";
			return false;
		}
	}
	const json points = doc.value("node_points", json());
	const json gate = doc.value("ultimate_gate_points", json());
	const json epoch = doc.value("skills_epoch", json(0));
	if (!points.is_number_integer() || points.get<int64_t>() < 1 || !gate.is_number_integer() ||
			gate.get<int64_t>() < 0 || !epoch.is_number_integer() || epoch.get<int64_t>() < 0) {
		err = "skill rules: needs node_points (1 or more), ultimate_gate_points and skills_epoch (0 or more)";
		return false;
	}
	if (doc.value("row_gate", json()) != kSkillRowGate) {
		err = std::string("skill rules: row_gate must be \"") + kSkillRowGate + "\"";
		return false;
	}
	if (!phrases_ok(doc)) {
		err = "skill rules: phrases is an object of strings";
		return false;
	}
	if (!caps_ok(doc)) {
		err = "skill rules: caps holds exactly " + cap_names() + ", each 0.." + std::to_string(kCapPermilleMax);
		return false;
	}
	out.node_points = points.get<int64_t>();
	out.ultimate_gate_points = gate.get<int64_t>();
	out.skills_epoch = epoch.get<int64_t>();
	return true;
}

bool load_skill_rules(const std::string &poses_dir, SkillRules &out, std::string &err) {
	json classes;
	json progression;
	std::string rules_text;
	if (!read_doc(poses_dir, "expedition/classes.json", classes, err) ||
			!read_doc(poses_dir, "progression.json", progression, err) ||
			!combat::read_text_file(poses_dir + "/skills/rules.json", rules_text, err)) {
		return false;
	}
	SkillRules rules;
	const json rules_doc = parse_object(rules_text);
	if (!rules_doc.is_object() || rules_doc.value("schema", json()) != kSkillRulesSchema ||
			!rules_doc.contains("skills_epoch")) {
		err = "skills/rules.json: needs schema " + std::to_string(kSkillRulesSchema) + " and skills_epoch";
		return false;
	}
	if (!parse_skill_tree_rules(rules_text, rules, err)) {
		err = "skills/rules.json: " + err;
		return false;
	}
	const json list = classes.value("classes", json());
	if (!list.is_array() || list.empty()) {
		err = "expedition/classes.json: needs \"classes\"";
		return false;
	}
	std::set<std::string> ids; // every class's node ids: a save's skills list holds any class's
	for (const json &c : list) {
		std::string id;
		std::string file;
		std::string text;
		if (!c.is_object() || !text_of(c, "id", id) || !text_of(c, "tree", file)) {
			err = "expedition/classes.json: a class needs id and tree";
			return false;
		}
		if (!combat::read_text_file(poses_dir + "/" + file, text, err) ||
				!parse_skill_tree(text, file, rules.trees[id], err)) {
			return false;
		}
		for (const SkillNode &node : rules.trees[id].nodes) {
			if (!ids.insert(node.id).second) {
				err = file + ": node " + node.id + " is another class's node too";
				return false;
			}
		}
		rules.first_class = rules.first_class.empty() ? id : rules.first_class;
		if (c.value("parked", false)) {
			rules.parked.insert(id);
		}
	}
	const json rows = progression.value("level_xp", json());
	const json max_level = progression.value("max_level", json());
	const json per_level = progression.value("points_per_level", json());
	if (!rows.is_array() || rows.empty() || !max_level.is_number_integer() || !per_level.is_number_integer()) {
		err = "progression.json: needs level_xp, max_level and points_per_level";
		return false;
	}
	for (const json &row : rows) {
		if (!row.is_number_integer()) {
			err = "progression.json: level_xp holds integers";
			return false;
		}
		rules.level_xp.push_back(row.get<int64_t>());
	}
	rules.max_level = max_level.get<int64_t>();
	rules.points_per_level = per_level.get<int64_t>();
	out = std::move(rules);
	return true;
}

std::string played_class(const SkillRules &rules, const std::string &class_id, bool developer) {
	return !developer && rules.parked.count(class_id) != 0 ? rules.first_class : class_id;
}

// As Progression.level_for: the last level_xp row `xp` reaches, at most max_level; 1 below row 1.
int64_t skill_level(const SkillRules &rules, int64_t xp) {
	const int64_t top = std::min<int64_t>(rules.max_level, static_cast<int64_t>(rules.level_xp.size()));
	int64_t level = 1;
	for (int64_t i = 0; i < top; ++i) {
		if (xp >= rules.level_xp[static_cast<size_t>(i)]) {
			level = i + 1;
		}
	}
	return level;
}

int64_t skill_points_free(const SkillRules &rules, const SkillSave &save) {
	int64_t learned = 0;
	if (const ClassTree *tree = tree_of(rules, save.class_id)) {
		for (const SkillNode &node : tree->nodes) {
			learned += has(save.learned, node.id) ? 1 : 0;
		}
	}
	return skill_level(rules, save.xp) * rules.points_per_level - learned * rules.node_points;
}

std::string change_skill(const SkillRules &rules, SkillSave &save, std::string_view id, bool learn_it) {
	const ClassTree *tree = tree_of(rules, save.class_id);
	if (tree == nullptr) {
		return "No such class.";
	}
	if (!learn_it && id.empty()) {
		const auto of_class = [tree](const std::string &n) { return node_in(*tree, n) != nullptr; };
		if (std::none_of(save.learned.begin(), save.learned.end(), of_class)) {
			return "Nothing to unlearn.";
		}
		save.learned.erase(std::remove_if(save.learned.begin(), save.learned.end(), of_class), save.learned.end());
		return {};
	}
	const SkillNode *node = node_in(*tree, id);
	if (node == nullptr) {
		const bool other = std::any_of(rules.trees.begin(), rules.trees.end(),
				[id](const auto &t) { return node_in(t.second, id) != nullptr; });
		return other ? "Not a skill of your class." : "No such teaching.";
	}
	return learn_it ? learn(rules, *tree, save, *node) : unlearn(rules, *tree, save, *node);
}

std::string check_skill_bar(const SkillRules &rules, const SkillSave &save, const std::vector<std::string> &bar) {
	if (bar.size() != static_cast<size_t>(combat::kSkillBarSlots)) {
		return "The skill bar has " + std::to_string(combat::kSkillBarSlots) + " slots.";
	}
	const ClassTree *tree = tree_of(rules, save.class_id);
	for (size_t i = 0; i < bar.size(); ++i) {
		if (bar[i].empty()) {
			continue;
		}
		if (i >= static_cast<size_t>(combat::kActiveSlots)) {
			return "Q, E and R are the only skill slots.";
		}
		const SkillNode *node = tree != nullptr ? node_in(*tree, bar[i]) : nullptr;
		if (node != nullptr && node->type != SkillNode::Type::kActive && has(save.learned, node->id)) {
			return "Only active skills take a slot.";
		}
		if (!bindable(tree, save, bar[i])) {
			return "Learn that skill in the Class tab before binding it.";
		}
		if (std::count(bar.begin(), bar.end(), bar[i]) > 1) {
			return "A skill takes one slot.";
		}
	}
	return {};
}

std::vector<std::string> pruned_skill_bar(const SkillRules &rules, const SkillSave &save, std::vector<std::string> bar) {
	const ClassTree *tree = tree_of(rules, save.class_id);
	for (std::string &entry : bar) {
		if (!entry.empty() && !bindable(tree, save, entry)) {
			entry.clear();
		}
	}
	return bar;
}

std::vector<std::string> locked_moves(const SkillRules &rules, const SkillSave &save) {
	std::vector<std::string> out;
	const ClassTree *tree = tree_of(rules, save.class_id);
	if (tree == nullptr) {
		return out;
	}
	const auto lock = [&out, tree](const std::string &move) {
		if (!has(out, move) && !has(tree->base_moves, move)) {
			out.push_back(move);
		}
	};
	for (const SkillNode &node : tree->nodes) {
		if (node.type == SkillNode::Type::kActive && !has(save.learned, node.id)) {
			lock(node.move);
		}
	}
	for (const std::string &move : tree->parked_moves) {
		lock(move);
	}
	return out;
}

std::vector<std::string> learned_nodes(const SkillRules &rules, const SkillSave &save) {
	std::vector<std::string> out;
	if (const ClassTree *tree = tree_of(rules, save.class_id)) {
		for (const SkillNode &node : tree->nodes) {
			if (has(save.learned, node.id)) {
				out.push_back(node.id);
			}
		}
	}
	return out;
}

std::vector<std::string> bar_moves(const SkillRules &rules, const SkillSave &save, const std::vector<std::string> &bar) {
	const ClassTree *tree = tree_of(rules, save.class_id);
	std::vector<std::string> out(static_cast<size_t>(combat::kSkillBarSlots));
	for (size_t i = 0; i < static_cast<size_t>(combat::kActiveSlots) && i < bar.size(); ++i) {
		if (!bindable(tree, save, bar[i])) {
			continue;
		}
		const std::string &move = node_in(*tree, bar[i])->move;
		if (!has(out, move)) { // a node bound twice binds once, as SkillBar.clean_in
			out[i] = move;
		}
	}
	return out;
}

} // namespace net
