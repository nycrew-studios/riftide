// The lobby's journal row (#1888): a player turning ready on writes one ready row through the saves (SaveStore::note);
// ready again while ready (a fill change) and turning it off write none. The lobby runs in virtual time on the real
// saves with a journal in a temporary directory. Its own file: lobby_test.cpp is past its size limit.
#include "net/journal.h"
#include "net/lobby.h"
#include "net/loop_transport.h"
#include "net/saves.h"

#include "combat/replay.h"
#include "repo_dir.h"

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include <filesystem>
#include <fstream>
#include <memory>
#include <unistd.h>

namespace net {
namespace {

namespace fs = std::filesystem;

constexpr uint16_t kLobbyPort = 7310;
constexpr int64_t kNow = 1794524400; // 2026-11-12T23:00:00Z
constexpr int64_t kStepMs = 200;     // a few round trips on the loop

struct NoRaids final : RaidStarter {
	void start(const RaidRequest &) override {}
	bool reissue(uint32_t, const std::string &, uint16_t &, uint64_t &) override { return false; }
	void poll(std::vector<RaidReport> &) override {}
};

LobbyMessage ready(bool on, bool fill) {
	LobbyMessage m;
	m.id = MessageId::kReady;
	m.on = on;
	m.fill = fill;
	return m;
}

TEST(LobbyJournal, TurningReadyOnWritesOneReadyRow) {
	const fs::path dir = fs::temp_directory_path() / ("combat_lobby_journal_test_" + std::to_string(getpid()));
	fs::remove_all(dir);
	std::string err;
	SaveRules rules;
	LobbyConfig config;
	combat::PoseTexts texts;
	ASSERT_TRUE(load_save_rules(repo_dir::poses(), rules, err)) << err;
	ASSERT_TRUE(load_lobby_config((repo_dir::poses() + "/net.json"), config, err)) << err;
	ASSERT_TRUE(combat::read_pose_dir(repo_dir::poses(), texts, err)) << err;
	FileSaveStore saves((dir / "saves").string(), rules, [] { return kNow; });
	saves.set_journal(Journal((dir / "journal").string(), [] { return kNow * 1000; }));
	const auto ops = [&dir] {
		std::vector<std::string> out;
		std::ifstream file(dir / "journal" / "2026-11-12.jsonl");
		for (std::string line; std::getline(file, line);) {
			const nlohmann::json row = nlohmann::json::parse(line, nullptr, false);
			if (row.contains("op")) {
				out.push_back(row["name"].get<std::string>() + " " + row["op"].get<std::string>());
			}
		}
		return out;
	};
	{
		VirtualClock clock;
		LoopNetwork network{clock};
		std::unique_ptr<LoopTransport> server = network.endpoint();
		ASSERT_TRUE(server->listen(kLobbyPort));
		NoRaids raids;
		Lobby lobby(*server, raids, saves, config, texts);
		std::unique_ptr<LoopTransport> wire = network.endpoint();
		const PeerId peer = wire->connect("loop", kLobbyPort);
		const auto run = [&] {
			for (int64_t i = 0; i < kStepMs; ++i) {
				lobby.update();
				std::vector<NetEvent> events;
				wire->poll(events);
				clock.advance_ms(1);
			}
		};
		const auto send = [&](const LobbyMessage &m) {
			EXPECT_TRUE(wire->send(peer, kChannelReliable, encode_lobby(m)));
			run();
		};
		run();
		LobbyMessage hello;
		hello.id = MessageId::kHello;
		hello.hello = make_hello("ann", {}, texts);
		send(hello);
		EXPECT_EQ(ops(), std::vector<std::string>{"ann open"});
		send(ready(true, false));
		EXPECT_EQ(ops(), (std::vector<std::string>{"ann open", "ann ready"}));
		send(ready(true, true)); // still ready: the leader's fill changed
		send(ready(false, true));
		EXPECT_EQ(ops(), (std::vector<std::string>{"ann open", "ann ready"}));
		send(ready(true, true));
		EXPECT_EQ(ops(), (std::vector<std::string>{"ann open", "ann ready", "ann ready"}));
	}
	fs::remove_all(dir);
}

} // namespace
} // namespace net
