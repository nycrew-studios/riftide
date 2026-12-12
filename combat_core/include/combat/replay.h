// Replay / script-input files (format in poses/README.md), pose-directory
// loading and JSON state dumps. Shared by the CLI, the core tests and the
// GDExtension (--script-input and --dump-state), so all three parse and print
// the same way.
#pragma once

#include "combat/world.h"

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace combat {

struct ScriptEntry {
	uint64_t tick = 0;
	int actor = 0;
	bool has_move = false;
	Real move_x = 0;
	Real move_z = 0;
	bool has_yaw = false;
	Real yaw = 0;
	bool has_pitch = false; // #593: the camera's pitch, radians (World::set_move_input)
	Real pitch = 0;
	bool has_aim_yaw = false; // #1067: "aim_yaw", the aim's yaw, radians; none: the camera yaw (World::set_move_input)
	Real aim_yaw = 0;
	bool has_order = false;
	int target = -1;
	bool has_point = false;
	Real point_x = 0;
	Real point_z = 0;
	uint32_t commands = 0;
	int forced_reaction = -1; // resolved against the world's reactions on apply
	std::string forced_reaction_name;
	// #591: "locks" (move names, resolved on apply: World::set_locks) and "belt" (counts from slot 0: set_belt).
	bool has_locks = false;
	std::vector<std::string> lock_names;
	int belt_count = 0; // how many slots "belt" sets, from slot 0
	int belt[kBeltSlots] = {};
};

// A spawn entry's "loadout" (#591): the World::Loadout, its locks still names (resolved by spawn_script).
struct ScriptLoadout {
	Loadout loadout;
	std::vector<std::string> lock_names;
	bool has_skill_bar = false; // #1437: "skill_bar": 5 move names ("" = empty slot): Q, E, R, then 2 empty (P3a)
	std::vector<std::string> skill_bar_names;
	// skills_v2 step 7: "passives", the learned set as node ids of the spawn kind's tree (every learned node, actives
	// too), resolved into loadout.passives by the kind-aware resolve_script_loadout.
	bool has_passives = false;
	std::vector<std::string> passive_names;
	// #602: its "items" as item ids from poses/items.json, resolved into loadout.worn and .bag by spawn_script.
	std::string worn_items[kWornSlots]; // WornSlot order, "" = none
	std::vector<std::string> bag_items; // from bag slot 0
};

// A command of a kind bound to one move for this script (#593, the script's "bind"): a test-only move file.
struct ScriptBind {
	std::string kind;
	std::string command;
	std::string move;
};

// A world command at a tick (#589, the script's "world" list).
struct ScriptWorldEntry {
	uint64_t tick = 0;
	WorldCommand cmd;
};

// A raid action at a tick (#601, the script's "raid" list).
struct ScriptRaidEntry {
	uint64_t tick = 0;
	int actor = 0;
	RaidAction action;
};

struct Script {
	std::vector<std::string> spawn; // default {"player", "dummy"}
	std::vector<int> spawn_team;    // #586: one per spawn entry, -1 = the kind's default team
	std::vector<ScriptLoadout> spawn_loadout; // #591: one per spawn entry, default = none
	std::vector<std::optional<SpawnSpot>> spawn_at; // #674: one per spawn entry, its "at"; none = the spawn point
	std::vector<int> spawn_bot; // #1014: one per spawn entry, its "bot" as a BotLevel; -1 = not a bot
	std::vector<int> spawn_kit; // #1193: one per spawn entry, 1 = a bot given its kit (World::give_bot_kit)
	uint32_t seed = 0;              // #674: World::set_seed before any spawn (actor rng, chest rolls)
	uint64_t ticks = 0;             // 0 = last input tick + 120
	std::string expect_checksum;    // lowercase hex, may be empty
	std::string expect_raid_checksum; // the raid module's independent hash; only valid for raid levels
	std::string traversal; // optional traversal module config, as JSON
	std::string expect_traversal_checksum;
	std::string level; // #191: a level or run plan JSON, relative to the repo root; "" = poses/arena.json
	// #593: move files loaded over poses/ (relative to the repo root; the tests' own moves), and command bindings
	// that replace a kind's command with one move (poses/actors.json reloaded with them).
	std::vector<std::string> moves;
	std::vector<ScriptBind> bind;
	// #699: the kinds that play this script with input.queue_sequence on (poses/actors.json reloaded with it).
	std::vector<std::string> queue_sequence;
	// #1585: {"kind": {key: value}} as JSON text, each kind's object merged into its poses/actors.json entry (a rule
	// that is off on dev, played on); "" = none.
	std::string kind_patch;
	std::vector<ScriptEntry> entries; // sorted by tick, then file order
	std::vector<ScriptWorldEntry> world; // #589: sorted by tick, then file order
	std::vector<ScriptRaidEntry> raid;   // #601: sorted by tick, then file order
	std::string tuning; // #601, #623: the raid override file the run was played with, as JSON text; "" = none
	std::string xp_floor; // #1020: the floor id XP is counted on (World::set_xp_floor); "" = none, nothing counted
	bool bots_external = false; // "bots_external": the bots move only by the script's inputs (World::set_bots_external)
	// skills_v2 step 7: "skill_tree": {"kind", "path"}, a tree file (relative to the repo root) that replaces the kind's
	// passive table (World::load_passive_tree, in load_script_level); "" = the poses/skills/ trees.
	std::string skill_tree_kind;
	std::string skill_tree_path;
};

bool parse_script(std::string_view text, Script &out, std::string &err);

// Final replay expectations: the combat hash and, when requested, the raid's independent hash.
bool verify_script_checksums(const World &world, const Script &script, std::string &err);

// Move names into a locked-moves mask (#591); false (with err) on an unknown name.
bool lock_mask(const World &world, const std::vector<std::string> &names, MoveMask &out, std::string &err);
// 5 slot move names ("" = empty) into move ids (#1437); false (with err) on wrong length or unknown name. Only Q, E, R
// (the first 3) may name a move: World::spawn and set_skill_bar refuse the rest (P3a).
bool skill_bar_slots(const World &world, const std::vector<std::string> &names, int32_t (&out)[kSkillBarSlots],
		std::string &err);
// A loadout's item ids into def ids (#602): fills out.worn and out.bag; false (with err) on an unknown id.
bool loadout_items(const World &world, const ScriptLoadout &in, Loadout &out, std::string &err);
// The whole spawn loadout (P3a0, script_loadout.cpp): in.loadout with its locks, items and skill bar resolved; one
// resolver for scripts, the server's roster and recordings. False (with err) on an unknown name, or on "passives",
// which need the kind (the overload below).
bool resolve_script_loadout(const World &world, const ScriptLoadout &in, Loadout &out, std::string &err);
// The same for a spawn of `kind`, its "passives" too (skills_v2 step 7): node ids into indices of the kind's passive
// table (World::passive_node). False (with err) on an unknown node or more than kMaxPassiveNodes; spawn checks the
// gates (World::check_passives).
bool resolve_script_loadout(const World &world, std::string_view kind, const ScriptLoadout &in, Loadout &out,
		std::string &err);

// Pushes every entry stamped `tick` into the world: the world commands (#589), in
// file order, then the actors' inputs, then the raid actions (#601) in file order. Entries without "move", "yaw" or
// "pitch" (#593) keep the actor's previous value; without "aim_yaw" (#1067) the aim is the camera yaw, as in a world
// input that gives none. Returns the number of entries applied.
int apply_script_tick(World &world, const Script &script, uint64_t tick);

// The texts the sim loads from poses/, by role (#673). Move and reaction ids follow the order data is loaded
// (id_names() is append-only, #145), so a networked world loads through load_pose_texts, the one canonical order:
// the replay CLI and the tests do today (load_pose_dir), the server and the client's networked world will (#685).
// An absent optional text is a file that does not exist.
struct PoseTexts {
	std::map<std::string, std::string> moves; // file name in moves/ ("light_1.json") -> text, loaded in name order
	std::string reactions;
	std::string actors;
	std::string arena;
	std::string rules;                // dungeon/rules.json
	std::optional<std::string> sides; // #586
	std::optional<std::string> items; // #601
	std::optional<std::string> raid;  // #601
	std::optional<std::string> net;   // poses/net.json: hashed only, nothing in the sim loads it yet (#673)
	std::optional<std::string> progression; // #1020: poses/progression.json, World::load_progression
	// skills_v2 step 7: the passive module's texts (World::load_passives). skills: file name in skills/
	// ("swordmaster.json") -> text, every class tree there but rules.json; skill_rules: skills/rules.json; classes:
	// expedition/classes.json (its kind -> tree; the rest of the file is the game's).
	std::map<std::string, std::string> skills;
	std::optional<std::string> skill_rules;
	std::optional<std::string> classes;
	// #2078: poses/balance.json, the tuned numbers load_pose_texts puts into the texts above (combat/balance.h); the
	// texts here stay as their files hold them, so they hash as the client's do.
	std::optional<std::string> balance;
};

// Loads the texts in the canonical order (with balance.json's numbers put into them first, #2078): the moves by file
// name, reactions, actors, arena, rules, sides when
// present, link, then the raid's items and raid when present, then progression when present, then the passive
// module's trees when classes and skill_rules are both present (skills_v2 step 7). False (with err naming the file)
// on the first one the world refuses.
bool load_pose_texts(World &world, const PoseTexts &texts, std::string &err);

// Reads poses/moves/*.json, reactions.json, actors.json, arena.json and dungeon/rules.json, then sides.json,
// items.json, raid.json, net.json and progression.json when they exist, then skills/*.json, skills/rules.json and
// expedition/classes.json when they exist (skills_v2 step 7), then balance.json when it exists (#2078). False (with err) on a file it cannot list or read.
bool read_pose_dir(const std::string &dir, PoseTexts &out, std::string &err);

// read_pose_dir, then load_pose_texts. A reload calls it again.
bool load_pose_dir(World &world, const std::string &dir, std::string &err);

// A file's whole text; false (with err "cannot read <path>") when it cannot be opened.
bool read_text_file(const std::string &path, std::string &out, std::string &err);

// One loaded text's hash (#673): FNV-1a 64 over the text with every '\r' removed, so a Windows checkout matches.
struct ContentHash {
	std::string name; // the file, relative to poses/ ("moves/light_1.json", "dungeon/rules.json")
	uint64_t hash = 0;
};

// One hash per text in the canonical order (the moves by name, reactions, actors, rules, sides, items, raid, net,
// progression, then skills_v2 step 7's: one "skills/<file>" per class tree by name, skills/rules.json and
// expedition/classes.json, then balance.json, #2078), every role always present: an absent text hashes as empty. The arena is left out: the
// server sends the level.
std::vector<ContentHash> content_hashes(const PoseTexts &texts);

// The per-text hashes (names and values) chained with World::version(), sizeof(State) and sizeof(RaidState): one
// number two programs compare before anything else (docs/architecture-online.md, section 3).
uint64_t content_hash(const std::vector<ContentHash> &hashes);

// A level's JSON text, or a run plan's that holds one under "level" (#191), into
// World::load_arena.
bool load_level(World &world, std::string_view text, std::string &err);

// The script's "level" file (relative to repo_root) through load_level, then its "moves" files and its kinds'
// changes (load_script_kinds), then its "skill_tree" (World::load_passive_tree, skills_v2 step 7); true and nothing
// loaded when the script has none of them.
bool load_script_level(World &world, const Script &script, const std::string &repo_root, std::string &err);
// repo_root/poses/actors.json reloaded with the script's "bind" (#593), "queue_sequence" (#699) and "kind_patch"
// (#1585); true and nothing loaded when it has none (script_kinds.cpp).
bool load_script_kinds(World &world, const Script &script, const std::string &repo_root, std::string &err);

// Loads the script's raid tuning when it has one (#601, World::load_raid_overrides),
// sets the script's seed (#674), spawns the script's actors on their teams (#586) with their loadouts (#591) at
// their spots (#674),
// then the level's monsters when the script names a level (World::spawn_level;
// the caller has loaded it). False (with err) on a bad tuning, any spawn failure or
// a move name in a loadout's or an input's "locks" the world does not know.
bool spawn_script(World &world, const Script &script, std::string &err);

// spawn_script, then runs the script to its tick count; false (with err) on any
// spawn or step failure.
bool run_script(World &world, const Script &script, std::string &err);

std::string checksum_hex(uint64_t checksum);
std::string state_json(const World &world);
std::string stats_json(const World &world);

} // namespace combat
