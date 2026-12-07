// poses/balance.json put into the files it names (#2078, combat/balance.h): every number goes where its section
// says, a second copy, a missing place and a move row without its file are refused by name, and the real poses/ load
// to the same world as their numbers written into the files would.
#include "combat/balance.h"

#include "repo_dir.h"
#include "test_util.h"

#include <nlohmann/json.hpp>

using namespace combat;
using nlohmann::json;

namespace {

const char *kBalance = R"({
  "schema": 1,
  "_why": "a note",
  "moves": {"_into": "moves/{row}.json", "_why": "x", "jab": {"damage": 40, "hazards[0].damage": 7, "_why": "y"}},
  "fighters": {"_into": "actors.json#kinds.{row}", "hero": {"max_hp": 900, "stamina.max": 50}},
  "shop": {"_into": "items.json", "items[id=sword].value": 120, "level_xp": [0, 10, 30]}
})";

std::string apply_one(const std::string &rel, std::string text, std::string &err, bool every_move = false) {
	err.clear();
	apply_balance(kBalance, {PoseFile{rel, &text}}, every_move, err);
	return text;
}

} // namespace

TEST(Balance, PutsEveryNumberInItsPlace) {
	std::string err;
	EXPECT_EQ(json::parse(apply_one("moves/jab.json", R"({"move": "jab", "hazards": [{"radius": 1}]})", err)),
			json::parse(R"({"move": "jab", "hazards": [{"radius": 1, "damage": 7}], "damage": 40})"));
	EXPECT_EQ(err, "");
	EXPECT_EQ(json::parse(apply_one("actors.json", R"({"kinds": {"hero": {"player": true}}})", err)),
			json::parse(R"({"kinds": {"hero": {"player": true, "max_hp": 900, "stamina": {"max": 50}}}})"));
	EXPECT_EQ(json::parse(apply_one("items.json", R"({"items": [{"id": "axe"}, {"id": "sword"}]})", err)),
			json::parse(R"({"items": [{"id": "axe"}, {"id": "sword", "value": 120}], "level_xp": [0, 10, 30]})"));
	const std::string untouched = R"({"move": "kick"})";
	EXPECT_EQ(apply_one("moves/kick.json", untouched, err), untouched) << "a file no section names stays as it is";
}

TEST(Balance, RefusesASecondCopyAMissingPlaceAndAMissingMove) {
	std::string err;
	apply_one("moves/jab.json", R"({"damage": 40, "hazards": [{}]})", err);
	EXPECT_EQ(err, "balance.json: moves.jab.damage: a second copy: moves/jab.json holds \"damage\" too (remove it there)");
	apply_one("actors.json", R"({"kinds": {}})", err);
	EXPECT_EQ(err, "balance.json: fighters.hero: actors.json has no \"kinds.hero\"");
	apply_one("moves/kick.json", R"({})", err, true);
	EXPECT_EQ(err, "balance.json: moves.jab: no file moves/jab.json");
	std::string text = "{}";
	EXPECT_FALSE(apply_balance(R"({"moves": {"_into": "moves/{row}.json", "jab": {"damage": {"a": 1}}}})",
			{PoseFile{"moves/jab.json", &text}}, false, err));
	EXPECT_EQ(err, "balance.json: moves.jab.damage: a value is a number, null, true, false or a list of numbers");
}

TEST(Balance, ThePosesLoadWithTheirNumbersInPlace) {
	std::string text;
	std::string err;
	ASSERT_TRUE(read_pose_file(repo_dir::poses(), "moves/light_1.json", text, err)) << err;
	const json light = json::parse(text);
	const json balance = json::parse(test::read_text(repo_dir::poses() + "/balance.json"));
	EXPECT_EQ(light["damage"], balance["moves"]["light_1"]["damage"]);
	EXPECT_TRUE(light.contains("hitstop"));
}

// A file loaded on its own (given_wins, World::load_actors after a full load): its own numbers stay, a place it
// dropped stays dropped (a missing row, an array it no longer has), and the rest come from balance.json.
TEST(Balance, AFileLoadedOnItsOwnKeepsWhatItSaysAndDrops) {
	std::string err;
	std::string own = R"({"kinds": {"hero": {"max_hp": 5}}})";
	ASSERT_TRUE(apply_balance(kBalance, {PoseFile{"actors.json", &own, true}}, false, err)) << err;
	EXPECT_EQ(json::parse(own), json::parse(R"({"kinds": {"hero": {"max_hp": 5, "stamina": {"max": 50}}}})"));
	std::string dropped = R"({"kinds": {}})";
	ASSERT_TRUE(apply_balance(kBalance, {PoseFile{"actors.json", &dropped, true}}, false, err)) << err;
	EXPECT_EQ(json::parse(dropped), json::parse(R"({"kinds": {}})"));
	std::string no_brain = R"({"kinds": {"boss": {}}})";
	ASSERT_TRUE(apply_balance(R"({"f": {"_into": "actors.json#kinds.{row}", "boss": {"brain.phases[0].mult": 2}}})",
			{PoseFile{"actors.json", &no_brain, true}}, false, err))
			<< err;
	EXPECT_EQ(json::parse(no_brain), json::parse(R"({"kinds": {"boss": {}}})"));
}

// World::load_actors after load_pose_dir: a raw actors.json (a test's edited copy) gets balance.json's numbers.
TEST(Balance, AWorldPutsTheNumbersIntoAFileLoadedOnItsOwn) {
	World w;
	std::string err;
	ASSERT_TRUE(load_pose_dir(w, repo_dir::poses(), err)) << err;
	const json balance = json::parse(test::read_text(repo_dir::poses() + "/balance.json"));
	ASSERT_TRUE(w.load_actors(test::read_text(repo_dir::poses() + "/actors.json"), err)) << err;
	ASSERT_TRUE(w.ensure_linked(err)) << err;
	const int id = w.spawn("player");
	ASSERT_GE(id, 0) << w.last_error();
	EXPECT_EQ(test::actor(w, id).hp, balance["fighters"]["player"]["max_hp"].get<int>());
}
