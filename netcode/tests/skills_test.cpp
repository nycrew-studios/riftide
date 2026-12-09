// The lobby's skill messages (#1575, net/skills.h; skills_v2 step 5's schema-2 trees), on the real saves
// (FileSaveStore, poses/save.json, poses/skills/) in a temporary directory: the skills message at login, a learn
// accepted and written, the refusals in words (the row gate, an upgrade's parent, an ultimate's gate, points missing,
// another class's skill, an unlearn that strands a node), the skill bar set and refused (an upgrade or passive takes no
// slot), an unlearn that empties the bar's slot, and no change in a raid. Clients reach the lobby over LoopTransport
// in virtual time; the raid starter only records. The gate words are pinned case by case in skill_learn_cases_test.
#include "net/lobby.h"
#include "net/loop_transport.h"
#include "net/saves.h"
#include "repo_dir.h"

#include <gtest/gtest.h>

#include <filesystem>
#include <fstream>
#include <memory>
#include <nlohmann/json.hpp>
#include <unistd.h>

namespace net {
namespace {

using nlohmann::json;
namespace fs = std::filesystem;

constexpr uint16_t kPort = 7311;
constexpr int64_t kSettleMs = 20;

struct RecordingStarter final : RaidStarter {
	void start(const RaidRequest &request) override { started.push_back(request); }
	bool reissue(uint32_t, const std::string &, uint16_t &, uint64_t &) override { return false; }
	void poll(std::vector<RaidReport> &) override {}
	std::vector<RaidRequest> started;
};

struct Client {
	std::unique_ptr<LoopTransport> wire;
	PeerId lobby = kNoPeer;
	std::vector<LobbyMessage> got;

	const LobbyMessage *last(MessageId id) const {
		for (auto it = got.rbegin(); it != got.rend(); ++it) {
			if (it->id == id) {
				return &*it;
			}
		}
		return nullptr;
	}
	json skills() const {
		const LobbyMessage *m = last(MessageId::kSkills);
		return m == nullptr ? json() : json::parse(m->text, nullptr, false);
	}
	std::string refusal() const {
		const LobbyMessage *m = last(MessageId::kRefused);
		return m == nullptr ? std::string() : m->text;
	}
};

struct Skills : ::testing::Test {
	void SetUp() override {
		dir = fs::temp_directory_path() / ("combat_skills_test_" + std::to_string(getpid()) + "_" + ::testing::UnitTest::GetInstance()->current_test_info()->name());
		fs::remove_all(dir);
		std::string error;
		ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, error)) << error;
		ASSERT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, error)) << error;
		ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, error)) << error;
		server = network.endpoint();
		ASSERT_TRUE(server->listen(kPort));
		saves = std::make_unique<FileSaveStore>(dir.string(), rules, [] { return int64_t{1794524400}; });
		lobby = std::make_unique<Lobby>(*server, starter, *saves, config, texts);
	}
	void TearDown() override { fs::remove_all(dir); }

	void run(int64_t ms = kSettleMs) {
		for (int64_t i = 0; i < ms; ++i) {
			lobby->update();
			for (auto &client : clients) {
				std::vector<NetEvent> events;
				client->wire->poll(events);
				for (const NetEvent &event : events) {
					if (event.kind == NetEvent::Kind::kPacket) {
						LobbyMessage m;
						SaveMessage save; // #1894: a skill change also sends the save
						if (decode_save(event.bytes, save)) {
							m.id = MessageId::kSave;
						} else {
							EXPECT_TRUE(decode_lobby(event.bytes, m));
						}
						client->got.push_back(std::move(m));
					}
				}
			}
			clock.advance_ms(1);
		}
	}
	Client &login(const std::string &name) {
		auto client = std::make_unique<Client>();
		client->wire = network.endpoint();
		client->lobby = client->wire->connect("loop", kPort);
		clients.push_back(std::move(client));
		Client &c = *clients.back();
		run();
		LobbyMessage hello;
		hello.id = MessageId::kHello;
		hello.hello = make_hello(name, {}, texts);
		send(c, hello);
		EXPECT_NE(c.last(MessageId::kWelcome), nullptr) << name;
		return c;
	}
	void send(Client &c, const LobbyMessage &m) {
		c.got.clear();
		EXPECT_TRUE(c.wire->send(c.lobby, kChannelReliable, encode_lobby(m)));
		run();
	}
	void learn(Client &c, const std::string &node, bool on = true) {
		LobbyMessage m;
		m.id = MessageId::kSkill;
		m.name = node;
		m.text = on ? "learn" : "unlearn";
		send(c, m);
	}
	void bar(Client &c, const std::string &slots) {
		LobbyMessage m;
		m.id = MessageId::kSkillBar;
		m.text = slots;
		send(c, m);
	}
	json read(const std::string &name) const { return json::parse(std::ifstream(dir / (name + ".json")), nullptr, false); }
	// `name`'s save given the XP of `level` (progression.json's level_xp row), as the raids would.
	void give_level(const std::string &name, size_t level) const {
		json save = read(name);
		save["xp"] = rules.skills.level_xp.at(level - 1);
		std::ofstream(dir / (name + ".json")) << save.dump();
	}
	int64_t points_of(size_t level) const { return static_cast<int64_t>(level) * rules.skills.points_per_level; }

	fs::path dir;
	SaveRules rules;
	LobbyConfig config;
	combat::PoseTexts texts;
	VirtualClock clock;
	LoopNetwork network{clock};
	RecordingStarter starter;
	std::unique_ptr<LoopTransport> server;
	std::unique_ptr<FileSaveStore> saves;
	std::unique_ptr<Lobby> lobby;
	std::vector<std::unique_ptr<Client>> clients;
};

TEST_F(Skills, LoginSaysTheSaveStartsWithNothingLearned) {
	Client &ann = login("ann");
	const json skills = ann.skills();
	EXPECT_EQ(skills["class"], "sword");
	EXPECT_EQ(skills["skills"], json::array());
	EXPECT_EQ(skills["skill_bar"], json::array({"", "", "", "", ""}));
	EXPECT_EQ(skills["skill_points"], points_of(1)) << "level 1's points, free";
}

TEST_F(Skills, ALearnIsCheckedWrittenAndSentBack) {
	Client &ann = login("ann");
	learn(ann, "leaping_strike"); // row 0 of the Swordmaster tree: open
	EXPECT_EQ(ann.refusal(), "");
	EXPECT_EQ(ann.skills()["skills"], json::array({"leaping_strike"}));
	EXPECT_EQ(ann.skills()["skill_points"], points_of(1) - rules.skills.node_points);
	EXPECT_EQ(read("ann")["skills"], json::array({"leaping_strike"}));
	EXPECT_EQ(read("ann")["skill_points"], points_of(1) - rules.skills.node_points);
}

TEST_F(Skills, ALearnIsRefusedInWords) {
	Client &ann = login("ann");
	learn(ann, "whirling_blade"); // row 1
	EXPECT_EQ(ann.refusal(), "Learn a skill in row 1 of Swordmaster first.");
	EXPECT_EQ(ann.last(MessageId::kSkills), nullptr) << "nothing changed, nothing sent";
	learn(ann, "final_strike"); // an upgrade of Leaping Strike, checked before its row
	EXPECT_EQ(ann.refusal(), "Learn Leaping Strike first.");
	learn(ann, "starburst_fan");
	EXPECT_EQ(ann.refusal(), "Not a skill of your class.");
	learn(ann, "no_such_node");
	EXPECT_EQ(ann.refusal(), "No such teaching.");
	learn(ann, "zzz_sw_wave");
	EXPECT_EQ(ann.refusal(), "No such teaching.") << "a parked move is no node";
	learn(ann, "gap_closer");
	EXPECT_EQ(ann.refusal(), "No such teaching.") << "a move is not its node's id";
	LobbyMessage odd;
	odd.id = MessageId::kSkill;
	odd.name = "leaping_strike";
	odd.text = "forget";
	send(ann, odd);
	EXPECT_EQ(ann.refusal(), "learn or unlearn");
	EXPECT_EQ(read("ann")["skills"], json::array());
	ASSERT_EQ(points_of(1), rules.skills.node_points) << "level 1 pays for one node";
	learn(ann, "leaping_strike");
	ASSERT_EQ(ann.refusal(), "");
	learn(ann, "achilles_heel");
	const std::string need = std::to_string(rules.skills.node_points);
	EXPECT_EQ(ann.refusal(), "Not enough skill points (need " + need + ", have 0).");
	EXPECT_EQ(read("ann")["skills"], json::array({"leaping_strike"}));
}

// Launch classes (wizard/archer) learn in normal lobbies; parked classes (assassin) require a developer lobby.
TEST_F(Skills, AnotherClassLearnsFromItsOwnTree) {
	Client &ann = login("ann");
	LobbyMessage parked;
	parked.id = MessageId::kProfile;
	parked.name = "class";
	parked.text = "assassin";
	send(ann, parked);
	EXPECT_EQ(ann.refusal(), "parked");
	LobbyMessage profile;
	profile.id = MessageId::kProfile;
	profile.name = "class";
	profile.text = "wizard";
	send(ann, profile);
	EXPECT_EQ(ann.skills()["class"], "wizard") << "a profile change sends the skills again";
	learn(ann, "starburst_fan");
	EXPECT_EQ(ann.refusal(), "");
	learn(ann, "leaping_strike");
	EXPECT_EQ(ann.refusal(), "Not a skill of your class.");
}

// The ultimate's gate: ultimate_gate_points spent in its own tree (learned non-ultimate nodes x node_points), the
// other tree's nodes not counted; an unlearn that drops the tree below it is refused while the ultimate stands.
TEST_F(Skills, TheUltimateWaitsForItsTreesPoints) {
	saves->open("ann");
	give_level("ann", static_cast<size_t>(rules.skills.max_level));
	const std::string ultimate = "momentum";
	const std::vector<std::string> path{"leaping_strike", "whirling_blade", "reverse_stab", "counter_attack",
			"relentless"};
	const std::vector<std::string> more{"achilles_heel", "confidence", "final_strike", "opportunist",
			"cowardly_punishment", "tactical_strike", "pressing_edge", "wide_arc", "unstoppable", "tactician"};
	ASSERT_EQ(saves->learn("ann", "shield_rush", true), "") << "the Defender tree's node: not counted";
	for (const std::string &id : path) {
		EXPECT_EQ(saves->learn("ann", ultimate, true), "Learn a skill in row 5 of Swordmaster first.") << id;
		ASSERT_EQ(saves->learn("ann", id, true), "") << id;
	}
	int64_t spent = static_cast<int64_t>(path.size()) * rules.skills.node_points;
	std::string last;
	for (const std::string &id : more) {
		if (spent >= rules.skills.ultimate_gate_points) {
			break;
		}
		const std::string gate = std::to_string(rules.skills.ultimate_gate_points);
		EXPECT_EQ(saves->learn("ann", ultimate, true),
				"Spend " + gate + " points in Swordmaster first (" + std::to_string(spent) + " now).");
		ASSERT_EQ(saves->learn("ann", id, true), "") << id;
		spent += rules.skills.node_points;
		last = id;
	}
	ASSERT_GE(spent, rules.skills.ultimate_gate_points) << "the test tree runs out before the gate";
	ASSERT_EQ(saves->learn("ann", ultimate, true), "");
	if (!last.empty() && spent - rules.skills.node_points < rules.skills.ultimate_gate_points) {
		EXPECT_EQ(saves->learn("ann", last, false), "Unlearn Momentum first.");
	}
	EXPECT_EQ(saves->learn("ann", ultimate, false), "");
}

TEST_F(Skills, TheBarTakesLearnedActivesOnly) {
	Client &ann = login("ann");
	bar(ann, "leaping_strike,,,,");
	EXPECT_EQ(ann.refusal(), "Learn that skill in the Class tab before binding it.");
	give_level("ann", 3);
	learn(ann, "leaping_strike");
	ASSERT_EQ(ann.refusal(), "");
	bar(ann, ",leaping_strike,,,");
	EXPECT_EQ(ann.refusal(), "");
	EXPECT_EQ(ann.skills()["skill_bar"], json::array({"", "leaping_strike", "", "", ""}));
	EXPECT_EQ(read("ann")["skill_bar"], json::array({"", "leaping_strike", "", "", ""}));
	bar(ann, "leaping_strike,leaping_strike,,,");
	EXPECT_EQ(ann.refusal(), "A skill takes one slot.");
	bar(ann, "leaping_strike");
	EXPECT_EQ(ann.refusal(), "The skill bar has 5 slots.");
	bar(ann, ",,,leaping_strike,"); // P3a: Q, E and R are the only slots
	EXPECT_EQ(ann.refusal(), "Q, E and R are the only skill slots.");
	bar(ann, "gap_closer,,,,");
	EXPECT_EQ(ann.refusal(), "Learn that skill in the Class tab before binding it.") << "the bar holds node ids";
	EXPECT_EQ(read("ann")["skill_bar"], json::array({"", "leaping_strike", "", "", ""})) << "the save's bar untouched";
	learn(ann, "achilles_heel");
	ASSERT_EQ(ann.refusal(), "");
	bar(ann, "achilles_heel,,,,");
	EXPECT_EQ(ann.refusal(), "Only active skills take a slot.") << "a passive";
	learn(ann, "final_strike");
	ASSERT_EQ(ann.refusal(), "");
	bar(ann, "final_strike,,,,");
	EXPECT_EQ(ann.refusal(), "Only active skills take a slot.") << "an upgrade";
	bar(ann, "confidence,,,,");
	EXPECT_EQ(ann.refusal(), "Learn that skill in the Class tab before binding it.") << "a passive not learned";
}

// P3a: a bar saved before the 3 slots, with an entry past Q, E and R, reads back without it, in the skills message and
// in the raid's loadout, so the raid never spawns a bar the sim refuses.
TEST_F(Skills, ASavedEntryPastQERReadsBackEmpty) {
	Client &ann = login("ann");
	give_level("ann", 3);
	learn(ann, "leaping_strike");
	ASSERT_EQ(ann.refusal(), "");
	json save = read("ann");
	save["skill_bar"] = json::array({"", "", "", "leaping_strike", ""});
	std::ofstream(dir / "ann.json") << save.dump();
	EXPECT_EQ(json::parse(saves->skills("ann"))["skill_bar"], json::array({"", "", "", "", ""}));
	std::vector<std::string> locks;
	std::vector<std::string> moves;
	std::vector<std::string> passives;
	ASSERT_TRUE(saves->raid_skills("ann", locks, moves, passives));
	EXPECT_EQ(moves, std::vector<std::string>(5));
	EXPECT_EQ(passives, std::vector<std::string>({"leaping_strike"})) << "skills_v2 step 7: the learned set stays";
}

TEST_F(Skills, AnUnlearnKeepsThePathWholeAndEmptiesItsSlot) {
	Client &ann = login("ann");
	give_level("ann", 5);
	learn(ann, "leaping_strike");
	learn(ann, "whirling_blade");
	learn(ann, "final_strike");
	bar(ann, "leaping_strike,whirling_blade,,,");
	ASSERT_EQ(ann.refusal(), "");
	learn(ann, "leaping_strike", false);
	EXPECT_EQ(ann.refusal(), "Unlearn Whirling Blade and Final Strike first.") << "the row gate and the parent";
	learn(ann, "achilles_heel"); // a second row-0 node holds row 1 open
	learn(ann, "leaping_strike", false);
	EXPECT_EQ(ann.refusal(), "Unlearn Final Strike first.");
	learn(ann, "final_strike", false);
	EXPECT_EQ(ann.refusal(), "");
	learn(ann, "leaping_strike", false);
	EXPECT_EQ(ann.refusal(), "");
	EXPECT_EQ(ann.skills()["skills"], json::array({"whirling_blade", "achilles_heel"}));
	EXPECT_EQ(ann.skills()["skill_bar"], json::array({"", "whirling_blade", "", "", ""}));
	learn(ann, "", false); // the whole tree
	EXPECT_EQ(ann.refusal(), "");
	EXPECT_EQ(ann.skills()["skills"], json::array());
	EXPECT_EQ(ann.skills()["skill_bar"], json::array({"", "", "", "", ""}));
	EXPECT_EQ(ann.skills()["skill_points"], points_of(5));
}

TEST_F(Skills, NothingChangesInARaid) {
	Client &ann = login("ann");
	LobbyMessage ready;
	ready.id = MessageId::kReady;
	ready.on = true;
	send(ann, ready);
	run(static_cast<int64_t>(config.queue_wait_s) * 1000 + kSettleMs);
	ASSERT_EQ(starter.started.size(), 1u);
	learn(ann, "leaping_strike");
	EXPECT_EQ(ann.refusal(), "in_raid");
	EXPECT_EQ(read("ann")["skills"], json::array());
}

} // namespace
} // namespace net
