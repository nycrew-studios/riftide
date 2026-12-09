// The shared skill-learning cases (skills_v2 step 5, docs/research/skill-loadout.md 6.6): every case of
// netcode/tests/data/skill_learn_cases.json through the server's net::change_skill, with the file's inline tree and
// rules, so the server and the offline copy (game/tests/skill_learn_cases_test.gd) give the same words. skills_v2
// step 7: the rules' caps and phrases; a node's mods and the file's counters are the sim's, unread here, and there is
// no build damage budget (2026-11-29, Pablo; docs/decisions.md).
#include "net/skills.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <functional>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace net {
namespace {

using nlohmann::json;

constexpr const char *kCaseClass = "case";

json read_cases() {
	std::string text;
	std::string err;
	EXPECT_TRUE(combat::read_text_file(repo_dir::repo() + "/netcode/tests/data/skill_learn_cases.json", text, err))
			<< err;
	return json::parse(text, nullptr, false);
}

std::vector<std::string> ids_of(const json &list) {
	std::vector<std::string> out;
	for (const json &id : list) {
		out.push_back(id.get<std::string>());
	}
	return out;
}

TEST(SkillLearnCases, TheServerGivesEveryCaseItsWords) {
	const json doc = read_cases();
	ASSERT_TRUE(doc.is_object());
	ASSERT_EQ(doc.value("schema", 0), 1);
	SkillRules rules;
	std::string err;
	ASSERT_TRUE(parse_skill_tree_rules(doc["rules"].dump(), rules, err)) << err;
	ASSERT_TRUE(parse_skill_tree(doc["tree"].dump(), "the case tree", rules.trees[kCaseClass], err)) << err;
	rules.level_xp = {0};
	rules.max_level = 1;
	ASSERT_TRUE(doc["cases"].is_array());
	ASSERT_FALSE(doc["cases"].empty());
	for (const json &c : doc["cases"]) {
		const std::string name = c.value("name", "");
		SCOPED_TRACE(name);
		const std::string op = c.value("op", "");
		ASSERT_TRUE(op == "learn" || op == "unlearn") << op;
		rules.points_per_level = c.value("points", int64_t{0}); // level 1 earns exactly the case's points
		SkillSave save{kCaseClass, ids_of(c["learned"]), 0};
		const std::vector<std::string> before = save.learned;
		const std::string refusal = c.value("refusal", "");
		EXPECT_EQ(change_skill(rules, save, c.value("id", ""), op == "learn"), refusal);
		EXPECT_EQ(save.learned, refusal.empty() ? ids_of(c["learned_after"]) : before);
	}
}

// The schema-2 reader refuses a tree that breaks a rule of net/skills.h's header, on the case file's tree broken once
// per case; the tree as written loads.
TEST(SkillLearnCases, TheReaderRefusesABrokenTree) {
	const json doc = read_cases();
	ASSERT_TRUE(doc.is_object());
	const json tree = doc["tree"];
	const auto loads = [](const json &t) {
		ClassTree out;
		std::string err;
		return parse_skill_tree(t.dump(), "case", out, err);
	};
	ASSERT_TRUE(loads(tree));
	const auto broken = [&tree](const std::function<void(json &)> &change) {
		json t = tree;
		change(t);
		return t;
	};
	EXPECT_FALSE(loads(broken([](json &t) { t["schema"] = 1; })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][0].erase("row"); })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][0].erase("tree"); })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][0]["type"] = "Combo"; })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][0].erase("move"); })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][0]["move"] = t["root"]["base_moves"][0]; })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][2]["parent"] = "a_guard"; }))) << "a passive parent";
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][8]["parent"] = "a_strike"; }))) << "the other tree's active";
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][0]["tree"] = "t_gamma"; })));
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][1]["id"] = "a_strike"; }))) << "an id twice";
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][1]["points"] = 1; }))) << "schema 1's points";
	EXPECT_FALSE(loads(broken([](json &t) { t["nodes"][1]["requires"] = json::array(); }))) << "schema 1's requires";
	SkillRules rules;
	std::string err;
	EXPECT_FALSE(parse_skill_tree_rules(broken([&doc](json &r) { r = doc["rules"]; r["row_gate"] = "any"; }).dump(),
			rules, err));
	EXPECT_FALSE(parse_skill_tree_rules(broken([&doc](json &r) { r = doc["rules"]; r.erase("node_points"); }).dump(),
			rules, err));
	EXPECT_FALSE(parse_skill_tree_rules(broken([&doc](json &r) { r = doc["rules"]; r["caps"] = 1; }).dump(), rules,
			err));
}

// skills_v2 step 7: a node's mods and the file's counters are the sim's to check (passives_data.cpp); the server reads
// neither, so no mod, however large, refuses a tree or a learn (no build damage budget, 2026-11-29).
TEST(SkillLearnCases, TheReaderLeavesModsAndCountersToTheSim) {
	const json doc = read_cases();
	ASSERT_TRUE(doc.is_object());
	json tree = doc["tree"];
	tree["counters"] = json::array({json{{"id", "c_edge"}, {"cap", 5}, {"duration_ticks", 300}}});
	for (json &n : tree["nodes"]) {
		n["mods"] = json::array({json{{"effect", "damage_bonus_permille"}, {"value", 500}, {"moves", "any"}}});
	}
	SkillRules rules;
	std::string err;
	ASSERT_TRUE(parse_skill_tree_rules(doc["rules"].dump(), rules, err)) << err;
	ASSERT_TRUE(parse_skill_tree(tree.dump(), "the case tree", rules.trees[kCaseClass], err)) << err;
	rules.level_xp = {0};
	rules.max_level = 1;
	rules.points_per_level = 4;
	SkillSave save{kCaseClass, {"a_strike", "a_guard", "a_focus"}, 0};
	EXPECT_EQ(change_skill(rules, save, "a_edge", true), "") << "every node at +50% damage, no budget refuses";
	EXPECT_EQ(save.learned, (std::vector<std::string>{"a_strike", "a_guard", "a_focus", "a_edge"}));
}

// skills_v2 step 7: the rules' caps are exactly the sim's seven (kPassiveCapKeys), in range, and checked, not kept; phrases are an object
// of strings. A build damage budget is no cap (2026-11-29).
TEST(SkillLearnCases, TheRulesHoldTheCapsAndPhrases) {
	const json doc = read_cases();
	ASSERT_TRUE(doc.is_object());
	SkillRules rules;
	std::string err;
	ASSERT_TRUE(parse_skill_tree_rules(doc["rules"].dump(), rules, err)) << err;
	const auto takes = [&doc](const std::function<void(json &)> &change) {
		json r = doc["rules"];
		change(r);
		SkillRules out;
		std::string why;
		return parse_skill_tree_rules(r.dump(), out, why);
	};
	EXPECT_TRUE(takes([](json &r) { r["phrases"] = json{{"effect.damage_bonus_permille", "{sign}{pct}% damage"}}; }));
	EXPECT_FALSE(takes([](json &r) { r["phrases"] = json{{"on.kill", 1}}; }));
	EXPECT_FALSE(takes([](json &r) { r["phrases"] = json::array(); }));
	EXPECT_FALSE(takes([](json &r) { r.erase("caps"); })) << "no default for a number poses/ holds";
	EXPECT_FALSE(takes([](json &r) { r["caps"].erase("reach_bonus_permille"); }));
	EXPECT_FALSE(takes([](json &r) { r["caps"].erase("increase_cap_permille"); }));
	EXPECT_FALSE(takes([](json &r) { r["caps"]["haste_permille"] = 100; })) << "an eighth cap";
	EXPECT_FALSE(takes([](json &r) { r["caps"]["cooldown_floor_permille"] = 2001; }));
	EXPECT_FALSE(takes([](json &r) { r["caps"]["hit_damage_bonus_permille"] = -1; }));
	EXPECT_TRUE(takes([](json &r) { r["caps"]["cooldown_floor_permille"] = 2000; }));
	EXPECT_FALSE(takes([](json &r) { r["caps"]["build_damage_budget_permille"] = 600; })) << "the dropped budget";
}

} // namespace
} // namespace net
