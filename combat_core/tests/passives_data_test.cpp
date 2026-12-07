// The passive module's loader (skills_v2 step 7, docs/research/skill-loadout.md 6.1-6.2 and 6.8, P4a): the real poses
// load five class trees, one per classes.json kind; the test tree (combat_core/tests/data/skills/test_tree.json) loads
// and decodes into the closed vocabulary of passives.h; every refusal the loader holds is named with its file and, for
// a node or a mod, the node ("<file>: node \"<id>\": mod <i>: <what>"); a refused load keeps the data in effect; the
// rules' caps (no build damage budget: dropped 2026-11-29); content_hashes lists the new texts.
#include "passives_fixture.h"

#include <filesystem>
#include <initializer_list>
#include <map>
#include <string>
#include <vector>

using namespace combat;
using namespace combat::test;

namespace {

json test_tree() {
	return json::parse(test_tree_text());
}

json &node_json(json &tree, const std::string &id) {
	for (json &n : tree["nodes"]) {
		if (n["id"] == id) {
			return n;
		}
	}
	ADD_FAILURE() << "no node \"" << id << "\" in the test tree";
	static json none;
	return none;
}

// A world with the game's poses (and so its rules and trees) loaded, linked: the base every load below works on.
World loaded_world() {
	World w;
	std::string err;
	EXPECT_TRUE(load_authored_poses(w, err)) << err;
	EXPECT_TRUE(w.passive_data().loaded);
	return w;
}

bool load_tree(World &w, const json &tree, std::string &err) {
	return w.load_passive_tree("player", kTestTreePath, tree.dump(), err);
}

// `tree` is refused for the player kind; the error names the file, `where` (a node, a mod) and each of `want`; the
// player's table is the one it had.
void refused(World &w, const json &tree, const std::string &where, std::initializer_list<std::string> want) {
	const int table = w.passive_data().table_of(player_kind(w));
	const size_t nodes = table >= 0 ? w.passive_data().tables[static_cast<size_t>(table)].nodes.size() : 0;
	std::string err;
	EXPECT_FALSE(load_tree(w, tree, err)) << where;
	EXPECT_NE(err.find("test_tree.json"), std::string::npos) << err;
	if (!where.empty()) {
		EXPECT_NE(err.find(where), std::string::npos) << err;
	}
	for (const std::string &s : want) {
		EXPECT_NE(err.find(s), std::string::npos) << "want " << s << " in: " << err;
	}
	EXPECT_EQ(w.passive_data().table_of(player_kind(w)), table);
	if (table >= 0) {
		EXPECT_EQ(w.passive_data().tables[static_cast<size_t>(table)].nodes.size(), nodes) << "the old table stays";
	}
}

// The test tree with node `id`'s mods replaced.
json with_mods(const std::string &id, const json &mods) {
	json t = test_tree();
	node_json(t, id)["mods"] = mods;
	return t;
}

// A query mod and a triggered mod that load on a passive (tt_ward); each refusal below breaks one key of one.
const json kQuery = {{"effect", "damage_taken_permille"}, {"value", -100}, {"moves", "any"}};
const json kTriggered = {{"effect", "stamina_restore"}, {"value", 10}, {"on", "hit_landed"}, {"moves", "any"}};

void mod_refused(World &w, json mod, std::initializer_list<std::string> want, const std::string &id = "tt_ward") {
	SCOPED_TRACE(mod.dump());
	refused(w, with_mods(id, json::array({mod})), "node \"" + id + "\": mod 0", want);
}

json patched(json base, const std::string &key, const json &value) {
	if (value.is_null()) {
		base.erase(key);
	} else {
		base[key] = value;
	}
	return base;
}

// kQuery with one condition.
json when(const json &cond) {
	return patched(kQuery, "when", json::array({cond}));
}

std::map<std::string, std::string> real_trees() {
	std::map<std::string, std::string> out;
	for (const auto &e : std::filesystem::directory_iterator(poses_path("skills"))) {
		const std::string name = e.path().filename().string();
		if (e.path().extension() == ".json" && name != "rules.json") {
			out[name] = read_text(e.path().string());
		}
	}
	return out;
}

const PassiveNodeDef &node_def(const World &w, const char *id) {
	return player_table(w).nodes[static_cast<size_t>(node_index(w, id))];
}

} // namespace

// ---------------------------------------------------------------------------
// The real poses

TEST(PassiveData, TheRealPosesLoadATreePerClass) {
	const World &w = real_poses().world;
	ASSERT_TRUE(real_poses().ok) << real_poses().err;
	const PassiveData &d = w.passive_data();
	ASSERT_TRUE(d.loaded);
	const json classes = json::parse(read_text(poses_path("expedition/classes.json")));
	ASSERT_EQ(d.tables.size(), classes["classes"].size());
	EXPECT_EQ(d.tables.size(), 5u);
	EXPECT_EQ(d.kind_table.size(), w.data().kinds.size());
	for (const json &c : classes["classes"]) {
		const std::string kind = c["kind"];
		SCOPED_TRACE(kind);
		const int k = w.data().find_kind(kind);
		ASSERT_GE(k, 0);
		const int t = d.table_of(k);
		ASSERT_GE(t, 0);
		const PassiveTable &table = d.tables[static_cast<size_t>(t)];
		EXPECT_EQ(table.kind, k);
		EXPECT_EQ(table.file, c["tree"].get<std::string>());
		const json tree = json::parse(read_text(poses_path(c["tree"].get<std::string>())));
		EXPECT_EQ(table.nodes.size(), tree["nodes"].size());
	}
	EXPECT_EQ(d.table_of(w.data().find_kind("dummy")), -1);
	EXPECT_EQ(d.table_of(w.data().find_kind("grunt")), -1);
	EXPECT_EQ(d.table_of(-1), -1);

	// The Swordmaster's tree, by node: an active's move, an upgrade's parent.
	const int player = w.data().find_kind("player");
	const PassiveTable &sm = d.tables[static_cast<size_t>(d.table_of(player))];
	const int leap = w.passive_node(player, "leaping_strike");
	const int final_strike = w.passive_node(player, "final_strike");
	ASSERT_GE(leap, 0);
	ASSERT_GE(final_strike, 0);
	EXPECT_EQ(sm.nodes[leap].type, PN_ACTIVE);
	EXPECT_EQ(sm.nodes[leap].move, w.data().find_move("gap_closer"));
	EXPECT_EQ(sm.nodes[final_strike].type, PN_UPGRADE);
	EXPECT_EQ(sm.nodes[final_strike].parent, leap);
	EXPECT_EQ(w.passive_node(player, "no_such_node"), -1);
	EXPECT_EQ(w.passive_node(w.data().find_kind("dummy"), "leaping_strike"), -1);
}

TEST(PassiveData, TheRulesCapsComeFromRulesJson) {
	const json rules = json::parse(read_text(poses_path("skills/rules.json")));
	const PassiveData &d = real_poses().world.passive_data();
	EXPECT_EQ(d.node_points, rules["node_points"].get<int>());
	EXPECT_EQ(d.ultimate_gate_points, rules["ultimate_gate_points"].get<int>());
	const json &c = rules["caps"];
	EXPECT_EQ(d.caps.hit_damage_bonus_permille, c["hit_damage_bonus_permille"].get<int>());
	EXPECT_EQ(d.caps.damage_taken_floor_permille, c["damage_taken_floor_permille"].get<int>());
	EXPECT_EQ(d.caps.cooldown_floor_permille, c["cooldown_floor_permille"].get<int>());
	EXPECT_EQ(d.caps.cost_floor_permille, c["cost_floor_permille"].get<int>());
	EXPECT_EQ(d.caps.speed_bonus_permille, c["speed_bonus_permille"].get<int>());
	EXPECT_EQ(d.caps.reach_bonus_permille, c["reach_bonus_permille"].get<int>());
	EXPECT_EQ(d.caps.increase_cap_permille, c["increase_cap_permille"].get<int>());
	EXPECT_FALSE(c.contains("build_damage_budget_permille")) << "no build damage budget (2026-11-29, docs/decisions.md)";
	// The numbers the passive tests are written against (docs/research/skill-loadout.md 6.1, provisional).
	EXPECT_EQ(d.caps.hit_damage_bonus_permille, 300);
	EXPECT_EQ(d.ultimate_gate_points, 10);
	EXPECT_EQ(d.node_points, 1);
}

TEST(PassiveData, ContentHashesListTheTreesTheRulesAndTheClasses) {
	PoseTexts t;
	std::string err;
	ASSERT_TRUE(read_pose_dir(repo_dir::poses(), t, err)) << err;
	ASSERT_TRUE(t.skill_rules.has_value());
	ASSERT_TRUE(t.classes.has_value());
	EXPECT_EQ(t.skills.count("rules.json"), 0u) << "rules.json is read on its own";
	EXPECT_EQ(t.skills.size(), real_trees().size());
	const std::vector<ContentHash> hashes = content_hashes(t);
	size_t at = hashes.size();
	for (size_t i = 0; i < hashes.size(); ++i) {
		at = hashes[i].name == "progression.json" ? i : at;
	}
	ASSERT_LT(at, hashes.size());
	std::vector<std::string> after;
	for (size_t i = at + 1; i < hashes.size(); ++i) {
		after.push_back(hashes[i].name);
	}
	std::vector<std::string> want;
	for (const auto &[name, text] : real_trees()) { // name order, as the map holds them
		want.push_back("skills/" + name);
	}
	want.push_back("skills/rules.json");
	want.push_back("expedition/classes.json");
	want.push_back("balance.json"); // #2078: the tuned numbers, last
	EXPECT_EQ(after, want);
}

// Without skills/rules.json no kind has a tree, and no test tree can load.
TEST(PassiveData, ATreeNeedsTheRules) {
	PoseTexts t;
	std::string err;
	ASSERT_TRUE(read_pose_dir(repo_dir::poses(), t, err)) << err;
	t.skill_rules.reset();
	World w;
	ASSERT_TRUE(load_pose_texts(w, t, err)) << err;
	EXPECT_FALSE(w.passive_data().loaded);
	EXPECT_EQ(w.passive_data().table_of(w.data().find_kind("player")), -1);
	EXPECT_FALSE(w.load_passive_tree("player", kTestTreePath, test_tree_text(), err));
	EXPECT_FALSE(err.empty());
}

// ---------------------------------------------------------------------------
// The test tree

// A test tree swaps a kind's table only before tick 0 and before that kind spawned (the #2069 review): a live actor's
// learned bits index the table it spawned with.
TEST(PassiveData, ATestTreeIsRefusedOnceTheTableIsInUse) {
	std::string err;
	World spawned = loaded_world();
	ASSERT_GE(add(spawned, "player", 1), 0);
	EXPECT_FALSE(spawned.load_passive_tree("player", kTestTreePath, test_tree_text(), err));
	EXPECT_NE(err.find("before tick 0"), std::string::npos) << err;

	World stepped = loaded_world();
	ASSERT_TRUE(stepped.step());
	EXPECT_FALSE(stepped.load_passive_tree("player", kTestTreePath, test_tree_text(), err));

	World fresh = loaded_world();
	EXPECT_TRUE(fresh.load_passive_tree("player", kTestTreePath, test_tree_text(), err)) << err;
}

TEST(PassiveData, TheTestTreeLoadsInPlaceOfTheKindsTree) {
	World w = loaded_world();
	const size_t tables = w.passive_data().tables.size();
	std::string err;
	EXPECT_FALSE(w.load_passive_tree("no_such_kind", kTestTreePath, test_tree_text(), err));
	ASSERT_TRUE(w.load_passive_tree("player", kTestTreePath, test_tree_text(), err)) << err;
	EXPECT_EQ(w.passive_data().tables.size(), tables) << "it replaced the Swordmaster's";
	const PassiveTable &t = player_table(w);
	const json tree = test_tree();
	EXPECT_EQ(t.nodes.size(), tree["nodes"].size());
	EXPECT_EQ(t.file, kTestTreePath);
	EXPECT_EQ(t.kind, player_kind(w));
	ASSERT_EQ(t.counters.size(), tree["counters"].size());
	for (size_t c = 0; c < t.counters.size(); ++c) {
		EXPECT_EQ(t.counters[c].id, tree["counters"][c]["id"].get<std::string>());
		EXPECT_EQ(t.counters[c].cap, tree["counters"][c]["cap"].get<int>());
		EXPECT_EQ(t.counters[c].duration_ticks, tree["counters"][c]["duration_ticks"].get<int>());
	}
	MoveMask attacks = 0;
	for (const json &m : tree["root"]["base_moves"]) {
		const int id = w.data().find_move(m.get<std::string>());
		ASSERT_GE(id, 0);
		attacks |= w.data().moves[id].kind == MoveKind::Attack ? move_bit(id) : 0;
	}
	EXPECT_EQ(t.attacks, attacks);
	EXPECT_NE(t.attacks & move_bit(move_id(w, "light_3")), 0u);
	EXPECT_EQ(t.attacks & move_bit(move_id(w, "block")), 0u);
	EXPECT_EQ(t.attacks & move_bit(move_id(w, "dodge")), 0u);
	for (size_t i = 0; i < t.nodes.size(); ++i) {
		EXPECT_EQ(w.passive_node(player_kind(w), t.nodes[i].id), static_cast<int>(i));
	}
	// A spawned actor of another kind keeps its own table.
	EXPECT_GE(w.passive_data().table_of(w.data().find_kind("wizard")), 0);
}

// The test tree's actives and upgrades: a move, a parent, "moves": "parent", refunds and stacks, armour, a reaction.
TEST(PassiveData, TheTestTreesActivesAndUpgradesDecode) {
	World w = tree_world();
	const int tactical = counter_index(w, "tactical");

	const PassiveNodeDef &leap = node_def(w, "tt_leap");
	EXPECT_EQ(leap.type, PN_ACTIVE);
	EXPECT_EQ(leap.tree, 0);
	EXPECT_EQ(leap.row, 0);
	EXPECT_EQ(leap.col, 2);
	EXPECT_EQ(leap.move, move_id(w, "gap_closer"));
	EXPECT_TRUE(leap.mods.empty());

	const PassiveNodeDef &low = node_def(w, "tt_low_target");
	EXPECT_EQ(low.type, PN_UPGRADE);
	EXPECT_EQ(low.parent, node_index(w, "tt_leap"));
	ASSERT_EQ(low.mods.size(), 1u);
	EXPECT_EQ(low.mods[0].effect, PE_DAMAGE_BONUS);
	EXPECT_EQ(low.mods[0].value, 300);
	EXPECT_EQ(low.mods[0].on, -1);
	EXPECT_FALSE(low.mods[0].any_move);
	EXPECT_EQ(low.mods[0].moves, move_bit(move_id(w, "gap_closer"))) << "\"parent\": the parent active's move";
	EXPECT_EQ(low.mods[0].sources, PSRC_ANY);
	ASSERT_EQ(low.mods[0].when.size(), 1u);
	EXPECT_EQ(low.mods[0].when[0].kind, PC_TARGET_HP_BELOW);
	EXPECT_EQ(low.mods[0].when[0].value, 300);

	const PassiveNodeDef &tact = node_def(w, "tt_tactical");
	ASSERT_EQ(tact.mods.size(), 2u);
	EXPECT_EQ(tact.mods[0].effect, PE_COOLDOWN_REFUND);
	EXPECT_EQ(tact.mods[0].value, 50);
	EXPECT_EQ(tact.mods[0].scope, PS_OWN);
	EXPECT_EQ(tact.mods[0].on, PT_HIT_LANDED);
	ASSERT_EQ(tact.mods[0].when.size(), 1u);
	EXPECT_EQ(tact.mods[0].when[0].kind, PC_STACKS_BELOW);
	EXPECT_EQ(tact.mods[0].when[0].value, 5);
	EXPECT_EQ(tact.mods[0].when[0].counter, tactical);
	EXPECT_EQ(tact.mods[1].effect, PE_STACK_ADD);
	EXPECT_EQ(tact.mods[1].counter, tactical);
	EXPECT_EQ(tact.mods[1].add, 1);
	EXPECT_EQ(tact.mods[1].on, PT_HIT_LANDED);

	const PassiveNodeDef &unstoppable = node_def(w, "tt_unstoppable");
	ASSERT_EQ(unstoppable.mods.size(), 1u);
	EXPECT_EQ(unstoppable.mods[0].effect, PE_ARMOUR_FRAMES);
	EXPECT_EQ(unstoppable.mods[0].value, (1 << reaction_id(w, "flinch")) | (1 << reaction_id(w, "heavy_flinch")) | (1 << reaction_id(w, "knockdown")));
	EXPECT_EQ(unstoppable.mods[0].frames, kArmourStartup | kArmourActive);
	EXPECT_EQ(node_def(w, "tt_concussive").mods[0].effect, PE_REACTION);
	EXPECT_EQ(node_def(w, "tt_concussive").mods[0].value, reaction_id(w, "knockdown"));
	EXPECT_EQ(node_def(w, "tt_fault").mods[0].effect, PE_REACH);
	EXPECT_EQ(node_def(w, "tt_fault").mods[0].sources, PSRC_HAZARD | PSRC_HAZARD_RING);
	EXPECT_TRUE(node_def(w, "tt_tactician").mods[0].once_per_use);
	EXPECT_EQ(node_def(w, "tt_tactician").mods[0].scope, PS_OTHERS);
}

// The test tree's passives and gate nodes: "skills" and "attacks", every condition kind it uses, counters.
TEST(PassiveData, TheTestTreesPassivesDecode) {
	World w = tree_world();
	const PassiveTable &t = player_table(w);
	const MoveMask skills = w.data().kinds[static_cast<size_t>(player_kind(w))].cls.skills_mask;
	const int counter = counter_index(w, "counter");
	const int momentum = counter_index(w, "momentum");

	const PassiveModDef &full = node_def(w, "tt_full_hp").mods[0];
	EXPECT_EQ(full.moves, skills) << "\"skills\": the kind's skills mask";
	EXPECT_EQ(full.when[0].kind, PC_SELF_HP_ABOVE);
	EXPECT_EQ(full.when[0].value, 1000);
	EXPECT_EQ(node_def(w, "tt_in_reaction").mods[0].when[0].kind, PC_TARGET_IN_REACTION);
	EXPECT_EQ(node_def(w, "tt_in_reaction").mods[0].when[0].value, kReactionBitSlide | kReactionBitAir | kReactionBitDown);
	const PassiveModDef &behind = node_def(w, "tt_behind").mods[0];
	EXPECT_TRUE(behind.any_move);
	EXPECT_EQ(behind.when[0].kind, PC_FROM_BEHIND);
	EXPECT_EQ(behind.when[0].value, 90);
	const PassiveModDef &dodge = node_def(w, "tt_after_dodge").mods[0];
	EXPECT_EQ(dodge.moves, t.attacks) << "\"attacks\": the root's attacks";
	EXPECT_EQ(dodge.when[0].kind, PC_WITHIN_AFTER);
	EXPECT_EQ(dodge.when[0].value, 120);
	EXPECT_EQ(dodge.when[0].trigger, PT_DODGE);
	EXPECT_EQ(node_def(w, "tt_light3").mods[0].moves, move_bit(move_id(w, "light_3")));
	EXPECT_EQ(node_def(w, "tt_ward").mods[0].effect, PE_DAMAGE_TAKEN);
	EXPECT_EQ(node_def(w, "tt_ward").mods[0].value, -150);
	EXPECT_EQ(node_def(w, "tt_quick").mods[0].effect, PE_COOLDOWN);
	EXPECT_EQ(node_def(w, "tt_light_feet").mods[0].effect, PE_STAMINA_COST);
	EXPECT_EQ(node_def(w, "tt_grip").mods[0].effect, PE_GUARD_COST);
	EXPECT_EQ(node_def(w, "tt_grip").mods[0].scope, PS_SELF);
	EXPECT_EQ(node_def(w, "tt_crusher").mods[0].scope, PS_TARGET);
	EXPECT_EQ(node_def(w, "tt_crusher").mods[0].moves, t.attacks);
	EXPECT_EQ(node_def(w, "tt_guard_stride").mods[0].effect, PE_MOVE_SPEED);
	EXPECT_EQ(node_def(w, "tt_guard_stride").mods[0].when[0].kind, PC_SELF_GUARDING);
	EXPECT_EQ(node_def(w, "tt_relentless").mods[0].on, PT_KILL);
	EXPECT_EQ(node_def(w, "tt_relentless").mods[0].scope, PS_BAR);
	EXPECT_EQ(node_def(w, "tt_pressing").mods[0].effect, PE_COOLDOWN_CUT);
	EXPECT_EQ(node_def(w, "tt_pressing").mods[0].value, 18);
	const PassiveNodeDef &ctr = node_def(w, "tt_counter");
	EXPECT_EQ(ctr.mods[0].effect, PE_STACK_ADD);
	EXPECT_EQ(ctr.mods[0].on, PT_BLOCK);
	EXPECT_EQ(ctr.mods[0].counter, counter);
	EXPECT_TRUE(ctr.mods[1].per_stack);
	EXPECT_EQ(ctr.mods[1].counter, counter);
	const PassiveNodeDef &mom = node_def(w, "tt_momentum");
	EXPECT_EQ(mom.mods[0].add, 2);
	EXPECT_EQ(mom.mods[0].moves, skills);
	EXPECT_EQ(mom.mods[1].consume, 1);
	EXPECT_EQ(mom.mods[1].counter, momentum);
	EXPECT_EQ(mom.mods[1].when[0].kind, PC_STACKS_AT_LEAST);
	EXPECT_EQ(mom.mods[1].when[0].counter, momentum);
	EXPECT_EQ(node_def(w, "tt_invigorate").mods[0].effect, PE_STAMINA_RESTORE);
	EXPECT_EQ(node_def(w, "tt_mend").mods[0].effect, PE_HEAL);
	EXPECT_EQ(node_def(w, "tt_evade").mods[0].on, PT_EVADE);
	EXPECT_EQ(node_def(w, "tt_clear").mods[0].effect, PE_STACK_CLEAR);
	EXPECT_EQ(node_def(w, "tt_clear").mods[0].on, PT_HIT_TAKEN);
	EXPECT_EQ(node_def(w, "tt_final_blow").mods[0].value, reaction_id(w, "push_stagger"));
	EXPECT_EQ(node_def(w, "tt_ult").type, PN_ULTIMATE);
	EXPECT_EQ(node_def(w, "tt_ult").row, 5);
	EXPECT_EQ(node_def(w, "tt_ult").tree, 1);
	EXPECT_TRUE(node_def(w, "tt_g1").mods.empty());
}

// ---------------------------------------------------------------------------
// Refusals: the file, its trees, root and counters

TEST(PassiveData, TheFileItsTreesRootAndCountersAreChecked) {
	World w = loaded_world();
	std::string err;
	ASSERT_TRUE(load_tree(w, test_tree(), err)) << err;
	const auto top = [&w](const std::function<void(json &)> &f, std::initializer_list<std::string> want) {
		json t = test_tree();
		f(t);
		refused(w, t, "", want);
	};
	top([](json &t) { t["bogus"] = 1; }, {"unknown key \"bogus\""});
	top([](json &t) { t["schema"] = 1; }, {"schema"});
	top([](json &t) { t.erase("schema"); }, {"schema"});
	top([](json &t) { t["trees"].erase(1); }, {"trees"});
	top([](json &t) { t["trees"].push_back(json{{"id", "tt_c"}, {"name", "Test C"}}); }, {"trees"});
	top([](json &t) { t["root"]["base_moves"].push_back("no_such_move"); }, {"no_such_move"});
	top([](json &t) { t.erase("root"); }, {"root"});
	top([](json &t) {
		for (int i = 0; i < 2; ++i) {
			t["counters"].push_back(json{{"id", "extra" + std::to_string(i)}, {"cap", 1}, {"duration_ticks", 0}});
		}
	},
			{"counters"}); // five: past kMaxPassiveCounters
	top([](json &t) { t["counters"][0]["cap"] = 0; }, {"cap"});
	top([](json &t) { t["counters"][0]["cap"] = 101; }, {"cap"});
	top([](json &t) { t["counters"][0]["duration_ticks"] = -1; }, {"duration_ticks"});
	top([](json &t) { t["counters"][0]["duration_ticks"] = 36001; }, {"duration_ticks"});
	top([](json &t) { t["counters"][1]["id"] = "tactical"; }, {"tactical"});
	top([](json &t) { t["counters"][0]["colour"] = "red"; }, {"unknown key \"colour\""});
	top([](json &t) {
		int i = 0;
		while (t["nodes"].size() <= static_cast<size_t>(kMaxPassiveNodes)) {
			t["nodes"].push_back(json{{"id", "tt_more" + std::to_string(i++)}, {"name", "More"}, {"tree", "tt_b"},
					{"type", "passive"}, {"row", 0}, {"col", 0}, {"icon", "dot"}, {"text", "More."}});
		}
	},
			{"nodes"}); // 65: past kMaxPassiveNodes

	// At the capacities: four counters and 64 nodes load.
	json full = test_tree();
	full["counters"].push_back(json{{"id", "fourth"}, {"cap", 1}, {"duration_ticks", 0}});
	for (int i = 0; full["nodes"].size() < static_cast<size_t>(kMaxPassiveNodes); ++i) {
		full["nodes"].push_back(json{{"id", "tt_more" + std::to_string(i)}, {"name", "More"}, {"tree", "tt_b"},
				{"type", "passive"}, {"row", 0}, {"col", 0}, {"icon", "dot"}, {"text", "More."}});
	}
	EXPECT_TRUE(load_tree(w, full, err)) << err;
	EXPECT_EQ(player_table(w).nodes.size(), static_cast<size_t>(kMaxPassiveNodes));
}

// ---------------------------------------------------------------------------
// Refusals: a node

TEST(PassiveData, ANodesFieldsAreChecked) {
	World w = loaded_world();
	const auto bad = [&w](const std::string &id, const std::function<void(json &)> &f, std::initializer_list<std::string> want) {
		json t = test_tree();
		f(node_json(t, id));
		refused(w, t, "node \"" + id + "\"", want);
	};
	bad("tt_ward", [](json &n) { n["bogus"] = 1; }, {"unknown key \"bogus\""});
	bad("tt_ward", [](json &n) { n["tree"] = "tt_c"; }, {"tree"});
	bad("tt_ward", [](json &n) { n.erase("tree"); }, {"tree"});
	bad("tt_ward", [](json &n) { n["type"] = "trait"; }, {"type"});
	bad("tt_ward", [](json &n) { n["row"] = 6; }, {"row"});
	bad("tt_ward", [](json &n) { n["row"] = -1; }, {"row"});
	bad("tt_ward", [](json &n) { n["col"] = 5; }, {"col"});
	bad("tt_ward", [](json &n) { n.erase("row"); }, {"row"});
	bad("tt_leap", [](json &n) { n.erase("move"); }, {"move"});
	bad("tt_leap", [](json &n) { n["move"] = "no_such_move"; }, {"no_such_move"});
	bad("tt_leap", [](json &n) { n["move"] = "light_1"; }, {"light_1"});   // a base move, not a skill
	bad("tt_leap", [](json &n) { n["move"] = "wz_blink"; }, {"wz_blink"}); // the wizard's skill
	bad("tt_leap", [](json &n) { n["mods"] = json::array({kQuery}); }, {"mods"});
	bad("tt_low_target", [](json &n) { n.erase("parent"); }, {"parent"});
	bad("tt_low_target", [](json &n) { n["parent"] = "tt_nope"; }, {"tt_nope"});
	bad("tt_low_target", [](json &n) { n["parent"] = "tt_ward"; }, {"tt_ward"}); // a passive, not an active
	bad("tt_low_target", [](json &n) { n["tree"] = "tt_b"; }, {"parent"});      // its parent is in tt_a
	bad("tt_ward", [](json &n) { n["move"] = "gap_closer"; }, {"move"});
	bad("tt_ward", [](json &n) { n["parent"] = "tt_leap"; }, {"parent"});
	bad("tt_ult", [](json &n) { n["move"] = "gap_closer"; }, {"move"});
	bad("tt_ult", [](json &n) { n["parent"] = "tt_leap"; }, {"parent"});
	// The same id twice: the second is named.
	json twice = test_tree();
	node_json(twice, "tt_ward2")["id"] = "tt_ward";
	refused(w, twice, "node \"tt_ward\"", {});
	json noid = test_tree();
	node_json(noid, "tt_ward").erase("id");
	refused(w, noid, "", {"id"});
}

// ---------------------------------------------------------------------------
// Refusals: a mod

// A mod's common keys: effect, value, moves, on, source, and keys its effect does not take.
TEST(PassiveData, AModsKeysAreChecked) {
	World w = loaded_world();
	std::string err;
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({kQuery})), err)) << err;
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({kTriggered})), err)) << err;
	ASSERT_TRUE(load_tree(w, with_mods("tt_low_target", json::array({patched(kQuery, "moves", "parent")})), err)) << err;

	mod_refused(w, patched(kQuery, "effect", nullptr), {"effect"});
	mod_refused(w, patched(kQuery, "effect", "damage_bonus"), {"damage_bonus"});
	mod_refused(w, patched(kQuery, "value", nullptr), {"value"});
	mod_refused(w, patched(kQuery, "value", 501), {"value"});
	mod_refused(w, patched(kQuery, "value", -501), {"value"});
	mod_refused(w, patched(kQuery, "value", "100"), {"value"});
	mod_refused(w, patched(kQuery, "moves", nullptr), {"moves"});
	mod_refused(w, patched(kQuery, "moves", "parent"), {"parent"}); // a passive has no parent
	mod_refused(w, patched(kQuery, "moves", "some"), {"moves"});
	mod_refused(w, patched(kQuery, "moves", json::array({"no_such_move"})), {"no_such_move"});
	mod_refused(w, patched(kQuery, "moves", json::array()), {"moves"});
	mod_refused(w, patched(kQuery, "bonus", 1), {"unknown key \"bonus\""});
	mod_refused(w, patched(kQuery, "on", "hit_landed"), {"on"});       // a query effect takes no trigger
	mod_refused(w, patched(kTriggered, "on", nullptr), {"on"});        // a triggered effect needs one
	mod_refused(w, patched(kTriggered, "on", "parry"), {"parry"});     // no parry trigger
	mod_refused(w, patched(kQuery, "source", "magic"), {"source"});
	mod_refused(w, patched(kQuery, "source", json::array({"melee", "magic"})), {"source"});
	mod_refused(w, patched(kQuery, "scope", "self"), {"scope"}); // damage taken takes no scope
	mod_refused(w, patched(kQuery, "frames", "startup"), {"frames"});
	mod_refused(w, patched(kQuery, "add", 1), {"add"});
}

// Each effect's own keys: scopes, ranges, reaction names, frames.
TEST(PassiveData, AnEffectsOwnKeysAreChecked) {
	World w = loaded_world();
	std::string err;

	// The guard cost: scope self or target.
	const json guard = {{"effect", "guard_cost_permille"}, {"value", -100}, {"scope", "self"}, {"moves", "any"}};
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({guard, patched(guard, "scope", "target")})), err)) << err;
	mod_refused(w, patched(guard, "scope", nullptr), {"scope"});
	mod_refused(w, patched(guard, "scope", "own"), {"scope"});

	// Refunds and cuts: scope own, others or bar; refund 1..1000, cut 1..600.
	const json refund = {{"effect", "cooldown_refund_permille"}, {"value", 100}, {"scope", "own"}, {"on", "kill"}, {"moves", "any"}};
	const json cut = patched(patched(refund, "effect", "cooldown_cut_ticks"), "value", 600);
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({refund, patched(refund, "scope", "bar"), cut})), err)) << err;
	mod_refused(w, patched(refund, "scope", nullptr), {"scope"});
	mod_refused(w, patched(refund, "scope", "self"), {"scope"});
	mod_refused(w, patched(refund, "value", 0), {"value"});
	mod_refused(w, patched(refund, "value", 1001), {"value"});
	mod_refused(w, patched(cut, "value", 601), {"value"});
	mod_refused(w, patched(cut, "value", 0), {"value"});

	// Restores and the heal: 1..1000.
	mod_refused(w, patched(kTriggered, "value", 0), {"value"});
	mod_refused(w, patched(kTriggered, "value", 1001), {"value"});
	mod_refused(w, patched(patched(kTriggered, "effect", "heal_permille"), "value", 1001), {"value"});
	mod_refused(w, patched(patched(kTriggered, "effect", "mana_restore"), "value", nullptr), {"value"});

	// The reaction swap and armour frames: reaction names; frames startup, active or startup_active.
	const json reaction = {{"effect", "reaction"}, {"value", "knockdown"}, {"moves", "any"}};
	const json armour = {{"effect", "armour_frames"}, {"value", json::array({"flinch"})}, {"frames", "active"}, {"moves", "any"}};
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({reaction, armour})), err)) << err;
	mod_refused(w, patched(reaction, "value", "no_such_reaction"), {"reaction"});
	mod_refused(w, patched(reaction, "value", 3), {"reaction"});
	mod_refused(w, patched(armour, "value", json::array({"flinch", "no_such_reaction"})), {"no_such_reaction"});
	mod_refused(w, patched(armour, "value", "flinch"), {"value"});
	mod_refused(w, patched(armour, "frames", nullptr), {"frames"});
	mod_refused(w, patched(armour, "frames", "recovery"), {"frames"});
}

// Counters on mods: stack_add and stack_clear, per_stack and consume; once_per_use.
TEST(PassiveData, AModsCountersAreChecked) {
	World w = loaded_world();
	std::string err;

	// Stacks: stack_add needs a counter and an add (1..100) and takes no value; stack_clear a counter, no value.
	const json add = {{"effect", "stack_add"}, {"counter", "counter"}, {"add", 1}, {"on", "block"}, {"moves", "any"}};
	const json clear = {{"effect", "stack_clear"}, {"counter", "counter"}, {"on", "hit_taken"}, {"moves", "any"}};
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({add, clear})), err)) << err;
	mod_refused(w, patched(add, "counter", nullptr), {"counter"});
	mod_refused(w, patched(add, "counter", "no_such_counter"), {"no_such_counter"});
	mod_refused(w, patched(add, "add", nullptr), {"add"});
	mod_refused(w, patched(add, "add", 0), {"add"});
	mod_refused(w, patched(add, "add", 101), {"add"});
	mod_refused(w, patched(add, "value", 1), {"value"});
	mod_refused(w, patched(clear, "counter", nullptr), {"counter"});
	mod_refused(w, patched(clear, "value", 1), {"value"});

	// per_stack and consume: a counter, query effects only; once_per_use: triggered effects only.
	const json per = patched(patched(patched(kQuery, "effect", "damage_bonus_permille"), "per_stack", true), "counter", "counter");
	const json consume = patched(patched(patched(kQuery, "effect", "damage_bonus_permille"), "consume", 1), "counter", "momentum");
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({per, consume, patched(kTriggered, "once_per_use", true)})), err))
			<< err;
	mod_refused(w, patched(per, "counter", nullptr), {"counter"});
	mod_refused(w, patched(per, "per_stack", false), {"per_stack"});
	mod_refused(w, patched(patched(kTriggered, "per_stack", true), "counter", "counter"), {"per_stack"});
	mod_refused(w, patched(consume, "counter", nullptr), {"counter"});
	mod_refused(w, patched(consume, "consume", 0), {"consume"});
	mod_refused(w, patched(consume, "consume", 101), {"consume"});
	mod_refused(w, patched(patched(kTriggered, "consume", 1), "counter", "momentum"), {"consume"});
	mod_refused(w, patched(kQuery, "once_per_use", true), {"once_per_use"});
	// consume only on damage_bonus_permille, the one hook that takes stacks.
	for (const char *effect : {"damage_taken_permille", "cooldown_permille", "stamina_cost_permille", "reach_permille"}) {
		mod_refused(w, patched(patched(patched(kQuery, "effect", effect), "consume", 1), "counter", "momentum"),
				{"\"consume\" is for damage_bonus_permille only"});
	}

	// The second mod is named by its index.
	json second = with_mods("tt_ward", json::array({kQuery, patched(kQuery, "effect", "nope")}));
	refused(w, second, "node \"tt_ward\": mod 1", {"nope"});
}

// ---------------------------------------------------------------------------
// Refusals: a condition

TEST(PassiveData, AConditionsKeysAreChecked) {
	World w = loaded_world();
	std::string err;
	const json ok = json::array({when({{"if", "self_hp_above_permille"}, {"value", 1000}}),
			when({{"if", "self_stamina_full"}}), when({{"if", "target_guarding"}}), when({{"if", "in_combat"}}),
			when({{"if", "out_of_combat"}}), when({{"if", "self_guarding"}}),
			when({{"if", "distance_below_mm"}, {"value", 100000}}), when({{"if", "from_behind"}, {"value", 360}}),
			when({{"if", "within_after"}, {"value", 36000}, {"trigger", "skill"}}),
			when({{"if", "stacks_below"}, {"value", 100}, {"counter", "momentum"}}),
			when({{"if", "target_in_reaction"}, {"value", json::array({"down"})}}),
			when({{"if", "self_mana_above_permille"}, {"value", 0}})});
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", ok), err)) << err;

	const auto cond = [&w](const json &c, std::initializer_list<std::string> want) {
		SCOPED_TRACE(c.dump());
		refused(w, with_mods("tt_ward", json::array({when(c)})), "node \"tt_ward\": mod 0", want);
	};
	cond({{"if", "self_hp"}, {"value", 10}}, {"self_hp"});
	cond({{"value", 10}}, {"if"});
	cond({{"if", "self_hp_above_permille"}}, {"value"});
	cond({{"if", "self_hp_above_permille"}, {"value", 1001}}, {"value"});
	cond({{"if", "target_hp_below_permille"}, {"value", -1}}, {"value"});
	cond({{"if", "self_guarding"}, {"value", 1}}, {"value"});
	cond({{"if", "self_stamina_full"}, {"value", 1}}, {"value"});
	cond({{"if", "distance_above_mm"}, {"value", 100001}}, {"value"});
	cond({{"if", "from_behind"}, {"value", 0}}, {"value"});
	cond({{"if", "from_behind"}, {"value", 361}}, {"value"});
	cond({{"if", "within_after"}, {"value", 0}, {"trigger", "dodge"}}, {"value"});
	cond({{"if", "within_after"}, {"value", 36001}, {"trigger", "dodge"}}, {"value"});
	cond({{"if", "within_after"}, {"value", 60}}, {"trigger"});
	cond({{"if", "within_after"}, {"value", 60}, {"trigger", "parry"}}, {"parry"});
	cond({{"if", "self_hp_above_permille"}, {"value", 500}, {"trigger", "dodge"}}, {"trigger"});
	cond({{"if", "stacks_at_least"}, {"value", 1}}, {"counter"});
	cond({{"if", "stacks_below"}, {"value", 1}, {"counter", "no_such_counter"}}, {"no_such_counter"});
	cond({{"if", "stacks_at_least"}, {"value", 0}, {"counter", "momentum"}}, {"value"});
	cond({{"if", "stacks_at_least"}, {"value", 101}, {"counter", "momentum"}}, {"value"});
	cond({{"if", "self_hp_above_permille"}, {"value", 500}, {"counter", "momentum"}}, {"counter"});
	cond({{"if", "target_in_reaction"}, {"value", json::array({"slide", "fly"})}}, {"value"});
	cond({{"if", "target_in_reaction"}, {"value", "slide"}}, {"value"});
	cond({{"if", "target_in_reaction"}}, {"value"});
	cond({{"if", "self_hp_above_permille"}, {"value", 500}, {"notes", "x"}}, {"unknown key \"notes\""});
	refused(w, with_mods("tt_ward", json::array({patched(kQuery, "when", json{{"if", "in_combat"}})})),
			"node \"tt_ward\": mod 0", {"when"});

	// A triggered mod has no target: target and from_behind conditions are for query mods only; self conditions pass.
	const json trig_ok = patched(kTriggered, "when",
			json::array({json{{"if", "self_hp_above_permille"}, {"value", 500}}, json{{"if", "distance_below_mm"}, {"value", 3000}},
					json{{"if", "in_combat"}}}));
	ASSERT_TRUE(load_tree(w, with_mods("tt_ward", json::array({trig_ok})), err)) << err;
	for (const json &c : {json{{"if", "target_hp_above_permille"}, {"value", 500}}, json{{"if", "target_hp_below_permille"}, {"value", 500}},
				 json{{"if", "target_in_reaction"}, {"value", json::array({"slide"})}}, json{{"if", "target_guarding"}},
				 json{{"if", "from_behind"}, {"value", 90}}}) {
		SCOPED_TRACE(c.dump());
		const std::string name = c["if"].get<std::string>();
		refused(w, with_mods("tt_ward", json::array({patched(kTriggered, "when", json::array({c}))})),
				"node \"tt_ward\": mod 0: when[0]",
				{"\"" + name + "\" is for query effects only (a trigger has no target)"});
	}
}

// ---------------------------------------------------------------------------
// Refusals: rules.json and classes.json

TEST(PassiveData, TheRulesAreChecked) {
	const json rules = json::parse(read_text(poses_path("skills/rules.json")));
	PassiveData ok;
	std::string err;
	ASSERT_TRUE(parse_passive_rules(rules.dump(), ok, err)) << err;
	EXPECT_TRUE(ok.loaded);
	const auto bad = [&rules](const std::function<void(json &)> &f, const std::string &want) {
		json r = rules;
		f(r);
		PassiveData d;
		std::string e;
		EXPECT_FALSE(parse_passive_rules(r.dump(), d, e)) << want;
		EXPECT_NE(e.find("rules.json"), std::string::npos) << e;
		EXPECT_NE(e.find(want), std::string::npos) << "want " << want << " in: " << e;
	};
	bad([](json &r) { r["bogus"] = 1; }, "bogus");
	bad([](json &r) { r["schema"] = 2; }, "schema");
	bad([](json &r) { r["node_points"] = 0; }, "node_points");
	bad([](json &r) { r["node_points"] = 11; }, "node_points");
	bad([](json &r) { r.erase("node_points"); }, "node_points");
	bad([](json &r) { r["row_gate"] = "any_row"; }, "row_gate");
	bad([](json &r) { r["ultimate_gate_points"] = 101; }, "ultimate_gate_points");
	bad([](json &r) { r["skills_epoch"] = -1; }, "skills_epoch");
	bad([](json &r) { r.erase("caps"); }, "caps");
	bad([](json &r) { r["caps"].erase("cost_floor_permille"); }, "cost_floor_permille");
	bad([](json &r) { r["caps"]["bogus_permille"] = 1; }, "bogus_permille");
	bad([](json &r) { r["caps"]["hit_damage_bonus_permille"] = 2001; }, "hit_damage_bonus_permille");
	bad([](json &r) { r["caps"]["speed_bonus_permille"] = -1; }, "speed_bonus_permille");
	bad([](json &r) { r["caps"]["build_damage_budget_permille"] = 600; }, "unknown key \"build_damage_budget_permille\""); // no budget
	bad([](json &r) { r["phrases"] = json::array(); }, "phrases");
	bad([](json &r) { r["phrases"]["effect.reaction"] = 1; }, "effect.reaction");
}

TEST(PassiveData, TheClassesAreCheckedAndARefusalKeepsTheData) {
	World w = loaded_world();
	const std::string classes_text = read_text(poses_path("expedition/classes.json"));
	const std::string rules = read_text(poses_path("skills/rules.json"));
	const std::map<std::string, std::string> trees = real_trees();
	std::string err;
	ASSERT_TRUE(w.load_passives(classes_text, rules, trees, err)) << err;
	const size_t tables = w.passive_data().tables.size();
	const int player = player_kind(w);
	const std::string sm_file = w.passive_data().tables[static_cast<size_t>(w.passive_data().table_of(player))].file;
	const auto kept = [&]() {
		EXPECT_EQ(w.passive_data().tables.size(), tables);
		ASSERT_GE(w.passive_data().table_of(player), 0);
		EXPECT_EQ(w.passive_data().tables[static_cast<size_t>(w.passive_data().table_of(player))].file, sm_file);
	};
	const auto bad_classes = [&](const std::function<void(json &)> &f, const std::string &want) {
		json c = json::parse(classes_text);
		f(c);
		std::string e;
		EXPECT_FALSE(w.load_passives(c.dump(), rules, trees, e)) << want;
		EXPECT_NE(e.find(want), std::string::npos) << "want " << want << " in: " << e;
		kept();
	};
	// Only kind and tree are the sim's; any other key of a class is the game's.
	bad_classes([](json &c) { c["classes"].push_back(json{{"kind", "nope_kind"}, {"tree", "skills/swordmaster.json"}}); },
			"nope_kind");
	bad_classes([](json &c) { c["classes"][0]["tree"] = "skills/ghost.json"; }, "ghost.json");
	bad_classes([](json &c) { c["classes"][0].erase("kind"); }, "kind");
	const std::string first_kind = json::parse(classes_text)["classes"][0]["kind"].get<std::string>();
	bad_classes([](json &c) { c["classes"].push_back(c["classes"][0]); }, first_kind); // one class per kind
	// A class file the map lacks, and a broken one, are refused naming the file.
	std::map<std::string, std::string> missing = trees;
	missing.erase("swordmaster.json");
	EXPECT_FALSE(w.load_passives(classes_text, rules, missing, err));
	EXPECT_NE(err.find("swordmaster.json"), std::string::npos) << err;
	kept();
	std::map<std::string, std::string> broken = trees;
	json sm = json::parse(broken["swordmaster.json"]);
	sm["schema"] = 1;
	broken["swordmaster.json"] = sm.dump();
	EXPECT_FALSE(w.load_passives(classes_text, rules, broken, err));
	EXPECT_NE(err.find("skills/swordmaster.json"), std::string::npos) << err;
	kept();
	// Bad rules refuse the whole load too.
	json r = json::parse(rules);
	r["schema"] = 3;
	EXPECT_FALSE(w.load_passives(classes_text, r.dump(), trees, err));
	EXPECT_NE(err.find("rules.json"), std::string::npos) << err;
	kept();
	// A class extra key is ignored.
	json extra = json::parse(classes_text);
	extra["classes"][0]["colour"] = "red";
	EXPECT_TRUE(w.load_passives(extra.dump(), rules, trees, err)) << err;
}
