// SPEC-0030 AC-3. Run the WASM parity fixture through the live roster and two clients.
#include "raid_rig.h"
#include "net/roster_players.h"
#include "combat/replay.h"
#include "repo_dir.h"

#include <memory>
#include <nlohmann/json.hpp>

namespace net {
TEST(RolledKit, HostAndClientsMatchReplay) {
	std::string text, err;
	ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/replays/r30_rolled_kit.json", text, err)) << err;
	auto doc = nlohmann::json::parse(text, nullptr, false);
	ASSERT_FALSE(doc.is_discarded());
	testrig::Rig rig("80", [&](Roster &r) {
		r.seed = doc["seed"].get<uint32_t>();
		r.level_file = doc["level"].get<std::string>();
		ASSERT_TRUE(combat::read_text_file(repo_dir::repo() + "/" + r.level_file, r.level, err)) << err;
		r.director.clear();
		auto world = std::make_unique<combat::World>();
		ASSERT_TRUE(load_raid_world(*world, r.texts, r.level, r.seed, err)) << err;
		auto &players = doc["spawn"];
		players[0]["name"] = "ana";
		players[0]["ticket"] = 101u;
		players[1]["name"] = "bo";
		players[1]["ticket"] = 202u;
		r.players.clear();
		ASSERT_TRUE(read_roster_players(players, *world, r, err)) << err;
	});
	ASSERT_EQ(rig.roster.players.size(), 2u);
	const auto attack = doc["inputs"][0]["tick"].get<uint64_t>();
	rig.add(101, [attack](uint64_t tick) {
		LocalInput in;
		in.commands = tick == attack ? testrig::bit(combat::CMD_LIGHT) : 0;
		if (tick == attack) {
			in.order.enabled = true;
			in.order.target = 1;
		}
		return in;
	}, 0);
	rig.add(202, [](uint64_t) { return LocalInput{}; }, 7000);
	const auto end = doc["ticks"].get<uint64_t>();
	rig.run_until_host_at(end);
	const auto &host = rig.host.world();
	EXPECT_EQ(host.state().actors[0].max_hp, 1250);
	EXPECT_EQ(host.state().actors[0].stats.damage_dealt, 126);
	EXPECT_EQ(host.state().actors[1].hp, 1074);
	EXPECT_EQ(combat::checksum_hex(host.checksum()), doc["expect_checksum"].get<std::string>());
	EXPECT_EQ(combat::checksum_hex(host.raid_checksum()), doc["expect_raid_checksum"].get<std::string>());
	rig.run_until_confirmed(end, 60000);
	EXPECT_GT(rig.compared, 0u);
	EXPECT_EQ(rig.differ, 0u);
	ASSERT_TRUE(rig.host.recording_script(text, err)) << err;
	combat::Script script;
	ASSERT_TRUE(combat::parse_script(text, script, err)) << err;
	auto replay = std::make_unique<combat::World>();
	ASSERT_TRUE(combat::load_pose_dir(*replay, repo_dir::poses(), err)) << err;
	ASSERT_TRUE(combat::load_script_level(*replay, script, repo_dir::repo(), err)) << err;
	ASSERT_TRUE(combat::run_script(*replay, script, err)) << err;
	EXPECT_EQ(replay->checksum(), host.checksum());
	EXPECT_EQ(replay->raid_checksum(), host.raid_checksum());
}
} // namespace net
