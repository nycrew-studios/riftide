// The canonical pose-data load and the content hashes (#673): a world loaded from named texts is the world
// load_pose_dir gives, and the per-file hashes ignore line endings but not one changed number.
#include "repo_dir.h"
#include "test_util.h"

#include <algorithm>

using namespace combat;
using namespace combat::test;

namespace {

PoseTexts read_poses() {
	PoseTexts t;
	std::string err;
	EXPECT_TRUE(read_pose_dir(repo_dir::poses(), t, err)) << err;
	return t;
}

std::string with_crlf(const std::string &text) {
	std::string out;
	for (const char c : text) {
		if (c == '\n') {
			out += '\r';
		}
		out += c;
	}
	return out;
}

// The names whose hash differs between two lists of the same shape.
std::vector<std::string> differing(const std::vector<ContentHash> &a, const std::vector<ContentHash> &b) {
	std::vector<std::string> out;
	EXPECT_EQ(a.size(), b.size());
	for (size_t i = 0; i < a.size() && i < b.size(); ++i) {
		EXPECT_EQ(a[i].name, b[i].name);
		if (a[i].hash != b[i].hash) {
			out.push_back(a[i].name);
		}
	}
	return out;
}

} // namespace

TEST(ContentHash, TextsLoadTheWorldThePoseDirLoads) {
	World dir;
	std::string err;
	ASSERT_TRUE(load_real_poses(dir, err)) << err;
	World texts;
	ASSERT_TRUE(load_pose_texts(texts, read_poses(), err)) << err;

	EXPECT_EQ(dir.data().move_ids, texts.data().move_ids);
	EXPECT_EQ(dir.data().reaction_ids, texts.data().reaction_ids);
	EXPECT_EQ(dir.data().kind_ids, texts.data().kind_ids);
	EXPECT_FALSE(texts.data().move_ids.empty());

	const Script s = load_script("juggle.json");
	ASSERT_TRUE(run_script(dir, s, err)) << err;
	ASSERT_TRUE(run_script(texts, s, err)) << err;
	EXPECT_EQ(dir.tick(), s.ticks);
	EXPECT_EQ(checksum_hex(dir.checksum()), checksum_hex(texts.checksum()));
	EXPECT_EQ(dir.raid_checksum(), texts.raid_checksum());
}

TEST(ContentHash, OneHashPerTextInTheCanonicalOrder) {
	const PoseTexts t = read_poses();
	const std::vector<ContentHash> h = content_hashes(t);
	ASSERT_FALSE(t.skills.empty()) << "poses/skills/ holds the class trees";
	ASSERT_EQ(h.size(), t.moves.size() + 8 + t.skills.size() + 3);
	size_t i = 0;
	for (const auto &[name, text] : t.moves) {
		EXPECT_EQ(h[i++].name, "moves/" + name);
	}
	for (const char *name : {"reactions.json", "actors.json", "dungeon/rules.json", "sides.json", "items.json",
				 "raid.json", "net.json", "progression.json"}) {
		EXPECT_EQ(h[i++].name, name);
	}
	// skills_v2 step 7: the class trees by name (rules.json is not one of them), then the rules and the classes.
	for (const auto &[name, text] : t.skills) {
		EXPECT_NE(name, "rules.json");
		EXPECT_EQ(h[i++].name, "skills/" + name);
	}
	for (const char *name : {"skills/rules.json", "expedition/classes.json", "balance.json"}) { // #2078
		EXPECT_EQ(h[i++].name, name);
	}
	for (const ContentHash &c : h) {
		EXPECT_EQ(c.name.find("arena"), std::string::npos) << "the server sends the level";
	}
	// An absent text hashes as empty, and an empty text hashes as FNV's offset basis; its role keeps its place.
	PoseTexts absent = t;
	absent.net.reset();
	absent.skill_rules.reset();
	absent.classes.reset();
	const std::vector<ContentHash> without = content_hashes(absent);
	ASSERT_EQ(without.size(), h.size());
	for (const char *name : {"net.json", "skills/rules.json", "expedition/classes.json"}) {
		const auto c = std::find_if(without.begin(), without.end(), [&](const ContentHash &x) { return x.name == name; });
		ASSERT_NE(c, without.end()) << name;
		EXPECT_EQ(c->hash, 0xcbf29ce484222325ULL) << name;
	}
}

// skills_v2 step 7: the real poses/ give every class in expedition/classes.json a passive table for its kind, and a
// world without classes.json or skills/rules.json loads with none.
TEST(ContentHash, TheClassTreesLoadForTheirKinds) {
	const PoseTexts t = read_poses();
	ASSERT_TRUE(t.skill_rules.has_value());
	ASSERT_TRUE(t.classes.has_value());
	World w;
	std::string err;
	ASSERT_TRUE(load_pose_texts(w, t, err)) << err;
	const PassiveData &p = w.passive_data();
	EXPECT_TRUE(p.loaded);
	const json classes = json::parse(*t.classes);
	ASSERT_EQ(p.tables.size(), classes["classes"].size());
	for (const json &c : classes["classes"]) {
		const int kind = w.data().find_kind(c["kind"].get<std::string>());
		const int table = p.table_of(kind);
		ASSERT_GE(table, 0) << c["kind"];
		EXPECT_EQ(p.tables[static_cast<size_t>(table)].file, c["tree"].get<std::string>());
		EXPECT_FALSE(p.tables[static_cast<size_t>(table)].nodes.empty()) << c["tree"];
	}
	EXPECT_LT(p.table_of(w.data().find_kind("dummy")), 0) << "no class, no tree";

	PoseTexts no_classes = t;
	no_classes.classes.reset();
	World bare;
	ASSERT_TRUE(load_pose_texts(bare, no_classes, err)) << err;
	EXPECT_FALSE(bare.passive_data().loaded);
	EXPECT_TRUE(bare.passive_data().tables.empty());
}

TEST(ContentHash, CarriageReturnsAreIgnored) {
	const PoseTexts lf = read_poses();
	PoseTexts crlf = lf;
	for (auto &[name, text] : crlf.moves) {
		text = with_crlf(text);
	}
	for (std::string *text : {&crlf.reactions, &crlf.actors, &crlf.arena, &crlf.rules}) {
		*text = with_crlf(*text);
	}
	for (std::optional<std::string> *text : {&crlf.sides, &crlf.items, &crlf.raid, &crlf.skill_rules, &crlf.classes}) {
		ASSERT_TRUE(text->has_value());
		**text = with_crlf(**text);
	}
	for (auto &[name, text] : crlf.skills) {
		text = with_crlf(text);
	}
	ASSERT_NE(crlf.moves.at("light_1.json"), lf.moves.at("light_1.json"));
	EXPECT_TRUE(differing(content_hashes(lf), content_hashes(crlf)).empty());
	EXPECT_EQ(content_hash(content_hashes(lf)), content_hash(content_hashes(crlf)));
}

TEST(ContentHash, OneChangedNumberNamesItsMove) {
	const PoseTexts base = read_poses();
	PoseTexts changed = base;
	json move = json::parse(changed.moves.at("light_2.json")); // its file's own number (damage is balance.json's)
	ASSERT_TRUE(move["phases"]["startup"].is_number_integer());
	move["phases"]["startup"] = move["phases"]["startup"].get<int>() + 1;
	changed.moves.at("light_2.json") = move.dump(2);
	// The same text re-dumped unchanged must hash the same as itself, so the change is the number alone.
	PoseTexts redumped = base;
	redumped.moves.at("light_2.json") = json::parse(base.moves.at("light_2.json")).dump(2);
	const std::vector<ContentHash> before = content_hashes(redumped);
	const std::vector<ContentHash> after = content_hashes(changed);
	EXPECT_EQ(differing(before, after), std::vector<std::string>{"moves/light_2.json"});
	EXPECT_NE(content_hash(before), content_hash(after));

	// #2078: a tuned number changed in balance.json names balance.json, not the move it goes into.
	ASSERT_TRUE(base.balance.has_value());
	PoseTexts tuned = base;
	json balance = json::parse(*tuned.balance);
	balance["moves"]["light_2"]["damage"] = balance["moves"]["light_2"]["damage"].get<int>() + 1;
	tuned.balance = balance.dump(2);
	PoseTexts balance_redumped = base;
	balance_redumped.balance = json::parse(*base.balance).dump(2);
	EXPECT_EQ(differing(content_hashes(balance_redumped), content_hashes(tuned)), std::vector<std::string>{"balance.json"});

	// A text present and absent differ too: the role's entry stays, its hash changes.
	PoseTexts without_net = base;
	without_net.net.reset();
	PoseTexts with_net = without_net;
	with_net.net = R"({"schema": 1})";
	EXPECT_EQ(differing(content_hashes(without_net), content_hashes(with_net)), std::vector<std::string>{"net.json"});
}
