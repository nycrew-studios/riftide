// The skill trees online (#1575; skills_v2 step 5, docs/research/skill-loadout.md 4, 6.1 and 6.6): the server owns
// what a save has learned and what its skill bar binds, and checks every change against the same rules the game's
// offline copy uses (game/expedition/skill_tree.gd, skill_gates.gd, skill_bar.gd), read from poses/:
// expedition/classes.json names each class's tree file, skills/<class>.json (schema 2) its two trees and their nodes,
// skills/rules.json the gates, progression.json the XP a level needs and the points a level gives.
// netcode/tests/data/skill_learn_cases.json holds the cases every copy passes, word for word.
//
// A class file (schema 2): a root (base_moves: the moves the class always has; not a node, never learned or locked),
// two trees ({id, name}), a flat list of nodes, each {id, name, tree, type, row, col} with type active (a `move`, the
// skill bar binds it), upgrade (a `parent`: an active of its tree), passive or ultimate; parked moves (parked[].move,
// kept as files only, always locked). Every other key (a node's `mods` and the file's `counters` among them: the sim
// checks them at load, combat_core/src/passives_data.cpp) is presentation here, for the pages and the panel.
//
// The rules, as offline (rules.json numbers, never copied here):
//   Points free: level_for(xp) x points_per_level, less node_points for each learned node of the class's tree.
//   Learning a node checks, first failure wins: it is a node of the class's tree; not learned yet; an upgrade's parent
//   is learned; a node past row 0 has a learned node of its tree in the row before it; an ultimate has
//   ultimate_gate_points spent in its tree (its learned non-ultimate nodes x node_points); node_points are free.
//   There is no build damage budget (2026-11-29, Pablo; docs/decisions.md): the sim's per-hit caps bound passives.
//   Unlearning refuses while another learned node of the class's tree would fail its gates without it; unlearning ""
//   unlearns the class's whole tree. A node of another class's tree stays in the save's list and costs nothing here.
//   The bar: kSkillBarSlots entries, each "" or a learned active of the class, each at most once; only the first
//   kActiveSlots (Q, E, R) may hold one (skills_v2 P3a). The save's skill_bar holds node ids; the raid's loadout
//   binds each one's move (leaping_strike binds gap_closer).
// At raid start (RaidStarter): the move of every unlearned active of the class, then every parked move, is locked (a
// base move never is), and a bar entry that is not a learned active of the class is dropped: the `locks` and
// `skill_bar` of the loadout that offline's Loadout.sim_loadout gives the sim; and every learned node of the class, in
// the tree's node order, is the loadout's `passives` (skills_v2 step 7: the sim's learned set, actives included).
// A parked class (#2047: classes.json "parked", one playable character) plays the first class outside a developer
// lobby: its tree, points and bar are the first class's (played_class), its id stays in the save.
#pragma once

#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace net {

struct SkillNode {
	enum class Type : uint8_t { kActive,
		kUpgrade,
		kPassive,
		kUltimate };
	std::string id;
	std::string name;
	Type type = Type::kPassive;
	size_t tree = 0; // an index into ClassTree::tree_names
	int32_t row = 0;
	int32_t col = 0;
	std::string move;   // an active's
	std::string parent; // an upgrade's: an active of the same tree
};

// One class's file: its two trees' names, its nodes in the file's order, its root's base moves and its parked moves.
struct ClassTree {
	std::vector<std::string> tree_ids;
	std::vector<std::string> tree_names;
	std::vector<SkillNode> nodes;
	std::vector<std::string> base_moves;
	std::vector<std::string> parked_moves;
};

struct SkillRules {
	std::map<std::string, ClassTree> trees; // a class id -> its tree file
	int64_t node_points = 0;                // skills/rules.json
	int64_t ultimate_gate_points = 0;
	int64_t skills_epoch = 0;
	std::vector<int64_t> level_xp; // progression.json: the total XP of level i + 1
	int64_t max_level = 0;
	int64_t points_per_level = 0;
	std::string first_class;       // classes.json's first class: the default, what a parked class plays (#2047)
	std::set<std::string> parked;  // classes.json's classes with "parked": true
};

// Reads the rules from `poses_dir`; false (err) when a file or a key is missing or a tree breaks a rule of the header
// (a node id is unique across every class's file too).
bool load_skill_rules(const std::string &poses_dir, SkillRules &out, std::string &err);
// One class file's text (schema 2), `label` naming it in `err`; also for a test's inline tree.
bool parse_skill_tree(std::string_view text, const std::string &label, ClassTree &out, std::string &err);
// The gate keys of a rules text (node_points, row_gate "previous_row", ultimate_gate_points) and its caps (skills_v2
// step 7: exactly the sim's six PassiveCaps keys, each 0..2000 permille, checked, not kept: the sim applies them) into
// `out`; its skills_epoch too when it has one. Its phrases (the tooltips' words, an object of strings) are checked, not
// kept. Refuses a key it does not know.
bool parse_skill_tree_rules(std::string_view text, SkillRules &out, std::string &err);

// What a save holds for the rules: its class, its learned node ids (any class's) and its XP.
struct SkillSave {
	std::string class_id;
	std::vector<std::string> learned;
	int64_t xp = 0;
};

// The class a save of class `class_id` plays (#2047): the first class for a parked one unless `developer`.
std::string played_class(const SkillRules &rules, const std::string &class_id, bool developer);

int64_t skill_level(const SkillRules &rules, int64_t xp);
// Points free for `save`: earned by its level, less what its class's learned nodes cost.
int64_t skill_points_free(const SkillRules &rules, const SkillSave &save);
// Learns (`learn`) or unlearns node `id` in `save.learned`: "" when done, else the refusal in words, `save` untouched.
// Unlearning "" unlearns the whole tree of the class.
std::string change_skill(const SkillRules &rules, SkillSave &save, std::string_view id, bool learn);
// The bar as asked, checked: "" when every entry is "" or a learned active of the class, each once.
std::string check_skill_bar(const SkillRules &rules, const SkillSave &save, const std::vector<std::string> &bar);
// The bar with every entry that is not a learned active of the class emptied (an unlearn's prune).
std::vector<std::string> pruned_skill_bar(const SkillRules &rules, const SkillSave &save, std::vector<std::string> bar);

// The raid's loadout from a save (the header's notes): the unlearned actives' moves in node order, then the parked
// moves, each once; and the bar as moves, kSkillBarSlots of them (Q, E, R, then 2 always ""), a dropped or empty
// entry "".
std::vector<std::string> locked_moves(const SkillRules &rules, const SkillSave &save);
std::vector<std::string> bar_moves(const SkillRules &rules, const SkillSave &save, const std::vector<std::string> &bar);
// skills_v2 step 7: every learned node id of the save's class, in the tree's node order (the loadout's `passives`).
std::vector<std::string> learned_nodes(const SkillRules &rules, const SkillSave &save);

} // namespace net
