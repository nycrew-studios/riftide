// #2000, gear-score brackets (net/lobby.h LobbyConfig brackets, poses/net.json lobby.brackets): a squad queues in its
// highest member's bracket by kit value; a full raid of one bracket starts at once while a squad of another, queued
// first, waits; on the timer the brackets have merged and squads of both share the raid.
#include "lobby_rig.h"

namespace net {
namespace {

// The teams sorted: the order the ready messages arrived in over the simulated network is not the point.
std::vector<std::vector<std::string>> sorted_teams(const RaidRequest &request) {
	std::vector<std::vector<std::string>> teams = teams_of(request);
	std::sort(teams.begin(), teams.end());
	return teams;
}

TEST(Brackets, NetJsonGivesThem) {
	LobbyConfig config;
	std::string error;
	ASSERT_TRUE(load_lobby_config(repo_dir::poses() + "/net.json", config, error)) << error;
	EXPECT_EQ(config.bracket_bounds, (std::vector<int64_t>{300, 1500, 5000}));
	EXPECT_EQ(config.bracket_merge_s, 90u);
	EXPECT_FALSE(parse_lobby_config(
			R"({"lobby": {"squads": 5, "squad_size": 4, "queue_wait_s": 300, "bot_fill": {"enabled": false, "level": "easy"},
			"brackets": {"bounds": [500, 300], "names": ["a", "b", "c"], "merge_s": 90}}})",
			config, error))
			<< "bounds must rise";
}

TEST(Brackets, AFullRaidOfOneBracketStartsWhileAnotherWaits) {
	Rig rig;
	rig.saves.kits["ann"] = 6000; // heavy
	Client &ann = rig.login("ann");
	std::vector<Client *> free;
	for (const std::string name : {"bob", "cyd", "dee", "eve", "fay"}) {
		free.push_back(&rig.login(name)); // free: kit 0
	}
	ann.send(ready(true));
	rig.run_ms(kSettleMs);
	for (Client *c : free) {
		c->send(ready(true));
	}
	rig.run_ms(kSettleMs);
	ASSERT_EQ(rig.starter.started.size(), 1u) << "five free squads are a full raid";
	EXPECT_EQ(sorted_teams(rig.starter.started[0].second),
			(std::vector<std::vector<std::string>>{{"bob"}, {"cyd"}, {"dee"}, {"eve"}, {"fay"}}));
	rig.run_ms(rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 2u) << "the heavy squad gets its raid on the timer";
	EXPECT_EQ(teams_of(rig.starter.started[1].second), (std::vector<std::vector<std::string>>{{"ann"}}));
}

TEST(Brackets, OnTheTimerTheBracketsHaveMergedAndShareTheRaid) {
	Rig rig;
	rig.saves.kits["ann"] = 6000; // heavy
	rig.saves.kits["bob"] = 400;  // light: two brackets apart, merged after 180 s, before the 300 s timer
	Client &ann = rig.login("ann");
	Client &bob = rig.login("bob");
	ann.send(ready(true));
	bob.send(ready(true));
	rig.run_ms(kSettleMs + rig.wait_ms());
	ASSERT_EQ(rig.starter.started.size(), 1u);
	EXPECT_EQ(sorted_teams(rig.starter.started[0].second), (std::vector<std::vector<std::string>>{{"ann"}, {"bob"}}));
}

} // namespace
} // namespace net
